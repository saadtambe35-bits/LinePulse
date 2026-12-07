import React, { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { STATE_LABELS, type MachineId, type MachineSnapshot, type MachineState } from '../types/contracts';

export interface Factory3DViewportProps {
  machines: MachineSnapshot[];
  selectedMachineId: MachineId;
  isPaused: boolean;
  xrayMode: boolean;
  onSelectMachine: (id: MachineId) => void;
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

const TOWER_HEX: Record<string, number> = {
  GREEN: 0x15803d,
  AMBER: 0xd97706,
  RED: 0xdc2626,
  OFF: 0xcbd5e1,
};

interface PartState {
  active: boolean;
  x: number;
  stamped: boolean;
}

interface StationRig {
  id: MachineId;
  baseX: number;
  group: THREE.Group;
  hitBox: THREE.Mesh;
  selectRing: THREE.Mesh;
  trimMat: THREE.MeshStandardMaterial;
  motorMat: THREE.MeshStandardMaterial;
  puckMat: THREE.MeshStandardMaterial;
  puckLedMat: THREE.MeshBasicMaterial;
  wifiRingMat: THREE.MeshBasicMaterial;
  towerRedMat: THREE.MeshBasicMaterial;
  towerAmberMat: THREE.MeshBasicMaterial;
  towerGreenMat: THREE.MeshBasicMaterial;
  towerHalo: THREE.Mesh;
  towerHaloMat: THREE.MeshBasicMaterial;
  xrayGroup: THREE.Group;
  emRing1: THREE.Mesh;
  emRing1Mat: THREE.MeshBasicMaterial;
  emRing2: THREE.Mesh;
  emRing2Mat: THREE.MeshBasicMaterial;
  vibRing: THREE.Mesh;
  vibRingMat: THREE.MeshBasicMaterial;
  opticalRay: THREE.Line;
  opticalRayMat: THREE.LineBasicMaterial;
  // Machine-specific moving parts
  chuckGroup?: THREE.Group;
  sparksGroup?: THREE.Group;
  sparksMat?: THREE.LineBasicMaterial;
  ramGroup?: THREE.Group;
  ramDieMat?: THREE.MeshStandardMaterial;
}

const DEFAULT_YAW = 0.06;
const DEFAULT_PITCH = 0.36;
const DEFAULT_DIST = 9.8;

export const Factory3DViewport: React.FC<Factory3DViewportProps> = ({
  machines,
  selectedMachineId,
  isPaused,
  xrayMode,
  onSelectMachine,
}) => {
  const wellRef = useRef<HTMLDivElement>(null);
  const mountRef = useRef<HTMLDivElement>(null);
  const [webglError, setWebglError] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [autoOrbit, setAutoOrbit] = useState<boolean>(true);

  // Latest React props synced into refs for 60fps loop without recreating scene
  const machinesRef = useRef(machines);
  machinesRef.current = machines;
  const selectedRef = useRef(selectedMachineId);
  selectedRef.current = selectedMachineId;
  const pausedRef = useRef(isPaused);
  pausedRef.current = isPaused;
  const xrayRef = useRef(xrayMode);
  xrayRef.current = xrayMode;
  const autoOrbitRef = useRef(autoOrbit);
  autoOrbitRef.current = autoOrbit;
  const onSelectRef = useRef(onSelectMachine);
  onSelectRef.current = onSelectMachine;

  // Orbit camera state
  const camStateRef = useRef({
    yaw: DEFAULT_YAW,
    pitch: DEFAULT_PITCH,
    dist: DEFAULT_DIST,
    targetYaw: DEFAULT_YAW,
    targetPitch: DEFAULT_PITCH,
    targetDist: DEFAULT_DIST,
    dragging: false,
    moved: false,
    lastX: 0,
    lastY: 0,
  });

  const handleResetView = () => {
    setAutoOrbit(false);
    camStateRef.current.targetYaw = DEFAULT_YAW;
    camStateRef.current.targetPitch = DEFAULT_PITCH;
    camStateRef.current.targetDist = DEFAULT_DIST;
  };

  const handleZoom = (delta: number) => {
    camStateRef.current.targetDist = Math.max(6.4, Math.min(17.0, camStateRef.current.targetDist + delta));
  };

  const handleToggleFullscreen = async () => {
    const el = wellRef.current;
    if (!el) return;
    try {
      if (!document.fullscreenElement) {
        await el.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      setIsFullscreen((v) => !v);
    }
  };

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'default',
      });
    } catch {
      setWebglError(true);
      return;
    }

    // Mid-device optimization: cap pixel ratio at 1.5 and disable expensive shadow maps
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    renderer.shadowMap.enabled = false;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();

    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.5, 60);
    const updateCameraPos = () => {
      const c = camStateRef.current;
      const r = c.dist;
      const cosP = Math.cos(c.pitch);
      camera.position.set(
        Math.sin(c.yaw) * cosP * r + 0.35,
        Math.sin(c.pitch) * r + 0.55,
        Math.cos(c.yaw) * cosP * r,
      );
      camera.lookAt(0.35, 0.85, 0);
    };
    updateCameraPos();

    const resize = () => {
      const w = Math.max(320, container.clientWidth);
      const h = Math.max(240, container.clientHeight);
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(container);

    // Track disposable resources
    const disposables: { dispose: () => void }[] = [];
    const track = <T extends { dispose: () => void }>(item: T): T => {
      disposables.push(item);
      return item;
    };

    // Studio CAD 3-Point Lighting (fast, zero shadow-map overhead)
    const hemi = new THREE.HemisphereLight(0xffffff, 0xcbd5e1, 1.15);
    scene.add(hemi);
    const keyLight = new THREE.DirectionalLight(0xfffcf5, 1.25);
    keyLight.position.set(6, 12, 8);
    scene.add(keyLight);
    const rimLight = new THREE.DirectionalLight(0xdbeafe, 0.55);
    rimLight.position.set(-8, 6, -6);
    scene.add(rimLight);

    // Shop Floor Base & Blueprint Grid
    const floorGeo = track(new THREE.PlaneGeometry(24, 12));
    const floorMat = track(new THREE.MeshBasicMaterial({ color: 0xf1f5f9, transparent: true, opacity: 0.72 }));
    const floor = new THREE.Mesh(floorGeo, floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -0.01;
    scene.add(floor);

    const grid = new THREE.GridHelper(22, 22, 0xcbd5e1, 0xe2e8f0);
    grid.position.y = 0;
    scene.add(grid);

    // Subtle safety corridor stripe & amber perimeter rails
    const laneGeo = track(new THREE.BoxGeometry(13.6, 0.015, 2.45));
    const laneMat = track(new THREE.MeshBasicMaterial({ color: 0xe2e8f0, transparent: true, opacity: 0.7 }));
    const lane = new THREE.Mesh(laneGeo, laneMat);
    lane.position.set(0.55, 0.005, 0);
    scene.add(lane);

    const safetyMat = track(new THREE.MeshBasicMaterial({ color: 0xd97706, transparent: true, opacity: 0.55 }));
    const safetyLineGeo = track(new THREE.BoxGeometry(13.6, 0.018, 0.045));
    const safetyFront = new THREE.Mesh(safetyLineGeo, safetyMat);
    safetyFront.position.set(0.55, 0.01, 1.24);
    const safetyBack = new THREE.Mesh(safetyLineGeo, safetyMat);
    safetyBack.position.set(0.55, 0.01, -1.24);
    scene.add(safetyFront, safetyBack);

    // Shared materials
    const bodyWhiteMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.38, metalness: 0.08 }));
    const panelSlateMat = track(new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.45, metalness: 0.15 }));
    const steelDarkMat = track(new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.55 }));
    const steelMidMat = track(new THREE.MeshStandardMaterial({ color: 0x64748b, roughness: 0.35, metalness: 0.65 }));
    const chromeMat = track(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.2, metalness: 0.85 }));
    const shadowPadMat = track(new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.09 }));
    const puckWhiteMat = track(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0.1 }));

    // ==================== CONVEYOR LINE & OUTPUT BIN ====================
    const conveyorGroup = new THREE.Group();
    scene.add(conveyorGroup);

    const beltBed = new THREE.Mesh(track(new THREE.BoxGeometry(11.6, 0.14, 0.72)), steelDarkMat);
    beltBed.position.set(0.45, 0.56, 0);
    conveyorGroup.add(beltBed);

    const railGeo = track(new THREE.BoxGeometry(11.6, 0.09, 0.06));
    const frontRail = new THREE.Mesh(railGeo, steelMidMat);
    frontRail.position.set(0.45, 0.66, 0.36);
    const backRail = new THREE.Mesh(railGeo, steelMidMat);
    backRail.position.set(0.45, 0.66, -0.36);
    conveyorGroup.add(frontRail, backRail);

    // Conveyor support legs
    const legGeo = track(new THREE.CylinderGeometry(0.04, 0.04, 0.56, 8));
    [-4.8, -2.4, 0, 2.4, 4.8, 5.9].forEach((lx) => {
      const l1 = new THREE.Mesh(legGeo, steelMidMat);
      l1.position.set(lx, 0.28, 0.3);
      const l2 = new THREE.Mesh(legGeo, steelMidMat);
      l2.position.set(lx, 0.28, -0.3);
      conveyorGroup.add(l1, l2);
    });

    // 16 Spinning 3D Rollers
    const rollerGeo = track(new THREE.CylinderGeometry(0.065, 0.065, 0.66, 10));
    const rollers: THREE.Mesh[] = [];
    for (let i = 0; i < 16; i++) {
      const roller = new THREE.Mesh(rollerGeo, chromeMat);
      roller.rotation.x = Math.PI / 2;
      roller.position.set(-4.6 + i * 0.68, 0.64, 0);
      conveyorGroup.add(roller);
      rollers.push(roller);
    }

    // Output Crate / Bin at x = 6.55 with feed chute & stacked stamped parts
    const binGroup = new THREE.Group();
    binGroup.position.set(6.55, 0, 0);
    const binPad = new THREE.Mesh(track(new THREE.PlaneGeometry(1.15, 1.15)), shadowPadMat);
    binPad.rotation.x = -Math.PI / 2;
    binPad.position.y = 0.012;
    const binBody = new THREE.Mesh(track(new THREE.BoxGeometry(0.92, 0.72, 0.94)), bodyWhiteMat);
    binBody.position.y = 0.36;
    const binRim = new THREE.Mesh(track(new THREE.BoxGeometry(0.98, 0.08, 1.0)), steelMidMat);
    binRim.position.y = 0.72;
    const chute = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.05, 0.54)), chromeMat);
    chute.position.set(-0.46, 0.62, 0);
    chute.rotation.z = -0.35;
    const binAccent = new THREE.Mesh(
      track(new THREE.BoxGeometry(0.65, 0.14, 0.04)),
      track(new THREE.MeshBasicMaterial({ color: 0x15803d })),
    );
    binAccent.position.set(0, 0.42, 0.48);
    // Finished parts visible inside bin
    const stackMat = track(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.35, metalness: 0.3 }));
    const stackGeo = track(new THREE.BoxGeometry(0.22, 0.14, 0.22));
    [
      [-0.16, 0.76, -0.14],
      [0.14, 0.76, 0.12],
      [-0.12, 0.76, 0.16],
    ].forEach(([sx, sy, sz]) => {
      const sp = new THREE.Mesh(stackGeo, stackMat);
      sp.position.set(sx, sy, sz);
      binGroup.add(sp);
    });
    binGroup.add(binPad, binBody, binRim, chute, binAccent);
    scene.add(binGroup);

    // ==================== POOLED 3D WORKPIECES ====================
    const rawPartMat = track(new THREE.MeshStandardMaterial({ color: 0x94a3b8, roughness: 0.4, metalness: 0.5 }));
    const stampedPartMat = track(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.32, metalness: 0.35 }));
    const partBodyGeo = track(new THREE.BoxGeometry(0.28, 0.18, 0.28));
    const partBossGeo = track(new THREE.CylinderGeometry(0.07, 0.07, 0.05, 10));
    const partPool: { group: THREE.Group; body: THREE.Mesh; boss: THREE.Mesh }[] = [];
    for (let i = 0; i < 12; i++) {
      const pg = new THREE.Group();
      const body = new THREE.Mesh(partBodyGeo, rawPartMat);
      const boss = new THREE.Mesh(partBossGeo, chromeMat);
      boss.position.y = 0.11;
      boss.visible = false;
      pg.add(body, boss);
      pg.visible = false;
      scene.add(pg);
      partPool.push({ group: pg, body, boss });
    }

    const partsState: PartState[] = [
      { active: true, x: -3.6, stamped: false },
      { active: true, x: -1.8, stamped: false },
      { active: true, x: 0.3, stamped: true },
      { active: true, x: 2.3, stamped: true },
      { active: true, x: 4.3, stamped: true },
      { active: true, x: 5.7, stamped: true },
    ];

    // ==================== HELPER: BUILD PUCK + TOWER + XRAY ====================
    function createSensorRig(
      parent: THREE.Group,
      puckPos: THREE.Vector3,
      towerPos: THREE.Vector3,
    ) {
      const puckMat = track(new THREE.MeshStandardMaterial({ color: 0xb36e34, roughness: 0.35, metalness: 0.45 }));
      const puckLedMat = track(new THREE.MeshBasicMaterial({ color: 0x15803d }));
      const wifiRingMat = track(new THREE.MeshBasicMaterial({ color: 0xb36e34, transparent: true, opacity: 0.75, side: THREE.DoubleSide }));

      const puckGroup = new THREE.Group();
      puckGroup.position.copy(puckPos);
      const magBase = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.08, 0.32)), steelDarkMat);
      magBase.position.y = -0.14;
      const housing = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 0.24, 0.28)), puckWhiteMat);
      const bronzeTrim = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.06, 0.3)), puckMat);
      bronzeTrim.position.y = 0.11;
      const led = new THREE.Mesh(track(new THREE.SphereGeometry(0.055, 10, 10)), puckLedMat);
      led.position.set(-0.1, 0.02, 0.15);
      const wifiRing = new THREE.Mesh(track(new THREE.RingGeometry(0.14, 0.19, 18, 1, 0, Math.PI)), wifiRingMat);
      wifiRing.position.set(0, 0.22, 0);
      puckGroup.add(magBase, housing, bronzeTrim, led, wifiRing);
      parent.add(puckGroup);

      // Stack-Light Tower Lamp with bolted mounting flange
      const towerGroup = new THREE.Group();
      towerGroup.position.copy(towerPos);
      const flange = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.13, 0.05, 12)), steelDarkMat);
      flange.position.y = 0.025;
      const mast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.032, 0.032, 0.62, 8)), chromeMat);
      mast.position.y = 0.34;
      const towerCap = new THREE.Mesh(track(new THREE.CylinderGeometry(0.095, 0.095, 0.56, 12)), steelDarkMat);
      towerCap.position.y = 0.88;
      const towerRedMat = track(new THREE.MeshBasicMaterial({ color: 0x334155 }));
      const towerAmberMat = track(new THREE.MeshBasicMaterial({ color: 0x334155 }));
      const towerGreenMat = track(new THREE.MeshBasicMaterial({ color: 0x15803d }));
      const lensGeo = track(new THREE.CylinderGeometry(0.105, 0.105, 0.13, 12));
      const rLens = new THREE.Mesh(lensGeo, towerRedMat);
      rLens.position.y = 1.05;
      const aLens = new THREE.Mesh(lensGeo, towerAmberMat);
      aLens.position.y = 0.88;
      const gLens = new THREE.Mesh(lensGeo, towerGreenMat);
      gLens.position.y = 0.71;
      const towerHaloMat = track(new THREE.MeshBasicMaterial({ color: 0x15803d, transparent: true, opacity: 0.25 }));
      const towerHalo = new THREE.Mesh(track(new THREE.SphereGeometry(0.24, 12, 12)), towerHaloMat);
      towerHalo.position.y = 0.71;
      towerGroup.add(flange, mast, towerCap, rLens, aLens, gLens, towerHalo);
      parent.add(towerGroup);

      // X-Ray 3D Overlays
      const xrayGroup = new THREE.Group();
      const emRing1Mat = track(new THREE.MeshBasicMaterial({ color: 0xb36e34, transparent: true, opacity: 0.65 }));
      const emRing1 = new THREE.Mesh(track(new THREE.TorusGeometry(0.45, 0.02, 8, 28)), emRing1Mat);
      emRing1.position.copy(puckPos).add(new THREE.Vector3(0, -0.08, 0.05));

      const emRing2Mat = track(new THREE.MeshBasicMaterial({ color: 0xd99f66, transparent: true, opacity: 0.45 }));
      const emRing2 = new THREE.Mesh(track(new THREE.TorusGeometry(0.68, 0.015, 8, 28)), emRing2Mat);
      emRing2.position.copy(emRing1.position);

      const vibRingMat = track(new THREE.MeshBasicMaterial({ color: 0x15803d, transparent: true, opacity: 0.5, side: THREE.DoubleSide }));
      const vibRing = new THREE.Mesh(track(new THREE.RingGeometry(0.55, 0.64, 24)), vibRingMat);
      vibRing.rotation.x = -Math.PI / 2;
      vibRing.position.set(0, 0.04, 0);

      const rayPts = [
        new THREE.Vector3(towerPos.x, towerPos.y + 0.85, towerPos.z),
        new THREE.Vector3(puckPos.x, puckPos.y + 0.1, puckPos.z),
      ];
      const rayGeo = track(new THREE.BufferGeometry().setFromPoints(rayPts));
      const opticalRayMat = track(new THREE.LineBasicMaterial({ color: 0x15803d, transparent: true, opacity: 0.7 }));
      const opticalRay = new THREE.Line(rayGeo, opticalRayMat);

      xrayGroup.add(emRing1, emRing2, vibRing, opticalRay);
      parent.add(xrayGroup);

      return {
        puckMat,
        puckLedMat,
        wifiRingMat,
        towerRedMat,
        towerAmberMat,
        towerGreenMat,
        towerHalo,
        towerHaloMat,
        xrayGroup,
        emRing1,
        emRing1Mat,
        emRing2,
        emRing2Mat,
        vibRing,
        vibRingMat,
        opticalRay,
        opticalRayMat,
      };
    }

    // Helper: crisp lightweight 3D text nameplate sprite (zero font geometry overhead)
    function createLabelSprite(title: string, subtitle?: string, widthScale = 1.9): THREE.Sprite {
      const canvas = document.createElement('canvas');
      canvas.width = 520;
      canvas.height = subtitle ? 104 : 68;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.94)';
        ctx.strokeStyle = 'rgba(15, 23, 42, 0.24)';
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.roundRect(6, 6, canvas.width - 12, canvas.height - 12, 16);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = '#0f172a';
        ctx.font = 'bold 24px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, canvas.width / 2, subtitle ? 36 : canvas.height / 2);

        if (subtitle) {
          ctx.fillStyle = '#475569';
          ctx.font = '600 18px ui-sans-serif, system-ui, sans-serif';
          ctx.fillText(subtitle, canvas.width / 2, 72);
        }
      }
      const tex = track(new THREE.CanvasTexture(canvas));
      tex.colorSpace = THREE.SRGBColorSpace;
      const mat = track(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false }));
      const sp = new THREE.Sprite(mat);
      sp.scale.set(widthScale, subtitle ? widthScale * 0.2 : widthScale * 0.131, 1);
      return sp;
    }

    const binLabel = createLabelSprite('OUT BIN', 'Stamped Parts', 1.45);
    binLabel.position.set(0, 1.72, 0.15);
    binGroup.add(binLabel);

    // ==================== BUILD 3 INDUSTRIAL MACHINES ====================
    const rigs: StationRig[] = [];
    const hitMeshes: THREE.Mesh[] = [];

    // 1. LATHE-01 (x = -4.55)
    {
      const g = new THREE.Group();
      g.position.set(-4.55, 0, 0);
      scene.add(g);

      const pad = new THREE.Mesh(track(new THREE.PlaneGeometry(2.6, 2.0)), shadowPadMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.y = 0.012;
      g.add(pad);

      const selectRingMat = track(new THREE.MeshBasicMaterial({ color: 0x1d4ed8, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
      const selectRing = new THREE.Mesh(track(new THREE.RingGeometry(1.18, 1.3, 36)), selectRingMat);
      selectRing.rotation.x = -Math.PI / 2;
      selectRing.position.y = 0.02;
      g.add(selectRing);

      const trimMat = track(new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.3, metalness: 0.2 }));
      const motorMat = track(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.55 }));

      // Lathe base & cabinet
      const bed = new THREE.Mesh(track(new THREE.BoxGeometry(2.15, 0.72, 1.35)), bodyWhiteMat);
      bed.position.y = 0.36;
      const trim = new THREE.Mesh(track(new THREE.BoxGeometry(2.18, 0.07, 1.38)), trimMat);
      trim.position.y = 0.73;
      const chipPan = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 0.08, 0.85)), steelDarkMat);
      chipPan.position.set(0.3, 0.78, 0);
      const headstock = new THREE.Mesh(track(new THREE.BoxGeometry(0.95, 0.96, 1.15)), panelSlateMat);
      headstock.position.set(-0.5, 1.22, 0);
      // CNC HMI Operator Screen on swing arm
      const hmiArm = new THREE.Mesh(track(new THREE.CylinderGeometry(0.03, 0.03, 0.45, 8)), chromeMat);
      hmiArm.position.set(-0.92, 1.65, 0.42);
      const hmiBezel = new THREE.Mesh(track(new THREE.BoxGeometry(0.42, 0.32, 0.05)), steelDarkMat);
      hmiBezel.position.set(-0.85, 1.88, 0.48);
      hmiBezel.rotation.y = 0.32;
      const hmiScreen = new THREE.Mesh(
        track(new THREE.PlaneGeometry(0.34, 0.24)),
        track(new THREE.MeshBasicMaterial({ color: 0x1d4ed8 })),
      );
      hmiScreen.position.set(0, 0, 0.028);
      hmiBezel.add(hmiScreen);
      // Motor casing + cooling fins
      const motor = new THREE.Mesh(track(new THREE.CylinderGeometry(0.32, 0.32, 0.78, 16)), motorMat);
      motor.rotation.z = Math.PI / 2;
      motor.position.set(-0.55, 1.12, 0.56);
      for (let f = -2; f <= 2; f++) {
        const fin = new THREE.Mesh(track(new THREE.BoxGeometry(0.04, 0.68, 0.68)), steelMidMat);
        fin.position.set(-0.55 + f * 0.12, 1.12, 0.56);
        g.add(fin);
      }
      // Tailstock & toolpost
      const tailstock = new THREE.Mesh(track(new THREE.BoxGeometry(0.45, 0.52, 0.7)), steelMidMat);
      tailstock.position.set(0.68, 1.0, 0);
      const toolPost = new THREE.Mesh(track(new THREE.BoxGeometry(0.24, 0.3, 0.26)), steelDarkMat);
      toolPost.position.set(0.42, 0.96, 0.38);

      // Rotating 3-Jaw Chuck + spindle bar
      const chuckGroup = new THREE.Group();
      chuckGroup.position.set(0.12, 1.2, 0.22);
      const chuckDrum = new THREE.Mesh(track(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 18)), steelDarkMat);
      chuckDrum.rotation.z = Math.PI / 2;
      const spindleBar = new THREE.Mesh(track(new THREE.CylinderGeometry(0.1, 0.1, 0.42, 12)), chromeMat);
      spindleBar.rotation.z = Math.PI / 2;
      spindleBar.position.x = 0.2;
      chuckGroup.add(chuckDrum, spindleBar);
      const jawGeo = track(new THREE.BoxGeometry(0.08, 0.26, 0.09));
      for (let j = 0; j < 3; j++) {
        const ang = (j * Math.PI * 2) / 3;
        const jaw = new THREE.Mesh(jawGeo, chromeMat);
        jaw.position.set(0.1, Math.cos(ang) * 0.2, Math.sin(ang) * 0.2);
        jaw.rotation.x = ang;
        chuckGroup.add(jaw);
      }

      // Cutting sparks
      const sparksMat = track(new THREE.LineBasicMaterial({ color: 0xd97706, transparent: true, opacity: 0.85 }));
      const sparkPts = [
        new THREE.Vector3(0.28, 1.2, 0.22),
        new THREE.Vector3(0.55, 1.48, 0.45),
        new THREE.Vector3(0.28, 1.15, 0.22),
        new THREE.Vector3(0.58, 0.95, 0.42),
      ];
      const sparksGroup = new THREE.Group();
      const sparkLine = new THREE.LineSegments(track(new THREE.BufferGeometry().setFromPoints(sparkPts)), sparksMat);
      sparksGroup.add(sparkLine);

      // Invisible click hitbox
      const hitBox = new THREE.Mesh(
        track(new THREE.BoxGeometry(2.4, 2.2, 1.7)),
        track(new THREE.MeshBasicMaterial({ visible: false })),
      );
      hitBox.position.y = 1.1;
      hitBox.userData.machineId = 'LATHE-01';
      hitMeshes.push(hitBox);

      g.add(bed, trim, chipPan, headstock, hmiArm, hmiBezel, motor, tailstock, toolPost, chuckGroup, sparksGroup, hitBox);
      // Bolted cleanly onto top of headstock (y = 1.70)
      const sensor = createSensorRig(g, new THREE.Vector3(-0.55, 1.56, 0.56), new THREE.Vector3(-0.22, 1.7, -0.36));
      const latheLabel = createLabelSprite('LATHE-01 · CNC Turning', 'SS49E EM · MPU6050 Vib · Piezo', 2.35);
      latheLabel.position.set(-1.75, 2.55, 0.15);
      g.add(latheLabel);

      rigs.push({
        id: 'LATHE-01',
        baseX: -4.55,
        group: g,
        hitBox,
        selectRing,
        trimMat,
        motorMat,
        chuckGroup,
        sparksGroup,
        sparksMat,
        ...sensor,
      });
    }

    // 2. PRESS-02 (x = 0.0)
    {
      const g = new THREE.Group();
      g.position.set(0, 0, 0);
      scene.add(g);

      const pad = new THREE.Mesh(track(new THREE.PlaneGeometry(2.45, 2.0)), shadowPadMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.y = 0.012;
      g.add(pad);

      const selectRingMat = track(new THREE.MeshBasicMaterial({ color: 0x1d4ed8, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
      const selectRing = new THREE.Mesh(track(new THREE.RingGeometry(1.12, 1.24, 36)), selectRingMat);
      selectRing.rotation.x = -Math.PI / 2;
      selectRing.position.y = 0.02;
      g.add(selectRing);

      const trimMat = track(new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.3, metalness: 0.2 }));
      const motorMat = track(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.55 }));

      // Base bolster & 4 columns
      const bolster = new THREE.Mesh(track(new THREE.BoxGeometry(1.85, 0.58, 1.4)), bodyWhiteMat);
      bolster.position.y = 0.29;
      const trim = new THREE.Mesh(track(new THREE.BoxGeometry(1.88, 0.07, 1.43)), trimMat);
      trim.position.y = 0.59;
      const anvil = new THREE.Mesh(track(new THREE.BoxGeometry(0.92, 0.22, 0.8)), steelDarkMat);
      anvil.position.y = 0.72;

      const colGeo = track(new THREE.CylinderGeometry(0.065, 0.065, 1.65, 10));
      [
        [-0.75, 0.52],
        [0.75, 0.52],
        [-0.75, -0.52],
        [0.75, -0.52],
      ].forEach(([cx, cz]) => {
        const col = new THREE.Mesh(colGeo, chromeMat);
        col.position.set(cx, 1.42, cz);
        g.add(col);
      });

      // Crown, hydraulic motor pack & pressure gauge
      const crown = new THREE.Mesh(track(new THREE.BoxGeometry(1.86, 0.36, 1.38)), panelSlateMat);
      crown.position.y = 2.28;
      const hydCyl = new THREE.Mesh(track(new THREE.CylinderGeometry(0.28, 0.28, 0.58, 14)), motorMat);
      hydCyl.position.set(0, 2.55, 0.1);
      const gauge = new THREE.Mesh(track(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 12)), bodyWhiteMat);
      gauge.rotation.x = Math.PI / 2;
      gauge.position.set(-0.48, 2.32, 0.72);
      // Yellow safety light-curtain posts
      const curtainGeo = track(new THREE.BoxGeometry(0.055, 1.42, 0.055));
      const curtainMat = track(new THREE.MeshStandardMaterial({ color: 0xf59e0b, roughness: 0.4 }));
      const lcLeft = new THREE.Mesh(curtainGeo, curtainMat);
      lcLeft.position.set(-0.88, 1.34, 0.68);
      const lcRight = new THREE.Mesh(curtainGeo, curtainMat);
      lcRight.position.set(0.88, 1.34, 0.68);
      g.add(gauge, lcLeft, lcRight);

      // Moving Ram + Die
      const ramGroup = new THREE.Group();
      ramGroup.position.set(0, 1.45, 0);
      const piston = new THREE.Mesh(track(new THREE.CylinderGeometry(0.11, 0.11, 0.72, 12)), chromeMat);
      piston.position.y = 0.36;
      const ramDieMat = track(new THREE.MeshStandardMaterial({ color: 0x1d4ed8, roughness: 0.35, metalness: 0.3 }));
      const dieBlock = new THREE.Mesh(track(new THREE.BoxGeometry(0.78, 0.26, 0.68)), ramDieMat);
      ramGroup.add(piston, dieBlock);

      const hitBox = new THREE.Mesh(
        track(new THREE.BoxGeometry(2.1, 2.8, 1.7)),
        track(new THREE.MeshBasicMaterial({ visible: false })),
      );
      hitBox.position.y = 1.4;
      hitBox.userData.machineId = 'PRESS-02';
      hitMeshes.push(hitBox);

      g.add(bolster, trim, anvil, crown, hydCyl, ramGroup, hitBox);
      // Bolted cleanly onto top of press crown (y = 2.46)
      const sensor = createSensorRig(g, new THREE.Vector3(0, 2.55, 0.52), new THREE.Vector3(0.68, 2.46, -0.45));
      const pressLabel = createLabelSprite('PRESS-02 · Hydraulic Press', 'Piezo Stroke · EM · TCS34725 Lamp', 2.5);
      pressLabel.position.set(-1.85, 2.95, 0.15);
      g.add(pressLabel);

      rigs.push({
        id: 'PRESS-02',
        baseX: 0,
        group: g,
        hitBox,
        selectRing,
        trimMat,
        motorMat,
        ramGroup,
        ramDieMat,
        ...sensor,
      });
    }

    // 3. CONVEYOR-03 (x = 4.5)
    {
      const g = new THREE.Group();
      g.position.set(4.5, 0, 0);
      scene.add(g);

      const pad = new THREE.Mesh(track(new THREE.PlaneGeometry(2.45, 1.9)), shadowPadMat);
      pad.rotation.x = -Math.PI / 2;
      pad.position.y = 0.012;
      g.add(pad);

      const selectRingMat = track(new THREE.MeshBasicMaterial({ color: 0x1d4ed8, transparent: true, opacity: 0.85, side: THREE.DoubleSide }));
      const selectRing = new THREE.Mesh(track(new THREE.RingGeometry(1.12, 1.24, 36)), selectRingMat);
      selectRing.rotation.x = -Math.PI / 2;
      selectRing.position.y = 0.02;
      g.add(selectRing);

      const trimMat = track(new THREE.MeshStandardMaterial({ color: 0x15803d, roughness: 0.3, metalness: 0.2 }));
      const motorMat = track(new THREE.MeshStandardMaterial({ color: 0x475569, roughness: 0.45, metalness: 0.55 }));

      // Packaging Sealer Arch Tunnel (open along X so conveyor passes cleanly through)
      const baseCabinet = new THREE.Mesh(track(new THREE.BoxGeometry(1.9, 0.5, 1.25)), bodyWhiteMat);
      baseCabinet.position.y = 0.25;
      const trim = new THREE.Mesh(track(new THREE.BoxGeometry(1.93, 0.07, 1.28)), trimMat);
      trim.position.y = 0.51;

      const archTop = new THREE.Mesh(track(new THREE.BoxGeometry(1.65, 0.36, 1.18)), bodyWhiteMat);
      archTop.position.y = 1.62;
      const sideBack = new THREE.Mesh(track(new THREE.BoxGeometry(1.65, 0.96, 0.14)), panelSlateMat);
      sideBack.position.set(0, 1.0, -0.52);
      // Translucent inspection window front
      const glassMat = track(
        new THREE.MeshStandardMaterial({
          color: 0xdbeafe,
          transparent: true,
          opacity: 0.36,
          roughness: 0.15,
          metalness: 0.1,
        }),
      );
      const frontHood = new THREE.Mesh(track(new THREE.BoxGeometry(1.55, 0.82, 0.06)), glassMat);
      frontHood.position.set(0, 1.06, 0.52);

      // Drive motor housing on front-left + sealer thermal bar
      const driveMotor = new THREE.Mesh(track(new THREE.BoxGeometry(0.62, 0.44, 0.42)), motorMat);
      driveMotor.position.set(-0.55, 0.76, 0.58);
      const sealerBar = new THREE.Mesh(track(new THREE.BoxGeometry(0.85, 0.14, 0.52)), steelDarkMat);
      sealerBar.position.set(0, 1.18, 0);
      const sealerStrip = new THREE.Mesh(
        track(new THREE.BoxGeometry(0.75, 0.08, 0.04)),
        track(new THREE.MeshBasicMaterial({ color: 0xb36e34 })),
      );
      sealerStrip.position.set(0, 1.62, 0.6);

      const hitBox = new THREE.Mesh(
        track(new THREE.BoxGeometry(2.1, 2.2, 1.6)),
        track(new THREE.MeshBasicMaterial({ visible: false })),
      );
      hitBox.position.y = 1.1;
      hitBox.userData.machineId = 'CONVEYOR-03';
      hitMeshes.push(hitBox);

      g.add(baseCabinet, trim, archTop, sideBack, frontHood, driveMotor, sealerBar, sealerStrip, hitBox);
      // Bolted cleanly onto top of sealer arch (y = 1.80)
      const sensor = createSensorRig(g, new THREE.Vector3(-0.55, 1.12, 0.58), new THREE.Vector3(0.58, 1.8, -0.35));
      const convLabel = createLabelSprite('CONVEYOR-03 · Sealer', 'Optical Lamp · Vib · Double-Tap', 2.35);
      convLabel.position.set(-1.15, 2.45, 0.15);
      g.add(convLabel);

      rigs.push({
        id: 'CONVEYOR-03',
        baseX: 4.5,
        group: g,
        hitBox,
        selectRing,
        trimMat,
        motorMat,
        ...sensor,
      });
    }

    // ==================== 3D CASCADE BEAM (LATHE -> PRESS -> CONVEYOR) ====================
    const cascadePts = [
      new THREE.Vector3(-4.55, 2.25, 0),
      new THREE.Vector3(-2.25, 2.85, 0),
      new THREE.Vector3(0, 3.0, 0),
      new THREE.Vector3(2.25, 2.65, 0),
      new THREE.Vector3(4.5, 2.15, 0),
    ];
    const cascadeCurve = new THREE.CatmullRomCurve3(cascadePts);
    const cascadeGeo = track(new THREE.TubeGeometry(cascadeCurve, 32, 0.035, 6, false));
    const cascadeMat = track(new THREE.MeshBasicMaterial({ color: 0xd97706, transparent: true, opacity: 0.85 }));
    const cascadeBeam = new THREE.Mesh(cascadeGeo, cascadeMat);
    cascadeBeam.visible = false;
    scene.add(cascadeBeam);

    // ==================== POINTER ORBIT & RAYCAST SELECT ====================
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const canvasEl = renderer.domElement;

    const onPointerDown = (e: PointerEvent) => {
      const c = camStateRef.current;
      c.dragging = true;
      c.moved = false;
      c.lastX = e.clientX;
      c.lastY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      const c = camStateRef.current;
      if (!c.dragging) return;
      const dx = e.clientX - c.lastX;
      const dy = e.clientY - c.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 4) c.moved = true;
      c.lastX = e.clientX;
      c.lastY = e.clientY;
      c.targetYaw = Math.max(-0.58, Math.min(0.58, c.targetYaw - dx * 0.0055));
      c.targetPitch = Math.max(0.22, Math.min(0.88, c.targetPitch + dy * 0.0045));
    };

    const onPointerUp = (e: PointerEvent) => {
      const c = camStateRef.current;
      const wasClick = c.dragging && !c.moved;
      c.dragging = false;
      if (!wasClick) return;

      const rect = canvasEl.getBoundingClientRect();
      pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        const hitId = hits[0].object.userData.machineId as MachineId | undefined;
        if (hitId) onSelectRef.current(hitId);
      }
    };

    canvasEl.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);

    // ==================== 60FPS ANIMATION LOOP ====================
    let rafId = 0;
    let lastNow = performance.now();
    let phase = 0;
    let spawnTimer = 0;

    const animate = (now: number) => {
      const dt = Math.min(0.06, (now - lastNow) / 1000);
      lastNow = now;

      // Smooth camera interpolation + optional gentle auto-orbit
      const c = camStateRef.current;
      if (autoOrbitRef.current && !c.dragging) {
        c.targetYaw = Math.sin(now * 0.00045) * 0.44;
      }
      c.yaw += (c.targetYaw - c.yaw) * 0.14;
      c.pitch += (c.targetPitch - c.pitch) * 0.14;
      c.dist += (c.targetDist - c.dist) * 0.14;
      updateCameraPos();

      const list = machinesRef.current;
      const lathe = list.find((m) => m.id === 'LATHE-01') ?? list[0];
      const press = list.find((m) => m.id === 'PRESS-02') ?? list[1];
      const conv = list.find((m) => m.id === 'CONVEYOR-03') ?? list[2];

      const paused = pausedRef.current;
      if (!paused) {
        phase = (phase + dt * 5.2) % (Math.PI * 200);
      }

      const latheRun = lathe?.detectedState === 'RUNNING';
      const pressRun = press?.detectedState === 'RUNNING';
      const convRun = conv?.detectedState === 'RUNNING';

      // Spin rollers
      if (!paused && (convRun || conv?.detectedState === 'IDLE')) {
        const rollSpeed = convRun ? 4.8 : 1.3;
        for (const r of rollers) {
          r.rotation.y += dt * rollSpeed;
        }
      }

      // Move pooled workpieces along belt (x: -3.8 -> 6.2)
      if (!paused) {
        if (latheRun) spawnTimer += dt;
        if (latheRun && spawnTimer >= 1.75) {
          spawnTimer = 0;
          const freeSlot = partsState.find((p) => !p.active);
          if (freeSlot) {
            freeSlot.active = true;
            freeSlot.x = -3.75;
            freeSlot.stamped = false;
          }
        }
        for (const p of partsState) {
          if (!p.active) continue;
          let spd = 0;
          if (p.x < -0.3) spd = latheRun || pressRun ? 1.05 : 0;
          else if (p.x < 4.0) spd = pressRun || convRun ? 1.1 : 0;
          else spd = convRun ? 1.18 : 0;

          p.x += spd * dt;
          if (pressRun && p.x >= -0.05) p.stamped = true;
          if (p.x > 6.15) p.active = false;
        }
      }

      for (let i = 0; i < partPool.length; i++) {
        const meshObj = partPool[i];
        const st = partsState[i];
        if (st && st.active) {
          meshObj.group.visible = true;
          meshObj.group.position.set(st.x, 0.74, 0);
          meshObj.body.material = st.stamped ? stampedPartMat : rawPartMat;
          meshObj.boss.visible = st.stamped;
        } else {
          meshObj.group.visible = false;
        }
      }

      // Update each 3D machine rig
      const showXray = xrayRef.current;
      const selId = selectedRef.current;
      let anyStarvation = false;
      let anyUpstreamFault = false;

      for (let idx = 0; idx < rigs.length; idx++) {
        const rig = rigs[idx];
        const m = list.find((item) => item.id === rig.id);
        if (!m) continue;
        const st = m.detectedState;
        const colorHex = STATE_HEX[st];
        const isFault = st === 'JAM' || st === 'OVERLOAD';
        const isPowerLoss = st === 'POWER_LOSS';
        if (st === 'STARVATION') anyStarvation = true;
        if (st === 'JAM' || st === 'OVERLOAD' || st === 'POWER_LOSS') anyUpstreamFault = true;

        // Shake on JAM or OVERLOAD
        const shakeX =
          !paused && st === 'JAM'
            ? Math.sin(phase * 9 + idx) * 0.045
            : !paused && st === 'OVERLOAD'
              ? Math.sin(phase * 7 + idx) * 0.025
              : 0;
        rig.group.position.x = rig.baseX + shakeX;

        rig.selectRing.visible = m.id === selId;
        rig.trimMat.color.set(colorHex);
        rig.motorMat.color.setHex(st === 'OVERLOAD' ? 0xd97706 : st === 'JAM' ? 0x991b1b : 0x475569);
        rig.puckMat.color.setHex(m.wifiOnline ? 0xb36e34 : 0xd97706);
        rig.puckLedMat.color.set(colorHex);
        rig.wifiRingMat.color.setHex(m.wifiOnline ? 0xb36e34 : 0xd97706);
        rig.wifiRingMat.opacity = m.wifiOnline ? 0.35 + 0.55 * Math.abs(Math.sin(phase * 1.8)) : 0.9;

        // Tower Stack-Light
        const tw = m.currentSample.towerColor;
        rig.towerRedMat.color.setHex(tw === 'RED' ? 0xdc2626 : 0x334155);
        rig.towerAmberMat.color.setHex(tw === 'AMBER' ? 0xd97706 : 0x334155);
        rig.towerGreenMat.color.setHex(tw === 'GREEN' ? 0x15803d : 0x334155);
        rig.towerHalo.visible = tw !== 'OFF';
        if (tw !== 'OFF') {
          rig.towerHaloMat.color.setHex(TOWER_HEX[tw] ?? 0x15803d);
          rig.towerHalo.position.y = tw === 'RED' ? 1.05 : tw === 'AMBER' ? 0.88 : 0.71;
        }

        // X-Ray 3D physics overlays
        rig.xrayGroup.visible = showXray;
        if (showXray) {
          const emPulse = isPowerLoss ? 0 : 0.4 + 0.6 * Math.abs(Math.sin(phase * (isFault ? 2.6 : 1.1)));
          rig.emRing1.visible = !isPowerLoss;
          rig.emRing2.visible = !isPowerLoss;
          const s1 = 0.85 + 0.3 * emPulse;
          const s2 = 0.9 + 0.35 * emPulse;
          rig.emRing1.scale.set(s1, s1, 1);
          rig.emRing2.scale.set(s2, s2, 1);
          rig.emRing1Mat.color.setHex(isFault ? 0xdc2626 : 0xb36e34);
          rig.emRing2Mat.color.setHex(isFault ? 0xd97706 : 0xd99f66);
          rig.emRing1Mat.opacity = 0.7 * emPulse;
          rig.emRing2Mat.opacity = 0.5 * emPulse;

          const vibWave = st === 'RUNNING' || isFault ? Math.abs(Math.sin(phase * 3.2)) : 0;
          rig.vibRing.visible = vibWave > 0.05;
          const vs = 1 + vibWave * 0.45;
          rig.vibRing.scale.set(vs, vs, 1);
          rig.vibRingMat.color.setHex(isFault ? 0xd97706 : 0x15803d);
          rig.vibRingMat.opacity = 0.55 * vibWave;

          rig.opticalRay.visible = tw !== 'OFF';
          rig.opticalRayMat.color.setHex(TOWER_HEX[tw] ?? 0x15803d);
        }

        // Machine-specific kinematics
        if (rig.chuckGroup && !paused) {
          const spd = st === 'RUNNING' ? 5.5 : st === 'IDLE' ? 1.2 : 0;
          rig.chuckGroup.rotation.x += dt * spd;
        }
        if (rig.sparksGroup && rig.sparksMat) {
          rig.sparksGroup.visible = st === 'RUNNING' || st === 'JAM';
          rig.sparksMat.color.setHex(st === 'JAM' ? 0xdc2626 : 0xd97706);
          rig.sparksMat.opacity = 0.4 + 0.6 * Math.abs(Math.sin(phase * 4.5));
        }
        if (rig.ramGroup && rig.ramDieMat) {
          const ramOffset = st === 'RUNNING' ? -0.44 * (0.5 - 0.5 * Math.cos(phase * 1.4)) : 0;
          rig.ramGroup.position.y = 1.45 + ramOffset;
          rig.ramDieMat.color.setHex(st === 'JAM' ? 0xdc2626 : 0x1d4ed8);
        }
      }

      // Starvation Cascade 3D Overhead Beam
      cascadeBeam.visible = anyStarvation && anyUpstreamFault;
      if (cascadeBeam.visible) {
        cascadeMat.opacity = 0.45 + 0.5 * Math.abs(Math.sin(phase * 2.2));
      }

      renderer.render(scene, camera);
      rafId = window.requestAnimationFrame(animate);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      canvasEl.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      for (const d of disposables) d.dispose();
      renderer.dispose();
      if (canvasEl.parentNode === container) container.removeChild(canvasEl);
    };
  }, []);

  const starvationVictim = machines.find((m) => m.detectedState === 'STARVATION');
  const upstreamFault = machines.find(
    (m) => m.detectedState === 'JAM' || m.detectedState === 'OVERLOAD' || m.detectedState === 'POWER_LOSS',
  );

  return (
    <div
      ref={wellRef}
      className={`twin-well relative overflow-hidden ${
        isFullscreen ? 'fixed inset-0 z-50 flex flex-col rounded-none bg-[#eef1f5]' : ''
      }`}
    >
      {/* Top 3D Viewport Controls & Cascade Pill */}
      <div className="pointer-events-none absolute inset-x-3 top-2.5 z-10 flex flex-wrap items-center justify-between gap-2">
        <span className="rounded-md border border-white/80 bg-white/75 px-2 py-0.5 font-mono text-[10px] font-medium text-[var(--text-secondary)] backdrop-blur-xs">
          3D Digital Twin · Drag to orbit · Click machine
        </span>

        {starvationVictim && upstreamFault && (
          <span className="rounded-md border border-[var(--state-warn-border)] bg-[var(--state-warn-bg)] px-2.5 py-0.5 font-mono text-[10px] font-bold text-[var(--state-warn)] shadow-xs">
            CASCADE: {upstreamFault.id} → {starvationVictim.id}
          </span>
        )}

        <div className="pointer-events-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setAutoOrbit((v) => !v)}
            aria-pressed={autoOrbit}
            className={`rounded px-2 py-0.5 font-mono text-[10px] font-semibold ${
              autoOrbit ? 'frosted-pill is-active' : 'frosted-pill'
            }`}
          >
            Auto-Orbit
          </button>
          <button
            type="button"
            onClick={() => handleZoom(-1.2)}
            className="frosted-pill rounded px-2 py-0.5 font-mono text-xs font-bold"
            aria-label="Zoom in 3D view"
          >
            +
          </button>
          <button
            type="button"
            onClick={() => handleZoom(1.2)}
            className="frosted-pill rounded px-2 py-0.5 font-mono text-xs font-bold"
            aria-label="Zoom out 3D view"
          >
            −
          </button>
          <button
            type="button"
            onClick={handleResetView}
            className="frosted-pill rounded px-2 py-0.5 font-mono text-[10px] font-semibold"
          >
            Reset 3D
          </button>
          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="frosted-pill rounded px-2 py-0.5 font-mono text-[10px] font-semibold !text-[var(--accent-cobalt)]"
            aria-label={isFullscreen ? 'Exit fullscreen 3D view' : 'Enter fullscreen 3D view'}
          >
            {isFullscreen ? 'Exit Fullscreen' : 'Fullscreen'}
          </button>
        </div>
      </div>

      {/* Interactive 3D WebGL Canvas */}
      {webglError ? (
        <div className="flex h-[340px] items-center justify-center font-mono text-xs text-[var(--text-muted)]">
          3D WebGL unavailable on this device — telemetry cards active below.
        </div>
      ) : (
        <div
          ref={mountRef}
          className={`w-full cursor-grab active:cursor-grabbing ${
            isFullscreen ? 'flex-1 min-h-0' : 'h-[430px] sm:h-[480px]'
          }`}
          role="img"
          aria-label="Interactive 3D 3-machine factory line"
        />
      )}

      {/* Non-blocking Judge Legend & Selected Station Note */}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-[var(--border-subtle)] bg-white/75 px-3 py-1.5 font-mono text-[10px] text-[var(--text-secondary)]">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#b36e34]" /> Bronze Rings: Stray EM Flux
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#15803d]" /> Green Ripples: Vibro-Acoustic
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#1d4ed8]" /> Blue Parts: Stamped by PRESS-02
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="h-2 w-2 rounded-full bg-[#64748b]" /> Clip-On Puck: 5V Non-Invasive Node
          </span>
        </div>
        <span className="font-semibold text-[var(--accent-cobalt)]">
          Inspecting {selectedMachineId}:{' '}
          {selectedMachineId === 'LATHE-01'
            ? '3-Jaw Chuck + Ribbed Motor + Clip-On LinePulse'
            : selectedMachineId === 'PRESS-02'
              ? '4-Col Hydraulic Ram + Safety Curtains + Crown Puck'
              : 'Packaging Sealer Tunnel + Drive Motor + Outfeed Bin'}
        </span>
      </div>

      {/* Bottom Telemetry Badges (Synced 1:1 with 3D Station Selection) */}
      <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] bg-white/65 px-3 py-2.5 backdrop-blur-xs sm:grid-cols-3">
        {machines.map((m) => {
          const selected = m.id === selectedMachineId;
          const st = m.detectedState;
          const color = STATE_HEX[st];
          const isDebouncing = m.debounceProgressPct > 0 && m.debounceProgressPct < 100;
          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelectMachine(m.id)}
              className={`flex flex-col rounded-lg border bg-white/85 px-3 py-2 text-left transition ${
                selected ? 'border-[var(--accent-cobalt)] ring-2 ring-[#1d4ed8]/15' : 'border-[var(--border-default)] hover:border-[var(--border-strong)]'
              }`}
            >
              <div className="flex w-full items-center justify-between gap-2">
                <span className="font-mono text-[11px] font-bold text-[var(--text-primary)]">{m.id}</span>
                <span className="font-mono text-[10px] font-bold uppercase" style={{ color }}>
                  {isDebouncing ? `DEB ${((m.debounceProgressPct / 100) * 3).toFixed(1)}/3s` : STATE_LABELS[st]}
                </span>
              </div>
              <div className="mt-0.5 font-mono text-[10px] tabular-nums text-[var(--text-secondary)]">
                EM {m.currentSample.emFluxNorm.toFixed(2)} · {m.currentSample.vibrationRmsG.toFixed(2)}g · {m.currentSample.frameTempC.toFixed(0)}°C
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};

export default Factory3DViewport;
