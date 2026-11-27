import { FHIR_BASE, openmrsDelete, openmrsGet, openmrsPost, REST_BASE } from './openmrsClient';
import type {
  ActiveDrugOrder,
  AllergyItem,
  AllergyStatus,
  BatchOrderReceipt,
  DraftOrderItem,
  DrugSearchResult,
  FacilityOrderConfig,
  LabResultItem,
  ResultInterpretation,
  SessionContext,
  VitalSnapshot,
  WardPatient,
} from './types';

// Standard CIEL vital concept UUIDs (universal across OpenMRS 3 & KenyaEMR)
export const VITAL_CONCEPTS = {
  systolicBp: '5085AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  diastolicBp: '5086AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  pulse: '5087AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  temperature: '5088AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  spo2: '5092AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  respiratoryRate: '5242AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  weight: '5089AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
} as const;

interface RawVisit {
  uuid: string;
  startDatetime: string;
  stopDatetime?: string | null;
  visitType?: { display?: string };
  location?: { uuid?: string; display?: string };
  patient?: {
    uuid: string;
    display?: string;
    identifiers?: Array<{ identifier?: string; preferred?: boolean }>;
    person?: {
      display?: string;
      gender?: string;
      age?: number | null;
      birthdate?: string | null;
    };
  };
  encounters?: Array<{ uuid: string; encounterDatetime: string }>;
}

export async function fetchActiveWardVisits(locationUuid?: string | null): Promise<WardPatient[]> {
  const custom =
    'custom:(uuid,startDatetime,stopDatetime,visitType:(display),location:(uuid,display),' +
    'patient:(uuid,display,identifiers:(identifier,preferred),person:(display,gender,age,birthdate)),' +
    'encounters:(uuid,encounterDatetime))';

  const locParam = locationUuid ? `&location=${encodeURIComponent(locationUuid)}` : '';
  const data = await openmrsGet<{ results?: RawVisit[] }>(
    `${REST_BASE}/visit?includeInactive=false${locParam}&v=${encodeURIComponent(custom)}&limit=100`,
  );

  const byPatient = new Map<string, WardPatient>();

  for (const v of data.results || []) {
    if (!v.patient?.uuid) continue;
    const identifiers = v.patient.identifiers || [];
    const preferredId = identifiers.find((i) => i.preferred)?.identifier || identifiers[0]?.identifier || '—';

    const sortedEnc = [...(v.encounters || [])].sort(
      (a, b) => new Date(b.encounterDatetime).getTime() - new Date(a.encounterDatetime).getTime(),
    );

    const rawAge = v.patient.person?.age;
    const age = typeof rawAge === 'number' && !Number.isNaN(rawAge) ? rawAge : computeAgeFromBirthdate(v.patient.person?.birthdate);

    const wp: WardPatient = {
      patientUuid: v.patient.uuid,
      visitUuid: v.uuid,
      visitType: v.visitType?.display || 'Visit',
      visitStartDatetime: v.startDatetime,
      locationUuid: v.location?.uuid ?? null,
      locationName: v.location?.display || 'Unassigned Ward',
      displayName: v.patient.person?.display || v.patient.display || 'Unknown Patient',
      identifier: preferredId,
      gender: v.patient.person?.gender || '—',
      age,
      birthdate: v.patient.person?.birthdate ?? null,
      latestEncounterUuid: sortedEnc[0]?.uuid ?? null,
      latestEncounterDatetime: sortedEnc[0]?.encounterDatetime ?? null,
    };

    const existing = byPatient.get(wp.patientUuid);
    if (!existing || new Date(wp.visitStartDatetime) > new Date(existing.visitStartDatetime)) {
      byPatient.set(wp.patientUuid, wp);
    }
  }

  return Array.from(byPatient.values()).sort(
    (a, b) => new Date(b.visitStartDatetime).getTime() - new Date(a.visitStartDatetime).getTime(),
  );
}

