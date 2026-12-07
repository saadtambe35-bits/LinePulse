import React, { useEffect, useRef, useState } from 'react';
import { STATE_LABELS, type MachineId, type MachineSnapshot, type MachineState } from '../types/contracts';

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

interface Workpiece {
  id: number;
  x: number; // 0..1000 across factory canvas
  stamped: boolean;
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

const TOWER_HEX: Record<string, string> = {
  GREEN: '#15803d',
  AMBER: '#d97706',
  RED: '#dc2626',
  OFF: '#cbd5e1',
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
  const [phase, setPhase] = useState<number>(0);
  const [parts, setParts] = useState<Workpiece[]>([
    { id: 1, x: 165, stamped: false },
    { id: 2, x: 295, stamped: false },
    { id: 3, x: 435, stamped: true },
    { id: 4, x: 585, stamped: true },
    { id: 5, x: 745, stamped: true },
    { id: 6, x: 885, stamped: true },
  ]);

  const nextPartId = useRef<number>(7);
  const spawnAccum = useRef<number>(0);
  const machinesRef = useRef<MachineSnapshot[]>(machines);
  machinesRef.current = machines;

  useEffect(() => {
    if (isPaused) return;
    let rafId = 0;
    let lastTs = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.08, (now - lastTs) / 1000);
      lastTs = now;

      const list = machinesRef.current;
      const lathe = list.find((m) => m.id === 'LATHE-01');
      const press = list.find((m) => m.id === 'PRESS-02');
      const conv = list.find((m) => m.id === 'CONVEYOR-03');

      const latheRunning = lathe?.detectedState === 'RUNNING';
      const pressRunning = press?.detectedState === 'RUNNING';
      const convRunning = conv?.detectedState === 'RUNNING';

      setPhase((prev) => (prev + dt * 6) % (Math.PI * 200));

      if (latheRunning) {
        spawnAccum.current += dt;
      }
      const shouldSpawn = latheRunning && spawnAccum.current >= 1.55;
      if (shouldSpawn) spawnAccum.current = 0;

      setParts((prevParts) => {
        const moved: Workpiece[] = [];
        for (const p of prevParts) {
          let speed = 0;
          // Zone 1: Lathe output belt (150 -> 430)
          if (p.x < 430) {
            speed = latheRunning || pressRunning ? 88 : 0;
          } else if (p.x < 715) {
            // Zone 2: Press -> Conveyor belt (430 -> 715)
            speed = pressRunning || convRunning ? 92 : 0;
          } else {
            // Zone 3: Conveyor -> Output crate (715 -> 955)
            speed = convRunning ? 98 : 0;
          }

          const nx = p.x + speed * dt;
          if (nx < 952) {
            moved.push({
              ...p,
              x: nx,
              stamped: p.stamped || (pressRunning && nx >= 470),
            });
          }
        }
        if (shouldSpawn) {
          moved.push({ id: nextPartId.current++, x: 162, stamped: false });
        }
        return moved;
      });

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPaused]);

  const lathe = machines.find((m) => m.id === 'LATHE-01') ?? machines[0];
  const press = machines.find((m) => m.id === 'PRESS-02') ?? machines[1];
  const conv = machines.find((m) => m.id === 'CONVEYOR-03') ?? machines[2];

  const anyInrush = machines.some((m) => m.inrushInhibitActive);
  const starvationVictim = machines.find((m) => m.detectedState === 'STARVATION');
  const upstreamFault = machines.find(
    (m) => m.detectedState === 'JAM' || m.detectedState === 'OVERLOAD' || m.detectedState === 'POWER_LOSS',
  );

  // Animation helpers driven by real machine state
  const stateOf = (m: MachineSnapshot) => m.detectedState;
  const latheSt = stateOf(lathe);
  const pressSt = stateOf(press);
  const convSt = stateOf(conv);

  const shakeOffset = (st: MachineState, idx: number): number => {
    if (st === 'JAM') return Math.sin(phase * 9 + idx) * 3.2;
    if (st === 'OVERLOAD') return Math.sin(phase * 7 + idx) * 2.2;
    return 0;
  };

