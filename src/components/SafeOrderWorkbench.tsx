import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  ClipboardCheck,
  Loader2,
  PackagePlus,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { searchFormularyDrugs, submitOrdersAtomically } from '../api/wardApi';
import type {
  AllergyItem,
  BatchOrderReceipt,
  ComputedRegimen,
  DraftOrderItem,
  DrugSearchResult,
  FacilityOrderConfig,
  SessionContext,
  WardPatient,
} from '../api/types';
import { classifyFormulation, computeSmartDosing, UNIVERSAL_CARE_SETS, type CareSetTemplate } from '../clinical/dosingEngine';
import { printPharmacySlip } from '../utils/printSlip';
import { checkDrugAllergy } from '../clinical/allergyCheck';

interface SafeOrderWorkbenchProps {
  patient: WardPatient;
  session: SessionContext;
  config: FacilityOrderConfig;
  allergies: AllergyItem[];
  onOrdersSubmitted: (receipt: BatchOrderReceipt) => void;
}

export function SafeOrderWorkbench({ patient, session, config, allergies, onOrdersSubmitted }: SafeOrderWorkbenchProps) {
  const [subTab, setSubTab] = useState<'quick' | 'sets'>('quick');
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<DrugSearchResult[]>([]);
  const [selectedDrug, setSelectedDrug] = useState<DrugSearchResult | null>(null);
  const [draftRegimen, setDraftRegimen] = useState<ComputedRegimen | null>(null);
  const [indication, setIndication] = useState('');
  const [dosingBlockMsg, setDosingBlockMsg] = useState<string | null>(null);

  const [queue, setQueue] = useState<DraftOrderItem[]>([]);
  const [loadingSetId, setLoadingSetId] = useState<string | null>(null);
  const [setNotice, setSetNotice] = useState<string | null>(null);

  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [lastReceipt, setLastReceipt] = useState<BatchOrderReceipt | null>(null);

  const abortRef = useRef<AbortController | null>(null);

  // Hard Safety Gates
  const safetyBlocks = useMemo(() => {
    const blocks: string[] = [];
    if (!session.authenticated || !session.providerUuid) {
      blocks.push('Your OpenMRS account has no Provider profile linked — ordering is blocked for clinical non-repudiation.');
    }
    if (!patient.visitUuid && !patient.latestEncounterUuid) {
      blocks.push('This patient has NO active visit or encounter in TaifaCare. Start an active visit before ordering.');
    }
    if (patient.age === null) {
      blocks.push('Patient Age / Date of Birth is missing in OpenMRS. Automated age-based dosing is blocked to prevent pediatric overdose.');
    }
    return blocks;
  }, [patient, session]);

  const isOrderingBlocked = safetyBlocks.length > 0;

  // Allergy screening for the drug currently being prescribed
  const [allergyAck, setAllergyAck] = useState(false);
  const allergyHits = useMemo(
    () => (selectedDrug ? checkDrugAllergy(selectedDrug.display, allergies) : []),
    [selectedDrug, allergies],
  );

  // Reset workbench when switching patient
  useEffect(() => {
    setSelectedDrug(null);
    setDraftRegimen(null);
    setQueue([]);
    setLastReceipt(null);
    setSubmitError(null);
    setDosingBlockMsg(null);
    setSetNotice(null);
  }, [patient.patientUuid]);

  // Debounced live formulary search
  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setSearchResults([]);
      setSearching(false);
      return;
    }

    const timer = setTimeout(async () => {
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setSearching(true);
      try {
        const res = await searchFormularyDrugs(trimmed, ctrl.signal);
        setSearchResults(res);
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setSearchResults([]);
        }
      } finally {
        setSearching(false);
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [query]);

  function handleSelectDrug(drug: DrugSearchResult) {
    setSelectedDrug(drug);
    setAllergyAck(false);
    setSearchResults([]);
    setQuery(drug.display);
    setSubmitError(null);

    const res = computeSmartDosing(drug, patient.age, config);
    if (!res.ok) {
      setDraftRegimen(null);
      setDosingBlockMsg(res.reason);
    } else {
      setDosingBlockMsg(null);
      setDraftRegimen(res.regimen);
      setIndication(res.regimen.rationale);
    }
  }

  function handleAddSelectedToQueue() {
    if (!selectedDrug || !draftRegimen) return;
    setQueue((prev) => [
      ...prev,
      {
        id: `${selectedDrug.uuid}_${Date.now()}`,
        drug: selectedDrug,
        regimen: draftRegimen,
        indication:
          allergyHits.length > 0
            ? `${indication.trim() || draftRegimen.rationale} [ALLERGY OVERRIDE ACKNOWLEDGED: ${allergyHits
                .map((h) => `${h.allergen} – ${h.reason}`)
                .join('; ')}]`
            : indication.trim() || draftRegimen.rationale,
      },
    ]);
    setSelectedDrug(null);
    setDraftRegimen(null);
    setQuery('');
    setIndication('');
  }

  async function handleStageCareSet(set: CareSetTemplate) {
    if (isOrderingBlocked) return;
    setLoadingSetId(set.id);
    setSetNotice(null);
    const staged: DraftOrderItem[] = [];
    const unresolved: string[] = [];
    const allergySkipped: string[] = [];

    for (const item of set.items) {
      try {
        const matches = await searchFormularyDrugs(item.searchQuery);
        let chosen = matches[0];
        if (item.preferInjectable && matches.length > 1) {
          const inj = matches.find((m) => classifyFormulation(m.display, m.dosageForm).isInjectable);
          if (inj) chosen = inj;
        }
        if (!chosen) {
          unresolved.push(item.searchQuery);
          continue;
        }
        const hits = checkDrugAllergy(chosen.display, allergies);
        if (hits.length > 0) {
          allergySkipped.push(`${chosen.display} (${hits.map((h) => h.allergen).join(', ')})`);
          continue;
        }
        const computed = computeSmartDosing(chosen, patient.age, config);
        if (computed.ok) {
          staged.push({
            id: `${chosen.uuid}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            drug: chosen,
            regimen: computed.regimen,
            indication: item.indication,
          });
        }
      } catch {
        unresolved.push(item.searchQuery);
      }
    }

    if (staged.length > 0) {
      setQueue((prev) => [...prev, ...staged]);
    }
    const parts = [`Staged ${staged.length} order(s) from "${set.name}" for review.`];
    if (unresolved.length > 0) parts.push(`Not in this hospital's formulary: ${unresolved.join(', ')}.`);
    if (allergySkipped.length > 0) {
      parts.push(`⚠ Skipped due to recorded allergy: ${allergySkipped.join('; ')}. Prescribe manually only if clinically justified.`);
    }
    setSetNotice(parts.join(' '));
    setLoadingSetId(null);
  }

  async function handleConfirmSubmit() {
    setSubmitting(true);
    setSubmitError(null);
    try {
      const receipt = await submitOrdersAtomically({
        patient,
        session,
        config,
        drafts: queue,
      });
      setLastReceipt(receipt);
      setQueue([]);
      setShowConfirmModal(false);
      onOrdersSubmitted(receipt);
    } catch (err) {
      setSubmitError((err as Error).message || 'Order submission failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      {/* Safety Block Banner */}
      {safetyBlocks.length > 0 && (
        <div className="rounded-2xl border border-rose-300 bg-rose-50 p-4 text-xs text-rose-900">
          <div className="flex items-center gap-2 font-bold text-rose-800">
            <AlertOctagon className="h-4 w-4 shrink-0" />
            Clinical Safety Gate Active — Ordering Blocked
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            {safetyBlocks.map((b, i) => (
              <li key={i}>{b}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Last Receipt Banner */}
      {lastReceipt && (
        <div className="rounded-2xl border border-emerald-300 bg-emerald-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm font-bold text-emerald-900">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              {lastReceipt.items.length} Order(s) Signed & Saved to OpenMRS
            </div>
            <button
              type="button"
              onClick={() =>
                printPharmacySlip(lastReceipt, session.sessionLocation?.display || 'TaifaCare Facility')
              }
              className="flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
            >
              <Printer className="h-3.5 w-3.5" />
              Print Pharmacy Slip
            </button>
          </div>
          <div className="mt-2 space-y-1 text-xs text-emerald-800">
            {lastReceipt.items.map((item, idx) => (
              <div key={idx}>
                • <strong>{item.drugName}</strong> — {item.summary} (Qty: {item.quantity} {item.quantityUnits})
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Main Workbench Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div>
            <h3 className="flex items-center gap-2 text-base font-bold text-slate-900">
              <Sparkles className="h-4 w-4 text-teal-600" />
              Safe Order Workbench
            </h3>
            <p className="text-xs text-slate-500">
              Smart age-scaled defaults mapped live to this facility&apos;s OpenMRS formulary &amp; order config.
            </p>
          </div>

          <div className="flex rounded-xl bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setSubTab('quick')}
              className={`rounded-lg px-3 py-1.5 transition ${
                subTab === 'quick' ? 'bg-white text-teal-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Quick Prescribe
            </button>
            <button
              type="button"
              onClick={() => setSubTab('sets')}
              className={`rounded-lg px-3 py-1.5 transition ${
                subTab === 'sets' ? 'bg-white text-teal-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              Universal Care Sets
            </button>
          </div>
        </div>

        {/* SUB-TAB 1: QUICK PRESCRIBE */}
        {subTab === 'quick' && (
          <div className="mt-4 space-y-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={query}
                disabled={isOrderingBlocked}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search hospital formulary (e.g. Paracetamol Injection, Ceftriaxone, Gentamicin)..."
                className="w-full rounded-xl border border-slate-300 bg-white py-2.5 pr-10 pl-10 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-100"
              />
              {searching && (
                <Loader2 className="absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 animate-spin text-teal-600" />
              )}

              {searchResults.length > 0 && (
                <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-xl border border-slate-200 bg-white shadow-lg">
                  {searchResults.map((d) => {
                    const flags = classifyFormulation(d.display, d.dosageForm);
                    return (
                      <button
                        key={d.uuid}
                        type="button"
                        onClick={() => handleSelectDrug(d)}
                        className="flex w-full items-center justify-between border-b border-slate-100 px-3.5 py-2.5 text-left text-xs hover:bg-teal-50"
                      >
                        <div>
                          <div className="font-semibold text-slate-900">{d.display}</div>
                          <div className="text-[11px] text-slate-500">
                            {d.dosageForm || 'Hospital Formulary'} {d.strength ? `• ${d.strength}` : ''}
                          </div>
                        </div>
                        <span
                          className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                            flags.isInjectable
                              ? 'bg-blue-100 text-blue-800'
                              : flags.isLiquid
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-100 text-slate-700'
                          }`}
                        >
                          {flags.isInjectable ? 'IV / INJ' : flags.isLiquid ? 'LIQUID' : flags.isSuppository ? 'PR' : 'ORAL'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {dosingBlockMsg && (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
                {dosingBlockMsg}
              </div>
            )}

            {/* Editable Smart Regimen Form */}
            {selectedDrug && draftRegimen && (
              <div className="space-y-3 rounded-xl border border-teal-200 bg-teal-50/40 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900">{selectedDrug.display}</div>
                    <div className="text-xs font-medium text-teal-800">{draftRegimen.protocolMatch}</div>
                  </div>
                  <span className="rounded-full bg-teal-600 px-2.5 py-0.5 text-[11px] font-semibold text-white">
                    {draftRegimen.ageGroup}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  <label className="block text-xs">
                    <span className="font-semibold text-slate-700">Dose</span>
                    <input
                      type="number"
                      min="0.1"
                      step="any"
                      value={draftRegimen.dose}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setDraftRegimen((prev) =>
                          prev ? { ...prev, dose: val, doseSummary: `${val} ${prev.doseUnitsDisplay}` } : prev,
                        );
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-semibold"
                    />
                  </label>

                  <label className="block text-xs">
                    <span className="font-semibold text-slate-700">Dose Unit</span>
                    <select
                      value={draftRegimen.doseUnitsUuid || ''}
                      onChange={(e) => {
                        const chosen = config.drugDosingUnits.find((u) => u.uuid === e.target.value);
                        setDraftRegimen((prev) =>
                          prev && chosen
                            ? {
                                ...prev,
                                doseUnitsUuid: chosen.uuid,
                                doseUnitsDisplay: chosen.display,
                                doseSummary: `${prev.dose} ${chosen.display}`,
                              }
                            : prev,
                        );
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium"
                    >
                      {config.drugDosingUnits.map((u) => (
                        <option key={u.uuid} value={u.uuid}>
                          {u.display}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs">
                    <span className="font-semibold text-slate-700">Route</span>
                    <select
                      value={draftRegimen.routeUuid || ''}
                      onChange={(e) => {
                        const chosen = config.drugRoutes.find((r) => r.uuid === e.target.value);
                        setDraftRegimen((prev) =>
                          prev && chosen ? { ...prev, routeUuid: chosen.uuid, routeDisplay: chosen.display } : prev,
                        );
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium"
                    >
                      {config.drugRoutes.map((r) => (
                        <option key={r.uuid} value={r.uuid}>
                          {r.display}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs">
                    <span className="font-semibold text-slate-700">Frequency</span>
                    <select
                      value={draftRegimen.freqUuid || ''}
                      onChange={(e) => {
                        const chosen = config.orderFrequencies.find((f) => f.uuid === e.target.value);
                        setDraftRegimen((prev) =>
                          prev && chosen ? { ...prev, freqUuid: chosen.uuid, freqDisplay: chosen.display } : prev,
                        );
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium"
                    >
                      {config.orderFrequencies.map((f) => (
                        <option key={f.uuid} value={f.uuid}>
                          {f.display}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block text-xs">
                    <span className="font-semibold text-slate-700">Duration (Days)</span>
                    <input
                      type="number"
                      min="1"
                      value={draftRegimen.duration}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value));
                        setDraftRegimen((prev) => (prev ? { ...prev, duration: val } : prev));
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-semibold"
                    />
                  </label>

                  <label className="block text-xs">
                    <span className="font-semibold text-slate-700">Dispense Qty ({draftRegimen.quantityUnitsDisplay})</span>
                    <input
                      type="number"
                      min="1"
                      value={draftRegimen.quantity}
                      onChange={(e) => {
                        const val = Math.max(1, Number(e.target.value));
                        setDraftRegimen((prev) => (prev ? { ...prev, quantity: val } : prev));
                      }}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-sm font-semibold"
                    />
                  </label>
                </div>

                <label className="block text-xs">
                  <span className="font-semibold text-slate-700">Clinical Indication / Rationale</span>
                  <input
                    type="text"
                    value={indication}
                    onChange={(e) => setIndication(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs"
                  />
                </label>

                {allergyHits.length > 0 && (
                  <div className="rounded-xl border-2 border-rose-400 bg-rose-50 p-3 text-xs text-rose-900">
                    <div className="flex items-center gap-2 text-sm font-extrabold text-rose-800">
                      <AlertOctagon className="h-4 w-4" />
                      ALLERGY ALERT
                    </div>
                    <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
                      {allergyHits.map((h, i) => (
                        <li key={i}>
                          Recorded allergy: <strong>{h.allergen}</strong>
                          {h.severity ? ` (${h.severity})` : ''} · {h.reason}
                        </li>
                      ))}
                    </ul>
                    <label className="mt-2 flex cursor-pointer items-center gap-2 font-semibold">
                      <input
                        type="checkbox"
                        checked={allergyAck}
                        onChange={(e) => setAllergyAck(e.target.checked)}
                        className="h-4 w-4 accent-rose-600"
                      />
                      I have reviewed this allergy and the prescriber confirms it should still be given
                    </label>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedDrug(null);
                      setDraftRegimen(null);
                    }}
                    className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAddSelectedToQueue}
                    disabled={allergyHits.length > 0 && !allergyAck}
                    className="flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-40"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add to Review Queue
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* SUB-TAB 2: UNIVERSAL CARE SETS */}
        {subTab === 'sets' && (
          <div className="mt-4 space-y-3">
            {setNotice && (
              <div className="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2.5 text-xs font-medium text-teal-900">
                {setNotice}
              </div>
            )}
            {UNIVERSAL_CARE_SETS.map((set) => (
              <div
                key={set.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4"
              >
                <div className="max-w-md">
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-bold text-slate-900">{set.name}</h4>
                    <span className="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                      {set.wardTag}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-600">{set.description}</p>
                </div>

                <button
                  type="button"
                  disabled={isOrderingBlocked || loadingSetId === set.id}
                  onClick={() => handleStageCareSet(set)}
                  className="flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  {loadingSetId === set.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <PackagePlus className="h-4 w-4" />
                  )}
                  Stage for Review
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Staged Review Queue */}
      {queue.length > 0 && (
        <div className="rounded-2xl border-2 border-teal-500/40 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <ClipboardCheck className="h-4 w-4 text-teal-600" />
              Order Review Queue ({queue.length})
            </h4>
            <button
              type="button"
              onClick={() => setQueue([])}
              className="text-xs font-medium text-slate-500 hover:text-rose-600"
            >
              Clear All
            </button>
          </div>

          <div className="space-y-2">
            {queue.map((item) => (
              <div
                key={item.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs"
              >
                <div>
                  <div className="font-bold text-slate-900">{item.drug.display}</div>
                  <div className="mt-0.5 text-slate-700">
                    {item.regimen.doseSummary} • {item.regimen.routeDisplay} • {item.regimen.freqDisplay} ×{' '}
                    {item.regimen.duration}d
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    Dispense: <strong>{item.regimen.quantity} {item.regimen.quantityUnitsDisplay}</strong> •{' '}
                    {item.indication}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setQueue((prev) => prev.filter((q) => q.id !== item.id))}
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
            ))}
          </div>

          <button
            type="button"
            disabled={isOrderingBlocked}
            onClick={() => {
              setSubmitError(null);
              setShowConfirmModal(true);
            }}
            className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-teal-600 py-3 text-sm font-bold text-white shadow-sm hover:bg-teal-700 disabled:opacity-50"
          >
            <ShieldCheck className="h-4 w-4" />
            Review &amp; Sign {queue.length} Order{queue.length > 1 ? 's' : ''}
          </button>
        </div>
      )}

      {/* Mandatory Clinician Confirmation Modal */}
      {showConfirmModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900">Confirm &amp; Sign Clinical Orders</h3>
                <p className="mt-0.5 text-xs text-slate-500">
                  Verify patient identity, dose, route, and quantity before writing to TaifaCare.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowConfirmModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 rounded-xl bg-slate-100 p-3 text-xs">
              <div className="font-bold text-slate-900">
                Patient: {patient.displayName} (#{patient.identifier})
              </div>
              <div className="mt-0.5 text-slate-600">
                Age: {patient.age}y • {patient.gender} • Ward: {patient.locationName}
              </div>
              <div className="mt-0.5 text-slate-600">
                Signing Clinician: <strong>{session.displayName}</strong>
              </div>
            </div>

            <div className="mt-4 max-h-60 space-y-2 overflow-y-auto">
              {queue.map((item) => (
                <div key={item.id} className="rounded-xl border border-slate-200 p-3 text-xs">
                  <div className="font-bold text-slate-900">{item.drug.display}</div>
                  <div className="mt-0.5 text-slate-700">
                    {item.regimen.doseSummary} • {item.regimen.routeDisplay} • {item.regimen.freqDisplay} ×{' '}
                    {item.regimen.duration} days
                  </div>
                  <div className="mt-0.5 font-semibold text-teal-700">
                    Dispense: {item.regimen.quantity} {item.regimen.quantityUnitsDisplay}
                  </div>
                </div>
              ))}
            </div>

            {submitError && (
              <div className="mt-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                {submitError}
              </div>
            )}

            <div className="mt-5 flex justify-end gap-2.5">
              <button
                type="button"
                disabled={submitting}
                onClick={() => setShowConfirmModal(false)}
                className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                Back to Edit
              </button>
              <button
                type="button"
                disabled={submitting}
                onClick={handleConfirmSubmit}
                className="flex items-center gap-2 rounded-xl bg-teal-600 px-5 py-2 text-xs font-bold text-white hover:bg-teal-700 disabled:opacity-50"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Confirm &amp; Submit to OpenMRS
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
