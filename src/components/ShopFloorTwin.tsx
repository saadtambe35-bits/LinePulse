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
  return {
    id: r.id ?? r.machineId,
    state,
    stateLabel: labels[state] ?? state.replace(/_/g, ' '),
    confidence: pct(r.stateConfidence),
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
  if (UPSTREAM_FAULTS.includes(state)) return 'rose';
  switch (state) {
    case 'RUNNING':
    case 'RUN':
    case 'ACTIVE':
      return 'emerald';
    case 'STARVATION':
    case 'BLOCKED':
    case 'WARNING':
      return 'amber';
    case 'IDLE':
    case 'SETUP':
      return 'cyan';
    default:
      return 'slate';
  }
};

const TONE = {
  emerald: { text: 'text-emerald-300', border: 'border-emerald-500/40', bg: 'bg-emerald-500/10', bar: 'bg-emerald-400', hex: '#34d399' },
  amber: { text: 'text-amber-300', border: 'border-amber-500/40', bg: 'bg-amber-500/10', bar: 'bg-amber-400', hex: '#fbbf24' },
  rose: { text: 'text-rose-300', border: 'border-rose-500/40', bg: 'bg-rose-500/10', bar: 'bg-rose-400', hex: '#fb7185' },
  cyan: { text: 'text-cyan-300', border: 'border-cyan-500/40', bg: 'bg-cyan-500/10', bar: 'bg-cyan-400', hex: '#22d3ee' },
  slate: { text: 'text-slate-300', border: 'border-slate-600/50', bg: 'bg-slate-500/10', bar: 'bg-slate-400', hex: '#94a3b8' },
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
  const color = p < 20 ? '#fb7185' : p < 50 ? '#fbbf24' : '#34d399';
  return (
    <svg viewBox="0 0 24 12" className="h-3 w-6" aria-hidden>
      <rect x="0.75" y="0.75" width="19" height="10.5" rx="2" fill="none" stroke="#94a3b8" strokeWidth="1.2" />
      <rect x="21" y="3.5" width="2" height="5" rx="0.8" fill="#94a3b8" />
      <rect x="2.2" y="2.2" width={Math.max(0, (p / 100) * 16.6)} height="7.6" rx="1" fill={color} />
    </svg>
  );
};

