export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface TerminalDef {
  id: number;
  name: string;
  position: Vec3;
  rotationY: number;
}

export interface BenchDef {
  id: number;
  position: Vec3;
  rotationY: number;
}

export interface CanopyDef {
  id: number;
  position: Vec3;
  width: number;
  depth: number;
  height: number;
}

export interface TreeDef {
  id: number;
  position: Vec3;
  scale: number;
}

export interface LampDef {
  id: number;
  position: Vec3;
}

export interface ObstacleBox {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  height: number;
  blocksSight: boolean;
}

export const ARENA_HALF_SIZE = 25; // Playable plaza: -25..25 on X and Z
export const ROUND_DURATION_SECONDS = 180; // 3 minutes per round
export const SNIPER_MAX_BULLETS = 3;
export const TERMINALS_REQUIRED = 3;
export const HACK_DURATION_SECONDS = 5.0;
export const EVAC_HOLD_SECONDS = 2.0;
export const SMOKE_DURATION_SECONDS = 10.0;
export const SMOKE_RADIUS = 5.2;
export const HOLD_BREATH_LASER_THRESHOLD = 3.2; // Seconds before laser warns spy
export const HOLD_BREATH_MAX_SECONDS = 6.5;

export const SNIPER_ROOFTOP_POS: Vec3 = { x: 0, y: 21.5, z: 33.5 };
export const EXTRACTION_POINT: Vec3 = { x: 0, y: 0, z: -21.5 };
export const FOUNTAIN_POS: Vec3 = { x: 0, y: 0, z: 0 };
export const FOUNTAIN_RADIUS = 3.6;

export const TERMINALS: TerminalDef[] = [
  { id: 0, name: 'Terminal Alpha', position: { x: -16.5, y: 0, z: -12 }, rotationY: Math.PI * 0.25 },
  { id: 1, name: 'Terminal Bravo', position: { x: 16.5, y: 0, z: -12 }, rotationY: -Math.PI * 0.25 },
  { id: 2, name: 'Terminal Charlie', position: { x: -17, y: 0, z: 12 }, rotationY: Math.PI * 0.75 },
  { id: 3, name: 'Terminal Delta', position: { x: 17, y: 0, z: 12 }, rotationY: -Math.PI * 0.75 },
];

export const BENCHES: BenchDef[] = [
  { id: 0, position: { x: -7.2, y: 0, z: 0 }, rotationY: Math.PI / 2 },
  { id: 1, position: { x: 7.2, y: 0, z: 0 }, rotationY: -Math.PI / 2 },
  { id: 2, position: { x: 0, y: 0, z: 7.5 }, rotationY: Math.PI },
  { id: 3, position: { x: 0, y: 0, z: -7.5 }, rotationY: 0 },
  { id: 4, position: { x: -13, y: 0, z: 2.5 }, rotationY: Math.PI * 0.3 },
  { id: 5, position: { x: 13, y: 0, z: 2.5 }, rotationY: -Math.PI * 0.3 },
];

export const CANOPIES: CanopyDef[] = [
  { id: 0, position: { x: -12.5, y: 0, z: -5.5 }, width: 6.4, depth: 5.2, height: 3.4 },
  { id: 1, position: { x: 12.5, y: 0, z: 5.5 }, width: 6.4, depth: 5.2, height: 3.4 },
];

export const TREES: TreeDef[] = [
  { id: 0, position: { x: -21, y: 0, z: -20 }, scale: 1.05 },
  { id: 1, position: { x: 21, y: 0, z: -20 }, scale: 1.1 },
  { id: 2, position: { x: -21, y: 0, z: 19 }, scale: 0.95 },
  { id: 3, position: { x: 21, y: 0, z: 19 }, scale: 1.0 },
  { id: 4, position: { x: -10.5, y: 0, z: -17.5 }, scale: 0.9 },
  { id: 5, position: { x: 10.5, y: 0, z: -17.5 }, scale: 1.05 },
  { id: 6, position: { x: -20.5, y: 0, z: 0 }, scale: 1.12 },
  { id: 7, position: { x: 20.5, y: 0, z: 0 }, scale: 0.92 },
];

export const STREET_LAMPS: LampDef[] = [
  { id: 0, position: { x: -9.5, y: 0, z: -9.5 } },
  { id: 1, position: { x: 9.5, y: 0, z: -9.5 } },
  { id: 2, position: { x: -9.5, y: 0, z: 9.5 } },
  { id: 3, position: { x: 9.5, y: 0, z: 9.5 } },
  { id: 4, position: { x: -6.5, y: 0, z: -19.5 } },
  { id: 5, position: { x: 6.5, y: 0, z: -19.5 } },
];

