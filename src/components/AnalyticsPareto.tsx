import React from 'react';
import { createPortal } from 'react-dom';
import { STATE_LABELS } from '../types/contracts';
import type { ShiftKpis, StoppageEvent } from '../types/contracts';

export interface AnalyticsParetoProps {
  kpis: ShiftKpis;
  events: StoppageEvent[];
  simSec: number;
}

/* -------------------------------------------------------------------------- */
/*  Contract adapter — every read of ShiftKpis / StoppageEvent is isolated    */
/*  here. If a field name in ../types/contracts differs, edit only this block.*/
/* -------------------------------------------------------------------------- */

const num = (v: unknown, d = 0): number =>
  typeof v === 'number' && Number.isFinite(v) ? v : d;

const pct = (v: unknown): number => {
  const n = num(v);
  return n > 0 && n <= 1 ? n * 100 : n;
};

const stateLabel = (s: string): string =>
  (STATE_LABELS as unknown as Record<string, string>)[s] ?? s.replace(/_/g, ' ');

const PARETO_SHORT_LABELS: Record<string, string> = {
  RUNNING: 'Running',
  IDLE: 'Idle',
  PLANNED_STOP: 'Planned',
  POWER_LOSS: 'Power Loss',
  JAM: 'Mech. Jam',
  OVERLOAD: 'Overload',
  STARVATION: 'Starvation',
  OPERATOR_STOP: 'Op. Stop',
};

const shortCause = (s: string): string => PARETO_SHORT_LABELS[s] ?? stateLabel(s);

interface EventView {
  key: string;
  machine: string;
  cause: string;
  upstream: string | null;
  startSec: number;
  durationMin: number;
  costInr: number;
  reason: string;
  synced: boolean;
}

interface ParetoRow {
  cause: string;
  totalMin: number;
  costInr: number;
  count: number;
  cumulativePct: number;
}

interface KpiView {
  availability: number;
  mtbf: number;
  mttr: number;
  cost: number;
  detection: number | null;
  cause: number | null;
  falseAlarms: number;
  totalStops: number;
  failureCount: number;
  pareto: ParetoRow[] | null;
}

/* eslint-disable @typescript-eslint/no-explicit-any */
const eventView = (e: StoppageEvent, i: number): EventView => {
  const r = e as any;
  const durSec = r.durationSec ?? (r.durationMin != null ? r.durationMin * 60 : 0);
  return {
    key: String(r.id ?? `${r.machineId}-${r.startSec ?? i}-${i}`),
    machine: String(r.machineId ?? r.machine ?? '—'),
    cause: String(r.cause ?? r.rootCause ?? 'UNKNOWN'),
    upstream: r.linkedUpstreamMachine ? String(r.linkedUpstreamMachine) : null,
    startSec: num(r.startSec ?? r.startedAtSec ?? r.timestampSec),
    durationMin: num(durSec) / 60,
    costInr: num(r.costInr ?? r.costRs ?? r.cost),
    reason: String(r.operatorReason ?? r.operatorReasonCode ?? r.reasonCode ?? '—'),
    synced: typeof r.synced === 'boolean' ? r.synced : r.syncStatus !== 'BUFFERED',
  };
};

const optPct = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  const n = num(v, NaN);
  if (!Number.isFinite(n)) return null;
  return n > 0 && n <= 1 ? n * 100 : n;
};

