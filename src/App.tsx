import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Activity, AlertOctagon, CheckSquare, LayoutDashboard, Pill, Stethoscope } from 'lucide-react';
import { discoverFacilityConfig, fetchSessionContext } from './api/facilityConfig';
import { fetchNursingNotes, fetchWardHandoverSummaries } from './api/nursingApi';
import {
  fetchActiveDrugOrders,
  fetchActiveWardVisits,
  fetchPatientAllergies,
  fetchPatientByUuid,
  fetchPatientLabResults,
  fetchPatientVitals,
  fetchPatientsForWard,
  voidOrder,
} from './api/wardApi';
import type {
  ActiveDrugOrder,
  AllergyStatus,
  FacilityOrderConfig,
  HandoverPatientSummary,
  LabResultItem,
  NursingNoteItem,
  SessionContext,
  VitalSnapshot,
  WardPatient,
} from './api/types';
import { deriveNews2, initialsOf, isNews2Escalation, summarizeMedsDue } from './clinical/acuity';
import { AppHeader } from './components/AppHeader';
import { FacilityConfigView } from './components/FacilityConfigView';
import { MarGrid } from './components/MarGrid';
import { PatientBanner } from './components/PatientBanner';
import { PatientSummary } from './components/PatientSummary';
import { SafeOrderWorkbench } from './components/SafeOrderWorkbench';
import { ShiftHandoverView } from './components/ShiftHandoverView';
import { SideNav, type MainView } from './components/SideNav';
import { UnitCensus } from './components/UnitCensus';
import { VitalsNotesPanel } from './components/VitalsNotesPanel';
import { WardPicker } from './components/WardPicker';

type PatientTab = 'summary' | 'mar' | 'obs' | 'orders';

const SAVED_WARD_KEY = 'tc_nurse_suite_selected_ward_v1';
const CENSUS_ENRICH_CAP = 40;

function extractPatientUuidFromUrl(): string | null {
  const m = window.location.pathname.match(/\/patient\/([a-f0-9-]{36})/i);
  return m ? m[1] : null;
}

function getSavedWardUuid(): string | null {
  try {
    return localStorage.getItem(SAVED_WARD_KEY);
  } catch {
    return null;
  }
}