interface RawBedLayout {
  bedNumber?: string;
  status?: string;
  patients?: Array<{ uuid?: string }>;
}

interface RawInpatientVisitRow {
  visit?: RawVisit;
  patient?: RawVisit['patient'];
  uuid?: string;
  startDatetime?: string;
  visitType?: { display?: string };
  location?: { uuid?: string; display?: string };
  encounters?: Array<{ uuid: string; encounterDatetime: string }>;
  firstAdmissionOrTransferEncounter?: { uuid: string; encounterDatetime: string };
}

/**
 * Fetches ONLY patients currently in a specific ward (never loads the entire hospital).
 * Uses a 3-tier strategy so it works across every OpenMRS 3 / KenyaEMR hospital setup:
 *   1. OpenMRS EMRAPI Inpatient Visits (`emrapi/inpatient/visits?currentInpatientLocation=...`)
 *   2. OpenMRS Bed Management (`admissionLocation/{wardUuid}?v=full` — also enriches bed numbers!)
 *   3. Server-side Location Visits (`visit?includeInactive=false&location={wardUuid}`)
 */
export async function fetchPatientsForWard(
  wardLocationUuid: string,
  wardName: string,
): Promise<{ patients: WardPatient[]; strategy: string }> {
  const visitCustom =
    'uuid,startDatetime,stopDatetime,visitType:(display),location:(uuid,display),' +
    'patient:(uuid,display,identifiers:(identifier,preferred),person:(display,gender,age,birthdate)),' +
    'encounters:(uuid,encounterDatetime)';

  const inpatientCustom = `custom:(visit:(${visitCustom}),patient:(uuid,display,identifiers:(identifier,preferred),person:(display,gender,age,birthdate)),firstAdmissionOrTransferEncounter:(uuid,encounterDatetime))`;

  // Run EMRAPI inpatient visits & Bed Management lookup in parallel
  const [inpatientRes, bedRes] = await Promise.allSettled([
    openmrsGet<{ results?: RawInpatientVisitRow[] }>(
      `${REST_BASE}/emrapi/inpatient/visits?currentInpatientLocation=${encodeURIComponent(wardLocationUuid)}&v=${encodeURIComponent(inpatientCustom)}`,
    ),
    openmrsGet<{ bedLayouts?: RawBedLayout[] }>(
      `${REST_BASE}/admissionLocation/${encodeURIComponent(wardLocationUuid)}?v=full`,
    ),
  ]);

  // Build patientUuid -> bedNumber map if Bed Management module is installed
  const bedByPatient = new Map<string, string>();
  const bedPatientUuids: string[] = [];
  if (bedRes.status === 'fulfilled' && Array.isArray(bedRes.value.bedLayouts)) {
    for (const layout of bedRes.value.bedLayouts) {
      for (const p of layout.patients || []) {
        if (p.uuid) {
          bedPatientUuids.push(p.uuid);
          if (layout.bedNumber) bedByPatient.set(p.uuid, layout.bedNumber);
        }
      }
    }
  }

  // Tier 1: EMRAPI Inpatient Visits
  if (inpatientRes.status === 'fulfilled' && (inpatientRes.value.results?.length ?? 0) > 0) {
    const map = new Map<string, WardPatient>();
    for (const row of inpatientRes.value.results || []) {
      const v = row.visit ?? (row as unknown as RawVisit);
      const p = v?.patient ?? row.patient;
      if (!p?.uuid) continue;

      const identifiers = p.identifiers || [];
      const preferredId = identifiers.find((i) => i.preferred)?.identifier || identifiers[0]?.identifier || '—';
      const sortedEnc = [...(v?.encounters || [])].sort(
        (a, b) => new Date(b.encounterDatetime).getTime() - new Date(a.encounterDatetime).getTime(),
      );
      const rawAge = p.person?.age;
      const age =
        typeof rawAge === 'number' && !Number.isNaN(rawAge)
          ? rawAge
          : computeAgeFromBirthdate(p.person?.birthdate);

      map.set(p.uuid, {
        patientUuid: p.uuid,
        visitUuid: v?.uuid || '',
        visitType: v?.visitType?.display || 'Inpatient',
        visitStartDatetime: v?.startDatetime || row.firstAdmissionOrTransferEncounter?.encounterDatetime || '',
        locationUuid: wardLocationUuid,
        locationName: wardName,
        displayName: p.person?.display || p.display || 'Unknown Patient',
        identifier: preferredId,
        gender: p.person?.gender || '—',
        age,
        birthdate: p.person?.birthdate ?? null,
        latestEncounterUuid: sortedEnc[0]?.uuid ?? row.firstAdmissionOrTransferEncounter?.uuid ?? null,
        latestEncounterDatetime:
          sortedEnc[0]?.encounterDatetime ?? row.firstAdmissionOrTransferEncounter?.encounterDatetime ?? null,
        bedNumber: bedByPatient.get(p.uuid) ?? null,
      });
    }

    if (map.size > 0) {
      return {
        patients: Array.from(map.values()).sort(sortWardPatients),
        strategy: bedByPatient.size > 0 ? 'Inpatient Ward + Beds' : 'Inpatient Ward API',
      };
    }
  }

  // Tier 2: Bed Management occupied beds (hydrate only patients assigned to beds in this ward)
  if (bedPatientUuids.length > 0) {
    const uniqueIds = Array.from(new Set(bedPatientUuids));
    const hydrated: WardPatient[] = [];
    for (let i = 0; i < uniqueIds.length; i += 6) {
      const batch = await Promise.all(
        uniqueIds.slice(i, i + 6).map(async (uuid) => {
          try {
            const p = await fetchPatientByUuid(uuid);
            if (!p) return null;
            return {
              ...p,
              locationUuid: wardLocationUuid,
              locationName: wardName,
              bedNumber: bedByPatient.get(uuid) ?? null,
            };
          } catch {
            return null;
          }
        }),
      );
      for (const item of batch) {
        if (item) hydrated.push(item);
      }
    }
    if (hydrated.length > 0) {
      return {
        patients: hydrated.sort(sortWardPatients),
        strategy: 'Ward Bed Management',
      };
    }
  }

  // Tier 3: Server-side location-filtered visits (strictly this ward location)
  const locationVisits = await fetchActiveWardVisits(wardLocationUuid);
  return {
    patients: locationVisits
      .map((p) => ({
        ...p,
        bedNumber: bedByPatient.get(p.patientUuid) ?? null,
      }))
      .sort(sortWardPatients),
    strategy: 'Location Active Visits',
  };
}

