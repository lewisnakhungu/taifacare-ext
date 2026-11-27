import { openmrsGet, REST_BASE } from './openmrsClient';
import type { FacilityLocation, FacilityOrderConfig, FrequencyOption, OpenmrsRef, SessionContext } from './types';

const CONFIG_CACHE_KEY = 'tc_nurse_suite_facility_config_v2';
const CACHE_TTL_MS = 1000 * 60 * 30; // 30 minutes

interface RawOrderEntryConfig {
  drugRoutes?: OpenmrsRef[];
  drugDosingUnits?: OpenmrsRef[];
  drugDispensingUnits?: OpenmrsRef[];
  durationUnits?: OpenmrsRef[];
  orderFrequencies?: Array<{
    uuid: string;
    display: string;
    frequencyPerDay?: number | null;
    concept?: { names?: Array<{ display: string }> };
  }>;
}

interface RawLocationNode {
  uuid: string;
  display: string;
  retired?: boolean;
  tags?: Array<{ uuid?: string; display: string }>;
  parentLocation?: RawLocationNode | null;
  childLocations?: RawLocationNode[];
}

interface RawAdmissionLocation {
  ward?: RawLocationNode;
  totalBeds?: number | null;
  occupiedBeds?: number | null;
}

// Names that identify a whole healthcare facility or geographic region — NEVER a ward inside a hospital.
const FACILITY_OR_REGION_RE =
  /\b(hospital|health\s*cent(re|er)|dispensary|medical\s*cent(re|er)|nursing\s*home|maternity\s*home|mission\b|referral|county|sub[\s-]?county|district|province|region|kenya|national|level\s*[2-6]|fbo|clinic\s+of)\b/i;

const WARD_TAG_RE = /\b(admission|transfer|ward|inpatient|bed)\b/i;

const WARD_NAME_RE =
  /\b(ward|icu|hdu|nicu|nbu|maternity|labour|labor|post[\s-]?natal|ante[\s-]?natal|theatre|theater|paed|pediat|surgical|surgery|medical|male|female|isolation|gynae|gynec|orthop|private|amenity|burns|nursery|inpatient|casualty|emergency|short\s*stay|observation|holding|high\s*dependency)\b/i;

function isOtherFacilityOrRegion(name: string, currentFacilityName?: string | null): boolean {
  if (!name) return true;
  if (currentFacilityName && name.toLowerCase() === currentFacilityName.toLowerCase()) return false;
  return FACILITY_OR_REGION_RE.test(name);
}

function isWardByTagsOrName(name: string, tags: string[], isChildOfCurrentFacility: boolean): boolean {
  if (isOtherFacilityOrRegion(name)) return false;
  if (tags.some((t) => WARD_TAG_RE.test(t))) return true;
  if (isChildOfCurrentFacility && WARD_NAME_RE.test(name)) return true;
  return /\bward\b/i.test(name);
}

function flattenChildren(node: RawLocationNode | null | undefined, parent: OpenmrsRef | null): Array<RawLocationNode & { _parent: OpenmrsRef | null }> {
  const out: Array<RawLocationNode & { _parent: OpenmrsRef | null }> = [];
  if (!node?.childLocations) return out;
  for (const child of node.childLocations) {
    if (!child?.uuid || child.retired) continue;
    out.push({ ...child, _parent: parent });
    if (child.childLocations && child.childLocations.length > 0) {
      out.push(...flattenChildren(child, { uuid: child.uuid, display: child.display }));
    }
  }
  return out;
}

