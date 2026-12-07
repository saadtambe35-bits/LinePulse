# LinePulse — Zero-Wire Clip-On Machine Stethoscope & Downtime Monitor

**OVERCLOCK 2027 · Domain 3 (Industrial Automation & Monitoring) · PS-04: Monitoring and Identification of Unexpected Industrial Machine Downtime**

LinePulse is a **₹865 clip-on industrial machine monitoring node** (prototype tier) and **interactive factory digital twin** that detects machine states, prevents start-up inrush false alarms, attributes upstream-to-downstream starvation cascades, and tracks Availability, MTBF, MTTR, and ₹ Downtime Pareto without touching 440V control panels.

---

## Key Features
- **Tri-Modal Non-Invasive Sensing:** Stray EM Flux (`SS49E` / optional `SCT-013` CT) + 3-Axis Vibration & Frame Temp (`MPU6050`) + High-Frequency Impact (`Piezo`) + Optical Tower-Lamp Reader (`TCS34725`).
- **30-Second Clip & Learn Auto-Baseline:** Captures per-machine nominal bands on attachment.
- **2s Inrush Inhibit + 3s Debounce FSM:** Eliminates motor start-up false alarms (`0` inrush false alarms across `144` restarts in 24h benchmark).
- **Pre-Failure Micro-Stop Precursor Detection:** Tracks cycle-time drift and rising vibration kurtosis before hard jams occur.
- **Edge-Only Tx + LittleFS Offline Buffer:** Buffers events locally during Wi-Fi drops (`QUEUED (LittleFS)`) and syncs cleanly on reconnect (`SYNCED`).
- **7-Day (21-Shift) Batch Validation & Confusion Matrix:** Built-in multi-day validation runner + standalone Python evaluation harness (`python_sim/generate_and_eval.py`).

---

## Run Locally

### 1. Interactive Web Digital Twin
```bash
npm install
npm run dev
```
Open `http://localhost:5173/`.

### 2. Python 24-Hour Multi-Shift Evaluation
```bash
python python_sim/generate_and_eval.py
```
Outputs `evaluation_report.json`, `stoppage_events.csv`, `telemetry_sample.csv`, and `pareto_and_timeline.png` in `python_sim/output/`.
