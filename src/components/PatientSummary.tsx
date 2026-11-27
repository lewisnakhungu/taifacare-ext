import type { ReactNode } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  ClipboardPen,
  Droplet,
  FlaskConical,
  Gauge,
  HeartPulse,
  Pill,
  RefreshCw,
  Scale,
  ShieldCheck,
  Thermometer,
  Trash2,
  Wind,
} from 'lucide-react';
import type { ActiveDrugOrder, LabResultItem, News2Result, NursingNoteItem, VitalSnapshot, WardPatient } from '../api/types';
import { formatAgo, isAbnormalLab, isCriticalLab, isIvOrder, news2Points } from '../clinical/acuity';
import { FreshnessTag } from './ClinicalChips';

interface PatientSummaryProps {
  patient: WardPatient;
  vitals: VitalSnapshot | null;
  labs: LabResultItem[];
  activeOrders: ActiveDrugOrder[];
  notes: NursingNoteItem[];
  news: News2Result | null;
  loading: boolean;
  onRefresh: () => void;
  onVoidOrder: (order: ActiveDrugOrder) => void;
  currentUserDisplayName: string;
  onRecordObs: () => void;
  onOpenMar: () => void;
}

const TILE_STYLE: Record<number, string> = {
  0: 'bg-white ring-slate-200',
  1: 'bg-yellow-50 ring-yellow-300',
  2: 'bg-orange-50 ring-orange-300',
  3: 'bg-rose-50 ring-rose-400',
};
const VALUE_STYLE: Record<number, string> = {
  0: 'text-slate-900',
  1: 'text-yellow-800',
  2: 'text-orange-700',
  3: 'text-rose-700',
};
const RESPONSE_STYLE: Record<News2Result['risk'], string> = {
  LOW: 'bg-emerald-50 text-emerald-900 ring-emerald-200',
  LOW_MEDIUM: 'bg-amber-50 text-amber-950 ring-amber-300',
  MEDIUM: 'bg-orange-50 text-orange-950 ring-orange-300',
  HIGH: 'bg-rose-50 text-rose-950 ring-rose-300',
};

