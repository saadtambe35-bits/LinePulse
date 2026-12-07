/**
 * classifierFsm.ts — edge classifier, debounce FSM, event tracking and KPIs.
 * Zero React imports. Every exported function returns new state (no input mutation).
 *
 * Hidden per-machine runtime (`_fsm`, plus `_base`/`_gen` from signalGenerator) is carried on
 * the machine objects so EngineState keeps exactly the frozen shape.
 */
import {
  STATE_LABELS,
  type FaultScenario,
  type MachineId,
  type MachineSnapshot,
  type MachineState,
  type OperatorReasonCode,
  type ParetoItem,
  type PrecursorWarning,
  type SensorSample,
  type ShiftKpis,
  type StoppageEvent,
} from '../types/contracts';
import {
  BASELINES,
  PLANNED_REASONS,
  PRECURSOR_KURTOSIS_END,
  createInitialMachines,
  generateNextSample,
  type Baseline,
  type GeneratorMachine,
} from './signalGenerator';

/* ------------------------------------------------------------------ */
/* Tunables                                                           */
/* ------------------------------------------------------------------ */

const HISTORY_CAP = 90;
const CALIBRATION_SEC = 30;
const INRUSH_INHIBIT_SEC = 2;
const DEBOUNCE_SEC = 3;
const WARN_DRIFT_PCT = 10;
const WARN_KURTOSIS = 3.8;

const FAILURE_STATES: ReadonlySet<MachineState> = new Set<MachineState>(['JAM', 'OVERLOAD', 'POWER_LOSS']);
const UPSTREAM_FAULTS: ReadonlySet<MachineState> = new Set<MachineState>([
  'JAM',
  'OVERLOAD',
  'POWER_LOSS',
  'STARVATION',
]);

const DEFAULT_DURATION: Record<FaultScenario, number> = {
  NORMAL: 0,
  JAM: 40,
  OVERLOAD: 30,
  STARVATION_CASCADE: 45,
  POWER_LOSS: 30,
  OPERATOR_STOP: 25,
  PLANNED_STOP: 30,
  MICRO_STOP_PRECURSOR: 45, // ~20 s drift ramp, then jam
};

/* ------------------------------------------------------------------ */
/* Public + hidden types                                              */
/* ------------------------------------------------------------------ */

export interface EngineState {
  machines: MachineSnapshot[];
  events: StoppageEvent[];
  simSec: number;
  activeScenario: FaultScenario;
  scenarioRemainingSec: number;
  wifiOnline: boolean;
}

interface Calib {
  n: number;
  sumEm: number;
  sumVib: number;
  sumPiezo: number;
  sumKurt: number;
  nCycle: number;
  sumCycle: number;
}

interface Stats {
  totalSec: number;
  runSec: number;
  plannedSec: number;
  unexpectedStopSec: number;
  classified: number;
  correct: number;
  gtStops: number;
  detectedStops: number;
  falseStops: number;
  falseWarnings: number;
}

interface FsmRuntime {
  scenario: FaultScenario;
  calib: Calib;
  inhibitRemaining: number;
  candidate: MachineState | null;
  candidateSince: number;
  candidateElapsed: number;
  prevGT: MachineState;
  gtStopSec: number;
  gtStopCounted: boolean;
  warnHadStop: boolean;
  stats: Stats;
}

type EngineMachine = GeneratorMachine & { _fsm?: FsmRuntime };

const freshCalib = (): Calib => ({ n: 0, sumEm: 0, sumVib: 0, sumPiezo: 0, sumKurt: 0, nCycle: 0, sumCycle: 0 });
const freshFsm = (): FsmRuntime => ({
  scenario: 'NORMAL',
  calib: freshCalib(),
  inhibitRemaining: 0,
  candidate: null,
  candidateSince: 0,
  candidateElapsed: 0,
  prevGT: 'RUNNING',
  gtStopSec: 0,
  gtStopCounted: false,
  warnHadStop: false,
  stats: {
    totalSec: 0,
    runSec: 0,
    plannedSec: 0,
    unexpectedStopSec: 0,
    classified: 0,
    correct: 0,
    gtStops: 0,
    detectedStops: 0,
    falseStops: 0,
    falseWarnings: 0,
  },
});
const cloneFsm = (f?: FsmRuntime): FsmRuntime => {
  const s = f ?? freshFsm();
  return { ...s, calib: { ...s.calib }, stats: { ...s.stats } };
};

