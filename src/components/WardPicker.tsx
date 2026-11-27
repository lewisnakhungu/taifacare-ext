import { useMemo, useState } from 'react';
import { BedDouble, Building2, ChevronRight, Globe, Search } from 'lucide-react';
import type { FacilityOrderConfig } from '../api/types';

interface WardPickerProps {
  config: FacilityOrderConfig | null;
  loading: boolean;
  onSelectWard: (uuid: string) => void;
  onLoadAll: () => void;
}

export function WardPicker({ config, loading, onSelectWard, onLoadAll }: WardPickerProps) {
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();

  const facilityName = config?.facilityRoot?.display || 'your facility';
  const wards = useMemo(
    () => (config?.locations || []).filter((l) => l.isInpatientWard && (!q || l.display.toLowerCase().includes(q))),
    [config, q],
  );
  const others = useMemo(
    () => (config?.locations || []).filter((l) => !l.isInpatientWard && (!q || l.display.toLowerCase().includes(q))),
    [config, q],
  );

  return (
    <div className="mx-auto max-w-5xl px-6 py-10">
      <div className="text-center">
        <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gradient-to-br from-teal-400 to-teal-600 text-white shadow-lg shadow-teal-600/25">
          <BedDouble className="h-7 w-7" />
        </div>
        <h2 className="mt-4 text-2xl font-bold tracking-tight text-slate-900">Select a ward</h2>
        <p className="mx-auto mt-1 max-w-lg text-sm text-slate-500">
          Showing wards &amp; departments inside <strong className="text-slate-700">{facilityName}</strong> only. Your
          choice is remembered for your next shift.
        </p>
        <div className="relative mx-auto mt-6 max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={filter}
            autoFocus
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter wards or departments…"
            className="h-11 w-full rounded-xl border border-slate-200 bg-white pr-4 pl-10 text-sm text-slate-900 shadow-xs focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
          />
        </div>
      </div>

      {!config || loading ? (
        <div className="mt-10 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-[72px] animate-pulse rounded-2xl bg-white ring-1 ring-slate-200" />
          ))}
        </div>
      ) : (
        <>
          <section className="mt-10">
            <h3 className="mb-3 text-[11px] font-bold tracking-[0.08em] text-slate-500 uppercase">
              Inpatient wards · {wards.length}
            </h3>
            {wards.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-6 text-center">
                <p className="text-sm font-semibold text-slate-700">
                  No inpatient sub-wards are configured under {facilityName} in OpenMRS
                </p>
                <p className="mx-auto mt-1 max-w-lg text-xs text-slate-500">
                  If {facilityName} registers all ward patients directly under the main facility location (rather than
                  child ward rooms), open all active visits for {facilityName} below.
                </p>
                <button
                  type="button"
                  onClick={onLoadAll}
                  className="mt-4 inline-flex items-center gap-2 rounded-xl bg-teal-600 px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-teal-700"
                >
                  <BedDouble className="h-4 w-4" />
                  Open active patients at {facilityName}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {wards.map((loc) => (
                  <button
                    key={loc.uuid}
                    type="button"
                    onClick={() => onSelectWard(loc.uuid)}
                    className="group flex items-center gap-3 rounded-2xl bg-white p-4 text-left shadow-xs ring-1 ring-slate-200 transition hover:-translate-y-0.5 hover:shadow-md hover:ring-teal-400"
                  >
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700 transition group-hover:bg-teal-600 group-hover:text-white">
                      <BedDouble className="h-5 w-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold text-slate-900">{loc.display}</div>
                      <div className="truncate text-xs text-slate-500">
                        {loc.totalBeds != null
                          ? `${loc.occupiedBeds ?? 0} / ${loc.totalBeds} beds occupied`
                          : loc.tags.length > 0
                            ? loc.tags.slice(0, 2).join(' · ')
                            : 'Inpatient ward'}
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-teal-600" />
                  </button>
                ))}
              </div>
            )}
          </section>

          {others.length > 0 && (
            <section className="mt-8">
              <h3 className="mb-3 flex items-center gap-1.5 text-[11px] font-bold tracking-[0.08em] text-slate-500 uppercase">
                <Building2 className="h-3.5 w-3.5" />
                Other departments in {facilityName} · {others.length}
              </h3>
              <div className="flex flex-wrap gap-2">
                {others.map((loc) => (
                  <button
                    key={loc.uuid}
                    type="button"
                    onClick={() => onSelectWard(loc.uuid)}
                    className="rounded-xl bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 ring-1 ring-slate-200 transition hover:bg-teal-50 hover:text-teal-800 hover:ring-teal-300"
                  >
                    {loc.display}
                  </button>
                ))}
              </div>
            </section>
          )}

          {wards.length > 0 && (
            <div className="mt-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-slate-200/50 px-5 py-4 text-xs text-slate-600">
              <span>Need to see patients admitted at {facilityName} who aren&apos;t assigned to a specific ward yet?</span>
              <button
                type="button"
                onClick={onLoadAll}
                className="inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 font-semibold text-slate-700 ring-1 ring-slate-300 hover:bg-slate-50"
              >
                <Globe className="h-3.5 w-3.5" />
                All active visits at {facilityName}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