function sortWardPatients(a: WardPatient, b: WardPatient): number {
  if (a.bedNumber && b.bedNumber) {
    return a.bedNumber.localeCompare(b.bedNumber, undefined, { numeric: true });
  }
  if (a.bedNumber) return -1;
  if (b.bedNumber) return 1;
  return new Date(b.visitStartDatetime).getTime() - new Date(a.visitStartDatetime).getTime();
}

export async function fetchPatientByUuid(patientUuid: string): Promise<WardPatient | null> {
  const custom = 'custom:(uuid,display,identifiers:(identifier,preferred),person:(display,gender,age,birthdate))';
  const visitCustom =
    'custom:(uuid,startDatetime,stopDatetime,visitType:(display),location:(uuid,display),encounters:(uuid,encounterDatetime))';

  const [patientRes, visitRes] = await Promise.all([
    openmrsGet<RawVisit['patient']>(`${REST_BASE}/patient/${patientUuid}?v=${encodeURIComponent(custom)}`),
    openmrsGet<{ results?: RawVisit[] }>(
      `${REST_BASE}/visit?patient=${patientUuid}&includeInactive=false&v=${encodeURIComponent(visitCustom)}`,
    ),
  ]);

  if (!patientRes?.uuid) return null;
  const activeVisit = visitRes.results?.[0];
  const sortedEnc = [...(activeVisit?.encounters || [])].sort(
    (a, b) => new Date(b.encounterDatetime).getTime() - new Date(a.encounterDatetime).getTime(),
  );
  const identifiers = patientRes.identifiers || [];
  const preferredId = identifiers.find((i) => i.preferred)?.identifier || identifiers[0]?.identifier || '—';
  const rawAge = patientRes.person?.age;
  const age = typeof rawAge === 'number' && !Number.isNaN(rawAge) ? rawAge : computeAgeFromBirthdate(patientRes.person?.birthdate);

  return {
    patientUuid: patientRes.uuid,
    visitUuid: activeVisit?.uuid || '',
    visitType: activeVisit?.visitType?.display || (activeVisit ? 'Active Visit' : 'No Active Visit'),
    visitStartDatetime: activeVisit?.startDatetime || '',
    locationUuid: activeVisit?.location?.uuid ?? null,
    locationName: activeVisit?.location?.display || 'Unassigned',
    displayName: patientRes.person?.display || patientRes.display || 'Unknown Patient',
    identifier: preferredId,
    gender: patientRes.person?.gender || '—',
    age,
    birthdate: patientRes.person?.birthdate ?? null,
    latestEncounterUuid: sortedEnc[0]?.uuid ?? null,
    latestEncounterDatetime: sortedEnc[0]?.encounterDatetime ?? null,
  };
}

