import { useEffect, useMemo, useState } from 'react';
import { Ban, Check, CheckCircle2, Info, Loader2, PauseCircle, ShieldCheck, X } from 'lucide-react';
import { getShiftSlotsForOrder, getTodayDateKey, recordEmarAdministration } from '../api/nursingApi';
import type {
  ActiveDrugOrder,
  EmarAdminRecord,
  EmarStatus,
  FacilityOrderConfig,
  NursingNoteItem,
  SessionContext,
  WardPatient,
} from '../api/types';
import { buildEmarRecordMap, getSlotState, initialsOf, isIvOrder, slotToDate, type SlotState } from '../clinical/acuity';

const COLUMNS = ['STAT', '06:00', '08:00', '12:00', '14:00', '18:00', '20:00', '22:00'];
const RIGHTS = [
  'Right patient: ID band checked against chart',
  'Right drug: label matches order',
  'Right dose: strength & volume verified',
  'Right route',
  'Right time',
];
const PERSIST_LABEL: Record<EmarAdminRecord['persistedMode'], string> = {
  fhir: 'Saved to OpenMRS (FHIR MedicationAdministration)',
  obs: 'Saved to OpenMRS (nursing observation)',
  'local-only': 'Saved on this device only. NOT synced to OpenMRS.',
};

interface MarGridProps {
  patient: WardPatient;
  session: SessionContext;
  config: FacilityOrderConfig;
  activeOrders: ActiveDrugOrder[];
  notes: NursingNoteItem[];
  onRecorded: () => void;
}

interface ActiveCell {
  order: ActiveDrugOrder;
  slot: string;
  record?: EmarAdminRecord;
}

