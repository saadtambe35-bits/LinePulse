import React from 'react';
import { STATE_LABELS } from '../types/contracts';
import type { MachineSnapshot, MachineId, OperatorReasonCode } from '../types/contracts';

export interface ShopFloorTwinProps {
  machines: MachineSnapshot[];
  selectedMachineId: MachineId;
  onSelectMachine: (id: MachineId) => void;
  onDoubleTapPuck: (id: MachineId, reason: OperatorReasonCode) => void;
  onRecalibrate: (id: MachineId) => void;
}

/* -------------------------------------------------------------------------- */
/*  Contract adapter                                                          */
/*  All reads of MachineSnapshot go through `toView` so that if a field name  */
/*  in ../types/contracts differs from what is assumed here, only this block  */
/*  needs to change.                                                          */
/* -------------------------------------------------------------------------- */

const LINE: MachineId[] = ['LATHE-01', 'PRESS-02', 'CONVEYOR-03'] as MachineId[];
const UPSTREAM_FAULTS = ['JAM', 'OVERLOAD', 'POWER_LOSS'];

const REASONS: { code: string; label: string }[] = [
  { code: 'TOOL_CHANGE', label: 'Tool Change' },
  { code: 'MATERIAL_RELOAD', label: 'Material Reload' },
  { code: 'PLANNED_BREAK', label: 'Planned Break' },
  { code: 'MAINTENANCE', label: 'Maintenance' },
];

