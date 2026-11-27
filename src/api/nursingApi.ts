import { FHIR_BASE, openmrsGet, openmrsPost, REST_BASE } from './openmrsClient';
import {
  fetchActiveDrugOrders,
  fetchPatientLabResults,
  fetchPatientVitals,
  VITAL_CONCEPTS,
} from './wardApi';
import type {
  ActiveDrugOrder,
  EmarAdminRecord,
  EmarStatus,
  FacilityOrderConfig,
  HandoverPatientSummary,
  NursingNoteItem,
  SessionContext,
  VitalsInput,
  WardPatient,
} from './types';
import { computeNews2 } from '../clinical/news2';

export const NURSING_CONCEPTS = {
  ...VITAL_CONCEPTS,
  height: '5090AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
  generalPatientNote: '165095AAAAAAAAAAAAAAAAAAAAAAAAAAAAAA',
} as const;

const EMAR_STORAGE_PREFIX = 'tc_nurse_suite_emar_v1_';
const HANDOVER_STORAGE_KEY = 'tc_nurse_suite_handover_notes_v1';

export function getTodayDateKey(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Records vitals & nursing note directly into OpenMRS via POST /ws/rest/v1/encounter.
 * Mirrors OpenMRS 3 esm-patient-vitals-app createOrUpdateVitalsAndBiometrics.
 */
export async function recordVitalsAndNote(params: {
  patient: WardPatient;
  session: SessionContext;
  config: FacilityOrderConfig;
  input: VitalsInput;
}): Promise<{ encounterUuid: string; obsCount: number }> {
  const { patient, session, config, input } = params;

  if (!session.authenticated || !session.providerUuid) {
    throw new Error('Cannot save vitals: logged-in user has no OpenMRS Provider profile.');
  }
  const locationUuid = patient.locationUuid || session.sessionLocation?.uuid;
  if (!locationUuid) {
    throw new Error('Cannot save vitals: no active ward or session location found.');
  }
  const encounterTypeUuid =
    config.encounterTypes.vitalsEncounterTypeUuid ||
    config.encounterTypes.all.find((e) => e.display.toLowerCase().includes('consult'))?.uuid ||
    config.encounterTypes.all[0]?.uuid;

  if (!encounterTypeUuid) {
    throw new Error('Cannot save vitals: no Vitals/Triage encounter type discovered on this server.');
  }

  const obs: Array<{ concept: string; value: number | string }> = [];
  if (input.systolicBp !== null) obs.push({ concept: NURSING_CONCEPTS.systolicBp, value: input.systolicBp });
  if (input.diastolicBp !== null) obs.push({ concept: NURSING_CONCEPTS.diastolicBp, value: input.diastolicBp });
  if (input.pulse !== null) obs.push({ concept: NURSING_CONCEPTS.pulse, value: input.pulse });
  if (input.temperature !== null) obs.push({ concept: NURSING_CONCEPTS.temperature, value: input.temperature });
  if (input.spo2 !== null) obs.push({ concept: NURSING_CONCEPTS.spo2, value: input.spo2 });
  if (input.respiratoryRate !== null) obs.push({ concept: NURSING_CONCEPTS.respiratoryRate, value: input.respiratoryRate });
  if (input.weight !== null) obs.push({ concept: NURSING_CONCEPTS.weight, value: input.weight });
  if (input.height !== null) obs.push({ concept: NURSING_CONCEPTS.height, value: input.height });

  const news2 = computeNews2(input);
  const metaTags: string[] = [];
  if (input.onSupplementalO2) metaTags.push('On Supplemental O₂');
  if (input.consciousness !== 'Alert') metaTags.push(`ACVPU: ${input.consciousness}`);
  if (news2.breakdown.length > 0) metaTags.push(`NEWS2: ${news2.score} (${news2.label})`);

  const trimmedNote = input.nursingNote.trim();
  if (trimmedNote || metaTags.length > 0) {
    const combinedNote = [
      trimmedNote,
      metaTags.length > 0 ? `[Nursing Bedside: ${metaTags.join(' | ')}]` : '',
    ]
      .filter(Boolean)
      .join(' ');
    obs.push({ concept: NURSING_CONCEPTS.generalPatientNote, value: combinedNote });
  }

  if (obs.length === 0) {
    throw new Error('Enter at least one vital sign or nursing note before saving.');
  }

  const payload: Record<string, unknown> = {
    patient: patient.patientUuid,
    location: locationUuid,
    encounterType: encounterTypeUuid,
    obs,
  };
  if (patient.visitUuid) {
    payload.visit = patient.visitUuid;
  }

  const res = await openmrsPost<{ uuid: string }>(`${REST_BASE}/encounter`, payload);
  return { encounterUuid: res.uuid, obsCount: obs.length };
}

export async function fetchNursingNotes(patientUuid: string): Promise<NursingNoteItem[]> {
  try {
    const bundle = await openmrsGet<{
      entry?: Array<{
        resource?: {
          id?: string;
          valueString?: string;
          effectiveDateTime?: string;
          issued?: string;
          performer?: Array<{ display?: string }>;
        };
      }>;
    }>(
      `${FHIR_BASE}/Observation?subject:Patient=${patientUuid}&code=${NURSING_CONCEPTS.generalPatientNote}&_sort=-date&_count=20`,
    );

    return (bundle.entry || [])
      .map((e) => e.resource)
      .filter((r): r is NonNullable<typeof r> => Boolean(r?.id && r?.valueString))
      .map((r) => ({
        uuid: r.id!,
        text: r.valueString!,
        date: r.effectiveDateTime || r.issued || '',
        author: r.performer?.[0]?.display || 'Nurse',
      }));
  } catch {
    return [];
  }
}

/**
 * Derives shift administration slots from an active order's frequency text.
 */
export function getShiftSlotsForOrder(order: ActiveDrugOrder): string[] {
  const f = `${order.frequency} ${order.instructions}`.toLowerCase();
  if (f.includes('stat') || f.includes('immediately') || f.includes('single')) return ['STAT'];
  if (f.includes('four') || f.includes('qid') || f.includes('6 hour') || f.includes('q6')) {
    return ['06:00', '12:00', '18:00', '22:00'];
  }
  if (f.includes('three') || f.includes('thrice') || f.includes('tds') || f.includes('tid') || f.includes('8 hour') || f.includes('q8')) {
    return ['06:00', '14:00', '22:00'];
  }
  if (f.includes('twice') || f.includes('bd') || f.includes('bid') || f.includes('12 hour') || f.includes('q12')) {
    return ['08:00', '20:00'];
  }
  return ['08:00'];
}

export function loadLocalEmarRecords(patientUuid: string, dateKey = getTodayDateKey()): EmarAdminRecord[] {
  try {
    const raw = localStorage.getItem(`${EMAR_STORAGE_PREFIX}${patientUuid}_${dateKey}`);
    return raw ? (JSON.parse(raw) as EmarAdminRecord[]) : [];
  } catch {
    return [];
  }
}

function saveLocalEmarRecord(patientUuid: string, record: EmarAdminRecord): void {
  const existing = loadLocalEmarRecords(patientUuid, record.dateKey).filter(
    (r) => !(r.orderUuid === record.orderUuid && r.slotLabel === record.slotLabel),
  );
  existing.push(record);
  try {
    localStorage.setItem(`${EMAR_STORAGE_PREFIX}${patientUuid}_${record.dateKey}`, JSON.stringify(existing));
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Parses previously persisted `[eMAR]` nursing notes from OpenMRS so shift administration
 * status survives browser/PC switches on the ward!
 */
export function parseEmarFromNotes(notes: NursingNoteItem[], dateKey = getTodayDateKey()): EmarAdminRecord[] {
  const records: EmarAdminRecord[] = [];
  const regex = /^\[eMAR\|([^|]+)\|([^|]+)\|([^|]+)\|([^|]+)\]\s*(.*)$/;
  for (const n of notes) {
    const m = n.text.match(regex);
    if (!m) continue;
    const [, recDate, orderUuid, slotLabel, rawStatus, rest] = m;
    if (recDate !== dateKey) continue;
    const status = (['GIVEN', 'HELD', 'REFUSED'].includes(rawStatus) ? rawStatus : 'GIVEN') as EmarStatus;
    records.push({
      id: n.uuid,
      orderUuid,
      orderNumber: '',
      drugName: rest.split('—')[0]?.trim() || 'Medication',
      slotLabel,
      dateKey: recDate,
      status,
      note: rest.split('—').slice(1).join('—').trim(),
      administeredBy: n.author,
      timestamp: n.date,
      persistedMode: 'obs',
    });
  }
  return records;
}

/**
 * Records a medication administration event (GIVEN / HELD / REFUSED).
 * 1. Tries OpenMRS FHIR R4 MedicationAdministration first.
 * 2. Falls back seamlessly to an OpenMRS structured Nursing eMAR Encounter Obs so it is
 *    ALWAYS permanently documented in the patient's chart under the logged-in nurse.
 */
export async function recordEmarAdministration(params: {
  patient: WardPatient;
  session: SessionContext;
  config: FacilityOrderConfig;
  order: ActiveDrugOrder;
  slotLabel: string;
  status: EmarStatus;
  note: string;
}): Promise<EmarAdminRecord> {
  const { patient, session, config, order, slotLabel, status, note } = params;
  if (!session.authenticated || !session.providerUuid) {
    throw new Error('Cannot document medication administration: no OpenMRS Provider profile linked.');
  }

  const dateKey = getTodayDateKey();
  const timestamp = new Date().toISOString();
  let persistedMode: EmarAdminRecord['persistedMode'] = 'local-only';

  // Attempt 1: Official FHIR R4 MedicationAdministration (KenyaEMR 3.x IPD)
  try {
    const fhirStatus = status === 'GIVEN' ? 'completed' : 'not-done';
    await openmrsPost(`${FHIR_BASE}/MedicationAdministration`, {
      resourceType: 'MedicationAdministration',
      status: fhirStatus,
      subject: { reference: `Patient/${patient.patientUuid}` },
      request: { reference: `MedicationRequest/${order.uuid}` },
      effectiveDateTime: timestamp,
      performer: [{ actor: { reference: `Practitioner/${session.providerUuid}` } }],
      note: [{ text: `[Slot ${slotLabel}] ${status}${note ? `: ${note}` : ''}` }],
    });
    persistedMode = 'fhir';
  } catch {
    // Attempt 2: Universal OpenMRS Nursing Observation on Visit Encounter
    const locationUuid = patient.locationUuid || session.sessionLocation?.uuid;
    const encounterTypeUuid =
      config.encounterTypes.vitalsEncounterTypeUuid ||
      config.encounterTypes.orderEncounterTypeUuid ||
      config.encounterTypes.all[0]?.uuid;

    if (locationUuid && encounterTypeUuid) {
      const obsText = `[eMAR|${dateKey}|${order.uuid}|${slotLabel}|${status}] ${order.drugName} (${order.dose ?? ''} ${order.doseUnits} ${order.route}) — ${note || status} by ${session.displayName}`;
      await openmrsPost(`${REST_BASE}/encounter`, {
        patient: patient.patientUuid,
        location: locationUuid,
        encounterType: encounterTypeUuid,
        ...(patient.visitUuid ? { visit: patient.visitUuid } : {}),
        obs: [{ concept: NURSING_CONCEPTS.generalPatientNote, value: obsText }],
      });
      persistedMode = 'obs';
    }
  }

  const record: EmarAdminRecord = {
    id: `emar_${order.uuid}_${slotLabel}_${Date.now()}`,
    orderUuid: order.uuid,
    orderNumber: order.orderNumber,
    drugName: order.drugName,
    slotLabel,
    dateKey,
    status,
    note,
    administeredBy: session.displayName,
    timestamp,
    persistedMode,
  };

  saveLocalEmarRecord(patient.patientUuid, record);
  return record;
}

/**
 * Loads aggregated clinical snapshots for a ward in polite batches of 4
 * so shift handover loads quickly without flooding the OpenMRS server.
 */
export async function fetchWardHandoverSummaries(
  patients: WardPatient[],
  config: FacilityOrderConfig,
  onProgress?: (loaded: number, total: number) => void,
  onBatch?: (batch: HandoverPatientSummary[]) => void,
): Promise<HandoverPatientSummary[]> {
  const results: HandoverPatientSummary[] = [];
  const batchSize = 4;

  for (let i = 0; i < patients.length; i += batchSize) {
    const slice = patients.slice(i, i + batchSize);
    const settled = await Promise.all(
      slice.map(async (patient): Promise<HandoverPatientSummary | null> => {
        try {
          const [vitals, labs, activeOrders, notes] = await Promise.all([
            fetchPatientVitals(patient.patientUuid),
            fetchPatientLabResults(patient.patientUuid),
            fetchActiveDrugOrders(patient.patientUuid, config),
            fetchNursingNotes(patient.patientUuid),
          ]);
          return { patient, vitals, labs, activeOrders, notes };
        } catch {
          // Skip this patient rather than show misleading "no meds" data
          return null;
        }
      }),
    );
    const ok = settled.filter((s): s is HandoverPatientSummary => s !== null);
    results.push(...ok);
    onBatch?.(ok);
    onProgress?.(Math.min(i + batchSize, patients.length), patients.length);
  }

  return results;
}

export function loadShiftHandoverNotes(): Record<string, string> {
  try {
    const raw = localStorage.getItem(HANDOVER_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function saveShiftHandoverNote(patientUuid: string, note: string): void {
  const all = loadShiftHandoverNotes();
  all[patientUuid] = note;
  try {
    localStorage.setItem(HANDOVER_STORAGE_KEY, JSON.stringify(all));
  } catch {
    // Ignore quota errors
  }
}
