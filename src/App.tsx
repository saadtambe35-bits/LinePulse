import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  STATE_LABELS,
  type BatchSimReport,
  type FaultScenario,
  type MachineId,
  type MachineSnapshot,
  type OperatorReasonCode,
} from './types/contracts';
import {
  computeShiftKpis,
  createInitialEngineState,
  recalibrateMachine,
  stepSimulation,
  toggleWifi,
  triggerDoubleTapReason,
  triggerScenario,
  type EngineState,
} from './engine/classifierFsm';
import { runSevenDayBatchSim } from './engine/batchSimRunner';
import { JudgeControlBar } from './components/JudgeControlBar';
import { FactoryCorridorCanvas, type TimelineSegment } from './components/FactoryCorridorCanvas';
import { ShopFloorTwin } from './components/ShopFloorTwin';
import { LiveOscilloscope } from './components/LiveOscilloscope';
import { AnalyticsPareto } from './components/AnalyticsPareto';
import { BomAndArchitectureModal } from './components/BomAndArchitectureModal';
import { BatchSimModal } from './components/BatchSimModal';

interface SimBundle {
  engine: EngineState;
  timeline: Record<MachineId, TimelineSegment[]>;
  legacyFalseAlarms: number;
  inrushSuppressedCount: number;
}

interface WebhookToast {
  id: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
}

function appendTimeline(
  prevTimeline: Record<MachineId, TimelineSegment[]>,
  machines: MachineSnapshot[],
  prevSec: number,
  nextSec: number,
): Record<MachineId, TimelineSegment[]> {
  const next: Record<MachineId, TimelineSegment[]> = {
    'LATHE-01': [...prevTimeline['LATHE-01']],
    'PRESS-02': [...prevTimeline['PRESS-02']],
    'CONVEYOR-03': [...prevTimeline['CONVEYOR-03']],
  };

  for (const m of machines) {
    const segs = next[m.id];
    const last = segs[segs.length - 1];
    if (last && last.state === m.detectedState) {
      segs[segs.length - 1] = { ...last, endSec: nextSec };
    } else {
      segs.push({ state: m.detectedState, startSec: prevSec, endSec: nextSec });
    }
    if (segs.length > 240) segs.shift();
  }
  return next;
}

function advanceBundle(prev: SimBundle, steps: number): SimBundle {
  let eng = prev.engine;
  let tl = prev.timeline;
  let legacyFA = prev.legacyFalseAlarms;
  let suppressed = prev.inrushSuppressedCount;

  for (let i = 0; i < steps; i++) {
    const prevSec = eng.simSec;
    const prevInrush = new Map(eng.machines.map((m) => [m.id, m.inrushInhibitActive]));
    eng = stepSimulation(eng, 1);
    tl = appendTimeline(tl, eng.machines, prevSec, eng.simSec);

    for (const m of eng.machines) {
      const wasInrush = prevInrush.get(m.id) ?? false;
      if (!wasInrush && m.inrushInhibitActive) {
        suppressed += 1;
        legacyFA += 1;
      } else if (
        m.groundTruthState === 'RUNNING' &&
        m.currentSample.emFluxNorm > m.baseline.runEmFlux * 1.35 &&
        !m.inrushInhibitActive
      ) {
        legacyFA += 1;
      }
    }
  }

  return {
    engine: eng,
    timeline: tl,
    legacyFalseAlarms: legacyFA,
    inrushSuppressedCount: suppressed,
  };
}

function createWarmedBundle(): SimBundle {
  const initial = createInitialEngineState();
  let bundle: SimBundle = {
    engine: initial,
    timeline: {
      'LATHE-01': [{ state: 'RUNNING', startSec: 0, endSec: 0 }],
      'PRESS-02': [{ state: 'RUNNING', startSec: 0, endSec: 0 }],
      'CONVEYOR-03': [{ state: 'RUNNING', startSec: 0, endSec: 0 }],
    },
    legacyFalseAlarms: 0,
    inrushSuppressedCount: 0,
  };
  bundle = advanceBundle(bundle, 24);
  return bundle;
}

