import { useEffect, useMemo, useRef, useState } from 'react';
import { BedDouble, Moon, RefreshCw, Search, ShieldAlert, ShieldCheck, Sun } from 'lucide-react';
import type { FacilityOrderConfig, SessionContext, WardPatient } from '../api/types';
import { BedChip } from './ClinicalChips';

interface AppHeaderProps {
  session: SessionContext | null;
  config: FacilityOrderConfig | null;
  selectedWardUuid: string | null;
  showAllMode: boolean;
  patients: WardPatient[];
  onSelectWard: (uuid: string) => void;
  onLoadAll: () => void;
  onChangeWard: () => void;
  onOpenPatient: (p: WardPatient) => void;
  onSync: () => void;
  syncing: boolean;
}

export function AppHeader({
  session,
  config,
  selectedWardUuid,
  showAllMode,
  patients,
  onSelectWard,
  onLoadAll,
  onChangeWard,
  onOpenPatient,
  onSync,
  syncing,
}: AppHeaderProps) {
  const [now, setNow] = useState(() => new Date());
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), 30000);
    return () => clearInterval(id);
  }, []);

  // Ctrl/Cmd + K jumps to patient search (Epic-style quick lookup)
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return patients
      .filter(
        (p) =>
          p.displayName.toLowerCase().includes(q) ||
          p.identifier.toLowerCase().includes(q) ||
          (p.bedNumber ?? '').toLowerCase().includes(q),
      )
      .slice(0, 8);
  }, [patients, query]);

  const inpatient = (config?.locations || []).filter((l) => l.isInpatientWard);
  const others = (config?.locations || []).filter((l) => !l.isInpatientWard);
  const isDay = now.getHours() >= 7 && now.getHours() < 19;

  return (
    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-slate-200 bg-white px-4">
      {/* Unit selector */}
      <div className="flex items-center gap-2 rounded-xl bg-slate-100 py-1 pr-1 pl-3">
        <BedDouble className="h-4 w-4 text-teal-700" />
        <select
          value={showAllMode ? '__ALL__' : selectedWardUuid || ''}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '__ALL__') onLoadAll();
            else if (v === '') onChangeWard();
            else onSelectWard(v);
          }}
          className="max-w-[220px] cursor-pointer rounded-lg border-0 bg-white py-1.5 pr-7 pl-2 text-[13px] font-semibold text-slate-900 shadow-xs focus:ring-2 focus:ring-teal-500/30 focus:outline-none"
        >
          <option value="">Select ward…</option>
          {inpatient.length > 0 && (
            <optgroup label={`Wards (${config?.facilityRoot?.display || 'Facility'})`}>
              {inpatient.map((w) => (
                <option key={w.uuid} value={w.uuid}>
                  {w.display}
                  {w.totalBeds != null ? ` (${w.occupiedBeds ?? 0}/${w.totalBeds})` : ''}
                </option>
              ))}
            </optgroup>
          )}
          {others.length > 0 && (
            <optgroup label="Departments">
              {others.map((w) => (
                <option key={w.uuid} value={w.uuid}>
                  {w.display}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label={config?.facilityRoot?.display || 'Current facility'}>
            <option value="__ALL__">All active visits ({config?.facilityRoot?.display || 'this hospital'})</option>
          </optgroup>
        </select>
      </div>

      {/* Patient quick find */}
      <div className="relative w-full max-w-sm">
        <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          placeholder="Find patient by name, ID or bed"
          className="h-9 w-full rounded-xl border border-slate-200 bg-slate-50 pr-14 pl-9 text-[13px] text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
        />
        <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
          Ctrl K
        </kbd>

        {open && query.trim() && (
          <div className="absolute z-40 mt-1.5 w-full overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl">
            {matches.length === 0 ? (
              <div className="px-4 py-3 text-xs text-slate-500">No patient in this unit matches “{query}”.</div>
            ) : (
              matches.map((p) => (
                <button
                  key={p.patientUuid}
                  type="button"
                  onMouseDown={() => {
                    onOpenPatient(p);
                    setQuery('');
                    setOpen(false);
                  }}
                  className="flex w-full items-center gap-3 border-b border-slate-100 px-3 py-2.5 text-left last:border-0 hover:bg-teal-50"
                >
                  <BedChip bed={p.bedNumber} />
                  <div className="min-w-0">
                    <div className="truncate text-[13px] font-semibold text-slate-900">{p.displayName}</div>
                    <div className="font-mono text-[11px] text-slate-500">
                      {p.identifier} · {p.age ?? '?'}y {p.gender}
                    </div>
                  </div>
                </button>
              ))
            )}
          </div>
        )}
      </div>

      <div className="flex-1" />

      {/* Shift + clock */}
      <div className="hidden items-center gap-2 rounded-xl bg-slate-50 px-3 py-1.5 ring-1 ring-slate-200 md:flex">
        {isDay ? <Sun className="h-4 w-4 text-amber-500" /> : <Moon className="h-4 w-4 text-indigo-500" />}
        <div className="leading-tight">
          <div className="text-[11px] font-semibold text-slate-500">{isDay ? 'Day shift' : 'Night shift'}</div>
          <div className="font-mono text-[13px] font-bold text-slate-900 tabular-nums">
            {now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </div>
        </div>
      </div>

      {/* Signed-in clinician */}
      {session && (
        <div
          className={`flex items-center gap-2 rounded-xl px-3 py-1.5 ring-1 ${
            session.providerUuid ? 'bg-white ring-slate-200' : 'bg-rose-50 ring-rose-200'
          }`}
          title={
            session.providerUuid
              ? `Verified OpenMRS provider (${session.providerUuid})`
              : 'No provider profile linked — ordering & charting are blocked'
          }
        >
          {session.providerUuid ? (
            <ShieldCheck className="h-4 w-4 text-emerald-600" />
          ) : (
            <ShieldAlert className="h-4 w-4 text-rose-600" />
          )}
          <div className="leading-tight">
            <div className="max-w-[160px] truncate text-[12.5px] font-semibold text-slate-900">{session.displayName}</div>
            <div className={`text-[10.5px] font-medium ${session.providerUuid ? 'text-emerald-700' : 'text-rose-700'}`}>
              {session.providerUuid ? 'Verified provider' : 'No provider profile'}
            </div>
          </div>
        </div>
      )}

      <button
        type="button"
        onClick={onSync}
        disabled={syncing}
        title="Re-sync facility metadata and unit census"
        className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-50"
      >
        <RefreshCw className={`h-4 w-4 ${syncing ? 'animate-spin' : ''}`} />
      </button>
    </header>
  );
}