interface FhirBundle {
  entry?: Array<{
    resource?: {
      id?: string;
      code?: { text?: string; coding?: Array<{ code?: string; display?: string }> };
      effectiveDateTime?: string;
      issued?: string;
      valueQuantity?: { value?: number; unit?: string };
      valueString?: string;
      valueCodeableConcept?: { text?: string; coding?: Array<{ display?: string }> };
      interpretation?: Array<{ coding?: Array<{ code?: string }> }>;
      referenceRange?: Array<{ low?: { value?: number }; high?: { value?: number }; text?: string }>;
      category?: Array<{ coding?: Array<{ code?: string }> }>;
    };
  }>;
}

export async function fetchPatientVitals(patientUuid: string): Promise<VitalSnapshot> {
  const codes = Object.values(VITAL_CONCEPTS).join(',');
  const snapshot: VitalSnapshot = {
    systolicBp: null,
    diastolicBp: null,
    pulse: null,
    temperature: null,
    spo2: null,
    respiratoryRate: null,
    weight: null,
    recordedAt: null,
    alerts: [],
  };

  try {
    const bundle = await openmrsGet<FhirBundle>(
      `${FHIR_BASE}/Observation?subject:Patient=${patientUuid}&code=${codes}&_sort=-date&_count=40`,
    );

    for (const item of bundle.entry || []) {
      const r = item.resource;
      const val = r?.valueQuantity?.value;
      if (typeof val !== 'number') continue;
      const codingCodes = (r?.code?.coding || []).map((c) => c.code);
      const dt = r?.effectiveDateTime || r?.issued || null;
      if (!snapshot.recordedAt && dt) snapshot.recordedAt = dt;

      if (codingCodes.includes(VITAL_CONCEPTS.systolicBp) && snapshot.systolicBp === null) snapshot.systolicBp = val;
      if (codingCodes.includes(VITAL_CONCEPTS.diastolicBp) && snapshot.diastolicBp === null) snapshot.diastolicBp = val;
      if (codingCodes.includes(VITAL_CONCEPTS.pulse) && snapshot.pulse === null) snapshot.pulse = val;
      if (codingCodes.includes(VITAL_CONCEPTS.temperature) && snapshot.temperature === null) snapshot.temperature = val;
      if (codingCodes.includes(VITAL_CONCEPTS.spo2) && snapshot.spo2 === null) snapshot.spo2 = val;
      if (codingCodes.includes(VITAL_CONCEPTS.respiratoryRate) && snapshot.respiratoryRate === null) snapshot.respiratoryRate = val;
      if (codingCodes.includes(VITAL_CONCEPTS.weight) && snapshot.weight === null) snapshot.weight = val;
    }
  } catch {
    // Graceful fallback if FHIR is unavailable on an instance
  }

  snapshot.alerts = computeVitalAlerts(snapshot);
  return snapshot;
}