function setSavedWardUuid(uuid: string | null): void {
  try {
    if (uuid) localStorage.setItem(SAVED_WARD_KEY, uuid);
    else localStorage.removeItem(SAVED_WARD_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function App() {
  const [isOpen, setIsOpen] = useState(false);
  const [activeView, setActiveView] = useState<MainView>('census');
  const [patientTab, setPatientTab] = useState<PatientTab>('summary');

  const [session, setSession] = useState<SessionContext | null>(null);
  const [config, setConfig] = useState<FacilityOrderConfig | null>(null);
  const [booting, setBooting] = useState(false);

  // Unit census
  const [wardPatients, setWardPatients] = useState<WardPatient[]>([]);
  const [wardLoading, setWardLoading] = useState(false);
  const [wardError, setWardError] = useState<string | null>(null);
  const [selectedLocationUuid, setSelectedLocationUuid] = useState<string | null>(() => getSavedWardUuid());
  const [showAllMode, setShowAllMode] = useState(false);
  const [loadStrategy, setLoadStrategy] = useState<string | null>(null);
  const [census, setCensus] = useState<Record<string, HandoverPatientSummary>>({});
  const [censusLoading, setCensusLoading] = useState(false);
  const [censusProgress, setCensusProgress] = useState({ loaded: 0, total: 0 });

  // Selected patient chart
  const [selectedPatient, setSelectedPatient] = useState<WardPatient | null>(null);
  const [vitals, setVitals] = useState<VitalSnapshot | null>(null);
  const [labs, setLabs] = useState<LabResultItem[]>([]);
  const [activeOrders, setActiveOrders] = useState<ActiveDrugOrder[]>([]);
  const [notes, setNotes] = useState<NursingNoteItem[]>([]);
  const [allergies, setAllergies] = useState<AllergyStatus | null>(null);
  const [chartLoading, setChartLoading] = useState(false);
  const [chartError, setChartError] = useState<string | null>(null);

  // Request guards: drop stale responses so one patient's data never renders under another's name
  const wardReqRef = useRef(0);
  const censusReqRef = useRef(0);
  const chartReqRef = useRef(0);

  const enrichCensus = useCallback(async (patients: WardPatient[], cfg: FacilityOrderConfig) => {
    const reqId = ++censusReqRef.current;
    const scoped = patients.slice(0, CENSUS_ENRICH_CAP);
    setCensus({});
    setCensusProgress({ loaded: 0, total: scoped.length });
    if (scoped.length === 0) {
      setCensusLoading(false);
      return;
    }
    setCensusLoading(true);
    try {
      await fetchWardHandoverSummaries(
        scoped,
        cfg,
        (loaded, total) => {
          if (reqId === censusReqRef.current) setCensusProgress({ loaded, total });
        },
        (batch) => {
          if (reqId !== censusReqRef.current) return;
          setCensus((prev) => {
            const next = { ...prev };
            for (const s of batch) next[s.patient.patientUuid] = s;
            return next;
          });
        },
      );
    } finally {
      if (reqId === censusReqRef.current) setCensusLoading(false);
    }
  }, []);

  const loadChartData = useCallback(async (patient: WardPatient, cfg: FacilityOrderConfig) => {
    const reqId = ++chartReqRef.current;
    setChartLoading(true);
    setChartError(null);
    try {
      const [v, l, o, n, a] = await Promise.all([
        fetchPatientVitals(patient.patientUuid),
        fetchPatientLabResults(patient.patientUuid),
        fetchActiveDrugOrders(patient.patientUuid, cfg),
        fetchNursingNotes(patient.patientUuid),
        fetchPatientAllergies(patient.patientUuid),
      ]);
      if (reqId !== chartReqRef.current) return;
      setVitals(v);
      setLabs(l);
      setActiveOrders(o);
      setNotes(n);
      setAllergies(a);
      setCensus((prev) => ({
        ...prev,
        [patient.patientUuid]: { patient, vitals: v, labs: l, activeOrders: o, notes: n },
      }));
    } catch (err) {
      if (reqId === chartReqRef.current) {
        setChartError((err as Error).message || 'Could not load this patient’s chart from OpenMRS.');
      }
    } finally {
      if (reqId === chartReqRef.current) setChartLoading(false);
    }
  }, []);

  const loadSingleWard = useCallback(
    async (wardUuid: string, wardName: string, cfg: FacilityOrderConfig) => {
      const reqId = ++wardReqRef.current;
      setWardLoading(true);
      setWardError(null);
      setShowAllMode(false);
      setWardPatients([]);
      setCensus({});
      try {
        const { patients, strategy } = await fetchPatientsForWard(wardUuid, wardName);
        if (reqId !== wardReqRef.current) return;
        setWardPatients(patients);
        setLoadStrategy(strategy);
        void enrichCensus(patients, cfg);
      } catch (err) {
        if (reqId === wardReqRef.current) setWardError((err as Error).message || 'Failed to load this unit');
      } finally {
        if (reqId === wardReqRef.current) setWardLoading(false);
      }
    },
    [enrichCensus],
  );

  const loadAllActive = useCallback(
    async (cfg: FacilityOrderConfig) => {
      const reqId = ++wardReqRef.current;
      setWardLoading(true);
      setWardError(null);
      setSelectedLocationUuid(null);
      setSavedWardUuid(null);
      setShowAllMode(true);
      setWardPatients([]);
      setCensus({});
      try {
        // Scope strictly to the logged-in hospital (never pull other hospitals on a multi-facility server!)
        const facilityUuid = cfg.facilityRoot?.uuid ?? null;
        const visits = await fetchActiveWardVisits(facilityUuid);
        if (reqId !== wardReqRef.current) return;
        setWardPatients(visits);
        setLoadStrategy(facilityUuid ? `Active visits · ${cfg.facilityRoot?.display}` : 'Active visits');
        void enrichCensus(visits, cfg);
      } catch (err) {
        if (reqId === wardReqRef.current) setWardError((err as Error).message || 'Failed to load active visits');
      } finally {
        if (reqId === wardReqRef.current) setWardLoading(false);
      }
    },
    [enrichCensus],
  );

  const openPatient = useCallback(
    (p: WardPatient) => {
      // Clear the previous chart first, then show cached census data while fresh data loads
      const cached = census[p.patientUuid];
      setSelectedPatient(p);
      setActiveView('patient');
      setPatientTab('summary');
      setChartError(null);
      setVitals(cached?.vitals ?? null);
      setLabs(cached?.labs ?? []);
      setActiveOrders(cached?.activeOrders ?? []);
      setNotes(cached?.notes ?? []);
      setAllergies(null);
      if (config) void loadChartData(p, config);
    },
    [census, config, loadChartData],
  );

  const bootstrap = useCallback(
    async (forceRefreshConfig = false) => {
      setBooting(true);
      try {
        // Fetch session FIRST so facility discovery scopes strictly to the logged-in hospital!
        const sess = await fetchSessionContext();
        setSession(sess);
        const cfg = await discoverFacilityConfig(sess.sessionLocation, forceRefreshConfig);
        setConfig(cfg);

        const savedWard = getSavedWardUuid();
        const match = savedWard ? cfg.locations.find((l) => l.uuid === savedWard) : null;
        if (match) {
          setSelectedLocationUuid(match.uuid);
          await loadSingleWard(match.uuid, match.display, cfg);
        } else {
          setSelectedLocationUuid(null);
          setWardPatients([]);
        }

        const urlPatientUuid = extractPatientUuidFromUrl();
        if (urlPatientUuid) {
          const p = await fetchPatientByUuid(urlPatientUuid);
          if (p) {
            setSelectedPatient(p);
            setActiveView('patient');
            setPatientTab('summary');
            await loadChartData(p, cfg);
          }
        }
      } catch (err) {
        setWardError((err as Error).message || 'Could not connect to the OpenMRS REST API.');
      } finally {
        setBooting(false);
      }
    },
    [loadChartData, loadSingleWard],
  );

  useEffect(() => {
    if (isOpen && !config && !booting) void bootstrap(false);
  }, [isOpen, config, booting, bootstrap]);

  const handleSelectWard = useCallback(
    (uuid: string) => {
      if (!config) return;
      setSelectedLocationUuid(uuid);
      setSavedWardUuid(uuid);
      setActiveView('census');
      const name = config.locations.find((l) => l.uuid === uuid)?.display || 'Selected unit';
      void loadSingleWard(uuid, name, config);
    },
    [config, loadSingleWard],
  );

  const handleChangeWard = useCallback(() => {
    wardReqRef.current += 1;
    censusReqRef.current += 1;
    setSelectedLocationUuid(null);
    setSavedWardUuid(null);
    setShowAllMode(false);
    setWardPatients([]);
    setCensus({});
    setCensusLoading(false);
    setActiveView('census');
  }, []);

  const handleReload = useCallback(() => {
    if (!config) return;
    if (showAllMode) void loadAllActive(config);
    else if (selectedLocationUuid) {
      const name = config.locations.find((l) => l.uuid === selectedLocationUuid)?.display || 'Selected unit';
      void loadSingleWard(selectedLocationUuid, name, config);
    }
  }, [config, showAllMode, selectedLocationUuid, loadAllActive, loadSingleWard]);

  async function handleVoidOrder(order: ActiveDrugOrder) {
    if (!selectedPatient || !config) return;
    if (!window.confirm(`Void your order for "${order.drugName}" (${order.orderNumber})?`)) return;
    try {
      await voidOrder(order.uuid);
      await loadChartData(selectedPatient, config);
    } catch (err) {
      window.alert(`Could not void order: ${(err as Error).message}`);
    }
  }

  const wardName = showAllMode
    ? `All active visits · ${config?.facilityRoot?.display || 'This hospital'}`
    : config?.locations.find((l) => l.uuid === selectedLocationUuid)?.display || 'No ward selected';

  const escalationCount = useMemo(
    () =>
      wardPatients.filter((p) => {
        const s = census[p.patientUuid];
        return s ? isNews2Escalation(deriveNews2(s.vitals, s.notes)) : false;
      }).length,
    [wardPatients, census],
  );

  const patientNews = useMemo(() => deriveNews2(vitals, notes), [vitals, notes]);
  const marDue = useMemo(() => {
    if (!selectedPatient) return 0;
    const s = summarizeMedsDue(selectedPatient.patientUuid, activeOrders, notes);
    return s.due + s.overdue;
  }, [selectedPatient, activeOrders, notes]);

  const position = useMemo(() => {
    if (!selectedPatient) return null;
    const idx = wardPatients.findIndex((p) => p.patientUuid === selectedPatient.patientUuid);
    return idx >= 0 ? { index: idx, total: wardPatients.length } : null;
  }, [wardPatients, selectedPatient]);

  if (!isOpen) {
    return (
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className="fixed right-5 bottom-5 z-[999999] flex items-center gap-2.5 rounded-full bg-slate-950 py-2.5 pr-5 pl-2.5 text-sm font-bold text-white shadow-2xl ring-1 ring-white/10 transition hover:-translate-y-0.5 hover:bg-slate-900"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-teal-400 to-teal-600">
          <Stethoscope className="h-4 w-4" />
        </span>
        Nurse Suite
      </button>
    );
  }

  const hasUnit = Boolean(selectedLocationUuid) || showAllMode;

  return (
    <div className="fixed inset-0 z-[999999] flex bg-slate-100 text-slate-900">
      <SideNav
        activeView={activeView}
        onSelectView={setActiveView}
        hasPatient={Boolean(selectedPatient)}
        patientInitials={selectedPatient ? initialsOf(selectedPatient.displayName) : null}
        escalationCount={escalationCount}
        onExit={() => setIsOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        <AppHeader
          session={session}
          config={config}
          selectedWardUuid={selectedLocationUuid}
          showAllMode={showAllMode}
          patients={wardPatients}
          onSelectWard={handleSelectWard}
          onLoadAll={() => config && void loadAllActive(config)}
          onChangeWard={handleChangeWard}
          onOpenPatient={openPatient}
          onSync={() => void bootstrap(true)}
          syncing={booting || wardLoading}
        />

        <main className="min-h-0 flex-1 overflow-y-auto">
          {activeView === 'census' &&
            (hasUnit ? (
              <UnitCensus
                patients={wardPatients}
                census={census}
                censusLoading={censusLoading}
                censusProgress={censusProgress}
                loading={wardLoading || booting}
                error={wardError}
                wardName={wardName}
                loadStrategy={loadStrategy}
                onSelectPatient={openPatient}
                onReload={handleReload}
                onChangeWard={handleChangeWard}
              />
            ) : (
              <WardPicker
                config={config}
                loading={booting}
                onSelectWard={handleSelectWard}
                onLoadAll={() => config && void loadAllActive(config)}
              />
            ))}

          {activeView === 'patient' && selectedPatient && session && config && (
            <div>
              <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 shadow-xs backdrop-blur">
                <PatientBanner
                  patient={selectedPatient}
                  news={patientNews}
                  allergies={allergies}
                  weight={vitals?.weight ?? null}
                  position={position}
                  onPrev={() => position && position.index > 0 && openPatient(wardPatients[position.index - 1])}
                  onNext={() =>
                    position && position.index < position.total - 1 && openPatient(wardPatients[position.index + 1])
                  }
                  onBack={() => setActiveView('census')}
                />
                <div className="flex gap-1 px-5">
                  <TabButton active={patientTab === 'summary'} onClick={() => setPatientTab('summary')} icon={<LayoutDashboard />}>
                    Summary
                  </TabButton>
                  <TabButton
                    active={patientTab === 'mar'}
                    onClick={() => setPatientTab('mar')}
                    icon={<CheckSquare />}
                    badge={marDue > 0 ? marDue : undefined}
                  >
                    MAR
                  </TabButton>
                  <TabButton active={patientTab === 'obs'} onClick={() => setPatientTab('obs')} icon={<Activity />}>
                    Obs &amp; notes
                  </TabButton>
                  <TabButton active={patientTab === 'orders'} onClick={() => setPatientTab('orders')} icon={<Pill />}>
                    Orders
                  </TabButton>
                </div>
              </div>

              <div className="mx-auto max-w-[1440px] px-6 py-5">
                {chartError && (
                  <div className="mb-4 flex items-start gap-2 rounded-xl bg-rose-50 px-4 py-3 text-[13px] text-rose-800 ring-1 ring-rose-200">
                    <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0" />
                    <div>
                      <strong>Chart may be incomplete.</strong> {chartError} Refresh before acting on this information.
                    </div>
                  </div>
                )}

                {patientTab === 'summary' && (
                  <PatientSummary
                    patient={selectedPatient}
                    vitals={vitals}
                    labs={labs}
                    activeOrders={activeOrders}
                    notes={notes}
                    news={patientNews}
                    loading={chartLoading}
                    onRefresh={() => void loadChartData(selectedPatient, config)}
                    onVoidOrder={handleVoidOrder}
                    currentUserDisplayName={session.displayName}
                    onRecordObs={() => setPatientTab('obs')}
                    onOpenMar={() => setPatientTab('mar')}
                  />
                )}

                {patientTab === 'mar' && (
                  <MarGrid
                    patient={selectedPatient}
                    session={session}
                    config={config}
                    activeOrders={activeOrders}
                    notes={notes}
                    onRecorded={() => void loadChartData(selectedPatient, config)}
                  />
                )}

                {patientTab === 'obs' && (
                  <div className="mx-auto max-w-4xl">
                    <VitalsNotesPanel
                      patient={selectedPatient}
                      session={session}
                      config={config}
                      recentNotes={notes}
                      onSaved={() => void loadChartData(selectedPatient, config)}
                    />
                  </div>
                )}

                {patientTab === 'orders' && (
                  <div className="mx-auto max-w-4xl">
                    <SafeOrderWorkbench
                      patient={selectedPatient}
                      session={session}
                      config={config}
                      allergies={allergies?.items ?? []}
                      onOrdersSubmitted={() => void loadChartData(selectedPatient, config)}
                    />
                  </div>
                )}
              </div>
            </div>
          )}

          {activeView === 'handover' && (
            <ShiftHandoverView
              patients={wardPatients}
              census={census}
              censusLoading={censusLoading}
              censusProgress={censusProgress}
              wardName={wardName}
              hasUnit={hasUnit}
              session={session}
              onOpenPatient={openPatient}
              onReload={handleReload}
            />
          )}

          {activeView === 'config' && (
            <FacilityConfigView config={config} onRefresh={() => void bootstrap(true)} refreshing={booting} />
          )}
        </main>
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon,
  badge,
  children,
}: {
  active: boolean;
  onClick: () => void;
  icon: ReactNode;
  badge?: number;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`relative flex items-center gap-2 px-3.5 py-2.5 text-[13px] font-semibold transition [&>svg]:h-4 [&>svg]:w-4 ${
        active ? 'text-teal-700' : 'text-slate-500 hover:text-slate-900'
      }`}
    >
      {icon}
      {children}
      {badge !== undefined && (
        <span className="rounded-full bg-rose-600 px-1.5 text-[10.5px] leading-[18px] font-bold text-white">{badge}</span>
      )}
      {active && <span className="absolute right-2 bottom-0 left-2 h-[3px] rounded-t-full bg-teal-600" />}
    </button>
  );
}
