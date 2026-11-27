import type { ReactNode } from 'react';
import { ClipboardList, ExternalLink, LayoutGrid, Settings2, Stethoscope, UserRound } from 'lucide-react';

export type MainView = 'census' | 'patient' | 'handover' | 'config';

interface SideNavProps {
  activeView: MainView;
  onSelectView: (view: MainView) => void;
  hasPatient: boolean;
  patientInitials: string | null;
  escalationCount: number;
  onExit: () => void;
}

export function SideNav({
  activeView,
  onSelectView,
  hasPatient,
  patientInitials,
  escalationCount,
  onExit,
}: SideNavProps) {
  return (
    <nav className="flex w-[76px] shrink-0 flex-col items-center gap-1 bg-slate-950 py-3 text-slate-400">
      <div
        className="mb-4 flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-teal-400 to-teal-600 text-white shadow-lg shadow-teal-500/30"
        title="TaifaCare Nurse Suite"
      >
        <Stethoscope className="h-5 w-5" />
      </div>

      <RailButton
        icon={<LayoutGrid />}
        label="Census"
        active={activeView === 'census'}
        badge={escalationCount > 0 ? escalationCount : undefined}
        onClick={() => onSelectView('census')}
      />
      <RailButton
        icon={patientInitials ? <span className="text-[13px] font-bold">{patientInitials}</span> : <UserRound />}
        label="Patient"
        active={activeView === 'patient'}
        disabled={!hasPatient}
        onClick={() => onSelectView('patient')}
      />
      <RailButton
        icon={<ClipboardList />}
        label="Handover"
        active={activeView === 'handover'}
        onClick={() => onSelectView('handover')}
      />

      <div className="flex-1" />

      <RailButton
        icon={<Settings2 />}
        label="Config"
        active={activeView === 'config'}
        onClick={() => onSelectView('config')}
      />
      <RailButton icon={<ExternalLink />} label="Classic" onClick={onExit} />
    </nav>
  );
}

function RailButton({
  icon,
  label,
  active = false,
  disabled = false,
  badge,
  onClick,
}: {
  icon: ReactNode;
  label: string;
  active?: boolean;
  disabled?: boolean;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className={`relative flex w-[64px] flex-col items-center gap-1 rounded-xl py-2.5 text-[10.5px] font-semibold tracking-wide transition ${
        active
          ? 'bg-slate-800 text-white'
          : disabled
            ? 'cursor-not-allowed text-slate-700'
            : 'hover:bg-slate-800/60 hover:text-slate-100'
      }`}
    >
      {active && <span className="absolute top-2 bottom-2 left-0 w-[3px] rounded-r-full bg-teal-400" />}
      <span className="flex h-6 w-6 items-center justify-center [&>svg]:h-5 [&>svg]:w-5">{icon}</span>
      {label}
      {badge !== undefined && (
        <span className="absolute top-1 right-2 min-w-[18px] rounded-full bg-rose-500 px-1 text-center text-[10px] leading-[18px] font-bold text-white ring-2 ring-slate-950">
          {badge}
        </span>
      )}
    </button>
  );
}
