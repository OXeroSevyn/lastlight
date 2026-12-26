// A station checkpoint stores mission state only. Always restart on the safe cabin floor.
export const relays = ['A','B','C'] as const;
export const parts = ['fuse','can','coil'] as const;
export type RelayKey = typeof relays[number];
export type Part = typeof parts[number];
export interface Checkpoint {
  dev?:import('./patrol').Journal;
  story?:import('./story').StorySave;
  relay: Record<RelayKey,number>;
  carried: Part[];
  tapes: RelayKey[];
  time: number;
  storm: number;
  lantern: boolean;
  pickups: Record<Part,number[]>;
  crate: boolean;
  pulls: number;
  drinks: number[];
}
const key = 'last-light.station.checkpoint.1';
export function loadRun(): Checkpoint | null {
  try {
    const c: Checkpoint = JSON.parse(localStorage.getItem(key) || 'null');
    if (!c || !relays.every(k=>[0,1,2].includes(c.relay[k])) ||
      ![c.time,c.storm,c.pulls].every(Number.isFinite) || c.time<0 || c.storm<0 || c.storm>1 ||
      !Array.isArray(c.tapes) || !c.tapes.every(k=>relays.includes(k)&&c.relay[k]===2) ||
      !Array.isArray(c.carried) || !c.carried.every(k=>parts.includes(k)) || !Array.isArray(c.drinks) ||
      !parts.every(p=>Array.isArray(c.pickups[p]) && c.pickups[p].length===6 && c.pickups[p].every(Number.isFinite))) return null;
    const s=c.story;
    if(s&&(typeof s.stage!=='string'||!Array.isArray(s.seen)||!Number.isFinite(s.wave)||!Array.isArray(s.gun)||s.gun.length!==3||!s.gun.every(Number.isFinite)))delete c.story;
    return c;
  } catch { return null; }
}
export function hasCheckpoint() { return loadRun() !== null; }
export function saveRun(data:Checkpoint|null) {
  try {
    if(data) localStorage.setItem(key,JSON.stringify(data));
    else localStorage.removeItem(key);
    return true;
  } catch { return false; }
}
