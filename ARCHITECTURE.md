# OVERCLOCK 2027 — Simulation Architecture (Chef's Master Blueprint)

**Problem Statement:** Domain 3 — PS-04: Monitoring & Identification of Unexpected Industrial Machine Downtime  
**Product Concept:** **PULSE-PUCK** — Zero-Wire Clip-On Industrial Machine Stethoscope (Prototype BOM: ₹865 | Industrial BOM: ₹2,420)

---

## 1. Folder Structure

```text
C:\Projects\OVERCLOCK\
├── ARCHITECTURE.md                         # This master file map & integration spec
├── RECIPES.md                              # 6 copy-pasteable prompts for block agents
├── RESOURCES\                              # Official PDFs (PS1, PS2, PPT template, Brochure)
├── python_sim\                             # [BLOCK 1] Python multi-shift validation & charts
│   └── generate_and_eval.py
└── src\                                    # Live Interactive Web Digital Twin (Slide 1 Link)
    ├── types\
    │   └── contracts.ts                    # [FROZEN] Shared interfaces, states, BOM constants
    ├── engine\                             # [BLOCK 2] Pure TypeScript physics + FSM engine
    │   ├── signalGenerator.ts
    │   └── classifierFsm.ts
    └── components\                         # UI Modules
        ├── ShopFloorTwin.tsx               # [BLOCK 3] 3-Machine line + Clip-On Puck twin
        ├── LiveOscilloscope.tsx            # [BLOCK 4] 4-channel waveforms + FSM trace
        ├── AnalyticsPareto.tsx             # [BLOCK 5] MTBF/MTTR/OEE + Pareto + ₹ Loss + CSV
        ├── JudgeControlBar.tsx             # [BLOCK 6] Fault injection + speed + sync bar
        └── BomAndArchitectureModal.tsx     # [BLOCK 6] Two-tier BOM + FSM logic modal
```

*(Once all 6 blocks are dropped into their target paths, the Chef creates `package.json`, `vite.config.ts`, `index.html`, `src/index.css`, `src/main.tsx`, and `src/App.tsx`, installs packages, runs typecheck + build + Python benchmark, and verifies everything end-to-end.)*

---

## 2. How the 6 Blocks Plug Together

1. **Block 1 (`python_sim/generate_and_eval.py`)** runs standalone in Python 3.11+ (`numpy`/`matplotlib` or pure stdlib fallback) to produce reproducible **72-hour (9-shift) synthetic datasets**, confusion matrices, **Detection Accuracy (%)**, **Cause Classification Accuracy (%)**, **MTBF/MTTR**, and **Pareto PNG charts** for your Round 1 PPT slides.
2. **Block 2 (`src/engine/signalGenerator.ts` + `src/engine/classifierFsm.ts`)** powers the live browser simulation. `App.tsx` ticks the simulation loop (`stepSimulation(...)`), passing `MachineSnapshot[]` and `StoppageEvent[]` down to the UI blocks.
3. **Block 3 (`ShopFloorTwin.tsx`)** renders the 3-machine line (`LATHE-01 → PRESS-02 → CONVEYOR-03`), the animated clip-on puck, Starvation Cascade arrows, and Double-Tap operator tagging.
4. **Block 4 (`LiveOscilloscope.tsx`)** renders real-time scrolling sensor channels for the selected machine plus the Debounce / Inrush Inhibit / Auto-Calibration bars and live FSM decision trace.
5. **Block 5 (`AnalyticsPareto.tsx`)** computes/displays **Shift KPIs** (Availability, MTBF, MTTR, Detection %, Classification %), **₹ Cost-of-Downtime ticker**, **Pareto chart**, **Event Timeline**, and **CSV Export**.
6. **Block 6 (`JudgeControlBar.tsx` + `BomAndArchitectureModal.tsx`)** lets judges inject faults, toggle Wi-Fi offline buffering, fast-forward shifts, and inspect the **₹865 vs ₹2,420 Two-Tier BOM** and **FSM Flowchart**.
