import { matchFrequency, matchRoute, matchUnit } from '../api/facilityConfig';
import type { ComputedRegimen, DrugSearchResult, FacilityOrderConfig } from '../api/types';

export interface FormulationFlags {
  combined: string;
  isInjectable: boolean;
  isInfusion: boolean;
  isLiquid: boolean;
  isSuppository: boolean;
  isCapsule: boolean;
  isTablet: boolean;
}

export function classifyFormulation(drugName: string, dosageForm?: string | null): FormulationFlags {
  const combined = `${drugName || ''} ${dosageForm || ''}`.toLowerCase();

  const isInfusion =
    combined.includes('infusion') ||
    combined.includes('500ml') ||
    combined.includes('1000ml') ||
    combined.includes('100ml') ||
    combined.includes('0.9%') ||
    combined.includes('ringer') ||
    combined.includes('dextrose');

  const isInjectable =
    isInfusion ||
    combined.includes('inject') ||
    combined.includes('ampoule') ||
    /\bamp\b/.test(combined) ||
    combined.includes('vial') ||
    combined.includes('powder for inj') ||
    combined.includes('powder for solution') ||
    combined.includes('powder for reconstitution') ||
    /\biv\b/.test(combined) ||
    combined.includes('i.v') ||
    /\bim\b/.test(combined) ||
    combined.includes('i.m') ||
    combined.includes('subcut') ||
    combined.includes('s.c') ||
    combined.includes('mg/ml') ||
    combined.includes('iu/ml') ||
    combined.includes('g/100ml');

  const isLiquid =
    !isInjectable &&
    (combined.includes('syrup') ||
      combined.includes('susp') ||
      combined.includes('liquid') ||
      combined.includes('mixture') ||
      combined.includes('elixir') ||
      combined.includes('oral solution') ||
      combined.includes('mg/5ml') ||
      combined.includes('drop'));

  const isSuppository =
    combined.includes('suppositor') ||
    combined.includes('pessar') ||
    combined.includes('rectal') ||
    combined.includes('enema');

  const isCapsule = !isInjectable && !isLiquid && (combined.includes('cap') || combined.includes('softgel'));
  const isTablet = !isInjectable && !isLiquid && !isSuppository && !isCapsule;

  return { combined, isInjectable, isInfusion, isLiquid, isSuppository, isCapsule, isTablet };
}

export type DosingResult =
  | { ok: true; regimen: ComputedRegimen }
  | { ok: false; reason: string };

/**
 * Pure, universal age-based clinical dosing advisor.
 * SAFETY: Blocks automated computation if patientAgeYears is null/unknown — never defaults to Adult 30y.
 */
