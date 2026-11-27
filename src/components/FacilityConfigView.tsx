import { useState } from 'react';
import { Check, Copy, RefreshCw } from 'lucide-react';
import type { FacilityOrderConfig } from '../api/types';

interface FacilityConfigViewProps {
  config: FacilityOrderConfig | null;
  onRefresh: () => void;
  refreshing: boolean;
}

export function FacilityConfigView({ config, onRefresh, refreshing }: FacilityConfigViewProps) {
  const [copied, setCopied] = useState(false);

  if (!config) {
    return (
      <div className="mx-auto max-w-5xl p-6 text-sm text-slate-500">
        Loading facility metadata from OpenMRS...
      </div>
    );
  }

  function handleCopy() {
    navigator.clipboard.writeText(JSON.stringify(config, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Auto-Discovered Facility Metadata</h2>
          <p className="text-sm text-slate-500">
            Zero hardcoded UUIDs — dynamically fetched from <code className="rounded bg-slate-200 px-1.5 py-0.5 text-xs">/openmrs/ws/rest/v1/orderentryconfig</code> on {config.origin}.
          </p>
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={handleCopy}
            className="flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            {copied ? <Check className="h-4 w-4 text-emerald-600" /> : <Copy className="h-4 w-4" />}
            {copied ? 'Copied JSON' : 'Copy Diagnostics'}
          </button>
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
            Re-Discover
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <MetaCard
          title={`Logged-In Hospital & Wards (${config.locations.filter((l) => l.isInpatientWard).length} wards)`}
          items={[
            `Facility Root: ${config.facilityRoot ? `${config.facilityRoot.display} (${config.facilityRoot.uuid.slice(0, 8)}…)` : 'Not resolved'}`,
            config.wardDiscoveryNote,
            ...config.locations.map(
              (l) =>
                `${l.isInpatientWard ? '[WARD] ' : '[DEPT] '}${l.display}${l.totalBeds != null ? ` (${l.occupiedBeds ?? 0}/${l.totalBeds} beds)` : ''} [${l.source || 'discovered'}]`,
            ),
          ]}
        />
        <MetaCard title={`Drug Routes (${config.drugRoutes.length})`} items={config.drugRoutes.map((r) => `${r.display} (${r.uuid.slice(0, 8)}…)`)} />
        <MetaCard
          title={`Order Frequencies (${config.orderFrequencies.length})`}
          items={config.orderFrequencies.map(
            (f) => `${f.display}${f.frequencyPerDay ? ` • ${f.frequencyPerDay}/day` : ''}`,
          )}
        />
        <MetaCard title={`Dosing Units (${config.drugDosingUnits.length})`} items={config.drugDosingUnits.map((u) => u.display)} />
        <MetaCard title={`Dispensing Units (${config.drugDispensingUnits.length})`} items={config.drugDispensingUnits.map((u) => u.display)} />
        <MetaCard title={`Order Types (${config.orderTypes.all.length})`} items={config.orderTypes.all.map((o) => `${o.display} (${o.javaClassName?.split('.').pop() || 'Order'})`)} />
        <MetaCard title={`Care Settings & Encounter Types`} items={[
          `Inpatient Care Setting: ${config.careSettings.inpatientUuid || 'Missing'}`,
          `Drug Order Type: ${config.orderTypes.drugOrderTypeUuid || 'Missing'}`,
          `Supply Order Type: ${config.orderTypes.supplyOrderTypeUuid || 'Not configured'}`,
          `Order Encounter Type: ${config.encounterTypes.orderEncounterTypeUuid || 'Missing'}`,
          `Vitals Encounter Type: ${config.encounterTypes.vitalsEncounterTypeUuid || 'Missing'}`,
        ]} />
      </div>
    </div>
  );
}

function MetaCard({ title, items }: { title: string; items: string[] }) {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
      <h3 className="text-xs font-bold tracking-wide text-slate-700 uppercase">{title}</h3>
      <div className="mt-2.5 flex max-h-44 flex-wrap gap-1.5 overflow-y-auto">
        {items.length === 0 ? (
          <span className="text-xs text-slate-400">None discovered</span>
        ) : (
          items.map((item, i) => (
            <span key={i} className="rounded-lg bg-slate-100 px-2.5 py-1 text-xs text-slate-700">
              {item}
            </span>
          ))
        )}
      </div>
    </div>
  );
}
