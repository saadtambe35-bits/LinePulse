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
  onSelectMachine: (id: MachineId) => void;
}

interface Workpiece {
  id: number;
  x: number; // 0..1000 across factory canvas
  stamped: boolean;
}

const STATE_HEX: Record<MachineState, string> = {
  RUNNING: '#34d399',
  IDLE: '#22d3ee',
  PLANNED_STOP: '#64748b',
  POWER_LOSS: '#ef4444',
  JAM: '#fb7185',
  OVERLOAD: '#f97316',
  STARVATION: '#fbbf24',
  OPERATOR_STOP: '#eab308',
};

const TOWER_HEX: Record<string, string> = {
  GREEN: '#22c55e',
  AMBER: '#f59e0b',
  RED: '#ef4444',
  OFF: '#334155',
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
                  stroke={isFault ? '#fb7185' : '#22d3ee'}
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
                <circle
                  cx={cx - 18}
                  cy={cy + 6}
                  r={22 + 7 * emPulse}
                  fill="none"
                  stroke={isFault ? '#f97316' : '#06b6d4'}
                  strokeWidth="1"
                  strokeDasharray="3 4"
                />
              </g>
            )}

            {/* Vibration ripples */}
            {vibWave > 0.05 && (
              <g opacity={0.65 * vibWave}>
                <path
                  d={`M ${cx - 8} ${cy + 24} Q ${cx} ${cy + 30 + vibWave * 4} ${cx + 8} ${cy + 24}`}
                  fill="none"
                  stroke={isFault ? '#fbbf24' : '#34d399'}
                  strokeWidth="1.6"
                />
                <path
                  d={`M ${cx - 14} ${cy + 29} Q ${cx} ${cy + 36 + vibWave * 5} ${cx + 14} ${cy + 29}`}
                  fill="none"
                  stroke={isFault ? '#fb7185' : '#34d399'}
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
                strokeWidth="1.5"
                strokeDasharray="3 3"
                opacity="0.75"
              />
            )}
          </g>
        )}

        {/* Magnetic Clip-On PULSE-PUCK on motor housing */}
        <g transform={`translate(${cx - 14}, ${cy - 12})`}>
          <rect
            width="28"
            height="20"
            rx="5"
            fill="#0f172a"
            stroke={m.wifiOnline ? '#22d3ee' : '#f59e0b'}
            strokeWidth="1.8"
          />
          {/* Neodymium magnet base strip */}
          <rect x="3" y="18" width="22" height="3" rx="1" fill="#64748b" />
          {/* Live status LED */}
          <circle cx="8" cy="7" r="3" fill={STATE_HEX[st]} />
          {/* Battery / LittleFS indicator */}
          <text x="14" y="9" fontSize="6.5" fontFamily="monospace" fill="#cbd5e1" fontWeight="700">
            {m.wifiOnline ? 'WF' : 'FS'}
          </text>
          <text x="4" y="16" fontSize="6" fontFamily="monospace" fill="#94a3b8">
            {Math.round(m.batteryPct)}%
          </text>
          {/* Wi-Fi arcs or LittleFS flash badge */}
          {m.wifiOnline ? (
            <path
              d="M 10 -4 Q 14 -8 18 -4 M 7 -7 Q 14 -13 21 -7"
              fill="none"
              stroke="#22d3ee"
              strokeWidth="1.3"
              opacity={0.45 + 0.55 * Math.abs(Math.sin(phase * 1.8))}
            />
          ) : (
            <rect x="20" y="-8" width="14" height="9" rx="2" fill="#f59e0b" />
          )}
          {!m.wifiOnline && (
            <text x="27" y="-1.5" textAnchor="middle" fontSize="6" fontFamily="monospace" fill="#020617" fontWeight="800">
              Q:{m.bufferedEventCount}
            </text>
          )}
        </g>

        {/* Physical Tower Stack-Light */}
        <g transform={`translate(${cx + 31}, ${cy - 54})`}>
          <line x1="5" y1="30" x2="5" y2="54" stroke="#475569" strokeWidth="2.5" />
          <rect x="0" y="0" width="10" height="30" rx="3" fill="#0f172a" stroke="#475569" strokeWidth="1.2" />
          <circle cx="5" cy="6" r="3" fill={s.towerColor === 'RED' ? '#ef4444' : '#1e293b'} />
          <circle cx="5" cy="15" r="3" fill={s.towerColor === 'AMBER' ? '#f59e0b' : '#1e293b'} />
          <circle cx="5" cy="24" r="3" fill={s.towerColor === 'GREEN' ? '#22c55e' : '#1e293b'} />
          {s.towerColor !== 'OFF' && (
            <circle
              cx="5"
              cy={s.towerColor === 'RED' ? 6 : s.towerColor === 'AMBER' ? 15 : 24}
              r="7"
              fill={towerHex}
              opacity="0.28"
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
          fill="#090f1d"
          stroke={selected ? '#22d3ee' : color}
          strokeWidth={selected ? 2 : 1.2}
        />
        <text x="10" y="16" fontSize="10" fontFamily="monospace" fontWeight="700" fill="#f1f5f9">
          {m.id}
        </text>
        <text x="204" y="16" textAnchor="end" fontSize="8.5" fontFamily="monospace" fontWeight="700" fill={color}>
          {STATE_LABELS[st].toUpperCase()}
        </text>
        <text x="10" y="32" fontSize="9" fontFamily="monospace" fill="#94a3b8">
          EM {m.currentSample.emFluxNorm.toFixed(2)} · {m.currentSample.vibrationRmsG.toFixed(2)}g · {m.currentSample.frameTempC.toFixed(0)}°C
        </text>
      </g>
    );
  };

  const maxTimelineWindow = Math.max(60, simSec);

  return (
    <section
      aria-label="Animated Factory Corridor Digital Twin"
      className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 shadow-xl"
    >
      {/* Top Canvas Header */}
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-cyan-400" />
          <h2 className="text-xs font-bold uppercase tracking-widest text-slate-200">
            Live Factory Floor Digital Twin — Zero-Wire Shop-Floor Simulation
          </h2>
          <span className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-cyan-300">
            T+{fmtClock(simSec)}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setXrayMode((v) => !v)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
              xrayMode
                ? 'border-cyan-400 bg-cyan-500/15 text-cyan-300 shadow-[0_0_12px_rgba(34,211,238,0.25)]'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:border-slate-500'
            }`}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="3" />
              <path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7Z" />
            </svg>
            X-Ray Sensors: {xrayMode ? 'ON' : 'OFF'}
          </button>
          <span className="text-[11px] text-slate-400">Click any machine to inspect waveforms</span>
        </div>
      </div>

      {/* Animated SVG Factory Corridor */}
      <div className="overflow-hidden rounded-xl border border-slate-800 bg-[#050912]">
        <svg viewBox="0 0 1000 295" className="h-auto w-full select-none" role="img" aria-label="Animated 3-machine factory line">
          <defs>
            <pattern id="grid-bg" width="24" height="24" patternUnits="userSpaceOnUse">
              <path d="M 24 0 L 0 0 0 24" fill="none" stroke="#0f172a" strokeWidth="1" />
            </pattern>
            <linearGradient id="belt-grad" x1="0" x2="1" y1="0" y2="0">
              <stop offset="0%" stopColor="#1e293b" />
              <stop offset="100%" stopColor="#0f172a" />
            </linearGradient>
          </defs>

          <rect width="1000" height="295" fill="url(#grid-bg)" />

          {/* Floor datum line */}
          <line x1="20" y1="226" x2="980" y2="226" stroke="#1e293b" strokeWidth="2" />

          {/* Conveyor Belt Track connecting LATHE-01 -> PRESS-02 -> CONVEYOR-03 -> Output */}
          <rect x="150" y="182" width="795" height="14" rx="4" fill="url(#belt-grad)" stroke="#334155" strokeWidth="1.2" />
          {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14].map((idx) => {
            const rx = 165 + idx * 54;
            return (
              <g key={idx} transform={`translate(${rx}, 189)`}>
                <circle r="4.5" fill="#334155" stroke="#64748b" strokeWidth="1" />
                <line
                  x1="-3"
                  y1="0"
                  x2="3"
                  y2="0"
                  stroke="#cbd5e1"
                  strokeWidth="1"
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
                stroke="#f59e0b"
                strokeWidth="2"
                strokeDasharray="6 4"
              >
                <animate attributeName="stroke-dashoffset" from="20" to="0" dur="0.9s" repeatCount="indefinite" />
              </path>
              <rect x="255" y="22" width="166" height="20" rx="4" fill="#451a03" stroke="#f59e0b" strokeWidth="1.2" />
              <text x="338" y="35.5" textAnchor="middle" fontSize="9" fontFamily="monospace" fontWeight="700" fill="#fcd34d">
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
                fill={p.stamped ? '#22d3ee' : '#94a3b8'}
                stroke={p.stamped ? '#67e8f9' : '#cbd5e1'}
                strokeWidth="1"
              />
              {p.stamped && <circle cx="8" cy="7" r="2.5" fill="#083344" />}
            </g>
          ))}

          {/* Output Crate on far right */}
          <g transform="translate(936, 174)">
            <rect width="46" height="52" rx="4" fill="#0f172a" stroke="#334155" strokeWidth="1.5" />
            <text x="23" y="28" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#64748b" fontWeight="700">
              OUT
            </text>
            <text x="23" y="40" textAnchor="middle" fontSize="8" fontFamily="monospace" fill="#34d399">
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
              fill="#111827"
              stroke={lathe.id === selectedMachineId ? '#22d3ee' : STATE_HEX[latheSt]}
              strokeWidth={lathe.id === selectedMachineId ? 2.4 : 1.5}
            />
            {/* Motor casing (glows orange on overload) */}
            <rect
              x="56"
              y="130"
              width="56"
              height="44"
              rx="6"
              fill={latheSt === 'OVERLOAD' ? '#7c2d12' : '#1e293b'}
              stroke={latheSt === 'OVERLOAD' ? '#f97316' : '#475569'}
              strokeWidth="1.5"
            />
            {/* Rotating Lathe Chuck */}
            <g transform="translate(144, 152)">
              <circle r="22" fill="#0f172a" stroke="#94a3b8" strokeWidth="2" />
              <g transform={`rotate(${chuckAngle})`}>
                <line x1="-18" y1="0" x2="18" y2="0" stroke="#cbd5e1" strokeWidth="3" />
                <line x1="0" y1="-18" x2="0" y2="18" stroke="#cbd5e1" strokeWidth="3" />
              </g>
              <circle r="7" fill={latheSt === 'JAM' ? '#fb7185' : '#334155'} />
            </g>
            {/* Cutting sparks when RUNNING, Jam hazard sparks when JAM */}
            {(latheSt === 'RUNNING' || latheSt === 'JAM') && (
              <g opacity={0.5 + 0.5 * Math.abs(Math.sin(phase * 4))}>
                <line
                  x1="158"
                  y1="148"
                  x2={170 + (phase % 3) * 2}
                  y2="136"
                  stroke={latheSt === 'JAM' ? '#fb7185' : '#fbbf24'}
                  strokeWidth="1.6"
                />
                <line
                  x1="160"
                  y1="154"
                  x2="174"
                  y2="162"
                  stroke={latheSt === 'JAM' ? '#ef4444' : '#fde047'}
                  strokeWidth="1.4"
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
              fill="#111827"
              stroke={press.id === selectedMachineId ? '#22d3ee' : STATE_HEX[pressSt]}
              strokeWidth={press.id === selectedMachineId ? 2.4 : 1.5}
            />
            {/* Hydraulic Cylinder Top */}
            <rect
              x="442"
              y="98"
              width="62"
              height="34"
              rx="4"
              fill={pressSt === 'OVERLOAD' ? '#7c2d12' : '#1e293b'}
              stroke={pressSt === 'OVERLOAD' ? '#f97316' : '#475569'}
              strokeWidth="1.5"
            />
            {/* Moving Ram + Die */}
            <g transform={`translate(453, ${132 + pressRamY})`}>
              <rect x="14" y="0" width="12" height="22" fill="#94a3b8" />
              <rect x="0" y="20" width="40" height="12" rx="2" fill={pressSt === 'JAM' ? '#fb7185' : '#38bdf8'} />
            </g>
            {/* Press Anvil */}
            <rect x="444" y="180" width="58" height="16" rx="2" fill="#334155" />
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
              fill="#111827"
              stroke={conv.id === selectedMachineId ? '#22d3ee' : STATE_HEX[convSt]}
              strokeWidth={conv.id === selectedMachineId ? 2.4 : 1.5}
            />
            {/* Packaging Arch + Drive Motor */}
            <rect x="730" y="128" width="118" height="44" rx="6" fill="#0f172a" stroke="#334155" strokeWidth="1.4" />
            <text x="789" y="154" textAnchor="middle" fontSize="9.5" fontFamily="monospace" fontWeight="700" fill="#cbd5e1">
              PACKAGING SEALER
            </text>
            <rect
              x="732"
              y="186"
              width="44"
              height="26"
              rx="4"
              fill={convSt === 'OVERLOAD' ? '#7c2d12' : '#1e293b'}
              stroke={convSt === 'OVERLOAD' ? '#f97316' : '#475569'}
              strokeWidth="1.4"
            />
            {renderPuckAndXray(conv, 756, 134)}
            {renderMachineBadge(conv, 682, 240)}
          </g>
        </svg>
      </div>

      {/* Legacy Sensor vs. PULSE-PUCK Duel Strip */}
      <div className="mt-3 grid grid-cols-1 gap-2.5 md:grid-cols-2">
        <div className="flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-950/20 px-3.5 py-2.5">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-rose-300">
              Legacy Single-CT Threshold (Naive)
            </div>
            <div className="mt-0.5 text-xs text-slate-300">
              {anyInrush
                ? 'Tripping FALSE OVERLOAD on motor start-up inrush!'
                : starvationVictim
                  ? `Reports "${starvationVictim.id}: IDLE" (misses upstream cause)`
                  : 'No 2s inrush inhibit — treats every start spike as fault'}
            </div>
          </div>
          <span className="shrink-0 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 font-mono text-xs font-bold text-rose-300">
            False Alarms: {legacyFalseAlarms}
          </span>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-emerald-500/30 bg-emerald-950/20 px-3.5 py-2.5">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-emerald-300">
              LinePulse Tri-Modal FSM (Ours)
            </div>
            <div className="mt-0.5 text-xs text-slate-300">
              {anyInrush
                ? 'Start-up inrush inhibited cleanly (2s gate active)'
                : starvationVictim && upstreamFault
                  ? `Root Cause Linked: ${upstreamFault.id} → ${starvationVictim.id}`
                  : 'EM + Vibro-Acoustic + Optical Lamp fused with 3s debounce'}
            </div>
          </div>
          <span className="shrink-0 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 font-mono text-xs font-bold text-emerald-300">
            Inrush Blocked: {inrushSuppressedCount} · 0 False
          </span>
        </div>
      </div>

      {/* Shift Timeline Gantt Ribbon */}
      <div className="mt-3 rounded-xl border border-slate-800 bg-slate-950/90 p-3">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
            Shift State Timeline Ribbon (Live Dispatch Bar)
          </span>
          <div className="flex flex-wrap gap-3 font-mono text-[10px] text-slate-400">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-emerald-400" /> Run
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-rose-400" /> Jam/Power
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-orange-500" /> Overload
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-amber-400" /> Starve/Op
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-sm bg-slate-500" /> Planned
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
                    m.id === selectedMachineId ? 'text-cyan-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.id}
                </button>
                <div className="relative flex h-3.5 flex-1 overflow-hidden rounded bg-slate-900">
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
