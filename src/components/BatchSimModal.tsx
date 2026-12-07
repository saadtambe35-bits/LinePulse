import React from 'react';
import { STATE_LABELS, type BatchSimReport, type MachineState } from '../types/contracts';

export interface BatchSimModalProps {
  isOpen: boolean;
  report: BatchSimReport | null;
  onRerun: () => void;
  onClose: () => void;
}

const STATES: MachineState[] = [
  'RUNNING',
  'IDLE',
  'PLANNED_STOP',
  'POWER_LOSS',
  'JAM',
  'OVERLOAD',
  'STARVATION',
  'OPERATOR_STOP',
];

const SHORT_STATE: Record<MachineState, string> = {
  RUNNING: 'RUN',
  IDLE: 'IDLE',
  PLANNED_STOP: 'PLAN',
  POWER_LOSS: 'PWR',
  JAM: 'JAM',
  OVERLOAD: 'OVLD',
  STARVATION: 'STRV',
  OPERATOR_STOP: 'OP',
};

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

export const BatchSimModal: React.FC<BatchSimModalProps> = ({ isOpen, report, onRerun, onClose }) => {
  if (!isOpen || !report) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/35 p-3 backdrop-blur-xs"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="7-Day 21-Shift Batch Simulation Report"
        onClick={(e) => e.stopPropagation()}
        className="frosted-modal flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl text-[var(--text-primary)]"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[var(--state-run)]" />
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                7-Day Multi-Shift Batch Validation ({report.days} Days · {report.shifts} Shifts · {report.totalHours} Hours)
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[var(--text-secondary)]">
              PS-04 Mandatory Synthetic Multi-Day Evaluation across LATHE-01, PRESS-02 &amp; CONVEYOR-03
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRerun}
              className="frosted-cta-copper rounded-lg px-3 py-1.5 text-xs font-semibold transition"
            >
              Re-Run Seed
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="frosted-pill rounded-lg px-2.5 py-1.5 text-xs font-medium hover:border-[var(--state-fault-border)] hover:text-[var(--state-fault)]"
            >
              Close
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-5 overflow-y-auto p-5 text-xs">
          {/* Headline Accuracy & Benchmark Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="tactile-subcard rounded-xl border-[var(--state-run-border)] p-3">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">Event Detection Acc.</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--state-run)]">{report.detectionAccuracyPct.toFixed(1)}%</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">{report.totalStopEvents} total stops evaluated</div>
            </div>
            <div className="tactile-subcard rounded-xl border-[var(--accent-cobalt-border)] p-3">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">Cause Class. Acc.</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--accent-cobalt)]">{report.classificationAccuracyPct.toFixed(1)}%</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">False-alarm rate: {report.falseAlarmRatePct}%</div>
            </div>
            <div className="tactile-subcard rounded-xl border-[var(--state-fault-border)] p-3">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">7-Day Downtime Loss</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--state-fault)]">{inr(report.totalDowntimeCostInr)}</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">Payback on 3× pucks: {report.paybackDays} days</div>
            </div>
            <div className="tactile-subcard rounded-xl border-[var(--state-warn-border)] p-3">
              <div className="text-[11px] font-medium text-[var(--text-secondary)]">3-Node Kit Cost</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[var(--state-warn)]">{inr(report.hardwareCost3NodesInr)}</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[var(--text-muted)]">₹865/node · 5V Edge-Only Tx</div>
            </div>
          </div>

          {/* Naive vs LinePulse 7-Day Duel */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-[var(--state-fault-border)] bg-[var(--state-fault-bg)] p-3.5">
              <div className="text-[11px] font-semibold text-[var(--state-fault)]">
                Naive Single-CT Benchmark (7 Days)
              </div>
              <div className="mt-1.5 flex items-baseline gap-4 font-mono tabular-nums">
                <span className="text-lg font-bold text-[var(--text-primary)]">{report.naiveCtFalseAlarms} False Alarms</span>
                <span className="text-sm font-semibold text-[var(--state-fault)]">{report.naiveCtCauseAccuracyPct.toFixed(1)}% Cause Acc.</span>
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                Trips on motor start-up inrush spikes and mislabels downstream Starvation as generic Idle.
              </p>
            </div>

            <div className="rounded-xl border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] p-3.5">
              <div className="text-[11px] font-semibold text-[var(--accent-cobalt)]">
                LinePulse Tri-Modal FSM (7 Days)
              </div>
              <div className="mt-1.5 flex items-baseline gap-4 font-mono tabular-nums">
                <span className="text-lg font-bold text-[var(--text-primary)]">{report.pulsePuckInrushFalseAlarms} Inrush False Alarms</span>
                <span className="text-sm font-semibold text-[var(--state-run)]">{report.classificationAccuracyPct.toFixed(1)}% Cause Acc.</span>
              </div>
              <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                2s inrush gate + 3s debounce + EM/Vib/Optical fusion isolates Jams, Starvation &amp; Operator stops.
              </p>
            </div>
          </div>

          {/* Confusion Matrix (Ground Truth vs Predicted) */}
          <div className="tactile-subcard rounded-xl p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[var(--text-primary)]">
                7-Day Confusion Matrix (Ground Truth Rows vs. Predicted Columns — Seconds)
              </h3>
              <span className="font-mono text-[11px] text-[var(--text-muted)]">Diagonal = Exact Match</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] text-[var(--text-secondary)]">
                    <th className="px-2 py-1.5 text-left">Actual \ Pred</th>
                    {STATES.map((c) => (
                      <th key={c} className="px-2 py-1.5 text-right">
                        {SHORT_STATE[c]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {report.confusionMatrix.map((row) => {
                    const rowSum = STATES.reduce((s, c) => s + (row.predicted[c] ?? 0), 0) || 1;
                    return (
                      <tr key={row.actual} className="border-t border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                        <td className="px-2 py-1.5 font-semibold text-[var(--text-primary)]">{SHORT_STATE[row.actual]}</td>
                        {STATES.map((c) => {
                          const val = row.predicted[c] ?? 0;
                          const isDiag = c === row.actual;
                          const ratio = val / rowSum;
                          const bg = isDiag
                            ? 'bg-[var(--state-run-bg)] text-[var(--state-run)] font-semibold'
                            : val > 0 && ratio > 0.01
                              ? 'bg-[var(--state-warn-bg)] text-[var(--state-warn)]'
                              : val > 0
                                ? 'text-[var(--text-secondary)]'
                                : 'text-[var(--border-strong)]';
                          return (
                            <td key={c} className={`px-2 py-1.5 text-right tabular-nums ${bg}`}>
                              {val.toLocaleString('en-IN')}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Per-Machine & Pareto Summary */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <div className="tactile-subcard rounded-xl p-3.5">
              <h3 className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
                Per-Machine 7-Day Reliability (Starvation Excluded from MTBF)
              </h3>
              <table className="w-full font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-[var(--border-subtle)] text-[var(--text-muted)]">
                    <th className="py-1.5 text-left">Machine</th>
                    <th className="py-1.5 text-right">Avail %</th>
                    <th className="py-1.5 text-right">MTBF</th>
                    <th className="py-1.5 text-right">MTTR</th>
                    <th className="py-1.5 text-right">Loss (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {report.perMachine.map((pm) => (
                    <tr key={pm.id} className="border-t border-[var(--border-subtle)]">
                      <td className="py-1.5 font-semibold text-[var(--text-primary)]">{pm.id}</td>
                      <td className="py-1.5 text-right text-[var(--state-run)]">{pm.availabilityPct.toFixed(1)}%</td>
                      <td className="py-1.5 text-right text-[var(--accent-cobalt)]">{pm.mtbfMin.toFixed(0)}m</td>
                      <td className="py-1.5 text-right text-[var(--state-warn)]">{pm.mttrMin.toFixed(1)}m</td>
                      <td className="py-1.5 text-right text-[var(--state-fault)]">{inr(pm.costInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="tactile-subcard rounded-xl p-3.5">
              <h3 className="mb-2 text-xs font-semibold text-[var(--text-primary)]">
                7-Day Unplanned Downtime Pareto
              </h3>
              <div className="space-y-2">
                {report.pareto.map((p) => (
                  <div key={p.cause}>
                    <div className="flex justify-between font-mono text-[11px] tabular-nums">
                      <span className="font-medium text-[var(--text-primary)]">
                        {STATE_LABELS[p.cause]} ({p.count}×)
                      </span>
                      <span className="text-[var(--text-secondary)]">
                        {p.totalMin.toFixed(0)} min · <span className="text-[var(--state-warn)]">{inr(p.costInr)}</span> · {p.cumulativePct}% cum
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[var(--bg-surface-muted)]">
                      <div
                        className="h-full rounded-full bg-[var(--state-fault)]"
                        style={{ width: `${Math.min(100, (p.totalMin / Math.max(1, report.pareto[0]?.totalMin ?? 1)) * 100)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default BatchSimModal;
