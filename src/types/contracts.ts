export type MachineId = 'LATHE-01' | 'PRESS-02' | 'CONVEYOR-03';

export type MachineState =
  | 'RUNNING'
  | 'IDLE'
  | 'PLANNED_STOP'
  | 'POWER_LOSS'
  | 'JAM'
  | 'OVERLOAD'
  | 'STARVATION'
  | 'OPERATOR_STOP';

export type TowerColor = 'GREEN' | 'AMBER' | 'RED' | 'OFF';

export type FaultScenario =
  | 'NORMAL'
  | 'JAM'
  | 'OVERLOAD'
  | 'STARVATION_CASCADE'
  | 'POWER_LOSS'
  | 'OPERATOR_STOP'
  | 'PLANNED_STOP'
  | 'MICRO_STOP_PRECURSOR';

export type OperatorReasonCode =
  | 'NONE'
  | 'TOOL_CHANGE'
  | 'MATERIAL_RELOAD'
  | 'PLANNED_BREAK'
  | 'MAINTENANCE'
  | 'UNSPECIFIED';

export interface MachineBaseline {
  idleEmFlux: number;
  runEmFlux: number;
  idleVibRms: number;
  runVibRms: number;
  nominalCycleSec: number;
  nominalTempC: number;
}

export interface SensorSample {
  timestampSec: number;
  machineId: MachineId;
  /** Normalized stray EM flux from SS49E Hall pickup (0 = mains off, ~0.25 = idle, ~1.0 = nominal load, >1.35 = overload/jam) */
  emFluxNorm: number;
  /** Vibration RMS in g from MPU6050 */
  vibrationRmsG: number;
  /** Spectral kurtosis (baseline ~3.0; >5.0 signals repetitive impact/chatter) */
  vibrationKurtosis: number;
  /** High-frequency piezo impact burst amplitude in mV */
  piezoBurstMv: number;
  /** Motor housing temperature in °C from MPU6050 die temp */
  frameTempC: number;
  /** Tower lamp RGB reading from TCS34725 */
  towerColor: TowerColor;
  /** Measured cycle time in seconds */
  cycleTimeSec: number;
  /** True when mains power is present */
  powerAvailable: boolean;
}

export interface PrecursorWarning {
  active: boolean;
  severity: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH';
  cycleDriftPct: number;
  kurtosisTrend: number;
  estimatedMinutesToJam: number | null;
  message: string;
}

export interface StoppageEvent {
  id: string;
  machineId: MachineId;
  cause: MachineState;
  groundTruthCause: MachineState;
  startSec: number;
  endSec: number | null;
  durationSec: number;
  costInr: number;
  isPlanned: boolean;
  confidence: number;
  linkedUpstreamMachine?: MachineId;
  reasonCode: OperatorReasonCode;
  synced: boolean;
}

export interface MachineSnapshot {
  id: MachineId;
  name: string;
  role: string;
  downstreamOf?: MachineId;
  hourlyDowntimeCostInr: number;
  baseline: MachineBaseline;
  currentSample: SensorSample;
  history: SensorSample[];
  detectedState: MachineState;
  groundTruthState: MachineState;
  stateConfidence: number;
  /** 0..100 progress through debounce window before state commit */
  debounceProgressPct: number;
  /** True during motor start-up inrush inhibit window */
  inrushInhibitActive: boolean;
  /** 0..100 progress of 30s Clip-and-Learn baseline calibration */
  calibrationProgressPct: number;
  precursor: PrecursorWarning;
  /** 0..100 overall mechanical/electrical health score */
  healthScore: number;
  wifiOnline: boolean;
  bufferedEventCount: number;
  /** Backup 18650 Li-Ion cell percentage */
  batteryPct: number;
  /** Human-readable FSM decision trace lines */
  lastDecisionTrace: string[];
}

export interface ParetoItem {
  cause: MachineState;
  label: string;
  totalMin: number;
  count: number;
  costInr: number;
  cumulativePct: number;
}

export interface ShiftKpis {
  availabilityPct: number;
  mtbfMin: number;
  mttrMin: number;
  totalRunSec: number;
  totalPlannedStopSec: number;
  totalUnexpectedStopSec: number;
  totalCostInr: number;
  /** Null until at least 1 stoppage has occurred */
  detectionAccuracyPct: number | null;
  /** Null until at least 1 stoppage has occurred */
  classificationAccuracyPct: number | null;
  falseAlarmCount: number;
  totalStopCount: number;
  failureCount: number;
  pareto: ParetoItem[];
}