  const chuckAngle = latheSt === 'RUNNING' ? (phase * 75) % 360 : latheSt === 'IDLE' ? (phase * 18) % 360 : 0;
  const pressRamY = pressSt === 'RUNNING' ? 8 * (0.5 - 0.5 * Math.cos(phase * 1.4)) : 0;
  const rollerAngle = convSt === 'RUNNING' ? (phase * 65) % 360 : convSt === 'IDLE' ? (phase * 16) % 360 : 0;

  const renderPuckAndXray = (m: MachineSnapshot, cx: number, cy: number) => {
    const st = m.detectedState;
    const s = m.currentSample;
    const isFault = st === 'JAM' || st === 'OVERLOAD';
    const isPowerLoss = st === 'POWER_LOSS';
    const emPulse = isPowerLoss ? 0 : 0.4 + 0.6 * Math.abs(Math.sin(phase * (isFault ? 2.6 : 1.1)));
    const vibWave = st === 'RUNNING' || isFault ? Math.abs(Math.sin(phase * 3.2)) : 0;
    const towerHex = TOWER_HEX[s.towerColor] ?? '#334155';

    return (
      <g>
        {/* X-Ray Invisible Physics Overlays */}
        {xrayMode && (
          <g>
            {/* Stray EM Flux rings */}
            {!isPowerLoss && (
              <g opacity={0.75 * emPulse}>
                <circle
                  cx={cx - 18}
                  cy={cy + 6}
                  r={14 + 5 * emPulse}
                  fill="none"
                  stroke={isFault ? '#dc2626' : '#b36e34'}
                  strokeWidth="1.6"
                  strokeDasharray="4 3"
                />
                <circle
                  cx={cx - 18}
                  cy={cy + 6}
                  r={22 + 7 * emPulse}
                  fill="none"
                  stroke={isFault ? '#d97706' : '#d99f66'}
                  strokeWidth="1.2"
                  strokeDasharray="3 4"
                />
              </g>
            )}

            {/* Vibration ripples */}
            {vibWave > 0.05 && (
              <g opacity={0.7 * vibWave}>
                <path
                  d={`M ${cx - 8} ${cy + 24} Q ${cx} ${cy + 30 + vibWave * 4} ${cx + 8} ${cy + 24}`}
                  fill="none"
                  stroke={isFault ? '#d97706' : '#15803d'}
                  strokeWidth="1.6"
                />
                <path
                  d={`M ${cx - 14} ${cy + 29} Q ${cx} ${cy + 36 + vibWave * 5} ${cx + 14} ${cy + 29}`}
                  fill="none"
                  stroke={isFault ? '#dc2626' : '#15803d'}
                  strokeWidth="1.2"
                />
              </g>
            )}

            {/* Optical ray from Tower Light to Puck TCS34725 */}
            {s.towerColor !== 'OFF' && (
              <line
                x1={cx + 36}
                y1={cy - 44}
                x2={cx + 8}
                y2={cy - 6}
                stroke={towerHex}
                strokeWidth="1.6"
                strokeDasharray="3 3"
                opacity="0.85"
              />
            )}
          </g>
        )}

        {/* Magnetic Clip-On LinePulse on motor housing */}
        <g transform={`translate(${cx - 14}, ${cy - 12})`}>
          <rect
            width="28"
            height="20"
            rx="5"
            fill="#ffffff"
            stroke={m.wifiOnline ? '#b36e34' : '#d97706'}
            strokeWidth="1.7"
          />
          {/* Neodymium magnet base strip */}
          <rect x="3" y="18" width="22" height="3" rx="1" fill="#334155" />
          {/* Live status LED */}
          <circle cx="8" cy="7" r="3" fill={STATE_HEX[st]} />
          {/* Battery / LittleFS indicator */}
          <text x="14" y="9" fontSize="6.5" fontFamily="monospace" fill="#0f172a" fontWeight="700">
            {m.wifiOnline ? 'WF' : 'FS'}
          </text>
          <text x="4" y="16" fontSize="6" fontFamily="monospace" fill="#475569">
            {Math.round(m.batteryPct)}%
          </text>
          {/* Wi-Fi arcs or LittleFS flash badge */}
          {m.wifiOnline ? (
            <path
              d="M 10 -4 Q 14 -8 18 -4 M 7 -7 Q 14 -13 21 -7"
              fill="none"
              stroke="#b36e34"
              strokeWidth="1.4"
              opacity={0.5 + 0.5 * Math.abs(Math.sin(phase * 1.8))}
            />
          ) : (
            <rect x="20" y="-8" width="14" height="9" rx="2" fill="#d97706" />
          )}
          {!m.wifiOnline && (
            <text x="27" y="-1.5" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#ffffff" fontWeight="800">
              Q:{m.bufferedEventCount}
            </text>
          )}
        </g>

        {/* Physical Tower Stack-Light */}
        <g transform={`translate(${cx + 31}, ${cy - 54})`}>
          <line x1="5" y1="30" x2="5" y2="54" stroke="#334155" strokeWidth="2.5" />
          <rect x="0" y="0" width="10" height="30" rx="3" fill="#ffffff" stroke="#334155" strokeWidth="1.2" />
          <circle cx="5" cy="6" r="3" fill={s.towerColor === 'RED' ? '#dc2626' : '#e2e6ec'} />
          <circle cx="5" cy="15" r="3" fill={s.towerColor === 'AMBER' ? '#d97706' : '#e2e6ec'} />
          <circle cx="5" cy="24" r="3" fill={s.towerColor === 'GREEN' ? '#15803d' : '#e2e6ec'} />
          {s.towerColor !== 'OFF' && (
            <circle
              cx="5"
              cy={s.towerColor === 'RED' ? 6 : s.towerColor === 'AMBER' ? 15 : 24}
              r="7"
              fill={towerHex}
              opacity="0.22"
            />
          )}
        </g>
      </g>
    );
  };

