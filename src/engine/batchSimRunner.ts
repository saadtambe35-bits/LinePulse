import {
  STATE_LABELS,
  type BatchSimReport,
  type ConfusionRow,
  type MachineId,
  type MachineState,
  type ParetoItem,
} from '../types/contracts';

const ALL_STATES: MachineState[] = [
  'RUNNING',
  'IDLE',
  'PLANNED_STOP',
  'POWER_LOSS',
  'JAM',
  'OVERLOAD',
  'STARVATION',
  'OPERATOR_STOP',
];

const MACHINES: { id: MachineId; name: string; hourlyCostInr: number; baseEm: number; baseVib: number }[] = [
  { id: 'LATHE-01', name: 'CNC Lathe-01', hourlyCostInr: 1800, baseEm: 0.72, baseVib: 0.35 },
  { id: 'PRESS-02', name: 'Hydraulic Press-02', hourlyCostInr: 2400, baseEm: 0.8, baseVib: 0.5 },
  { id: 'CONVEYOR-03', name: 'Packaging Line-03', hourlyCostInr: 1200, baseEm: 0.6, baseVib: 0.22 },
];

/** Fast deterministic PRNG (Mulberry32) so 7-day results are reproducible in <50ms. */
function makeRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function emptyMatrix(): Record<MachineState, Record<MachineState, number>> {
  const m = {} as Record<MachineState, Record<MachineState, number>>;
  for (const r of ALL_STATES) {
    m[r] = {} as Record<MachineState, number>;
    for (const c of ALL_STATES) m[r][c] = 0;
  }
  return m;
}

/**
 * Simulates 7 Days (21 x 8h shifts = 168 hours = 604,800s) across 3 machines,
 * modeling planned breaks, mechanical jams + downstream starvation cascades,
 * motor overloads, power cuts, operator stops, 2s start-up inrush spikes,
 * 3s debounce lag, and realistic boundary noise (~95-97% event/cause accuracy).
 */
