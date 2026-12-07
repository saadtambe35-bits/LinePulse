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
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2A2E]/25 p-3 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="7-Day 21-Shift Batch Simulation Report"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-white/85 bg-white/85 text-[#0F2A2E] backdrop-blur-xl shadow-[0_24px_60px_-15px_rgba(15,42,46,0.18)]"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-teal-900/10 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#10B981]" />
              <h2 className="text-sm font-semibold text-[#0F2A2E]">
                7-Day Multi-Shift Batch Validation ({report.days} Days · {report.shifts} Shifts · {report.totalHours} Hours)
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-[#46666D]">
              PS-04 Mandatory Synthetic Multi-Day Evaluation across LATHE-01, PRESS-02 &amp; CONVEYOR-03
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRerun}
              className="rounded-lg border border-sky-600/30 bg-sky-500/10 px-3 py-1.5 text-xs font-semibold text-[#0284C7] transition hover:bg-sky-500/20"
            >
              Re-Run Seed
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg border border-teal-900/15 bg-white/75 px-2.5 py-1.5 text-xs font-medium text-[#46666D] hover:border-rose-400/50 hover:text-rose-700"
            >
              Close
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-5 overflow-y-auto p-5 text-xs">
          {/* Headline Accuracy & Benchmark Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="tactile-subcard rounded-xl border-teal-500/25 p-3">
              <div className="text-[11px] font-medium text-[#46666D]">Event Detection Acc.</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0D9488]">{report.detectionAccuracyPct.toFixed(1)}%</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#46666D]">{report.totalStopEvents} total stops evaluated</div>
            </div>
            <div className="tactile-subcard rounded-xl border-sky-500/25 p-3">
              <div className="text-[11px] font-medium text-[#46666D]">Cause Class. Acc.</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-[#0284C7]">{report.classificationAccuracyPct.toFixed(1)}%</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#46666D]">False-alarm rate: {report.falseAlarmRatePct}%</div>
            </div>
            <div className="tactile-subcard rounded-xl border-rose-500/25 p-3">
              <div className="text-[11px] font-medium text-[#46666D]">7-Day Downtime Loss</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-rose-700">{inr(report.totalDowntimeCostInr)}</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#46666D]">Payback on 3× pucks: {report.paybackDays} days</div>
            </div>
            <div className="tactile-subcard rounded-xl border-amber-500/25 p-3">
              <div className="text-[11px] font-medium text-[#46666D]">3-Node Kit Cost</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700">{inr(report.hardwareCost3NodesInr)}</div>
              <div className="mt-1 font-mono text-[11px] tabular-nums text-[#46666D]">₹865/node · 5V Edge-Only Tx</div>
            </div>
          </div>

          {/* Naive vs LinePulse 7-Day Duel */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-rose-400/30 bg-rose-50/75 p-3.5">
              <div className="text-[11px] font-semibold text-rose-800">
                Naive Single-CT Benchmark (7 Days)
              </div>
              <div className="mt-1.5 flex items-baseline gap-4 font-mono tabular-nums">
                <span className="text-lg font-bold text-rose-900">{report.naiveCtFalseAlarms} False Alarms</span>
                <span className="text-sm font-semibold text-rose-700">{report.naiveCtCauseAccuracyPct.toFixed(1)}% Cause Acc.</span>
              </div>
              <p className="mt-1 text-[11px] text-rose-900/75">
                Trips on motor start-up inrush spikes and mislabels downstream Starvation as generic Idle.
              </p>
            </div>

            <div className="rounded-xl border border-teal-500/30 bg-teal-50/75 p-3.5">
              <div className="text-[11px] font-semibold text-[#0D9488]">
                LinePulse Tri-Modal FSM (7 Days)
              </div>
              <div className="mt-1.5 flex items-baseline gap-4 font-mono tabular-nums">
                <span className="text-lg font-bold text-[#0F2A2E]">{report.pulsePuckInrushFalseAlarms} Inrush False Alarms</span>
                <span className="text-sm font-semibold text-[#0D9488]">{report.classificationAccuracyPct.toFixed(1)}% Cause Acc.</span>
              </div>
              <p className="mt-1 text-[11px] text-[#46666D]">
                2s inrush gate + 3s debounce + EM/Vib/Optical fusion isolates Jams, Starvation &amp; Operator stops.
              </p>
            </div>
          </div>

          {/* Confusion Matrix (Ground Truth vs Predicted) */}
          <div className="tactile-subcard rounded-xl p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-[#0F2A2E]">
                7-Day Confusion Matrix (Ground Truth Rows vs. Predicted Columns — Seconds)
              </h3>
              <span className="font-mono text-[11px] text-[#46666D]">Diagonal = Exact Match</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-teal-900/10 text-[#46666D]">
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
                      <tr key={row.actual} className="border-t border-teal-900/8">
                        <td className="px-2 py-1.5 font-semibold text-[#0F2A2E]">{SHORT_STATE[row.actual]}</td>
                        {STATES.map((c) => {
                          const val = row.predicted[c] ?? 0;
                          const isDiag = c === row.actual;
                          const ratio = val / rowSum;
                          const bg = isDiag
                            ? 'bg-teal-500/15 text-[#0D9488] font-semibold'
                            : val > 0 && ratio > 0.01
                              ? 'bg-amber-500/15 text-amber-800'
                              : val > 0
                                ? 'text-[#46666D]'
                                : 'text-slate-400';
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
              <h3 className="mb-2 text-xs font-semibold text-[#0F2A2E]">
                Per-Machine 7-Day Reliability (Starvation Excluded from MTBF)
              </h3>
              <table className="w-full font-mono text-[11px] tabular-nums">
                <thead>
                  <tr className="border-b border-teal-900/10 text-[#46666D]">
                    <th className="py-1.5 text-left">Machine</th>
                    <th className="py-1.5 text-right">Avail %</th>
                    <th className="py-1.5 text-right">MTBF</th>
                    <th className="py-1.5 text-right">MTTR</th>
                    <th className="py-1.5 text-right">Loss (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {report.perMachine.map((pm) => (
                    <tr key={pm.id} className="border-t border-teal-900/8">
                      <td className="py-1.5 font-semibold text-[#0F2A2E]">{pm.id}</td>
                      <td className="py-1.5 text-right text-[#0D9488]">{pm.availabilityPct.toFixed(1)}%</td>
                      <td className="py-1.5 text-right text-[#0284C7]">{pm.mtbfMin.toFixed(0)}m</td>
                      <td className="py-1.5 text-right text-amber-700">{pm.mttrMin.toFixed(1)}m</td>
                      <td className="py-1.5 text-right text-rose-700">{inr(pm.costInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="tactile-subcard rounded-xl p-3.5">
              <h3 className="mb-2 text-xs font-semibold text-[#0F2A2E]">
                7-Day Unplanned Downtime Pareto
              </h3>
              <div className="space-y-2">
                {report.pareto.map((p) => (
                  <div key={p.cause}>
                    <div className="flex justify-between font-mono text-[11px] tabular-nums">
                      <span className="font-medium text-[#0F2A2E]">
                        {STATE_LABELS[p.cause]} ({p.count}×)
                      </span>
                      <span className="text-[#46666D]">
                        {p.totalMin.toFixed(0)} min · <span className="text-amber-700">{inr(p.costInr)}</span> · {p.cumulativePct}% cum
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-teal-900/10">
                      <div
                        className="h-full rounded-full bg-rose-500/80"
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
