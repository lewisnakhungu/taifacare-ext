import type { AllergyItem } from '../api/types';

const CLASS_RULES: Array<{ label: string; triggers: string[]; drugs: string[] }> = [
  {
    label: 'Penicillin class',
    triggers: ['penicillin', 'amoxicillin', 'ampicillin', 'augmentin'],
    drugs: [
      'penicillin',
      'amoxicillin',
      'amoxil',
      'ampicillin',
      'ampiclox',
      'cloxacillin',
      'flucloxacillin',
      'piperacillin',
      'augmentin',
      'co-amoxiclav',
      'benzathine',
      'benzylpenicillin',
    ],
  },
  {
    label: 'Possible penicillin–cephalosporin cross-reactivity',
    triggers: ['penicillin', 'amoxicillin', 'ampicillin'],
    drugs: ['cef', 'ceph'],
  },
  {
    label: 'Cephalosporin class',
    triggers: ['cephalosporin', 'ceftriaxone', 'cefuroxime', 'cefalexin', 'cephalexin', 'cefotaxime'],
    drugs: ['cef', 'ceph'],
  },
  {
    label: 'Sulfonamide class',
    triggers: ['sulfa', 'sulpha', 'sulfonamide', 'sulphonamide', 'cotrimoxazole', 'co-trimoxazole', 'septrin'],
    drugs: ['sulfa', 'sulpha', 'cotrimoxazole', 'co-trimoxazole', 'septrin', 'sulfamethoxazole'],
  },
  {
    label: 'NSAID class',
    triggers: ['nsaid', 'aspirin', 'ibuprofen', 'diclofenac'],
    drugs: ['ibuprofen', 'diclofenac', 'aspirin', 'naproxen', 'ketorolac', 'indomethacin', 'meloxicam', 'piroxicam'],
  },
  {
    label: 'Fluoroquinolone class',
    triggers: ['quinolone', 'ciprofloxacin', 'levofloxacin'],
    drugs: ['floxacin'],
  },
  {
    label: 'Macrolide class',
    triggers: ['macrolide', 'erythromycin', 'azithromycin', 'clarithromycin'],
    drugs: ['erythromycin', 'azithromycin', 'clarithromycin'],
  },
];

export interface AllergyHit {
  allergen: string;
  severity: string;
  reason: string;
}

/** Screens a drug name against the patient's recorded allergies (direct + drug-class matches). */
export function checkDrugAllergy(drugName: string, allergies: AllergyItem[]): AllergyHit[] {
  const drug = drugName.toLowerCase();
  const hits: AllergyHit[] = [];

  for (const a of allergies) {
    const allergen = a.allergen.toLowerCase().trim();
    if (!allergen) continue;

    const firstWord = allergen.split(/[\s(,/]/)[0];
    if (firstWord.length >= 4 && drug.includes(firstWord)) {
      hits.push({ allergen: a.allergen, severity: a.severity, reason: 'Direct match' });
      continue;
    }

    for (const rule of CLASS_RULES) {
      if (rule.triggers.some((t) => allergen.includes(t)) && rule.drugs.some((d) => drug.includes(d))) {
        hits.push({ allergen: a.allergen, severity: a.severity, reason: rule.label });
        break;
      }
    }
  }

  return hits;
}
