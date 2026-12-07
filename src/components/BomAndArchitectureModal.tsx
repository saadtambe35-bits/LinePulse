import React from 'react';
import { TWO_TIER_BOM } from '../types/contracts';

export interface BomAndArchitectureModalProps {
  isOpen: boolean;
  liveDowntimeCostInr?: number;
  simSec?: number;
  onClose: () => void;
}

/* -------------------------------------------------------------------------- */
/*  BOM adapter — normalises TWO_TIER_BOM into comparable rows.               */
/*  Accepted shapes:                                                          */
/*   A) array of { name, prototypeInr, industrialInr, ... }                   */
/*   B) { prototype: {items|lines, totalInr}, industrial: {items|lines, … } } */
/*  If your contract differs, edit `normaliseBom` only.                       */
/* -------------------------------------------------------------------------- */

interface BomRow {
  name: string;
  note?: string;
  prototype: number | null;
  industrial: number | null;
}

interface BomView {
  rows: BomRow[];
  prototypeTotal: number;
  industrialTotal: number;
}

const PLC_RETROFIT_INR = 25000;

const n = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const inr = (v: number | null) => (v == null ? '—' : `₹${Math.round(v).toLocaleString('en-IN')}`);

/* eslint-disable @typescript-eslint/no-explicit-any */
function itemsOf(tier: any): any[] {
  if (Array.isArray(tier)) return tier;
  return tier?.items ?? tier?.lines ?? tier?.parts ?? [];
}
const nameOf = (i: any): string => String(i?.name ?? i?.part ?? i?.item ?? i?.component ?? 'Item');
const costOf = (i: any): number | null => {
  const total = n(i?.totalInr);
  if (total != null) return total;
  const unit = n(i?.unitCostInr ?? i?.costInr ?? i?.priceInr ?? i?.inr ?? i?.cost ?? i?.price);
  if (unit == null) return null;
  return unit * (n(i?.qty) ?? 1);
};

function normaliseBom(raw: unknown): BomView {
  const b = raw as any;
  const rows: BomRow[] = [];
  let pTotal: number | null = null;
  let iTotal: number | null = null;

  if (Array.isArray(b)) {
    b.forEach((r) =>
      rows.push({
        name: nameOf(r),
        note: r?.prototypeSpec && r?.industrialSpec ? `${r.prototypeSpec} → ${r.industrialSpec}` : (r?.role ?? r?.note ?? r?.notes),
        prototype: n(r?.prototypeCostInr ?? r?.prototypeInr ?? r?.prototype ?? r?.prototypeCost),
        industrial: n(r?.industrialCostInr ?? r?.industrialInr ?? r?.industrial ?? r?.industrialCost),
      }),
    );
  } else if (b && typeof b === 'object') {
    const proto = b.prototype ?? b.hackathon ?? b.tier1 ?? b.prototypeTier;
    const ind = b.industrial ?? b.production ?? b.tier2 ?? b.industrialTier;
    pTotal = n(proto?.totalInr ?? proto?.total);
    iTotal = n(ind?.totalInr ?? ind?.total);
    const map = new Map<string, BomRow>();
    itemsOf(proto).forEach((i) => map.set(nameOf(i), { name: nameOf(i), note: i?.note, prototype: costOf(i), industrial: null }));
    itemsOf(ind).forEach((i) => {
      const k = nameOf(i);
      const row = map.get(k) ?? { name: k, note: i?.note, prototype: null, industrial: null };
      row.industrial = costOf(i);
      map.set(k, row);
    });
    rows.push(...map.values());
  }

  const sum = (key: 'prototype' | 'industrial') => rows.reduce((s, r) => s + (r[key] ?? 0), 0);
  return {
    rows,
    prototypeTotal: pTotal ?? (sum('prototype') || 865),
    industrialTotal: iTotal ?? (sum('industrial') || 2420),
  };
}
/* eslint-enable @typescript-eslint/no-explicit-any */

/* -------------------------------------------------------------------------- */
/*  Tab 1 — BOM                                                               */
/* -------------------------------------------------------------------------- */

const Shield: React.FC = () => (
  <svg viewBox="0 0 24 24" className="h-4 w-4 shrink-0" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z" />
    <polyline points="8.5,12 11,14.5 15.5,9.5" />
  </svg>
);