export async function fetchSessionContext(): Promise<SessionContext> {
  const data = await openmrsGet<{
    authenticated?: boolean;
    user?: { uuid?: string; username?: string; display?: string; person?: { display?: string } };
    currentProvider?: { uuid?: string; display?: string; person?: { display?: string } };
    sessionLocation?: { uuid?: string; display?: string };
  }>(`${REST_BASE}/session`);

  let providerUuid = data.currentProvider?.uuid ?? null;
  let providerDisplay = data.currentProvider?.person?.display || data.currentProvider?.display || null;

  // If /session omitted currentProvider, resolve provider strictly by logged-in user's person
  if (!providerUuid && data.authenticated && data.user?.uuid) {
    try {
      const userFull = await openmrsGet<{ person?: { uuid?: string } }>(
        `${REST_BASE}/user/${data.user.uuid}?v=custom:(uuid,person:(uuid))`,
      );
      if (userFull.person?.uuid) {
        const providers = await openmrsGet<{ results?: Array<{ uuid: string; display: string }> }>(
          `${REST_BASE}/provider?person=${userFull.person.uuid}&v=default`,
        );
        if (providers.results && providers.results.length > 0) {
          providerUuid = providers.results[0].uuid;
          providerDisplay = providers.results[0].display;
        }
      }
    } catch {
      // Leave null; ordering safety gate will block if provider is unresolvable
    }
  }

  return {
    authenticated: Boolean(data.authenticated),
    userUuid: data.user?.uuid ?? null,
    username: data.user?.username ?? null,
    displayName: data.user?.person?.display || data.user?.display || data.user?.username || 'Not signed in',
    providerUuid,
    providerDisplay,
    sessionLocation: data.sessionLocation?.uuid
      ? { uuid: data.sessionLocation.uuid, display: data.sessionLocation.display || 'Facility' }
      : null,
  };
}

/**
 * Discovers facility-specific UUIDs AND real wards scoped strictly to the logged-in hospital:
 * - /orderentryconfig (routes, dosing units, dispensing units, duration units, frequencies)
 * - /caresetting, /ordertype, /encountertype
 * - Logged-in hospital location tree (/location/{sessionLocationUuid}?v=...(childLocations))
 * - Bed Management wards (/admissionLocation)
 * - OpenMRS Admission/Transfer tagged wards scoped to the current hospital (never other hospitals!)
 */