export function MarGrid({ patient, session, config, activeOrders, notes, onRecorded }: MarGridProps) {
  const [version, setVersion] = useState(0);
  const [now, setNow] = useState(() => new Date());
  const [active, setActive] = useState<ActiveCell | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(id);
  }, []);

  const recordMap = useMemo(() => {
    void version;
    return buildEmarRecordMap(patient.patientUuid, notes);
  }, [patient.patientUuid, notes, version]);

  const nowColumn = useMemo(() => {
    let best = COLUMNS[1];
    let bestDiff = Infinity;
    for (const c of COLUMNS) {
      const d = slotToDate(c, now);
      if (!d) continue;
      const diff = Math.abs(d.getTime() - now.getTime());
      if (diff < bestDiff) {
        bestDiff = diff;
        best = c;
      }
    }
    return best;
  }, [now]);

  const stats = useMemo(() => {
    const s = { total: 0, done: 0, due: 0, overdue: 0 };
    for (const o of activeOrders) {
      for (const slot of getShiftSlotsForOrder(o)) {
        s.total += 1;
        const st = getSlotState(slot, recordMap.get(`${o.uuid}::${slot}`), now);
        if (st === 'given' || st === 'held' || st === 'refused') s.done += 1;
        else if (st === 'overdue') s.overdue += 1;
        else if (st === 'due') s.due += 1;
      }
    }
    return s;
  }, [activeOrders, recordMap, now]);

  const hasStat = activeOrders.some((o) => getShiftSlotsForOrder(o).includes('STAT'));
  const columns = hasStat ? COLUMNS : COLUMNS.slice(1);
  const gridTemplate = `minmax(240px, 1.8fr) repeat(${columns.length}, minmax(78px, 1fr))`;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-white px-5 py-4 shadow-xs ring-1 ring-slate-200">
        <div>
          <h3 className="text-[15px] font-bold text-slate-900">Medication administration record</h3>
          <p className="text-[12.5px] text-slate-500">
            {new Date(getTodayDateKey()).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })} ·
            Select a cell to document. Every dose is signed as {session.displayName}.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatPill tone="rose" label="Overdue" value={stats.overdue} />
          <StatPill tone="amber" label="Due now" value={stats.due} />
          <StatPill tone="emerald" label="Documented" value={`${stats.done}/${stats.total}`} />
        </div>
      </div>

      {/* Grid */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
        {activeOrders.length === 0 ? (
          <div className="px-6 py-16 text-center text-[13px] text-slate-500">
            No active medication orders. Use the Orders tab to prescribe.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <div className="min-w-[900px]">
              {/* Column headers */}
              <div className="grid border-b border-slate-200 bg-slate-50/80" style={{ gridTemplateColumns: gridTemplate }}>
                <div className="px-4 py-2.5 text-[10.5px] font-bold tracking-[0.07em] text-slate-500 uppercase">
                  Medication
                </div>
                {columns.map((c) => (
                  <div
                    key={c}
                    className={`flex flex-col items-center justify-center py-2 text-[12px] font-bold tabular-nums ${
                      c === nowColumn ? 'bg-teal-600 text-white' : 'text-slate-600'
                    }`}
                  >
                    {c === 'STAT' ? 'Once' : c}
                    {c === nowColumn && <span className="text-[9px] font-extrabold tracking-wider">NOW</span>}
                  </div>
                ))}
              </div>

              {/* Rows */}
              {activeOrders.map((order) => {
                const slots = getShiftSlotsForOrder(order);
                return (
                  <div
                    key={order.uuid}
                    className="grid border-b border-slate-100 last:border-0"
                    style={{ gridTemplateColumns: gridTemplate }}
                  >
                    <div className="px-4 py-3">
                      <div className="flex items-center gap-1.5">
                        <span className="text-[13px] font-semibold text-slate-900">{order.drugName}</span>
                        {isIvOrder(order) && (
                          <span className="rounded bg-blue-100 px-1 text-[10px] font-bold text-blue-700">IV</span>
                        )}
                      </div>
                      <div className="text-[12px] text-slate-600">
                        {order.dose ?? ''} {order.doseUnits} · {order.route} · {order.frequency}
                      </div>
                      <div className="font-mono text-[10.5px] text-slate-400">{order.orderNumber}</div>
                    </div>
                    {columns.map((c) => {
                      const scheduled = slots.includes(c);
                      const record = recordMap.get(`${order.uuid}::${c}`);
                      return (
                        <div
                          key={c}
                          className={`flex items-center justify-center p-1.5 ${c === nowColumn ? 'bg-teal-50/60' : ''}`}
                        >
                          {scheduled ? (
                            <MarCell
                              slot={c}
                              state={getSlotState(c, record, now)}
                              record={record}
                              onClick={() => setActive({ order, slot: c, record })}
                            />
                          ) : (
                            <span className="h-1 w-1 rounded-full bg-slate-200" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-1 text-[11.5px] text-slate-500">
        <LegendSwatch className="bg-emerald-600" label="Given" />
        <LegendSwatch className="bg-amber-100 ring-1 ring-amber-300" label="Held" />
        <LegendSwatch className="bg-rose-50 ring-1 ring-rose-300" label="Refused" />
        <LegendSwatch className="bg-amber-50 ring-2 ring-amber-400" label="Due (±60 min)" />
        <LegendSwatch className="bg-rose-600" label="Overdue" />
        <LegendSwatch className="bg-white ring-1 ring-slate-200" label="Scheduled" />
      </div>

      {active && (
        <AdministerDialog
          patient={patient}
          cell={active}
          onClose={() => setActive(null)}
          onSubmit={async (status, note) => {
            await recordEmarAdministration({
              patient,
              session,
              config,
              order: active.order,
              slotLabel: active.slot,
              status,
              note,
            });
            setVersion((v) => v + 1);
            setActive(null);
            onRecorded();
          }}
          canSign={Boolean(session.providerUuid)}
        />
      )}
    </div>
  );
}

function MarCell({
  slot,
  state,
  record,
  onClick,
}: {
  slot: string;
  state: SlotState;
  record?: EmarAdminRecord;
  onClick: () => void;
}) {
  const base = 'flex h-14 w-full flex-col items-center justify-center rounded-lg text-[11px] font-bold transition';
  const time = record
    ? new Date(record.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : slot === 'STAT'
      ? 'Once'
      : slot;

  if (state === 'given') {
    return (
      <button type="button" onClick={onClick} className={`${base} bg-emerald-600 text-white hover:bg-emerald-700`}>
        <Check className="h-4 w-4" />
        <span className="tabular-nums">{time}</span>
        <span className="text-[9.5px] font-semibold opacity-80">{record ? initialsOf(record.administeredBy) : ''}</span>
      </button>
    );
  }
  if (state === 'held') {
    return (
      <button type="button" onClick={onClick} className={`${base} bg-amber-100 text-amber-900 ring-1 ring-amber-300 hover:bg-amber-200`}>
        <PauseCircle className="h-4 w-4" />
        HELD
      </button>
    );
  }
  if (state === 'refused') {
    return (
      <button type="button" onClick={onClick} className={`${base} bg-rose-50 text-rose-700 ring-1 ring-rose-300 hover:bg-rose-100`}>
        <Ban className="h-4 w-4" />
        REFUSED
      </button>
    );
  }
  if (state === 'overdue') {
    return (
      <button type="button" onClick={onClick} className={`${base} bg-rose-600 text-white shadow-sm hover:bg-rose-700`}>
        <span className="tabular-nums">{time}</span>
        <span className="text-[9.5px] tracking-wider">OVERDUE</span>
      </button>
    );
  }
  if (state === 'due') {
    return (
      <button type="button" onClick={onClick} className={`${base} bg-amber-50 text-amber-900 ring-2 ring-amber-400 hover:bg-amber-100`}>
        <span className="tabular-nums">{time}</span>
        <span className="flex items-center gap-1 text-[9.5px] tracking-wider">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-500" />
          DUE
        </span>
      </button>
    );
  }
  return (
    <button type="button" onClick={onClick} className={`${base} bg-white text-slate-400 ring-1 ring-slate-200 hover:ring-slate-300`}>
      <span className="tabular-nums">{time}</span>
    </button>
  );
}

function AdministerDialog({
  patient,
  cell,
  onClose,
  onSubmit,
  canSign,
}: {
  patient: WardPatient;
  cell: ActiveCell;
  onClose: () => void;
  onSubmit: (status: EmarStatus, note: string) => Promise<void>;
  canSign: boolean;
}) {
  const [checked, setChecked] = useState<boolean[]>(() => RIGHTS.map(() => false));
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<EmarStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { order, slot, record } = cell;
  const allRights = checked.every(Boolean);

  async function submit(status: EmarStatus) {
    setBusy(status);
    setError(null);
    try {
      await onSubmit(status, note.trim() || (status === 'GIVEN' ? 'Administered as prescribed' : ''));
    } catch (err) {
      setError((err as Error).message || 'Could not save administration.');
      setBusy(null);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-lg overflow-hidden rounded-2xl bg-white shadow-2xl">
        <div className="flex items-start justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <div className="text-[11px] font-bold tracking-[0.08em] text-slate-500 uppercase">
              {record ? 'Administration record' : `Document dose · ${slot === 'STAT' ? 'Once' : slot}`}
            </div>
            <div className="mt-0.5 text-[15px] font-bold text-slate-900">{order.drugName}</div>
            <div className="text-[12.5px] text-slate-600">
              {order.dose ?? ''} {order.doseUnits} · {order.route} · {order.frequency}
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          <div className="flex items-center justify-between rounded-xl bg-slate-900 px-4 py-2.5 text-white">
            <div>
              <div className="text-[13px] font-bold">{patient.displayName}</div>
              <div className="font-mono text-[11.5px] text-slate-300">
                {patient.identifier} · {patient.age ?? '?'}y · {patient.gender}
              </div>
            </div>
            {patient.bedNumber && (
              <span className="rounded-lg bg-white/15 px-2 py-1 font-mono text-xs font-bold">Bed {patient.bedNumber}</span>
            )}
          </div>

          {record ? (
            <div className="space-y-2 text-[13px]">
              <Row label="Status" value={record.status} />
              <Row label="Documented by" value={record.administeredBy} />
              <Row label="Time" value={new Date(record.timestamp).toLocaleString()} />
              {record.note && <Row label="Note" value={record.note} />}
              <div
                className={`flex items-start gap-2 rounded-lg px-3 py-2 text-[12px] ring-1 ${
                  record.persistedMode === 'local-only'
                    ? 'bg-amber-50 text-amber-900 ring-amber-300'
                    : 'bg-emerald-50 text-emerald-800 ring-emerald-200'
                }`}
              >
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                {PERSIST_LABEL[record.persistedMode]}
              </div>
            </div>
          ) : (
            <>
              <div>
                <div className="mb-2 flex items-center justify-between">
                  <span className="text-[12px] font-bold text-slate-700">Five rights check</span>
                  <button
                    type="button"
                    onClick={() => setChecked(RIGHTS.map(() => true))}
                    className="text-[11.5px] font-semibold text-teal-700 hover:text-teal-900"
                  >
                    Confirm all
                  </button>
                </div>
                <div className="space-y-1">
                  {RIGHTS.map((r, i) => (
                    <label
                      key={r}
                      className={`flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-[12.5px] ring-1 transition ${
                        checked[i] ? 'bg-emerald-50 text-emerald-900 ring-emerald-200' : 'bg-white text-slate-700 ring-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked[i]}
                        onChange={(e) =>
                          setChecked((prev) => prev.map((v, idx) => (idx === i ? e.target.checked : v)))
                        }
                        className="h-4 w-4 accent-emerald-600"
                      />
                      {r}
                    </label>
                  ))}
                </div>
              </div>

              <label className="block">
                <span className="text-[12px] font-bold text-slate-700">Note</span>
                <span className="ml-1 text-[11.5px] text-slate-400">Required if holding or refused</span>
                <textarea
                  rows={2}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="e.g. NPO for theatre, SBP 85, patient declined…"
                  className="mt-1 w-full rounded-xl border border-slate-200 p-2.5 text-[13px] focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </label>

              {error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 ring-1 ring-rose-200">{error}</div>}
              {!canSign && (
                <div className="rounded-lg bg-rose-50 px-3 py-2 text-[12.5px] text-rose-800 ring-1 ring-rose-200">
                  Your account has no OpenMRS provider profile, so administration cannot be signed.
                </div>
              )}
            </>
          )}
        </div>

        {!record && (
          <div className="flex items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3.5">
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!canSign || busy !== null || !note.trim()}
                onClick={() => void submit('HELD')}
                className="flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-[12.5px] font-bold text-amber-800 ring-1 ring-amber-300 hover:bg-amber-50 disabled:opacity-40"
              >
                {busy === 'HELD' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PauseCircle className="h-4 w-4" />}
                Hold
              </button>
              <button
                type="button"
                disabled={!canSign || busy !== null || !note.trim()}
                onClick={() => void submit('REFUSED')}
                className="flex items-center gap-1.5 rounded-xl bg-white px-3.5 py-2 text-[12.5px] font-bold text-rose-700 ring-1 ring-rose-300 hover:bg-rose-50 disabled:opacity-40"
              >
                {busy === 'REFUSED' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />}
                Refused
              </button>
            </div>
            <button
              type="button"
              disabled={!canSign || busy !== null || !allRights}
              onClick={() => void submit('GIVEN')}
              title={allRights ? 'Sign as given' : 'Complete the five rights check first'}
              className="flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2 text-[13px] font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-40"
            >
              {busy === 'GIVEN' ? <Loader2 className="h-4 w-4 animate-spin" /> : allRights ? <ShieldCheck className="h-4 w-4" /> : <CheckCircle2 className="h-4 w-4" />}
              Sign as given
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 border-b border-slate-100 pb-1.5">
      <span className="text-slate-500">{label}</span>
      <span className="text-right font-semibold text-slate-900">{value}</span>
    </div>
  );
}

function StatPill({ tone, label, value }: { tone: 'rose' | 'amber' | 'emerald'; label: string; value: number | string }) {
  const style = {
    rose: 'bg-rose-50 text-rose-700 ring-rose-200',
    amber: 'bg-amber-50 text-amber-800 ring-amber-200',
    emerald: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  }[tone];
  return (
    <div className={`rounded-xl px-3 py-1.5 text-center ring-1 ${style}`}>
      <div className="text-lg leading-tight font-bold tabular-nums">{value}</div>
      <div className="text-[10.5px] font-semibold">{label}</div>
    </div>
  );
}

function LegendSwatch({ className, label }: { className: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`h-3 w-4 rounded ${className}`} />
      {label}
    </span>
  );
}