export function computeVitalAlerts(v: VitalSnapshot): VitalSnapshot['alerts'] {
  const alerts: VitalSnapshot['alerts'] = [];
  if (v.spo2 !== null) {
    if (v.spo2 < 92) alerts.push({ label: `Hypoxia SpO₂ ${v.spo2}%`, severity: 'critical' });
    else if (v.spo2 < 95) alerts.push({ label: `Low SpO₂ ${v.spo2}%`, severity: 'warning' });
  }
  if (v.systolicBp !== null) {
    if (v.systolicBp < 90) alerts.push({ label: `Hypotension BP ${v.systolicBp}/${v.diastolicBp ?? '?'}`, severity: 'critical' });
    else if (v.systolicBp >= 180) alerts.push({ label: `Hypertensive Crisis ${v.systolicBp}/${v.diastolicBp ?? '?'}`, severity: 'critical' });
    else if (v.systolicBp >= 140) alerts.push({ label: `Elevated BP ${v.systolicBp}/${v.diastolicBp ?? '?'}`, severity: 'warning' });
  }
  if (v.temperature !== null) {
    if (v.temperature >= 39.0 || v.temperature < 35.0) {
      alerts.push({ label: `Temp ${v.temperature}°C`, severity: 'critical' });
    } else if (v.temperature >= 38.0) {
      alerts.push({ label: `Febrile ${v.temperature}°C`, severity: 'warning' });
    }
  }
  if (v.pulse !== null) {
    if (v.pulse > 130 || v.pulse < 45) alerts.push({ label: `HR ${v.pulse} bpm`, severity: 'critical' });
    else if (v.pulse > 110 || v.pulse < 55) alerts.push({ label: `HR ${v.pulse} bpm`, severity: 'warning' });
  }
  if (v.respiratoryRate !== null) {
    if (v.respiratoryRate >= 25 || v.respiratoryRate <= 8) {
      alerts.push({ label: `RR ${v.respiratoryRate}/min`, severity: 'critical' });
    } else if (v.respiratoryRate >= 21) {
      alerts.push({ label: `Tachypnea RR ${v.respiratoryRate}`, severity: 'warning' });
    }
  }
  return alerts;
}

export async function fetchPatientLabResults(patientUuid: string): Promise<LabResultItem[]> {
  try {
    const bundle = await openmrsGet<FhirBundle>(
      `${FHIR_BASE}/Observation?subject:Patient=${patientUuid}&category=laboratory&_sort=-date&_count=40`,
    );

    const items: LabResultItem[] = [];
    for (const entry of bundle.entry || []) {
      const r = entry.resource;
      if (!r?.id) continue;
      let val = '';
      let unit = '';
      if (r.valueQuantity?.value !== undefined) {
        val = String(r.valueQuantity.value);
        unit = r.valueQuantity.unit || '';
      } else if (r.valueCodeableConcept) {
        val = r.valueCodeableConcept.text || r.valueCodeableConcept.coding?.[0]?.display || '';
      } else if (r.valueString) {
        val = r.valueString;
      }
      if (!val) continue;

      const rr = r.referenceRange?.[0];
      const refStr =
        rr?.text ||
        (rr?.low?.value !== undefined || rr?.high?.value !== undefined
          ? `${rr?.low?.value ?? ''}–${rr?.high?.value ?? ''}`
          : '');

      const code = r.interpretation?.[0]?.coding?.[0]?.code?.toUpperCase() || '';
      const interpretation = mapFhirInterpretation(code, r.valueQuantity?.value, rr?.low?.value, rr?.high?.value);

      items.push({
        uuid: r.id,
        name: r.code?.text || r.code?.coding?.[0]?.display || 'Lab Test',
        value: val,
        unit,
        referenceRange: refStr,
        interpretation,
        date: r.effectiveDateTime || r.issued || '',
      });
    }
    return items;
  } catch {
    return [];
  }
}

