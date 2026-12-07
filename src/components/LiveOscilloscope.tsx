import React from 'react';
import { STATE_LABELS } from '../types/contracts';
import type { MachineSnapshot } from '../types/contracts';

export interface LiveOscilloscopeProps {
  machine: MachineSnapshot;
}

/* -------------------------------------------------------------------------- */
/*  Contract adapter — all MachineSnapshot reads are isolated here.           */
/* -------------------------------------------------------------------------- */

type Tower = 'GREEN' | 'AMBER' | 'RED' | 'OFF';

interface Sample {
  emFluxNorm: number;
  vibrationRmsG: number;
  vibrationKurtosis: number;
  piezoBurstMv: number;
  frameTempC: number;
  towerColor: Tower;
  cycleTimeSec: number;
}

const MAX_POINTS = 90;
const TH_POWER_LOSS = 0.1;
const TH_OVERLOAD = 1.35;
const KURTOSIS_LIMIT = 5.0;

const num = (v: unknown, d = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : d;

const toTower = (v: unknown): Tower => {
  const s = String(v ?? 'OFF').toUpperCase();
  return s === 'GREEN' || s === 'AMBER' || s === 'RED' ? s : 'OFF';
};

/* eslint-disable @typescript-eslint/no-explicit-any */
function readHistory(m: MachineSnapshot): Sample[] {
  const raw = ((m as any).history ?? []) as any[];
  return raw.slice(-MAX_POINTS).map((h) => ({
    emFluxNorm: num(h?.emFluxNorm),
    vibrationRmsG: num(h?.vibrationRmsG),
    vibrationKurtosis: num(h?.vibrationKurtosis),
    piezoBurstMv: num(h?.piezoBurstMv),
    frameTempC: num(h?.frameTempC),
    towerColor: toTower(h?.towerColor),
    cycleTimeSec: num(h?.cycleTimeSec),
  }));
}

function readTrace(m: MachineSnapshot): string[] {
  const t = (m as any).lastDecisionTrace;
  if (Array.isArray(t)) return t.map(String);
  if (typeof t === 'string') return t.split('\n').filter(Boolean);
  return [];
}

const view = (m: MachineSnapshot) => {
  const r = m as any;
  const conf = num(r.stateConfidence);
  return {
    id: String(r.id ?? r.machineId ?? 'MACHINE'),
    detected: String(r.detectedState ?? 'UNKNOWN'),
    truth: r.groundTruthState == null ? null : String(r.groundTruthState),
    confidence: Math.max(0, Math.min(100, conf > 0 && conf <= 1 ? conf * 100 : conf)),
    inrush: Boolean(r.inrushInhibitActive),
    debounce: Math.max(0, Math.min(100, num(r.debounceProgressPct))),
  };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

const label = (s: string): string =>
  (STATE_LABELS as unknown as Record<string, string>)[s] ?? s.replace(/_/g, ' ');

/* -------------------------------------------------------------------------- */
/*  SVG plot helpers                                                          */
/* -------------------------------------------------------------------------- */

const W = 600;
const H = 96;
const PAD = { l: 34, r: 8, t: 6, b: 6 };
const innerW = W - PAD.l - PAD.r;
const innerH = H - PAD.t - PAD.b;

/** Right-aligned so the newest sample sits on the right edge, scope-style. */
const xRight = (i: number, n: number) =>
  PAD.l + innerW - ((n - 1 - i) / (MAX_POINTS - 1)) * innerW;

const scale = (v: number, lo: number, hi: number) => {
  const span = hi - lo || 1;
  const t = Math.max(0, Math.min(1, (v - lo) / span));
  return PAD.t + innerH - t * innerH;
};

const pathOf = (vals: number[], lo: number, hi: number): string =>
  vals
    .map((v, i) => `${i === 0 ? 'M' : 'L'}${xRight(i, vals.length).toFixed(1)},${scale(v, lo, hi).toFixed(1)}`)
    .join(' ');

const niceMax = (vals: number[], floor: number, ceil?: number): number => {
  const m = Math.max(floor, ...vals);
  const padded = m * 1.1;
  return ceil ? Math.max(padded, ceil) : padded;
};

const Grid: React.FC<{ lo: number; hi: number; ticks?: number[]; fmt?: (v: number) => string }> = ({
  lo,
  hi,
  ticks,
  fmt = (v) => v.toFixed(1),
}) => {
  const t = ticks ?? [lo, (lo + hi) / 2, hi];
  return (
    <g>
      {Array.from({ length: 10 }, (_, i) => (
        <line key={`v${i}`} x1={PAD.l + (i / 9) * innerW} x2={PAD.l + (i / 9) * innerW} y1={PAD.t} y2={H - PAD.b} stroke="#e2e6ec" strokeWidth="1" />
      ))}
      {t.map((v, i) => (
        <g key={i}>
          <line x1={PAD.l} x2={W - PAD.r} y1={scale(v, lo, hi)} y2={scale(v, lo, hi)} stroke="#e2e6ec" strokeWidth="1" />
          <text x={PAD.l - 4} y={scale(v, lo, hi) + 3} textAnchor="end" fontSize="9" fill="#64748b" fontFamily="monospace">
            {fmt(v)}
          </text>
        </g>
      ))}
    </g>
  );
};

const NoData: React.FC = () => (
  <text x={W / 2} y={H / 2} textAnchor="middle" fontSize="11" fill="#64748b" fontFamily="monospace">
    AWAITING SAMPLES…
  </text>
);

interface ChannelProps {
  index: number;
  title: string;
  accent: string;
  readout: React.ReactNode;
  legend?: React.ReactNode;
  children: React.ReactNode;
}

const Channel: React.FC<ChannelProps> = ({ index, title, accent, readout, legend, children }) => (
  <div className="tactile-subcard rounded-xl p-2.5">
    <div className="mb-1 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <div className="flex items-center gap-2">
        <span className="rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white" style={{ backgroundColor: accent }}>
          CH{index}
        </span>
        <span className="text-[11px] font-semibold text-[var(--text-primary)]">{title}</span>
      </div>
      <div className="font-mono text-xs font-medium tabular-nums text-[var(--text-primary)]">{readout}</div>
    </div>
    <svg viewBox={`0 0 ${W} ${H}`} className="h-24 w-full rounded-md border border-[var(--border-subtle)]" preserveAspectRatio="none" role="img" aria-label={title}>
      <rect x="0" y="0" width={W} height={H} fill="#ffffff" />
      {children}
    </svg>
    {legend && <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 font-mono text-[10px] text-[var(--text-muted)]">{legend}</div>}
  </div>
);

const Key: React.FC<{ color: string; dashed?: boolean; text: string }> = ({ color, dashed, text }) => (
  <span className="inline-flex items-center gap-1">
    <svg viewBox="0 0 16 4" className="h-1 w-4" aria-hidden>
      <line x1="0" y1="2" x2="16" y2="2" stroke={color} strokeWidth="2" strokeDasharray={dashed ? '3 2' : undefined} />
    </svg>
    {text}
  </span>
);

/* -------------------------------------------------------------------------- */
/*  Component                                                                 */
/* -------------------------------------------------------------------------- */

const TOWER_HEX: Record<Tower, string> = {
  GREEN: '#15803d',
  AMBER: '#d97706',
  RED: '#dc2626',
  OFF: '#cbd5e1',
};

export const LiveOscilloscope: React.FC<LiveOscilloscopeProps> = ({ machine }) => {
  const v = view(machine);
  const hist = React.useMemo(() => readHistory(machine), [machine]);
  const trace = React.useMemo(() => readTrace(machine), [machine]);
  const n = hist.length;
  const last = hist[n - 1];

  const traceRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = traceRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [trace]);

  const match = v.truth == null ? null : v.truth === v.detected;

  // CH1
  const emVals = hist.map((s) => s.emFluxNorm);
  const emHi = niceMax(emVals, TH_OVERLOAD * 1.15);

  // CH2
  const rmsVals = hist.map((s) => s.vibrationRmsG);
  const kurtVals = hist.map((s) => s.vibrationKurtosis);
  const rmsHi = niceMax(rmsVals, 1);
  const kurtHi = niceMax(kurtVals, KURTOSIS_LIMIT * 1.4);
  const kurtSpikes = kurtVals.map((k, i) => (k > KURTOSIS_LIMIT ? i : -1)).filter((i) => i >= 0);

  // CH3
  const pzVals = hist.map((s) => s.piezoBurstMv);
  const tmpVals = hist.map((s) => s.frameTempC);
  const pzHi = niceMax(pzVals, 10);
  const tmpLo = tmpVals.length ? Math.min(...tmpVals) - 2 : 0;
  const tmpHi = tmpVals.length ? Math.max(...tmpVals) + 2 : 100;

  return (
    <section className="tactile-glass flex h-full w-full flex-col rounded-2xl p-4 text-[var(--text-primary)] md:p-5" aria-label="Live oscilloscope">
      {/* ---------------- Header ---------------- */}
      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <svg viewBox="0 0 24 24" className="h-4 w-4 text-[var(--accent-cobalt)]" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <polyline points="2,12 6,12 8,5 12,19 15,9 17,12 22,12" />
            </svg>
            <h2 className="font-mono text-sm font-bold tracking-wide text-[var(--text-primary)]">{v.id}</h2>
            <span className="text-xs text-[var(--text-secondary)]">Live Scope</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded-full border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--accent-cobalt)]">
              {label(v.detected)} · {Math.round(v.confidence)}%
            </span>
            {match === null ? (
              <span className="rounded-full border border-[var(--border-default)] bg-[var(--bg-surface-muted)] px-2.5 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
                No ground truth
              </span>
            ) : match ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-run-border)] bg-[var(--state-run-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--state-run)]">
                <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <polyline points="3,8.5 6.5,12 13,4.5" />
                </svg>
                Match · {label(v.truth!)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full border border-[var(--state-fault-border)] bg-[var(--state-fault-bg)] px-2.5 py-0.5 text-[11px] font-semibold text-[var(--state-fault)]">
                <svg viewBox="0 0 16 16" className="h-3 w-3" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round">
                  <line x1="4" y1="4" x2="12" y2="12" />
                  <line x1="12" y1="4" x2="4" y2="12" />
                </svg>
                Mismatch · truth {label(v.truth!)}
              </span>
            )}
          </div>
        </div>

        <div className="grid gap-2 md:grid-cols-2">
          <div
            className={`rounded-xl border px-3 py-2 ${
              v.inrush ? 'border-[var(--state-warn-border)] bg-[var(--state-warn-bg)]' : 'tactile-subcard'
            }`}
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--text-primary)]">Start-Up Inrush Inhibit</span>
              <span
                className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                  v.inrush ? 'bg-[var(--state-warn)] text-[var(--text-inverse)]' : 'bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]'
                }`}
              >
                {v.inrush ? 'ACTIVE' : 'IDLE'}
              </span>
            </div>
            <p className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
              Motor start transients are suppressed for 2 s so inrush current is not misread as an overload.
            </p>
          </div>

          <div className="tactile-subcard rounded-xl px-3 py-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--text-primary)]">Debounce Window</span>
              <span className="font-mono text-[11px] font-semibold tabular-nums text-[var(--accent-cobalt)]">{Math.round(v.debounce)}%</span>
            </div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface-muted)]">
              <div
                className="h-full rounded-full bg-[var(--accent-cobalt)] transition-[width] duration-200"
                style={{ width: `${v.debounce}%` }}
                role="progressbar"
                aria-valuenow={Math.round(v.debounce)}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Debounce progress"
              />
            </div>
            <p className="mt-1 text-[11px] text-[var(--text-secondary)]">State change commits when the window fills.</p>
          </div>
        </div>
      </header>

      {/* ---------------- Channels (1 per row for full-width legibility & column balance) ---------------- */}
      <div className="mt-4 grid grid-cols-1 gap-3">
        {/* CH1 */}
        <Channel
          index={1}
          title="Stray EM Flux"
          accent="#1d4ed8"
          readout={last ? `${last.emFluxNorm.toFixed(2)} norm` : '—'}
          legend={
            <>
              <Key color="#1d4ed8" text="emFluxNorm" />
              <Key color="#dc2626" dashed text={`${TH_POWER_LOSS} Power Loss`} />
              <Key color="#d97706" dashed text={`${TH_OVERLOAD} Overload/Jam`} />
            </>
          }
        >
          <Grid lo={0} hi={emHi} ticks={[0, TH_POWER_LOSS, TH_OVERLOAD]} fmt={(x) => x.toFixed(2)} />
          <line x1={PAD.l} x2={W - PAD.r} y1={scale(TH_POWER_LOSS, 0, emHi)} y2={scale(TH_POWER_LOSS, 0, emHi)} stroke="#dc2626" strokeWidth="1.2" strokeDasharray="5 4" />
          <line x1={PAD.l} x2={W - PAD.r} y1={scale(TH_OVERLOAD, 0, emHi)} y2={scale(TH_OVERLOAD, 0, emHi)} stroke="#d97706" strokeWidth="1.2" strokeDasharray="5 4" />
          {n > 1 ? <path d={pathOf(emVals, 0, emHi)} fill="none" stroke="#1d4ed8" strokeWidth="1.8" strokeLinejoin="round" /> : <NoData />}
        </Channel>

        {/* CH2 */}
        <Channel
          index={2}
          title="Vibro-Acoustic"
          accent="#1e293b"
          readout={
            last ? (
              <>
                {last.vibrationRmsG.toFixed(2)} g ·{' '}
                <span className={last.vibrationKurtosis > KURTOSIS_LIMIT ? 'font-bold text-[var(--state-fault)]' : ''}>
                  K {last.vibrationKurtosis.toFixed(1)}
                </span>
              </>
            ) : (
              '—'
            )
          }
          legend={
            <>
              <Key color="#1e293b" text="RMS g" />
              <Key color="#d97706" text="Kurtosis" />
              <Key color="#dc2626" dashed text={`K > ${KURTOSIS_LIMIT.toFixed(1)} spike`} />
            </>
          }
        >
          <Grid lo={0} hi={rmsHi} />
          {kurtSpikes.map((i) => (
            <rect key={i} x={xRight(i, n) - 3} y={PAD.t} width="6" height={innerH} fill="#dc2626" opacity="0.14" />
          ))}
          <line x1={PAD.l} x2={W - PAD.r} y1={scale(KURTOSIS_LIMIT, 0, kurtHi)} y2={scale(KURTOSIS_LIMIT, 0, kurtHi)} stroke="#dc2626" strokeWidth="1.2" strokeDasharray="5 4" />
          {n > 1 ? (
            <>
              <path d={pathOf(kurtVals, 0, kurtHi)} fill="none" stroke="#d97706" strokeWidth="1.5" strokeLinejoin="round" opacity="0.9" />
              <path d={pathOf(rmsVals, 0, rmsHi)} fill="none" stroke="#1e293b" strokeWidth="1.8" strokeLinejoin="round" />
              {kurtSpikes.map((i) => (
                <circle key={`c${i}`} cx={xRight(i, n)} cy={scale(kurtVals[i], 0, kurtHi)} r="3" fill="#dc2626" stroke="#ffffff" strokeWidth="1" />
              ))}
            </>
          ) : (
            <NoData />
          )}
        </Channel>

        {/* CH3 */}
        <Channel
          index={3}
          title="Piezo Burst · Frame Temp"
          accent="#b36e34"
          readout={last ? `${last.piezoBurstMv.toFixed(0)} mV · ${last.frameTempC.toFixed(1)} °C` : '—'}
          legend={
            <>
              <Key color="#1d4ed8" text="Piezo burst mV" />
              <Key color="#b36e34" text="Frame temp °C" />
              <span className="text-[var(--text-muted)]">rising temp + burst = thermal-overload correlation</span>
            </>
          }
        >
          <Grid lo={0} hi={pzHi} fmt={(x) => x.toFixed(0)} />
          {n > 1 ? (
            <>
              <path
                d={`${pathOf(pzVals, 0, pzHi)} L${xRight(n - 1, n).toFixed(1)},${(H - PAD.b).toFixed(1)} L${xRight(0, n).toFixed(1)},${(H - PAD.b).toFixed(1)} Z`}
                fill="#1d4ed8"
                opacity="0.1"
              />
              <path d={pathOf(pzVals, 0, pzHi)} fill="none" stroke="#1d4ed8" strokeWidth="1.6" strokeLinejoin="round" />
              <path d={pathOf(tmpVals, tmpLo, tmpHi)} fill="none" stroke="#b36e34" strokeWidth="2" strokeLinejoin="round" />
              <text x={W - PAD.r - 2} y={PAD.t + 9} textAnchor="end" fontSize="9" fill="#b36e34" fontFamily="monospace">
                {tmpHi.toFixed(0)}°C
              </text>
              <text x={W - PAD.r - 2} y={H - PAD.b - 3} textAnchor="end" fontSize="9" fill="#b36e34" fontFamily="monospace">
                {tmpLo.toFixed(0)}°C
              </text>
            </>
          ) : (
            <NoData />
          )}
        </Channel>

        {/* CH4 */}
        <Channel
          index={4}
          title="Optical Tower Lamp"
          accent="#15803d"
          readout={last ? `Cycle ${last.cycleTimeSec.toFixed(1)} s` : '—'}
          legend={(['GREEN', 'AMBER', 'RED', 'OFF'] as Tower[]).map((c) => (
            <span key={c} className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm border border-[var(--border-default)]" style={{ backgroundColor: TOWER_HEX[c] }} />
              {c}
            </span>
          ))}
        >
          {n > 0 ? (
            <g>
              {hist.map((s, i) => {
                const w = innerW / (MAX_POINTS - 1);
                return (
                  <rect key={i} x={xRight(i, n) - w / 2} y={PAD.t + 14} width={w + 0.5} height={innerH - 28} fill={TOWER_HEX[s.towerColor]} opacity={s.towerColor === 'OFF' ? 0.65 : 0.9} />
                );
              })}
              <rect x={PAD.l} y={PAD.t + 14} width={innerW} height={innerH - 28} fill="none" stroke="#cbd5e1" strokeWidth="1" />
              <text x={PAD.l} y={H - PAD.b - 2} fontSize="9" fill="#64748b" fontFamily="monospace">
                -{n - 1} samples
              </text>
              <text x={W - PAD.r} y={H - PAD.b - 2} textAnchor="end" fontSize="9" fill="#64748b" fontFamily="monospace">
                now
              </text>
            </g>
          ) : (
            <NoData />
          )}
        </Channel>
      </div>

      {/* ---------------- Decision trace ---------------- */}
      <div className="tactile-subcard mt-4 flex flex-1 flex-col rounded-xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-1.5">
          <div className="flex items-center gap-2">
            <span className="dot-pulse-run h-2 w-2 rounded-full bg-[var(--state-run)]" />
            <span className="text-[11px] font-semibold text-[var(--text-primary)]">Live Edge FSM Decision Trace</span>
          </div>
          <span className="font-mono text-[10px] tabular-nums text-[var(--text-muted)]">{trace.length} lines</span>
        </div>
        <div ref={traceRef} className="max-h-56 flex-1 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-relaxed" role="log" aria-live="polite">
          {trace.length === 0 ? (
            <div className="text-[var(--text-muted)]">&gt; no decision trace yet</div>
          ) : (
            trace.map((line, i) => {
              const isLast = i === trace.length - 1;
              const warn = /JAM|OVERLOAD|POWER_LOSS|FAULT|STARV/i.test(line);
              return (
                <div key={i} className={`whitespace-pre-wrap break-words ${isLast ? 'font-semibold text-[var(--state-run)]' : warn ? 'text-[var(--state-warn)]' : 'text-[var(--text-secondary)]'}`}>
                  <span className="mr-2 select-none text-[var(--border-strong)]">{String(i + 1).padStart(2, '0')}</span>
                  <span className="mr-1 select-none text-[var(--accent-cobalt)]">&gt;</span>
                  {line}
                </div>
              );
            })
          )}
        </div>
      </div>
    </section>
  );
};

export default LiveOscilloscope;
