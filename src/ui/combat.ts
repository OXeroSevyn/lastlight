import type * as THREE from 'three/webgpu';
import './combat.css';

const show = (e: HTMLElement, on: boolean) => { if (e.hidden === on) e.hidden = !on; };
const text = (e: HTMLElement, s: string) => { if (e.textContent !== s) e.textContent = s; };

/** Everything the player reads during a fight: aim, rounds, wounds, and how close they are to being noticed. */
export class CombatHud {
  private readonly root = document.createElement('div');
  private readonly cross: HTMLElement; private readonly mark: HTMLElement; private readonly ammo: HTMLElement; private readonly blood: HTMLElement;
  private readonly from: HTMLElement; private readonly seen: HTMLElement; private readonly count: HTMLElement; private readonly spare: HTMLElement; private readonly tip: HTMLElement;
  private hit = 0; private sting = 0; private bearing = 0; private noted = 0;

  constructor(private readonly calm: boolean) {
    this.root.className = 'combat';
    this.root.innerHTML = `<div class="wound"></div><div class="from" hidden><i></i></div>
      <div class="cross" hidden><i></i><i></i><i></i><i></i></div><div class="mark" hidden><i></i><i></i></div>
      <div class="seen" hidden role="meter" aria-label="Noticed"><span></span><b><i></i></b></div>
      <div class="ammo" hidden><b></b><span></span><small></small></div>`;
    const get = (s: string) => this.root.querySelector<HTMLElement>(s)!;
    this.cross = get('.cross'); this.mark = get('.mark'); this.ammo = get('.ammo'); this.blood = get('.wound'); this.from = get('.from'); this.seen = get('.seen');
    this.count = get('.ammo b'); this.spare = get('.ammo span'); this.tip = get('.ammo small');
    document.querySelector('.hud')!.append(this.root);
  }
  landed(dead: boolean): void { this.hit = dead ? .42 : .22; this.mark.classList.toggle('dead', dead); }
  hurt(from: THREE.Vector3, eye: THREE.Vector3): void { this.sting = 1.4; this.bearing = Math.atan2(from.x - eye.x, from.z - eye.z); }
  reset(): void { this.hit = this.sting = this.noted = 0; this.update(0, { armed: false, aim: 0, rounds: 0, spare: 0, loading: false, health: 1, notice: 0, fight: false, yaw: 0, moving: 0 }); }

  update(dt: number, s: { armed: boolean; aim: number; rounds: number; spare: number; loading: boolean; health: number; notice: number; fight: boolean; yaw: number; moving: number }): void {
    this.hit = Math.max(0, this.hit - dt); this.sting = Math.max(0, this.sting - dt);
    document.body.classList.toggle('armed', s.armed);
    show(this.cross, s.armed); show(this.ammo, s.armed); show(this.mark, this.hit > 0);
    if (s.armed) {
      // Aiming draws the lines together. The rifle's own sights are too dark to do without them
      this.cross.style.setProperty('--gap', (7 + s.moving * 9) * (1 - s.aim * .55) + 'px');
      text(this.count, String(s.rounds)); text(this.spare, '/ ' + s.spare); this.ammo.classList.toggle('few', s.rounds <= 2);
      text(this.tip, s.loading ? 'Loading' : s.rounds === 0 && s.spare ? 'R  Reload' : '');
    }
    const w = 1 - s.health; this.blood.style.opacity = String(Math.min(1, w * 1.15 + (this.calm ? 0 : this.sting * .16)));
    show(this.from, this.sting > 0);
    if (this.sting > 0) { this.from.style.transform = `rotate(${s.yaw - this.bearing}rad)`; this.from.style.opacity = String(Math.min(1, this.sting)); }
    this.noted += ((s.fight ? 0 : s.notice) - this.noted) * Math.min(1, dt * 9);
    show(this.seen, this.noted > .04);
    if (this.noted > .04) { this.seen.classList.toggle('warn', this.noted > .45); (this.seen.querySelector('b i') as HTMLElement).style.transform = `scaleX(${this.noted.toFixed(2)})`; text(this.seen.querySelector('span')!, this.noted > .45 ? 'Someone heard you' : 'Keep low'); }
  }
}
