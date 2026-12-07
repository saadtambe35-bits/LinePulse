# OVERCLOCK 2027 — Chef's 6 Block Recipes

Copy each **Recipe Prompt** below and give it to any AI agent (each agent works on one block independently).  
Save each output to the exact file path listed, then hand them back to the **Chef** to assemble, compile, and test.

---

## Recipe 1 — Python Multi-Shift Synthetic Simulator & Accuracy Evaluator
**Target File:** `C:\Projects\OVERCLOCK\python_sim\generate_and_eval.py`

### Prompt to Copy:
> Create a self-contained Python 3.11+ script at `python_sim/generate_and_eval.py` for **OVERCLOCK 2027 (Domain 3 PS-04: Monitoring and Identification of Unexpected Industrial Machine Downtime)**.
>
> **Requirements:**
> 1. Use Python standard library (`math`, `random`, `csv`, `json`, `pathlib`, `collections`) — and optionally `matplotlib` inside a `try/except ImportError` block (generate crisp SVG charts via pure Python if `matplotlib` is missing so it never crashes).
> 2. Simulate **3 legacy industrial machines** (`LATHE-01`, `PRESS-02`, `CONVEYOR-03`) over **3 shifts (24 hours = 86,400 seconds)** at 1-second resolution, producing tri-modal non-invasive signals for our clip-on **PULSE-PUCK** (`₹865` ESP32-C3 sensor node):
>    - `em_flux_norm` (SS49E Hall stray EM flux: `0` power off, `~0.25` idle, `~1.0` running, `>1.35` overload/jam)
>    - `vib_rms_g` (MPU6050 vibration RMS)
>    - `vib_kurtosis` (baseline `~3.0`, rises `>5.0` during micro-stop precursors / jams)
>    - `piezo_mv` (acoustic impact spike mV)
>    - `frame_temp_c` (MPU6050 die temp)
>    - `tower_color` (`GREEN`, `AMBER`, `RED`, `OFF`)
>    - `cycle_time_sec` and `power_available`
> 3. Inject realistic events across the 3 shifts: `PLANNED_STOP`, `POWER_LOSS`, `JAM` (including upstream `LATHE-01` jam causing downstream `STARVATION` on `PRESS-02`), `OVERLOAD`, `OPERATOR_STOP`, plus **1.5-second motor start-up inrush spikes** (which must NOT cause false overload alarms!) and realistic Gaussian noise.
> 4. Implement our **Debounced Finite State Machine (FSM) + Start-Up Inrush Inhibit + Tri-Modal Classifier** and evaluate it against ground truth, printing and saving to `python_sim/output/`:
>    - `telemetry_sample.csv` (first 3,600 rows for inspection)
>    - `stoppage_events.csv` (all detected stops with start, end, duration, cause, cost in ₹, linked upstream cause)
>    - `evaluation_report.json` containing:
>      - `detection_accuracy_pct` (target ~97–99%)
>      - `classification_accuracy_pct` (target ~93–97%)
>      - `false_alarm_rate_pct`
>      - `confusion_matrix` across all 8 states
>      - Per-machine `availability_pct`, `mtbf_min`, `mttr_min`, `total_cost_inr`
>      - `pareto` list sorted by lost minutes descending with `cumulative_pct`
>    - A Pareto chart + Shift Timeline image (`pareto_and_timeline.png` or `.svg`).
> 5. Print a clean summary table to stdout when executed with `python python_sim/generate_and_eval.py`.

---

## Recipe 2 — Browser Simulation Physics & Debounced FSM Engine (TypeScript)
**Target Files:**
- `C:\Projects\OVERCLOCK\src\engine\signalGenerator.ts`
- `C:\Projects\OVERCLOCK\src\engine\classifierFsm.ts`