function mapFhirInterpretation(
  code: string,
  numericVal?: number,
  low?: number,
  high?: number,
): ResultInterpretation {
  if (code === 'HH' || code === 'AA') return 'CRITICAL_HIGH';
  if (code === 'LL') return 'CRITICAL_LOW';
  if (code === 'H' || code === 'A') return 'HIGH';
  if (code === 'L') return 'LOW';
  if (code === 'N') return 'NORMAL';
  if (typeof numericVal === 'number') {
    if (typeof high === 'number' && numericVal > high) return 'HIGH';
    if (typeof low === 'number' && numericVal < low) return 'LOW';
    if (typeof low === 'number' || typeof high === 'number') return 'NORMAL';
  }
  return 'UNKNOWN';
}

export async function fetchActiveDrugOrders(
  patientUuid: string,
  config: FacilityOrderConfig,
): Promise<ActiveDrugOrder[]> {
  const custom =
    'custom:(uuid,orderNumber,dateActivated,dateStopped,autoExpireDate,dose,doseUnits:(display),' +
    'route:(display),frequency:(display),duration,durationUnits:(display),quantity,quantityUnits:(display),' +
    'dosingInstructions,instructions,drug:(display,name),concept:(display),orderer:(display,person:(display)))';

  const typeParam = config.orderTypes.drugOrderTypeUuid ? `&orderTypes=${config.orderTypes.drugOrderTypeUuid}` : '';
  const data = await openmrsGet<{ results?: Array<Record<string, unknown>> }>(
    `${REST_BASE}/order?patient=${patientUuid}${typeParam}&excludeDiscontinueOrders=true&v=${encodeURIComponent(custom)}&limit=50`,
  );

  const now = Date.now();
  const active: ActiveDrugOrder[] = [];

  for (const o of data.results || []) {
    const stopped = o.dateStopped ? new Date(String(o.dateStopped)).getTime() : null;
    const expired = o.autoExpireDate ? new Date(String(o.autoExpireDate)).getTime() : null;
    if ((stopped && stopped <= now) || (expired && expired <= now)) continue;

    const drug = o.drug as { display?: string; name?: string } | undefined;
    const concept = o.concept as { display?: string } | undefined;
    const orderer = o.orderer as { display?: string; person?: { display?: string } } | undefined;

    active.push({
      uuid: String(o.uuid || ''),
      orderNumber: String(o.orderNumber || ''),
      drugName: drug?.display || drug?.name || concept?.display || 'Medication',
      conceptName: concept?.display || '',
      dose: typeof o.dose === 'number' ? o.dose : null,
      doseUnits: (o.doseUnits as { display?: string })?.display || '',
      route: (o.route as { display?: string })?.display || '',
      frequency: (o.frequency as { display?: string })?.display || '',
      duration: typeof o.duration === 'number' ? o.duration : null,
      durationUnits: (o.durationUnits as { display?: string })?.display || '',
      quantity: typeof o.quantity === 'number' ? o.quantity : null,
      quantityUnits: (o.quantityUnits as { display?: string })?.display || '',
      instructions: String(o.dosingInstructions || o.instructions || ''),
      dateActivated: String(o.dateActivated || ''),
      ordererName: orderer?.person?.display || orderer?.display || 'Clinician',
    });
  }

  return active;
}