export async function discoverFacilityConfig(
  sessionLocation: OpenmrsRef | null,
  forceRefresh = false,
): Promise<FacilityOrderConfig> {
  if (!forceRefresh) {
    try {
      const raw = sessionStorage.getItem(CONFIG_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as FacilityOrderConfig;
        const sameFacility =
          !sessionLocation || !parsed.facilityRoot || parsed.facilityRoot.uuid === sessionLocation.uuid;
        if (parsed.origin === window.location.origin && sameFacility && Date.now() - parsed.loadedAt < CACHE_TTL_MS) {
          return parsed;
        }
      }
    } catch {
      // Ignore corrupt cache
    }
  }

  const locTreeCustom =
    'custom:(uuid,display,retired,tags:(uuid,display),' +
    'parentLocation:(uuid,display,tags:(uuid,display)),' +
    'childLocations:(uuid,display,retired,tags:(uuid,display),' +
    'childLocations:(uuid,display,retired,tags:(uuid,display))))';

  const tagLocCustom = 'custom:(uuid,display,retired,parentLocation:(uuid,display),tags:(uuid,display))';
  const admLocCustom =
    'custom:(ward:(uuid,display,retired,parentLocation:(uuid,display),tags:(uuid,display)),totalBeds,occupiedBeds)';

  const [
    orderEntry,
    freqEntry,
    careSettingsRes,
    orderTypesRes,
    encounterTypesRes,
    sessionLocRes,
    admissionLocsRes,
    admissionTagRes,
    transferTagRes,
  ] = await Promise.allSettled([
    openmrsGet<RawOrderEntryConfig>(`${REST_BASE}/orderentryconfig`),
    openmrsGet<RawOrderEntryConfig>(
      `${REST_BASE}/orderentryconfig?v=custom:(uuid,display,frequencyPerDay,concept:(names:(display,uuid)))`,
    ),
    openmrsGet<{ results?: OpenmrsRef[] }>(`${REST_BASE}/caresetting?v=default`),
    openmrsGet<{ results?: Array<{ uuid: string; display: string; javaClassName?: string }> }>(
      `${REST_BASE}/ordertype?v=full`,
    ),
    openmrsGet<{ results?: OpenmrsRef[] }>(`${REST_BASE}/encountertype?v=default`),
    sessionLocation?.uuid
      ? openmrsGet<RawLocationNode>(
          `${REST_BASE}/location/${encodeURIComponent(sessionLocation.uuid)}?v=${encodeURIComponent(locTreeCustom)}`,
        )
      : Promise.resolve(null),
    openmrsGet<{ results?: RawAdmissionLocation[] }>(
      `${REST_BASE}/admissionLocation?v=${encodeURIComponent(admLocCustom)}`,
    ),
    openmrsGet<{ results?: RawLocationNode[] }>(
      `${REST_BASE}/location?tag=${encodeURIComponent('Admission Location')}&v=${encodeURIComponent(tagLocCustom)}&limit=200`,
    ),
    openmrsGet<{ results?: RawLocationNode[] }>(
      `${REST_BASE}/location?tag=${encodeURIComponent('Transfer Location')}&v=${encodeURIComponent(tagLocCustom)}&limit=200`,
    ),
  ]);

  const baseCfg = orderEntry.status === 'fulfilled' ? orderEntry.value : {};
  const freqCfg = freqEntry.status === 'fulfilled' ? freqEntry.value : baseCfg;

  const orderFrequencies: FrequencyOption[] = (freqCfg.orderFrequencies || baseCfg.orderFrequencies || []).map((f) => ({
    uuid: f.uuid,
    display: f.display,
    frequencyPerDay: f.frequencyPerDay ?? null,
    names: f.concept?.names?.map((n) => n.display) || [f.display],
  }));

  const careSettingsAll = careSettingsRes.status === 'fulfilled' ? careSettingsRes.value.results || [] : [];
  const inpatientCare = careSettingsAll.find((c) => c.display.toLowerCase().includes('inpatient'));
  const outpatientCare = careSettingsAll.find((c) => c.display.toLowerCase().includes('outpatient'));

  const orderTypesAll = orderTypesRes.status === 'fulfilled' ? orderTypesRes.value.results || [] : [];
  const drugOrderType = orderTypesAll.find(
    (ot) => ot.javaClassName?.toLowerCase().includes('drugorder') || ot.display.toLowerCase().includes('drug'),
  );
  const supplyOrderType = orderTypesAll.find(
    (ot) => ot.javaClassName?.toLowerCase().includes('supply') || ot.display.toLowerCase().includes('supply'),
  );
  const testOrderType = orderTypesAll.find(
    (ot) => ot.javaClassName?.toLowerCase().includes('testorder') || ot.display.toLowerCase().includes('test'),
  );

  const encounterTypesAll = encounterTypesRes.status === 'fulfilled' ? encounterTypesRes.value.results || [] : [];
  const orderEncType =
    encounterTypesAll.find((e) => e.display.toLowerCase() === 'order') ||
    encounterTypesAll.find((e) => e.display.toLowerCase().includes('order'));
  const vitalsEncType =
    encounterTypesAll.find((e) => e.display.toLowerCase().includes('vital')) ||
    encounterTypesAll.find((e) => e.display.toLowerCase().includes('triage'));

  // --- SCOPED WARD & FACILITY LOCATION DISCOVERY ---
  let rootNode: RawLocationNode | null = sessionLocRes.status === 'fulfilled' ? sessionLocRes.value : null;

  // If the nurse logged directly into a sub-ward (e.g. "Female Surgical Ward" with no children),
  // walk up ONE level ONLY if parentLocation is a hospital (NOT a county/sub-county/country).
  if (
    rootNode &&
    (!rootNode.childLocations || rootNode.childLocations.filter((c) => !c.retired).length === 0) &&
    rootNode.parentLocation?.uuid &&
    !FACILITY_OR_REGION_RE.test(rootNode.display) &&
    !/\b(county|sub[\s-]?county|district|province|region|kenya|national)\b/i.test(rootNode.parentLocation.display)
  ) {
    try {
      const parentTree = await openmrsGet<RawLocationNode>(
        `${REST_BASE}/location/${encodeURIComponent(rootNode.parentLocation.uuid)}?v=${encodeURIComponent(locTreeCustom)}`,
      );
      if (parentTree?.uuid) rootNode = parentTree;
    } catch {
      // Keep sessionLocation as root
    }
  }

  const facilityRoot: OpenmrsRef | null = rootNode
    ? { uuid: rootNode.uuid, display: rootNode.display }
    : sessionLocation;

  const locationMap = new Map<string, FacilityLocation>();
  const descendantUuids = new Set<string>();
  const discoverySources: string[] = [];

  // 1. Direct children & grandchildren of the logged-in hospital (guaranteed to belong to THIS hospital!)
  if (rootNode) {
    const children = flattenChildren(rootNode, { uuid: rootNode.uuid, display: rootNode.display });
    if (children.length > 0) discoverySources.push(`${children.length} location(s) under ${rootNode.display}`);
    for (const child of children) {
      descendantUuids.add(child.uuid);
      if (isOtherFacilityOrRegion(child.display, rootNode.display)) continue;
      const tags = (child.tags || []).map((t) => t.display);
      locationMap.set(child.uuid, {
        uuid: child.uuid,
        display: child.display,
        tags,
        isInpatientWard: isWardByTagsOrName(child.display, tags, true),
        parentUuid: child._parent?.uuid ?? rootNode.uuid,
        parentDisplay: child._parent?.display ?? rootNode.display,
        source: 'facility-child',
      });
    }
  }

  const belongsToCurrentFacility = (loc: RawLocationNode): boolean => {
    if (!facilityRoot) return !isOtherFacilityOrRegion(loc.display);
    if (loc.uuid === facilityRoot.uuid) return false;
    if (descendantUuids.has(loc.uuid)) return true;
    if (loc.parentLocation?.uuid === facilityRoot.uuid) return true;
    if (loc.parentLocation?.uuid && descendantUuids.has(loc.parentLocation.uuid)) return true;
    // If the location has a parent that is a DIFFERENT hospital, reject it!
    if (loc.parentLocation?.uuid && loc.parentLocation.uuid !== facilityRoot.uuid) return false;
    // Flat server (no parentLocation set): accept only if name is clearly NOT another hospital/facility
    return !isOtherFacilityOrRegion(loc.display, facilityRoot.display);
  };

  // 2. Bed Management wards (/admissionLocation) — authoritative inpatient wards + live bed counts!
  const admRaw = admissionLocsRes.status === 'fulfilled' ? admissionLocsRes.value.results || [] : [];
  const scopedAdm = admRaw.filter((a) => a.ward?.uuid && !a.ward.retired && belongsToCurrentFacility(a.ward));
  if (scopedAdm.length > 0) discoverySources.push(`${scopedAdm.length} Bed Management ward(s)`);
  for (const a of scopedAdm) {
    const w = a.ward!;
    const tags = (w.tags || []).map((t) => t.display);
    const existing = locationMap.get(w.uuid);
    locationMap.set(w.uuid, {
      uuid: w.uuid,
      display: w.display,
      tags: tags.length > 0 ? tags : existing?.tags || ['Admission Location'],
      isInpatientWard: true,
      parentUuid: w.parentLocation?.uuid ?? existing?.parentUuid ?? null,
      parentDisplay: w.parentLocation?.display ?? existing?.parentDisplay ?? null,
      totalBeds: a.totalBeds ?? null,
      occupiedBeds: a.occupiedBeds ?? null,
      source: 'bed-management',
    });
  }

  // 3. Locations explicitly tagged "Admission Location" or "Transfer Location" belonging to THIS facility
  const taggedRaw = [
    ...(admissionTagRes.status === 'fulfilled' ? admissionTagRes.value.results || [] : []),
    ...(transferTagRes.status === 'fulfilled' ? transferTagRes.value.results || [] : []),
  ];
  let taggedAdded = 0;
  for (const loc of taggedRaw) {
    if (!loc?.uuid || loc.retired) continue;
    if (!belongsToCurrentFacility(loc)) continue;
    const tags = (loc.tags || []).map((t) => t.display);
    const existing = locationMap.get(loc.uuid);
    if (existing) {
      existing.isInpatientWard = true;
      if (tags.length > 0) existing.tags = Array.from(new Set([...existing.tags, ...tags]));
    } else {
      taggedAdded += 1;
      locationMap.set(loc.uuid, {
        uuid: loc.uuid,
        display: loc.display,
        tags,
        isInpatientWard: true,
        parentUuid: loc.parentLocation?.uuid ?? null,
        parentDisplay: loc.parentLocation?.display ?? null,
        source: 'admission-tag',
      });
    }
  }
  if (taggedAdded > 0) discoverySources.push(`${taggedAdded} Admission/Transfer tagged ward(s)`);

  const locations = Array.from(locationMap.values()).sort((a, b) => {
    if (a.isInpatientWard !== b.isInpatientWard) return a.isInpatientWard ? -1 : 1;
    return a.display.localeCompare(b.display);
  });

  const wardDiscoveryNote =
    discoverySources.length > 0
      ? `Scoped to ${facilityRoot?.display || 'current facility'}: ${discoverySources.join(' + ')}`
      : `No child wards configured under ${facilityRoot?.display || 'this facility'} in OpenMRS yet`;

  const config: FacilityOrderConfig = {
    loadedAt: Date.now(),
    origin: window.location.origin,
    facilityRoot,
    wardDiscoveryNote,
    drugRoutes: baseCfg.drugRoutes || [],
    drugDosingUnits: baseCfg.drugDosingUnits || [],
    drugDispensingUnits: baseCfg.drugDispensingUnits || [],
    durationUnits: baseCfg.durationUnits || [],
    orderFrequencies,
    careSettings: {
      inpatientUuid: inpatientCare?.uuid ?? outpatientCare?.uuid ?? careSettingsAll[0]?.uuid ?? null,
      outpatientUuid: outpatientCare?.uuid ?? careSettingsAll[0]?.uuid ?? null,
      all: careSettingsAll,
    },
    orderTypes: {
      drugOrderTypeUuid: drugOrderType?.uuid ?? null,
      supplyOrderTypeUuid: supplyOrderType?.uuid ?? null,
      testOrderTypeUuid: testOrderType?.uuid ?? null,
      all: orderTypesAll,
    },
    encounterTypes: {
      orderEncounterTypeUuid: orderEncType?.uuid ?? null,
      vitalsEncounterTypeUuid: vitalsEncType?.uuid ?? null,
      all: encounterTypesAll,
    },
    locations,
  };

  try {
    sessionStorage.setItem(CONFIG_CACHE_KEY, JSON.stringify(config));
  } catch {
    // Ignore quota errors
  }

  return config;
}

