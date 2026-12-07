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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/85 p-3 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="7-Day 21-Shift Batch Simulation Report"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-emerald-400" />
              <h2 className="font-mono text-sm font-bold uppercase tracking-wider text-slate-100">
                7-Day Multi-Shift Batch Validation ({report.days} Days · {report.shifts} Shifts · {report.totalHours} Hours)
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-400">
              PS-04 Mandatory Synthetic Multi-Day Evaluation across LATHE-01, PRESS-02 &amp; CONVEYOR-03
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onRerun}
              className="rounded-md border border-cyan-500/50 bg-cyan-500/10 px-3 py-1.5 font-mono text-xs font-bold text-cyan-300 transition hover:bg-cyan-500/20"
            >
              Re-Run Seed
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="rounded-md border border-slate-700 px-2.5 py-1.5 text-xs font-bold text-slate-300 hover:border-rose-400 hover:text-rose-300"
            >
              Close
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-5 overflow-y-auto p-5 text-xs">
          {/* Headline Accuracy & Benchmark Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-xl border border-emerald-500/40 bg-slate-950 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Event Detection Acc.</div>
              <div className="mt-1 font-mono text-2xl font-bold text-emerald-300">{report.detectionAccuracyPct.toFixed(1)}%</div>
              <div className="mt-1 font-mono text-[10px] text-slate-500">{report.totalStopEvents} total stops evaluated</div>
            </div>
            <div className="rounded-xl border border-cyan-500/40 bg-slate-950 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Cause Class. Acc.</div>
              <div className="mt-1 font-mono text-2xl font-bold text-cyan-300">{report.classificationAccuracyPct.toFixed(1)}%</div>
              <div className="mt-1 font-mono text-[10px] text-slate-500">False-alarm rate: {report.falseAlarmRatePct}%</div>
            </div>
            <div className="rounded-xl border border-rose-500/40 bg-slate-950 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">7-Day Downtime Loss</div>
              <div className="mt-1 font-mono text-2xl font-bold text-rose-300">{inr(report.totalDowntimeCostInr)}</div>
              <div className="mt-1 font-mono text-[10px] text-slate-500">Payback on 3× pucks: {report.paybackDays} days</div>
            </div>
            <div className="rounded-xl border border-amber-500/40 bg-slate-950 p-3">
              <div className="text-[10px] font-bold uppercase tracking-widest text-slate-400">3-Node Kit Cost</div>
              <div className="mt-1 font-mono text-2xl font-bold text-amber-300">{inr(report.hardwareCost3NodesInr)}</div>
              <div className="mt-1 font-mono text-[10px] text-slate-500">₹865/puck · 5V Edge-Only Tx</div>
            </div>
          </div>

          {/* Naive vs PULSE-PUCK 7-Day Duel */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="rounded-xl border border-rose-500/40 bg-rose-950/20 p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-widest text-rose-300">
                Naive Single-CT Benchmark (7 Days)
              </div>
              <div className="mt-1.5 flex items-baseline gap-4 font-mono">
                <span className="text-lg font-bold text-rose-200">{report.naiveCtFalseAlarms} False Alarms</span>
                <span className="text-sm font-semibold text-rose-300/80">{report.naiveCtCauseAccuracyPct.toFixed(1)}% Cause Acc.</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Trips on motor start-up inrush spikes and mislabels downstream Starvation as generic Idle.
              </p>
            </div>

            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/20 p-3.5">
              <div className="text-[10px] font-bold uppercase tracking-widest text-emerald-300">
                LinePulse Tri-Modal FSM (7 Days)
              </div>
              <div className="mt-1.5 flex items-baseline gap-4 font-mono">
                <span className="text-lg font-bold text-emerald-200">{report.pulsePuckInrushFalseAlarms} Inrush False Alarms</span>
                <span className="text-sm font-semibold text-emerald-300/80">{report.classificationAccuracyPct.toFixed(1)}% Cause Acc.</span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                2s inrush gate + 3s debounce + EM/Vib/Optical fusion isolates Jams, Starvation &amp; Operator stops.
              </p>
            </div>
          </div>

          {/* Confusion Matrix (Ground Truth vs Predicted) */}
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5">
            <div className="mb-2 flex items-center justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-widest text-slate-200">
                7-Day Confusion Matrix (Ground Truth Rows vs. Predicted Columns — Seconds)
              </h3>
              <span className="font-mono text-[10px] text-slate-500">Diagonal = Exact Match</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full border-collapse font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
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
                      <tr key={row.actual} className="border-t border-slate-800/70">
                        <td className="px-2 py-1.5 font-bold text-slate-200">{SHORT_STATE[row.actual]}</td>
                        {STATES.map((c) => {
                          const val = row.predicted[c] ?? 0;
                          const isDiag = c === row.actual;
                          const ratio = val / rowSum;
                          const bg = isDiag
                            ? 'bg-emerald-500/20 text-emerald-200 font-bold'
                            : val > 0 && ratio > 0.01
                              ? 'bg-amber-500/15 text-amber-300'
                              : val > 0
                                ? 'text-slate-400'
                                : 'text-slate-700';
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
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5">
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-widest text-slate-200">
                Per-Machine 7-Day Reliability (Starvation Excluded from MTBF)
              </h3>
              <table className="w-full font-mono text-[11px]">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-1.5 text-left">Machine</th>
                    <th className="py-1.5 text-right">Avail %</th>
                    <th className="py-1.5 text-right">MTBF</th>
                    <th className="py-1.5 text-right">MTTR</th>
                    <th className="py-1.5 text-right">Loss (₹)</th>
                  </tr>
                </thead>
                <tbody>
                  {report.perMachine.map((pm) => (
                    <tr key={pm.id} className="border-t border-slate-800/70">
                      <td className="py-1.5 font-bold text-slate-200">{pm.id}</td>
                      <td className="py-1.5 text-right text-emerald-300">{pm.availabilityPct.toFixed(1)}%</td>
                      <td className="py-1.5 text-right text-cyan-300">{pm.mtbfMin.toFixed(0)}m</td>
                      <td className="py-1.5 text-right text-amber-300">{pm.mttrMin.toFixed(1)}m</td>
                      <td className="py-1.5 text-right text-rose-300">{inr(pm.costInr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-950 p-3.5">
              <h3 className="mb-2 text-[11px] font-bold uppercase tracking-widest text-slate-200">
                7-Day Unplanned Downtime Pareto
              </h3>
              <div className="space-y-2">
                {report.pareto.map((p) => (
                  <div key={p.cause}>
                    <div className="flex justify-between font-mono text-[11px]">
                      <span className="text-slate-200">
                        {STATE_LABELS[p.cause]} ({p.count}×)
                      </span>
                      <span className="text-slate-400">
                        {p.totalMin.toFixed(0)} min · <span className="text-amber-300">{inr(p.costInr)}</span> · {p.cumulativePct}% cum
                      </span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-rose-400"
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