### Prompt to Copy:
> Build the pure TypeScript simulation engine (zero React imports) inside `src/engine/signalGenerator.ts` and `src/engine/classifierFsm.ts`, importing all types from `../types/contracts`.
>
> **Exact Frozen Contracts (`../types/contracts`):**
> - `MachineId`: `'LATHE-01' | 'PRESS-02' | 'CONVEYOR-03'`
> - `MachineState`: `'RUNNING' | 'IDLE' | 'PLANNED_STOP' | 'POWER_LOSS' | 'JAM' | 'OVERLOAD' | 'STARVATION' | 'OPERATOR_STOP'`
> - `TowerColor`: `'GREEN' | 'AMBER' | 'RED' | 'OFF'`
> - `FaultScenario`: `'NORMAL' | 'JAM' | 'OVERLOAD' | 'STARVATION_CASCADE' | 'POWER_LOSS' | 'OPERATOR_STOP' | 'PLANNED_STOP' | 'MICRO_STOP_PRECURSOR'`
> - `OperatorReasonCode`: `'NONE' | 'TOOL_CHANGE' | 'MATERIAL_RELOAD' | 'PLANNED_BREAK' | 'MAINTENANCE' | 'UNSPECIFIED'`
> - `SensorSample`, `PrecursorWarning`, `StoppageEvent`, `MachineSnapshot`, `ShiftKpis`, `ParetoItem`, `STATE_LABELS` are all defined in `../types/contracts`.
>
> **Exact Exports Required in `src/engine/signalGenerator.ts`:**
> 1. `export function createInitialMachines(): MachineSnapshot[]` — creates 3 machines (`LATHE-01` CNC Lathe ₹1,800/hr, `PRESS-02` Hydraulic Press ₹2,400/hr with `downstreamOf: 'LATHE-01'`, `CONVEYOR-03` Packaging Line ₹1,200/hr with `downstreamOf: 'PRESS-02'`), each initialized with realistic baseline, `history: []`, `healthScore: 98`, `batteryPct: 96`, `wifiOnline: true`, `calibrationProgressPct: 100`.
> 2. `export function generateNextSample(machine: MachineSnapshot, scenario: FaultScenario, simSec: number, upstreamState?: MachineState): { sample: SensorSample; groundTruth: MachineState; precursorDriftPct: number }` — produces realistic noisy tri-modal samples (`emFluxNorm`, `vibrationRmsG`, `vibrationKurtosis`, `piezoBurstMv`, `frameTempC`, `towerColor`, `cycleTimeSec`, `powerAvailable`). Handle:
>    - `MICRO_STOP_PRECURSOR`: gradually increases `cycleTimeSec` (+10% to +32%) and `vibrationKurtosis` (3.0 -> 6.8) before jamming.
>    - `STARVATION_CASCADE`: if upstream is `JAM`/`OVERLOAD`/`POWER_LOSS`, downstream automatically enters `STARVATION` after ~6s (motor idling at low EM flux ~0.25, low vibration, AMBER lamp).
>    - Periodic brief 2s start-up inrush spikes when resuming from stop.
>
> **Exact Exports Required in `src/engine/classifierFsm.ts`:**
> 1. `export interface EngineState { machines: MachineSnapshot[]; events: StoppageEvent[]; simSec: number; activeScenario: FaultScenario; scenarioRemainingSec: number; wifiOnline: boolean; }`
> 2. `export function createInitialEngineState(): EngineState`
> 3. `export function stepSimulation(state: EngineState, dtSec?: number): EngineState` — advances by `dtSec` (default 1), runs 30s auto-calibration if `< 100%`, applies start-up inrush inhibit (2s) + 3s debounce window (`debounceProgressPct`), classifies `detectedState`, logs `lastDecisionTrace` explanations, detects `PrecursorWarning`, updates `healthScore` & `batteryPct` (drains slowly during `POWER_LOSS`), tracks `StoppageEvent`s (marking `synced: false` & incrementing `bufferedEventCount` when `!wifiOnline`, and flushing when `wifiOnline` returns!), and links `linkedUpstreamMachine` on starvation cascades. Keep `history` capped at last 90 samples.
> 4. `export function triggerScenario(state: EngineState, scenario: FaultScenario, targetMachine?: MachineId, durationSec?: number): EngineState`
> 5. `export function toggleWifi(state: EngineState): EngineState`
> 6. `export function triggerDoubleTapReason(state: EngineState, machineId: MachineId, reason: OperatorReasonCode): EngineState`
> 7. `export function recalibrateMachine(state: EngineState, machineId: MachineId): EngineState` (resets `calibrationProgressPct` to `0` to demo 30s Clip-and-Learn).
> 8. `export function computeShiftKpis(state: EngineState): ShiftKpis` (computes `availabilityPct`, `mtbfMin`, `mttrMin`, `totalCostInr`, `detectionAccuracyPct`, `classificationAccuracyPct`, `falseAlarmCount`, and sorted `pareto` with `cumulativePct`).

---

## Recipe 3 — Interactive 3-Machine Shop Floor & Clip-On Puck Twin
**Target File:** `C:\Projects\OVERCLOCK\src\components\ShopFloorTwin.tsx`

