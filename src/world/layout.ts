import { clamp, fbm, lerp, ridged, smooth } from './noise';

/** The whole place, in metres. +x is east, +z is south, y is up. */
export const PLAY = 244; // half-width of the walkable area
const GRID = 276; // half-width of the precomputed 1 m grid
const SIZE = GRID * 2 + 1;

export interface Spot { x: number; z: number; r: number }
export const CABIN: Spot = { x: 0, z: 0, r: 10 };
export const RELAY_A: Spot = { x: 64, z: 34, r: 6 };
export const RELAY_B: Spot = { x: -80, z: -34, r: 6.5 };
export const RELAY_C: Spot = { x: 80, z: -80, r: 6 };
export const SHED: Spot = { x: 22, z: 66, r: 4.5 };
export const CAMP: Spot = { x: -84, z: 42, r: 6 };
export const CACHE: Spot = { x: 18, z: -88, r: 4.5 };
/** The old north shaft. The portal faces south, into the hill behind it. */
export const SHAFT: Spot = { x: 10, z: -150, r: 7 };
const MOUTH = SHAFT.z - 6;
export const SPOTS = [CABIN, RELAY_A, RELAY_B, RELAY_C, SHED, CAMP, CACHE, SHAFT];
/** Places outside the valley (the road and the city) stand on level ground this far east. */
export const AWAY = 900, STREET = 60;
export const BRIDGE = { x: -45, z: -9 };

type P2 = [number, number];

function curve(points: P2[], step = 1): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    const n = Math.max(2, Math.ceil(Math.hypot(p2[0] - p1[0], p2[1] - p1[1]) / step));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) =>
        0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - a - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(points[points.length - 1]);
  return out;
}

// Signed distance to the two shorelines. Negative inside the water.
export const LAKE={x:-18,z:168,rx:85,rz:51};
export function shore(x:number,z:number) {
  if(z<69||z>266||x<-160||x>124)return 99;
  const u=(x-LAKE.x)/LAKE.rx,v=(z-LAKE.z)/LAKE.rz;
  const edge=(Math.sqrt(u*u+v*v)-1)*54 + Math.sin(x*.133+z*.083)*1.7
    + Math.cos(z*.195-x*.047)*1.32 + Math.sin(x*.29+z*.24)*.53 + Math.sin(z*.072-x*.076)*3.2;
  const island=9-Math.hypot((x+49)*.68,z-173)+Math.sin(.55*x+.16*z);
  return Math.max(edge,island);
}
export const PIER={x:15,z:105};
while(shore(PIER.x,PIER.z)>0) PIER.z+=.25;

export const TRAILS: P2[][] = [
  curve([[0, 7], [9, 13], [24, 14], [42, 22], [56, 31], [64, 34]]),
  curve([[9, 13], [12, 28], [23, 44], [22, 62]]),
  curve([[0, 7], [-13, 9], [-27, 2], [-41, -7], [-49, -11], [-62, -22], [-74, -31], [-80, -34]]),
  curve([[-53, -14.2], [-60, -5], [-63, 5], [-68, 20], [-79, 36], [-84, 42]]),
  curve([[-13, 9], [-15, -8], [-8, -26], [6, -48], [9, -68], [18, -84]]),
  curve([[18, -84], [34, -80], [48, -88], [62, -76], [74, -83], [80, -80]]),
  curve([[64, 34], [74, 12], [68, -12], [79, -36], [70, -56], [80, -72]]),
  curve([[22,69],[17,82],[24,99],[18,111],[PIER.x,PIER.z-2]]),
  curve([[24,99],[60,104],[92,133],[105,178],[64,212],[13,232],[-66,231],[-119,193],[-122,131],[-91,95],[-84,42]]),
  curve([[64,34],[109,30],[145,60],[132,100],[92,133]]),
  curve([[80,-80],[129,-108],[179,-76],[195,-16],[145,60]]),
  curve([[-80,-34],[-132,-77],[-187,-67],[-197,10],[-146,52],[-84,42]]),
  curve([[18,-84],[6,-130],[31,-185],[97,-187],[129,-108]]),
];
export const STREAM: P2[] = curve([
  [-120,-278],[-86, -198], [-70, -160], [-62, -120], [-50, -88], [-57, -58], [-48, -32], [-44, -8], [-36, 16], [-45, 42],
  [-33, 66], [-38, 94], [-26, 123],
]);