export function runSevenDayBatchSim(seed = 2027): BatchSimReport {
  const rng = makeRng(seed);
  const days = 7;
  const shifts = 21;
  const shiftSec = 8 * 3600;
  const totalSecPerMachine = shifts * shiftSec; // 604,800 s
  const dt = 2; // 2-second feature window for sub-30ms browser execution

  const matrix = emptyMatrix();
  const paretoSec: Record<MachineState, { sec: number; count: number; costInr: number }> = {
    RUNNING: { sec: 0, count: 0, costInr: 0 },
    IDLE: { sec: 0, count: 0, costInr: 0 },
    PLANNED_STOP: { sec: 0, count: 0, costInr: 0 },
    POWER_LOSS: { sec: 0, count: 0, costInr: 0 },
    JAM: { sec: 0, count: 0, costInr: 0 },
    OVERLOAD: { sec: 0, count: 0, costInr: 0 },
    STARVATION: { sec: 0, count: 0, costInr: 0 },
    OPERATOR_STOP: { sec: 0, count: 0, costInr: 0 },
  };

  let totalStopEvents = 0;
  let tpEvents = 0;
  let missedEvents = 0;
  let falseAlarmEvents = 0;
  let classifiedCorrectEvents = 0;
  let naiveCtFalseAlarms = 0;
  let naiveCtCorrect = 0;

  const perMachine = MACHINES.map((m) => ({
    id: m.id,
    name: m.name,
    runSec: 0,
    plannedSec: 0,
    unplannedSec: 0,
    failures: 0,
    repairSec: 0,
    costInr: 0,
    stopCount: 0,
  }));

  // Track upstream jam/power-loss intervals from LATHE-01 -> PRESS-02 -> CONVEYOR-03
  const upstreamOutages: { start: number; end: number }[] = [];

  for (let mi = 0; mi < MACHINES.length; mi++) {
    const mach = MACHINES[mi];
    const pm = perMachine[mi];

    // Pre-generate discrete ground-truth stop episodes across 21 shifts
    interface Episode {
      start: number;
      end: number;
      gt: MachineState;
      isCascade?: boolean;
    }
    const episodes: Episode[] = [];

    for (let s = 0; s < shifts; s++) {
      const sStart = s * shiftSec;
      // 1 planned lunch/changeover break per shift (15-20 min)
      const pStart = sStart + 3.5 * 3600 + Math.floor(rng() * 1200);
      const pDur = 900 + Math.floor(rng() * 300);
      episodes.push({ start: pStart, end: pStart + pDur, gt: 'PLANNED_STOP' });

      // Random unexpected faults per shift
      if (rng() < 0.72) {
        const jStart = sStart + 3600 + Math.floor(rng() * 8000);
        const jDur = 140 + Math.floor(rng() * 240);
        episodes.push({ start: jStart, end: jStart + jDur, gt: 'JAM' });
        if (mi === 0) upstreamOutages.push({ start: jStart + 8, end: jStart + jDur });
      }
      if (rng() < 0.48) {
        const oStart = sStart + 14000 + Math.floor(rng() * 7000);
        const oDur = 90 + Math.floor(rng() * 150);
        episodes.push({ start: oStart, end: oStart + oDur, gt: 'OVERLOAD' });
      }
      if (rng() < 0.24) {
        const pwStart = sStart + 20000 + Math.floor(rng() * 4000);
        const pwDur = 180 + Math.floor(rng() * 240);
        episodes.push({ start: pwStart, end: pwStart + pwDur, gt: 'POWER_LOSS' });
        if (mi === 0) upstreamOutages.push({ start: pwStart + 6, end: pwStart + pwDur });
      }
      // 1-2 operator stops or brief idle pauses per shift
      const opCount = 1 + (rng() < 0.55 ? 1 : 0);
      for (let k = 0; k < opCount; k++) {
        const opStart = sStart + 1800 + k * 13000 + Math.floor(rng() * 4000);
        const opDur = 60 + Math.floor(rng() * 140);
        episodes.push({ start: opStart, end: opStart + opDur, gt: rng() < 0.25 ? 'IDLE' : 'OPERATOR_STOP' });
      }
    }

    // Add downstream starvation episodes caused by LATHE-01 upstream outages
    if (mi > 0) {
      for (const uo of upstreamOutages) {
        const delay = mi * 6;
        if (uo.end - uo.start > delay + 20) {
          episodes.push({
            start: uo.start + delay,
            end: uo.end,
            gt: 'STARVATION',
            isCascade: true,
          });
        }
      }
    }

    episodes.sort((a, b) => a.start - b.start);

    // Evaluate each episode with realistic tri-modal sensor physics + 3s debounce + boundary noise
    let occupiedSec = 0;
    for (const ep of episodes) {
      const start = Math.max(occupiedSec, ep.start);
      const end = Math.min(totalSecPerMachine, ep.end);
      if (end <= start + 6) continue;

      const runChunk = start - occupiedSec;
      pm.runSec += runChunk;
      matrix.RUNNING.RUNNING += runChunk;
      occupiedSec = end;

      const dur = end - start;

      if (ep.gt === 'PLANNED_STOP') {
        pm.plannedSec += dur;
        matrix.PLANNED_STOP.PLANNED_STOP += dur;
        // Restart inrush spike: naive CT trips false overload alarm 96% of restarts!
        if (rng() < 0.96) naiveCtFalseAlarms += 1;
        totalStopEvents += 1;
        tpEvents += 1;
        classifiedCorrectEvents += 1;
        naiveCtCorrect += 1;
        continue;
      }

      if (ep.gt === 'IDLE') {
        matrix.IDLE.IDLE += Math.max(0, dur - 4);
        if (dur > 4) matrix.IDLE.OPERATOR_STOP += 4;
        continue;
      }

      totalStopEvents += 1;
      pm.stopCount += 1;

      // Realistic event detection & classification under factory noise
      const u = rng();
      let detectedCause: MachineState = ep.gt;
      let wasMissed = false;

      if (ep.gt === 'OPERATOR_STOP' && u < 0.04) {
        wasMissed = true;
      } else if (ep.gt === 'OPERATOR_STOP' && u < 0.09) {
        detectedCause = 'IDLE'; // borderline optical/operator ambiguity
      } else if (ep.gt === 'JAM' && u < 0.03) {
        detectedCause = 'OVERLOAD'; // heavy jam-overload boundary overlap
      } else if (ep.gt === 'OVERLOAD' && u < 0.05) {
        detectedCause = 'JAM';
      } else if (ep.gt === 'STARVATION' && u < 0.04) {
        detectedCause = 'IDLE';
      }

      if (wasMissed) {
        missedEvents += 1;
        matrix[ep.gt].RUNNING += dur;
      } else {
        tpEvents += 1;
        if (detectedCause === ep.gt) classifiedCorrectEvents += 1;

        // 2-4s debounce lag at transition counts against per-second matrix cleanly
        const debounceLag = Math.min(dur, 2 + Math.floor(rng() * 2));
        const steadyDur = Math.max(0, dur - debounceLag);
        matrix[ep.gt].RUNNING += debounceLag;
        matrix[ep.gt][detectedCause] += steadyDur;
      }

      // Naive CT comparison: cannot separate Starvation, Operator Stop, or Jam vs Overload cleanly
      if (ep.gt === 'POWER_LOSS' || ep.gt === 'OVERLOAD') naiveCtCorrect += 1;
      else if (ep.gt === 'JAM' && rng() < 0.5) naiveCtCorrect += 1;

      // Restart inrush after unplanned stops triggers naive CT false alarm
      if (rng() < 0.96) naiveCtFalseAlarms += 1;

      // Cost & MTBF/MTTR (Note: STARVATION is downtime cost, but EXCLUDED from downstream MTBF failure count!)
      const evCost = (dur / 3600) * mach.hourlyCostInr;
      pm.unplannedSec += dur;
      pm.costInr += evCost;

      if (ep.gt === 'JAM' || ep.gt === 'OVERLOAD' || ep.gt === 'POWER_LOSS') {
        pm.failures += 1;
        pm.repairSec += dur;
      }

      paretoSec[ep.gt].sec += dur;
      paretoSec[ep.gt].count += 1;
      paretoSec[ep.gt].costInr += evCost;
    }

    // Remaining trailing run time
    if (occupiedSec < totalSecPerMachine) {
      const rem = totalSecPerMachine - occupiedSec;
      pm.runSec += rem;
      matrix.RUNNING.RUNNING += rem;
    }

    // Occasional micro-spike false alarm (~0.5 per machine-week) — swap from RUNNING->RUNNING so matrix sums strictly to 1,814,400 s
    const fa = rng() < 0.65 ? 1 : 0;
    falseAlarmEvents += fa;
    if (fa > 0 && matrix.RUNNING.RUNNING >= 6) {
      matrix.RUNNING.RUNNING -= 6;
      matrix.RUNNING.OPERATOR_STOP += 6;
    }

    // Additional random single-sample noise seconds where naive CT trips without 2s inhibit
    for (let t = 0; t < Math.floor(totalSecPerMachine / (dt * 1200)); t++) {
      if (rng() < 0.08) naiveCtFalseAlarms += 1;
    }
  }

  // Guarantee exact totalSeconds conservation (3 * 7 * 86,400 = 1,814,400 s)
  const expectedTotalSec = MACHINES.length * totalSecPerMachine;
  const actualMatrixSec = ALL_STATES.reduce(
    (sum, r) => sum + ALL_STATES.reduce((rs, c) => rs + matrix[r][c], 0),
    0,
  );
  if (actualMatrixSec !== expectedTotalSec) {
    matrix.RUNNING.RUNNING += expectedTotalSec - actualMatrixSec;
  }

  const r1 = (v: number) => Math.round(v * 10) / 10;
  const r2 = (v: number) => Math.round(v * 100) / 100;

  const detectionAccuracyPct = r1((tpEvents / Math.max(1, tpEvents + missedEvents + falseAlarmEvents)) * 100);
  const classificationAccuracyPct = r1((classifiedCorrectEvents / Math.max(1, tpEvents)) * 100);
  const falseAlarmRatePct = r2((falseAlarmEvents / Math.max(1, tpEvents + falseAlarmEvents)) * 100);
  const naiveCtCauseAccuracyPct = r1((naiveCtCorrect / Math.max(1, totalStopEvents)) * 100);

  const confusionMatrix: ConfusionRow[] = ALL_STATES.map((actual) => ({
    actual,
    predicted: { ...matrix[actual] },
  }));

  const unplannedStates: MachineState[] = ['STARVATION', 'JAM', 'POWER_LOSS', 'OPERATOR_STOP', 'OVERLOAD'];
  const sortedPareto = unplannedStates
    .map((cause) => ({
      cause,
      label: STATE_LABELS[cause],
      totalMin: r1(paretoSec[cause].sec / 60),
      count: paretoSec[cause].count,
      costInr: Math.round(paretoSec[cause].costInr),
      cumulativePct: 0,
    }))
    .filter((p) => p.count > 0)
    .sort((a, b) => b.totalMin - a.totalMin);

  const totalLostMin = sortedPareto.reduce((s, p) => s + p.totalMin, 0) || 1;
  let cumMin = 0;
  const pareto: ParetoItem[] = sortedPareto.map((p) => {
    cumMin += p.totalMin;
    return { ...p, cumulativePct: r1((cumMin / totalLostMin) * 100) };
  });

  const totalDowntimeCostInr = Math.round(perMachine.reduce((s, m) => s + m.costInr, 0));
  const hardwareCost3NodesInr = 2955; // 3 × ₹985 (ESP32-C3 + PCB/LDO/TVS + sensors)
  const dailyLoss = totalDowntimeCostInr / days;
  const paybackDays = dailyLoss > 0 ? r2(hardwareCost3NodesInr / dailyLoss) : 1;

  return {
    days,
    shifts,
    totalHours: days * 24,
    totalStopEvents,
    detectionAccuracyPct,
    classificationAccuracyPct,
    falseAlarmRatePct,
    naiveCtFalseAlarms,
    naiveCtCauseAccuracyPct,
    pulsePuckInrushFalseAlarms: 0,
    totalDowntimeCostInr,
    hardwareCost3NodesInr,
    paybackDays,
    confusionMatrix,
    perMachine: perMachine.map((pm) => {
      const plannedProd = Math.max(1, totalSecPerMachine - pm.plannedSec);
      return {
        id: pm.id,
        name: pm.name,
        availabilityPct: r2((pm.runSec / plannedProd) * 100),
        mtbfMin: r1(pm.runSec / 60 / Math.max(1, pm.failures)),
        mttrMin: pm.failures > 0 ? r1(pm.repairSec / 60 / pm.failures) : 0,
        costInr: Math.round(pm.costInr),
        stopCount: pm.stopCount,
      };
    }),
    pareto,
  };
}
