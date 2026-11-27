export interface OpenmrsRef {
  uuid: string;
  display: string;
}

export interface SessionContext {
  authenticated: boolean;
  userUuid: string | null;
  username: string | null;
  displayName: string;
  providerUuid: string | null;
  providerDisplay: string | null;
  sessionLocation: OpenmrsRef | null;
}

export interface FrequencyOption {
  uuid: string;
  display: string;
  frequencyPerDay: number | null;
  names: string[];
}

export interface FacilityLocation {
  uuid: string;
  display: string;
  tags: string[];
  isInpatientWard: boolean;
  parentUuid?: string | null;
  parentDisplay?: string | null;
  totalBeds?: number | null;
  occupiedBeds?: number | null;
  source?: 'bed-management' | 'facility-child' | 'admission-tag';
}

export interface FacilityOrderConfig {
  loadedAt: number;
  origin: string;
  facilityRoot: OpenmrsRef | null;
  wardDiscoveryNote: string;
  drugRoutes: OpenmrsRef[];
  drugDosingUnits: OpenmrsRef[];
  drugDispensingUnits: OpenmrsRef[];
  durationUnits: OpenmrsRef[];
  orderFrequencies: FrequencyOption[];
  careSettings: {
    inpatientUuid: string | null;
    outpatientUuid: string | null;
    all: OpenmrsRef[];
  };
  orderTypes: {
    drugOrderTypeUuid: string | null;
    supplyOrderTypeUuid: string | null;
    testOrderTypeUuid: string | null;
    all: Array<{ uuid: string; display: string; javaClassName?: string }>;
  };
  encounterTypes: {
    orderEncounterTypeUuid: string | null;
    vitalsEncounterTypeUuid: string | null;
    all: OpenmrsRef[];
  };
  locations: FacilityLocation[];
}

export interface WardPatient {
  patientUuid: string;
  visitUuid: string;
  visitType: string;
  visitStartDatetime: string;
  locationUuid: string | null;
  locationName: string;
  displayName: string;
  identifier: string;
  gender: string;
  age: number | null;
  birthdate: string | null;
  latestEncounterUuid: string | null;
  latestEncounterDatetime: string | null;
  bedNumber?: string | null;
}

export interface VitalSnapshot {
  systolicBp: number | null;
  diastolicBp: number | null;
  pulse: number | null;
  temperature: number | null;
  spo2: number | null;
  respiratoryRate: number | null;
  weight: number | null;
  recordedAt: string | null;
  alerts: Array<{ label: string; severity: 'critical' | 'warning' }>;
}

export type ResultInterpretation = 'CRITICAL_HIGH' | 'CRITICAL_LOW' | 'HIGH' | 'LOW' | 'NORMAL' | 'UNKNOWN';

export interface LabResultItem {
  uuid: string;
  name: string;
  value: string;
  unit: string;
  referenceRange: string;
  interpretation: ResultInterpretation;
  date: string;
}

export interface ActiveDrugOrder {
  uuid: string;
  orderNumber: string;
  drugName: string;
  conceptName: string;
  dose: number | null;
  doseUnits: string;
  route: string;
  frequency: string;
  duration: number | null;
  durationUnits: string;
  quantity: number | null;
  quantityUnits: string;
  instructions: string;
  dateActivated: string;
  ordererName: string;
}

export interface DrugSearchResult {
  uuid: string;
  name: string;
  display: string;
  strength: string | null;
  dosageForm: string | null;
  conceptUuid: string;
  conceptDisplay: string;
}

export interface ComputedRegimen {
  protocolMatch: string;
  ageGroup: string;
  routeCode: 'IV' | 'ORAL' | 'IM' | 'SC' | 'PR';
  routeUuid: string | null;
  routeDisplay: string;
  freqCode: 'STAT' | 'OD' | 'BD' | 'TDS' | 'QID';
  freqUuid: string | null;
  freqDisplay: string;
  dose: number;
  doseUnitsUuid: string | null;
  doseUnitsDisplay: string;
  doseSummary: string;
  duration: number;
  durationUnitsUuid: string | null;
  durationUnitsDisplay: string;
  quantity: number;
  quantityUnitsUuid: string | null;
  quantityUnitsDisplay: string;
  rationale: string;
  instructions: string;
}

export interface DraftOrderItem {
  id: string;
  drug: DrugSearchResult;
  regimen: ComputedRegimen;
  indication: string;
}

export interface BatchOrderReceipt {
  id: string;
  timestamp: string;
  patientUuid: string;
  patientName: string;
  patientIdentifier: string;
  ordererName: string;
  ordererUuid: string;
  encounterUuid: string;
  items: Array<{
    orderUuid: string;
    orderNumber: string;
    drugName: string;
    summary: string;
    quantity: number;
    quantityUnits: string;
    voided?: boolean;
  }>;
}

export type ConsciousnessLevel = 'Alert' | 'Confusion' | 'Voice' | 'Pain' | 'Unresponsive';

export interface VitalsInput {
  systolicBp: number | null;
  diastolicBp: number | null;
  pulse: number | null;
  temperature: number | null;
  spo2: number | null;
  respiratoryRate: number | null;
  weight: number | null;
  height: number | null;
  onSupplementalO2: boolean;
  consciousness: ConsciousnessLevel;
  nursingNote: string;
}

export interface News2Result {
  score: number;
  hasSingleRedParam: boolean;
  risk: 'LOW' | 'LOW_MEDIUM' | 'MEDIUM' | 'HIGH';
  label: string;
  action: string;
  breakdown: Array<{ parameter: string; value: string; points: number }>;
}

export interface NursingNoteItem {
  uuid: string;
  text: string;
  date: string;
  author: string;
}

export type EmarStatus = 'GIVEN' | 'HELD' | 'REFUSED';

export interface EmarAdminRecord {
  id: string;
  orderUuid: string;
  orderNumber: string;
  drugName: string;
  slotLabel: string; // e.g. "06:00", "14:00", "22:00", "STAT"
  dateKey: string; // YYYY-MM-DD
  status: EmarStatus;
  note: string;
  administeredBy: string;
  timestamp: string;
  persistedMode: 'fhir' | 'obs' | 'local-only';
}

export interface HandoverPatientSummary {
  patient: WardPatient;
  vitals: VitalSnapshot | null;
  labs: LabResultItem[];
  activeOrders: ActiveDrugOrder[];
  notes: NursingNoteItem[];
}

export interface AllergyItem {
  uuid: string;
  allergen: string;
  severity: string;
  reactions: string[];
}

export interface AllergyStatus {
  state: 'recorded' | 'unknown' | 'error';
  items: AllergyItem[];
}