  const renderMachineBadge = (m: MachineSnapshot, x: number, y: number) => {
    const selected = m.id === selectedMachineId;
    const st = m.detectedState;
    const color = STATE_HEX[st];
    return (
      <g transform={`translate(${x}, ${y})`}>
        <rect
          width="214"
          height="42"
          rx="8"
          fill="#ffffff"
          stroke={selected ? '#1d4ed8' : color}
          strokeWidth={selected ? 2 : 1.2}
        />
        <text x="10" y="16" fontSize="10" fontFamily="monospace" fontWeight="700" fill="#0f172a">
          {m.id}
        </text>
        <text x="204" y="16" textAnchor="end" fontSize="8.5" fontFamily="monospace" fontWeight="700" fill={color}>
          {m.debounceProgressPct > 0 && m.debounceProgressPct < 100
            ? `DEB ${((m.debounceProgressPct / 100) * 3).toFixed(1)}/3s`
            : STATE_LABELS[st].toUpperCase()}
        </text>
        <text x="10" y="32" fontSize="9" fontFamily="monospace" fill="#475569">
          EM {m.currentSample.emFluxNorm.toFixed(2)} · {m.currentSample.vibrationRmsG.toFixed(2)}g · {m.currentSample.frameTempC.toFixed(0)}°C
        </text>
      </g>
    );
  };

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
            Live Factory Floor Digital Twin — Zero-Wire Shop-Floor Simulation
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
          <span className="text-[11px] text-[var(--text-muted)]">Click any machine to inspect waveforms</span>
        </div>
      </div>

      {/* Animated SVG Factory Corridor */}
      <div className="twin-well overflow-hidden">
        <svg viewBox="0 0 1000 295" className="h-auto w-full select-none" role="img" aria-label="Animated 3-machine factory line">
          <defs>
            <pattern id="grid-bg" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke="rgba(15, 23, 42, 0.06)" strokeWidth="1" />
            </pattern>
            <linearGradient id="belt-grad" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#dde2ea" />
              <stop offset="100%" stopColor="#eceef2" />
            </linearGradient>
          </defs>

          <rect width="1000" height="295" fill="rgba(248, 250, 252, 0.65)" />
          <rect width="1000" height="295" fill="url(#grid-bg)" />