const kpiView = (k: ShiftKpis): KpiView => {
  const r = k as any;
  const rawPareto = (r.pareto ?? r.paretoRows ?? null) as any[] | null;
  return {
    availability: pct(r.availabilityPct ?? r.availability),
    mtbf: num(r.mtbfMin ?? r.mtbf),
    mttr: num(r.mttrMin ?? r.mttr),
    cost: num(r.costOfDowntimeInr ?? r.totalCostInr ?? r.costInr ?? r.downtimeCostInr),
    detection: optPct(r.detectionAccuracyPct ?? r.detectionAccuracy),
    cause: optPct(r.causeAccuracyPct ?? r.classificationAccuracyPct ?? r.causeClassificationAccuracyPct),
    falseAlarms: num(r.falseAlarms ?? r.falseAlarmCount),
    totalStops: num(r.totalStopCount),
    failureCount: num(r.failureCount),
    pareto: Array.isArray(rawPareto)
      ? rawPareto.map((p) => ({
          cause: String(p.cause ?? p.state ?? 'UNKNOWN'),
          totalMin: num(p.totalMin),
          costInr: num(p.costInr ?? p.costRs ?? p.cost),
          count: num(p.count),
          cumulativePct: pct(p.cumulativePct),
        }))
      : null,
  };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

/** Fallback if the contract supplies no pareto: derive it from the events. */
function deriveParetoFromEvents(events: EventView[]): ParetoRow[] {
  const m = new Map<string, ParetoRow>();
  events.forEach((e) => {
    const row = m.get(e.cause) ?? { cause: e.cause, totalMin: 0, costInr: 0, count: 0, cumulativePct: 0 };
    row.totalMin += e.durationMin;
    row.costInr += e.costInr;
    row.count += 1;
    m.set(e.cause, row);
  });
  const rows = [...m.values()].sort((a, b) => b.totalMin - a.totalMin);
  const total = rows.reduce((s, r) => s + r.totalMin, 0) || 1;
  let acc = 0;
  rows.forEach((r) => {
    acc += r.totalMin;
    r.cumulativePct = (acc / total) * 100;
  });
  return rows;
}

/* -------------------------------------------------------------------------- */
/*  Formatting                                                                */
/* -------------------------------------------------------------------------- */

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const fixed = (n: number, d = 1) => n.toFixed(d);

const clock = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
};

const csvCell = (v: unknown): string => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

function buildCsv(k: KpiView, events: EventView[], simSec: number): string {
  const lines: string[] = [];
  lines.push('LinePulse SHIFT REPORT');
  lines.push(`Sim Time,${clock(simSec)}`);
  lines.push('');
  lines.push('KPI SUMMARY');
  lines.push('Metric,Value');
  lines.push(`Availability (%),${fixed(k.availability, 2)}`);
  lines.push(`MTBF (min),${fixed(k.mtbf, 2)}`);
  lines.push(`MTTR (min),${fixed(k.mttr, 2)}`);
  lines.push(`Cost of Downtime (INR),${Math.round(k.cost)}`);
  lines.push(`Detection Accuracy (%),${k.detection === null ? 'Awaiting 1st stop' : fixed(k.detection, 2)}`);
  lines.push(`Cause Classification Accuracy (%),${k.cause === null ? 'Awaiting 1st stop' : fixed(k.cause, 2)}`);
  lines.push(`False Alarms,${k.falseAlarms}`);
  lines.push('');
  lines.push('STOPPAGE EVENTS');
  lines.push(['Start (sim time)', 'Machine', 'Root Cause', 'Upstream Cascade From', 'Duration (min)', 'Cost (INR)', 'Operator Reason Code', 'Sync Status'].join(','));
  events.forEach((e) =>
    lines.push(
      [
        clock(e.startSec),
        e.machine,
        stateLabel(e.cause),
        e.upstream ?? '',
        fixed(e.durationMin, 2),
        Math.round(e.costInr),
        e.reason,
        e.synced ? 'Synced' : 'Buffered in LittleFS',
      ]
        .map(csvCell)
        .join(','),
    ),
  );
  return lines.join('\r\n');
}

function downloadCsv(csv: string) {
  const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'linepulse_shift_report.csv';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/* -------------------------------------------------------------------------- */
/*  KPI cards                                                                 */
/* -------------------------------------------------------------------------- */

const Card: React.FC<{ title: string; accent: string; children: React.ReactNode; foot?: React.ReactNode }> = ({
  title,
  accent,
  children,
  foot,
}) => (
  <div className="tactile-subcard relative overflow-hidden rounded-xl p-3">
    <div className="absolute inset-x-0 top-0 h-0.5 opacity-95" style={{ backgroundColor: accent }} />
    <div className="text-[11px] font-medium text-[var(--text-secondary)]">{title}</div>
    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--text-primary)]">{children}</div>
    {foot && <div className="mt-1.5">{foot}</div>}
  </div>
);