const WifiIcon: React.FC<{ online: boolean }> = ({ online }) => {
  const c = online ? '#22d3ee' : '#fb7185';
  return (
    <svg viewBox="0 0 24 18" className="h-3.5 w-4" aria-hidden fill="none" stroke={c} strokeWidth="2" strokeLinecap="round">
      <path d="M2 6.5a15 15 0 0 1 20 0" opacity={online ? 1 : 0.4} />
      <path d="M5.5 10.5a10 10 0 0 1 13 0" opacity={online ? 1 : 0.4} />
      <path d="M9 14.2a5 5 0 0 1 6 0" />
      <circle cx="12" cy="17" r="0.9" fill={c} />
      {!online && <line x1="3" y1="1.5" x2="21" y2="17" stroke="#fb7185" />}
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
  const color = cascade ? '#fb7185' : flowing ? '#22d3ee' : '#475569';
  const speed = cascade ? '0.6s' : '1.4s';
  return (
    <div className="relative flex shrink-0 items-center justify-center md:w-28 md:self-stretch">
      {/* horizontal (md+) */}
      <svg viewBox="0 0 112 24" className={`hidden h-6 w-full md:block ${cascade ? 'animate-pulse' : ''}`} aria-hidden>
        <line x1="2" y1="12" x2="96" y2="12" stroke={color} strokeWidth="3" strokeLinecap="round" strokeDasharray="8 6" opacity={cascade ? 1 : 0.85}>
          {(flowing || cascade) && (
            <animate attributeName="stroke-dashoffset" from="14" to="0" dur={speed} repeatCount="indefinite" />
          )}
        </line>
        <polygon points="94,5 110,12 94,19" fill={color} />
      </svg>
      {/* vertical (mobile) */}
      <svg viewBox="0 0 24 56" className={`h-14 w-6 md:hidden ${cascade ? 'animate-pulse' : ''}`} aria-hidden>
        <line x1="12" y1="2" x2="12" y2="42" stroke={color} strokeWidth="3" strokeLinecap="round" strokeDasharray="8 6">
          {(flowing || cascade) && (
            <animate attributeName="stroke-dashoffset" from="14" to="0" dur={speed} repeatCount="indefinite" />
          )}
        </line>
        <polygon points="5,40 12,54 19,40" fill={color} />
      </svg>
      {cascade && (
        <span className="absolute -top-1 left-1/2 z-10 -translate-x-1/2 whitespace-nowrap rounded border border-rose-400/60 bg-rose-950/90 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-widest text-amber-300 shadow-[0_0_12px_rgba(251,113,133,0.5)] animate-pulse md:-top-5">
          STARVATION CASCADE
        </span>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Small pieces                                                              */
/* -------------------------------------------------------------------------- */

const Readout: React.FC<{ label: string; value: string }> = ({ label, value }) => (
  <div className="rounded border border-slate-800 bg-slate-950/80 px-2 py-1.5">
    <div className="text-[9px] uppercase tracking-widest text-slate-500">{label}</div>
    <div className="font-mono text-sm tabular-nums text-slate-100">{value}</div>
  </div>
);

const PulsePuck: React.FC<{ v: MachineView; tone: Tone }> = ({ v, tone }) => {
  const t = TONE[tone];
  return (
    <div className="relative mt-3">
      {/* clip arm snapping puck onto casing */}
      <div className="absolute -top-2 left-6 h-3 w-10 rounded-t border border-b-0 border-slate-600 bg-slate-800" aria-hidden />
      <div className={`relative rounded-xl border bg-slate-950 p-2.5 shadow-inner ${t.border}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="relative flex h-3.5 w-3.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full opacity-60" style={{ backgroundColor: t.hex }} />
              <span className="relative inline-flex h-3.5 w-3.5 rounded-full" style={{ backgroundColor: t.hex, boxShadow: `0 0 10px ${t.hex}` }} />
            </span>
            <span className="text-[10px] font-bold uppercase tracking-widest text-slate-300">LinePulse</span>
          </div>
          <div className="flex items-center gap-1.5 font-mono text-[11px] text-slate-300">
            <BatteryIcon pct={v.battery} />
            <span className="tabular-nums">{Math.round(v.battery)}%</span>
            <span className="text-slate-600">·</span>
            <span className="text-[9px] text-slate-500">18650</span>
          </div>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <WifiIcon online={v.online} />
          {v.online ? (
            <span className="rounded border border-cyan-500/40 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-300">
              Edge-Only Tx · Event Wake
            </span>
          ) : (
            <span className="rounded border border-amber-500/50 bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-amber-300">
              Local Flash Buffer: {v.buffered} queued
            </span>
          )}
        </div>
        <div className="mt-1.5 font-mono text-[9.5px] text-slate-500">
          Stray EM Flux (30s Baseline · Opt. SCT-013 CT) · 5V / 3-mo Li-Ion
        </div>

        {v.calibration < 100 && (
          <div className="mt-2">
            <div className="mb-1 flex justify-between text-[10px] uppercase tracking-wider text-cyan-300">
              <span>30s Clip &amp; Learn</span>
              <span className="font-mono tabular-nums">{Math.round(v.calibration)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full rounded-full bg-cyan-400 transition-[width] duration-500"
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

  const ring = selected
    ? 'border-cyan-400 shadow-[0_0_0_1px_rgba(34,211,238,0.9),0_0_24px_rgba(34,211,238,0.35)]'
    : cascadeVictim
      ? 'border-amber-500/60'
      : 'border-slate-800 hover:border-slate-600';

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
      className={`relative flex min-w-0 flex-1 cursor-pointer flex-col rounded-xl border bg-gradient-to-b from-slate-900 to-slate-950 p-4 outline-none transition focus-visible:ring-2 focus-visible:ring-amber-400 ${ring}`}
    >
      {/* header */}
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="font-mono text-xs font-bold tracking-widest text-slate-100">{v.id}</div>
          <div className="mt-0.5 text-[10px] uppercase tracking-widest text-slate-500">
            {selected ? 'Selected' : 'Station'}
          </div>
        </div>
        <MachineGlyph id={String(v.id)} color={t.hex} />
      </div>

      {/* precursor banner */}
      {v.precursor.active && (
        <div
          role="alert"
          className="mt-3 flex animate-pulse items-start gap-2 rounded-lg border border-amber-400/70 bg-amber-500/15 px-2.5 py-2 text-amber-200 shadow-[0_0_14px_rgba(251,191,36,0.3)]"
        >
          <WarnIcon />
          <span className="text-[11px] font-bold leading-snug tracking-wide">
            {v.precursor.message ||
              `PRECURSOR: Imminent Jam in ~${v.precursor.etaMin < 1 ? `${Math.max(5, Math.round(v.precursor.etaMin * 60))}s` : `${v.precursor.etaMin.toFixed(1)} min`} (+${v.precursor.driftPct.toFixed(0)}% drift)`}
          </span>
        </div>
      )}

      {/* state + confidence */}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-col gap-1">
          <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-bold uppercase tracking-wider ${t.border} ${t.bg} ${t.text}`}>
            <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: t.hex }} />
            {v.stateLabel}
          </span>
          {v.state === 'STARVATION' && (
            <span className="font-mono text-[9.5px] font-semibold text-amber-300/90">
              Secondary · Excluded from MTBF
            </span>
          )}
        </div>
        <span className="font-mono text-xs tabular-nums text-slate-400">{Math.round(v.confidence)}% conf</span>
      </div>

      {/* health */}
      <div className="mt-3">
        <div className="mb-1 flex justify-between text-[10px] uppercase tracking-widest text-slate-500">
          <span>Health Score</span>
          <span className={`font-mono tabular-nums ${TONE[healthTone].text}`}>{Math.round(v.health)}</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-slate-800">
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
        <div className="mb-1.5 text-[10px] font-bold uppercase tracking-widest text-slate-500">Double-Tap Puck</div>
        <div className="grid grid-cols-2 gap-1.5">
          {REASONS.map((r) => (
            <button
              key={r.code}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReason(r.code as unknown as OperatorReasonCode);
              }}
              className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1.5 text-[11px] font-semibold text-slate-200 transition hover:border-amber-400 hover:text-amber-300 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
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
          className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-cyan-500/50 bg-cyan-500/10 px-2 py-1.5 text-[11px] font-bold uppercase tracking-wider text-cyan-300 transition hover:bg-cyan-500/20 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400"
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

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-950 p-4 text-slate-100 md:p-5" aria-label="Shop floor digital twin">
      <header className="mb-4 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-400" />
          <h2 className="text-xs font-bold uppercase tracking-[0.25em] text-slate-300">Shop Floor Twin</h2>
        </div>
        <span className="font-mono text-[10px] uppercase tracking-widest text-slate-500">
          {LINE.join(' → ')}
        </span>
      </header>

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
