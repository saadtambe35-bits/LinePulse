/**
 * signalGenerator.ts — pure TypeScript tri-modal sensor simulation (EM flux + vibration + piezo).
 * Zero React imports. All noise is hash-based (deterministic per machine + simSec), so the
 * generator has no hidden global state.
 *
 * Per-machine runtime bookkeeping lives on the machine object itself in the hidden `_gen`
 * field (see GeneratorMachine). generateNextSample() updates `_gen` on the machine it is
 * given, so callers (the FSM) pass a shallow clone and keep the clone.
 */
import type {
  FaultScenario,
  MachineId,
  MachineSnapshot,
  MachineState,
  OperatorReasonCode,
  PrecursorWarning,
  SensorSample,
  TowerColor,
} from '../types/contracts';

/* ------------------------------------------------------------------ */
/* Constants & baselines                                              */
/* ------------------------------------------------------------------ */

export interface Baseline {
  cycleSec: number;
  emFlux: number;
  vibRmsG: number;
  kurtosis: number;
  piezoMv: number;
  tempC: number;
}

/** Physical "truth" baselines used to synthesise signals (and the initial learned baseline). */
export const BASELINES: Record<MachineId, Baseline> = {
  'LATHE-01': { cycleSec: 5.4, emFlux: 0.72, vibRmsG: 0.35, kurtosis: 3.0, piezoMv: 40, tempC: 38 },
  'PRESS-02': { cycleSec: 6.2, emFlux: 0.8, vibRmsG: 0.5, kurtosis: 3.0, piezoMv: 120, tempC: 45 },
  'CONVEYOR-03': { cycleSec: 5.9, emFlux: 0.6, vibRmsG: 0.22, kurtosis: 3.0, piezoMv: 15, tempC: 33 },
};

export const PLANNED_REASONS: ReadonlySet<OperatorReasonCode> = new Set<OperatorReasonCode>([
  'TOOL_CHANGE',
  'MATERIAL_RELOAD',
  'PLANNED_BREAK',
  'MAINTENANCE',
]);

export const STARVATION_DELAY_SEC = 2;
export const INRUSH_SEC = 2;
export const PRECURSOR_RAMP_SEC = 12;
export const PRECURSOR_DRIFT_START_PCT = 10;
export const PRECURSOR_DRIFT_END_PCT = 32;
export const PRECURSOR_KURTOSIS_END = 6.8;
export const AMBIENT_C = 28;

export interface GenRuntime {
  prevGT: MachineState;
  resumeAtSec: number;
  starveSec: number;
  lastSimSec: number;
  precursorStartSec: number | null;
}

/** MachineSnapshot plus hidden engine bookkeeping (not part of the frozen contract). */
export type GeneratorMachine = MachineSnapshot & {
  _base?: Baseline;
  _gen?: GenRuntime;
  operatorReason?: OperatorReasonCode;
  hourlyCostInr?: number;
  linkedUpstreamMachine?: MachineId;
  precursorWarning?: PrecursorWarning | null;
  precursorDriftPct?: number;
};

/* ------------------------------------------------------------------ */
/* Deterministic noise                                                */
/* ------------------------------------------------------------------ */