export interface ConfusionRow {
  actual: MachineState;
  predicted: Record<MachineState, number>;
}

export interface BatchSimReport {
  days: number;
  shifts: number;
  totalHours: number;
  totalStopEvents: number;
  detectionAccuracyPct: number;
  classificationAccuracyPct: number;
  falseAlarmRatePct: number;
  naiveCtFalseAlarms: number;
  naiveCtCauseAccuracyPct: number;
  pulsePuckInrushFalseAlarms: number;
  totalDowntimeCostInr: number;
  hardwareCost3NodesInr: number;
  paybackDays: number;
  confusionMatrix: ConfusionRow[];
  perMachine: {
    id: MachineId;
    name: string;
    availabilityPct: number;
    mtbfMin: number;
    mttrMin: number;
    costInr: number;
    stopCount: number;
  }[];
  pareto: ParetoItem[];
}

export interface BomItem {
  component: string;
  role: string;
  prototypeSpec: string;
  prototypeCostInr: number;
  industrialSpec: string;
  industrialCostInr: number;
}

export const STATE_LABELS: Record<MachineState, string> = {
  RUNNING: 'Running',
  IDLE: 'Idle',
  PLANNED_STOP: 'Planned Stop',
  POWER_LOSS: 'Power Loss',
  JAM: 'Mechanical Jam',
  OVERLOAD: 'Motor Overload',
  STARVATION: 'Material Starvation',
  OPERATOR_STOP: 'Operator Stop',
};

export const TWO_TIER_BOM: BomItem[] = [
  {
    component: 'MCU & Edge Brain',
    role: 'DSP, FSM, LittleFS Ring Buffer, Wi-Fi/BLE',
    prototypeSpec: 'ESP32-C3 SuperMini (4MB Flash)',
    prototypeCostInr: 210,
    industrialSpec: 'ESP32-S3 + RS-485 / LoRa SX1278 Module',
    industrialCostInr: 650,
  },
  {
    component: 'Vibration + Thermal',
    role: 'RMS, Kurtosis, Double-Tap & Frame Temp',
    prototypeSpec: 'MPU6050 3-Axis IMU + Die Temp',
    prototypeCostInr: 100,
    industrialSpec: 'Industrial MEMS (ADXL345 / IIS3DWB) + PT100',
    industrialCostInr: 480,
  },
  {
    component: 'Current / EM Pickup',
    role: 'Non-invasive motor load & power-loss sensing',
    prototypeSpec: 'SS49E Linear Hall (Stray EM Flux)',
    prototypeCostInr: 45,
    industrialSpec: 'Shielded Split-Core CT / Industrial Hall',
    industrialCostInr: 350,
  },
  {
    component: 'Acoustic Impact',
    role: 'High-freq chatter & sudden jam burst',
    prototypeSpec: 'Piezo Contact Disc + 1MΩ Resistor',
    prototypeCostInr: 20,
    industrialSpec: 'Encapsulated Piezo / Ultrasonic Transducer',
    industrialCostInr: 180,
  },
  {
    component: 'Tower-Lamp Reader',
    role: 'Contactless Red/Amber/Green state detection',
    prototypeSpec: 'TCS34725 RGB Color Sensor',
    prototypeCostInr: 180,
    industrialSpec: 'Optical Fiber Light-Pipe + RGB Photodiode',
    industrialCostInr: 260,
  },
  {
    component: 'Power & Backup',
    role: 'Survives grid cuts to log POWER_LOSS & alert',
    prototypeSpec: 'TP4056 + 18650 Li-Ion Cell + Holder',
    prototypeCostInr: 170,
    industrialSpec: '24V DC Industrial Buck + Supercap / LiFePO4',
    industrialCostInr: 280,
  },
  {
    component: 'Mount & Enclosure',
    role: '10-sec magnetic clip-on & local status',
    prototypeSpec: '2× Neodymium Magnets + Buzzer + LED + Box',
    prototypeCostInr: 140,
    industrialSpec: 'IP65 Die-Cast / ASA Magnetic Housing',
    industrialCostInr: 220,
  },
];
