import { useMemo, useState } from 'react';
import { Activity, AlertOctagon, AlertTriangle, CheckCircle2, ClipboardPen, Loader2, ShieldCheck } from 'lucide-react';
import { recordVitalsAndNote } from '../api/nursingApi';
import type {
  ConsciousnessLevel,
  FacilityOrderConfig,
  NursingNoteItem,
  SessionContext,
  VitalsInput,
  WardPatient,
} from '../api/types';
import { computeNews2 } from '../clinical/news2';

interface VitalsNotesPanelProps {
  patient: WardPatient;
  session: SessionContext;
  config: FacilityOrderConfig;
  recentNotes: NursingNoteItem[];
  onSaved: () => void;
}

const EMPTY_FORM = {
  systolicBp: '',
  diastolicBp: '',
  pulse: '',
  temperature: '',
  spo2: '',
  respiratoryRate: '',
  weight: '',
  height: '',
  onSupplementalO2: false,
  consciousness: 'Alert' as ConsciousnessLevel,
  nursingNote: '',
};

const QUICK_NOTES = [
  'Patient comfortable, resting in bed. IV cannula patent, no phlebitis.',
  'Pain assessed & managed. Tolerating oral feeds well.',
  'Dressing dry and intact. Urine output adequate.',
  'Reviewed by ward clinician; plan updated.',
];