function base(x: number, z: number): number {
  const r = Math.hypot(x, z);
  const south = clamp(z, -260, 700);
  let h = 60 - 0.105 * south;
  h += fbm(x / 78, z / 78, 3, 3) * 6.5 * smooth(8, 40, r);
  h += 21 * Math.exp(-((x - 86) ** 2 + (z + 88) ** 2) / (2 * 34 * 34)); // rocky ridge
  h += 7 * Math.exp(-((x + 100) ** 2 + (z + 52) ** 2) / (2 * 30 * 30));
  // Far mountains, lower to the south-west where the sun sets
  const open = smooth(0.35, 1, (-x * 0.82 + z * 0.57) / Math.max(1, r));
  const far = smooth(170, 1250, r);
  h += far * (ridged(x / 760 + 3.1, z / 760 + 8.4, 6, 91) * 620 * (1 - 0.62 * open) - 40 * open);
  h += smooth(130, 330, r) * fbm(x / 160, z / 160, 4, 55) * 24;
  return h;
}

const streamD = new Float32Array(SIZE * SIZE);
const streamY = new Float32Array(SIZE * SIZE);
const trailD = new Float32Array(SIZE * SIZE);
const heights = new Float32Array(SIZE * SIZE);

/** Water height along the stream. It only ever falls. */
export const STREAM_Y: number[] = [];
{
  let y = Infinity;
  for (const [x, z] of STREAM) { y = Math.min(y - 0.012, base(x, z) - 0.95); STREAM_Y.push(y); }
}

export const LEVEL=STREAM_Y[STREAM.findIndex(([,z])=>z>=110)];
for(let i=0;i<STREAM.length;i++) STREAM_Y[i]=Math.max(LEVEL-.045,STREAM_Y[i]);

{ // Distance fields, found by walking each path instead of testing every pair
  streamD.fill(99); trailD.fill(99);
  const stamp = (pts: P2[], reach: number, field: Float32Array, ys?: number[]) => {
    pts.forEach(([px, pz], i) => {
      const x0 = Math.max(0, Math.floor(px - reach + GRID)), x1 = Math.min(SIZE - 1, Math.ceil(px + reach + GRID));
      const z0 = Math.max(0, Math.floor(pz - reach + GRID)), z1 = Math.min(SIZE - 1, Math.ceil(pz + reach + GRID));
      for (let zi = z0; zi <= z1; zi++) for (let xi = x0; xi <= x1; xi++) {
        const d = Math.hypot(xi - GRID - px, zi - GRID - pz), k = zi * SIZE + xi;
        if (d < field[k]) { field[k] = d; if (ys) streamY[k] = ys[i]; }
      }
    });
  };
  stamp(STREAM, 22, streamD, STREAM_Y);
  for (const t of TRAILS) stamp(t, 14, trailD);
}

const pads = SPOTS.map((s) => ({ ...s, y: base(s.x, s.z) }));
for (let zi = 0; zi < SIZE; zi++) for (let xi = 0; xi < SIZE; xi++) {
  const x = xi - GRID, z = zi - GRID, k = zi * SIZE + xi;
  let h = base(x, z);
  let quiet = 1;
  for (const p of pads) {
    const d = Math.hypot(x - p.x, z - p.z), w = 1 - smooth(p.r, p.r * 2.4, d);
    h = lerp(h, p.y, w);
    quiet *= 1 - w * 0.93;
  }
  const td = trailD[k];
  const micro = fbm(x / 13, z / 13, 3, 7) * 0.95 + fbm(x / 3.7, z / 3.7, 2, 8) * 0.2;
  h += micro * quiet * lerp(0.25, 1, smooth(0.8, 4, td));
  h -= (1 - smooth(0.3, 1.7, td)) * 0.1 * quiet;
  const sd = streamD[k], fade = 1 - smooth(175, 198, Math.max(Math.abs(x), Math.abs(z)));
  if (sd < 22) {
    const wob = fbm(x / 6, z / 6, 2, 21) * 0.9;
    const bed = streamY[k] - 0.42 + smooth(0.4, 2.6, sd + wob * 0.5) * 0.62 + smooth(2, 9, sd) * 1.5;
    const w = (1 - smooth(4.5, 15, sd + wob)) * fade;
    h = lerp(h, Math.min(h, bed), w);
  }
  const bank=shore(x,z);
  if(bank<27){
    // Gravel shelf at the waterline, deeper bowl and an exposed rocky island.
    const bed=LEVEL+clamp(bank,-31,18)*(.19+.075*smooth(1,12,Math.abs(bank)));
    const inlet=1-smooth(2,6,sd);
    const shelf=lerp(bed,Math.min(bed,streamY[k]-.4),inlet);
    h=lerp(shelf,h,smooth(6,27,bank));
    if(bank<0) { streamY[k]=LEVEL; streamD[k]=Math.min(streamD[k],.2); }
  }
  { // The hill over the shaft, and the cut that its timbers stand in
    const floor = pads[pads.length - 1].y, dx = x - SHAFT.x, dz = MOUTH - z;
    const hill = 7.2 * Math.exp(-((dx / 11) ** 2 + ((dz - 10) / 9) ** 2)) * smooth(-0.5, 3.4, dz);
    h += hill;
    if (Math.abs(dx) < 2.4 && dz > -2 && dz < 15.5) h = floor - 0.05;
  }
  heights[k] = h;
}

