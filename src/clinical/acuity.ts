import { getShiftSlotsForOrder, getTodayDateKey, loadLocalEmarRecords, parseEmarFromNotes } from '../api/nursingApi';
import type {
  ActiveDrugOrder,
  ConsciousnessLevel,
  EmarAdminRecord,
  HandoverPatientSummary,
  LabResultItem,
  News2Result,
  NursingNoteItem,
  VitalSnapshot,
} from '../api/types';
import { computeNews2 } from './news2';

/**
 * Derives NEWS2 from the latest stored observations. Supplemental O₂ and ACVPU are read from the
 * bedside note saved with those vitals (within 15 min); otherwise Air + Alert is assumed.
 */
export function deriveNews2(vitals: VitalSnapshot | null, notes: NursingNoteItem[] = []): News2Result | null {
  if (!vitals || !vitals.recordedAt) return null;
  const hasAny = [vitals.respiratoryRate, vitals.spo2, vitals.systolicBp, vitals.pulse, vitals.temperature].some(
    (v) => v !== null,
  );
  if (!hasAny) return null;

  const recordedMs = new Date(vitals.recordedAt).getTime();
  let onO2 = false;
  let consciousness: ConsciousnessLevel = 'Alert';
  const linked = notes.find(
    (n) =>
      n.date &&
      n.text.includes('[Nursing Bedside:') &&
      Math.abs(new Date(n.date).getTime() - recordedMs) < 15 * 60000,
  );
  if (linked) {
    onO2 = linked.text.includes('On Supplemental O₂');
    const m = linked.text.match(/ACVPU:\s*(Confusion|Voice|Pain|Unresponsive)/);
    if (m) consciousness = m[1] as ConsciousnessLevel;
  }

  return computeNews2({
    respiratoryRate: vitals.respiratoryRate,
    spo2: vitals.spo2,
    onSupplementalO2: onO2,
    systolicBp: vitals.systolicBp,
    pulse: vitals.pulse,
    consciousness,
    temperature: vitals.temperature,
  });
}

export function news2Points(result: News2Result | null, parameter: string): number {
  return result?.breakdown.find((b) => b.parameter === parameter)?.points ?? 0;
}

export function isNews2Escalation(result: News2Result | null): boolean {
  return Boolean(result && (result.risk === 'HIGH' || result.risk === 'MEDIUM' || result.hasSingleRedParam));
}

export type ObsFreshnessState = 'none' | 'fresh' | 'due' | 'overdue';

export interface ObsFreshness {
  state: ObsFreshnessState;
  label: string;
}

/** Obs are "due" at 6h and "overdue" at 12h (OpenMRS vitals default threshold). */
export function obsFreshness(recordedAt: string | null, now = Date.now()): ObsFreshness {
  if (!recordedAt) return { state: 'none', label: 'No obs' };
  const hrs = (now - new Date(recordedAt).getTime()) / 3600000;
  const label = formatAgo(recordedAt, now);
  if (hrs >= 12) return { state: 'overdue', label };
  if (hrs >= 6) return { state: 'due', label };
  return { state: 'fresh', label };
}

export function formatAgo(iso: string, now = Date.now()): string {
  const diffMin = Math.max(0, Math.floor((now - new Date(iso).getTime()) / 60000));
  if (diffMin < 1) return 'just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  const hrs = Math.floor(diffMin / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
}

/** Hospital day counting: admission day = Day 1. */
export function lengthOfStayDays(startIso: string): number | null {
  if (!startIso) return null;
  const t = new Date(startIso).getTime();
  if (Number.isNaN(t)) return null;
  return Math.max(1, Math.floor((Date.now() - t) / 86400000) + 1);
}

export function slotToDate(slot: string, base: Date): Date | null {
  if (slot === 'STAT') return null;
  const [h, m] = slot.split(':').map(Number);
  const d = new Date(base);
  d.setHours(h, m || 0, 0, 0);
  return d;
}

export type SlotState = 'given' | 'held' | 'refused' | 'overdue' | 'due' | 'upcoming';

/** A dose is "due" within ±60 min of its slot and "overdue" after that. */
export function getSlotState(slot: string, record: EmarAdminRecord | undefined, now: Date): SlotState {
  if (record) {
    if (record.status === 'GIVEN') return 'given';
    if (record.status === 'HELD') return 'held';
    return 'refused';
  }
  const t = slotToDate(slot, now);
  if (!t) return 'due';
  const diffMin = (now.getTime() - t.getTime()) / 60000;
  if (diffMin > 60) return 'overdue';
  if (diffMin >= -60) return 'due';
  return 'upcoming';
}

export function buildEmarRecordMap(patientUuid: string, notes: NursingNoteItem[]): Map<string, EmarAdminRecord> {
  const dateKey = getTodayDateKey();
  const map = new Map<string, EmarAdminRecord>();
  for (const r of parseEmarFromNotes(notes, dateKey)) map.set(`${r.orderUuid}::${r.slotLabel}`, r);
  for (const r of loadLocalEmarRecords(patientUuid, dateKey)) map.set(`${r.orderUuid}::${r.slotLabel}`, r);
  return map;
}

export interface MedsDueSummary {
  total: number;
  documented: number;
  due: number;
  overdue: number;
}

export function summarizeMedsDue(
  patientUuid: string,
  orders: ActiveDrugOrder[],
  notes: NursingNoteItem[],
  now = new Date(),
): MedsDueSummary {
  const map = buildEmarRecordMap(patientUuid, notes);
  const summary: MedsDueSummary = { total: 0, documented: 0, due: 0, overdue: 0 };
  for (const o of orders) {
    for (const slot of getShiftSlotsForOrder(o)) {
      summary.total += 1;
      const st = getSlotState(slot, map.get(`${o.uuid}::${slot}`), now);
      if (st === 'given' || st === 'held' || st === 'refused') summary.documented += 1;
      else if (st === 'overdue') summary.overdue += 1;
      else if (st === 'due') summary.due += 1;
    }
  }
  return summary;
}

export function isCriticalLab(l: LabResultItem): boolean {
  return l.interpretation === 'CRITICAL_HIGH' || l.interpretation === 'CRITICAL_LOW';
}

export function isAbnormalLab(l: LabResultItem): boolean {
  return l.interpretation === 'HIGH' || l.interpretation === 'LOW' || isCriticalLab(l);
}

export function isIvOrder(o: ActiveDrugOrder): boolean {
  const r = o.route.toLowerCase();
  return r.includes('intravenous') || /\biv\b/.test(r);
}

/** Composite acuity used to sort census & handover (sickest first). */
export function acuityScore(s: HandoverPatientSummary): number {
  const news = deriveNews2(s.vitals, s.notes);
  let score = news ? news.score * 10 + (news.hasSingleRedParam ? 15 : 0) : 0;
  for (const a of s.vitals?.alerts || []) score += a.severity === 'critical' ? 8 : 3;
  score += s.labs.filter(isCriticalLab).length * 6;
  score += summarizeMedsDue(s.patient.patientUuid, s.activeOrders, s.notes).overdue * 4;
  return score;
}

export function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0] || '';
  const last = parts.length > 1 ? parts[parts.length - 1][0] || '' : '';
  return `${first}${last}`.toUpperCase();
}

export function genderLabel(g: string): string {
  const v = g.toUpperCase();
  if (v === 'F') return 'Female';
  if (v === 'M') return 'Male';
  return g || '—';
}