export function App(): React.ReactElement {
  const [bundle, setBundle] = useState<SimBundle>(() => createWarmedBundle());
  const [selectedMachineId, setSelectedMachineId] = useState<MachineId>('LATHE-01');
  const [simSpeed, setSimSpeed] = useState<1 | 5 | 20>(1);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [isSystemModalOpen, setIsSystemModalOpen] = useState<boolean>(false);
  const [isBatchModalOpen, setIsBatchModalOpen] = useState<boolean>(false);
  const [batchReport, setBatchReport] = useState<BatchSimReport | null>(null);
  const [batchSeed, setBatchSeed] = useState<number>(2027);
  const [webhookToast, setWebhookToast] = useState<WebhookToast | null>(null);
  const [showWebhookPayload, setShowWebhookPayload] = useState<boolean>(false);
  const [replayingCount, setReplayingCount] = useState<number>(0);
  const [autoDemoActive, setAutoDemoActive] = useState<boolean>(false);
  const [autoDemoLabel, setAutoDemoLabel] = useState<string>('');
  const alertedEventsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (isPaused) return;
    const effectiveSpeed = autoDemoActive ? 10 : simSpeed;
    const intervalMs = effectiveSpeed === 20 ? 150 : effectiveSpeed === 10 ? 200 : effectiveSpeed === 5 ? 300 : 1000;
    const stepsPerTick = effectiveSpeed === 20 ? 3 : effectiveSpeed === 10 ? 2 : effectiveSpeed === 5 ? 2 : 1;

    const timer = window.setInterval(() => {
      setBundle((prev) => advanceBundle(prev, stepsPerTick));
    }, intervalMs);

    return () => window.clearInterval(timer);
  }, [isPaused, simSpeed, autoDemoActive]);

  const { engine } = bundle;
  const kpis = useMemo(() => computeShiftKpis(engine), [engine]);

  // Trigger simulated WhatsApp / MES webhook alert when unexpected downtime exceeds 15 seconds
  useEffect(() => {
    for (const ev of engine.events) {
      if (!ev.isPlanned && ev.durationSec >= 15 && !alertedEventsRef.current.has(ev.id)) {
        alertedEventsRef.current.add(ev.id);
        setShowWebhookPayload(false);
        setWebhookToast({
          id: ev.id,
          title: 'Alert Dispatched → Plant WhatsApp / MES Webhook',
          body: `${ev.machineId} · ${STATE_LABELS[ev.cause]} persisted >15s · Loss ₹${Math.round(ev.costInr)}`,
          payload: {
            event_id: ev.id,
            machine_id: ev.machineId,
            cause: ev.cause,
            confidence: ev.confidence,
            duration_sec: ev.durationSec,
            lost_inr: Math.round(ev.costInr),
            upstream_root_cause: ev.linkedUpstreamMachine ?? null,
            synced: ev.synced,
            action:
              ev.cause === 'JAM'
                ? 'Clear spindle/die obstruction & inspect drive belt'
                : ev.cause === 'OVERLOAD'
                  ? 'Reduce feed load & verify bearing thermal drift'
                  : ev.cause === 'POWER_LOSS'
                    ? 'Inspect 440V feeder breaker & switchgear'
                    : 'Dispatch line supervisor for station restart',
          },
        });
        break;
      }
    }
  }, [engine.events]);

  useEffect(() => {
    if (!webhookToast || showWebhookPayload) return;
    const t = window.setTimeout(() => setWebhookToast(null), 4000);
    return () => window.clearTimeout(t);
  }, [webhookToast, showWebhookPayload]);

  useEffect(() => {
    if (replayingCount <= 0) return;
    const t = window.setTimeout(() => setReplayingCount(0), 2600);
    return () => window.clearTimeout(t);
  }, [replayingCount]);

  // 1-Click 30s Guided Auto-Demo choreography for judges
  useEffect(() => {
    if (!autoDemoActive) return;
    setIsPaused(false);
    const timers: number[] = [];
    const at = (ms: number, fn: () => void) => {
      timers.push(window.setTimeout(fn, ms));
    };

    at(0, () => {
      setSelectedMachineId('LATHE-01');
      setAutoDemoLabel('Step 1/7 · Injecting Mechanical Jam on LATHE-01');
      setBundle((prev) => ({ ...prev, engine: triggerScenario(prev.engine, 'JAM', 'LATHE-01', 60) }));
    });
    at(4000, () => {
      setAutoDemoLabel('Step 2/7 · Upstream-to-Downstream Starvation Cascade');
      setBundle((prev) => ({
        ...prev,
        engine: triggerScenario(prev.engine, 'STARVATION_CASCADE', 'LATHE-01', 60),
      }));
    });
    at(8500, () => {
      setSelectedMachineId('CONVEYOR-03');
      setAutoDemoLabel('Step 3/7 · Motor Overload on CONVEYOR-03');
      setBundle((prev) => ({
        ...prev,
        engine: triggerScenario(prev.engine, 'OVERLOAD', 'CONVEYOR-03', 60),
      }));
    });
    at(13000, () => {
      setSelectedMachineId('PRESS-02');
      setAutoDemoLabel('Step 4/7 · Dropping Wi-Fi + 440V Power Cut (LittleFS Buffering)');
      setBundle((prev) => {
        const offlineEng = prev.engine.wifiOnline ? toggleWifi(prev.engine) : prev.engine;
        return { ...prev, engine: triggerScenario(offlineEng, 'POWER_LOSS', 'PRESS-02', 60) };
      });
    });
    at(17500, () => {
      setAutoDemoLabel('Step 5/7 · Restoring Wi-Fi & Replaying LittleFS Buffer');
      setBundle((prev) => {
        const q = prev.engine.machines.reduce((s, m) => s + (m.bufferedEventCount ?? 0), 0);
        if (q > 0) setReplayingCount(q);
        return { ...prev, engine: prev.engine.wifiOnline ? prev.engine : toggleWifi(prev.engine) };
      });
    });
    at(20500, () => {
      setSelectedMachineId('CONVEYOR-03');
      setAutoDemoLabel('Step 6/7 · Operator Stop on CONVEYOR-03');
      setBundle((prev) => ({
        ...prev,
        engine: triggerScenario(prev.engine, 'OPERATOR_STOP', 'CONVEYOR-03', 60),
      }));
    });
    at(24500, () => {
      setSelectedMachineId('LATHE-01');
      setAutoDemoLabel('Step 7/7 · Planned Stop + Double-Tap Tool Change Attribution');
      setBundle((prev) => ({
        ...prev,
        engine: triggerScenario(prev.engine, 'OPERATOR_STOP', 'LATHE-01', 60),
      }));
    });
    at(26500, () => {
      setBundle((prev) => ({
        ...prev,
        engine: triggerDoubleTapReason(prev.engine, 'LATHE-01', 'TOOL_CHANGE'),
      }));
    });
    at(28800, () => {
      setAutoDemoLabel('Guided Demo Complete — Returning to Normal Run');
      setBundle((prev) => ({
        ...prev,
        engine: triggerScenario(prev.engine, 'NORMAL', 'LATHE-01', 0),
      }));
    });
    at(30000, () => {
      setAutoDemoActive(false);
      setAutoDemoLabel('');
    });

    return () => {
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [autoDemoActive]);

  const selectedMachine = useMemo(
    () => engine.machines.find((m) => m.id === selectedMachineId) ?? engine.machines[0],
    [engine.machines, selectedMachineId],
  );

  const totalBufferedCount = useMemo(
    () => engine.machines.reduce((sum, m) => sum + (m.bufferedEventCount ?? 0), 0),
    [engine.machines],
  );

  const handleTriggerScenario = (scenario: FaultScenario) => {
    setAutoDemoActive(false);
    setAutoDemoLabel('');
    // Give faults a 75s window so judges can observe >15s webhook triggers cleanly
    const dur = scenario === 'NORMAL' ? 0 : 75;
    setBundle((prev) => ({
      ...prev,
      engine: triggerScenario(prev.engine, scenario, selectedMachineId, dur),
    }));
  };

  const handleDoubleTap = (id: MachineId, reason: OperatorReasonCode) => {
    setBundle((prev) => ({
      ...prev,
      engine: triggerDoubleTapReason(prev.engine, id, reason),
    }));
  };

  const handleRecalibrate = (id: MachineId) => {
    setBundle((prev) => ({
      ...prev,
      engine: recalibrateMachine(prev.engine, id),
    }));
  };

  const handleToggleWifi = () => {
    setBundle((prev) => {
      if (!prev.engine.wifiOnline) {
        const queued = prev.engine.machines.reduce((s, m) => s + (m.bufferedEventCount ?? 0), 0);
        if (queued > 0) setReplayingCount(queued);
      }
      return {
        ...prev,
        engine: toggleWifi(prev.engine),
      };
    });
  };

  const handleOpenBatchSim = () => {
    const report = runSevenDayBatchSim(batchSeed);
    setBatchReport(report);
    setIsBatchModalOpen(true);
  };

  const handleRerunBatch = () => {
    const nextSeed = batchSeed + 1;
    setBatchSeed(nextSeed);
    setBatchReport(runSevenDayBatchSim(nextSeed));
  };

  const handleReset = () => {
    setAutoDemoActive(false);
    setAutoDemoLabel('');
    setReplayingCount(0);
    alertedEventsRef.current.clear();
    setWebhookToast(null);
    setShowWebhookPayload(false);
    setBundle(createWarmedBundle());
    setIsPaused(false);
  };

  return (
    <div className="shopfloor-canvas min-h-screen text-[var(--text-primary)] flex flex-col">
      <JudgeControlBar
        activeScenario={engine.activeScenario}
        simSpeed={simSpeed}
        isPaused={isPaused}
        wifiOnline={engine.wifiOnline}
        bufferedCount={totalBufferedCount}
        replayingCount={replayingCount}
        autoDemoActive={autoDemoActive}
        autoDemoLabel={autoDemoLabel}
        onTriggerScenario={handleTriggerScenario}
        onChangeSpeed={setSimSpeed}
        onTogglePause={() => setIsPaused((p) => !p)}
        onToggleWifi={handleToggleWifi}
        onToggleAutoDemo={() => {
          setAutoDemoLabel('');
          setAutoDemoActive((v) => !v);
        }}
        onOpenBatchSim={handleOpenBatchSim}
        onOpenSystemModal={() => setIsSystemModalOpen(true)}
        onReset={handleReset}
      />

      <main className="mx-auto w-full max-w-[1440px] flex-1 space-y-6 px-4 py-6 sm:px-6">
        <FactoryCorridorCanvas
          machines={engine.machines}
          selectedMachineId={selectedMachineId}
          simSec={engine.simSec}
          isPaused={isPaused}
          timeline={bundle.timeline}
          legacyFalseAlarms={bundle.legacyFalseAlarms}
          inrushSuppressedCount={bundle.inrushSuppressedCount}
          falseAlarmCount={kpis.falseAlarmCount}
          onSelectMachine={setSelectedMachineId}
        />

        <ShopFloorTwin
          machines={engine.machines}
          selectedMachineId={selectedMachineId}
          onSelectMachine={setSelectedMachineId}
          onDoubleTapPuck={handleDoubleTap}
          onRecalibrate={handleRecalibrate}
        />

        <div className="grid grid-cols-1 gap-6 xl:grid-cols-12 xl:items-stretch">
          <div className="flex xl:col-span-6">
            <LiveOscilloscope machine={selectedMachine} />
          </div>
          <div className="flex xl:col-span-6">
            <AnalyticsPareto kpis={kpis} events={engine.events} simSec={engine.simSec} />
          </div>
        </div>
      </main>

      <footer className="border-t border-white/80 bg-white/70 backdrop-blur-md px-6 py-3 text-xs text-[var(--text-secondary)]">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-[var(--text-primary)]">
            LinePulse · Zero-Wire Machine Stethoscope Digital Twin (D3-PS04)
          </span>
          <span className="font-mono tabular-nums text-[var(--text-muted)]">
            Edge-Only Tx · Stray EM Flux + Opt. SCT-013 CT · LittleFS Offline Buffering
          </span>
        </div>
      </footer>

      <BomAndArchitectureModal
        isOpen={isSystemModalOpen}
        liveDowntimeCostInr={kpis.totalCostInr}
        simSec={engine.simSec}
        selectedMachine={selectedMachine}
        onClose={() => setIsSystemModalOpen(false)}
      />

      <BatchSimModal
        isOpen={isBatchModalOpen}
        report={batchReport}
        onRerun={handleRerunBatch}
        onClose={() => setIsBatchModalOpen(false)}
      />

      {/* Simulated WhatsApp / MES Webhook Toast (>15s unexpected downtime, top-right below navbar) */}
      {webhookToast && (
        <div
          role="status"
          className="frosted-modal fixed top-36 right-5 z-50 max-w-sm rounded-xl border border-[var(--accent-cobalt-border)] p-3.5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold text-[var(--accent-cobalt)]">
                <span className="dot-pulse-run h-2 w-2 rounded-full bg-[var(--state-run)]" />
                {webhookToast.title}
              </div>
              <p className="mt-1 text-xs tabular-nums text-[var(--text-primary)]">{webhookToast.body}</p>
              <button
                type="button"
                onClick={() => setShowWebhookPayload((v) => !v)}
                className="mt-1.5 font-mono text-[10px] font-semibold text-[var(--accent-cobalt)] underline underline-offset-2 hover:text-[var(--brand-primary)]"
              >
                {showWebhookPayload ? 'Hide JSON Payload' : 'View JSON Payload'}
              </button>
              {showWebhookPayload && (
                <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface-muted)] p-2 font-mono text-[10px] leading-snug text-[var(--text-primary)]">
                  {JSON.stringify(webhookToast.payload, null, 2)}
                </pre>
              )}
            </div>
            <button
              type="button"
              onClick={() => setWebhookToast(null)}
              className="rounded px-1 text-xs font-semibold text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              aria-label="Dismiss webhook notification"
            >
              ✕
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export default App;