function parseOptionalNumber(raw: string): number | null {
  const t = raw.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

export function VitalsNotesPanel({ patient, session, config, recentNotes, onSaved }: VitalsNotesPanelProps) {
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);

  const parsedInput: VitalsInput = useMemo(
    () => ({
      systolicBp: parseOptionalNumber(form.systolicBp),
      diastolicBp: parseOptionalNumber(form.diastolicBp),
      pulse: parseOptionalNumber(form.pulse),
      temperature: parseOptionalNumber(form.temperature),
      spo2: parseOptionalNumber(form.spo2),
      respiratoryRate: parseOptionalNumber(form.respiratoryRate),
      weight: parseOptionalNumber(form.weight),
      height: parseOptionalNumber(form.height),
      onSupplementalO2: form.onSupplementalO2,
      consciousness: form.consciousness,
      nursingNote: form.nursingNote,
    }),
    [form],
  );

  const news2 = useMemo(() => computeNews2(parsedInput), [parsedInput]);

  // Hide machine-formatted [eMAR|...] lines from the prose notes feed
  const proseNotes = useMemo(
    () => recentNotes.filter((n) => !n.text.startsWith('[eMAR|')),
    [recentNotes],
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError(null);
    setSavedBanner(null);
    try {
      const res = await recordVitalsAndNote({
        patient,
        session,
        config,
        input: parsedInput,
      });
      setSavedBanner(`Saved ${res.obsCount} observation(s) directly to OpenMRS (${new Date().toLocaleTimeString()}).`);
      setForm(EMPTY_FORM);
      onSaved();
    } catch (err) {
      setError((err as Error).message || 'Could not save vitals to OpenMRS.');
    } finally {
      setSaving(false);
    }
  }

  const newsColors = {
    LOW: 'border-emerald-200 bg-emerald-50 text-emerald-900',
    LOW_MEDIUM: 'border-amber-300 bg-amber-50 text-amber-950',
    MEDIUM: 'border-orange-300 bg-orange-50 text-orange-950',
    HIGH: 'border-rose-300 bg-rose-50 text-rose-950',
  }[news2.risk];

  return (
    <div className="space-y-4">
      <form onSubmit={handleSubmit} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Activity className="h-4 w-4 text-teal-600" />
              Rapid Bedside Vitals &amp; Nursing Note
            </h3>
            <p className="text-xs text-slate-500">
              Tab through fields — writes standard CIEL observations directly into {patient.displayName}&apos;s active visit.
            </p>
          </div>
          <span className="rounded-lg bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-600">
            Live NEWS2 Enabled
          </span>
        </div>

        {/* Live NEWS2 Banner */}
        {news2.breakdown.length > 0 && (
          <div className={`rounded-xl border p-3 text-xs ${newsColors}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-bold">
                {news2.risk === 'HIGH' ? (
                  <AlertOctagon className="h-4 w-4 text-rose-600" />
                ) : news2.risk === 'LOW' ? (
                  <ShieldCheck className="h-4 w-4 text-emerald-600" />
                ) : (
                  <AlertTriangle className="h-4 w-4 text-amber-600" />
                )}
                NEWS2 Score: {news2.score} — {news2.label}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {news2.breakdown
                  .filter((b) => b.points > 0)
                  .map((b, i) => (
                    <span
                      key={i}
                      className="rounded-md bg-white/75 px-2 py-0.5 text-[11px] font-semibold ring-1 ring-black/10"
                    >
                      {b.parameter}: +{b.points}
                    </span>
                  ))}
              </div>
            </div>
            <p className="mt-1 opacity-90">{news2.action}</p>
          </div>
        )}

        {/* Primary Vitals Grid */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <VitalField
            label="Systolic BP"
            unit="mmHg"
            placeholder="120"
            value={form.systolicBp}
            onChange={(v) => setForm((f) => ({ ...f, systolicBp: v }))}
          />
          <VitalField
            label="Diastolic BP"
            unit="mmHg"
            placeholder="80"
            value={form.diastolicBp}
            onChange={(v) => setForm((f) => ({ ...f, diastolicBp: v }))}
          />
          <VitalField
            label="Pulse (HR)"
            unit="bpm"
            placeholder="78"
            value={form.pulse}
            onChange={(v) => setForm((f) => ({ ...f, pulse: v }))}
          />
          <VitalField
            label="SpO₂"
            unit="%"
            placeholder="98"
            value={form.spo2}
            onChange={(v) => setForm((f) => ({ ...f, spo2: v }))}
          />
          <VitalField
            label="Temperature"
            unit="°C"
            placeholder="36.8"
            step="0.1"
            value={form.temperature}
            onChange={(v) => setForm((f) => ({ ...f, temperature: v }))}
          />
          <VitalField
            label="Resp Rate"
            unit="/min"
            placeholder="18"
            value={form.respiratoryRate}
            onChange={(v) => setForm((f) => ({ ...f, respiratoryRate: v }))}
          />
          <VitalField
            label="Weight"
            unit="kg"
            placeholder="68"
            step="0.1"
            value={form.weight}
            onChange={(v) => setForm((f) => ({ ...f, weight: v }))}
          />
          <VitalField
            label="Height"
            unit="cm"
            placeholder="170"
            step="0.1"
            value={form.height}
            onChange={(v) => setForm((f) => ({ ...f, height: v }))}
          />
        </div>

        {/* Oxygen & Consciousness (ACVPU) */}
        <div className="flex flex-wrap items-center gap-4 rounded-xl bg-slate-50 p-3 text-xs">
          <label className="flex cursor-pointer items-center gap-2 font-semibold text-slate-700">
            <input
              type="checkbox"
              checked={form.onSupplementalO2}
              onChange={(e) => setForm((f) => ({ ...f, onSupplementalO2: e.target.checked }))}
              className="h-4 w-4 rounded accent-teal-600"
            />
            On Supplemental Oxygen (+2 NEWS2)
          </label>

          <div className="flex items-center gap-2">
            <span className="font-semibold text-slate-700">ACVPU:</span>
            <select
              value={form.consciousness}
              onChange={(e) => setForm((f) => ({ ...f, consciousness: e.target.value as ConsciousnessLevel }))}
              className="rounded-lg border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium"
            >
              <option value="Alert">Alert (A)</option>
              <option value="Confusion">New Confusion (C)</option>
              <option value="Voice">Voice (V)</option>
              <option value="Pain">Pain (P)</option>
              <option value="Unresponsive">Unresponsive (U)</option>
            </select>
          </div>
        </div>

        {/* Nursing Note + Quick Macros */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700">
              <ClipboardPen className="h-3.5 w-3.5 text-teal-600" />
              Nursing Progress Note
            </label>
            <span className="text-[11px] text-slate-400">Tap a quick snippet to append</span>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {QUICK_NOTES.map((snippet, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() =>
                  setForm((f) => ({
                    ...f,
                    nursingNote: f.nursingNote ? `${f.nursingNote} ${snippet}` : snippet,
                  }))
                }
                className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-teal-50 hover:text-teal-800"
              >
                + {snippet.slice(0, 38)}…
              </button>
            ))}
          </div>

          <textarea
            rows={3}
            value={form.nursingNote}
            onChange={(e) => setForm((f) => ({ ...f, nursingNote: e.target.value }))}
            placeholder="Document bedside assessment, IV site status, wound check, intake/output, or escalation..."
            className="w-full rounded-xl border border-slate-300 bg-white p-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
          />
        </div>

        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-medium text-rose-800">
            {error}
          </div>
        )}

        {savedBanner && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
            {savedBanner}
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || !session.providerUuid}
            className="flex items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-bold text-white shadow-sm hover:bg-teal-700 disabled:opacity-50"
          >
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            Save Vitals &amp; Note to OpenMRS
          </button>
        </div>
      </form>

      {/* Recent Nursing Notes History */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <h4 className="text-xs font-bold tracking-wide text-slate-700 uppercase">
          Recent Nursing Notes ({proseNotes.length})
        </h4>
        {proseNotes.length === 0 ? (
          <p className="mt-2 text-xs text-slate-400">No nursing notes recorded yet for this patient.</p>
        ) : (
          <div className="mt-3 max-h-60 space-y-2 overflow-y-auto pr-1">
            {proseNotes.map((n) => (
              <div key={n.uuid} className="rounded-xl border border-slate-100 bg-slate-50 p-3 text-xs">
                <p className="whitespace-pre-wrap text-slate-800">{n.text}</p>
                <p className="mt-1.5 text-[11px] text-slate-400">
                  {n.author} • {n.date ? new Date(n.date).toLocaleString() : ''}
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function VitalField({
  label,
  unit,
  placeholder,
  step = '1',
  value,
  onChange,
}: {
  label: string;
  unit: string;
  placeholder: string;
  step?: string;
  value: string;
  onChange: (val: string) => void;
}) {
  return (
    <label className="block text-xs">
      <span className="font-semibold text-slate-700">
        {label} <span className="font-normal text-slate-400">({unit})</span>
      </span>
      <input
        type="number"
        step={step}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="mt-1 w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm font-semibold text-slate-900 placeholder:font-normal placeholder:text-slate-300 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
      />
    </label>
  );
}
