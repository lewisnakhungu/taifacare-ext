import { AlertTriangle, ArrowLeft, ChevronLeft, ChevronRight, Scale, ShieldAlert } from 'lucide-react';
import type { AllergyStatus, News2Result, WardPatient } from '../api/types';
import { genderLabel, initialsOf, lengthOfStayDays } from '../clinical/acuity';
import { BedChip, News2Chip } from './ClinicalChips';

interface PatientBannerProps {
  patient: WardPatient;
  news: News2Result | null;
  allergies: AllergyStatus | null;
  weight: number | null;
  position: { index: number; total: number } | null;
  onPrev: () => void;
  onNext: () => void;
  onBack: () => void;
}

export function PatientBanner({ patient, news, allergies, weight, position, onPrev, onNext, onBack }: PatientBannerProps) {
  const los = lengthOfStayDays(patient.visitStartDatetime);
  const dob = patient.birthdate
    ? new Date(patient.birthdate).toLocaleDateString(undefined, { day: '2-digit', month: 'short', year: 'numeric' })
    : null;

  return (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-5 py-3">
      <button
        type="button"
        onClick={onBack}
        title="Back to census"
        className="flex h-9 w-9 items-center justify-center rounded-xl text-slate-500 ring-1 ring-slate-200 hover:bg-slate-50 hover:text-slate-900"
      >
        <ArrowLeft className="h-4 w-4" />
      </button>

      {/* Identity */}
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-slate-900 text-sm font-bold text-white">
          {initialsOf(patient.displayName)}
        </div>
        <div className="min-w-0">
          <div className="truncate text-lg leading-tight font-bold tracking-tight text-slate-900">{patient.displayName}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-slate-600">
            <span className="font-mono font-semibold text-slate-800">{patient.identifier}</span>
            <span className="text-slate-300">|</span>
            {patient.age === null ? (
              <span className="font-bold text-rose-700">DOB / age missing</span>
            ) : (
              <span>
                <strong className="text-slate-900">{patient.age} yrs</strong> · {genderLabel(patient.gender)}
              </span>
            )}
            {dob && (
              <>
                <span className="text-slate-300">|</span>
                <span>DOB {dob}</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Location & context */}
      <div className="flex items-center gap-2">
        <BedChip bed={patient.bedNumber} />
        <div className="leading-tight">
          <div className="text-[12.5px] font-semibold text-slate-900">{patient.locationName}</div>
          <div className="text-[11.5px] text-slate-500">
            {los ? `Day ${los}` : patient.visitType}
            {patient.visitUuid ? '' : ' · No active visit'}
          </div>
        </div>
      </div>

      {weight !== null && (
        <div className="flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 text-[12px] font-semibold text-slate-700">
          <Scale className="h-3.5 w-3.5 text-slate-500" />
          {weight} kg
        </div>
      )}

      {/* Allergies */}
      <AllergyBadge allergies={allergies} />

      <div className="flex-1" />

      {/* NEWS2 + navigation */}
      <div className="flex items-center gap-4">
        <div className="flex items-center gap-2.5">
          <div className="text-right leading-tight">
            <div className="text-[10.5px] font-bold tracking-[0.08em] text-slate-500 uppercase">NEWS2</div>
            <div className="max-w-[140px] truncate text-[11px] font-semibold text-slate-600">
              {news ? news.label.replace(' CLINICAL', '').toLowerCase() : 'not scored'}
            </div>
          </div>
          <News2Chip result={news} size="lg" />
        </div>

        {position && (
          <div className="flex items-center gap-1 rounded-xl ring-1 ring-slate-200">
            <button
              type="button"
              onClick={onPrev}
              disabled={position.index <= 0}
              className="flex h-9 w-8 items-center justify-center rounded-l-xl text-slate-500 hover:bg-slate-50 disabled:opacity-30"
              title="Previous patient"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="px-1 text-[11.5px] font-semibold text-slate-600 tabular-nums">
              {position.index + 1}/{position.total}
            </span>
            <button
              type="button"
              onClick={onNext}
              disabled={position.index >= position.total - 1}
              className="flex h-9 w-8 items-center justify-center rounded-r-xl text-slate-500 hover:bg-slate-50 disabled:opacity-30"
              title="Next patient"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function AllergyBadge({ allergies }: { allergies: AllergyStatus | null }) {
  if (!allergies) {
    return (
      <span className="inline-flex h-7 w-40 animate-pulse rounded-lg bg-slate-100" title="Checking allergies…" />
    );
  }
  if (allergies.state === 'recorded') {
    const text = allergies.items
      .map((a) => `${a.allergen}${a.severity ? ` (${a.severity})` : ''}`)
      .join(', ');
    return (
      <span
        title={`Allergies: ${text}`}
        className="inline-flex max-w-[340px] items-center gap-1.5 rounded-lg bg-rose-600 px-2.5 py-1 text-[12px] font-bold text-white shadow-xs"
      >
        <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">ALLERGIES: {text}</span>
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-lg bg-amber-100 px-2.5 py-1 text-[12px] font-bold text-amber-900 ring-1 ring-amber-300"
      title="No allergies are documented in OpenMRS. Confirm with the patient before giving medication."
    >
      <AlertTriangle className="h-3.5 w-3.5" />
      {allergies.state === 'error' ? 'Allergy list unavailable' : 'Allergies not recorded'}
    </span>
  );
}