const num = (v: unknown, d = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : d;

/** Accepts 0..1 or 0..100 and returns 0..100. */
const pct = (v: unknown, d = 0): number => {
  const n = num(v, d);
  const scaled = n > 0 && n <= 1 ? n * 100 : n;
  return Math.max(0, Math.min(100, scaled));
};

interface MachineView {
  id: MachineId;
  state: string;
  stateLabel: string;
  confidence: number;
  debouncePct: number;
  pendingState: string | null;
  cycleSec: number;
  health: number;
  battery: number;
  online: boolean;
  buffered: number;
  calibration: number;
  emFlux: number;
  vibG: number;
  tempC: number;
  tower: string;
  precursor: { active: boolean; etaMin: number; driftPct: number; message: string };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
function toView(m: MachineSnapshot): MachineView {
  const r = m as any;
  const puck = r.puck ?? r.pulsePuck ?? {};
  const s = r.currentSample ?? r.sensors ?? r.telemetry ?? r.readings ?? {};
  const p = r.precursor ?? r.precursorWarning ?? {};
  const state = String(r.detectedState ?? 'UNKNOWN');
  const labels = STATE_LABELS as unknown as Record<string, string>;
  const tower = s.towerColor ?? s.tower ?? s.towerLight ?? s.stackLight ?? r.tower ?? '—';
  const pendingRaw = r.pendingState ? String(r.pendingState) : null;
  return {
    id: r.id ?? r.machineId,
    state,
    stateLabel: labels[state] ?? state.replace(/_/g, ' '),
    confidence: pct(r.stateConfidence),
    debouncePct: Math.max(0, Math.min(100, num(r.debounceProgressPct))),
    pendingState: pendingRaw ? (labels[pendingRaw] ?? pendingRaw.replace(/_/g, ' ')) : null,
    cycleSec: num(s.cycleTimeSec, num(r.baseline?.nominalCycleSec, 0)),
    health: pct(r.healthScore),
    battery: pct(puck.batteryPct ?? puck.battery ?? puck.batteryPercent ?? r.batteryPct),
    online: Boolean(puck.wifiOnline ?? puck.online ?? puck.wifi ?? r.wifiOnline ?? true),
    buffered: num(puck.bufferedCount ?? puck.littleFsBuffered ?? puck.buffered ?? r.bufferedEventCount ?? r.bufferedCount),
    calibration: pct(puck.calibrationProgress ?? r.calibrationProgressPct ?? r.calibrationProgress ?? 100, 100),
    emFlux: num(s.emFluxNorm ?? s.emFlux ?? s.emFluxUt ?? s.em),
    vibG: num(s.vibrationRmsG ?? s.vibrationG ?? s.vibG ?? s.vibration ?? s.vib),
    tempC: num(s.frameTempC ?? s.tempC ?? s.temperatureC ?? s.temperature ?? s.temp),
    tower: String(tower),
    precursor: {
      active: Boolean(p.active ?? r.precursorWarning),
      etaMin: num(p.estimatedMinutesToJam ?? p.etaMinutes ?? p.etaMin ?? p.minutes, 0.5),
      driftPct: num(p.cycleDriftPct ?? r.precursorDriftPct ?? p.driftPct ?? p.drift),
      message: String(p.message ?? r.precursorWarning?.message ?? ''),
    },
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* -------------------------------------------------------------------------- */
/*  Theming                                                                   */
/* -------------------------------------------------------------------------- */

type Tone = 'emerald' | 'amber' | 'rose' | 'cyan' | 'slate';

const toneOf = (state: string): Tone => {
  if (state === 'JAM' || state === 'POWER_LOSS') return 'rose';
  switch (state) {
    case 'RUNNING':
    case 'RUN':
    case 'ACTIVE':
      return 'emerald';
    case 'OVERLOAD':
    case 'STARVATION':
    case 'OPERATOR_STOP':
    case 'BLOCKED':
    case 'WARNING':
      return 'amber';
    default:
      return 'slate';
  }
};

const TONE = {
  emerald: { text: 'text-[var(--state-run)]', border: 'border-[var(--state-run-border)]', bg: 'bg-[var(--state-run-bg)]', bar: 'bg-[var(--state-run)]', hex: '#15803d' },
  amber: { text: 'text-[var(--state-warn)]', border: 'border-[var(--state-warn-border)]', bg: 'bg-[var(--state-warn-bg)]', bar: 'bg-[var(--state-warn)]', hex: '#d97706' },
  rose: { text: 'text-[var(--state-fault)]', border: 'border-[var(--state-fault-border)]', bg: 'bg-[var(--state-fault-bg)]', bar: 'bg-[var(--state-fault)]', hex: '#dc2626' },
  cyan: { text: 'text-[var(--accent-cobalt)]', border: 'border-[var(--accent-cobalt-border)]', bg: 'bg-[var(--accent-cobalt-soft)]', bar: 'bg-[var(--accent-cobalt)]', hex: '#1d4ed8' },
  slate: { text: 'text-[var(--state-planned)]', border: 'border-[var(--state-planned-border)]', bg: 'bg-[var(--state-planned-bg)]', bar: 'bg-[var(--state-planned)]', hex: '#64748b' },
} as const;

/* -------------------------------------------------------------------------- */
/*  Inline SVG graphics                                                       */
/* -------------------------------------------------------------------------- */

const MachineGlyph: React.FC<{ id: string; color: string }> = ({ id, color }) => {
  const common = { fill: 'none', stroke: color, strokeWidth: 1.6, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  if (id.startsWith('LATHE')) {
    return (
      <svg viewBox="0 0 64 40" className="h-10 w-16" aria-hidden>
        <rect x="3" y="24" width="58" height="8" rx="2" {...common} />
        <rect x="6" y="10" width="14" height="14" rx="2" {...common} />
        <circle cx="13" cy="17" r="3" {...common} />
        <line x1="20" y1="17" x2="46" y2="17" {...common} />
        <polygon points="46,13 54,17 46,21" {...common} />
        <line x1="10" y1="32" x2="10" y2="37" {...common} />
        <line x1="54" y1="32" x2="54" y2="37" {...common} />
      </svg>
    );
  }
  if (id.startsWith('PRESS')) {
    return (
      <svg viewBox="0 0 64 40" className="h-10 w-16" aria-hidden>
        <rect x="14" y="3" width="36" height="8" rx="2" {...common} />
        <line x1="32" y1="11" x2="32" y2="22" {...common} />
        <rect x="22" y="22" width="20" height="5" rx="1" {...common} />
        <rect x="10" y="30" width="44" height="7" rx="2" {...common} />
        <line x1="16" y1="11" x2="16" y2="30" {...common} />
        <line x1="48" y1="11" x2="48" y2="30" {...common} />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 64 40" className="h-10 w-16" aria-hidden>
      <rect x="4" y="16" width="56" height="10" rx="5" {...common} />
      <circle cx="10" cy="21" r="2" {...common} />
      <circle cx="54" cy="21" r="2" {...common} />
      <rect x="18" y="9" width="8" height="7" rx="1" {...common} />
      <rect x="36" y="9" width="8" height="7" rx="1" {...common} />
      <line x1="14" y1="30" x2="14" y2="36" {...common} />
      <line x1="50" y1="30" x2="50" y2="36" {...common} />
    </svg>
  );
};

const BatteryIcon: React.FC<{ pct: number }> = ({ pct: p }) => {
  const color = p < 20 ? '#dc2626' : p < 50 ? '#d97706' : '#15803d';
  return (
    <svg viewBox="0 0 24 12" className="h-3 w-6" aria-hidden>
      <rect x="0.75" y="0.75" width="19" height="10.5" rx="2" fill="none" stroke="#64748b" strokeWidth="1.2" />
      <rect x="21" y="3.5" width="2" height="5" rx="0.8" fill="#64748b" />
      <rect x="2.2" y="2.2" width={Math.max(0, (p / 100) * 16.6)} height="7.6" rx="1" fill={color} />
    </svg>
  );
};

const WifiIcon: React.FC<{ online: boolean }> = ({ online }) => {
  const c = online ? '#15803d' : '#d97706';
  return (
    <svg viewBox="0 0 24 18" className="h-3.5 w-4" aria-hidden fill="none" stroke={c} strokeWidth="2" strokeLinecap="round">
      <path d="M2 6.5a15 15 0 0 1 20 0" opacity={online ? 1 : 0.4} />
      <path d="M5.5 10.5a10 10 0 0 1 13 0" opacity={online ? 1 : 0.4} />
      <path d="M9 14.2a5 5 0 0 1 6 0" />
      <circle cx="12" cy="17" r="0.9" fill={c} />
      {!online && <line x1="3" y1="1.5" x2="21" y2="17" stroke="#dc2626" />}
    </svg>
  );
};

const WarnIcon: React.FC = () => (
  <svg viewBox="0 0 24 24" className="h-5 w-5 shrink-0" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </svg>
);

/* -------------------------------------------------------------------------- */
/*  Flow connector                                                            */
/* -------------------------------------------------------------------------- */

const FlowConnector: React.FC<{ cascade: boolean; flowing: boolean }> = ({ cascade, flowing }) => {
  const color = cascade ? '#d97706' : flowing ? '#15803d' : '#94a3b8';
  const speed = cascade ? '0.6s' : '1.4s';
  return (
    <div className="relative flex shrink-0 items-center justify-center md:w-28 md:self-stretch">
      {/* horizontal (md+) */}
      <svg viewBox="0 0 112 24" className={`hidden h-6 w-full md:block ${cascade ? 'animate-pulse' : ''}`} aria-hidden>
        <line x1="2" y1="12" x2="96" y2="12" stroke={color} strokeWidth="3" strokeLinecap="round" strokeDasharray={cascade ? undefined : '8 6'} className={cascade ? 'glow-cascade-line' : undefined} opacity={cascade ? 1 : 0.85}>
          {flowing && !cascade && (
            <animate attributeName="stroke-dashoffset" from="14" to="0" dur={speed} repeatCount="indefinite" />
          )}
        </line>
        <polygon points="94,5 110,12 94,19" fill={color} />
      </svg>
      {/* vertical (mobile) */}
      <svg viewBox="0 0 24 56" className={`h-14 w-6 md:hidden ${cascade ? 'animate-pulse' : ''}`} aria-hidden>
        <line x1="12" y1="2" x2="12" y2="42" stroke={color} strokeWidth="3" strokeLinecap="round" strokeDasharray={cascade ? undefined : '8 6'} className={cascade ? 'glow-cascade-line' : undefined}>
          {flowing && !cascade && (
            <animate attributeName="stroke-dashoffset" from="14" to="0" dur={speed} repeatCount="indefinite" />
          )}
        </line>
        <polygon points="5,40 12,54 19,40" fill={color} />
      </svg>
      {cascade && (
        <span className="absolute -top-1 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded-md border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2 py-0.5 text-[10px] font-semibold text-[var(--state-warn)] shadow-xs md:-top-5">
          Starvation Cascade
        </span>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Small pieces                                                              */
/* -------------------------------------------------------------------------- */

const Readout: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded-lg border border-white/80 bg-white/60 px-2.5 py-1.5 shadow-xs">
    <div className="text-[10px] text-[var(--text-secondary)]">{label}</div>
    <div className="font-mono text-sm font-semibold tabular-nums text-[var(--text-primary)]">{value}</div>
  </div>
);

const PulsePuck: React.FC<{ v: MachineView; tone: Tone }> = ({ v, tone }) => {
  const t = TONE[tone];
  return (
    <div className="relative mt-3">
      {/* clip arm snapping puck onto casing */}
      <div className="absolute -top-2 left-6 h-3 w-10 rounded-t border border-b-0 border-white/85 bg-white/75" aria-hidden />
      <div className="relative rounded-xl border border-white/85 bg-white/75 p-2.5 shadow-xs backdrop-blur-sm">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="relative flex h-3 w-3">
              <span className={`relative inline-flex h-3 w-3 rounded-full ${v.state === 'RUNNING' ? 'dot-pulse-run' : ''}`} style={{ backgroundColor: t.hex }} />
            </span>
            <span className="text-[11px] font-semibold text-[var(--text-primary)]">LinePulse</span>
            <span className="puck-bronze-badge rounded px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wide">
              EDGE
            </span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-[var(--text-primary)]">
            <BatteryIcon pct={v.battery} />
            <span className="tabular-nums">{Math.round(v.battery)}%</span>
            <span className="text-[var(--border-strong)]">·</span>
            <span className="text-[10px] text-[var(--text-muted)]">18650</span>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <WifiIcon online={v.online} />
          {v.online ? (
            <span className="rounded-md border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--accent-cobalt)]">
              Edge-Only Tx · Event Wake
            </span>
          ) : (
            <span className="rounded-md border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-[var(--state-warn)]">
              Local Flash Buffer: {v.buffered} queued
            </span>
          )}
        </div>
        <div className="mt-1.5 font-mono text-[10px] text-[var(--text-muted)]">
          Stray EM Flux (30s Baseline · Opt. SCT-013 CT) · 5V Aux + 18650 UPS (~48–60h)
        </div>

        {v.calibration < 100 && (
          <div className="mt-2">
            <div className="mb-1 flex justify-between text-[10px] font-medium text-[var(--accent-cobalt)]">
              <span>30s Clip &amp; Learn</span>
              <span className="font-mono tabular-nums">{Math.round(v.calibration)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface-muted)]">
              <div
                className="h-full rounded-full bg-[var(--accent-cobalt)] transition-[width] duration-500"
                style={{ width: `${v.calibration}%` }}
                role="progressbar"
                aria-valuenow={Math.round(v.calibration)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Calibration progress"
              />
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Machine card                                                              */
/* -------------------------------------------------------------------------- */

interface CardProps {
  v: MachineView;
  selected: boolean;
  cascadeVictim: boolean;
  onSelect: () => void;
  onReason: (reason: OperatorReasonCode) => void;
  onRecalibrate: () => void;
}

const MachineCard: React.FC<CardProps> = ({ v, selected, cascadeVictim, onSelect, onReason, onRecalibrate }) => {
  const tone = toneOf(v.state);
  const t = TONE[tone];
  const healthTone: Tone = v.health < 40 ? 'rose' : v.health < 70 ? 'amber' : 'emerald';

  const stateGlow =
    v.state === 'JAM' || v.state === 'POWER_LOSS'
      ? 'glow-fault'
      : v.state === 'OVERLOAD' || v.state === 'STARVATION' || v.state === 'OPERATOR_STOP' || v.precursor.active
        ? 'glow-warn'
        : v.state === 'RUNNING'
          ? 'glow-run'
          : '';

  const ring = selected
    ? 'border-[var(--accent-cobalt)] ring-2 ring-[#1d4ed8]/15'
    : cascadeVictim
      ? 'border-[var(--state-warn-border)]'
      : 'border-[var(--border-default)] hover:border-[var(--border-strong)]';

  return (
    <div
      role="button"
      tabIndex={0}
      aria-pressed={selected}
      aria-label={`Select ${v.id}`}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      className={`tactile-subcard relative flex min-w-0 flex-1 cursor-pointer flex-col rounded-xl p-4 outline-none transition focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/40 ${ring} ${stateGlow}`}
    >
      {/* header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-mono text-xs font-bold tracking-wider text-[var(--text-primary)]">{v.id}</div>
          <div className={`mt-0.5 text-[11px] ${selected ? 'font-semibold text-[var(--accent-cobalt)]' : 'text-[var(--text-muted)]'}`}>
            {selected ? 'Selected' : 'Station'}
          </div>
        </div>
        <MachineGlyph id={String(v.id)} color={t.hex} />
      </div>

      {/* precursor banner */}
      {v.precursor.active && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-lg border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2.5 py-2 text-[var(--state-warn)]"
        >
          <WarnIcon />
          <span className="text-[11px] font-medium leading-snug tabular-nums">
            {v.precursor.message ||
              `Precursor: Imminent Jam in ~${v.precursor.etaMin < 1 ? `${Math.max(5, Math.round(v.precursor.etaMin * 60))}s` : `${v.precursor.etaMin.toFixed(1)} min`} (+${v.precursor.driftPct.toFixed(0)}% drift)`}
          </span>
        </div>
      )}

      {/* state + confidence + live 3s debounce indicator */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${t.border} ${t.bg} ${t.text}`}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: t.hex }} />
            {v.stateLabel}
          </span>
          {v.state === 'STARVATION' && (
            <span className="font-mono text-[10px] text-[var(--state-warn)]">
              Secondary · Excluded from MTBF
            </span>
          )}
        </div>
        <span
          className="inline-flex cursor-help items-center gap-1 font-mono text-xs tabular-nums text-[var(--text-secondary)]"
          title="Tri-modal agreement (EM × Vib × Optical Lamp) + 3s debounce window stability"
        >
          {Math.round(v.confidence)}% conf
          <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--border-default)] text-[9px] font-bold text-[var(--text-muted)]">
            i
          </span>
        </span>
      </div>

      {/* live 3s debounce countdown chip */}
      {v.debouncePct > 0 && v.debouncePct < 100 && (
        <div className="mt-2 rounded-lg border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-2.5 py-1.5">
          <div className="flex items-center justify-between font-mono text-[10px] font-semibold tabular-nums text-[var(--accent-cobalt)]">
            <span>Debouncing {((v.debouncePct / 100) * 3).toFixed(1)}s / 3.0s</span>
            <span>{v.pendingState ? `→ ${v.pendingState}` : 'Confirming'}</span>
          </div>
          <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/80">
            <div
              className="h-full rounded-full bg-[var(--accent-cobalt)] transition-[width] duration-200"
              style={{ width: `${v.debouncePct}%` }}
            />
          </div>
        </div>
      )}

      {/* health */}
      <div className="mt-3">
        <div className="mb-1 flex justify-between text-[11px] text-[var(--text-secondary)]">
          <span
            className="inline-flex cursor-help items-center gap-1"
            title="Health Score = 100 − vibKurtosisPenalty − tempDriftPenalty − unplannedFaultPenalty"
          >
            Health Score
            <span className="inline-flex h-3.5 w-3.5 items-center justify-center rounded-full border border-[var(--border-default)] text-[9px] font-bold text-[var(--text-muted)]">
              i
            </span>
          </span>
          <span className={`font-mono font-semibold tabular-nums ${TONE[healthTone].text}`}>{Math.round(v.health)}</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface-muted)]">
          <div
            className={`h-full rounded-full transition-[width] duration-500 ${TONE[healthTone].bar}`}
            style={{ width: `${v.health}%` }}
            role="progressbar"
            aria-valuenow={Math.round(v.health)}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label="Health score"
          />
        </div>
      </div>

      {/* sensors */}
      <div className="mt-3 grid grid-cols-2 gap-1.5">
        <Readout label="EM Flux" value={v.emFlux.toFixed(1)} />
        <Readout label="Vib g" value={v.vibG.toFixed(2)} />
        <Readout label="Temp °C" value={v.tempC.toFixed(1)} />
        <Readout label="Tower" value={v.tower} />
      </div>

      {/* puck */}
      <PulsePuck v={v} tone={tone} />

      {/* controls */}
      <div className="mt-3">
        <div className="mb-1.5 text-[11px] font-medium text-[var(--text-secondary)]">Double-Tap Puck</div>
        <div className="grid grid-cols-2 gap-1.5">
          {REASONS.map((r) => (
            <button
              key={r.code}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReason(r.code as unknown as OperatorReasonCode);
              }}
              className="frosted-pill rounded-lg px-2 py-1.5 text-[11px] font-medium transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/40"
            >
              {r.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onRecalibrate();
          }}
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-2 py-1.5 text-xs font-semibold text-[var(--accent-cobalt)] transition hover:bg-blue-100/70 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/40"
        >
          <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
            <path d="M21 12a9 9 0 1 1-3-6.7" />
            <polyline points="21 3 21 9 15 9" />
          </svg>
          Re-Calibrate (30s)
        </button>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Component                                                                 */
/* -------------------------------------------------------------------------- */

export const ShopFloorTwin: React.FC<ShopFloorTwinProps> = ({
  machines,
  selectedMachineId,
  onSelectMachine,
  onDoubleTapPuck,
  onRecalibrate,
}) => {
  const views = React.useMemo(() => {
    const byId = new Map<string, MachineView>();
    machines.forEach((m) => {
      const v = toView(m);
      byId.set(String(v.id), v);
    });
    return LINE.map((id) => byId.get(String(id))).filter((v): v is MachineView => Boolean(v));
  }, [machines]);

  const TAKT_SEC = 6.0;
  const bottleneckId = React.useMemo(() => {
    let maxCycle = 0;
    let maxId: MachineId | null = null;
    for (const v of views) {
      if (v.cycleSec > maxCycle) {
        maxCycle = v.cycleSec;
        maxId = v.id;
      }
    }
    return maxCycle > TAKT_SEC ? maxId : null;
  }, [views]);

  return (
    <section className="tactile-glass rounded-2xl p-4 text-[var(--text-primary)] md:p-5" aria-label="Shop floor digital twin">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="dot-pulse-run h-2.5 w-2.5 rounded-full bg-[var(--state-run)]" />
          <h2 className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">Shop Floor Twin</h2>
        </div>
        <span className="font-mono text-[11px] text-[var(--text-muted)]">
          {LINE.join(' → ')}
        </span>
      </header>

      {/* Slim Line Balancing & Bottleneck Strip */}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-white/60 px-3 py-2 font-mono text-[11px] tabular-nums">
        <span className="font-semibold text-[var(--text-secondary)]">Line Balancing · Takt {TAKT_SEC.toFixed(1)}s:</span>
        <div className="flex flex-wrap items-center gap-3">
          {views.map((v) => {
            const isBottleneck = v.id === bottleneckId;
            return (
              <span key={v.id} className="inline-flex items-center gap-1.5">
                <span className="font-semibold text-[var(--text-primary)]">{v.id}:</span>
                <span className={isBottleneck ? 'font-bold text-[var(--state-warn)]' : 'text-[var(--state-run)]'}>
                  {v.cycleSec > 0 ? `${v.cycleSec.toFixed(1)}s` : 'Stopped'}
                </span>
                {isBottleneck && (
                  <span className="rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.2 text-[10px] font-bold text-[var(--state-warn)]">
                    BOTTLENECK
                  </span>
                )}
              </span>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col items-stretch gap-1 md:flex-row md:items-stretch md:gap-0">
        {views.map((v, i) => {
          const prev = i > 0 ? views[i - 1] : undefined;
          const cascade = Boolean(prev) && v.state === 'STARVATION' && UPSTREAM_FAULTS.includes(prev!.state);
          const flowing = Boolean(prev) && prev!.state !== 'IDLE' && !UPSTREAM_FAULTS.includes(prev!.state) && v.state !== 'STARVATION';
          return (
            <React.Fragment key={String(v.id)}>
              {prev && <FlowConnector cascade={cascade} flowing={flowing} />}
              <MachineCard
                v={v}
                selected={v.id === selectedMachineId}
                cascadeVictim={cascade}
                onSelect={() => onSelectMachine(v.id)}
                onReason={(reason) => onDoubleTapPuck(v.id, reason)}
                onRecalibrate={() => onRecalibrate(v.id)}
              />
            </React.Fragment>
          );
        })}
      </div>
    </section>
  );
};

export default ShopFloorTwin;