function unit(id: string, simSec: number, ch: number): number {
  let h = (2166136261 ^ ch) >>> 0;
  for (let i = 0; i < id.length; i++) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= Math.round(simSec * 1000);
  h = Math.imul(h ^ (h >>> 16), 2246822507);
  h ^= h >>> 13;
  h = Math.imul(h, 3266489909);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Gaussian noise, clamped to ±3σ. */
function gauss(id: string, simSec: number, ch: number): number {
  const u1 = Math.max(1e-9, unit(id, simSec, ch));
  const u2 = unit(id, simSec, ch + 1000);
  const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return Math.max(-3, Math.min(3, z));
}

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const r = (v: number, d: number) => {
  const f = 10 ** d;
  return Math.round(v * f) / f;
};

/* ------------------------------------------------------------------ */
/* Factory                                                            */
/* ------------------------------------------------------------------ */

export function createInitialMachines(): MachineSnapshot[] {
  const make = (
    id: MachineId,
    name: string,
    role: string,
    hourlyCostInr: number,
    downstreamOf?: MachineId,
  ): GeneratorMachine => {
    const base = BASELINES[id];
    const initialSample: SensorSample = {
      timestampSec: 0,
      machineId: id,
      emFluxNorm: base.emFlux,
      vibrationRmsG: base.vibRmsG,
      vibrationKurtosis: base.kurtosis,
      piezoBurstMv: base.piezoMv,
      frameTempC: base.tempC,
      towerColor: 'GREEN',
      cycleTimeSec: base.cycleSec,
      powerAvailable: true,
    };
    const m = {
      id,
      name,
      role,
      hourlyCostInr,
      hourlyDowntimeCostInr: hourlyCostInr,
      downstreamOf,
      baseline: {
        idleEmFlux: roundVal(base.emFlux * 0.28),
        runEmFlux: base.emFlux,
        idleVibRms: roundVal(base.vibRmsG * 0.14),
        runVibRms: base.vibRmsG,
        nominalCycleSec: base.cycleSec,
        nominalTempC: base.tempC,
      },
      currentSample: initialSample,
      groundTruthState: 'RUNNING' as MachineState,
      detectedState: 'RUNNING' as MachineState,
      stateConfidence: 98,
      history: [initialSample] as SensorSample[],
      healthScore: 98,
      batteryPct: 96,
      wifiOnline: true,
      calibrationProgressPct: 100,
      debounceProgressPct: 0,
      inrushInhibitActive: false,
      lastDecisionTrace: ['Nominal baseline active — waiting for next 1 Hz frame'] as string[],
      precursor: {
        active: false,
        severity: 'NONE' as const,
        cycleDriftPct: 0,
        kurtosisTrend: 0,
        estimatedMinutesToJam: null,
        message: '',
      },
      precursorWarning: null,
      precursorDriftPct: 0,
      bufferedEventCount: 0,
      operatorReason: 'NONE' as OperatorReasonCode,
      linkedUpstreamMachine: undefined,
      _base: { ...base },
    };
    return m as unknown as GeneratorMachine;
  };
  const roundVal = (n: number) => Math.round(n * 1000) / 1000;
  return [
    make('LATHE-01', 'CNC Lathe-01', 'Primary Turning Cell', 1800),
    make('PRESS-02', 'Hydraulic Press-02', 'Stamping & Forming', 1500, 'LATHE-01'),
    make('CONVEYOR-03', 'Packaging Line-03', 'End-of-Line Conveyor', 1200, 'PRESS-02'),
  ];
}

/* ------------------------------------------------------------------ */
/* Sample generation                                                  */
/* ------------------------------------------------------------------ */

function manualStopState(scenario: FaultScenario, reason: OperatorReasonCode): MachineState {
  if (PLANNED_REASONS.has(reason)) return 'PLANNED_STOP';
  if (reason === 'UNSPECIFIED') return 'OPERATOR_STOP';
  return scenario === 'PLANNED_STOP' ? 'PLANNED_STOP' : 'OPERATOR_STOP';
}

export function generateNextSample(
  machine: MachineSnapshot,
  scenario: FaultScenario,
  simSec: number,
  upstreamState?: MachineState,
): { sample: SensorSample; groundTruth: MachineState; precursorDriftPct: number } {
  const m = machine as GeneratorMachine;
  const base = BASELINES[m.id];
  const rt: GenRuntime = (m._gen ??= {
    prevGT: 'RUNNING',
    resumeAtSec: -Infinity,
    starveSec: 0,
    lastSimSec: simSec - 1,
    precursorStartSec: null,
  });
  const dt = Math.max(0, simSec - rt.lastSimSec);
  const n = (ch: number) => gauss(m.id, simSec, ch);

  /* ---- 1. ground truth ------------------------------------------ */
  let own: MachineState = 'RUNNING';
  let drift = 0;
  let p = 0; // precursor progress 0..1

  switch (scenario) {
    case 'JAM':
      own = 'JAM';
      break;
    case 'OVERLOAD':
      own = 'OVERLOAD';
      break;
    case 'POWER_LOSS':
      own = 'POWER_LOSS';
      break;
    case 'OPERATOR_STOP':
    case 'PLANNED_STOP':
      own = manualStopState(scenario, m.operatorReason ?? 'NONE');
      break;
    case 'MICRO_STOP_PRECURSOR': {
      rt.precursorStartSec ??= simSec;
      const elapsed = simSec - rt.precursorStartSec;
      p = clamp(elapsed / PRECURSOR_RAMP_SEC, 0.28, 1);
      if (elapsed >= PRECURSOR_RAMP_SEC) own = 'JAM';
      else
        drift = PRECURSOR_DRIFT_START_PCT + (PRECURSOR_DRIFT_END_PCT - PRECURSOR_DRIFT_START_PCT) * p;
      break;
    }
    default:
      break; // NORMAL, STARVATION_CASCADE → follows upstream below
  }
  if (scenario !== 'MICRO_STOP_PRECURSOR') rt.precursorStartSec = null;

  const upFaulted =
    upstreamState !== undefined &&
    (upstreamState === 'JAM' ||
      upstreamState === 'OVERLOAD' ||
      upstreamState === 'POWER_LOSS' ||
      (scenario === 'STARVATION_CASCADE' && upstreamState === 'STARVATION'));
  rt.starveSec = own === 'RUNNING' && upFaulted ? rt.starveSec + dt : 0;

  let gt: MachineState = own;
  if (own === 'RUNNING' && rt.starveSec >= STARVATION_DELAY_SEC) gt = 'STARVATION';
  if (gt !== 'RUNNING') {
    drift = 0;
    p = 0;
  }

  if (rt.prevGT !== 'RUNNING' && gt === 'RUNNING') rt.resumeAtSec = simSec;
  const sinceResume = simSec - rt.resumeAtSec;
  const inrush = gt === 'RUNNING' && sinceResume < INRUSH_SEC;

  /* ---- 2. signals ------------------------------------------------ */
  const phase = (2 * Math.PI * simSec) / base.cycleSec;
  const prevTemp = m.history.length ? m.history[m.history.length - 1].frameTempC : base.tempC;

  let em = 0;
  let vib = 0;
  let kurt = 3;
  let piezo = 0;
  let tower: TowerColor = 'OFF';
  let cycle = 0;
  let power = true;
  let tempTarget = base.tempC;
  let tempK = 0.05;

  switch (gt) {
    case 'RUNNING':
      if (inrush) {
        const k = clamp(sinceResume / INRUSH_SEC, 0, 1);
        em = base.emFlux * (1.65 - 0.2 * k) * (1 + 0.02 * n(1));
        vib = base.vibRmsG * 1.45 * (1 + 0.05 * n(2));
        kurt = 4.3 + 0.15 * n(3);
        piezo = base.piezoMv * 3.1 * (1 + 0.05 * n(4));
        tower = 'GREEN';
        cycle = 0;
      } else {
        const burst = Math.pow(Math.max(0, Math.sin(phase)), 4);
        em = base.emFlux * (1 + 0.035 * n(1)) + 0.025 * Math.sin(phase);
        vib = base.vibRmsG * (1 + 0.07 * n(2)) * (1 + 0.35 * p);
        kurt = base.kurtosis + (PRECURSOR_KURTOSIS_END - base.kurtosis) * p + 0.12 * n(3);
        piezo = base.piezoMv * (0.75 + 0.5 * burst) * (1 + 0.06 * n(4)) * (1 + 0.8 * p);
        tower = 'GREEN';
        cycle = base.cycleSec * (1 + 0.015 * n(5)) * (1 + drift / 100);
        tempTarget = base.tempC + 3 * p;
        // rare single-sample sensor dropout — exercises the 3 s debounce
        if (unit(m.id, simSec, 77) < 0.02) {
          em *= 0.3;
          vib *= 0.4;
        }
      }
      break;
    case 'JAM':
      em = base.emFlux * 1.55 * (1 + 0.03 * n(1));
      vib = base.vibRmsG * 0.3 * (1 + 0.15 * n(2));
      kurt = 7.2 + 0.4 * n(3);
      piezo = base.piezoMv * 4 * (1 + 0.15 * n(4));
      tower = 'RED';
      tempTarget = base.tempC + 10;
      tempK = 0.02;
      break;
    case 'OVERLOAD':
      em = base.emFlux * 1.4 * (1 + 0.03 * n(1));
      vib = base.vibRmsG * 2.3 * (1 + 0.08 * n(2));
      kurt = 3.7 + 0.2 * n(3);
      piezo = base.piezoMv * 1.7 * (1 + 0.08 * n(4));
      tower = 'AMBER';
      cycle = base.cycleSec * 1.8 * (1 + 0.02 * n(5));
      tempTarget = base.tempC + 35;
      tempK = 0.04;
      break;
    case 'STARVATION':
      em = 0.25 + 0.015 * n(1);
      vib = base.vibRmsG * 0.12 * (1 + 0.1 * n(2));
      kurt = 3.0 + 0.1 * n(3);
      piezo = base.piezoMv * 0.08 * (1 + 0.1 * n(4));
      tower = 'AMBER';
      tempTarget = base.tempC - 5;
      tempK = 0.02;
      break;
    case 'IDLE':
      em = 0.25 + 0.015 * n(1);
      vib = base.vibRmsG * 0.12 * (1 + 0.1 * n(2));
      kurt = 3.0 + 0.1 * n(3);
      piezo = base.piezoMv * 0.08;
      tower = 'GREEN';
      tempTarget = base.tempC - 5;
      tempK = 0.02;
      break;
    case 'OPERATOR_STOP':
    case 'PLANNED_STOP':
      em = Math.max(0, 0.02 + 0.004 * n(1));
      vib = Math.max(0, 0.012 * (1 + 0.2 * n(2)));
      kurt = 3.0 + 0.05 * n(3);
      piezo = Math.max(0, 0.3 * (1 + 0.2 * n(4)));
      tower = gt === 'PLANNED_STOP' ? 'OFF' : 'RED';
      tempTarget = AMBIENT_C;
      tempK = 0.01;
      break;
    case 'POWER_LOSS':
      em = Math.max(0, 0.003 * n(1));
      vib = 0.004;
      kurt = 3.0;
      piezo = 0;
      tower = 'OFF';
      power = false;
      tempTarget = AMBIENT_C;
      tempK = 0.01;
      break;
  }

  const temp =
    prevTemp + (tempTarget - prevTemp) * (1 - Math.exp(-tempK * dt)) + 0.05 * n(6);

  rt.prevGT = gt;
  rt.lastSimSec = simSec;

  const sample: SensorSample = {
    timestampSec: simSec,
    machineId: m.id,
    emFluxNorm: r(Math.max(0, em), 3),
    vibrationRmsG: r(Math.max(0, vib), 4),
    vibrationKurtosis: r(kurt, 2),
    piezoBurstMv: r(Math.max(0, piezo), 1),
    frameTempC: r(temp, 1),
    towerColor: tower,
    cycleTimeSec: r(cycle, 2),
    powerAvailable: power,
  };

  return { sample, groundTruth: gt, precursorDriftPct: gt === 'RUNNING' ? r(drift, 1) : 0 };
}