function sample(field: Float32Array, x: number, z: number, outside: number): number {
  const fx = x + GRID, fz = z + GRID;
  if (fx < 0 || fz < 0 || fx >= SIZE - 1 || fz >= SIZE - 1) return outside;
  const xi = Math.floor(fx), zi = Math.floor(fz), u = fx - xi, v = fz - zi, k = zi * SIZE + xi;
  // Same diagonal as the terrain mesh, so objects sit exactly on the drawn surface
  const a = field[k], b = field[k + 1], c = field[k + SIZE], d = field[k + SIZE + 1];
  return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
}

export function height(x: number, z: number): number {
  if (x > AWAY) {
    // The stair up to Mira's room is a ramp underfoot
    const s = x - 1006.75; return STREET + (s > -.1 && s < 4.6 && z < -19.3 && z > -20.85 && x < 1100 ? Math.min(3.26, .24 + Math.max(0, s) * .711) : 0);
  }
  if (Math.abs(x) >= GRID || Math.abs(z) >= GRID) return base(x, z) + fbm(x / 13, z / 13, 3, 7) * 0.95;
  return sample(heights, x, z, 0);
}
export const trailDistance = (x: number, z: number): number => sample(trailD, x, z, 99);
export const streamDistance = (x: number, z: number): number => sample(streamD, x, z, 99);
export const waterHeight = (x: number, z: number): number => sample(streamY, x, z, -999);

export function normal(x: number, z: number, e = 0.6): [number, number, number] {
  const nx = height(x - e, z) - height(x + e, z), nz = height(x, z - e) - height(x, z + e), l = Math.hypot(nx, 2 * e, nz);
  return [nx / l, (2 * e) / l, nz / l];
}
export const slope = (x: number, z: number): number => 1 - normal(x, z, 1)[1];

/** 0 open, 1 rock: the ridge and steep banks. */
export function rockiness(x: number, z: number): number {
  const ridge = Math.exp(-((x - 86) ** 2 + (z + 88) ** 2) / (2 * 30 * 30));
  return clamp(smooth(0.32, 0.85, ridge + fbm(x / 11, z / 11, 2, 31) * 0.3) + smooth(0.16, 0.3, slope(x, z)), 0, 1);
}

/** Distance to the nearest cleared place, measured from its edge. */
export function clearing(x: number, z: number): number {
  let d = 99;
  for (const s of SPOTS) d = Math.min(d, Math.hypot(x - s.x, z - s.z) - s.r);
  // Nothing grows along the floor of the north shaft
  return Math.min(d, Math.max(Math.abs(x - SHAFT.x) - 2.6, z - SHAFT.z, MOUTH - 14.5 - z));
}

/** How likely a tree is to stand here, 0..1. */
export function forest(x: number, z: number): number {
  if (shore(x,z)<1.9 || Math.hypot(x-PIER.x,z-PIER.z)<7) return 0;
  if (Math.abs(x - SHAFT.x) < 5 && z < SHAFT.z && z > SHAFT.z - 24) return 0;
  if (clearing(x, z) < 2.5 || trailDistance(x, z) < 2.3 || streamDistance(x, z) < 4) return 0;
  let f = smooth(-0.35, 0.35, fbm(x / 34, z / 34, 3, 61));
  f = lerp(0.18, 1, f);
  // Keep the view open from the porch toward the sunset
  const a = x * 0.45 + z * 0.9, side = Math.abs(x * 0.9 - z * 0.45);
  if (a > 0 && a < 75) f *= smooth(6, 24, side + (75 - a) * 0.05);
  f *= 1 - 0.85 * rockiness(x, z);
  if (Math.max(Math.abs(x), Math.abs(z)) > PLAY - 8) f = Math.max(f, 0.8);
  return f;
}

/** The walkable terrain as a square grid for the physics engine, column by column. */
export function physicsGrid(): { cells: number; size: number; data: Float32Array } {
  const half = PLAY+10, n = half * 2 + 1, data = new Float32Array(n * n);
  for (let xi = 0; xi < n; xi++) for (let zi = 0; zi < n; zi++) data[xi * n + zi] = height(xi - half, zi - half);
  return { cells: n - 1, size: half * 2, data };
}
