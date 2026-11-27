import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Activity,
  AlertOctagon,
  AlertTriangle,
  ArrowRightLeft,
  ChevronRight,
  FlaskConical,
  Pill,
  RefreshCw,
  Search,
  Syringe,
  Users,
} from 'lucide-react';
import type { HandoverPatientSummary, News2Result, WardPatient } from '../api/types';
import {
  deriveNews2,
  isAbnormalLab,
  isCriticalLab,
  isIvOrder,
  isNews2Escalation,
  lengthOfStayDays,
  obsFreshness,
  summarizeMedsDue,
  acuityScore,
  type MedsDueSummary,
  type ObsFreshness,
} from '../clinical/acuity';
import { BedChip, FreshnessTag, News2Chip } from './ClinicalChips';

type CensusFilter = 'all' | 'escalate' | 'obs' | 'meds' | 'labs';
type SortKey = 'bed' | 'acuity' | 'name' | 'los';

interface UnitCensusProps {
  patients: WardPatient[];
  census: Record<string, HandoverPatientSummary>;
  censusLoading: boolean;
  censusProgress: { loaded: number; total: number };
  loading: boolean;
  error: string | null;
  wardName: string;
  loadStrategy: string | null;
  onSelectPatient: (p: WardPatient) => void;
  onReload: () => void;
  onChangeWard: () => void;
}

interface Row {
  p: WardPatient;
  index: number;
  hasData: boolean;
  news: News2Result | null;
  fresh: ObsFreshness | null;
  meds: MedsDueSummary | null;
  crit: number;
  abn: number;
  iv: number;
  criticalVitals: number;
  los: number | null;
  score: number;
}

const ROW_ACCENT: Record<News2Result['risk'], string> = {
  HIGH: 'shadow-[inset_4px_0_0_0_#e11d48]',
  MEDIUM: 'shadow-[inset_4px_0_0_0_#f97316]',
  LOW_MEDIUM: 'shadow-[inset_4px_0_0_0_#f59e0b]',
  LOW: '',
};