export function computeSmartDosing(
  drug: DrugSearchResult,
  patientAgeYears: number | null,
  config: FacilityOrderConfig,
): DosingResult {
  if (patientAgeYears === null || Number.isNaN(patientAgeYears) || patientAgeYears < 0) {
    return {
      ok: false,
      reason:
        'Patient age / date of birth is missing in OpenMRS. Automated dosing is blocked to prevent pediatric overdose — verify patient demographics first.',
    };
  }

  const age = Number(patientAgeYears);
  const isInfant = age < 1;
  const isPediatric = age < 12;
  const ageGroup = isInfant ? 'Infant (<1y)' : isPediatric ? `Pediatric (${age}y)` : `Adult (${age}y)`;
  const name = drug.display.toLowerCase();
  const f = classifyFormulation(drug.display, drug.dosageForm);

  const build = (spec: {
    protocolMatch: string;
    routeCode: 'IV' | 'ORAL' | 'IM' | 'SC' | 'PR';
    freqCode: 'STAT' | 'OD' | 'BD' | 'TDS' | 'QID';
    dose: number;
    doseUnitTerms: string[];
    doseSummary: string;
    duration: number;
    quantity: number;
    qtyUnitTerms: string[];
    rationale: string;
  }): DosingResult => {
    const route = matchRoute(config, spec.routeCode);
    const freq = matchFrequency(config, spec.freqCode);
    const doseUnit = matchUnit(config.drugDosingUnits, spec.doseUnitTerms);
    const qtyUnit = matchUnit(config.drugDispensingUnits, spec.qtyUnitTerms);
    const durUnit = matchUnit(config.durationUnits, ['days', 'day']);

    return {
      ok: true,
      regimen: {
        protocolMatch: spec.protocolMatch,
        ageGroup,
        routeCode: spec.routeCode,
        routeUuid: route?.uuid ?? null,
        routeDisplay: route?.display ?? spec.routeCode,
        freqCode: spec.freqCode,
        freqUuid: freq?.uuid ?? null,
        freqDisplay: freq?.display ?? spec.freqCode,
        dose: spec.dose,
        doseUnitsUuid: doseUnit?.uuid ?? null,
        doseUnitsDisplay: doseUnit?.display ?? spec.doseUnitTerms[0],
        doseSummary: spec.doseSummary,
        duration: spec.duration,
        durationUnitsUuid: durUnit?.uuid ?? null,
        durationUnitsDisplay: durUnit?.display ?? 'Days',
        quantity: spec.quantity,
        quantityUnitsUuid: qtyUnit?.uuid ?? null,
        quantityUnitsDisplay: qtyUnit?.display ?? spec.qtyUnitTerms[0],
        rationale: spec.rationale,
        instructions: `${spec.doseSummary} ${route?.display ?? spec.routeCode} ${freq?.display ?? spec.freqCode} for ${spec.duration} days.`,
      },
    };
  };

  // 1. GENTAMICIN
  if (name.includes('gentam') || name.includes('genticin')) {
    const dose = isInfant ? 20 : isPediatric ? 40 : 80;
    const duration = 3;
    return build({
      protocolMatch: 'Gentamicin IV TDS Protocol',
      routeCode: 'IV',
      freqCode: 'TDS',
      dose,
      doseUnitTerms: ['mg', 'milligram', 'ampoule', 'vial'],
      doseSummary: `${dose} mg`,
      duration,
      quantity: 3 * duration,
      qtyUnitTerms: ['ampoule', 'vial', 'ml'],
      rationale: isInfant
        ? 'Infant sepsis: ~2.5–4 mg/kg IV 8-hourly (verify weight & renal function)'
        : isPediatric
          ? 'Pediatric sepsis: ~2–2.5 mg/kg IV 8-hourly (verify weight)'
          : 'Adult inpatient standard: 80 mg IV 8-hourly (TDS) for 3 days',
    });
  }

  // 2. CEFTRIAXONE
  if (name.includes('ceftriax') || name.includes('rocephin')) {
    const dose = isInfant ? 250 : isPediatric ? 1000 : 2000;
    const duration = 5;
    const vialsPerDay = dose >= 2000 ? 2 : 1;
    return build({
      protocolMatch: 'Ceftriaxone Broad-Spectrum IV Protocol',
      routeCode: 'IV',
      freqCode: 'OD',
      dose: dose >= 1000 ? dose / 1000 : dose,
      doseUnitTerms: dose >= 1000 ? ['g', 'gram', 'vial'] : ['mg', 'milligram'],
      doseSummary: dose >= 1000 ? `${dose / 1000} g (${vialsPerDay} Vial${vialsPerDay > 1 ? 's' : ''})` : `${dose} mg`,
      duration,
      quantity: duration * vialsPerDay,
      qtyUnitTerms: ['vial', 'ampoule'],
      rationale: isPediatric ? 'Pediatric: 50–80 mg/kg IV Once Daily' : 'Adult inpatient: 2 g IV Once Daily for 5 days',
    });
  }

  // 3. METRONIDAZOLE (fixed pediatric dose bug: actual numeric dose scales with age!)
  if (name.includes('metronidaz') || name.includes('flagyl')) {
    const duration = 5;
    if (f.isInjectable) {
      const dose = isPediatric ? 250 : 500;
      return build({
        protocolMatch: 'Metronidazole IV Anaerobic Protocol',
        routeCode: 'IV',
        freqCode: 'TDS',
        dose,
        doseUnitTerms: ['mg', 'milligram', 'bottle'],
        doseSummary: `${dose} mg IV Infusion`,
        duration,
        quantity: 3 * duration,
        qtyUnitTerms: ['bottle', 'vial', 'bag'],
        rationale: 'Anaerobic IV coverage: 8-hourly (TDS) for 5 days',
      });
    }
    const dose = isPediatric ? 200 : 400;
    return build({
      protocolMatch: 'Metronidazole Oral Protocol',
      routeCode: 'ORAL',
      freqCode: 'TDS',
      dose,
      doseUnitTerms: ['mg', 'milligram', 'tablet'],
      doseSummary: `${dose} mg`,
      duration,
      quantity: 3 * duration,
      qtyUnitTerms: ['tablet', 'bottle'],
      rationale: 'Oral anaerobic coverage: 8-hourly (TDS) for 5 days',
    });
  }

  // 4. PARACETAMOL (Injection vs Infusion vs Syrup vs Suppository vs Tablets)
  if (name.includes('paracetamol') || name.includes('panadol') || name.includes('acetaminophen')) {
    const duration = 3;
    if (f.isInjectable) {
      const dose = isPediatric ? 500 : 1000;
      return build({
        protocolMatch: f.isInfusion ? 'Paracetamol IV Infusion Protocol' : 'Paracetamol IV/IM Injection Protocol',
        routeCode: 'IV',
        freqCode: 'TDS',
        dose,
        doseUnitTerms: ['mg', 'milligram', 'ampoule', 'vial'],
        doseSummary: `${dose} mg (${dose === 1000 ? '1 g' : '500 mg'})`,
        duration,
        quantity: 3 * duration,
        qtyUnitTerms: f.isInfusion ? ['bottle', 'bag', 'vial'] : ['ampoule', 'vial'],
        rationale: 'Parenteral analgesia/antipyretic: 8-hourly (TDS) for 3 days',
      });
    }
    if (f.isLiquid) {
      const dose = isPediatric ? 5 : 15;
      return build({
        protocolMatch: 'Paracetamol Oral Liquid Protocol',
        routeCode: 'ORAL',
        freqCode: 'TDS',
        dose,
        doseUnitTerms: ['ml', 'milliliter'],
        doseSummary: `${dose} mL`,
        duration,
        quantity: 1,
        qtyUnitTerms: ['bottle'],
        rationale: 'Oral suspension antipyretic: 8-hourly for 3 days',
      });
    }
    if (f.isSuppository) {
      const dose = isPediatric ? 250 : 500;
      return build({
        protocolMatch: 'Paracetamol Rectal Suppository Protocol',
        routeCode: 'PR',
        freqCode: 'TDS',
        dose,
        doseUnitTerms: ['mg', 'suppository'],
        doseSummary: `${dose} mg PR`,
        duration,
        quantity: 3 * duration,
        qtyUnitTerms: ['suppository', 'unit'],
        rationale: 'Rectal antipyretic for NPO / vomiting patients',
      });
    }
    const dose = isPediatric ? 500 : 1000;
    const tabsPerDose = isPediatric ? 1 : 2;
    return build({
      protocolMatch: 'Paracetamol Oral Tablet Protocol',
      routeCode: 'ORAL',
      freqCode: 'TDS',
      dose,
      doseUnitTerms: ['mg', 'tablet'],
      doseSummary: `${dose} mg (${tabsPerDose} Tab${tabsPerDose > 1 ? 's' : ''})`,
      duration,
      quantity: tabsPerDose * 3 * duration,
      qtyUnitTerms: ['tablet'],
      rationale: 'Oral antipyretic/analgesic: 8-hourly for 3 days',
    });
  }

  // 5. OMEPRAZOLE / PPI
  if (name.includes('omepraz') || name.includes('pantopraz') || name.includes('esomepraz')) {
    const duration = 5;
    if (f.isInjectable) {
      return build({
        protocolMatch: 'IV Proton Pump Inhibitor Protocol',
        routeCode: 'IV',
        freqCode: 'OD',
        dose: 40,
        doseUnitTerms: ['mg', 'vial'],
        doseSummary: '40 mg IV',
        duration,
        quantity: duration,
        qtyUnitTerms: ['vial', 'ampoule'],
        rationale: 'Stress ulcer / GI bleed prophylaxis: 40 mg IV Once Daily',
      });
    }
    return build({
      protocolMatch: 'Oral PPI GI Protection',
      routeCode: 'ORAL',
      freqCode: 'BD',
      dose: 20,
      doseUnitTerms: ['mg', 'capsule'],
      doseSummary: '20 mg',
      duration,
      quantity: duration * 2,
      qtyUnitTerms: ['capsule', 'tablet'],
      rationale: 'Oral GI protection: 20 mg Twice Daily for 5 days',
    });
  }

  // 6. IV FLUIDS (Normal Saline, Ringer's Lactate, Dextrose)
  if (f.isInfusion && (name.includes('saline') || name.includes('ringer') || name.includes('dextrose') || name.includes('hartmann'))) {
    return build({
      protocolMatch: 'IV Crystalloid / Fluid Resuscitation',
      routeCode: 'IV',
      freqCode: 'STAT',
      dose: 500,
      doseUnitTerms: ['ml', 'bottle', 'bag'],
      doseSummary: '500 mL IV Infusion',
      duration: 1,
      quantity: 2,
      qtyUnitTerms: ['bottle', 'bag'],
      rationale: 'Inpatient IV hydration / preload — adjust rate per fluid balance',
    });
  }

  // 7. UNIVERSAL FORMULATION HEURISTICS (zero oral-tablet bugs for injectables!)
  if (f.isInjectable) {
    return build({
      protocolMatch: 'Standard Parenteral Injectable Default',
      routeCode: 'IV',
      freqCode: 'BD',
      dose: 1,
      doseUnitTerms: ['vial', 'ampoule', 'ml', 'mg'],
      doseSummary: '1 Vial / Ampoule (verify strength)',
      duration: 3,
      quantity: 6,
      qtyUnitTerms: ['vial', 'ampoule', 'bottle'],
      rationale: 'Auto-detected injectable formulation — review exact mg dose before confirming',
    });
  }

  if (f.isLiquid) {
    return build({
      protocolMatch: 'Standard Oral Suspension Default',
      routeCode: 'ORAL',
      freqCode: 'TDS',
      dose: isPediatric ? 5 : 10,
      doseUnitTerms: ['ml', 'milliliter'],
      doseSummary: isPediatric ? '5 mL' : '10 mL',
      duration: 5,
      quantity: 1,
      qtyUnitTerms: ['bottle'],
      rationale: 'Auto-detected oral liquid — verify mL dose against patient weight',
    });
  }

  if (f.isSuppository) {
    return build({
      protocolMatch: 'Standard Rectal Suppository Default',
      routeCode: 'PR',
      freqCode: 'TDS',
      dose: 1,
      doseUnitTerms: ['suppository', 'unit'],
      doseSummary: '1 Suppository',
      duration: 3,
      quantity: 9,
      qtyUnitTerms: ['suppository', 'unit'],
      rationale: 'Auto-detected suppository formulation',
    });
  }

  return build({
    protocolMatch: f.isCapsule ? 'Standard Oral Capsule Default' : 'Standard Oral Tablet Default',
    routeCode: 'ORAL',
    freqCode: 'BD',
    dose: 1,
    doseUnitTerms: f.isCapsule ? ['capsule', 'tablet'] : ['tablet', 'capsule'],
    doseSummary: f.isCapsule ? '1 Capsule' : '1 Tablet',
    duration: 5,
    quantity: 10,
    qtyUnitTerms: f.isCapsule ? ['capsule', 'tablet'] : ['tablet', 'capsule'],
    rationale: 'Standard oral regimen — verify dose and duration before placing',
  });
}

