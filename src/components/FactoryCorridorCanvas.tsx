import React, { useState } from 'react';
import { STATE_LABELS, type MachineId, type MachineSnapshot, type MachineState } from '../types/contracts';
import { Factory3DViewport } from './Factory3DViewport';

export interface TimelineSegment {
  state: MachineState;
  startSec: number;
  endSec: number;
}

export interface FactoryCorridorCanvasProps {
  machines: MachineSnapshot[];
  selectedMachineId: MachineId;
  simSec: number;
  isPaused: boolean;
  timeline: Record<MachineId, TimelineSegment[]>;
  legacyFalseAlarms: number;
  inrushSuppressedCount: number;
  falseAlarmCount?: number;
  onSelectMachine: (id: MachineId) => void;
}

const STATE_HEX: Record<MachineState, string> = {
  RUNNING: '#15803d',
  IDLE: '#64748b',
  PLANNED_STOP: '#64748b',
  POWER_LOSS: '#dc2626',
  JAM: '#dc2626',
  OVERLOAD: '#d97706',
  STARVATION: '#d97706',
  OPERATOR_STOP: '#d97706',
};

function fmtClock(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const x = s % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}`;
}

export const FactoryCorridorCanvas: React.FC<FactoryCorridorCanvasProps> = ({
  machines,
  selectedMachineId,
  simSec,
  isPaused,
  timeline,
  legacyFalseAlarms,
  inrushSuppressedCount,
  falseAlarmCount = 0,
  onSelectMachine,
}) => {
  const [xrayMode, setXrayMode] = useState<boolean>(true);

  const anyInrush = machines.some((m) => m.inrushInhibitActive);
  const starvationVictim = machines.find((m) => m.detectedState === 'STARVATION');
  const upstreamFault = machines.find(
    (m) => m.detectedState === 'JAM' || m.detectedState === 'OVERLOAD' || m.detectedState === 'POWER_LOSS',
  );

  const maxTimelineWindow = Math.max(60, simSec);

  return (
    <section
      aria-label="Animated Factory Corridor Digital Twin"
      className="tactile-glass rounded-2xl p-4 md:p-5"
    >
      {/* Top Canvas Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="dot-pulse-run h-2.5 w-2.5 rounded-full bg-[var(--state-run)]" />
          <h2 className="text-xs font-semibold tracking-wide text-[var(--text-primary)]">
            Live Factory Floor Digital Twin — 3D Zero-Wire Shop-Floor Simulation
          </h2>
          <span className="rounded-md border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--accent-cobalt)]">
            T+{fmtClock(simSec)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setXrayMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              xrayMode
                ? 'border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] text-[var(--accent-cobalt)]'
                : 'frosted-pill'
            }`}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
            </svg>
            X-Ray Sensors: {xrayMode ? 'ON' : 'OFF'}
          </button>
          <span className="text-[11px] text-[var(--text-muted)]">Click any 3D machine to inspect waveforms</span>
        </div>
      </div>

      {/* Interactive 3D Factory Corridor */}
      <Factory3DViewport
        machines={machines}
        selectedMachineId={selectedMachineId}
        isPaused={isPaused}
        xrayMode={xrayMode}
        onSelectMachine={onSelectMachine}
      />

      {/* Legacy Sensor vs. LinePulse Duel Strip */}
      <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
        <div className="flex items-center justify-between rounded-xl border border-[var(--state-fault-border)] bg-[var(--state-fault-bg)] px-3.5 py-2.5">
          <div>
            <div className="text-[11px] font-semibold text-[var(--state-fault)]">
              Legacy Single-CT Threshold (Naive)
            </div>
            <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {anyInrush
                ? 'Tripping FALSE OVERLOAD on motor start-up inrush!'
                : starvationVictim
                  ? `Reports "${starvationVictim.id}: IDLE" (misses upstream cause)`
                  : 'No 2s inrush inhibit — treats every start spike as fault'}
            </div>
          </div>
          <span className="shrink-0 rounded-md border border-[var(--state-fault-border)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-[var(--state-fault)]">
            False Alarms: {legacyFalseAlarms}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-[var(--accent-cobalt-border)] bg-[var(--accent-cobalt-soft)] px-3.5 py-2.5">
          <div>
            <div className="text-[11px] font-semibold text-[var(--accent-cobalt)]">
              LinePulse Tri-Modal FSM (Ours)
            </div>
            <div className="mt-0.5 text-xs text-[var(--text-secondary)]">
              {anyInrush
                ? 'Start-up inrush inhibited cleanly (2s gate active)'
                : starvationVictim && upstreamFault
                  ? `Root Cause Linked: ${upstreamFault.id} → ${starvationVictim.id}`
                  : 'EM + Vibro-Acoustic + Optical Lamp fused with 3s debounce'}
            </div>
          </div>
          <span className="shrink-0 rounded-md border border-[var(--accent-cobalt-border)] bg-[var(--bg-surface)] px-2.5 py-1 font-mono text-xs font-semibold tabular-nums text-[var(--accent-cobalt)]">
            Inrush Blocked: {inrushSuppressedCount} · {falseAlarmCount} False
          </span>
        </div>
      </div>

      {/* Shift Timeline Gantt Ribbon */}
      <div className="tactile-subcard mt-3 rounded-xl p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] font-semibold text-[var(--text-primary)]">
            Shift State Timeline Ribbon (Live Dispatch Bar)
          </span>
          <div className="flex flex-wrap gap-3 font-mono text-[11px] text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[var(--state-run)]" /> Run
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[var(--state-fault)]" /> Jam/Power
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[var(--state-warn)]" /> Overload/Starve
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-[var(--state-planned)]" /> Idle/Planned
            </span>
          </div>
        </div>

        <div className="space-y-1.5">
          {machines.map((m) => {
            const segs = timeline[m.id] ?? [];
            return (
              <div key={m.id} className="flex items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => onSelectMachine(m.id)}
                  className={`w-24 shrink-0 text-left font-mono text-[11px] font-semibold transition ${
                    m.id === selectedMachineId ? 'text-[var(--accent-cobalt)]' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {m.id}
                </button>
                <div className="relative flex h-3.5 flex-1 overflow-hidden rounded bg-[var(--bg-surface-muted)]">
                  {segs.map((seg, idx) => {
                    const widthPct = Math.max(0.4, ((seg.endSec - seg.startSec) / maxTimelineWindow) * 100);
                    return (
                      <div
                        key={`${seg.startSec}-${idx}`}
                        title={`${m.id} · ${STATE_LABELS[seg.state]} (${fmtClock(seg.startSec)} → ${fmtClock(seg.endSec)})`}
                        style={{ width: `${widthPct}%`, backgroundColor: STATE_HEX[seg.state] }}
                        className="h-full transition-[width] duration-200"
                      />
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default FactoryCorridorCanvas;