          {/* Floor datum line */}
          <line x1="20" y1="226" x2="980" y2="226" stroke="#cbd5e1" strokeWidth="2" />

          {/* Conveyor Belt Track connecting LATHE-01 -> PRESS-02 -> CONVEYOR-03 -> Output */}
          <rect x="150" y="182" width="795" height="14" rx="4" fill="url(#belt-grad)" stroke="#334155" strokeWidth="1.2" />
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((idx) => {
            const rx = 165 + idx * 54;
            return (
              <g key={idx} transform={`translate(${rx}, 189)`}>
                <circle r="4.5" fill="#ffffff" stroke="#334155" strokeWidth="1" />
                <line
                  x1="-3"
                  y1="0"
                  x2="3"
                  y2="0"
                  stroke="#0f172a"
                  strokeWidth="1.2"
                  transform={`rotate(${rollerAngle})`}
                />
              </g>
            );
          })}

          {/* Starvation Cascade Animated Banner between machines */}
          {starvationVictim && upstreamFault && (
            <g>
              <path
                d="M 195 42 L 455 42"
                fill="none"
                stroke="#d97706"
                strokeWidth="2"
                className="glow-cascade-line"
              />
              <rect x="255" y="22" width="166" height="20" rx="4" fill="#fffbeb" stroke="#fde68a" strokeWidth="1.2" />
              <text x="338" y="35.5" textAnchor="middle" fontSize="9" fontFamily="monospace" fontWeight="700" fill="#d97706">
                CASCADE: {upstreamFault.id} → {starvationVictim.id}
              </text>
            </g>
          )}

          {/* Animated Workpieces riding the belt */}
          {parts.map((p) => (
            <g key={p.id} transform={`translate(${p.x}, 167)`}>
              <rect
                width="16"
                height="14"
                rx="2"
                fill={p.stamped ? '#1d4ed8' : '#94a3b8'}
                stroke={p.stamped ? '#1e293b' : '#475569'}
                strokeWidth="1"
              />
              {p.stamped && <circle cx="8" cy="7" r="2.5" fill="#ffffff" />}
            </g>
          ))}

          {/* Output Crate on far right */}
          <g transform="translate(936, 174)">
            <rect width="46" height="52" rx="4" fill="#ffffff" stroke="#94a3b8" strokeWidth="1.5" />
            <text x="23" y="28" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#475569" fontWeight="700">
              OUT
            </text>
            <text x="23" y="40" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#15803d" fontWeight="700">
              BIN
            </text>
          </g>

          {/* ==================== MACHINE 1: LATHE-01 ==================== */}
          <g
            transform={`translate(${shakeOffset(latheSt, 1)}, 0)`}
            className="cursor-pointer"
            onClick={() => onSelectMachine('LATHE-01')}
          >
            {/* Base & headstock */}
            <rect
              x="44"
              y="108"
              width="142"
              height="118"
              rx="8"
              fill="#ffffff"
              stroke={lathe.id === selectedMachineId ? '#1d4ed8' : STATE_HEX[latheSt]}
              strokeWidth={lathe.id === selectedMachineId ? 2.4 : 1.5}
            />
            {/* Motor casing (glows amber on overload) */}
            <rect
              x="56"
              y="130"
              width="56"
              height="44"
              rx="6"
              fill={latheSt === 'OVERLOAD' ? '#fffbeb' : '#eceef2'}
              stroke={latheSt === 'OVERLOAD' ? '#d97706' : '#94a3b8'}
              strokeWidth="1.5"
            />
            {/* Rotating Lathe Chuck */}
            <g transform="translate(144, 152)">
              <circle r="22" fill="#f8fafc" stroke="#334155" strokeWidth="2" />
              <g transform={`rotate(${chuckAngle})`}>
                <line x1="-18" y1="0" x2="18" y2="0" stroke="#0f172a" strokeWidth="3" />
                <line x1="0" y1="-18" x2="0" y2="18" stroke="#0f172a" strokeWidth="3" />
              </g>
              <circle r="7" fill={latheSt === 'JAM' ? '#dc2626' : '#94a3b8'} />
            </g>
            {/* Cutting sparks when RUNNING, Jam hazard sparks when JAM */}
            {(latheSt === 'RUNNING' || latheSt === 'JAM') && (
              <g opacity={0.6 + 0.4 * Math.abs(Math.sin(phase * 4))}>
                <line
                  x1="158"
                  y1="148"
                  x2={170 + (phase % 3) * 2}
                  y2="136"
                  stroke={latheSt === 'JAM' ? '#dc2626' : '#d97706'}
                  strokeWidth="1.8"
                />
                <line
                  x1="160"
                  y1="154"
                  x2="174"
                  y2="162"
                  stroke={latheSt === 'JAM' ? '#dc2626' : '#b36e34'}
                  strokeWidth="1.5"
                />
              </g>
            )}
            {renderPuckAndXray(lathe, 86, 130)}
            {renderMachineBadge(lathe, 10, 240)}
          </g>

          {/* ==================== MACHINE 2: PRESS-02 ==================== */}
          <g
            transform={`translate(${shakeOffset(pressSt, 2)}, 0)`}
            className="cursor-pointer"
            onClick={() => onSelectMachine('PRESS-02')}
          >
            <rect
              x="404"
              y="92"
              width="138"
              height="134"
              rx="8"
              fill="#ffffff"
              stroke={press.id === selectedMachineId ? '#1d4ed8' : STATE_HEX[pressSt]}
              strokeWidth={press.id === selectedMachineId ? 2.4 : 1.5}
            />
            {/* Hydraulic Cylinder Top */}
            <rect
              x="442"
              y="98"
              width="62"
              height="34"
              rx="4"
              fill={pressSt === 'OVERLOAD' ? '#fffbeb' : '#eceef2'}
              stroke={pressSt === 'OVERLOAD' ? '#d97706' : '#94a3b8'}
              strokeWidth="1.5"
            />
            {/* Moving Ram + Die */}
            <g transform={`translate(453, ${132 + pressRamY})`}>
              <rect x="14" y="0" width="12" height="22" fill="#475569" />
              <rect x="0" y="20" width="40" height="12" rx="2" fill={pressSt === 'JAM' ? '#dc2626' : '#1d4ed8'} />
            </g>
            {/* Press Anvil */}
            <rect x="444" y="180" width="58" height="16" rx="2" fill="#cbd5e1" stroke="#334155" strokeWidth="1" />
            {renderPuckAndXray(press, 456, 118)}
            {renderMachineBadge(press, 366, 240)}
          </g>

          {/* ==================== MACHINE 3: CONVEYOR-03 ==================== */}
          <g
            transform={`translate(${shakeOffset(convSt, 3)}, 0)`}
            className="cursor-pointer"
            onClick={() => onSelectMachine('CONVEYOR-03')}
          >
            <rect
              x="716"
              y="116"
              width="146"
              height="110"
              rx="8"
              fill="#ffffff"
              stroke={conv.id === selectedMachineId ? '#1d4ed8' : STATE_HEX[convSt]}
              strokeWidth={conv.id === selectedMachineId ? 2.4 : 1.5}
            />
            {/* Packaging Arch + Drive Motor */}
            <rect x="730" y="128" width="118" height="44" rx="6" fill="#f8fafc" stroke="#94a3b8" strokeWidth="1.4" />
            <text x="789" y="154" textAnchor="middle" fontSize="9.5" fontFamily="monospace" fontWeight="700" fill="#0f172a">
              PACKAGING SEALER
            </text>
            <rect
              x="732"
              y="186"
              width="44"
              height="26"
              rx="4"
              fill={convSt === 'OVERLOAD' ? '#fffbeb' : '#eceef2'}
              stroke={convSt === 'OVERLOAD' ? '#d97706' : '#94a3b8'}
              strokeWidth="1.4"
            />
            {renderPuckAndXray(conv, 756, 134)}
            {renderMachineBadge(conv, 682, 240)}
          </g>
        </svg>
      </div>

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
