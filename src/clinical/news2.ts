import type { ConsciousnessLevel, News2Result, VitalsInput } from '../api/types';

/**
 * Computes the Royal College of Physicians NEWS2 (National Early Warning Score 2)
 * for adult inpatients. Used as a real-time nursing bedside decision aid.
 */
export function computeNews2(input: Pick<
  VitalsInput,
  'respiratoryRate' | 'spo2' | 'onSupplementalO2' | 'systolicBp' | 'pulse' | 'consciousness' | 'temperature'
>): News2Result {
  const breakdown: News2Result['breakdown'] = [];
  let score = 0;
  let hasSingleRedParam = false;

  const add = (parameter: string, value: string, points: number) => {
    score += points;
    if (points >= 3) hasSingleRedParam = true;
    breakdown.push({ parameter, value, points });
  };

  // 1. Respiratory Rate (/min)
  if (input.respiratoryRate !== null) {
    const rr = input.respiratoryRate;
    let pts = 0;
    if (rr <= 8 || rr >= 25) pts = 3;
    else if (rr >= 21) pts = 2;
    else if (rr <= 11) pts = 1;
    add('Resp Rate', `${rr}/min`, pts);
  }

  // 2. SpO2 (Scale 1)
  if (input.spo2 !== null) {
    const s = input.spo2;
    let pts = 0;
    if (s <= 91) pts = 3;
    else if (s <= 93) pts = 2;
    else if (s <= 95) pts = 1;
    add('SpO₂', `${s}%`, pts);
  }

  // 3. Air or Oxygen
  if (input.onSupplementalO2) {
    add('Oxygen', 'Supplemental O₂', 2);
  }

  // 4. Systolic BP (mmHg)
  if (input.systolicBp !== null) {
    const bp = input.systolicBp;
    let pts = 0;
    if (bp <= 90 || bp >= 220) pts = 3;
    else if (bp <= 100) pts = 2;
    else if (bp <= 110) pts = 1;
    add('Systolic BP', `${bp} mmHg`, pts);
  }

  // 5. Pulse (bpm)
  if (input.pulse !== null) {
    const hr = input.pulse;
    let pts = 0;
    if (hr <= 40 || hr >= 131) pts = 3;
    else if (hr >= 111) pts = 2;
    else if (hr <= 50 || hr >= 91) pts = 1;
    add('Pulse', `${hr} bpm`, pts);
  }

  // 6. Consciousness (ACVPU)
  const level: ConsciousnessLevel = input.consciousness || 'Alert';
  if (level !== 'Alert') {
    add('Consciousness', level, 3);
  }

  // 7. Temperature (°C)
  if (input.temperature !== null) {
    const t = input.temperature;
    let pts = 0;
    if (t <= 35.0) pts = 3;
    else if (t >= 39.1) pts = 2;
    else if (t <= 36.0 || t >= 38.1) pts = 1;
    add('Temp', `${t}°C`, pts);
  }

  if (score >= 7) {
    return {
      score,
      hasSingleRedParam,
      risk: 'HIGH',
      label: 'HIGH CLINICAL RISK',
      action: 'Emergency medical review immediately — continuous monitoring & consider HDU/ICU.',
      breakdown,
    };
  }
  if (score >= 5) {
    return {
      score,
      hasSingleRedParam,
      risk: 'MEDIUM',
      label: 'MEDIUM CLINICAL RISK',
      action: 'Urgent clinician review within 30 mins — increase vitals to hourly.',
      breakdown,
    };
  }
  if (hasSingleRedParam) {
    return {
      score,
      hasSingleRedParam,
      risk: 'LOW_MEDIUM',
      label: 'SINGLE RED PARAMETER',
      action: 'Urgent ward-based doctor review for isolated abnormal vital sign.',
      breakdown,
    };
  }
  return {
    score,
    hasSingleRedParam,
    risk: 'LOW',
    label: 'LOW CLINICAL RISK',
    action: 'Routine ward monitoring (4–6 hourly or per ward protocol).',
    breakdown,
  };
}