export const NPC_ARCHETYPES = [
  { id: 0, jacket: '#334155', pants: '#1E293B', skin: '#E0AC8B', hair: '#1F2937', hat: false },
  { id: 1, jacket: '#7C2D12', pants: '#27272A', skin: '#C68642', hair: '#0F172A', hat: true },
  { id: 2, jacket: '#1E3A5F', pants: '#334155', skin: '#F1C27D', hair: '#451A03', hat: false },
  { id: 3, jacket: '#3F6212', pants: '#1C1917', skin: '#8D5524', hair: '#18181B', hat: false },
  { id: 4, jacket: '#581C87', pants: '#1E293B', skin: '#E0AC8B', hair: '#78350F', hat: true },
  { id: 5, jacket: '#991B1B', pants: '#0F172A', skin: '#F1C27D', hair: '#111827', hat: false },
] as const;

export const PLAZA_OBSTACLES: ObstacleBox[] = [
  // Central Fountain collider
  { minX: -3.5, maxX: 3.5, minZ: -3.5, maxZ: 3.5, height: 2.2, blocksSight: true },
  // Terminals
  ...TERMINALS.map((t) => ({
    minX: t.position.x - 0.65,
    maxX: t.position.x + 0.65,
    minZ: t.position.z - 0.65,
    maxZ: t.position.z + 0.65,
    height: 1.85,
    blocksSight: true,
  })),
  // Trees (trunks)
  ...TREES.map((tr) => ({
    minX: tr.position.x - 0.55,
    maxX: tr.position.x + 0.55,
    minZ: tr.position.z - 0.55,
    maxZ: tr.position.z + 0.55,
    height: 4.5,
    blocksSight: true,
  })),
];

export const NPC_WAYPOINTS: Vec3[] = [
  { x: -11, y: 0, z: -14 },
  { x: 11, y: 0, z: -14 },
  { x: -12, y: 0, z: 14 },
  { x: 12, y: 0, z: 14 },
  { x: -5.5, y: 0, z: -5.5 },
  { x: 5.5, y: 0, z: -5.5 },
  { x: -5.5, y: 0, z: 5.5 },
  { x: 5.5, y: 0, z: 5.5 },
  { x: -15, y: 0, z: 0 },
  { x: 15, y: 0, z: 0 },
  { x: 0, y: 0, z: -13 },
  { x: 0, y: 0, z: 13 },
  { x: -18, y: 0, z: -7 },
  { x: 18, y: 0, z: 7 },
  { x: -8, y: 0, z: 17 },
  { x: 8, y: 0, z: -17 },
];

export const AVATAR_OPTIONS = [
  { id: 'operative_01', label: 'Ghost Falcon', accent: '#EAB308', badge: 'GF' },
  { id: 'operative_02', label: 'Night Viper', accent: '#38BDF8', badge: 'NV' },
  { id: 'operative_03', label: 'Obsidian Crow', accent: '#F43F5E', badge: 'OC' },
  { id: 'operative_04', label: 'Gold Specter', accent: '#F59E0B', badge: 'GS' },
  { id: 'operative_05', label: 'Apex Sentinel', accent: '#2DD4BF', badge: 'AS' },
  { id: 'operative_06', label: 'Shadow Lynx', accent: '#A855F7', badge: 'SL' },
] as const;

export function clampPlazaPosition(x: number, z: number): { x: number; z: number } {
  let nx = Math.max(-ARENA_HALF_SIZE + 0.8, Math.min(ARENA_HALF_SIZE - 0.8, x));
  let nz = Math.max(-ARENA_HALF_SIZE + 0.8, Math.min(ARENA_HALF_SIZE - 0.8, z));

  // Push out of fountain circle
  const distF = Math.hypot(nx - FOUNTAIN_POS.x, nz - FOUNTAIN_POS.z);
  if (distF < FOUNTAIN_RADIUS + 0.55) {
    const angle = Math.atan2(nz, nx);
    nx = Math.cos(angle) * (FOUNTAIN_RADIUS + 0.55);
    nz = Math.sin(angle) * (FOUNTAIN_RADIUS + 0.55);
  }

  // Push out of terminal/tree boxes
  for (const box of PLAZA_OBSTACLES) {
    if (box.minX < -3.0 && box.maxX > 3.0) continue; // skip fountain box already handled circularly
    const pad = 0.45;
    if (nx > box.minX - pad && nx < box.maxX + pad && nz > box.minZ - pad && nz < box.maxZ + pad) {
      const dxLeft = Math.abs(nx - (box.minX - pad));
      const dxRight = Math.abs(box.maxX + pad - nx);
      const dzTop = Math.abs(nz - (box.minZ - pad));
      const dzBot = Math.abs(box.maxZ + pad - nz);
      const m = Math.min(dxLeft, dxRight, dzTop, dzBot);
      if (m === dxLeft) nx = box.minX - pad;
      else if (m === dxRight) nx = box.maxX + pad;
      else if (m === dzTop) nz = box.minZ - pad;
      else nz = box.maxZ + pad;
    }
  }

  return { x: nx, z: nz };
}
