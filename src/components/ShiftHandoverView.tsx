import { useMemo, useState } from 'react';
import { AlertOctagon, AlertTriangle, Check, ClipboardList, Copy, Printer, RefreshCw } from 'lucide-react';
import { loadShiftHandoverNotes, saveShiftHandoverNote } from '../api/nursingApi';
import type { HandoverPatientSummary, SessionContext, WardPatient } from '../api/types';
import {
  acuityScore,
  deriveNews2,
  isAbnormalLab,
  isCriticalLab,
  isIvOrder,
  lengthOfStayDays,
  summarizeMedsDue,
} from '../clinical/acuity';
import { printWardHandoverSheet } from '../utils/printHandover';
import { BedChip, FreshnessTag, News2Chip } from './ClinicalChips';

interface ShiftHandoverViewProps {
  patients: WardPatient[];
  census: Record<string, HandoverPatientSummary>;
  censusLoading: boolean;
  censusProgress: { loaded: number; total: number };
  wardName: string;
  hasUnit: boolean;
  session: SessionContext | null;
  onOpenPatient: (p: WardPatient) => void;
  onReload: () => void;
}

export function ShiftHandoverView({
  patients,
  census,
  censusLoading,
  censusProgress,
  wardName,
  hasUnit,
  session,
  onOpenPatient,
  onReload,
}: ShiftHandoverViewProps) {
  const [notesMap, setNotesMap] = useState<Record<string, string>>(() => loadShiftHandoverNotes());
  const [copied, setCopied] = useState(false);

  const summaries = useMemo(
    () =>
      patients
        .map((p) => census[p.patientUuid])
        .filter((s): s is HandoverPatientSummary => Boolean(s))
        .sort((a, b) => acuityScore(b) - acuityScore(a)),
    [patients, census],
  );

  function updateNote(uuid: string, val: string) {
    setNotesMap((prev) => ({ ...prev, [uuid]: val }));
    saveShiftHandoverNote(uuid, val);
  }

  function copyText() {
    const lines = [
      `SBAR SHIFT HANDOVER · ${wardName} · ${new Date().toLocaleString()}`,
      `Handed over by: ${session?.displayName || 'Nurse'}`,
      '',
      ...summaries.map((s) => {
        const news = deriveNews2(s.vitals, s.notes);
        const meds = summarizeMedsDue(s.patient.patientUuid, s.activeOrders, s.notes);
        const alerts = s.vitals?.alerts.map((a) => a.label).join(', ') || 'Obs stable';
        const crit = s.labs.filter(isCriticalLab).map((l) => `${l.name} ${l.value}`).join(', ');
        return [
          `${s.patient.bedNumber ? `Bed ${s.patient.bedNumber} · ` : ''}${s.patient.displayName} (${s.patient.age ?? '?'}y ${s.patient.gender}, ${s.patient.identifier})`,
          `  S: NEWS2 ${news ? news.score : 'n/a'} · ${alerts}`,
          `  B: ${s.activeOrders.length} active meds (${s.activeOrders.filter(isIvOrder).length} IV) · ${meds.overdue} overdue, ${meds.due} due`,
          `  A: ${crit ? `Critical labs: ${crit}` : 'No critical labs'}`,
          `  R: ${notesMap[s.patient.patientUuid] || 'Continue current plan'}`,
        ].join('\n');
      }),
    ];
    navigator.clipboard.writeText(lines.join('\n'));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  if (!hasUnit) {
    return (
      <div className="mx-auto max-w-2xl px-6 py-20 text-center">
        <ClipboardList className="mx-auto h-10 w-10 text-slate-300" />
        <p className="mt-3 text-sm font-semibold text-slate-700">Choose a unit first</p>
        <p className="mt-1 text-xs text-slate-500">Handover is prepared for the unit selected in the header.</p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-[22px] font-bold tracking-tight text-slate-900">Shift handover</h2>
          <p className="mt-0.5 text-[13px] text-slate-500">
            {wardName} · SBAR · sickest patients first · {summaries.length} of {patients.length} ready
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onReload}
            disabled={censusLoading}
            className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${censusLoading ? 'animate-spin' : ''}`} />
            {censusLoading ? `Loading ${censusProgress.loaded}/${censusProgress.total}` : 'Refresh'}
          </button>
          <button
            type="button"
            onClick={copyText}
            disabled={summaries.length === 0}
            className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
            {copied ? 'Copied' : 'Copy as text'}
          </button>
          <button
            type="button"
            disabled={summaries.length === 0}
            onClick={() =>
              printWardHandoverSheet({
                facilityName: session?.sessionLocation?.display || 'TaifaCare Facility',
                wardName,
                nurseName: session?.displayName || 'Ward Nurse',
                summaries,
                handoverNotes: notesMap,
              })
            }
            className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-bold text-white shadow-xs hover:bg-teal-700 disabled:opacity-50"
          >
            <Printer className="h-3.5 w-3.5" />
            Print A4
          </button>
        </div>
      </div>

      {summaries.length === 0 ? (
        <div className="rounded-2xl bg-white px-6 py-16 text-center text-[13px] text-slate-500 ring-1 ring-slate-200">
          {censusLoading ? 'Gathering observations, results and medications…' : `No patients in ${wardName}.`}
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
          <div className="hidden grid-cols-[260px_1fr_1fr_1fr_1.25fr] gap-4 border-b border-slate-200 bg-slate-50/80 px-5 py-2.5 text-[10.5px] font-bold tracking-[0.07em] text-slate-500 uppercase lg:grid">
            <span>Patient</span>
            <span>S · Situation</span>
            <span>B · Medications</span>
            <span>A · Results</span>
            <span>R · Plan for next shift</span>
          </div>
          {summaries.map((s) => {
            const news = deriveNews2(s.vitals, s.notes);
            const meds = summarizeMedsDue(s.patient.patientUuid, s.activeOrders, s.notes);
            const crit = s.labs.filter(isCriticalLab);
            const abn = s.labs.filter((l) => isAbnormalLab(l) && !isCriticalLab(l));
            const iv = s.activeOrders.filter(isIvOrder).length;
            const los = lengthOfStayDays(s.patient.visitStartDatetime);
            return (
              <div
                key={s.patient.patientUuid}
                className="grid grid-cols-1 gap-4 border-b border-slate-100 px-5 py-4 last:border-0 lg:grid-cols-[260px_1fr_1fr_1fr_1.25fr]"
              >
                <button type="button" onClick={() => onOpenPatient(s.patient)} className="flex items-start gap-3 text-left">
                  <BedChip bed={s.patient.bedNumber} />
                  <div className="min-w-0">
                    <div className="truncate text-[13.5px] font-bold text-slate-900 hover:text-teal-700">
                      {s.patient.displayName}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{s.patient.identifier}</div>
                    <div className="text-[11.5px] text-slate-500">
                      {s.patient.age ?? '?'}y · {s.patient.gender}
                      {los ? ` · Day ${los}` : ''}
                    </div>
                  </div>
                </button>

                <div className="space-y-1.5 text-[12.5px]">
                  <div className="flex items-center gap-2">
                    <News2Chip result={news} size="sm" />
                    <FreshnessTag recordedAt={s.vitals?.recordedAt ?? null} />
                  </div>
                  {(s.vitals?.alerts || []).slice(0, 3).map((a, i) => (
                    <div
                      key={i}
                      className={`flex items-center gap-1.5 font-semibold ${a.severity === 'critical' ? 'text-rose-700' : 'text-amber-800'}`}
                    >
                      {a.severity === 'critical' ? <AlertOctagon className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                      {a.label}
                    </div>
                  ))}
                </div>

                <div className="space-y-1 text-[12.5px] text-slate-700">
                  <div className="flex flex-wrap gap-1.5">
                    <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold">
                      {s.activeOrders.length} active
                    </span>
                    {iv > 0 && <span className="rounded-md bg-blue-100 px-1.5 py-0.5 text-[11px] font-bold text-blue-700">{iv} IV</span>}
                    {meds.overdue > 0 && (
                      <span className="rounded-md bg-rose-600 px-1.5 py-0.5 text-[11px] font-bold text-white">{meds.overdue} overdue</span>
                    )}
                    {meds.due > 0 && (
                      <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-900">{meds.due} due</span>
                    )}
                  </div>
                  {s.activeOrders.slice(0, 3).map((o) => (
                    <div key={o.uuid} className="truncate">
                      {o.drugName} <span className="text-slate-400">· {o.frequency}</span>
                    </div>
                  ))}
                  {s.activeOrders.length > 3 && <div className="text-[11px] text-slate-400">+{s.activeOrders.length - 3} more</div>}
                </div>

                <div className="space-y-1 text-[12.5px]">
                  {crit.length === 0 && abn.length === 0 ? (
                    <span className="text-slate-400">No abnormal results</span>
                  ) : (
                    [...crit, ...abn].slice(0, 3).map((l) => (
                      <div key={l.uuid} className={`truncate font-semibold ${isCriticalLab(l) ? 'text-rose-700' : 'text-amber-800'}`}>
                        {l.name}: {l.value} {l.unit}
                      </div>
                    ))
                  )}
                </div>

                <textarea
                  rows={3}
                  value={notesMap[s.patient.patientUuid] || ''}
                  onChange={(e) => updateNote(s.patient.patientUuid, e.target.value)}
                  placeholder="Pending results, theatre time, line/catheter due, watch BP, family update…"
                  className="w-full resize-none rounded-xl border border-slate-200 bg-slate-50 p-2.5 text-[12.5px] text-slate-800 focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