const TierCard: React.FC<{
  title: string;
  sub: string;
  total: string;
  tone: 'amber' | 'emerald' | 'rose';
  badge?: React.ReactNode;
  children?: React.ReactNode;
}> = ({ title, sub, total, tone, badge, children }) => {
  const c = {
    amber: 'border-amber-500/30 text-amber-700',
    emerald: 'border-teal-500/30 text-[#0D9488]',
    rose: 'border-rose-500/30 text-rose-700',
  }[tone];
  return (
    <div className={`tactile-subcard rounded-xl p-3 ${c.split(' ')[0]}`}>
      <div className="text-[11px] font-medium text-[#46666D]">{sub}</div>
      <div className="mt-0.5 text-sm font-semibold text-[#0F2A2E]">{title}</div>
      <div className={`mt-2 font-mono text-2xl font-bold tabular-nums ${c.split(' ')[1]}`}>{total}</div>
      {badge && <div className="mt-2">{badge}</div>}
      {children}
    </div>
  );
};

const BomTab: React.FC<{ liveDowntimeCostInr: number; simSec: number }> = ({ liveDowntimeCostInr, simSec }) => {
  const bom = React.useMemo(() => normaliseBom(TWO_TIER_BOM), []);
  const savings = Math.round((1 - bom.industrialTotal / PLC_RETROFIT_INR) * 100);
  const kit3Cost = bom.prototypeTotal * 3;
  const estDailyLoss = simSec > 30 && liveDowntimeCostInr > 0 ? Math.round((liveDowntimeCostInr / simSec) * 86400) : 23211;
  const paybackHours = estDailyLoss > 0 ? ((kit3Cost / estDailyLoss) * 24).toFixed(1) : '2.7';

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <TierCard title="24h Hackathon Prototype" sub="Tier 1 (Per Node)" total={inr(bom.prototypeTotal)} tone="amber" />
        <TierCard title="Industrial Production Spec" sub="Tier 2 (Per Node)" total={inr(bom.industrialTotal)} tone="emerald" />
        <TierCard title="Traditional PLC Retrofit" sub="Baseline" total={`${inr(PLC_RETROFIT_INR)}+`} tone="rose">
          <div className="mt-2 text-[11px] text-[#46666D]">
            Industrial LinePulse is ≈{savings}% cheaper per machine.
          </div>
        </TierCard>
      </div>

      {/* 3-Stage Scaling & Live ROI Payback */}
      <div className="tactile-subcard rounded-xl border-sky-500/25 p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-[#0284C7]">
            3-Stage Shop-Floor Scaling Plan &amp; Dynamic ROI
          </h4>
          <span className="rounded-md border border-teal-500/30 bg-teal-500/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[#0D9488]">
            3-Node Kit ({inr(kit3Cost)}) Payback: ~{paybackHours} hrs (vs {inr(estDailyLoss)}/day loss)
          </span>
        </div>
        <div className="mt-3 grid gap-2.5 md:grid-cols-3">
          <div className="rounded-lg border border-white/80 bg-white/65 p-2.5 text-xs">
            <div className="font-mono text-[11px] font-semibold text-amber-700">Stage 1 · 1 Pilot Machine</div>
            <div className="mt-1 font-semibold text-[#0F2A2E]">₹865 Single Clip-On Node</div>
            <p className="mt-1 text-[11px] text-[#46666D]">30s auto-baseline on bottleneck Lathe; direct Wi-Fi telemetry.</p>
          </div>
          <div className="rounded-lg border border-white/80 bg-white/65 p-2.5 text-xs">
            <div className="font-mono text-[11px] font-semibold text-[#0284C7]">Stage 2 · 1 Line (5 Machines)</div>
            <div className="mt-1 font-semibold text-[#0F2A2E]">5× Nodes + Cascade Linking</div>
            <p className="mt-1 text-[11px] text-[#46666D]">Links upstream Jams to downstream Starvation; Edge-Only Tx.</p>
          </div>
          <div className="rounded-lg border border-white/80 bg-white/65 p-2.5 text-xs">
            <div className="font-mono text-[11px] font-semibold text-[#0D9488]">Stage 3 · 50-Machine Floor</div>
            <div className="mt-1 font-semibold text-[#0F2A2E]">Nodes + ₹3,500 Pi/LoRa Gateway</div>
            <p className="mt-1 text-[11px] text-[#46666D]">1 gateway handles 20–30 nodes via MQTT/LoRaWAN → ERP/MES.</p>
          </div>
        </div>
      </div>

      <div className="flex items-start gap-2 rounded-xl border border-teal-500/25 bg-teal-50/75 px-3 py-2.5 text-[#0F2A2E]">
        <Shield />
        <div className="text-xs leading-relaxed">
          <span className="font-semibold text-[#0D9488]">FCRIT 5V Safety Compliance.</span> The puck is entirely 5V DC, clip-on and non-invasive: no
          connection to 440V power or machine control wiring. Sensing is contactless (stray EM flux, vibration, optical tower
          lamp), so it can be fitted without electrical isolation or a shutdown.
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-teal-900/10 bg-white/60">
        <table className="w-full min-w-[520px] border-collapse text-left text-xs tabular-nums">
          <thead className="bg-teal-900/5 text-[11px] font-semibold text-[#46666D]">
            <tr>
              <th className="px-3 py-2">Component</th>
              <th className="px-3 py-2 text-right text-amber-700">Prototype</th>
              <th className="px-3 py-2 text-right text-[#0D9488]">Industrial</th>
            </tr>
          </thead>
          <tbody>
            {bom.rows.length === 0 && (
              <tr>
                <td colSpan={3} className="px-3 py-5 text-center font-mono text-[#46666D]">
                  No line items in TWO_TIER_BOM
                </td>
              </tr>
            )}
            {bom.rows.map((r) => (
              <tr key={r.name} className="border-t border-teal-900/8 hover:bg-white/60">
                <td className="px-3 py-1.5">
                  <div className="font-medium text-[#0F2A2E]">{r.name}</div>
                  {r.note && <div className="text-[11px] text-[#46666D]">{r.note}</div>}
                </td>
                <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[#0F2A2E]">{inr(r.prototype)}</td>
                <td className="px-3 py-1.5 text-right font-mono tabular-nums text-[#0F2A2E]">{inr(r.industrial)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot className="border-t border-teal-900/15 bg-teal-900/5 font-mono font-semibold">
            <tr>
              <td className="px-3 py-2 text-[#0F2A2E]">Total</td>
              <td className="px-3 py-2 text-right tabular-nums text-amber-700">{inr(bom.prototypeTotal)}</td>
              <td className="px-3 py-2 text-right tabular-nums text-[#0D9488]">{inr(bom.industrialTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Tab 2 — Architecture flowchart                                            */
/* -------------------------------------------------------------------------- */

const STAGES: { title: string; lines: string[]; color: string }[] = [
  { title: 'Tri-Modal Sensors', lines: ['Stray EM flux', 'Vibro-acoustic + piezo', 'Optical tower lamp'], color: '#0284C7' },
  { title: '30s Auto-Baseline', lines: ['Clip & Learn', 'Per-machine norms'], color: '#0D9488' },
  { title: 'Inrush Inhibit + Debounce FSM', lines: ['2s inrush inhibit', 'Debounce commit'], color: '#D97706' },
  { title: 'Precursor & Cause Classifier', lines: ['Drift / kurtosis warn', 'Jam · Overload · Power'], color: '#E11D48' },
  { title: 'LittleFS Offline Buffer', lines: ['Local flash queue', 'Survives Wi-Fi drop'], color: '#7C3AED' },
  { title: 'Wi-Fi / LoRa Dashboard', lines: ['Twin, Pareto, ₹ cost', 'CSV shift report'], color: '#0284C7' },
];

const wrap = (t: string, max: number): string[] => {
  const out: string[] = [];
  let cur = '';
  t.split(' ').forEach((w) => {
    if ((cur + ' ' + w).trim().length > max) {
      out.push(cur);
      cur = w;
    } else cur = (cur + ' ' + w).trim();
  });
  if (cur) out.push(cur);
  return out;
};

const ArchitectureTab: React.FC = () => {
  const bw = 186;
  const bh = 96;
  const gap = 36;
  const cols = 3;
  const padX = 20;
  const rowY = [24, 172];
  const W = padX * 2 + cols * bw + (cols - 1) * gap;
  const H = 312;

  const pos = STAGES.map((_, i) => {
    const row = Math.floor(i / cols);
    const col = i % cols;
    // snake layout: row 2 runs right → left so arrows stay short
    const c = row === 0 ? col : cols - 1 - col;
    return { x: padX + c * (bw + gap), y: rowY[row] };
  });

  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="FSM and edge architecture flowchart">
        <defs>
          <marker id="arch-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M0,0 L10,5 L0,10 z" fill="#64748b" />
          </marker>
        </defs>

        {/* connectors */}
        {pos.slice(0, -1).map((p, i) => {
          const q = pos[i + 1];
          const sameRow = p.y === q.y;
          let d: string;
          if (sameRow) {
            const rtl = q.x < p.x;
            const x1 = rtl ? p.x : p.x + bw;
            const x2 = rtl ? q.x + bw : q.x;
            d = `M${x1},${p.y + bh / 2} L${x2},${q.y + bh / 2}`;
          } else {
            // drop from end of row 1 to start of row 2 (same column in snake layout)
            d = `M${p.x + bw / 2},${p.y + bh} L${q.x + bw / 2},${q.y}`;
          }
          return (
            <path key={i} d={d} fill="none" stroke="#64748b" strokeWidth="2" strokeDasharray="5 4" markerEnd="url(#arch-arrow)">
              <animate attributeName="stroke-dashoffset" from="18" to="0" dur="1.4s" repeatCount="indefinite" />
            </path>
          );
        })}

        {/* stages */}
        {STAGES.map((s, i) => (
          <g key={s.title} transform={`translate(${pos[i].x},${pos[i].y})`}>
            <rect width={bw} height={bh} rx="10" fill="#ffffff" stroke={s.color} strokeWidth="1.6" />
            <circle cx="14" cy="14" r="8" fill={s.color} />
            <text x="14" y="17.5" textAnchor="middle" fontSize="10" fontWeight="700" fill="#ffffff" fontFamily="monospace">
              {i + 1}
            </text>
            {wrap(s.title, 19).map((ln, k) => (
              <text key={k} x="26" y={14 + k * 12} fontSize="10.5" fontWeight="700" fill="#0F2A2E">
                {ln}
              </text>
            ))}
            {s.lines.map((l, j) => (
              <text key={l} x="12" y={54 + j * 13} fontSize="10" fill="#46666D" fontFamily="monospace">
                {l}
              </text>
            ))}
          </g>
        ))}

        {/* tier labels */}
        <text x={padX} y={H - 20} fontSize="10" fill="#46666D" fontFamily="monospace">
          EDGE (ESP32-C3, 5V puck): stages 1–5
        </text>
        <text x={padX} y={H - 6} fontSize="10" fill="#46666D" fontFamily="monospace">
          CLOUD / FLOOR: stage 6 · LoRa fallback where Wi-Fi is weak
        </text>
      </svg>

      <ul className="mt-3 grid gap-2 text-xs text-[#46666D] md:grid-cols-2">
        <li className="tactile-subcard rounded-lg p-2.5">
          <span className="font-semibold text-amber-700">Why inhibit + debounce:</span> a motor&apos;s start-up inrush and brief sensor
          blips look like faults; the FSM ignores the first 2 s and only commits a state once the debounce window fills.
        </li>
        <li className="tactile-subcard rounded-lg p-2.5">
          <span className="font-semibold text-violet-700">Why LittleFS:</span> every event is written locally first, so nothing is lost
          if Wi-Fi drops, and the backlog syncs when the link returns.
        </li>
      </ul>
    </div>
  );
};

/* -------------------------------------------------------------------------- */
/*  Tab 3 — Sensor-to-Machine Map (Section F Deliverable)                     */
/* -------------------------------------------------------------------------- */

const SensorMapTab: React.FC = () => (
  <div className="space-y-4 text-xs">
    <div className="rounded-xl border border-sky-500/25 bg-sky-50/75 p-3.5 text-[#0F2A2E]">
      <span className="font-semibold text-[#0284C7]">Edge-Only Tx Power Architecture:</span> The ESP32-C3 / STM32 puck computes RMS,
      Kurtosis &amp; FSM transitions locally at 1 kHz and wakes Wi-Fi/LoRa <strong>only on state change or 5-min heartbeat</strong>{' '}
      (delivering multi-month 18650 battery life, or continuous 5V aux USB). Stray EM flux uses 30s baseline calibration and
      supports an optional <strong>SCT-013 clamp-on CT</strong> where electrical panels are accessible.
    </div>

    <div className="grid gap-3 md:grid-cols-3">
      <div className="tactile-subcard rounded-xl p-3.5">
        <div className="font-mono text-xs font-semibold text-[#0284C7]">LATHE-01 (CNC Turning)</div>
        <ul className="mt-2 space-y-1.5 text-[#46666D]">
          <li>• <strong className="text-[#0F2A2E]">SS49E Stray EM Flux / Opt. SCT-013 CT:</strong> Spindle load &amp; stall detection</li>
          <li>• <strong className="text-[#0F2A2E]">MPU6050 Vibro-Acoustic + Temp:</strong> Cutting chatter, jam impulse &amp; thermal rise</li>
          <li>• <strong className="text-[#0F2A2E]">Piezo Disc:</strong> Micro-stop precursor bursts</li>
        </ul>
      </div>
      <div className="tactile-subcard rounded-xl p-3.5">
        <div className="font-mono text-xs font-semibold text-amber-700">PRESS-02 (Hydraulic Press)</div>
        <ul className="mt-2 space-y-1.5 text-[#46666D]">
          <li>• <strong className="text-[#0F2A2E]">Piezo + MPU6050:</strong> Cycle-stroke stamping count &amp; cycle-time drift</li>
          <li>• <strong className="text-[#0F2A2E]">SS49E Stray EM Flux:</strong> Hydraulic pump motor overload vs. idle</li>
          <li>• <strong className="text-[#0F2A2E]">TCS34725 Optical Lamp:</strong> Stack-light Amber (starved) vs Red (fault)</li>
        </ul>
      </div>
      <div className="tactile-subcard rounded-xl p-3.5">
        <div className="font-mono text-xs font-semibold text-[#0D9488]">CONVEYOR-03 (Packaging)</div>
        <ul className="mt-2 space-y-1.5 text-[#46666D]">
          <li>• <strong className="text-[#0F2A2E]">TCS34725 Optical Tower Lamp:</strong> Instant unplanned/planned stop tag</li>
          <li>• <strong className="text-[#0F2A2E]">MPU6050 + EM Flux:</strong> Belt-slip/jam overload &amp; empty-belt starvation</li>
          <li>• <strong className="text-[#0F2A2E]">Double-Tap Accelerometer:</strong> Operator reason tag without extra buttons</li>
        </ul>
      </div>
    </div>

    <div className="tactile-subcard rounded-xl p-3.5 font-mono text-[11px] text-[#0F2A2E]">
      [3× Clip-On Edge Nodes (ESP32-C3 + LittleFS)] ──(Wi-Fi / LoRaWAN Event-Only Tx)──▶ [Local Gateway (RPi / ESP32-S3)] ──▶ [Live Twin + Pareto + WhatsApp/ERP Webhook]
    </div>
  </div>
);

/* -------------------------------------------------------------------------- */
/*  Modal                                                                     */
/* -------------------------------------------------------------------------- */

type Tab = 'map' | 'arch' | 'bom';

export const BomAndArchitectureModal: React.FC<BomAndArchitectureModalProps> = ({
  isOpen,
  liveDowntimeCostInr = 0,
  simSec = 0,
  onClose,
}) => {
  const [tab, setTab] = React.useState<Tab>('map');
  const closeRef = React.useRef<HTMLButtonElement>(null);

  React.useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    closeRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const tabBtn = (id: Tab, label: string) => (
    <button
      type="button"
      role="tab"
      id={`bom-tab-${id}`}
      aria-selected={tab === id}
      aria-controls={`bom-panel-${id}`}
      onClick={() => setTab(id)}
      className={`border-b-2 px-4 py-2 text-xs font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50 ${
        tab === id ? 'border-[#0D9488] text-[#0D9488]' : 'border-transparent text-[#46666D] hover:text-[#0F2A2E]'
      }`}
    >
      {label}
    </button>
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F2A2E]/25 p-3 backdrop-blur-sm"
      onClick={onClose}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Bill of materials and edge architecture"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/85 bg-white/85 text-[#0F2A2E] backdrop-blur-xl shadow-[0_24px_60px_-15px_rgba(15,42,46,0.18)]"
      >
        <div className="flex items-center justify-between border-b border-teal-900/10 px-4 pt-3">
          <div role="tablist" aria-label="Sections" className="flex flex-wrap">
            {tabBtn('map', 'Sensor-to-Machine Map')}
            {tabBtn('arch', 'FSM & Offline Flowchart')}
            {tabBtn('bom', 'BOM & Scaling ROI')}
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="mb-2 rounded-lg border border-teal-900/15 bg-white/75 p-1.5 text-[#46666D] transition hover:border-rose-400/50 hover:text-rose-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/50"
          >
            <svg viewBox="0 0 16 16" className="h-4 w-4" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="3" y1="3" x2="13" y2="13" />
              <line x1="13" y1="3" x2="3" y2="13" />
            </svg>
          </button>
        </div>

        <div
          role="tabpanel"
          id={`bom-panel-${tab}`}
          aria-labelledby={`bom-tab-${tab}`}
          className="overflow-y-auto p-4"
        >
          {tab === 'map' ? (
            <SensorMapTab />
          ) : tab === 'arch' ? (
            <ArchitectureTab />
          ) : (
            <BomTab liveDowntimeCostInr={liveDowntimeCostInr} simSec={simSec} />
          )}
        </div>
      </div>
    </div>
  );
};

export default BomAndArchitectureModal;