export async function searchFormularyDrugs(query: string, signal?: AbortSignal): Promise<DrugSearchResult[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  const custom = 'custom:(uuid,name,display,strength,dosageForm:(uuid,display),concept:(uuid,display))';
  const data = await openmrsGet<{
    results?: Array<{
      uuid: string;
      name?: string;
      display?: string;
      strength?: string | null;
      dosageForm?: { display?: string } | null;
      concept?: { uuid: string; display?: string };
    }>;
  }>(`${REST_BASE}/drug?q=${encodeURIComponent(trimmed)}&v=${encodeURIComponent(custom)}&limit=15`, signal);

  return (data.results || [])
    .filter((d) => d.uuid && d.concept?.uuid)
    .map((d) => ({
      uuid: d.uuid,
      name: d.name || d.display || 'Drug',
      display: d.display || d.name || 'Drug',
      strength: d.strength ?? null,
      dosageForm: d.dosageForm?.display ?? null,
      conceptUuid: d.concept!.uuid,
      conceptDisplay: d.concept!.display || d.name || 'Drug',
    }));
}

/**
 * Atomic Order Submission (mirrors OpenMRS 3's official postOrdersOnNewEncounter / postOrders).
 *
 * SAFETY GATES:
 * 1. Requires authenticated logged-in providerUuid (no hardcoded fallback provider).
 * 2. Requires a real active visit / encounter (no hardcoded fallback encounter).
 * 3. Every order uses dynamically discovered facility UUIDs from /orderentryconfig.
 */
export async function submitOrdersAtomically(params: {
  patient: WardPatient;
  session: SessionContext;
  config: FacilityOrderConfig;
  drafts: DraftOrderItem[];
}): Promise<BatchOrderReceipt> {
  const { patient, session, config, drafts } = params;

  if (!session.authenticated || !session.providerUuid) {
    throw new Error(
      'Cannot place orders: your logged-in user account has no linked OpenMRS Provider profile. Please contact Hospital IT.',
    );
  }
  if (!patient.visitUuid && !patient.latestEncounterUuid) {
    throw new Error(
      'Cannot place orders: this patient has NO active visit or encounter in TaifaCare. Start an active visit first.',
    );
  }
  if (!config.careSettings.inpatientUuid) {
    throw new Error('Cannot place orders: facility Care Setting could not be discovered from OpenMRS.');
  }
  if (drafts.length === 0) {
    throw new Error('No orders selected to submit.');
  }

  const orderPayloads = drafts.map((d) => {
    const r = d.regimen;
    if (!r.routeUuid || !r.freqUuid || !r.doseUnitsUuid || !r.quantityUnitsUuid || !r.durationUnitsUuid) {
      throw new Error(
        `Missing OpenMRS concept mapping for ${d.drug.display}. Refresh facility metadata or check orderentryconfig.`,
      );
    }

    return {
      action: 'NEW',
      patient: patient.patientUuid,
      type: 'drugorder',
      ...(config.orderTypes.drugOrderTypeUuid ? { orderType: config.orderTypes.drugOrderTypeUuid } : {}),
      careSetting: config.careSettings.inpatientUuid,
      orderer: session.providerUuid,
      dosingType: 'org.openmrs.SimpleDosingInstructions',
      concept: d.drug.conceptUuid,
      drug: d.drug.uuid,
      dose: r.dose,
      doseUnits: r.doseUnitsUuid,
      route: r.routeUuid,
      frequency: r.freqUuid,
      duration: r.duration,
      durationUnits: r.durationUnitsUuid,
      quantity: r.quantity,
      quantityUnits: r.quantityUnitsUuid,
      dosingInstructions: r.instructions,
      instructions: r.instructions,
      orderReasonNonCoded: d.indication || r.rationale,
      numRefills: 0,
      asNeeded: false,
      urgency: 'ROUTINE',
    };
  });

  // Prefer OpenMRS 3's official atomic POST /encounter with embedded orders[]
  const locationUuid = patient.locationUuid || session.sessionLocation?.uuid;
  const orderEncTypeUuid = config.encounterTypes.orderEncounterTypeUuid;

  let encounterUuid = patient.latestEncounterUuid || '';
  const createdOrders: Array<{ uuid: string; orderNumber: string; index: number }> = [];

  if (orderEncTypeUuid && locationUuid && patient.visitUuid) {
    const encRes = await openmrsPost<{
      uuid: string;
      orders?: Array<{ uuid: string; orderNumber?: string }>;
    }>(`${REST_BASE}/encounter`, {
      patient: patient.patientUuid,
      location: locationUuid,
      encounterType: orderEncTypeUuid,
      visit: patient.visitUuid,
      obs: [],
      orders: orderPayloads,
    });
    encounterUuid = encRes.uuid;
    (encRes.orders || []).forEach((o, idx) => {
      createdOrders.push({ uuid: o.uuid, orderNumber: o.orderNumber || 'ORD', index: idx });
    });
  } else if (patient.latestEncounterUuid) {
    // Fallback strictly to patient's verified active encounter (never a hardcoded UUID)
    for (let i = 0; i < orderPayloads.length; i++) {
      const oRes = await openmrsPost<{ uuid: string; orderNumber?: string }>(`${REST_BASE}/order`, {
        ...orderPayloads[i],
        encounter: patient.latestEncounterUuid,
      });
      createdOrders.push({ uuid: oRes.uuid, orderNumber: oRes.orderNumber || 'ORD', index: i });
    }
  } else {
    throw new Error(
      'Cannot place orders: neither an Order Encounter Type nor an existing encounter on this visit was found.',
    );
  }

  return {
    id: `batch_${Date.now()}`,
    timestamp: new Date().toISOString(),
    patientUuid: patient.patientUuid,
    patientName: patient.displayName,
    patientIdentifier: patient.identifier,
    ordererName: session.displayName,
    ordererUuid: session.providerUuid,
    encounterUuid,
    items: drafts.map((d, idx) => {
      const created = createdOrders[idx];
      return {
        orderUuid: created?.uuid || '',
        orderNumber: created?.orderNumber || 'NEW',
        drugName: d.drug.display,
        summary: `${d.regimen.doseSummary} • ${d.regimen.routeDisplay} • ${d.regimen.freqDisplay} × ${d.regimen.duration}d`,
        quantity: d.regimen.quantity,
        quantityUnits: d.regimen.quantityUnitsDisplay,
      };
    }),
  };
}

