import type { News2Result } from '../api/types';
import { obsFreshness } from '../clinical/acuity';

const NEWS_STYLE: Record<News2Result['risk'], string> = {
  LOW: 'bg-emerald-100 text-emerald-800 ring-emerald-300',
  LOW_MEDIUM: 'bg-amber-100 text-amber-900 ring-amber-400',
  MEDIUM: 'bg-orange-500 text-white ring-orange-600',
  HIGH: 'bg-rose-600 text-white ring-rose-700',
};

const SIZE: Record<'sm' | 'md' | 'lg', string> = {
  sm: 'h-6 min-w-[28px] px-1.5 text-xs rounded-md',
  md: 'h-7 min-w-[34px] px-2 text-sm rounded-lg',
  lg: 'h-12 min-w-[56px] px-3 text-2xl rounded-xl',
};

export function News2Chip({
  result,
  size = 'md',
  loading = false,
}: {
  result: News2Result | null;
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
}) {
  if (loading) {
    return <span className={`inline-block animate-pulse bg-slate-200 ${SIZE[size]}`} />;
  }
  if (!result) {
    return (
      <span
        className={`inline-flex items-center justify-center bg-slate-100 font-bold text-slate-400 ring-1 ring-slate-200 ${SIZE[size]}`}
        title="No observations to score"
      >
        —
      </span>
    );
  }
  return (
    <span
      className={`inline-flex items-center justify-center font-extrabold tabular-nums ring-1 ${NEWS_STYLE[result.risk]} ${SIZE[size]}`}
      title={`NEWS2 ${result.score} — ${result.label}. ${result.action}`}
    >
      {result.score}
    </span>
  );
}

export function FreshnessTag({ recordedAt }: { recordedAt: string | null }) {
  const f = obsFreshness(recordedAt);
  const style = {
    none: 'text-slate-400',
    fresh: 'text-slate-600',
    due: 'text-amber-700',
    overdue: 'text-rose-700',
  }[f.state];
  const dot = {
    none: 'bg-slate-300',
    fresh: 'bg-emerald-500',
    due: 'bg-amber-500',
    overdue: 'bg-rose-500',
  }[f.state];
  const suffix = f.state === 'due' ? ' · Obs due' : f.state === 'overdue' ? ' · Overdue' : '';
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium ${style}`}>
      <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
      {f.label}
      {suffix && <strong className="font-bold">{suffix}</strong>}
    </span>
  );
}

export function BedChip({ bed, size = 'md' }: { bed: string | null | undefined; size?: 'md' | 'lg' }) {
  const s = size === 'lg' ? 'h-10 min-w-[52px] text-sm' : 'h-8 min-w-[44px] text-xs';
  return (
    <span
      className={`inline-flex items-center justify-center rounded-lg px-2 font-mono font-bold ${s} ${
        bed ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-400'
      }`}
      title={bed ? `Bed ${bed}` : 'No bed assigned'}
    >
      {bed || '—'}
    </span>
  );
}