export function matchRoute(config: FacilityOrderConfig, code: 'IV' | 'ORAL' | 'IM' | 'SC' | 'PR'): OpenmrsRef | null {
  const patterns: Record<typeof code, string[]> = {
    IV: ['intravenous', 'iv', 'i.v'],
    ORAL: ['oral', 'by mouth', 'po'],
    IM: ['intramuscular', 'im', 'i.m'],
    SC: ['subcutaneous', 'subcut', 'sc', 's.c'],
    PR: ['rectal', 'per rectum', 'pr'],
  };
  const keys = patterns[code];
  for (const key of keys) {
    const exact = config.drugRoutes.find((r) => r.display.toLowerCase() === key);
    if (exact) return exact;
  }
  for (const key of keys) {
    const partial = config.drugRoutes.find((r) => r.display.toLowerCase().includes(key));
    if (partial) return partial;
  }
  return config.drugRoutes[0] ?? null;
}

export function matchFrequency(
  config: FacilityOrderConfig,
  code: 'STAT' | 'OD' | 'BD' | 'TDS' | 'QID',
): FrequencyOption | null {
  const patterns: Record<typeof code, { perDay?: number; terms: string[] }> = {
    STAT: { terms: ['stat', 'immediately', 'once', 'single'] },
    OD: { perDay: 1, terms: ['once daily', 'once a day', 'od', 'q24', '24 hour'] },
    BD: { perDay: 2, terms: ['twice daily', 'twice a day', 'bd', 'bid', 'q12', '12 hour'] },
    TDS: { perDay: 3, terms: ['thrice', 'three times', 'tds', 'tid', 'q8', '8 hour'] },
    QID: { perDay: 4, terms: ['four times', 'qid', 'q6', '6 hour'] },
  };
  const spec = patterns[code];
  if (spec.perDay !== undefined) {
    const byPerDay = config.orderFrequencies.find((f) => f.frequencyPerDay === spec.perDay);
    if (byPerDay) return byPerDay;
  }
  for (const term of spec.terms) {
    const match = config.orderFrequencies.find((f) => {
      const hay = `${f.display} ${f.names.join(' ')}`.toLowerCase();
      return hay.includes(term);
    });
    if (match) return match;
  }
  return config.orderFrequencies[0] ?? null;
}

export function matchUnit(list: OpenmrsRef[], preferredTerms: string[]): OpenmrsRef | null {
  for (const term of preferredTerms) {
    const exact = list.find((u) => u.display.toLowerCase() === term.toLowerCase());
    if (exact) return exact;
  }
  for (const term of preferredTerms) {
    const partial = list.find((u) => u.display.toLowerCase().includes(term.toLowerCase()));
    if (partial) return partial;
  }
  return list[0] ?? null;
}