export function PatientSummary({
  patient,
  vitals,
  labs,
  activeOrders,
  notes,
  news,
  loading,
  onRefresh,
  onVoidOrder,
  currentUserDisplayName,
  onRecordObs,
  onOpenMar,
}: PatientSummaryProps) {
  const critical = labs.filter(isCriticalLab);
  const abnormal = labs.filter((l) => isAbnormalLab(l) && !isCriticalLab(l));
  const normal = labs.filter((l) => !isAbnormalLab(l));
  const proseNotes = notes.filter((n) => !n.text.startsWith('[eMAR|'));
  const ivCount = activeOrders.filter(isIvOrder).length;

  return (
    <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
      {/* Observations */}
      <Card
        className="xl:col-span-2"
        icon={<Activity className="h-4 w-4 text-teal-600" />}
        title="Observations"
        meta={<FreshnessTag recordedAt={vitals?.recordedAt ?? null} />}
        action={
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRefresh}
              disabled={loading}
              className="flex h-8 w-8 items-center justify-center rounded-lg text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50"
              title="Refresh chart"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onRecordObs}
              className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-teal-700"
            >
              <ClipboardPen className="h-3.5 w-3.5" />
              Record obs
            </button>
          </div>
        }
      >
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <ObsTile icon={<Wind />} label="Resp rate" unit="/min" value={vitals?.respiratoryRate} points={news2Points(news, 'Resp Rate')} />
          <ObsTile icon={<Droplet />} label="SpO₂" unit="%" value={vitals?.spo2} points={news2Points(news, 'SpO₂')} />
          <ObsTile
            icon={<Gauge />}
            label="Blood pressure"
            unit="mmHg"
            value={vitals?.systolicBp != null ? `${vitals.systolicBp}/${vitals.diastolicBp ?? '—'}` : null}
            points={news2Points(news, 'Systolic BP')}
          />
          <ObsTile icon={<HeartPulse />} label="Pulse" unit="bpm" value={vitals?.pulse} points={news2Points(news, 'Pulse')} />
          <ObsTile icon={<Thermometer />} label="Temp" unit="°C" value={vitals?.temperature} points={news2Points(news, 'Temp')} />
          <ObsTile icon={<Scale />} label="Weight" unit="kg" value={vitals?.weight} points={0} unscored />
        </div>

        {news ? (
          <div className={`mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl px-4 py-3 text-[13px] ring-1 ${RESPONSE_STYLE[news.risk]}`}>
            <div className="flex items-center gap-2 font-bold">
              {news.risk === 'LOW' ? (
                <ShieldCheck className="h-4 w-4" />
              ) : news.risk === 'HIGH' ? (
                <AlertOctagon className="h-4 w-4" />
              ) : (
                <AlertTriangle className="h-4 w-4" />
              )}
              NEWS2 {news.score} · {news.label}
            </div>
            <div className="opacity-90">{news.action}</div>
          </div>
        ) : (
          <p className="mt-4 rounded-xl bg-slate-50 px-4 py-3 text-[13px] text-slate-500">
            No observations on record. Record a set to calculate NEWS2.
          </p>
        )}
      </Card>

      {/* Clinical flags */}
      <Card icon={<AlertTriangle className="h-4 w-4 text-amber-600" />} title="Clinical flags">
        <div className="space-y-2">
          {patient.age === null && (
            <Flag tone="rose" text="Date of birth missing. Age-based dosing is blocked." />
          )}
          {!patient.visitUuid && <Flag tone="rose" text="No active visit. Orders and charting cannot be saved." />}
          {(vitals?.alerts || []).map((a, i) => (
            <Flag key={i} tone={a.severity === 'critical' ? 'rose' : 'amber'} text={a.label} />
          ))}
          {critical.map((l) => (
            <Flag key={l.uuid} tone="rose" text={`Critical lab: ${l.name} ${l.value} ${l.unit}`} />
          ))}
          {ivCount > 0 && <Flag tone="blue" text={`${ivCount} active IV therapy order${ivCount > 1 ? 's' : ''}. Check line site.`} />}
          {patient.age !== null &&
            patient.visitUuid &&
            !(vitals?.alerts.length) &&
            critical.length === 0 &&
            ivCount === 0 && <p className="text-[13px] text-slate-500">No active clinical flags.</p>}
        </div>
      </Card>

      {/* Labs */}
      <Card
        icon={<FlaskConical className="h-4 w-4 text-violet-600" />}
        title="Results"
        meta={
          critical.length + abnormal.length > 0 ? (
            <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[11px] font-bold text-rose-700">
              {critical.length + abnormal.length} abnormal
            </span>
          ) : null
        }
      >
        {labs.length === 0 ? (
          <p className="text-[13px] text-slate-500">No recent laboratory results.</p>
        ) : (
          <div className="-mx-1 max-h-72 space-y-1 overflow-y-auto px-1">
            {[...critical, ...abnormal, ...normal].slice(0, 20).map((lab) => {
              const crit = isCriticalLab(lab);
              const abn = isAbnormalLab(lab);
              return (
                <div
                  key={lab.uuid}
                  className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 ${
                    crit ? 'bg-rose-50 ring-1 ring-rose-200' : abn ? 'bg-amber-50/70' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-medium text-slate-800">{lab.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {lab.referenceRange ? `Ref ${lab.referenceRange}` : ''}
                      {lab.date ? `${lab.referenceRange ? ' · ' : ''}${formatAgo(lab.date)}` : ''}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span
                      className={`text-[13px] font-bold tabular-nums ${
                        crit ? 'text-rose-700' : abn ? 'text-amber-800' : 'text-slate-900'
                      }`}
                    >
                      {lab.value} <span className="text-[11px] font-medium">{lab.unit}</span>
                    </span>
                    {(crit || abn) && (
                      <div className={`text-[10px] font-extrabold ${crit ? 'text-rose-700' : 'text-amber-700'}`}>
                        {lab.interpretation.replace('_', ' ')}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Active medications */}
      <Card
        icon={<Pill className="h-4 w-4 text-blue-600" />}
        title={`Active medications · ${activeOrders.length}`}
        action={
          <button
            type="button"
            onClick={onOpenMar}
            className="flex items-center gap-1 text-xs font-bold text-teal-700 hover:text-teal-900"
          >
            Open MAR <ArrowRight className="h-3.5 w-3.5" />
          </button>
        }
      >
        {activeOrders.length === 0 ? (
          <p className="text-[13px] text-slate-500">No active medication orders.</p>
        ) : (
          <div className="-mx-1 max-h-72 space-y-1.5 overflow-y-auto px-1">
            {activeOrders.map((o) => {
              const own =
                o.ordererName.toLowerCase().includes(currentUserDisplayName.toLowerCase()) ||
                currentUserDisplayName.toLowerCase().includes(o.ordererName.toLowerCase());
              return (
                <div key={o.uuid} className="group flex items-start justify-between gap-2 rounded-lg px-3 py-2 hover:bg-slate-50">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13px] font-semibold text-slate-900">{o.drugName}</span>
                      {isIvOrder(o) && (
                        <span className="rounded bg-blue-100 px-1 text-[10px] font-bold text-blue-700">IV</span>
                      )}
                    </div>
                    <div className="text-[12px] text-slate-600">
                      {o.dose ?? ''} {o.doseUnits} · {o.route} · {o.frequency}
                      {o.duration ? ` · ${o.duration} ${o.durationUnits}` : ''}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {o.orderNumber} · {o.ordererName}
                    </div>
                  </div>
                  {own && (
                    <button
                      type="button"
                      onClick={() => onVoidOrder(o)}
                      className="rounded-md p-1.5 text-slate-300 opacity-0 transition group-hover:opacity-100 hover:bg-rose-50 hover:text-rose-600"
                      title="Void my order"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Nursing notes */}
      <Card icon={<ClipboardPen className="h-4 w-4 text-slate-600" />} title="Nursing notes">
        {proseNotes.length === 0 ? (
          <p className="text-[13px] text-slate-500">No nursing notes yet.</p>
        ) : (
          <ol className="relative -mx-1 max-h-72 space-y-3 overflow-y-auto px-1">
            {proseNotes.slice(0, 10).map((n) => (
              <li key={n.uuid} className="relative border-l-2 border-slate-200 pl-3">
                <div className="text-[11px] font-semibold text-slate-500">
                  {n.date ? formatAgo(n.date) : ''} · {n.author}
                </div>
                <p className="mt-0.5 line-clamp-4 text-[12.5px] whitespace-pre-wrap text-slate-800">{n.text}</p>
              </li>
            ))}
          </ol>
        )}
      </Card>
    </div>
  );
}

function Card({
  icon,
  title,
  meta,
  action,
  className = '',
  children,
}: {
  icon: ReactNode;
  title: string;
  meta?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`rounded-2xl bg-white p-5 shadow-xs ring-1 ring-slate-200 ${className}`}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          {icon}
          <h3 className="text-[13px] font-bold text-slate-900">{title}</h3>
          {meta}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function ObsTile({
  icon,
  label,
  unit,
  value,
  points,
  unscored = false,
}: {
  icon: ReactNode;
  label: string;
  unit: string;
  value: number | string | null | undefined;
  points: number;
  unscored?: boolean;
}) {
  const p = Math.min(3, Math.max(0, points));
  const hasValue = value !== null && value !== undefined;
  return (
    <div className={`relative rounded-xl p-3 ring-1 ${hasValue ? TILE_STYLE[p] : 'bg-slate-50 ring-slate-200'}`}>
      <div className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 [&>svg]:h-3.5 [&>svg]:w-3.5">
        {icon}
        {label}
      </div>
      <div className={`mt-1.5 text-[22px] leading-none font-bold tabular-nums ${hasValue ? VALUE_STYLE[p] : 'text-slate-300'}`}>
        {hasValue ? value : '—'}
      </div>
      <div className="mt-1 text-[11px] text-slate-400">{unit}</div>
      {!unscored && hasValue && p > 0 && (
        <span className={`absolute top-2.5 right-2.5 rounded-md px-1.5 text-[10px] font-extrabold ${VALUE_STYLE[p]} bg-white/80 ring-1 ring-current/20`}>
          +{p}
        </span>
      )}
    </div>
  );
}

function Flag({ tone, text }: { tone: 'rose' | 'amber' | 'blue'; text: string }) {
  const style = {
    rose: 'bg-rose-50 text-rose-800 ring-rose-200',
    amber: 'bg-amber-50 text-amber-900 ring-amber-200',
    blue: 'bg-blue-50 text-blue-800 ring-blue-200',
  }[tone];
  const Icon = tone === 'rose' ? AlertOctagon : AlertTriangle;
  return (
    <div className={`flex items-start gap-2 rounded-lg px-3 py-2 text-[12.5px] font-medium ring-1 ${style}`}>
      <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {text}
    </div>
  );
}