export function UnitCensus({
  patients,
  census,
  censusLoading,
  censusProgress,
  loading,
  error,
  wardName,
  loadStrategy,
  onSelectPatient,
  onReload,
  onChangeWard,
}: UnitCensusProps) {
  const [filter, setFilter] = useState<CensusFilter>('all');
  const [sortKey, setSortKey] = useState<SortKey>('bed');
  const [search, setSearch] = useState('');
  const [tick, setTick] = useState(0);

  // Re-evaluate due/overdue states every minute
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 60000);
    return () => clearInterval(id);
  }, []);

  const rows = useMemo<Row[]>(() => {
    void tick;
    return patients.map((p, index) => {
      const s = census[p.patientUuid];
      const los = lengthOfStayDays(p.visitStartDatetime);
      if (!s) {
        return { p, index, hasData: false, news: null, fresh: null, meds: null, crit: 0, abn: 0, iv: 0, criticalVitals: 0, los, score: -1 };
      }
      return {
        p,
        index,
        hasData: true,
        news: deriveNews2(s.vitals, s.notes),
        fresh: obsFreshness(s.vitals?.recordedAt ?? null),
        meds: summarizeMedsDue(p.patientUuid, s.activeOrders, s.notes),
        crit: s.labs.filter(isCriticalLab).length,
        abn: s.labs.filter(isAbnormalLab).length,
        iv: s.activeOrders.filter(isIvOrder).length,
        criticalVitals: (s.vitals?.alerts || []).filter((a) => a.severity === 'critical').length,
        los,
        score: acuityScore(s),
      };
    });
  }, [patients, census, tick]);

  const kpis = useMemo(
    () => ({
      escalate: rows.filter((r) => isNews2Escalation(r.news)).length,
      obs: rows.filter((r) => r.fresh && (r.fresh.state === 'overdue' || r.fresh.state === 'none')).length,
      meds: rows.filter((r) => (r.meds?.overdue ?? 0) > 0).length,
      labs: rows.filter((r) => r.crit > 0).length,
    }),
    [rows],
  );

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (q) {
        const hay = `${r.p.displayName} ${r.p.identifier} ${r.p.bedNumber ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (filter === 'escalate') return isNews2Escalation(r.news);
      if (filter === 'obs') return Boolean(r.fresh && (r.fresh.state === 'overdue' || r.fresh.state === 'none'));
      if (filter === 'meds') return (r.meds?.overdue ?? 0) > 0;
      if (filter === 'labs') return r.crit > 0;
      return true;
    });
    const sorted = [...filtered];
    if (sortKey === 'acuity') sorted.sort((a, b) => b.score - a.score);
    else if (sortKey === 'name') sorted.sort((a, b) => a.p.displayName.localeCompare(b.p.displayName));
    else if (sortKey === 'los') sorted.sort((a, b) => (b.los ?? 0) - (a.los ?? 0));
    else sorted.sort((a, b) => a.index - b.index);
    return sorted;
  }, [rows, filter, sortKey, search]);

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-5">
      {/* Title row */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-[22px] font-bold tracking-tight text-slate-900">{wardName}</h2>
            {loadStrategy && (
              <span className="rounded-full bg-slate-200/70 px-2.5 py-0.5 text-[11px] font-medium text-slate-600">
                {loadStrategy}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-[13px] text-slate-500">
            Unit census · sickest patients surface first when sorted by acuity
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onChangeWard}
            className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50"
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            Change unit
          </button>
          <button
            type="button"
            onClick={onReload}
            disabled={loading}
            className="flex items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading || censusLoading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {/* KPI filter tiles */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <KpiTile
          active={filter === 'all'}
          onClick={() => setFilter('all')}
          icon={<Users className="h-4 w-4" />}
          label="Patients"
          value={patients.length}
          tone="slate"
        />
        <KpiTile
          active={filter === 'escalate'}
          onClick={() => setFilter(filter === 'escalate' ? 'all' : 'escalate')}
          icon={<AlertOctagon className="h-4 w-4" />}
          label="NEWS2 escalation"
          value={kpis.escalate}
          tone="rose"
          loading={censusLoading}
        />
        <KpiTile
          active={filter === 'obs'}
          onClick={() => setFilter(filter === 'obs' ? 'all' : 'obs')}
          icon={<Activity className="h-4 w-4" />}
          label="Obs overdue"
          value={kpis.obs}
          tone="amber"
          loading={censusLoading}
        />
        <KpiTile
          active={filter === 'meds'}
          onClick={() => setFilter(filter === 'meds' ? 'all' : 'meds')}
          icon={<Pill className="h-4 w-4" />}
          label="Meds overdue"
          value={kpis.meds}
          tone="orange"
          loading={censusLoading}
        />
        <KpiTile
          active={filter === 'labs'}
          onClick={() => setFilter(filter === 'labs' ? 'all' : 'labs')}
          icon={<FlaskConical className="h-4 w-4" />}
          label="Critical labs"
          value={kpis.labs}
          tone="violet"
          loading={censusLoading}
        />
      </div>

      {error && (
        <div className="flex items-start gap-3 rounded-2xl bg-rose-50 p-4 text-sm text-rose-800 ring-1 ring-rose-200">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600" />
          <div>
            <p className="font-semibold">Could not load this unit</p>
            <p className="mt-0.5 text-rose-700">{error}</p>
          </div>
        </div>
      )}

      {/* Census table */}
      <div className="overflow-hidden rounded-2xl bg-white shadow-xs ring-1 ring-slate-200">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter this list…"
              className="h-8 w-56 rounded-lg border border-slate-200 bg-slate-50 pr-3 pl-9 text-xs focus:border-teal-500 focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-0.5 text-[11.5px] font-semibold">
            {(
              [
                ['bed', 'Bed'],
                ['acuity', 'Acuity'],
                ['name', 'Name'],
                ['los', 'Length of stay'],
              ] as Array<[SortKey, string]>
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setSortKey(key)}
                className={`rounded-md px-2.5 py-1 transition ${
                  sortKey === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {censusLoading && (
          <div className="h-0.5 w-full bg-slate-100">
            <div
              className="h-full bg-teal-500 transition-all"
              style={{
                width:
                  censusProgress.total > 0
                    ? `${Math.round((censusProgress.loaded / censusProgress.total) * 100)}%`
                    : '15%',
              }}
            />
          </div>
        )}

        {loading && patients.length === 0 ? (
          <div className="divide-y divide-slate-100">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center gap-4 px-4 py-4">
                <div className="h-8 w-11 animate-pulse rounded-lg bg-slate-200" />
                <div className="h-4 w-48 animate-pulse rounded bg-slate-200" />
                <div className="h-4 w-24 animate-pulse rounded bg-slate-100" />
              </div>
            ))}
          </div>
        ) : visible.length === 0 ? (
          <div className="px-6 py-16 text-center">
            <Users className="mx-auto h-10 w-10 text-slate-300" />
            <p className="mt-3 text-sm font-semibold text-slate-700">
              {patients.length === 0 ? `No active patients in ${wardName}` : 'No patients match this filter'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {patients.length === 0
                ? 'If admissions are registered against the main facility location, choose “All active visits”.'
                : 'Clear the filter tile or search to see everyone.'}
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[980px] text-[13px]">
              <thead>
                <tr className="bg-slate-50/80 text-left text-[10.5px] font-bold tracking-[0.07em] text-slate-500 uppercase">
                  <th className="py-2.5 pr-3 pl-4">Bed</th>
                  <th className="px-3 py-2.5">Patient</th>
                  <th className="px-3 py-2.5">Age / Sex</th>
                  <th className="px-3 py-2.5">Day</th>
                  <th className="px-3 py-2.5">NEWS2</th>
                  <th className="px-3 py-2.5">Last obs</th>
                  <th className="px-3 py-2.5">Meds</th>
                  <th className="px-3 py-2.5">Flags</th>
                  <th className="w-8 px-3 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => {
                  const pending = !r.hasData && censusLoading;
                  return (
                    <tr
                      key={r.p.patientUuid}
                      onClick={() => onSelectPatient(r.p)}
                      className={`group cursor-pointer border-t border-slate-100 transition hover:bg-teal-50/50 ${
                        r.news ? ROW_ACCENT[r.news.risk] : ''
                      }`}
                    >
                      <td className="py-3 pr-3 pl-4">
                        <BedChip bed={r.p.bedNumber} />
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-semibold text-slate-900 group-hover:text-teal-800">{r.p.displayName}</div>
                        <div className="font-mono text-[11px] text-slate-500">{r.p.identifier}</div>
                      </td>
                      <td className="px-3 py-3">
                        {r.p.age === null ? (
                          <span className="rounded-md bg-amber-100 px-1.5 py-0.5 text-[11px] font-bold text-amber-800">
                            DOB missing
                          </span>
                        ) : (
                          <span className="text-slate-700 tabular-nums">
                            {r.p.age}y · {r.p.gender}
                            {r.p.age < 12 && (
                              <span className="ml-1.5 rounded bg-violet-100 px-1 text-[10px] font-bold text-violet-700">
                                PAED
                              </span>
                            )}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 text-slate-700 tabular-nums">{r.los ? `Day ${r.los}` : '—'}</td>
                      <td className="px-3 py-3">
                        <News2Chip result={r.news} loading={pending} />
                      </td>
                      <td className="px-3 py-3">
                        {pending ? (
                          <span className="inline-block h-3 w-20 animate-pulse rounded bg-slate-200" />
                        ) : r.hasData ? (
                          <FreshnessTag recordedAt={census[r.p.patientUuid]?.vitals?.recordedAt ?? null} />
                        ) : (
                          <span className="text-xs text-slate-400">Unavailable</span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        {pending ? (
                          <span className="inline-block h-3 w-16 animate-pulse rounded bg-slate-200" />
                        ) : !r.meds || r.meds.total === 0 ? (
                          <span className="text-xs text-slate-400">—</span>
                        ) : r.meds.overdue > 0 ? (
                          <span className="rounded-md bg-rose-600 px-2 py-0.5 text-[11px] font-bold text-white">
                            {r.meds.overdue} overdue
                          </span>
                        ) : r.meds.due > 0 ? (
                          <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[11px] font-bold text-amber-900 ring-1 ring-amber-300">
                            {r.meds.due} due now
                          </span>
                        ) : (
                          <span className="text-[11.5px] font-semibold text-emerald-700">
                            ✓ {r.meds.documented}/{r.meds.total}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3">
                        <div className="flex items-center gap-1.5">
                          {r.criticalVitals > 0 && (
                            <FlagIcon tone="rose" title={`${r.criticalVitals} critical vital sign(s)`}>
                              <AlertOctagon className="h-3.5 w-3.5" />
                            </FlagIcon>
                          )}
                          {r.crit > 0 ? (
                            <FlagIcon tone="rose" title={`${r.crit} critical lab result(s)`}>
                              <FlaskConical className="h-3.5 w-3.5" />
                              {r.crit}
                            </FlagIcon>
                          ) : r.abn > 0 ? (
                            <FlagIcon tone="amber" title={`${r.abn} abnormal lab result(s)`}>
                              <FlaskConical className="h-3.5 w-3.5" />
                              {r.abn}
                            </FlagIcon>
                          ) : null}
                          {r.iv > 0 && (
                            <FlagIcon tone="blue" title={`${r.iv} active IV therapy order(s)`}>
                              <Syringe className="h-3.5 w-3.5" />
                              {r.iv}
                            </FlagIcon>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-3">
                        <ChevronRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-teal-600" />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-center text-[11px] text-slate-400">
        NEWS2 is calculated from the latest stored observations. It assumes room air and Alert unless these were
        recorded with the obs.
      </p>
    </div>
  );
}

function KpiTile({
  active,
  onClick,
  icon,
  label,
  value,
  tone,
  loading = false,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  label: string;
  value: number;
  tone: 'slate' | 'rose' | 'amber' | 'orange' | 'violet';
  loading?: boolean;
}) {
  const toneStyle = {
    slate: 'text-slate-700 bg-slate-100',
    rose: 'text-rose-700 bg-rose-100',
    amber: 'text-amber-700 bg-amber-100',
    orange: 'text-orange-700 bg-orange-100',
    violet: 'text-violet-700 bg-violet-100',
  }[tone];
  const valueStyle = value > 0 && tone !== 'slate' ? toneStyle.split(' ')[0] : 'text-slate-900';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-3 rounded-2xl bg-white p-3.5 text-left shadow-xs ring-1 transition ${
        active ? 'ring-2 ring-teal-500' : 'ring-slate-200 hover:ring-slate-300'
      }`}
    >
      <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${toneStyle}`}>{icon}</span>
      <div className="min-w-0">
        <div className="truncate text-[11.5px] font-medium text-slate-500">{label}</div>
        {loading && value === 0 ? (
          <div className="mt-1 h-5 w-8 animate-pulse rounded bg-slate-200" />
        ) : (
          <div className={`text-xl leading-tight font-bold tabular-nums ${valueStyle}`}>{value}</div>
        )}
      </div>
    </button>
  );
}

function FlagIcon({ tone, title, children }: { tone: 'rose' | 'amber' | 'blue'; title: string; children: ReactNode }) {
  const style = {
    rose: 'bg-rose-100 text-rose-700',
    amber: 'bg-amber-100 text-amber-800',
    blue: 'bg-blue-100 text-blue-700',
  }[tone];
  return (
    <span title={title} className={`inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-bold ${style}`}>
      {children}
    </span>
  );
}
