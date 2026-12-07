import React from 'react';
import type { FaultScenario } from '../types/contracts';

export interface JudgeControlBarProps {
  activeScenario: FaultScenario;
  simSpeed: 1 | 5 | 20;
  isPaused: boolean;
  wifiOnline: boolean;
  bufferedCount: number;
  replayingCount?: number;
  autoDemoActive?: boolean;
  autoDemoLabel?: string;
  onTriggerScenario: (s: FaultScenario) => void;
  onChangeSpeed: (s: 1 | 5 | 20) => void;
  onTogglePause: () => void;
  onToggleWifi: () => void;
  onToggleAutoDemo?: () => void;
  onOpenBatchSim: () => void;
  onOpenSystemModal: () => void;
  onReset: () => void;
}

type Tone = 'emerald' | 'rose' | 'amber' | 'cyan';

/**
 * Scenario identifiers are cast to FaultScenario. If your enum uses different
 * string values, change the `id` fields here — nothing else needs to move.
 */
const SCENARIOS: { id: string; label: string; tone: Tone; icon: React.ReactNode }[] = [
  { id: 'NORMAL', label: 'Normal Run', tone: 'emerald', icon: <path d="M5 3l14 9-14 9z" /> },
  {
    id: 'JAM',
    label: 'Mechanical Jam',
    tone: 'rose',
    icon: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9l2.1 2.1M17 17l2.1 2.1M4.9 19.1L7 17M17 7l2.1-2.1" />
      </>
    ),
  },
  { id: 'OVERLOAD', label: 'Motor Overload', tone: 'rose', icon: <path d="M13 2L4 14h7l-1 8 9-12h-7z" /> },
  {
    id: 'STARVATION_CASCADE',
    label: 'Starvation Cascade',
    tone: 'amber',
    icon: (
      <>
        <path d="M3 6h6M3 12h10M3 18h14" />
        <path d="M17 8l4 4-4 4" />
      </>
    ),
  },
  {
    id: 'POWER_LOSS',
    label: '440V Power Cut',
    tone: 'rose',
    icon: (
      <>
        <path d="M12 3v9" />
        <path d="M6.3 6.3a8 8 0 1 0 11.4 0" />
      </>
    ),
  },
  {
    id: 'OPERATOR_STOP',
    label: 'Operator Stop',
    tone: 'amber',
    icon: <rect x="6" y="6" width="12" height="12" rx="1.5" />,
  },
  {
    id: 'PLANNED_STOP',
    label: 'Planned Stop',
    tone: 'cyan',
    icon: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  },
  {
    id: 'MICRO_STOP_PRECURSOR',
    label: 'Micro-Stop Precursor',
    tone: 'amber',
    icon: (
      <>
        <path d="M2 12h4l2-6 4 12 3-9 2 3h5" />
      </>
    ),
  },
];

const TONE: Record<Tone, { idle: string; active: string }> = {
  emerald: {
    idle: 'frosted-pill hover:border-[var(--state-run-border)] hover:text-[var(--state-run)]',
    active: 'frosted-pill is-active',
  },
  rose: {
    idle: 'frosted-pill hover:border-[var(--state-fault-border)] hover:text-[var(--state-fault)]',
    active: 'frosted-pill is-active',
  },
  amber: {
    idle: 'frosted-pill hover:border-[var(--state-warn-border)] hover:text-[var(--state-warn)]',
    active: 'frosted-pill is-active',
  },
  cyan: {
    idle: 'frosted-pill hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]',
    active: 'frosted-pill is-active',
  },
};

const Icon: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 shrink-0" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    {children}
  </svg>
);

const focus = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/40';

