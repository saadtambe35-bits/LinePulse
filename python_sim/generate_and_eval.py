#!/usr/bin/env python3
"""
Domain 3 / PS-04 — Monitoring and Identification of Unexpected Industrial Machine Downtime

LinePulse (INR 985 ESP32-C3 clip-on node, +INR 380 optional SCT-013 CT) simulation + evaluation harness.
Primary power: 5V Aux / DIN-Rail + 18650 Li-Ion UPS (~48-60h outage backup).

What this script does
---------------------
1. Simulates 3 legacy machines (LATHE-01, PRESS-02, CONVEYOR-03) over 3 shifts
   (24 h = 86,400 s) at 1 s resolution with tri-modal, non-invasive signals:
     power mode     : em_flux_norm (SS49E), power_available
     mechanical mode: vib_rms_g, vib_kurtosis, frame_temp_c (MPU6050)
     acoustic mode  : piezo_mv
     plus tower_color and cycle_time_sec.
2. Injects ground-truth events: PLANNED_STOP, POWER_LOSS, JAM, OVERLOAD,
   OPERATOR_STOP, IDLE, upstream-jam -> downstream STARVATION cascades, and
   1.5 s motor start-up inrush spikes at every restart (these must never raise
   an overload alarm), on top of Gaussian noise, impulse noise and dropouts.
3. Runs the PULSE-PUCK logic: Debounced FSM + Start-Up Inrush Inhibit +
   Tri-Modal event classifier, then scores it against ground truth.
4. Writes CSV / JSON / chart artefacts into python_sim/output/.

Run:  python python_sim/generate_and_eval.py [--seed N] [--no-matplotlib]

Standard library only. matplotlib is optional (PNG); without it a pure-Python
SVG chart is written instead, so the script never crashes on a missing import.

Honesty note: every metric is computed from the simulated signals. The
"FIELD DIFFICULTY KNOBS" below set how ambiguous the simulated shop floor is
(e.g. E-stops that look like jams, idle lamps left on amber). They are
documented simulation assumptions, not field-validated numbers.
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import random
import sys
from collections import Counter
from dataclasses import dataclass, field
from pathlib import Path

# ----------------------------------------------------------------------------
# Constants
# ----------------------------------------------------------------------------
SEED = 2027
DAY_S = 86_400
SHIFT_S = 28_800
CLOCK_START_S = 6 * 3600          # t = 0 is 06:00 (start of SHIFT-A)
SHIFT_NAMES = ["SHIFT-A", "SHIFT-B", "SHIFT-C"]
SAMPLE_ROWS = 3_600               # telemetry_sample.csv length
HARDWARE_COST_INR = 865           # per PULSE-PUCK node

MACHINES = ["LATHE-01", "PRESS-02", "CONVEYOR-03"]
UPSTREAM = {"PRESS-02": "LATHE-01", "CONVEYOR-03": "PRESS-02"}
DOWNSTREAM = {u: d for d, u in UPSTREAM.items()}
STARVE_BUFFER_S = {"PRESS-02": 30, "CONVEYOR-03": 20}   # WIP buffer before starving
STARVE_RECOVERY_S = (8, 14)                             # refill delay after upstream restarts

STATES = ["RUNNING", "IDLE", "PLANNED_STOP", "POWER_LOSS",
          "JAM", "OVERLOAD", "OPERATOR_STOP", "STARVATION"]
(RUNNING, IDLE, PLANNED_STOP, POWER_LOSS,
 JAM, OVERLOAD, OPERATOR_STOP, STARVATION) = range(8)
UNPLANNED = {POWER_LOSS, JAM, OVERLOAD, OPERATOR_STOP, STARVATION}
DOWNTIME = UNPLANNED | {PLANNED_STOP}
FAILURE_CAUSES = {POWER_LOSS, JAM, OVERLOAD, OPERATOR_STOP}   # STARVATION is not a machine failure
TOWER = ("GREEN", "AMBER", "RED", "OFF")

# ----------------------------------------------------------------------------
# FIELD DIFFICULTY KNOBS (simulation assumptions)
# ----------------------------------------------------------------------------
K = {
    "P_PRECURSOR": 0.80,        # hard jams preceded by a kurtosis/piezo precursor
    "P_PRECURSOR_SOFT": 0.45,   # soft jams that creep in (precursor optional)
    "P_SOFT_JAM": 0.35,         # jam without a stall-current surge (em stays < 1.35)
    "P_WEAK_SIGNATURE": 0.75,   # soft jams with weak post-trip kurtosis
    "P_ESTOP": 0.25,            # operator stops done with the red E-stop (tower RED)
    "P_ESTOP_NOISE": 0.50,      # E-stops triggered after operator hears grinding (looks like a jam)
    "P_MICRO_STOP": 0.15,       # operator micro-stops of 2-8 s
    "P_IDLE_AMBER": 0.03,       # idle periods where the stack light was left on amber
    "P_TOWER_MISREAD": 0.004,   # per-second tower colour misread
    "P_EM_IMPULSE": 4e-4,       # single-sample EM spike (noise)
    "P_EM_DROPOUT": 2e-4,       # single-sample EM dropout (noise)
    "P_POWER_GLITCH": 1.5e-4,   # single-sample power_available glitch
}
EVENT_COUNTS = {   # per machine: jams, overloads, operator stops, near-miss precursors, idle blocks
    "LATHE-01": dict(jam=6, overload=3, operator=9, nearmiss=6, idle=14),
    "PRESS-02": dict(jam=5, overload=4, operator=8, nearmiss=6, idle=16),
    "CONVEYOR-03": dict(jam=4, overload=2, operator=7, nearmiss=5, idle=12),
}

# Detector thresholds (what PULSE-PUCK firmware would use)
OFF_TH, LOW_TH, OVER_TH = 0.10, 0.65, 1.35
PERSIST = {"RUN": 3, "LOW": 5, "OFF": 3, "OVER": 2}   # debounce, in seconds
INRUSH_INHIBIT_S = 3                                    # > 1.5 s inrush + settling
MERGE_GAP_S = 10                                        # re-trigger hold-off: stops closer than this are one event
KURT_WARN = 5.0


@dataclass(frozen=True)
class Profile:
    run_vib: float
    idle_vib: float
    cycle_s: float
    piezo_base: float
    impact_p: float
    impact_amp: tuple
    temp_rise: float
    cost_per_min: float      # illustrative contribution-margin loss, INR per minute


PROFILES = {
    "LATHE-01": Profile(0.46, 0.040, 38.0, 9.0, 0.020, (25, 45), 13.0, 52.0),
    "PRESS-02": Profile(0.82, 0.050, 6.5, 10.0, 0.150, (100, 160), 16.0, 95.0),
    "CONVEYOR-03": Profile(0.27, 0.035, 11.0, 6.0, 0.030, (15, 30), 9.0, 120.0),
}

PLANNED_EXTRA = {   # machine-specific planned maintenance: (shift idx, offset s, duration s, kind)
    "LATHE-01": (1, 3600, 1200, "IDLE_LIKE"),     # tool change
    "PRESS-02": (2, 10800, 2400, "OFF"),          # lubrication
    "CONVEYOR-03": (0, 18000, 1500, "OFF"),       # belt inspection
}
COLORS = {"RUNNING": "#2e9e5b", "IDLE": "#a8d5b4", "PLANNED_STOP": "#5b8def",
          "POWER_LOSS": "#2b2b2b", "JAM": "#d62f2f", "OVERLOAD": "#f28c28",
          "OPERATOR_STOP": "#a35bd6", "STARVATION": "#f0c43c"}


# ----------------------------------------------------------------------------
# Helpers
# ----------------------------------------------------------------------------
def clock(t: int) -> str:
    s = (CLOCK_START_S + int(t)) % 86_400
    return f"{s // 3600:02d}:{s % 3600 // 60:02d}:{s % 60:02d}"


def shift_of(t: int) -> str:
    return SHIFT_NAMES[min(int(t) // SHIFT_S, 2)]


def mean(xs) -> float:
    xs = list(xs)
    return sum(xs) / len(xs) if xs else 0.0


def median3(a, b, c) -> float:
    return sorted((a, b, c))[1]


@dataclass
class TruthEvent:
    machine: str
    state: int
    start: int
    end: int
    meta: dict = field(default_factory=dict)

    @property
    def dur(self) -> int:
        return self.end - self.start


# ----------------------------------------------------------------------------
# 1. Ground-truth event plan
# ----------------------------------------------------------------------------
def planned_windows(m: str):
    stagger = {"LATHE-01": 0, "PRESS-02": 150, "CONVEYOR-03": 300}[m]
    w = []
    for k in range(3):
        b = k * SHIFT_S
        if k:
            w.append((b, b + 300, "IDLE_LIKE"))                                  # shift handover
        w.append((b + 7200 + stagger, b + 8100 + stagger, "IDLE_LIKE"))          # tea 1
        w.append((b + 14400 + stagger, b + 16200 + stagger, "OFF"))              # meal, machine off
        w.append((b + 21600 + stagger, b + 22500 + stagger, "IDLE_LIKE"))        # tea 2
    sh, off, dur, kind = PLANNED_EXTRA[m]
    a = sh * SHIFT_S + off
    w.append((a, a + dur, kind))
    return w


def plan_cascade(m: str, s: int, e: int, rng: random.Random):
    """Starvation windows caused downstream by a jam on machine m."""
    out, cur = [], (m, s, e)
    while cur[0] in DOWNSTREAM:
        d = DOWNSTREAM[cur[0]]
        buf = STARVE_BUFFER_S[d]
        if cur[2] - cur[1] <= buf + 12:
            break
        ss = cur[1] + buf + rng.randint(-3, 3)
        se = cur[2] + rng.randint(*STARVE_RECOVERY_S)
        out.append((d, ss, se, cur[0]))
        cur = (d, ss, se)
    return out


def jam_variant(rng, force_hard=False):
    soft = (not force_hard) and rng.random() < K["P_SOFT_JAM"]
    weak = soft and rng.random() < K["P_WEAK_SIGNATURE"]
    p_pre = K["P_PRECURSOR_SOFT"] if soft else K["P_PRECURSOR"]
    has_pre = force_hard or rng.random() < p_pre
    return dict(soft=soft, weak=weak,
                pre_len=rng.randint(6, 25) if has_pre else 0,
                pre_peak=rng.uniform(2.4, 4.8),
                stall_len=rng.randint(4, 8),
                stall_em=rng.uniform(1.15, 1.28) if soft else rng.uniform(1.5, 1.9))


class Plan:
    def __init__(self, rng):
        self.rng = rng
        self.reserved = {m: bytearray(DAY_S) for m in MACHINES}
        self.events = {m: [] for m in MACHINES}
        self.nearmiss = {m: [] for m in MACHINES}

    def free(self, m, a, b, pre=45, post=45):
        a, b = max(0, a - pre), min(DAY_S, b + post)
        return self.reserved[m].find(1, a, b) == -1

    def reserve(self, m, a, b):
        a, b = max(0, a), min(DAY_S, b)
        if b > a:
            self.reserved[m][a:b] = b"\x01" * (b - a)

    def add(self, m, state, s, e, **meta):
        ev = TruthEvent(m, state, s, e, meta)
        self.events[m].append(ev)
        self.reserve(m, s, e)
        return ev

    def place_jam(self, m, s, dur, var):
        pre = var["pre_len"]
        if s - pre < 60 or s + dur > DAY_S - 240:
            return False
        if not self.free(m, s - pre, s + dur):
            return False
        casc = plan_cascade(m, s, s + dur, self.rng)
        for d, ss, se, _ in casc:
            if not self.free(d, ss, se):
                return False
        self.add(m, JAM, s, s + dur, **var)
        self.reserve(m, s - pre, s)
        for d, ss, se, up in casc:
            self.add(d, STARVATION, ss, se, upstream=up, upstream_start=s)
        return True


def scatter(n, attempt, tries=800):
    placed = 0
    for _ in range(n):
        for _ in range(tries):
            if attempt():
                placed += 1
                break
    return placed


def build_plan(rng: random.Random) -> Plan:
    plan = Plan(rng)

    # planned stops (with realistic start lag / late return)
    for m in MACHINES:
        for a, b, kind in planned_windows(m):
            s, e = a + rng.randint(0, 60), b + rng.randint(-20, 90)
            plan.add(m, PLANNED_STOP, s, e, kind=kind, window=(a, b))
            plan.reserve(m, a, e)

    # showcase jam in the first 15 min so telemetry_sample.csv shows the full
    # jam -> PRESS starvation -> CONVEYOR starvation cascade
    for _ in range(2000):
        s, dur = rng.randint(240, 600), rng.randint(150, 260)
        if plan.place_jam("LATHE-01", s, dur, jam_variant(rng, force_hard=True) | {"pre_len": rng.randint(10, 20)}):
            break

    # plant-wide feeder trips (two) + one local breaker trip on the conveyor
    for _ in range(2):
        dur = rng.randint(240, 720)
        for _ in range(2000):
            s = rng.randrange(900, DAY_S - dur - 900)
            if all(plan.free(m, s - 5, s + dur + 10, 60, 60) for m in MACHINES):
                for m in MACHINES:
                    plan.add(m, POWER_LOSS, s + rng.randint(0, 2), s + dur + rng.randint(0, 6), plant_wide=True)
                break
    for _ in range(2000):
        dur = rng.randint(90, 300)
        s = rng.randrange(900, DAY_S - dur - 900)
        if plan.free("CONVEYOR-03", s, s + dur):
            plan.add("CONVEYOR-03", POWER_LOSS, s, s + dur, plant_wide=False)
            break

    # remaining jams (upstream first so cascades see free downstream windows)
    for m in MACHINES:
        n = EVENT_COUNTS[m]["jam"] - sum(1 for e in plan.events[m] if e.state == JAM)

        def jam_attempt(m=m):
            dur = int(min(1200, max(45, rng.lognormvariate(math.log(240), 0.8))))
            s = rng.randrange(120, DAY_S - dur - 240)
            return plan.place_jam(m, s, dur, jam_variant(rng))
        scatter(n, jam_attempt)

    for m in MACHINES:
        def ov_attempt(m=m):
            dur = rng.randint(12, 180)
            s = rng.randrange(120, DAY_S - dur - 240)
            if not plan.free(m, s, s + dur):
                return False
            plan.add(m, OVERLOAD, s, s + dur, ov_em=rng.uniform(1.40, 1.75),
                     vib_mult=rng.uniform(1.4, 1.9), kurt_base=rng.uniform(3.3, 4.6))
            return True
        scatter(EVENT_COUNTS[m]["overload"], ov_attempt)

        def op_attempt(m=m):
            micro = rng.random() < K["P_MICRO_STOP"]
            dur = rng.randint(2, 8) if micro else int(min(900, max(20, rng.lognormvariate(math.log(90), 0.7))))
            estop = (not micro) and rng.random() < K["P_ESTOP"]
            noisy = estop and rng.random() < K["P_ESTOP_NOISE"]
            pre = rng.randint(6, 20) if noisy else 0
            s = rng.randrange(120 + pre, DAY_S - dur - 240)
            if not plan.free(m, s - pre, s + dur):
                return False
            plan.add(m, OPERATOR_STOP, s, s + dur, estop=estop, micro=micro, noisy=noisy,
                     pre_len=pre, pre_peak=rng.uniform(2.4, 3.8))
            plan.reserve(m, s - pre, s)
            return True
        scatter(EVENT_COUNTS[m]["operator"], op_attempt)

        def nm_attempt(m=m):
            length = rng.randint(6, 12)
            s = rng.randrange(120, DAY_S - length - 240)
            if not plan.free(m, s, s + length):
                return False
            plan.nearmiss[m].append((s, length, rng.uniform(2.2, 3.5)))
            plan.reserve(m, s, s + length)
            return True
        scatter(EVENT_COUNTS[m]["nearmiss"], nm_attempt)

        def idle_attempt(m=m):
            dur = rng.randint(20, 90)
            s = rng.randrange(120, DAY_S - dur - 240)
            if not plan.free(m, s, s + dur):
                return False
            plan.add(m, IDLE, s, s + dur, amber=rng.random() < K["P_IDLE_AMBER"])
            return True
        scatter(EVENT_COUNTS[m]["idle"], idle_attempt)

    for m in MACHINES:
        plan.events[m].sort(key=lambda e: e.start)
    return plan


# ----------------------------------------------------------------------------
# 2. Signal synthesis
# ----------------------------------------------------------------------------
@dataclass
class Signals:
    em: list
    vib: list
    kurt: list
    piezo: list
    temp: list
    tower: list
    cyc: list
    power: list
    state: bytearray
    inrush: dict


def render_machine(m: str, plan: Plan, rng: random.Random) -> Signals:
    prof = PROFILES[m]
    events = plan.events[m]
    state = bytearray(DAY_S)
    ev_at = [-1] * DAY_S
    for i, ev in enumerate(events):
        for t in range(ev.start, min(ev.end, DAY_S)):
            state[t] = ev.state
            ev_at[t] = i

    # precursor kurtosis excess (jam precursors, noisy E-stops, near-misses)
    pre_k = [0.0] * DAY_S
    for ev in events:
        P = ev.meta.get("pre_len", 0)
        if ev.state in (JAM, OPERATOR_STOP) and P:
            peak = ev.meta["pre_peak"]
            for k in range(P):
                pre_k[ev.start - P + k] = peak * (k + 1) / P * rng.uniform(0.9, 1.1)
    for s, L, peak in plan.nearmiss[m]:
        for k in range(L):
            frac = 1 - abs(2 * k / max(1, L - 1) - 1)
            pre_k[s + k] = peak * max(0.15, frac)

    # start-up inrush (every restart of a stopped motor; not after OVERLOAD)
    inrush = {}
    for t in range(DAY_S):
        if state[t] == RUNNING and (t == 0 or state[t - 1] not in (RUNNING, OVERLOAD)):
            cold = t == 0 or state[t - 1] in (POWER_LOSS, PLANNED_STOP)
            inrush[t] = rng.uniform(0.9, 1.4) + (0.2 if cold else 0.0)

    em_l, vib_l, kurt_l, pz_l, temp_l, tow_l, cyc_l, pw_l = ([] for _ in range(8))
    two_pi = 2 * math.pi
    ph1, ph2 = rng.uniform(0, 6.28), rng.uniform(0, 6.28)
    T = 31 + 4 * math.sin(two_pi * (0 / DAY_S - 0.1)) + prof.temp_rise
    gauss, rnd, unif = rng.gauss, rng.random, rng.uniform
    run_vib = prof.run_vib

    for t in range(DAY_S):
        st = state[t]
        ev = events[ev_at[t]] if ev_at[t] >= 0 else None
        pk = pre_k[t]
        power = 1
        cyc = 0.0
        vib_mult = 1.0
        piezo_add = 0.0
        if st == RUNNING:
            em = (1.0 + 0.04 * math.sin(two_pi * t / prof.cycle_s) + 0.02 * math.sin(two_pi * t / 640 + ph1)
                  + 0.02 * pk + gauss(0, 0.035))
            vib = run_vib * (1 + 0.04 * math.sin(two_pi * t / 311 + ph2)) * (1 + 0.12 * pk) * (1 + gauss(0, 0.05))
            kurt = 3.0 + pk + gauss(0, 0.15 + 0.05 * pk)
            piezo = abs(gauss(prof.piezo_base, 2.0))
            if rnd() < prof.impact_p:
                piezo += unif(*prof.impact_amp)
            if pk > 0.5 and rnd() < min(0.5, 0.06 * pk):
                piezo += unif(260, 700)
            cyc = prof.cycle_s * (1 + gauss(0, 0.02)) + 0.05 * pk
            tower = "GREEN"
        elif st == IDLE:
            em = 0.25 + gauss(0, 0.015)
            vib = prof.idle_vib * (1 + gauss(0, 0.12))
            kurt = 3.0 + gauss(0, 0.3)
            piezo = abs(gauss(2.5, 1.2))
            tower = "AMBER" if ev.meta["amber"] else "GREEN"
        elif st == PLANNED_STOP:
            if ev.meta["kind"] == "OFF":
                em = abs(gauss(0.02, 0.008))
                vib = abs(gauss(0.012, 0.003))
                tower = "OFF"
            else:
                em = 0.25 + gauss(0, 0.015)
                vib = prof.idle_vib * 0.8 * (1 + gauss(0, 0.12))
                tower = "AMBER"
            kurt = 3.0 + gauss(0, 0.3)
            piezo = abs(gauss(2.0, 1.0))
        elif st == POWER_LOSS:
            em = abs(gauss(0, 0.004))
            vib = abs(gauss(0.010, 0.003))
            kurt = 3.0 + gauss(0, 0.5)
            piezo = abs(gauss(1.5, 0.8))
            power = 0
            tower = "OFF"
        elif st == JAM:
            rel = t - ev.start
            stall = ev.meta["stall_len"]
            weak = ev.meta["weak"]
            if rel < stall:
                em = ev.meta["stall_em"] + gauss(0, 0.10)
                vib = run_vib * 2.3 * (1 + gauss(0, 0.10))
                kurt = (3.9 if weak else 6.3) + gauss(0, 0.7)
                piezo = abs(gauss(4, 2)) + (unif(250, 800) if rnd() < 0.5 else 0.0)
            else:
                em = 0.20 + gauss(0, 0.015)
                vib = prof.idle_vib * 0.5 * (1 + gauss(0, 0.15))
                sig = 0.8 if weak else 3.2
                kurt = 3.0 + sig * math.exp(-(rel - stall) / 25.0) + gauss(0, 0.3)
                piezo = abs(gauss(2.5, 1.2))
            tower = "RED" if rel >= 2 else "GREEN"
        elif st == OVERLOAD:
            rel = t - ev.start
            ramp = min(1.0, rel / 3.0)
            em = 1.0 + (ev.meta["ov_em"] - 1.0) * ramp + 0.04 * math.sin(two_pi * t / 37) + gauss(0, 0.05)
            vib = run_vib * ev.meta["vib_mult"] * (1 + gauss(0, 0.06))
            kurt = ev.meta["kurt_base"] + gauss(0, 0.4)
            piezo = abs(gauss(prof.piezo_base * 1.5, 3.0)) + (unif(40, 90) if rnd() < 0.15 else 0.0)
            tower = "RED" if rel >= 2 else "GREEN"
        elif st == OPERATOR_STOP:
            rel = t - ev.start
            estop = ev.meta["estop"]
            em = (0.20 if estop else 0.25) + gauss(0, 0.015)
            vib = prof.idle_vib * (1 + gauss(0, 0.12))
            kurt = 3.0 + gauss(0, 0.3)
            piezo = abs(gauss(2.5, 1.2)) + (unif(60, 160) if rel == 0 else 0.0)
            tower = "RED" if (estop and rel >= 1) else "AMBER"
        else:  # STARVATION
            em = 0.25 + gauss(0, 0.015)
            vib = prof.idle_vib * (1 + gauss(0, 0.12))
            kurt = 3.0 + gauss(0, 0.3)
            piezo = abs(gauss(2.5, 1.2))
            tower = "AMBER"

        if t in inrush:              # 1.5 s start-up inrush: two samples
            em = 1.0 + inrush[t] + gauss(0, 0.05)
            vib_mult, piezo_add = 1.5, 40.0
        elif (t - 1) in inrush:
            em = 1.0 + inrush[t - 1] * unif(0.40, 0.65) + gauss(0, 0.05)
            vib_mult, piezo_add = 1.2, 15.0

        # measurement noise: impulses, dropouts, glitches, tower misreads
        r = rnd()
        if r < K["P_EM_IMPULSE"]:
            em += unif(0.5, 0.9)
        elif r < K["P_EM_IMPULSE"] + K["P_EM_DROPOUT"]:
            em = 0.0
        if rnd() < K["P_POWER_GLITCH"]:
            power = 0
        if rnd() < K["P_TOWER_MISREAD"]:
            tower = rng.choice([c for c in TOWER if c != tower])

        # MPU6050 die temperature: first-order thermal model
        amb = 31 + 4 * math.sin(two_pi * (t / DAY_S - 0.1))
        if st == RUNNING:
            rise = prof.temp_rise
        elif st == OVERLOAD:
            rise = prof.temp_rise * 1.9
        elif st == JAM:
            rise = 6.0
        elif st == POWER_LOSS:
            rise = 0.0
        elif st == PLANNED_STOP and ev.meta["kind"] == "OFF":
            rise = 0.5
        else:
            rise = 3.0
        T += (amb + rise - T) / 1200.0 + gauss(0, 0.02)

        em_l.append(round(max(em, 0.0), 3))
        vib_l.append(round(max(vib * vib_mult, 0.0), 4))
        kurt_l.append(round(max(kurt, 1.0), 2))
        pz_l.append(round(piezo + piezo_add, 1))
        temp_l.append(round(T, 2))
        tow_l.append(tower)
        cyc_l.append(round(cyc, 2))
        pw_l.append(power)

    return Signals(em_l, vib_l, kurt_l, pz_l, temp_l, tow_l, cyc_l, pw_l, state, inrush)


# ----------------------------------------------------------------------------
# 3. PULSE-PUCK detection logic
# ----------------------------------------------------------------------------
LVL = {"RUN": 0, "LOW": 1, "OFF": 2, "OVER": 3}


class DebouncedFSM:
    """Debounced 4-level FSM (RUN / LOW / OFF / OVER) with start-up inrush inhibit."""

    def __init__(self):
        self.state = "RUN"
        self.cand, self.count, self.cand_start = None, 0, 0
        self.prev_lvl = "OFF"            # machine is cold-started at t = 0
        self.inhibit_until = -1
        self.transitions = []            # (t, onset, new_state, old_state)
        self.inrush_windows = 0
        self.suppressed_over = 0

    @staticmethod
    def level(em, power):
        if power == 0 or em < OFF_TH:
            return "OFF"
        if em > OVER_TH:
            return "OVER"
        if em > LOW_TH:
            return "RUN"
        return "LOW"

    def step(self, t, em, power):
        lvl = self.level(em, power)
        if self.prev_lvl in ("LOW", "OFF") and lvl in ("RUN", "OVER"):
            self.inhibit_until = t + INRUSH_INHIBIT_S      # motor just started: arm inhibit
            self.inrush_windows += 1
        if lvl == "OVER" and t < self.inhibit_until:        # inrush must not look like overload
            lvl = "RUN"
            self.suppressed_over += 1
        self.prev_lvl = lvl
        if lvl == self.state:
            self.cand, self.count = None, 0
        else:
            if lvl == self.cand:
                self.count += 1
            else:
                self.cand, self.count, self.cand_start = lvl, 1, t
            if self.count >= PERSIST[lvl]:
                self.transitions.append((t, self.cand_start, lvl, self.state))
                self.state, self.cand, self.count = lvl, None, 0
        return lvl


@dataclass
class DetEvent:
    machine: str
    start: int
    end: int
    cause: int = -1
    feat: dict = field(default_factory=dict)
    link: object = None

    @property
    def dur(self):
        return self.end - self.start


def run_fsm(sig: Signals, m: str):
    fsm = DebouncedFSM()
    lvl_trace = bytearray(DAY_S)
    for t in range(DAY_S):
        lvl_trace[t] = LVL[fsm.step(t, sig.em[t], sig.power[t])]
    events, open_start = [], None
    for _, onset, new, old in fsm.transitions:
        if old == "RUN" and new != "RUN":
            open_start = onset
        elif new == "RUN" and open_start is not None:
            events.append(DetEvent(m, open_start, onset))
            open_start = None
    if open_start is not None:
        events.append(DetEvent(m, open_start, DAY_S))
    merged = []
    for ev in events:                      # hold-off: merge flicker around one physical stop
        if merged and ev.start - merged[-1].end <= MERGE_GAP_S:
            merged[-1].end = ev.end
        else:
            merged.append(ev)
    return fsm, lvl_trace, merged


def early_warnings(sig: Signals, lvl_trace):
    """Kurtosis early-warning: 5 s rolling median > 5.0 for 3 s while machine is RUN."""
    k, warns, streak, last = sig.kurt, [], 0, -999
    for t in range(2, DAY_S - 2):
        if lvl_trace[t] == 0 and sorted(k[t - 2:t + 3])[2] > KURT_WARN:
            streak += 1
            if streak >= 3 and t - last > 60:
                warns.append(t)
                last = t
        else:
            streak = 0
    return warns


def event_features(sig, lvl, s, e, windows):
    dur = max(1, e - s)
    seg = range(s, e)
    tw = Counter(sig.tower[t] for t in seg)
    over = [t for t in seg if lvl[t] == 3]
    collapse = False
    if over:
        tail = e - (over[-1] + 1)
        if tail >= 5:
            collapse = sum(1 for t in range(over[-1] + 1, e) if lvl[t] in (1, 2)) / tail >= 0.8
    pre_a = max(1, s - 30)
    kpre = [median3(sig.kurt[i - 1], sig.kurt[i], sig.kurt[i + 1]) for i in range(pre_a, max(pre_a, s))]
    overlap = 0
    for a, b in windows:
        overlap += max(0, min(e, b) - max(s, a))
    return dict(
        dur=dur,
        power0=sum(1 for t in seg if sig.power[t] == 0) / dur,
        green_frac=tw["GREEN"] / dur, red_frac=tw["RED"] / dur,
        n_over=len(over), collapse=collapse,
        kurt_over_mean=mean(sig.kurt[t] for t in over),
        kurt_head=mean(sig.kurt[s:min(e, s + 20)]),
        kurt_pre_max=max(kpre) if kpre else 0.0,
        n_piezo_pre=sum(1 for i in range(pre_a, s) if sig.piezo[i] > 250),
        planned_overlap=min(1.0, overlap / dur),
    )


def find_upstream(m, ev, det):
    u = UPSTREAM.get(m)
    if not u:
        return None
    best = None
    for ue in det.get(u, []):
        if ue.cause in (JAM, STARVATION) and ue.start <= ev.start - 6 and ev.start - ue.start <= 150 and ue.end >= ev.start:
            if best is None or ue.start > best.start:
                best = ue
    return best


def classify(f, upstream):
    """Tri-modal decision tree: power mode -> schedule -> current/vibration -> tower/acoustic."""
    if f["power0"] >= 0.5:
        return POWER_LOSS, None
    if f["green_frac"] >= 0.5 and f["planned_overlap"] < 0.5:
        return IDLE, None
    if f["planned_overlap"] >= 0.55 and f["n_over"] < 2 and f["red_frac"] < 0.3:
        return PLANNED_STOP, None
    if f["n_over"] >= 2:                       # current surge: stall (JAM) vs sustained load (OVERLOAD)
        if f["collapse"] or f["kurt_over_mean"] >= 5.0:
            return JAM, None
        return OVERLOAD, None
    jam_evidence = f["kurt_head"] > 4.5 or f["kurt_pre_max"] > KURT_WARN or f["n_piezo_pre"] >= 2
    if jam_evidence and f["red_frac"] >= 0.3:  # tripped with impact/kurtosis signature
        return JAM, None
    if upstream is not None:
        return STARVATION, upstream
    return OPERATOR_STOP, None


# ----------------------------------------------------------------------------
# 4. Evaluation
# ----------------------------------------------------------------------------
def pareto_rows(rows):
    rows = sorted(rows, key=lambda r: -r["lost_min"])
    total = sum(r["lost_min"] for r in rows) or 1.0
    cum = 0.0
    for r in rows:
        cum += r["lost_min"]
        r["pct"] = round(100 * r["lost_min"] / total, 2)
        r["cumulative_pct"] = round(100 * cum / total, 2)
        r["lost_min"] = round(r["lost_min"], 2)
        r["cost_inr"] = round(r["cost_inr"], 2)
    return rows


def root_of(ev):
    cur = ev
    while cur.cause == STARVATION and cur.link is not None:
        cur = cur.link
    return cur


def evaluate(plan, sigs, det_all, fsm_info, warns):
    truth_events = {m: [e for e in plan.events[m] if e.state in DOWNTIME] for m in MACHINES}
    status = {}   # id(det) -> (status, truth_state_name)
    tp = fn = fp = correct = 0
    ev_conf = {s: Counter() for s in STATES[2:]}
    ev_conf["FALSE_ALARM"] = Counter()
    missed_list = []
    for m in MACHINES:
        used = set()
        reported = [d for d in det_all[m] if d.cause != IDLE]
        for te in truth_events[m]:
            best, best_ov = None, 0
            for d in reported:
                ov = max(0, min(te.end, d.end) - max(te.start, d.start))
                if ov > best_ov and id(d) not in used:
                    best, best_ov = d, ov
            if best is not None and best_ov >= 0.5 * te.dur:
                used.add(id(best))
                tp += 1
                ok = best.cause == te.state
                correct += ok
                ev_conf[STATES[te.state]][STATES[best.cause]] += 1
                status[id(best)] = ("TP", STATES[te.state])
            else:
                fn += 1
                ev_conf[STATES[te.state]]["MISSED"] += 1
                missed_list.append((m, STATES[te.state], te.start, te.dur))
        for d in reported:
            if id(d) not in used:
                fp += 1
                mid = (d.start + d.end) // 2
                tstate = STATES[sigs[m].state[min(mid, DAY_S - 1)]]
                ev_conf["FALSE_ALARM"][STATES[d.cause]] += 1
                status[id(d)] = ("FP", tstate)

    # per-second confusion over all 8 states
    pred = {m: bytearray(DAY_S) for m in MACHINES}
    for m in MACHINES:
        for d in det_all[m]:
            pred[m][d.start:d.end] = bytes([d.cause]) * (d.end - d.start)
    sec_conf = Counter()
    for m in MACHINES:
        tr, pr = sigs[m].state, pred[m]
        for t in range(DAY_S):
            sec_conf[(tr[t], pr[t])] += 1
    total_s = DAY_S * len(MACHINES)
    sec_correct = sum(v for (a, b), v in sec_conf.items() if a == b)
    sec_det_ok = sum(v for (a, b), v in sec_conf.items() if (a in DOWNTIME) == (b in DOWNTIME))

    # per-machine KPIs (detected) and ground-truth availability
    per_machine, all_unplanned = {}, []
    for m in MACHINES:
        prof = PROFILES[m]
        rep = [d for d in det_all[m] if d.cause != IDLE]
        planned_s = sum(d.dur for d in rep if d.cause == PLANNED_STOP)
        unpl = [d for d in rep if d.cause in UNPLANNED]
        unpl_s = sum(d.dur for d in unpl)
        ppt = DAY_S - planned_s
        fails = [d for d in unpl if d.cause in FAILURE_CAUSES]
        uptime_s = ppt - unpl_s
        t_state = sigs[m].state
        t_planned = sum(1 for x in t_state if x == PLANNED_STOP)
        t_unpl = sum(1 for x in t_state if x in UNPLANNED)
        per_machine[m] = dict(
            availability_pct=round(100 * uptime_s / ppt, 2),
            availability_pct_ground_truth=round(100 * (DAY_S - t_planned - t_unpl) / (DAY_S - t_planned), 2),
            mtbf_min=round(uptime_s / 60 / len(fails), 2) if fails else None,
            mttr_min=round(mean(d.dur for d in fails) / 60, 2) if fails else None,
            total_cost_inr=round(sum(d.dur / 60 * prof.cost_per_min for d in unpl), 2),
            unplanned_downtime_min=round(unpl_s / 60, 2),
            planned_stop_min=round(planned_s / 60, 2),
            unplanned_events=len(unpl), failure_events=len(fails),
            cost_per_min_inr=prof.cost_per_min,
        )
        all_unplanned += unpl

    by_cause = {}
    for d in all_unplanned:
        r = by_cause.setdefault(STATES[d.cause], dict(cause=STATES[d.cause], lost_min=0.0, events=0, cost_inr=0.0))
        r["lost_min"] += d.dur / 60
        r["events"] += 1
        r["cost_inr"] += d.dur / 60 * PROFILES[d.machine].cost_per_min
    by_root = {}
    for d in all_unplanned:
        rt = root_of(d)
        key = f"{rt.machine}:{STATES[rt.cause]}"
        r = by_root.setdefault(key, dict(cause=key, lost_min=0.0, events=0, cost_inr=0.0))
        r["lost_min"] += d.dur / 60
        r["events"] += 1
        r["cost_inr"] += d.dur / 60 * PROFILES[d.machine].cost_per_min

    detection_acc = 100 * tp / (tp + fn + fp) if (tp + fn + fp) else 0.0
    precision = 100 * tp / (tp + fp) if (tp + fp) else 0.0
    recall = 100 * tp / (tp + fn) if (tp + fn) else 0.0

    # start-up inrush audit
    n_inrush = sum(len(sigs[m].inrush) for m in MACHINES)
    naive_total = naive_false = naive_inrush = 0
    for m in MACHINES:
        legit = bytearray(DAY_S)
        for e in plan.events[m]:
            if e.state == OVERLOAD:
                legit[e.start:e.end] = b"\x01" * e.dur
            elif e.state == JAM:
                legit[e.start:e.start + e.meta["stall_len"] + 2] = b"\x01" * (e.meta["stall_len"] + 2)
        em, inr = sigs[m].em, sigs[m].inrush
        for t in range(1, DAY_S):
            if em[t] > OVER_TH and em[t - 1] <= OVER_TH:
                naive_total += 1
                if not legit[t]:
                    naive_false += 1
                    if t in inr or (t - 1) in inr:
                        naive_inrush += 1
    inrush_fp = 0
    for m in MACHINES:
        for d in det_all[m]:
            if status.get(id(d), ("", ""))[0] == "FP" and d.cause in (JAM, OVERLOAD):
                if any(0 <= d.start - ti <= 6 for ti in sigs[m].inrush):
                    inrush_fp += 1

    # early warning
    jams = [e for m in MACHINES for e in plan.events[m] if e.state == JAM]
    with_pre = [e for e in jams if e.meta["pre_len"] > 0]
    leads, warned, used_w = [], 0, set()
    for e in with_pre:
        ws = [w for w in warns[e.machine] if e.start - 60 <= w <= e.start]
        if ws:
            warned += 1
            leads.append(e.start - ws[0])
            used_w.update((e.machine, w) for w in ws)
    total_w = sum(len(v) for v in warns.values())
    nearmiss_n = sum(len(plan.nearmiss[m]) for m in MACHINES)

    labels = STATES
    cm = {STATES[a]: {STATES[b]: sec_conf.get((a, b), 0) for b in range(8)} for a in range(8)}
    ev_cm = {k: dict(v) for k, v in ev_conf.items()}
    daily_cost = sum(v["total_cost_inr"] for v in per_machine.values())

    report = {
        "meta": {"seed": SEED, "machines": MACHINES, "duration_s": DAY_S, "resolution_s": 1,
                 "shifts": SHIFT_NAMES, "clock_start": "06:00:00"},
        "detection_accuracy_pct": round(detection_acc, 2),
        "classification_accuracy_pct": round(100 * correct / tp, 2) if tp else 0.0,
        "false_alarm_rate_pct": round(100 * fp / (tp + fp), 2) if (tp + fp) else 0.0,
        "detection": {"true_positive_events": tp, "missed_events": fn, "false_alarm_events": fp,
                      "precision_pct": round(precision, 2), "recall_pct": round(recall, 2),
                      "ground_truth_stop_events": tp + fn, "detected_stop_events": tp + fp,
                      "false_alarms_per_machine_day": round(fp / len(MACHINES), 2)},
        "per_second_state_accuracy_pct": round(100 * sec_correct / total_s, 3),
        "per_second_downtime_detection_accuracy_pct": round(100 * sec_det_ok / total_s, 3),
        "confusion_matrix": {"labels": labels, "axes": "rows = ground truth, columns = detected (seconds)", "matrix": cm},
        "confusion_matrix_events": {"axes": "rows = ground-truth stop events, columns = detected cause; "
                                            "MISSED = not detected; FALSE_ALARM row = detections with no real stop",
                                    "matrix": ev_cm},
        "per_machine": per_machine,
        "pareto": pareto_rows(list(by_cause.values())),
        "pareto_by_root_cause": pareto_rows(list(by_root.values())),
        "startup_inrush": {"inrush_events": n_inrush,
                           "naive_single_threshold_false_alarms_total": naive_false,
                           "naive_single_threshold_false_alarms_from_inrush": naive_inrush,
                           "naive_threshold_crossings_total": naive_total,
                           "pulse_puck_inrush_false_alarms": inrush_fp,
                           "overload_samples_suppressed_by_inhibit": sum(f.suppressed_over for f, _ in fsm_info.values()),
                           "inhibit_window_s": INRUSH_INHIBIT_S},
        "early_warning": {"jams_total": len(jams), "jams_with_precursor": len(with_pre),
                          "jams_warned_60s_ahead": warned,
                          "warning_recall_pct": round(100 * warned / len(with_pre), 2) if with_pre else None,
                          "mean_lead_time_s": round(mean(leads), 1) if leads else None,
                          "warnings_total": total_w, "nearmiss_precursors_injected": nearmiss_n,
                          "warnings_not_before_a_jam": total_w - len(used_w)},
        "economics": {"hardware_cost_inr_3_nodes": HARDWARE_COST_INR * len(MACHINES),
                      "unplanned_downtime_cost_inr_24h": round(daily_cost, 2)},
        "definitions": {
            "detection_accuracy_pct": "event level: TP / (TP + missed + false alarms); a true stop is detected when the "
                                      "detected interval covers >= 50% of it",
            "classification_accuracy_pct": "share of detected true stops given the correct cause",
            "false_alarm_rate_pct": "false alarm events / all alerts raised",
            "availability_pct": "(planned production time - unplanned downtime) / planned production time",
            "mtbf_min / mttr_min": "uptime / failures and mean repair time over JAM, OVERLOAD, POWER_LOSS, OPERATOR_STOP "
                                   "(STARVATION is downtime but not a failure of that machine)",
            "cost": "unplanned downtime minutes x illustrative INR/min per machine; planned stops cost 0",
            "pareto": "unplanned causes only, sorted by lost minutes; pareto_by_root_cause rolls STARVATION into "
                      "its upstream cause",
        },
    }
    return report, status, pred, missed_list


# ----------------------------------------------------------------------------
# 5. Output writers
# ----------------------------------------------------------------------------
def write_telemetry_sample(path: Path, sigs, pred):
    per_machine = SAMPLE_ROWS // len(MACHINES)
    cols = ["t_s", "clock", "shift", "machine_id", "em_flux_norm", "vib_rms_g", "vib_kurtosis", "piezo_mv",
            "frame_temp_c", "tower_color", "cycle_time_sec", "power_available", "true_state", "detected_state"]
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(cols)
        for t in range(per_machine):
            for m in MACHINES:
                s = sigs[m]
                w.writerow([t, clock(t), shift_of(t), m, s.em[t], s.vib[t], s.kurt[t], s.piezo[t], s.temp[t],
                            s.tower[t], s.cyc[t], s.power[t], STATES[s.state[t]], STATES[pred[m][t]]])


def write_events(path: Path, det_all, status):
    rows = []
    for m in MACHINES:
        for d in det_all[m]:
            if d.cause == IDLE:
                continue
            rows.append(d)
    rows.sort(key=lambda d: (d.start, MACHINES.index(d.machine)))
    ids = {id(d): f"E{i + 1:03d}" for i, d in enumerate(rows)}
    cols = ["event_id", "machine_id", "start_s", "end_s", "start_clock", "end_clock", "shift", "duration_s",
            "duration_min", "cause", "planned", "cost_inr", "linked_upstream_cause", "root_cause",
            "ground_truth_cause", "match_status"]
    with path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow(cols)
        for d in rows:
            cost = 0.0 if d.cause == PLANNED_STOP else d.dur / 60 * PROFILES[d.machine].cost_per_min
            link = f"{d.link.machine} {STATES[d.link.cause]} ({ids[id(d.link)]})" if d.link is not None else ""
            rt = root_of(d)
            root = f"{rt.machine} {STATES[rt.cause]}" if d.link is not None else ""
            st, tr = status.get(id(d), ("FP", "NONE"))
            w.writerow([ids[id(d)], d.machine, d.start, d.end, clock(d.start), clock(d.end), shift_of(d.start),
                        d.dur, round(d.dur / 60, 2), STATES[d.cause], d.cause == PLANNED_STOP,
                        round(cost, 2), link, root, tr, st])
    return rows


def segments(plan, det_all):
    truth = {m: [(e.start, e.end, e.state) for e in plan.events[m]] for m in MACHINES}
    det = {m: [(d.start, d.end, d.cause) for d in det_all[m]] for m in MACHINES}
    return truth, det


def chart_matplotlib(path: Path, report, truth, det):
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig = plt.figure(figsize=(15, 10.5))
    gs = fig.add_gridspec(2, 1, height_ratios=[1, 1.2], hspace=0.38)
    ax = fig.add_subplot(gs[0])
    par = report["pareto"]
    names = [r["cause"] for r in par]
    ax.bar(names, [r["lost_min"] for r in par], color=[COLORS[n] for n in names])
    for i, r in enumerate(par):
        ax.text(i, r["lost_min"], f'{r["lost_min"]:.0f} min\n{r["events"]} ev', ha="center", va="bottom", fontsize=9)
    ax.set_ylabel("Lost minutes (24 h, 3 machines)")
    ax.set_title("PS-04 Pareto of unplanned downtime (detected by LinePulse)")
    ax.set_ylim(0, max(r["lost_min"] for r in par) * 1.25)
    ax2 = ax.twinx()
    ax2.plot(names, [r["cumulative_pct"] for r in par], "k-o")
    ax2.axhline(80, color="grey", ls="--", lw=0.8)
    ax2.set_ylim(0, 105)
    ax2.set_ylabel("Cumulative %")

    ax3 = fig.add_subplot(gs[1])
    yticks, ylabels, y = [], [], 0
    for m in reversed(MACHINES):
        for kind, segs in (("LinePulse", det[m]), ("truth", truth[m])):
            ax3.broken_barh([(0, 24)], (y, 0.8), facecolors=COLORS["RUNNING"])
            for s, e, st in segs:
                if st != RUNNING:
                    ax3.broken_barh([(s / 3600, max(e - s, 20) / 3600)], (y, 0.8), facecolors=COLORS[STATES[st]])
            yticks.append(y + 0.4)
            ylabels.append(f"{m}\n{kind}" if kind == "LinePulse" else "   truth")
            y += 1
        y += 0.6
    for b in (8, 16):
        ax3.axvline(b, color="k", ls="--", lw=0.8)
    for i, nm in enumerate(SHIFT_NAMES):
        ax3.text(i * 8 + 4, y, nm, ha="center", fontsize=9)
    ax3.set_xlim(0, 24)
    ax3.set_xticks(range(0, 25, 2))
    ax3.set_xticklabels([clock(h * 3600)[:5] for h in range(0, 25, 2)])
    ax3.set_yticks(yticks)
    ax3.set_yticklabels(ylabels, fontsize=8)
    ax3.set_title("Shift timeline: detected state vs ground truth", pad=24)
    handles = [plt.Rectangle((0, 0), 1, 1, color=COLORS[s]) for s in STATES]
    ax3.legend(handles, STATES, ncol=8, loc="upper center", bbox_to_anchor=(0.5, -0.08), fontsize=8, frameon=False)
    fig.savefig(path, dpi=150, bbox_inches="tight")
    plt.close(fig)


def chart_svg(path: Path, report, truth, det):
    W, H = 1400, 1010
    o = [f'<?xml version="1.0" encoding="UTF-8"?>',
         f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
         f'font-family="Helvetica, Arial, sans-serif">',
         f'<rect width="{W}" height="{H}" fill="#ffffff"/>']

    def text(x, y, s, size=12, anchor="start", weight="normal", fill="#222", rot=None):
        tr = f' transform="rotate({rot} {x} {y})"' if rot else ""
        o.append(f'<text x="{x:.1f}" y="{y:.1f}" font-size="{size}" text-anchor="{anchor}" '
                 f'font-weight="{weight}" fill="{fill}"{tr}>{s}</text>')

    def rect(x, y, w, h, fill, stroke="none"):
        o.append(f'<rect x="{x:.1f}" y="{y:.1f}" width="{max(w, 0.8):.1f}" height="{h:.1f}" fill="{fill}" stroke="{stroke}"/>')

    def line(x1, y1, x2, y2, stroke="#999", sw=1, dash=None):
        d = f' stroke-dasharray="{dash}"' if dash else ""
        o.append(f'<line x1="{x1:.1f}" y1="{y1:.1f}" x2="{x2:.1f}" y2="{y2:.1f}" stroke="{stroke}" stroke-width="{sw}"{d}/>')

    # ---- Pareto
    text(W / 2, 32, "PS-04 Pareto of unplanned downtime (detected by LinePulse, 24 h, 3 machines)", 18, "middle", "bold")
    x0, x1, y0, y1 = 100, 1300, 70, 340
    par = report["pareto"]
    ymax = max(r["lost_min"] for r in par) * 1.2
    for i in range(6):
        yy = y1 - (y1 - y0) * i / 5
        line(x0, yy, x1, yy, "#e3e3e3")
        text(x0 - 8, yy + 4, f"{ymax * i / 5:.0f}", 11, "end")
        text(x1 + 8, yy + 4, f"{20 * i}%", 11)
    line(x0, y0, x0, y1, "#555")
    line(x0, y1, x1, y1, "#555")
    text(30, (y0 + y1) / 2, "Lost minutes", 12, "middle", rot=-90)
    n = len(par)
    slot = (x1 - x0) / n
    pts = []
    for i, r in enumerate(par):
        cx = x0 + slot * (i + 0.5)
        bh = (y1 - y0) * r["lost_min"] / ymax
        rect(cx - slot * 0.3, y1 - bh, slot * 0.6, bh, COLORS[r["cause"]])
        text(cx, y1 - bh - 6, f'{r["lost_min"]:.0f} min / {r["events"]} ev', 11, "middle")
        text(cx, y1 + 18, r["cause"], 12, "middle", "bold")
        pts.append((cx, y1 - (y1 - y0) * r["cumulative_pct"] / 100))
    line(x0, y1 - (y1 - y0) * 0.8, x1, y1 - (y1 - y0) * 0.8, "#888", 1, "5,4")
    o.append('<polyline fill="none" stroke="#111" stroke-width="2" points="' +
             " ".join(f"{px:.1f},{py:.1f}" for px, py in pts) + '"/>')
    for (px, py), r in zip(pts, par):
        o.append(f'<circle cx="{px:.1f}" cy="{py:.1f}" r="4" fill="#111"/>')
        text(px + 8, py - 8, f'{r["cumulative_pct"]:.0f}%', 11)

    # ---- Timeline
    text(W / 2, 420, "Shift timeline: LinePulse detected state vs ground truth", 18, "middle", "bold")
    tx0, tx1, ty = 160, 1340, 470
    sc = (tx1 - tx0) / DAY_S
    strip_h, gap = 22, 5
    block = 2 * strip_h + gap + 26
    total_h = block * len(MACHINES)
    for i, nm in enumerate(SHIFT_NAMES):
        text(tx0 + (i * SHIFT_S + SHIFT_S / 2) * sc, ty - 12, nm, 12, "middle", "bold")
    for mi, m in enumerate(MACHINES):
        by = ty + mi * block
        text(tx0 - 10, by + strip_h - 4, m, 12, "end", "bold")
        for ri, (lab, segs) in enumerate((("LinePulse", det[m]), ("truth", truth[m]))):
            yy = by + ri * (strip_h + gap)
            rect(tx0, yy, tx1 - tx0, strip_h, COLORS["RUNNING"])
            for s, e, st in segs:
                if st != RUNNING:
                    rect(tx0 + s * sc, yy, max((e - s) * sc, 1.2), strip_h, COLORS[STATES[st]])
            text(tx0 - 10, yy + strip_h - 6 + (14 if ri else 0) * 0, "", 1)
            text(tx0 + (tx1 - tx0) + 4, yy + strip_h - 6, "", 1)
            if ri == 1:
                text(tx0 - 10, yy + strip_h - 6, "truth", 10, "end", fill="#666")
    for h in range(0, 25, 2):
        xx = tx0 + h * 3600 * sc
        line(xx, ty - 4, xx, ty + total_h - 12, "#bbb", 1, "2,3")
        text(xx, ty + total_h + 6, clock(h * 3600)[:5], 11, "middle")
    for b in (SHIFT_S, 2 * SHIFT_S):
        line(tx0 + b * sc, ty - 8, tx0 + b * sc, ty + total_h - 12, "#000", 1.5, "6,4")
    # legend
    lx, ly = 140, ty + total_h + 40
    for i, nm in enumerate(STATES):
        xx = lx + i * 150
        rect(xx, ly, 16, 16, COLORS[nm])
        text(xx + 22, ly + 13, nm, 12)
    text(W / 2, H - 14, f'detection {report["detection_accuracy_pct"]}%  |  classification '
                         f'{report["classification_accuracy_pct"]}%  |  false alarms {report["false_alarm_rate_pct"]}%  '
                         f'|  seed {SEED}', 12, "middle", fill="#555")
    o.append("</svg>")
    path.write_text("\n".join(o), encoding="utf-8")


def make_chart(out_dir: Path, report, truth, det, force_svg=False):
    if not force_svg:
        try:
            p = out_dir / "pareto_and_timeline.png"
            chart_matplotlib(p, report, truth, det)
            return p
        except ImportError:
            pass
        except Exception as exc:    # never crash on a plotting problem
            print(f"[warn] matplotlib failed ({exc!r}); writing SVG instead", file=sys.stderr)
    p = out_dir / "pareto_and_timeline.svg"
    chart_svg(p, report, truth, det)
    return p


# ----------------------------------------------------------------------------
# 6. Summary printout
# ----------------------------------------------------------------------------
def print_summary(report, chart_path, out_dir):
    pm = report["per_machine"]
    d = report["detection"]
    line = "=" * 86
    print(line)
    print(" OVERCLOCK 2027 | PS-04 | LinePulse downtime monitoring - 24 h, 3 shifts, 1 s resolution")
    print(line)
    print(f" Detection accuracy        : {report['detection_accuracy_pct']:6.2f} %   "
          f"(TP {d['true_positive_events']}, missed {d['missed_events']}, false alarms {d['false_alarm_events']})")
    print(f" Classification accuracy   : {report['classification_accuracy_pct']:6.2f} %")
    print(f" False-alarm rate          : {report['false_alarm_rate_pct']:6.2f} %   "
          f"({d['false_alarms_per_machine_day']} per machine-day)")
    print(f" Per-second state accuracy : {report['per_second_state_accuracy_pct']:6.2f} %")
    print("-" * 86)
    print(f" {'MACHINE':<13}{'AVAIL %':>9}{'MTBF min':>11}{'MTTR min':>11}{'DOWN min':>10}{'STOPS':>7}{'COST (INR)':>14}")
    for m in MACHINES:
        r = pm[m]
        mtbf = f"{r['mtbf_min']:.1f}" if r["mtbf_min"] is not None else "n/a"
        mttr = f"{r['mttr_min']:.1f}" if r["mttr_min"] is not None else "n/a"
        print(f" {m:<13}{r['availability_pct']:>9.2f}{mtbf:>11}{mttr:>11}{r['unplanned_downtime_min']:>10.1f}"
              f"{r['unplanned_events']:>7}{r['total_cost_inr']:>14,.0f}")
    tot_cost = sum(r["total_cost_inr"] for r in pm.values())
    print(f" {'TOTAL':<13}{'':>9}{'':>11}{'':>11}{sum(r['unplanned_downtime_min'] for r in pm.values()):>10.1f}"
          f"{sum(r['unplanned_events'] for r in pm.values()):>7}{tot_cost:>14,.0f}")
    print("-" * 86)
    print(f" {'PARETO (cause)':<18}{'LOST min':>10}{'EVENTS':>8}{'SHARE %':>9}{'CUM %':>8}{'COST (INR)':>14}")
    for r in report["pareto"]:
        print(f" {r['cause']:<18}{r['lost_min']:>10.1f}{r['events']:>8}{r['pct']:>9.1f}{r['cumulative_pct']:>8.1f}"
              f"{r['cost_inr']:>14,.0f}")
    top = report["pareto_by_root_cause"][0]
    print(f" Top root cause incl. starvation: {top['cause']} ({top['lost_min']:.1f} min, INR {top['cost_inr']:,.0f})")
    print("-" * 86)
    si = report["startup_inrush"]
    print(f" Start-up inrush: {si['inrush_events']} restarts | naive 1.35 threshold would raise "
          f"{si['naive_single_threshold_false_alarms_total']} false overload alarms "
          f"({si['naive_single_threshold_false_alarms_from_inrush']} from inrush)")
    print(f"                  LinePulse inrush false alarms: {si['pulse_puck_inrush_false_alarms']} "
          f"({si['overload_samples_suppressed_by_inhibit']} over-threshold samples inhibited)")
    ew = report["early_warning"]
    print(f" Kurtosis early warning: {ew['jams_warned_60s_ahead']}/{ew['jams_with_precursor']} precursor jams warned, "
          f"mean lead {ew['mean_lead_time_s']} s; {ew['warnings_not_before_a_jam']} other warnings "
          f"({ew['nearmiss_precursors_injected']} near-miss precursors injected)")
    print(f" Economics: 3 x LinePulse = INR {report['economics']['hardware_cost_inr_3_nodes']:,} vs "
          f"INR {tot_cost:,.0f} unplanned downtime cost in this 24 h run")
    print("-" * 86)
    print(f" Output dir : {out_dir}")
    for name in ("telemetry_sample.csv", "stoppage_events.csv", "evaluation_report.json", chart_path.name):
        print(f"   - {name}")
    print(line)


# ----------------------------------------------------------------------------
def main(argv=None):
    global SEED
    ap = argparse.ArgumentParser(description="PS-04 LinePulse downtime simulation and evaluation")
    ap.add_argument("--seed", type=int, default=SEED)
    ap.add_argument("--no-matplotlib", action="store_true", help="always write the pure-Python SVG chart")
    ap.add_argument("--out-dir", type=Path, default=Path(__file__).resolve().parent / "output")
    args = ap.parse_args(argv)
    SEED = args.seed
    try:
        sys.stdout.reconfigure(encoding="utf-8")
    except Exception:
        pass
    out_dir: Path = args.out_dir
    out_dir.mkdir(parents=True, exist_ok=True)

    rng = random.Random(SEED)
    plan = build_plan(rng)
    sigs = {m: render_machine(m, plan, rng) for m in MACHINES}

    fsm_info, det_all, warns = {}, {}, {}
    for m in MACHINES:                                   # upstream machines are classified first
        fsm, lvl, events = run_fsm(sigs[m], m)
        fsm_info[m] = (fsm, lvl)
        warns[m] = early_warnings(sigs[m], lvl)
        windows = [(a, b) for a, b, _ in planned_windows(m)]
        for d in events:
            d.feat = event_features(sigs[m], lvl, d.start, d.end, windows)
            d.cause, d.link = classify(d.feat, find_upstream(m, d, det_all))
        det_all[m] = events

    report, status, pred, missed = evaluate(plan, sigs, det_all, fsm_info, warns)
    write_telemetry_sample(out_dir / "telemetry_sample.csv", sigs, pred)
    write_events(out_dir / "stoppage_events.csv", det_all, status)
    (out_dir / "evaluation_report.json").write_text(json.dumps(report, indent=2, ensure_ascii=False), encoding="utf-8")
    truth_seg, det_seg = segments(plan, det_all)
    chart = make_chart(out_dir, report, truth_seg, det_seg, force_svg=args.no_matplotlib)
    print_summary(report, chart, out_dir)


if __name__ == "__main__":
    main()