export async function voidOrder(orderUuid: string): Promise<void> {
  await openmrsDelete(`${REST_BASE}/order/${orderUuid}?!purge`);
}

/**
 * Loads the patient's recorded allergy list. An empty list is reported as `unknown`
 * (never as "no known allergies"), so nurses are prompted to verify before giving meds.
 */
export async function fetchPatientAllergies(patientUuid: string): Promise<AllergyStatus> {
  try {
    const data = await openmrsGet<{
      results?: Array<{
        uuid: string;
        allergen?: { codedAllergen?: { display?: string }; nonCodedAllergen?: string | null };
        severity?: { display?: string } | null;
        reactions?: Array<{ reaction?: { display?: string } }>;
      }>;
    }>(`${REST_BASE}/patient/${patientUuid}/allergy?v=full`);

    const items: AllergyItem[] = (data.results || []).map((r) => ({
      uuid: r.uuid,
      allergen: r.allergen?.nonCodedAllergen || r.allergen?.codedAllergen?.display || 'Unknown allergen',
      severity: r.severity?.display || '',
      reactions: (r.reactions || []).map((x) => x.reaction?.display || '').filter(Boolean),
    }));
    return { state: items.length > 0 ? 'recorded' : 'unknown', items };
  } catch {
    return { state: 'error', items: [] };
  }
}

function computeAgeFromBirthdate(birthdate?: string | null): number | null {
  if (!birthdate) return null;
  const dob = new Date(birthdate);
  if (Number.isNaN(dob.getTime())) return null;
  const diffMs = Date.now() - dob.getTime();
  return Math.max(0, Math.floor(diffMs / (1000 * 60 * 60 * 24 * 365.25)));
}