export const JudgeControlBar: React.FC<JudgeControlBarProps> = ({
  activeScenario,
  simSpeed,
  isPaused,
  wifiOnline,
  bufferedCount,
  replayingCount = 0,
  autoDemoActive = false,
  autoDemoLabel = '',
  onTriggerScenario,
  onChangeSpeed,
  onTogglePause,
  onToggleWifi,
  onToggleAutoDemo,
  onOpenBatchSim,
  onOpenSystemModal,
  onReset,
}) => {
  return (
    <header
      className="bronze-accent-bar sticky top-0 z-40 border-b border-white/85 bg-white/75 backdrop-blur-xl shadow-[0_6px_24px_-6px_rgba(15,23,42,0.08)]"
      aria-label="Judge control bar"
    >
      {/* Row 1: branding + Section F / Batch Sim actions */}
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2 px-4 pt-3 sm:px-6">
        <div className="flex items-center gap-2.5">
          <svg viewBox="0 0 28 28" className="h-7 w-7" aria-hidden>
            <rect x="2" y="8" width="24" height="14" rx="4" fill="#ffffff" stroke="#1e293b" strokeWidth="1.6" />
            <circle cx="9" cy="15" r="2.6" fill="#15803d" />
            <path d="M14 15h3l1.5-3 2 6 1.5-3H24" fill="none" stroke="#1d4ed8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
            <rect x="9" y="4" width="10" height="4" rx="1" fill="#e9edf3" stroke="#b36e34" strokeWidth="1.2" />
          </svg>
          <div className="leading-tight">
            <div className="text-sm font-bold tracking-wide text-[var(--text-primary)]">LinePulse</div>
            <div className="font-mono text-[11px] text-[var(--text-muted)]">
              D3-PS04 · Edge-Only Tx · Opt. SCT-013 CT
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onToggleAutoDemo && (
            <button
              type="button"
              onClick={onToggleAutoDemo}
              aria-pressed={autoDemoActive}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition active:scale-[0.99] ${focus} ${
                autoDemoActive ? 'frosted-pill is-active' : 'frosted-pill'
              }`}
            >
              <Icon>
                {autoDemoActive ? (
                  <rect x="6" y="6" width="12" height="12" rx="1.5" />
                ) : (
                  <polygon points="6,4 20,12 6,20" />
                )}
              </Icon>
              {autoDemoActive ? 'Stop Auto-Demo' : '▶ Auto-Demo (30s)'}
            </button>
          )}
          <button
            type="button"
            onClick={onOpenBatchSim}
            className={`frosted-cta-copper inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition active:scale-[0.99] ${focus}`}
          >
            <Icon>
              <rect x="3" y="4" width="18" height="16" rx="2" />
              <path d="M8 2v4M16 2v4M3 10h18" />
            </Icon>
            Run 7-Day Batch Sim (21 Shifts)
          </button>
          <button
            type="button"
            onClick={onOpenSystemModal}
            className={`frosted-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold !text-[var(--accent-cobalt)] transition active:scale-[0.99] ${focus}`}
          >
            <Icon>
              <rect x="3" y="3" width="7" height="7" rx="1" />
              <rect x="14" y="3" width="7" height="7" rx="1" />
              <rect x="8.5" y="14" width="7" height="7" rx="1" />
              <path d="M6.5 10v2h11v-2M12 12v2" />
            </Icon>
            System &amp; Sensor Map
          </button>
        </div>
      </div>

      {/* Row 2: scenarios */}
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-1.5 px-4 pt-2.5 sm:px-6" role="group" aria-label="Fault scenarios">
        <span className="mr-1 text-[11px] font-semibold text-[var(--text-secondary)]">Scenario</span>
        {SCENARIOS.map((s) => {
          const active = String(activeScenario) === s.id;
          return (
            <button
              key={s.id}
              type="button"
              aria-pressed={active}
              onClick={() => onTriggerScenario(s.id as unknown as FaultScenario)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition active:scale-[0.99] ${focus} ${
                active ? TONE[s.tone].active : TONE[s.tone].idle
              }`}
            >
              <Icon>{s.icon}</Icon>
              {s.label}
            </button>
          );
        })}
      </div>

      {/* Row 3: sim controls */}
      <div className="mx-auto flex max-w-[1440px] flex-wrap items-center gap-x-4 gap-y-2 px-4 pb-3 pt-2.5 sm:px-6">
        <div className="flex items-center gap-1.5" role="group" aria-label="Simulation speed">
          <span className="mr-1 text-[11px] font-semibold text-[var(--text-secondary)]">Speed</span>
          {([1, 5, 20] as const).map((sp) => (
            <button
              key={sp}
              type="button"
              aria-pressed={simSpeed === sp}
              onClick={() => onChangeSpeed(sp)}
              className={`rounded-lg px-2.5 py-1 font-mono text-xs font-semibold tabular-nums transition active:scale-[0.99] ${focus} ${
                simSpeed === sp ? 'frosted-pill is-active' : 'frosted-pill'
              }`}
            >
              {sp}x
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onTogglePause}
          className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition active:scale-[0.99] ${focus} ${
            isPaused
              ? 'border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn)]'
              : 'frosted-pill'
          }`}
        >
          <Icon>{isPaused ? <path d="M6 4l14 8-14 8z" /> : <path d="M7 4h3v16H7zM14 4h3v16h-3z" />}</Icon>
          {isPaused ? 'Resume' : 'Pause'}
        </button>

        <button
          type="button"
          onClick={onToggleWifi}
          aria-pressed={!wifiOnline}
          className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1 text-xs font-medium tabular-nums transition active:scale-[0.99] ${focus} ${
            wifiOnline
              ? 'border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)] hover:bg-blue-100/70'
              : 'border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn)]'
          }`}
        >
          <svg viewBox="0 0 24 20" className="h-3.5 w-4" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M2 7a15 15 0 0 1 20 0" />
            <path d="M5.5 11a10 10 0 0 1 13 0" />
            <path d="M9 15a5 5 0 0 1 6 0" />
            <circle cx="12" cy="18.2" r="0.8" fill="currentColor" />
            {!wifiOnline && <line x1="3" y1="2" x2="21" y2="19" />}
          </svg>
          {wifiOnline ? 'Wi-Fi Online' : `Drop Wi-Fi (Buffered: ${bufferedCount})`}
        </button>

        {/* Show LittleFS Ring Buffer badge whenever offline, or replay flush animation on reconnect */}
        {!wifiOnline && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--state-warn)]">
            <span className="h-1.5 w-1.5 rounded-full bg-[var(--state-warn)]" />
            LittleFS Ring Buffer: {bufferedCount} / 2048 events queued
          </span>
        )}
        {wifiOnline && replayingCount > 0 && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--state-run-border)] bg-[var(--state-run-bg)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--state-run)] animate-pulse">
            <span className="dot-pulse-run h-1.5 w-1.5 rounded-full bg-[var(--state-run)]" />
            Replaying {replayingCount} buffered event{replayingCount > 1 ? 's' : ''} → SYNCED
          </span>
        )}
        {autoDemoActive && autoDemoLabel && (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold text-[var(--accent-cobalt)]">
            {autoDemoLabel}
          </span>
        )}

        <div className="ml-auto flex items-center gap-2.5">
          <span className="flex items-center gap-1.5 font-mono text-[11px] font-medium text-[var(--text-secondary)]">
            <span className={`h-2 w-2 rounded-full ${isPaused ? 'bg-[var(--state-warn)]' : 'bg-[var(--state-run)] dot-pulse-run'}`} />
            {isPaused ? 'Paused' : 'Live'}
          </span>
          <button
            type="button"
            onClick={onReset}
            className={`frosted-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1 text-xs font-medium transition hover:border-[var(--state-fault-border)] hover:text-[var(--state-fault)] active:scale-[0.99] ${focus}`}
          >
            <Icon>
              <path d="M21 12a9 9 0 1 1-3-6.7" />
              <polyline points="21 3 21 9 15 9" />
            </Icon>
            Reset
          </button>
        </div>
      </div>
    </header>
  );
};

export default JudgeControlBar;