### Prompt to Copy:
> Create `src/components/ShopFloorTwin.tsx` using **React + TypeScript + Tailwind CSS only** (inline SVGs for icons/graphics — zero external icon or chart packages). Import types from `../types/contracts` (`MachineSnapshot`, `MachineId`, `OperatorReasonCode`, `STATE_LABELS`).
>
> **Exact Export Required:**
> ```tsx
> export interface ShopFloorTwinProps {
>   machines: MachineSnapshot[];
>   selectedMachineId: MachineId;
>   onSelectMachine: (id: MachineId) => void;
>   onDoubleTapPuck: (id: MachineId, reason: OperatorReasonCode) => void;
>   onRecalibrate: (id: MachineId) => void;
> }
> export const ShopFloorTwin: React.FC<ShopFloorTwinProps> = ...
> ```
>
> **UI & Visual Requirements (Dark Industrial SCADA Aesthetic — slate-950/900 cards, amber/emerald/rose/cyan status accents):**
> 1. Render the 3-machine sequential production line (`LATHE-01` → `PRESS-02` → `CONVEYOR-03`) with animated flow connectors between machines. If a downstream machine is in `STARVATION` caused by upstream `JAM`/`OVERLOAD`/`POWER_LOSS`, highlight the connecting arrow in pulsing amber/red with a `"STARVATION CASCADE"` badge!
> 2. Inside each machine card, render:
>    - Visual **Clip-On PULSE-PUCK** snapped onto the machine casing (showing its live LED color matching `detectedState`, 18650 battery %, Wi-Fi online vs. `"LittleFS Buffered: N"` badge when offline, and a `"30s Clip & Learn"` calibration progress bar when `< 100%`).
>    - State pill (`detectedState` label + `stateConfidence%`), `healthScore` bar, and live sensor mini-readouts (`EM Flux`, `Vib g`, `Temp °C`, `Tower`).
>    - If `precursor.active`, display a prominent flashing warning banner (`"PRECURSOR: Imminent Jam in ~X min (+drift%)"`).
>    - Interactive **"Double-Tap Puck"** quick selector (`Tool Change`, `Material Reload`, `Planned Break`, `Maintenance`) + **"Re-Calibrate (30s)"** button (`e.stopPropagation()` so clicking buttons doesn't break selection).
> 3. Clicking a card selects that machine (`selectedMachineId`) with a crisp cyan/amber highlight border.

---

## Recipe 4 — Tri-Modal Live Oscilloscope & FSM Decision Inspector
**Target File:** `C:\Projects\OVERCLOCK\src\components\LiveOscilloscope.tsx`

### Prompt to Copy:
> Create `src/components/LiveOscilloscope.tsx` using **React + TypeScript + Tailwind CSS + inline SVG charts only** (zero external chart/icon libraries). Import `MachineSnapshot` and `STATE_LABELS` from `../types/contracts`.
>
> **Exact Export Required:**
> ```tsx
> export interface LiveOscilloscopeProps {
>   machine: MachineSnapshot;
> }
> export const LiveOscilloscope: React.FC<LiveOscilloscopeProps> = ...
> ```
>
> **UI & Functional Requirements:**
> 1. Header showing selected machine name, `detectedState` vs `groundTruthState` match badge, `stateConfidence%`, and two live status pills:
>    - **Start-Up Inrush Inhibit** (`ACTIVE` when `machine.inrushInhibitActive`, explaining 2s transient suppression)
>    - **Debounce Window** (progress bar showing `machine.debounceProgressPct`%)
> 2. **4 Synchronized Real-Time SVG Sparkline/Oscilloscope Plots** from `machine.history` (up to 90 points):
>    - **Channel 1: Stray EM Flux (`emFluxNorm`)** with dashed threshold lines at `0.1` (Power Loss) and `1.35` (Overload/Jam).
>    - **Channel 2: Vibro-Acoustic (`vibrationRmsG` + `vibrationKurtosis`)** highlighting high kurtosis (`>5.0`) spikes.
>    - **Channel 3: Piezo High-Freq Burst (`piezoBurstMv`) & Frame Temp (`frameTempC` °C)** showing thermal-overload correlation.
>    - **Channel 4: Optical Tower Lamp (`towerColor`)** rendered as a color-coded timeline strip (`GREEN` / `AMBER` / `RED` / `OFF`) + `cycleTimeSec` readout.
> 3. **Live Edge FSM Decision Trace** panel displaying `machine.lastDecisionTrace` lines in monospace telemetry format, so judges can see *exactly why* the algorithm chose the current state.

---

## Recipe 5 — Shift KPIs, Downtime Pareto, ₹ Loss Ticker & CSV Export
**Target File:** `C:\Projects\OVERCLOCK\src\components\AnalyticsPareto.tsx`

### Prompt to Copy:
> Create `src/components/AnalyticsPareto.tsx` using **React + TypeScript + Tailwind CSS + inline SVGs only** (zero external chart/icon packages). Import `ShiftKpis`, `StoppageEvent`, `STATE_LABELS` from `../types/contracts`.
>
> **Exact Export Required:**
> ```tsx
> export interface AnalyticsParetoProps {
>   kpis: ShiftKpis;
>   events: StoppageEvent[];
>   simSec: number;
> }
> export const AnalyticsPareto: React.FC<AnalyticsParetoProps> = ...
> ```
>
> **UI & Functional Requirements:**
> 1. **Top KPI Strip (6 metric cards):**
>    - **Availability (%)**
>    - **MTBF (min)**
>    - **MTTR (min)**
>    - **Live ₹ Cost-of-Downtime Ticker** (`₹` formatted with `en-IN` commas)
>    - **Detection Accuracy (%)** & **Cause Classification Accuracy (%)** + `False Alarms` badge
> 2. **Downtime Pareto Chart (SVG / Tailwind):**
>    - Bars sorted descending by `totalMin` (and showing `₹ cost` + `count`) overlaid with the **cumulative % curve (`cumulativePct`)** and an 80% threshold line!
> 3. **Stoppage Event Log & Timeline Table:**
>    - Shows recent `events` (newest first): Machine, Root Cause (`STATE_LABELS[cause]`), Upstream Link badge if `linkedUpstreamMachine` is set (`"Cascade from LATHE-01"`), Duration, Cost (₹), Operator Reason Code, and Sync Status (`Synced` green vs `Buffered in LittleFS` amber).
> 4. **"Export Shift CSV" Button:** Triggers a real browser download of `pulse_puck_shift_report.csv` containing all `events` + KPI summary.

---

## Recipe 6 — Judge Control Deck & Two-Tier BOM / FSM Modal
**Target Files:**
- `C:\Projects\OVERCLOCK\src\components\JudgeControlBar.tsx`
- `C:\Projects\OVERCLOCK\src\components\BomAndArchitectureModal.tsx`

### Prompt to Copy:
> Create two clean components using **React + TypeScript + Tailwind CSS + inline SVGs only**: `src/components/JudgeControlBar.tsx` and `src/components/BomAndArchitectureModal.tsx`. Import `FaultScenario`, `TWO_TIER_BOM` from `../types/contracts`.
>
> **Exact Exports Required:**
> 1. In `src/components/JudgeControlBar.tsx`:
> ```tsx
> export interface JudgeControlBarProps {
>   activeScenario: FaultScenario;
>   simSpeed: 1 | 5 | 20;
>   isPaused: boolean;
>   wifiOnline: boolean;
>   bufferedCount: number;
>   onTriggerScenario: (s: FaultScenario) => void;
>   onChangeSpeed: (s: 1 | 5 | 20) => void;
>   onTogglePause: () => void;
>   onToggleWifi: () => void;
>   onOpenBomModal: () => void;
>   onReset: () => void;
> }
> export const JudgeControlBar: React.FC<JudgeControlBarProps> = ...
> ```
> Render a sleek sticky control header/bar with:
> - Branding: **PULSE-PUCK // OVERCLOCK 2027 (D3-PS04)** + **"Prototype ₹865 | Industrial ₹2,420"** button (`onOpenBomModal`).
> - One-click Judge Scenario buttons: `Normal Run`, `Mechanical Jam`, `Motor Overload`, `Starvation Cascade`, `440V Power Cut`, `Operator Stop`, `Planned Stop`, `Micro-Stop Precursor`.
> - Speed toggles (`1x`, `5x`, `20x`), `Pause/Resume`, `Wi-Fi Online / Drop Wi-Fi (Buffered: N)`, and `Reset`.
>
> 2. In `src/components/BomAndArchitectureModal.tsx`:
> ```tsx
> export interface BomAndArchitectureModalProps {
>   isOpen: boolean;
>   onClose: () => void;
> }
> export const BomAndArchitectureModal: React.FC<BomAndArchitectureModalProps> = ...
> ```
> When `isOpen` is true, render a clean modal with two tabs:
> - **Tab 1 — Two-Tier Hardware BOM:** Render `TWO_TIER_BOM` comparing **24h Hackathon Prototype (Total ₹865)** vs **Industrial Production Spec (Total ₹2,420)** vs **Traditional PLC Retrofit (₹25,000+)**, highlighting FCRIT 5V safety compliance.
> - **Tab 2 — FSM & Edge Architecture Flowchart:** Clean inline SVG diagram showing `Tri-Modal Sensors → 30s Auto-Baseline → Inrush Inhibit + Debounce FSM → Precursor & Cause Classifier → LittleFS Offline Buffer → Wi-Fi/LoRa Dashboard`.