const Unit: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <span className="ml-1 text-xs font-medium text-[var(--text-muted)]">{children}</span>
);

const Meter: React.FC<{ value: number; color: string }> = ({ value, color }) => (
  <div className="h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface-muted)]">
    <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(100, value))}%`, backgroundColor: color }} />
  </div>
);

/* -------------------------------------------------------------------------- */
/*  Pareto chart                                                              */
/* -------------------------------------------------------------------------- */

const PW = 640;
const PH = 280;
const M = { l: 48, r: 44, t: 18, b: 56 };

const ParetoChart: React.FC<{ rows: ParetoRow[] }> = ({ rows }) => {
  const [hover, setHover] = React.useState<number | null>(null);
  const iw = PW - M.l - M.r;
  const ih = PH - M.t - M.b;
  const maxMin = Math.max(1, ...rows.map((r) => r.totalMin));
  const yMax = Math.ceil(maxMin * 1.1);
  const n = Math.max(1, rows.length);
  const slot = iw / n;
  const bw = Math.min(56, slot * 0.6);
  const cx = (i: number) => M.l + slot * i + slot / 2;
  const yBar = (v: number) => M.t + ih - (v / yMax) * ih;
  const yPct = (p: number) => M.t + ih - (Math.max(0, Math.min(100, p)) / 100) * ih;

  const curve = rows.map((r, i) => `${i === 0 ? 'M' : 'L'}${cx(i).toFixed(1)},${yPct(r.cumulativePct).toFixed(1)}`).join(' ');
  const y80 = yPct(80);
  const hovered = hover != null ? rows[hover] : null;

  return (
    <div className="relative">
      <svg viewBox={`0 0 ${PW} ${PH}`} className="h-auto w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]" role="img" aria-label="Downtime Pareto chart">
        {/* grid + left axis (minutes) */}
        {[0, 0.25, 0.5, 0.75, 1].map((t) => {
          const y = M.t + ih - t * ih;
          return (
            <g key={t}>
              <line x1={M.l} x2={PW - M.r} y1={y} y2={y} stroke="#e2e6ec" />
              <text x={M.l - 6} y={y + 3} textAnchor="end" fontSize="10" fill="#64748b" fontFamily="monospace">
                {(t * yMax).toFixed(0)}
              </text>
              <text x={PW - M.r + 6} y={y + 3} fontSize="10" fill="#64748b" fontFamily="monospace">
                {Math.round(t * 100)}%
              </text>
            </g>
          );
        })}
        <text x={12} y={M.t + ih / 2} fontSize="10" fill="#64748b" transform={`rotate(-90 12 ${M.t + ih / 2})`} textAnchor="middle">
          Downtime (min)
        </text>

        {/* 80% line */}
        <line x1={M.l} x2={PW - M.r} y1={y80} y2={y80} stroke="#d97706" strokeWidth="1.5" strokeDasharray="6 4" />
        <text x={M.l + 4} y={y80 - 4} fontSize="10" fill="#d97706" fontFamily="monospace">
          80% threshold
        </text>

        {rows.length === 0 && (
          <text x={PW / 2} y={PH / 2} textAnchor="middle" fontSize="12" fill="#64748b" fontFamily="monospace">
            NO STOPPAGES RECORDED
          </text>
        )}

        {/* bars */}
        {rows.map((r, i) => {
          const vital = i === 0 || (i > 0 && rows[i - 1].cumulativePct < 80);
          const y = yBar(r.totalMin);
          return (
            <g key={r.cause} onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(null)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0}>
              <rect x={cx(i) - slot / 2} y={M.t} width={slot} height={ih} fill="transparent" />
              <rect
                x={cx(i) - bw / 2}
                y={y}
                width={bw}
                height={M.t + ih - y}
                rx="3"
                fill={vital ? '#dc2626' : '#94a3b8'}
                opacity={hover === null || hover === i ? 0.88 : 0.45}
              />
              <text x={cx(i)} y={y - 4} textAnchor="middle" fontSize="10" fill="#0f172a" fontFamily="monospace">
                {r.totalMin.toFixed(1)}
              </text>
              <text x={cx(i)} y={PH - M.b + 14} textAnchor="middle" fontSize="10" fill="#0f172a" fontWeight="600">
                {shortCause(r.cause)}
              </text>
              <text x={cx(i)} y={PH - M.b + 27} textAnchor="middle" fontSize="9" fill="#d97706" fontFamily="monospace">
                {inr(r.costInr)}
              </text>
              <text x={cx(i)} y={PH - M.b + 39} textAnchor="middle" fontSize="9" fill="#64748b" fontFamily="monospace">
                ×{r.count}
              </text>
            </g>
          );
        })}

        {/* cumulative curve */}
        {rows.length > 0 && (
          <>
            <path d={curve} fill="none" stroke="#1d4ed8" strokeWidth="2" strokeLinejoin="round" />
            {rows.map((r, i) => (
              <g key={`pt${r.cause}`}>
                <circle cx={cx(i)} cy={yPct(r.cumulativePct)} r="3.5" fill="#1d4ed8" stroke="#ffffff" strokeWidth="1.5" />
                <text x={cx(i)} y={yPct(r.cumulativePct) - 8} textAnchor="middle" fontSize="9" fontWeight="700" fill="#1d4ed8" fontFamily="monospace">
                  {r.cumulativePct.toFixed(0)}%
                </text>
              </g>
            ))}
          </>
        )}
      </svg>

      {hovered && (
        <div className="pointer-events-none absolute right-2 top-2 rounded-lg border border-[var(--border-default)] bg-[var(--bg-surface)] px-2.5 py-1.5 font-mono text-[11px] tabular-nums text-[var(--text-primary)] shadow-[var(--shadow-elevated)]">
          <div className="font-bold text-[var(--text-primary)]">{stateLabel(hovered.cause)}</div>
          <div className="text-[var(--text-secondary)]">{hovered.totalMin.toFixed(1)} min · ×{hovered.count}</div>
          <div className="text-[var(--state-warn)]">{inr(hovered.costInr)}</div>
          <div className="text-[var(--accent-cobalt)]">cum. {hovered.cumulativePct.toFixed(1)}%</div>
        </div>
      )}
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Component                                                                 */
/* -------------------------------------------------------------------------- */

export const AnalyticsPareto: React.FC<AnalyticsParetoProps> = ({ kpis, events, simSec }) => {
  const k = React.useMemo(() => kpiView(kpis), [kpis]);
  const ev = React.useMemo(() => events.map(eventView), [events]);
  const sorted = React.useMemo(() => [...ev].sort((a, b) => b.startSec - a.startSec), [ev]);

  const rows = React.useMemo(() => {
    const primaryEvents = ev.filter((e) => !e.upstream && e.cause !== 'STARVATION');
    const base = k.pareto ?? deriveParetoFromEvents(primaryEvents);
    return [...base].sort((a, b) => b.totalMin - a.totalMin);
  }, [k.pareto, ev]);

  const cascadeSummary = React.useMemo(() => {
    const secEvents = ev.filter((e) => Boolean(e.upstream) || e.cause === 'STARVATION');
    return {
      count: secEvents.length,
      totalMin: secEvents.reduce((s, e) => s + e.durationMin, 0),
      costInr: secEvents.reduce((s, e) => s + e.costInr, 0),
    };
  }, [ev]);

  const availColor = k.availability >= 85 ? '#15803d' : k.availability >= 65 ? '#d97706' : '#dc2626';
  const [flash, setFlash] = React.useState(false);
  const [showPdfReport, setShowPdfReport] = React.useState(false);
  const prevCost = React.useRef(k.cost);
  React.useEffect(() => {
    if (k.cost > prevCost.current) {
      setFlash(true);
      const t = window.setTimeout(() => setFlash(false), 400);
      prevCost.current = k.cost;
      return () => window.clearTimeout(t);
    }
    prevCost.current = k.cost;
  }, [k.cost]);

  return (
    <section className="tactile-glass flex h-full w-full flex-col rounded-2xl p-4 text-[var(--text-primary)] md:p-5" aria-label="Shift analytics">
      {/* header */}
      <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <svg viewBox="0 0 24 24" className="h-4 w-4 text-[var(--brand-primary)]" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <rect x="3" y="12" width="4" height="9" />
            <rect x="10" y="6" width="4" height="15" />
            <rect x="17" y="15" width="4" height="6" />
          </svg>
          <h2 className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">Shift Analytics</h2>
          <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">Sim {clock(simSec)}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowPdfReport(true)}
            className="frosted-pill inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/40"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <polyline points="14 2 14 8 20 8" />
              <line x1="8" y1="13" x2="16" y2="13" />
              <line x1="8" y1="17" x2="13" y2="17" />
            </svg>
            Shift Report (PDF)
          </button>
          <button
            type="button"
            onClick={() => downloadCsv(buildCsv(k, sorted, simSec))}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-3 py-1.5 text-xs font-semibold text-[var(--accent-cobalt)] transition hover:bg-blue-100/70 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1d4ed8]/40"
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" aria-hidden fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M12 3v12" />
              <polyline points="7,10 12,15 17,10" />
              <path d="M4 19h16" />
            </svg>
            Export CSV
          </button>
        </div>
      </header>

      {/* KPI strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
        <Card title="Availability" accent={availColor} foot={<Meter value={k.availability} color={availColor} />}>
          {fixed(k.availability)}
          <Unit>%</Unit>
        </Card>
        <Card
          title="MTBF"
          accent="#1d4ed8"
          foot={
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {k.failureCount === 0 ? '0 faults · Starvation excluded' : `${k.failureCount} primary failure${k.failureCount > 1 ? 's' : ''}`}
            </span>
          }
        >
          {k.failureCount === 0 ? `> ${fixed(k.mtbf)}` : fixed(k.mtbf)}
          <Unit>min</Unit>
        </Card>
        <Card title="MTTR" accent="#d97706">
          {k.failureCount === 0 ? '—' : fixed(k.mttr)}
          {k.failureCount > 0 && <Unit>min</Unit>}
        </Card>
        <Card
          title="Cost of Downtime · Live"
          accent="#dc2626"
          foot={
            <span className="flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
              <span className="h-1.5 w-1.5 rounded-full bg-[var(--state-fault)]" />
              Live
            </span>
          }
        >
          <span className={`transition-colors duration-300 ${flash ? 'text-[var(--state-fault)]' : 'text-[var(--text-primary)]'}`}>{inr(k.cost)}</span>
        </Card>
        <Card
          title="Detection Acc."
          accent="#15803d"
          foot={
            k.detection === null ? (
              <span className="font-mono text-[10px] text-[var(--text-muted)]">Awaiting 1st stop</span>
            ) : (
              <Meter value={k.detection} color="#15803d" />
            )
          }
        >
          {k.detection === null ? '—' : fixed(k.detection)}
          {k.detection !== null && <Unit>%</Unit>}
        </Card>
        <Card
          title="Cause Class. Acc."
          accent="#1e293b"
          foot={
            <div className="flex items-center justify-between gap-2">
              <div className="flex-1">
                {k.cause === null ? (
                  <span className="font-mono text-[10px] text-[var(--text-muted)]">Awaiting 1st stop</span>
                ) : (
                  <Meter value={k.cause} color="#1e293b" />
                )}
              </div>
              <span
                className={`whitespace-nowrap rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold tabular-nums ${
                  k.falseAlarms > 0 ? 'border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] text-[var(--state-warn)]' : 'border-[var(--state-run-border)] bg-[var(--state-run-bg)] text-[var(--state-run)]'
                }`}
              >
                False: {k.falseAlarms}
              </span>
            </div>
          }
        >
          {k.cause === null ? '—' : fixed(k.cause)}
          {k.cause !== null && <Unit>%</Unit>}
        </Card>
      </div>

      {/* Pareto */}
      <div className="tactile-subcard mt-4 rounded-xl p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xs font-semibold text-[var(--text-primary)]">Primary Root-Cause Pareto</h3>
            <span className="rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-muted)]">
              Cascade Excluded
            </span>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-[var(--text-muted)]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[var(--state-fault)]" /> vital few (≤80%)
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[var(--border-strong)]" /> trivial many
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3 bg-[var(--accent-cobalt)]" /> cumulative %
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-0.5 w-3 border-t border-dashed border-[var(--state-warn)]" /> 80%
            </span>
          </div>
        </div>
        <ParetoChart rows={rows} />
      </div>

      {/* Event log */}
      <div className="tactile-subcard mt-4 flex flex-1 flex-col rounded-xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-3 py-2">
          <h3 className="text-xs font-semibold text-[var(--text-primary)]">Stoppage Event Log</h3>
          <span className="font-mono text-[11px] tabular-nums text-[var(--text-muted)]">{sorted.length} events · newest first</span>
        </div>
        <div className="max-h-96 flex-1 overflow-x-auto overflow-y-auto">
          <table className="w-full border-collapse text-left text-xs tabular-nums">
            <thead className="sticky top-0 bg-[var(--bg-surface-muted)] text-[11px] font-semibold text-[var(--text-secondary)]">
              <tr>
                <th className="px-2.5 py-2">Time</th>
                <th className="px-2.5 py-2">Machine</th>
                <th className="px-2.5 py-2">Root Cause</th>
                <th className="px-2.5 py-2 text-right">Dur.</th>
                <th className="px-2.5 py-2 text-right">Cost (₹)</th>
                <th className="px-2.5 py-2">Reason</th>
                <th className="px-2.5 py-2">Sync</th>
              </tr>
            </thead>
            <tbody>
              {sorted.length === 0 && (
                <tr>
                  <td colSpan={7} className="px-3 py-6 text-center font-mono text-[var(--text-muted)]">
                    No stoppage events yet
                  </td>
                </tr>
              )}
              {sorted.map((e) => (
                <tr key={e.key} className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--diagram-fill)]">
                  <td className="px-2.5 py-2 font-mono tabular-nums text-[var(--text-muted)]">{clock(e.startSec)}</td>
                  <td className="px-2.5 py-2 font-mono font-semibold text-[var(--text-primary)]">{e.machine}</td>
                  <td className="px-2.5 py-2">
                    <div className="font-medium text-[var(--text-primary)]">{stateLabel(e.cause)}</div>
                    {e.upstream && (
                      <span className="mt-0.5 inline-flex items-center gap-1 rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--state-warn)]">
                        <svg viewBox="0 0 16 10" className="h-2 w-3" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                          <line x1="1" y1="5" x2="14" y2="5" />
                          <polyline points="10,1.5 14,5 10,8.5" />
                        </svg>
                        Secondary · Starved by {e.upstream} (No MTBF penalty)
                      </span>
                    )}
                  </td>
                  <td className="px-2.5 py-2 text-right font-mono tabular-nums text-[var(--text-primary)]">{fixed(e.durationMin, 1)} min</td>
                  <td className="px-2.5 py-2 text-right font-mono font-semibold tabular-nums text-[var(--state-warn)]">{inr(e.costInr)}</td>
                  <td className="px-2.5 py-2 font-mono text-[11px] text-[var(--text-secondary)]">{e.reason}</td>
                  <td className="px-2.5 py-2">
                    {e.synced ? (
                      <span className="inline-flex items-center gap-1 rounded border border-[var(--state-run-border)] bg-[var(--state-run-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--state-run)]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--state-run)]" /> SYNCED
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--state-warn)]">
                        <span className="h-1.5 w-1.5 rounded-full bg-[var(--state-warn)]" /> QUEUED (LittleFS)
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Printable Shift Report (PDF) Modal */}
      {showPdfReport &&
        createPortal(
          <div
            className="frosted-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
            onClick={() => setShowPdfReport(false)}
            role="presentation"
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="LinePulse Automated Shift Report"
              onClick={(e) => e.stopPropagation()}
              className="frosted-modal max-h-[90vh] w-full max-w-2xl overflow-y-auto p-6 text-slate-900"
            >
              <div className="flex items-start justify-between border-b border-slate-200 pb-3">
                <div>
                  <h3 className="text-lg font-bold text-slate-900">LinePulse Automated Shift Report</h3>
                  <p className="text-xs text-slate-500">
                    LinePulse (D3-PS04) · Sim Clock: {clock(simSec)} · Edge-Only Tx Telemetry
                  </p>
                </div>
                <div className="flex gap-2 print:hidden">
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="rounded-md bg-slate-900 px-3 py-1.5 text-xs font-bold text-white hover:bg-slate-700"
                  >
                    Print / Save PDF
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPdfReport(false)}
                    className="rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-bold text-slate-600 hover:bg-slate-100"
                  >
                    Close
                  </button>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Availability</div>
                  <div className="font-mono text-lg font-bold tabular-nums text-emerald-700">{fixed(k.availability)}%</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase text-slate-500">MTBF / MTTR</div>
                  <div className="font-mono text-sm font-bold tabular-nums text-slate-800">
                    {k.failureCount === 0 ? `>${fixed(k.mtbf)}m` : `${fixed(k.mtbf)}m`} / {k.failureCount === 0 ? '0m' : `${fixed(k.mttr)}m`}
                  </div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Downtime Cost</div>
                  <div className="font-mono text-lg font-bold tabular-nums text-rose-700">{inr(k.cost)}</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2.5">
                  <div className="text-[10px] font-bold uppercase text-slate-500">Stop Events</div>
                  <div className="font-mono text-lg font-bold tabular-nums text-slate-800">{sorted.length}</div>
                </div>
              </div>

              <div className="mt-4 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs">
                <span className="font-bold text-amber-900">Top Maintenance Action Item: </span>
                {rows.length > 0 ? (
                  <span className="text-amber-800">
                    Prioritize primary root cause <strong>{stateLabel(rows[0].cause)}</strong> ({fixed(rows[0].totalMin, 1)} min primary · {inr(rows[0].costInr)},{' '}
                    {fixed(rows[0].cumulativePct, 0)}% of primary downtime)
                    {cascadeSummary.count > 0
                      ? ` — also triggered ${fixed(cascadeSummary.totalMin, 1)} min (${inr(cascadeSummary.costInr)}) of downstream Starvation cascade.`
                      : '.'}
                  </span>
                ) : (
                  <span className="text-amber-800">Line running at nominal baseline — zero unexpected stoppages logged.</span>
                )}
              </div>

              <div className="mt-4">
                <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-slate-700">Downtime Pareto Breakdown</h4>
                <table className="w-full border-collapse text-xs tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-300 text-left text-slate-500">
                      <th className="py-1.5">Cause</th>
                      <th className="py-1.5 text-right">Events</th>
                      <th className="py-1.5 text-right">Minutes</th>
                      <th className="py-1.5 text-right">Cost (₹)</th>
                      <th className="py-1.5 text-right">Cum %</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((r) => (
                      <tr key={r.cause} className="border-t border-slate-200">
                        <td className="py-1.5 font-semibold">{stateLabel(r.cause)}</td>
                        <td className="py-1.5 text-right font-mono">{r.count}</td>
                        <td className="py-1.5 text-right font-mono">{fixed(r.totalMin, 1)}</td>
                        <td className="py-1.5 text-right font-mono">{inr(r.costInr)}</td>
                        <td className="py-1.5 text-right font-mono">{fixed(r.cumulativePct, 0)}%</td>
                      </tr>
                    ))}
                    {rows.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-3 text-center text-slate-400">
                          No stoppages recorded in this shift yet.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </section>
  );
};

export default AnalyticsPareto;