export interface CareSetTemplate {
  id: string;
  name: string;
  wardTag: string;
  description: string;
  items: Array<{
    searchQuery: string;
    preferInjectable?: boolean;
    indication: string;
  }>;
}

/**
 * Facility-agnostic Care Sets — ZERO hardcoded drug UUIDs!
 * Each item dynamically resolves against the hospital's live OpenMRS formulary.
 */
export const UNIVERSAL_CARE_SETS: CareSetTemplate[] = [
  {
    id: 'sepsis-ward',
    name: 'Ward Sepsis IV Bundle',
    wardTag: 'Medical / Surgical',
    description: 'Broad-spectrum IV antibiotic coverage + hydration (Gentamicin + Ceftriaxone + Normal Saline)',
    items: [
      { searchQuery: 'Ceftriaxone', preferInjectable: true, indication: 'Empiric sepsis coverage' },
      { searchQuery: 'Gentamicin', preferInjectable: true, indication: 'Gram-negative sepsis synergy' },
      { searchQuery: 'Sodium Chloride 0.9', preferInjectable: true, indication: 'IV fluid resuscitation' },
    ],
  },
  {
    id: 'postop-analgesia',
    name: 'Post-Op Analgesia & GI Protection',
    wardTag: 'Surgical / Maternity',
    description: 'Parenteral analgesia + GI prophylaxis (Paracetamol Injection + Omeprazole + Metronidazole)',
    items: [
      { searchQuery: 'Paracetamol Injection', preferInjectable: true, indication: 'Post-operative pain control' },
      { searchQuery: 'Omeprazole', preferInjectable: true, indication: 'Post-op GI ulcer prophylaxis' },
      { searchQuery: 'Metronidazole', preferInjectable: true, indication: 'Post-op anaerobic coverage' },
    ],
  },
  {
    id: 'preop-prophylaxis',
    name: 'Pre-Op Surgical Prophylaxis',
    wardTag: 'Theatre / Surgical',
    description: 'Pre-incision IV antibiotic + crystalloid preload (Ceftriaxone + Metronidazole IV + Ringer Lactate)',
    items: [
      { searchQuery: 'Ceftriaxone', preferInjectable: true, indication: 'Surgical site infection prophylaxis' },
      { searchQuery: 'Metronidazole', preferInjectable: true, indication: 'Pre-op anaerobic prophylaxis' },
      { searchQuery: 'Ringer', preferInjectable: true, indication: 'Pre-operative IV preload' },
    ],
  },
];