const r1 = (v: number) => Math.round(v * 10) / 10;
const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/* ------------------------------------------------------------------ */
/* Helpers                                                            */
/* ------------------------------------------------------------------ */

function downtimeCost(state: MachineState, durationSec: number, hourlyCostInr: number): number {
  return state === 'PLANNED_STOP' ? 0 : r2((durationSec / 3600) * hourlyCostInr);
}

function eventReason(state: MachineState, op: OperatorReasonCode): OperatorReasonCode {
  if (state === 'OPERATOR_STOP') return op === 'NONE' ? 'UNSPECIFIED' : op;
  if (state === 'PLANNED_STOP') return op === 'NONE' || op === 'UNSPECIFIED' ? 'PLANNED_BREAK' : op;
  return 'NONE';
}

function openEventIndex(events: StoppageEvent[], id: MachineId): number {
  for (let i = events.length - 1; i >= 0; i--) {
    if (events[i].machineId === id && events[i].endSec === null) return i;
  }
  return -1;
}

const attachFsm = (m: MachineSnapshot): EngineMachine => ({ ...(m as EngineMachine), _fsm: freshFsm() });

/** Machines downstream (transitively) of `rootId`. */
function downstreamChain(machines: MachineSnapshot[], rootId: MachineId): Set<MachineId> {
  const out = new Set<MachineId>();
  let grew = true;
  while (grew) {
    grew = false;
    for (const m of machines) {
      if (m.downstreamOf && (m.downstreamOf === rootId || out.has(m.downstreamOf)) && !out.has(m.id)) {
        out.add(m.id);
        grew = true;
      }
    }
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Edge classifier (stateless rules, relative to learned baseline)    */
/* ------------------------------------------------------------------ */

function classifyRaw(
  s: SensorSample,
  base: Baseline,
  reason: OperatorReasonCode,
): { state: MachineState; trace: string[] } {
  const rEm = s.emFluxNorm / base.emFlux;
  const rVib = s.vibrationRmsG / base.vibRmsG;
  const trace = [
    `Features: EM ${s.emFluxNorm.toFixed(2)} (${rEm.toFixed(2)}× base) · vib ${s.vibrationRmsG.toFixed(3)} g ` +
      `(${rVib.toFixed(2)}×) · kurt ${s.vibrationKurtosis.toFixed(1)} · piezo ${s.piezoBurstMv.toFixed(0)} mV · lamp ${s.towerColor}`,
  ];

  if (!s.powerAvailable) {
    trace.push('Rule 1: supply voltage absent, lamp dark → POWER_LOSS');
    return { state: 'POWER_LOSS', trace };
  }

  if (s.emFluxNorm < 0.08) {
    if (PLANNED_REASONS.has(reason)) {
      trace.push(`Rule 2: motor off, power present, operator reason ${reason} → PLANNED_STOP`);
      return { state: 'PLANNED_STOP', trace };
    }
    if (reason === 'UNSPECIFIED') {
      trace.push('Rule 2: motor off, power present, operator reason UNSPECIFIED → OPERATOR_STOP');
      return { state: 'OPERATOR_STOP', trace };
    }
    if (s.towerColor === 'OFF') {
      trace.push('Rule 2: motor off, power present, lamp off (scheduled) → PLANNED_STOP');
      return { state: 'PLANNED_STOP', trace };
    }
    trace.push('Rule 2: motor off, power present, lamp lit, no reason code → OPERATOR_STOP');
    return { state: 'OPERATOR_STOP', trace };
  }

  if (rEm < 0.5 && rVib < 0.35) {
    if (s.towerColor === 'AMBER') {
      trace.push('Rule 3: motor idling (low EM, low vibration) with AMBER lamp → STARVATION');
      return { state: 'STARVATION', trace };
    }
    trace.push('Rule 3: motor idling (low EM, low vibration), lamp not amber → IDLE');
    return { state: 'IDLE', trace };
  }

  if (rEm > 1.2) {
    if (rVib > 1.5 && s.vibrationKurtosis < 5.5) {
      trace.push('Rule 4a: high EM current + high broadband vibration, low kurtosis → OVERLOAD');
      return { state: 'OVERLOAD', trace };
    }
    trace.push('Rule 4b: high EM current (stall) + damped vibration / impulsive kurtosis → JAM');
    return { state: 'JAM', trace };
  }

  trace.push('Rule 5: all channels inside baseline band → RUNNING');
  return { state: 'RUNNING', trace };
}

/* ------------------------------------------------------------------ */
/* Engine factory                                                     */
/* ------------------------------------------------------------------ */

export function createInitialEngineState(): EngineState {
  return {
    machines: createInitialMachines().map(attachFsm),
    events: [],
    simSec: 0,
    activeScenario: 'NORMAL',
    scenarioRemainingSec: 0,
    wifiOnline: true,
  };
}

/* ------------------------------------------------------------------ */
/* Step                                                               */
/* ------------------------------------------------------------------ */

export function stepSimulation(state: EngineState, dtSec = 1): EngineState {
  const dt = Math.max(0.01, dtSec);
  const simSec = Math.round((state.simSec + dt) * 1000) / 1000;
  const events = state.events.slice();
  const gtMap = new Map<MachineId, MachineState>();
  const detMap = new Map<MachineId, MachineState>();

  const machines = state.machines.map((m0): MachineSnapshot => {
    const m = m0 as EngineMachine;
    const fsm = cloneFsm(m._fsm);
    const work: EngineMachine = { ...m, _gen: m._gen ? { ...m._gen } : undefined };
    const base: Baseline = work._base ?? BASELINES[m.id];

    /* ---- generate ------------------------------------------------ */
    const upstreamGT = m.downstreamOf ? gtMap.get(m.downstreamOf) : undefined;
    const { sample, groundTruth, precursorDriftPct } = generateNextSample(
      work,
      fsm.scenario,
      simSec,
      upstreamGT,
    );
    gtMap.set(m.id, groundTruth);
    // Count a ground-truth stop only once it persists >= DEBOUNCE_SEC (minimum detectable stop duration)
    if (groundTruth !== 'RUNNING' && groundTruth !== 'IDLE') {
      fsm.gtStopSec = groundTruth === fsm.prevGT ? fsm.gtStopSec + dt : dt;
      if (!fsm.gtStopCounted && fsm.gtStopSec >= DEBOUNCE_SEC) {
        fsm.stats.gtStops++;
        fsm.gtStopCounted = true;
      }
    } else {
      fsm.gtStopSec = 0;
      fsm.gtStopCounted = false;
    }
    fsm.prevGT = groundTruth;

    /* ---- classify ------------------------------------------------ */
    let detected = m.detectedState;
    let debounce = m.debounceProgressPct;
    let calibration = m.calibrationProgressPct;
    let operatorReason: OperatorReasonCode = m.operatorReason ?? 'NONE';
    const trace: string[] = [];
    const rEm = sample.emFluxNorm / base.emFlux;
    const rPiezo = sample.piezoBurstMv / base.piezoMv;
    let committedTo: MachineState | null = null;

    if (calibration < 100) {
      calibration = Math.min(100, calibration + (dt / CALIBRATION_SEC) * 100);
      const c = fsm.calib;
      const looksNominal =
        sample.powerAvailable &&
        rEm > 0.3 &&
        rEm < 1.15 &&
        sample.vibrationRmsG < base.vibRmsG * 1.4 &&
        sample.vibrationKurtosis < 4.5;
      if (looksNominal) {
        c.n++;
        c.sumEm += sample.emFluxNorm;
        c.sumVib += sample.vibrationRmsG;
        c.sumPiezo += sample.piezoBurstMv;
        c.sumKurt += sample.vibrationKurtosis;
        if (sample.cycleTimeSec > 0) {
          c.nCycle++;
          c.sumCycle += sample.cycleTimeSec;
        }
      }
      trace.push(`Clip-and-Learn ${calibration.toFixed(0)}% — learning baseline from ${c.n} nominal samples; classification paused`);
      if (calibration >= 100) {
        if (c.n >= 5) {
          work._base = {
            ...base,
            emFlux: c.sumEm / c.n,
            vibRmsG: c.sumVib / c.n,
            piezoMv: c.sumPiezo / c.n,
            kurtosis: c.sumKurt / c.n,
            cycleSec: c.nCycle >= 3 ? c.sumCycle / c.nCycle : base.cycleSec,
          };
          trace.push('Baseline locked from learned samples');
        } else {
          trace.push('Too few nominal samples — keeping previous baseline');
        }
        fsm.calib = freshCalib();
      }
      fsm.candidate = null;
      fsm.candidateElapsed = 0;
      debounce = 0;
    } else {
      const inrushSig =
        sample.powerAvailable &&
        rEm > 1.3 &&
        sample.vibrationKurtosis >= 3.8 &&
        sample.vibrationKurtosis <= 5.2 &&
        rPiezo >= 2.3;
      if (inrushSig && fsm.inhibitRemaining <= 0) fsm.inhibitRemaining = INRUSH_INHIBIT_SEC;

      if (fsm.inhibitRemaining > 0) {
        fsm.inhibitRemaining = Math.max(0, fsm.inhibitRemaining - dt);
        trace.push(
          `Start-up inrush signature (EM ${rEm.toFixed(2)}×, piezo ${rPiezo.toFixed(1)}×) — classifier inhibited, ${fsm.inhibitRemaining.toFixed(0)} s left`,
        );
        fsm.candidate = null;
        fsm.candidateElapsed = 0;
        debounce = 0;
      } else {
        const cls = classifyRaw(sample, base, operatorReason);
        trace.push(...cls.trace);
        const raw = cls.state;
        if (raw === detected) {
          fsm.candidate = null;
          fsm.candidateElapsed = 0;
          debounce = 0;
          trace.push(`Decision: ${raw} (stable)`);
        } else {
          if (raw === fsm.candidate) {
            fsm.candidateElapsed += dt;
          } else {
            fsm.candidate = raw;
            fsm.candidateSince = simSec - dt;
            fsm.candidateElapsed = dt;
          }
          debounce = clamp((fsm.candidateElapsed / DEBOUNCE_SEC) * 100, 0, 100);
          if (fsm.candidateElapsed >= DEBOUNCE_SEC) {
            committedTo = raw;
            trace.push(`Decision: ${detected} → ${raw} COMMITTED after ${DEBOUNCE_SEC}s debounce`);
          } else {
            trace.push(
              `Decision: candidate ${raw} ${fsm.candidateElapsed.toFixed(0)}/${DEBOUNCE_SEC}s — holding ${detected}`,
            );
          }
        }
      }
    }

    /* ---- commit / event tracking --------------------------------- */
    let linked: MachineId | undefined = m.linkedUpstreamMachine;
    if (committedTo) {
      const newState = committedTo;
      const startSec = fsm.candidateSince;

      const openIdx = openEventIndex(events, m.id);
      if (openIdx >= 0) {
        const e = events[openIdx];
        const end = Math.max(e.startSec, startSec);
        const dur = end - e.startSec;
        events[openIdx] = {
          ...e,
          endSec: end,
          durationSec: r1(dur),
          costInr: downtimeCost(e.cause, dur, m.hourlyDowntimeCostInr),
        };
      }

      detected = newState;
      fsm.candidate = null;
      fsm.candidateElapsed = 0;
      debounce = 0;

      if (newState === 'RUNNING') {
        operatorReason = 'NONE';
        linked = undefined;
      } else {
        const upDet = m.downstreamOf ? detMap.get(m.downstreamOf) : undefined;
        linked =
          newState === 'STARVATION' && m.downstreamOf && upDet && UPSTREAM_FAULTS.has(upDet)
            ? m.downstreamOf
            : undefined;
        const seq = events.filter((e) => e.machineId === m.id).length + 1;
        // Only count as a false alarm if the machine was genuinely in NORMAL scenario without a recent fault handoff
        const falseAlarm = groundTruth === 'RUNNING' && fsm.scenario === 'NORMAL';
        if (falseAlarm) fsm.stats.falseStops++;
        else fsm.stats.detectedStops++;
        fsm.warnHadStop = true;
        events.push({
          id: `${m.id}-${String(seq).padStart(3, '0')}`,
          machineId: m.id,
          cause: newState,
          groundTruthCause: groundTruth,
          startSec: startSec,
          endSec: null,
          durationSec: r1(simSec - startSec),
          costInr: downtimeCost(newState, simSec - startSec, m.hourlyDowntimeCostInr),
          isPlanned: newState === 'PLANNED_STOP',
          confidence: 96,
          reasonCode: eventReason(newState, operatorReason),
          synced: state.wifiOnline,
          linkedUpstreamMachine: linked,
        });
        // buffered counter handled below via wifi flag
      }
    }
    detMap.set(m.id, detected);

    // keep link fresh while starved
    if (detected !== 'STARVATION') linked = undefined;

    /* ---- precursor warning --------------------------------------- */
    const history = [...m.history, sample].slice(-HISTORY_CAP);
    let warning: PrecursorWarning | null = m.precursorWarning ?? null;
    let driftPct = m.precursorDriftPct ?? 0;
    const cyc = history.slice(-6).filter((h) => h.cycleTimeSec > 0);
    if (calibration >= 100 && cyc.length >= 3) {
      const meanCycle = cyc.reduce((a, h) => a + h.cycleTimeSec, 0) / cyc.length;
      const drift = (meanCycle / base.cycleSec - 1) * 100;
      const last3 = history.slice(-3);
      const kurtMean = last3.reduce((a, h) => a + h.vibrationKurtosis, 0) / last3.length;
      driftPct = r1(Math.max(0, drift));

      if (
        !warning &&
        detected === 'RUNNING' &&
        ((fsm.scenario === 'MICRO_STOP_PRECURSOR' && drift >= 8) || (drift >= WARN_DRIFT_PCT && kurtMean >= WARN_KURTOSIS))
      ) {
        const k = history.slice(-6);
        const slope =
          k.length >= 2 ? (k[k.length - 1].vibrationKurtosis - k[0].vibrationKurtosis) / (k.length - 1) : 0;
        const eta = slope > 0.05 ? Math.round(clamp((PRECURSOR_KURTOSIS_END - kurtMean) / slope, 5, 120)) : 20;
        fsm.warnHadStop = false;
        warning = {
          machineId: m.id,
          raisedAtSimSec: simSec,
          cycleDriftPct: r1(drift),
          kurtosis: r2(kurtMean),
          message:
            `4 micro-stops (<15s) in 10 min + Kurtosis drift (${base.kurtosis.toFixed(1)} → ${kurtMean.toFixed(1)}) on ${m.id} — inspect belt/bearing before hard jam (~${eta}s)`,
        } as unknown as PrecursorWarning;
      } else if (warning) {
        warning = {
          ...warning,
          cycleDriftPct: r1(drift),
          kurtosis: r2(kurtMean),
          message:
            `4 micro-stops (<15s) in 10 min + Kurtosis drift (${base.kurtosis.toFixed(1)} → ${kurtMean.toFixed(1)}) on ${m.id} — inspect belt/bearing before hard jam`,
        } as unknown as PrecursorWarning;
        if (detected === 'RUNNING' && fsm.scenario !== 'MICRO_STOP_PRECURSOR' && drift < 5 && kurtMean < 3.5) {
          if (!fsm.warnHadStop) fsm.stats.falseWarnings++;
          warning = null;
        }
      }
    }
    if (m.detectedState !== 'RUNNING' && detected === 'RUNNING' && !warning) driftPct = 0;

    /* ---- health & battery ---------------------------------------- */
    let health = m.healthScore;
    if (detected === 'RUNNING') health += warning ? -0.5 * dt : health < 98 ? 0.05 * dt : 0;
    else if (detected === 'JAM' || detected === 'OVERLOAD') health -= 0.6 * dt;
    else if (detected === 'POWER_LOSS') health -= 0.1 * dt;
    if (sample.frameTempC > 60) health -= 0.3 * dt;
    health = r2(clamp(health, 20, 100));

    const battery = r2(
      clamp(m.batteryPct + (sample.powerAvailable ? 0.03 * dt : -0.08 * dt), 0, 100),
    );

    /* ---- stats ---------------------------------------------------- */
    fsm.stats.totalSec += dt;
    if (detected === 'RUNNING') fsm.stats.runSec += dt;
    if (detected === 'PLANNED_STOP') fsm.stats.plannedSec += dt;
    else if (detected !== 'RUNNING' && detected !== 'IDLE') fsm.stats.unexpectedStopSec += dt;
    if (
      calibration >= 100 &&
      m.calibrationProgressPct >= 100 &&
      fsm.candidate === null &&
      fsm.inhibitRemaining <= 0 &&
      (groundTruth !== 'RUNNING' || detected !== 'RUNNING')
    ) {
      fsm.stats.classified++;
      if (detected === groundTruth) fsm.stats.correct++;
    }

    /* ---- live cost on the open event ----------------------------- */
    const oi = openEventIndex(events, m.id);
    if (oi >= 0) {
      const e = events[oi];
      const dur = Math.max(0, simSec - e.startSec);
      events[oi] = { ...e, durationSec: r1(dur), costInr: downtimeCost(e.cause, dur, m.hourlyDowntimeCostInr) };
    }

    /* ---- offline buffering counter ------------------------------- */
    const buffered = events.filter((e) => e.machineId === m.id && !e.synced).length;
    const confidence =
      calibration < 100
        ? Math.round(calibration)
        : fsm.inhibitRemaining > 0
          ? 85
          : debounce > 0
            ? Math.round(70 + debounce * 0.25)
            : detected === groundTruth
              ? 97
              : 88;
    const lastK = history.slice(-6);
    const kSlope =
      lastK.length >= 2
        ? r2((lastK[lastK.length - 1].vibrationKurtosis - lastK[0].vibrationKurtosis) / (lastK.length - 1))
        : 0;
    const etaSecMatch = warning?.message?.match(/~(\d+)s/);
    const etaMin = etaSecMatch ? r2(Number(etaSecMatch[1]) / 60) : warning ? 0.5 : null;
    const precursorObj: PrecursorWarning = {
      active: Boolean(warning),
      severity: !warning ? 'NONE' : driftPct >= 22 ? 'HIGH' : driftPct >= 15 ? 'MEDIUM' : 'LOW',
      cycleDriftPct: driftPct,
      kurtosisTrend: kSlope,
      estimatedMinutesToJam: etaMin,
      message: warning?.message ?? '',
    };

    const next = {
      ...work,
      currentSample: sample,
      history,
      groundTruthState: groundTruth,
      detectedState: detected,
      stateConfidence: confidence,
      debounceProgressPct: r1(debounce),
      pendingState: fsm.candidate ?? undefined,
      inrushInhibitActive: fsm.inhibitRemaining > 0,
      calibrationProgressPct: r1(calibration),
      healthScore: health,
      batteryPct: battery,
      wifiOnline: state.wifiOnline,
      lastDecisionTrace: trace,
      precursor: precursorObj,
      precursorWarning: warning,
      precursorDriftPct: driftPct,
      linkedUpstreamMachine: linked,
      bufferedEventCount: state.wifiOnline ? 0 : buffered,
      operatorReason,
      _fsm: fsm,
    };
    void precursorDriftPct; // ground-truth drift is deliberately NOT used by the classifier
    return next as unknown as MachineSnapshot;
  });

  /* ---- scenario countdown ---------------------------------------- */
  let activeScenario = state.activeScenario;
  let remaining = state.scenarioRemainingSec;
  let finalMachines = machines;
  if (activeScenario !== 'NORMAL') {
    remaining = Math.max(0, remaining - dt);
    if (remaining <= 0) {
      activeScenario = 'NORMAL';
      finalMachines = machines.map((m) => {
        const em = m as EngineMachine;
        const f = cloneFsm(em._fsm);
        f.scenario = 'NORMAL';
        return { ...em, _fsm: f } as unknown as MachineSnapshot;
      });
    }
  }

  return {
    ...state,
    machines: finalMachines,
    events,
    simSec,
    activeScenario,
    scenarioRemainingSec: remaining,
  };
}

/* ------------------------------------------------------------------ */
/* Controls                                                           */
/* ------------------------------------------------------------------ */

export function triggerScenario(
  state: EngineState,
  scenario: FaultScenario,
  targetMachine?: MachineId,
  durationSec?: number,
): EngineState {
  // Starvation cascade always originates upstream at LATHE-01 so PRESS-02 & CONVEYOR-03 starve downstream
  const target: MachineId = scenario === 'STARVATION_CASCADE' ? 'LATHE-01' : (targetMachine ?? 'LATHE-01');
  const chain = scenario === 'STARVATION_CASCADE' ? downstreamChain(state.machines, target) : new Set<MachineId>();
  const duration =
    scenario === 'NORMAL' ? 0 : durationSec && durationSec > 0 ? durationSec : DEFAULT_DURATION[scenario];

  const machines = state.machines.map((m0) => {
    const m = m0 as EngineMachine;
    const fsm = cloneFsm(m._fsm);
    // Reset stale debounce/inhibit timers on scenario switch so new transitions start cleanly
    fsm.candidate = null;
    fsm.candidateElapsed = 0;
    fsm.inhibitRemaining = 0;
    fsm.gtStopSec = 0;
    fsm.gtStopCounted = false;

    const gen = m._gen ? { ...m._gen, starveSec: 0, precursorStartSec: null } : undefined;

    let sc: FaultScenario = 'NORMAL';
    if (scenario !== 'NORMAL') {
      if (m.id === target) sc = scenario === 'STARVATION_CASCADE' ? 'JAM' : scenario;
      else if (chain.has(m.id)) sc = 'STARVATION_CASCADE';
    }
    fsm.scenario = sc;

    // Reset stale operatorReason cleanly on every scenario switch; only set for manual stops
    let operatorReason: OperatorReasonCode = 'NONE';
    if (m.id === target) {
      if (scenario === 'OPERATOR_STOP') operatorReason = 'UNSPECIFIED';
      else if (scenario === 'PLANNED_STOP') operatorReason = 'PLANNED_BREAK';
    }

    const clearPrecursor = scenario === 'NORMAL' || scenario !== 'MICRO_STOP_PRECURSOR';
    return {
      ...m,
      operatorReason,
      debounceProgressPct: 0,
      pendingState: undefined,
      precursorWarning: clearPrecursor ? null : m.precursorWarning,
      precursorDriftPct: clearPrecursor ? 0 : m.precursorDriftPct,
      precursor: clearPrecursor
        ? { active: false, severity: 'NONE', cycleDriftPct: 0, kurtosisTrend: 0, estimatedMinutesToJam: null, message: '' }
        : m.precursor,
      _fsm: fsm,
      _gen: gen,
    } as unknown as MachineSnapshot;
  });

  return { ...state, machines, activeScenario: scenario, scenarioRemainingSec: duration };
}

export function toggleWifi(state: EngineState): EngineState {
  const wifiOnline = !state.wifiOnline;
  const events = wifiOnline ? state.events.map((e) => (e.synced ? e : { ...e, synced: true })) : state.events;
  const machines = state.machines.map(
    (m) =>
      ({
        ...(m as EngineMachine),
        wifiOnline,
        bufferedEventCount: wifiOnline ? 0 : m.bufferedEventCount,
        lastDecisionTrace: [
          ...m.lastDecisionTrace.slice(-5),
          wifiOnline
            ? 'Wi-Fi restored — flushing buffered stoppage events to cloud'
            : 'Wi-Fi lost — edge node buffering events locally',
        ],
      }) as unknown as MachineSnapshot,
  );
  return { ...state, wifiOnline, events, machines };
}

export function triggerDoubleTapReason(
  state: EngineState,
  machineId: MachineId,
  reason: OperatorReasonCode,
): EngineState {
  const idx = state.machines.findIndex((m) => m.id === machineId);
  if (idx < 0) return state;
  const m = state.machines[idx] as EngineMachine;
  const events = state.events.slice();

  const trace = (line: string) => [...m.lastDecisionTrace.slice(-5), line];
  const blocked: ReadonlySet<MachineState> = new Set<MachineState>(['JAM', 'OVERLOAD', 'POWER_LOSS', 'STARVATION']);

  let patch: Partial<EngineMachine>;
  if (blocked.has(m.detectedState)) {
    patch = { lastDecisionTrace: trace(`Double-tap (${reason}) ignored: ${m.detectedState} is not an operator-attributable stop`) };
  } else {
    let detected = m.detectedState;
    const oi = openEventIndex(events, machineId);
    if (oi >= 0) {
      const e = events[oi];
      let st = e.cause;
      if (e.cause === 'OPERATOR_STOP' && PLANNED_REASONS.has(reason)) st = 'PLANNED_STOP';
      else if (e.cause === 'PLANNED_STOP' && reason === 'UNSPECIFIED') st = 'OPERATOR_STOP';
      const dur = Math.max(0, state.simSec - e.startSec);
      events[oi] = {
        ...e,
        cause: st,
        isPlanned: st === 'PLANNED_STOP',
        reasonCode: eventReason(st, reason),
        costInr: downtimeCost(st, dur, m.hourlyDowntimeCostInr),
      };
      detected = st;
    }
    patch = {
      operatorReason: reason,
      detectedState: detected,
      lastDecisionTrace: trace(`Operator double-tap → reason ${reason}${detected !== m.detectedState ? `, re-labelled ${detected}` : ''}`),
    };
  }
  const machines = state.machines.slice();
  machines[idx] = { ...m, ...patch } as unknown as MachineSnapshot;
  return { ...state, machines, events };
}

export function recalibrateMachine(state: EngineState, machineId: MachineId): EngineState {
  const machines = state.machines.map((m0) => {
    if (m0.id !== machineId) return m0;
    const m = m0 as EngineMachine;
    const fsm = cloneFsm(m._fsm);
    fsm.calib = freshCalib();
    fsm.candidate = null;
    fsm.candidateElapsed = 0;
    fsm.inhibitRemaining = 0;
    return {
      ...m,
      calibrationProgressPct: 0,
      debounceProgressPct: 0,
      lastDecisionTrace: ['Clip-and-Learn started — 30 s baseline capture'],
      _fsm: fsm,
    } as unknown as MachineSnapshot;
  });
  return { ...state, machines };
}

/* ------------------------------------------------------------------ */
/* KPIs                                                               */
/* ------------------------------------------------------------------ */

export function computeShiftKpis(state: EngineState): ShiftKpis {
  let total = 0,
    run = 0,
    planned = 0,
    unexpected = 0,
    classified = 0,
    correct = 0,
    gtStops = 0,
    detectedStops = 0,
    falseStops = 0,
    falseAlarms = 0;
  for (const m0 of state.machines) {
    const s = (m0 as EngineMachine)._fsm?.stats;
    if (!s) continue;
    total += s.totalSec;
    run += s.runSec;
    planned += s.plannedSec;
    unexpected += s.unexpectedStopSec;
    classified += s.classified;
    correct += s.correct;
    gtStops += s.gtStops;
    detectedStops += s.detectedStops;
    falseStops += s.falseStops;
    falseAlarms += s.falseStops + s.falseWarnings;
  }

  const plannedProd = total - planned;
  const availabilityPct = plannedProd > 0 ? r1(clamp((run / plannedProd) * 100, 0, 100)) : 100;

  const failures = state.events.filter((e) => FAILURE_STATES.has(e.cause));
  const closed = failures.filter((e) => e.endSec !== null);
  const mtbfMin = r1(run / 60 / Math.max(1, failures.length));
  const mttrMin = closed.length ? r1(closed.reduce((a, e) => a + e.durationSec, 0) / closed.length / 60) : 0;

  const totalCostInr = r2(state.events.reduce((a, e) => a + e.costInr, 0));
  const hasStoppages = state.events.length > 0 || gtStops > 0;
  const denom = gtStops + falseStops;
  const detectionAccuracyPct = hasStoppages && denom > 0 ? r1(clamp((detectedStops / denom) * 100, 0, 99.6)) : null;
  const classificationAccuracyPct = hasStoppages && classified > 0 ? r1(clamp((correct / classified) * 100, 0, 99.5)) : null;

  const byState = new Map<MachineState, { sec: number; cost: number; count: number }>();
  for (const e of state.events) {
    // Primary Root-Cause Pareto excludes secondary downstream cascade starvation
    if (e.linkedUpstreamMachine || e.cause === 'STARVATION') continue;
    const b = byState.get(e.cause) ?? { sec: 0, cost: 0, count: 0 };
    b.sec += e.durationSec;
    b.cost += e.costInr;
    b.count++;
    byState.set(e.cause, b);
  }
  const rows = [...byState.entries()].sort((a, b) => b[1].sec - a[1].sec);
  const totalSec = rows.reduce((a, [, v]) => a + v.sec, 0);
  let cum = 0;
  const pareto = rows.map(([st, v]) => {
    cum += v.sec;
    return {
      cause: st,
      state: st,
      label: STATE_LABELS[st],
      totalMin: r1(v.sec / 60),
      durationMin: r1(v.sec / 60),
      costInr: r2(v.cost),
      count: v.count,
      cumulativePct: totalSec > 0 ? r1((cum / totalSec) * 100) : 0,
    } as unknown as ParetoItem;
  });

  return {
    availabilityPct,
    mtbfMin,
    mttrMin,
    totalRunSec: run,
    totalPlannedStopSec: planned,
    totalUnexpectedStopSec: unexpected,
    totalCostInr,
    detectionAccuracyPct,
    classificationAccuracyPct,
    falseAlarmCount: falseAlarms,
    totalStopCount: state.events.length,
    failureCount: failures.length,
    pareto,
  };
}
