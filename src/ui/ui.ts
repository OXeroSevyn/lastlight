import '@fontsource/b612/400.css';
import '@fontsource/b612/700.css';
import '@fontsource/b612-mono/400.css';
import '@fontsource/b612-mono/700.css';
import './ui.css';
import './station.css';
import { hasCheckpoint } from '../game/checkpoint';
import type { Look } from '../gfx/cel';

export type Quality = 'low' | 'medium' | 'high';
export interface Settings { sensitivity: number; volume: number; quality: Quality; look: Look; fov: number; bob: boolean }
export type Screen = 'intro' | 'loading' | 'title' | 'play' | 'pause' | 'won' | 'lost' | 'unsupported';
export interface Actions { continueRun(): void; skip(): void; retry(): void; start(): void; resume(): void; restart(): void; title(): void; change(s: Settings): void; look(chosen: Look): void }

const KEY = 'last-light-station';
const QUALITIES: readonly Quality[] = ['low', 'medium', 'high'];
const LOOKS: readonly Look[] = ['realistic', 'cel'];
const NAMES: Record<Quality | Look, string> = { low: 'Low', medium: 'Medium', high: 'High', realistic: 'Realistic', cel: 'Cel shaded' };
const RANGE = { sensitivity: [0.2, 3, 1], volume: [0, 1, 0.8], fov: [55, 95, 68] } as const;
const ENDINGS = { won: 'Two whistles', lost: 'The light went out' } as const;
const FADE = 350; // ms, matches the caption transition in ui.css

const clamp = (v: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));

export function loadSettings(): Settings {
  let raw: Partial<Record<keyof Settings, unknown>> = {};
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (stored && typeof stored === 'object') raw = stored;
  } catch { /* storage blocked or damaged: use the defaults */ }
  const num = (k: keyof typeof RANGE) => {
    const [lo, hi, fallback] = RANGE[k], v = raw[k];
    return typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fallback;
  };
  return {
    sensitivity: num('sensitivity'), volume: num('volume'), fov: num('fov'),
    quality: QUALITIES.find(q => q === raw.quality) ?? 'high',
    look: LOOKS.find(l => l === raw.look) ?? 'realistic',
    bob: typeof raw.bob === 'boolean' ? raw.bob : true,
  };
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', ...kids: (Node | string)[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...kids);
  return e;
}

function button(text: string, cls: string, click: () => void): HTMLButtonElement {
  const b = el('button', cls, text);
  b.type = 'button';
  b.addEventListener('click', click);
  return b;
}

interface Line { speaker: string | null; text: string; seconds: number }

export class UI {
  private readonly on: Actions;
  private readonly settings: Settings;
  private readonly screens: Record<Exclude<Screen, 'won' | 'lost'> | 'end', HTMLElement>;
  private readonly main: Partial<Record<Screen, HTMLElement>>;
  private screen: Screen = 'loading';

  private readonly bar = el('div', 'scale');
  private readonly barText = el('p', 'load-text');
  private readonly form: HTMLElement;
  /** The look on screen now. Another one only appears after a reload. */
  private readonly look: Look;
  private picked: Look;
  private readonly lookText = el('p');
  private readonly lookReload = button('Reload now', '', () => location.reload());
  private chapterTitle=el('div','chapter');
  chapter(index:number){
    const title=['Two Whistles','A Voice in the Static','Across the Ridge'][index];
    if(title)this.card(['CHAPTER ONE','ONE RELAY UP','TWO RELAYS UP'][index],title,index===0?1250:300);
  }
  /** A short title over the picture: a small line and a large one. */
  card(small:string,title:string,delay=300){
    this.chapterTitle.replaceChildren(el('span','',small.toUpperCase()),el('strong','',title));
    this.chapterTitle.getAnimations().forEach(a=>a.cancel());
    this.chapterTitle.animate([{opacity:0},{opacity:1,offset:.2},{opacity:1,offset:.76},{opacity:0}],{delay,duration:4700});
  }
  private readonly storyLine = el('p','story-line');
  private readonly storyLabel = el('p','story-label');
  private readonly curtain = el('div','curtain');
  private readonly continueButton: HTMLButtonElement;
  private readonly controlsButton: HTMLButtonElement;
  private readonly titleKeys: HTMLElement;
  private readonly titleSide = el('div', 'side');
  private readonly titleToggle: HTMLButtonElement;
  private readonly pauseSide = el('div', 'side');
  private readonly restart: HTMLButtonElement;
  private readonly confirm: HTMLElement;
  private readonly confirmText = el('p');
  private readonly confirmYes = button('Restart', 'danger', () => (this.asking === 'title' ? this.on.title() : this.on.restart()));
  private readonly leave: HTMLButtonElement;
  private asking: 'restart' | 'title' | null = null;
  private readonly again = button('Play again', 'primary', () => (this.screen === 'lost' ? this.on.retry() : this.on.restart()));
  private readonly endHead = el('h1');
  private readonly endText = el('div', 'end-text');

  private readonly frost = el('canvas', 'frost');
  private frostDrawn = false;
  private cold = -1;
  private readonly calm = matchMedia('(prefers-reduced-motion: reduce)');
  private readonly dotEl = el('div', 'dot');
  private dotOn = false;
  private readonly promptEl = el('div', 'prompt');
  private readonly promptHold = el('span', '', 'Hold');
  private readonly promptKey = el('kbd');
  private readonly promptText = el('span');
  private readonly promptBar = el('i');
  private lastPrompt: string | null = null;
  private lastProgress = -1;
  private readonly heat = el('div', 'heat');
  private readonly heatBar = el('i');
  private lastHeat = -1;
  private readonly carryEl = el('p', 'carry');
  private readonly debugEl = el('pre', 'debug');
  private lastDebug: string | null = null;

  private readonly captionEl = el('p', 'caption');
  private readonly lines: Line[] = [];
  private line: Line | null = null;
  // One caption step at a time. It is held while the game is not on screen, so no radio line is lost in the pause menu.
  private step: { run: () => void; left: number; since: number; timer: number } | null = null;

  constructor(root: HTMLElement, settings: Settings, look: Look, on: Actions) {
    this.on = on;
    this.settings = { ...settings };
    this.look = this.picked = look;

    // Loading
    this.bar.append(el('i'));
    this.bar.setAttribute('role', 'progressbar');
    this.bar.setAttribute('aria-label', 'Loading');
    this.bar.setAttribute('aria-valuemin', '0');
    this.bar.setAttribute('aria-valuemax', '100');
    const loading = el('section', 'loading', el('div', 'load', el('h1', '', 'Last Light Station'), this.bar, this.barText));

    // Title: the station's nameboard above, the working plate below, the scene between them.
    this.form = this.buildSettings();
    this.titleKeys = this.buildKeys();
    const start = button('New game', 'primary', () => on.start());
    this.continueButton = button('Continue', 'continue', () => on.continueRun());
    this.controlsButton = button('Controls','',()=> {
      const open = this.controlsButton.ariaExpanded !== 'true';
      this.titleSettings(false);
      if(open) {
        this.controlsButton.ariaExpanded='true';
        this.controlsButton.textContent='Close controls';
        this.titleSide.hidden=false;
      }
    });
    this.titleToggle = button('Settings', '', () => this.titleSettings(this.titleToggle.ariaExpanded !== 'true'));
    this.titleSide.id = 'ui-title-side';
    this.titleToggle.setAttribute('aria-controls', this.titleSide.id);
    const title = el('section', 'title',
      el('div','masthead',el('i','live'), 'VALLEY CONTROL',el('b','',' / '),' SECTOR 07'),
      el('header','wordmark',el('div','sigil'),el('h1','','Last Light', el('span','','Station')),
        el('p','','Your sister vanished three nights ago. At 05:12, she called.')),
      el('div','mainMenu',this.continueButton,start,el('div','options',this.controlsButton,this.titleToggle)),
      this.titleSide,el('footer','band',el('span','','05:12'),el('i'),el('span','','87.6 MHz')));
    title.querySelector('.sigil')!.innerHTML = `<svg viewBox="0 0 168 68" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
      <path d="M0 55h27l16-11 8 4 16-15 13 9 4-25 5 27 12-8 9 9 10-4 20 14h28M33 60h102M56 65h56M80 42l8-6-6-6M67 33l-6 14-4-3-9 9M101 36l7 14 4-3 8 6"/>
      <circle cx="84" cy="14" r="2.6" fill="currentColor"/><path d="M77 7q-6 7 0 14M91 7q6 7 0 14M72 3q-10 11 0 22M96 3q10 11 0 22"/>
      <path d="M8 55l5-9h-3l5-10 5 10h-3l5 9M143 55l5-9h-3l5-10 5 10h-3l5 9" fill="currentColor"/></svg>`;

    // Pause
    const resume = button('Resume', 'primary', () => on.resume());
    this.restart = button('Restart run', '', () => this.ask('restart'));
    this.leave = button('Back to title', '', () => this.ask('title'));
    const keep = button('Keep this run', '', () => this.ask(null));
    this.confirm = el('div', 'confirm', this.confirmText, this.confirmYes, keep);
    this.confirm.setAttribute('role', 'group');
    this.confirm.ariaLabel = 'Confirm';
    this.confirm.addEventListener('keydown', e => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      this.ask(null);
    });
    const pause = el('section', 'centre',
      el('div', 'plate pause', el('h1', '', 'Paused'),
        el('div', 'buttons', resume, this.restart, this.confirm, this.leave), this.pauseSide));

    // End
    const again = this.again;
    const end = el('section', 'centre',
      el('div', 'plate end', this.endHead, this.endText, el('div', 'buttons row', again, button('Title', '', () => on.title()))));

    // Unsupported
    const reload = button('Reload', 'primary', () => location.reload());
    const unsupported = el('section', 'centre solid',
      el('div', 'plate end', el('h1', '', 'This game needs WebGL 2'),
        el('div', 'end-text',
          el('p', '', 'Your browser could not start WebGL 2, which draws the 3D scene.'),
          el('p', '', 'Update your browser and graphics driver, and check that hardware acceleration is on in the browser settings. Then reload this page.')),
        el('div', 'buttons row', reload)));

    // Play
    this.promptEl.append(this.promptHold, this.promptKey, this.promptText, this.promptBar);
    this.promptEl.hidden = true;
    this.captionEl.setAttribute('aria-live', 'polite');
    this.heat.append(el('span', '', 'Warmth'), el('b', '', this.heatBar));
    this.heat.setAttribute('role', 'meter');
    this.heat.ariaLabel = 'Warmth';
    this.heat.setAttribute('aria-valuemin', '0');
    this.heat.setAttribute('aria-valuemax', '100');
    this.carryEl.hidden = true;
    const play = el('div', 'hud', this.chapterTitle, this.dotEl, this.promptEl, this.carryEl, el('div', 'low', this.captionEl, this.heat));

    const skip = button('Skip', 'skip-intro', on.skip);
    const intro = el('section','intro',this.curtain,this.storyLabel,this.storyLine,skip);
    this.storyLine.setAttribute('aria-live','polite');
    this.screens = { intro, loading, title, play, pause, end, unsupported };
    for (const s of [loading, title, pause, end, unsupported]) s.tabIndex = -1;
    for (const s of [pause, end, unsupported]) {
      const head = s.querySelector('h1')!;
      s.setAttribute('role', 'dialog');
      head.id = `ui-${s === pause ? 'pause' : s === end ? 'end' : 'unsupported'}`;
      s.setAttribute('aria-labelledby', head.id);
    }
    this.main = { intro: skip, loading, title: start, pause: resume, won: again, lost: again, unsupported: reload };

    this.frost.width = 960;
    this.frost.height = 540;
    this.frost.setAttribute('aria-hidden', 'true');
    this.debugEl.hidden = true;
    // Unless the canvas lives in it, the root itself must not catch the mouse either.
    if (root !== document.body && !root.querySelector('canvas')) root.style.pointerEvents = 'none';
    root.append(el('div', 'ui', this.frost, ...Object.values(this.screens), this.debugEl));

    this.calm.addEventListener('change', () => { const c = this.cold; this.cold = -1; this.chill(c); });
    this.titleSettings(false);
    this.warmth(1);
    this.show('loading');
  }

  show(screen: Screen): void {
    this.screen = screen;
    this.continueButton.hidden = !hasCheckpoint();
    this.continueButton.classList.toggle('primary',!this.continueButton.hidden);
    this.main.title!.classList.toggle('primary',this.continueButton.hidden);
    const active = screen === 'won' || screen === 'lost' ? 'end' : screen;
    if (screen === 'won' || screen === 'lost') { this.endHead.textContent = this.ending || ENDINGS[screen]; this.again.textContent = screen === 'lost' ? 'Try again' : 'Play again'; }
    if (screen === 'pause') this.pauseSide.append(this.form);
    this.noteLook();
    this.titleSettings(false);
    this.ask(null);
    for (const [name, s] of Object.entries(this.screens)) s.hidden = name !== active;
    this.frost.hidden = screen !== 'play' && screen !== 'pause' && screen !== 'lost';
    // Growing the frost takes a moment, so it happens as loading ends and never during play.
    if (!this.frostDrawn && (screen === 'title' || screen === 'play')) {
      this.frostDrawn = true;
      drawFrost(this.frost);
    }
    if (screen === 'play') {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
      this.thaw();
    } else {
      this.hold();
      (screen==='title' && !this.continueButton.hidden ? this.continueButton : this.main[screen])?.focus();
    }
  }

  story(label:string, line:string):void {
    this.storyLabel.textContent = label;
    this.storyLine.textContent = line;
  }

  storyFade(black:number, ink:number):void {
    this.curtain.style.opacity = String(black);
    this.storyLine.style.opacity = this.storyLabel.style.opacity = String(ink);
  }

  loading(share: number, text: string): void {
    const pct = Math.round(clamp(share) * 100);
    this.bar.style.setProperty('--at', `${pct}%`);
    this.bar.setAttribute('aria-valuenow', `${pct}`);
    this.barText.textContent = text;
  }

  dot(active: boolean): void {
    if (active === this.dotOn) return;
    this.dotOn = active;
    this.dotEl.classList.toggle('near', active);
  }

  prompt(key: string | null, text = '', progress?: number): void {
    const id = key === null ? null : `${key}\n${text}`;
    if (id !== this.lastPrompt) {
      this.lastPrompt = id;
      this.promptEl.hidden = key === null;
      if (key !== null) {
        const cap = /^hold\s+(.+)$/i.exec(key);
        this.promptHold.hidden = !cap;
        this.promptKey.textContent = cap ? cap[1] : key;
        this.promptText.textContent = text;
      }
    }
    if (key === null) return;
    const p = progress === undefined ? -1 : Math.round(clamp(progress) * 200) / 200;
    if (p === this.lastProgress) return;
    this.lastProgress = p;
    this.promptBar.hidden = p < 0;
    this.promptBar.style.transform = `scaleX(${Math.max(0, p)})`;
  }

  /** Lines wait their turn, except an answer to something the player just did (`now`). A radio line it cuts off comes back after it. */
  caption(speaker: string | null, text: string, seconds: number, now = false): void {
    const same = (l: Line | null) => l?.text === text && l.speaker === speaker;
    if (same(this.line)) return;
    const queued = this.lines.findIndex(same);
    if (queued >= 0) { if (!now) return; this.lines.splice(queued, 1); }
    if (!now) this.lines.push({ speaker, text, seconds });
    else {
      if (this.line?.speaker) this.lines.unshift(this.line);
      this.lines.unshift({ speaker, text, seconds });
      if (this.step) clearTimeout(this.step.timer);
      this.step = null;
    }
    if (!this.step) this.nextLine();
  }

  warmth(value: number): void {
    const v = Number.isFinite(value) ? clamp(value) : 0;
    this.chill(Math.round(clamp((0.5 - v) / 0.5) * 250) / 250);
    const heat = Math.round(v * 200) / 200;
    if (heat === this.lastHeat) return;
    this.lastHeat = heat;
    this.heat.classList.toggle('on', heat < 0.45);
    this.heatBar.style.transform = `scaleX(${heat})`;
    this.heat.setAttribute('aria-valuenow', `${Math.round(heat * 100)}`);
  }

  carrying(items: string[], held = ''): void {
    this.carryEl.hidden = !items.length;
    this.carryEl.textContent = `Carrying ${items.join(', ')}` + (held ? `  ·  [Q] Drop${items.length > 1 ? ' '+held : ''}` : '');
  }

  private ending='';
  end(kind: 'won' | 'lost', lines: string[], title=''): void {
    this.ending=title;
    this.endHead.textContent = ENDINGS[kind];
    this.endText.replaceChildren(...lines.map(l => el('p', '', l)));
  }

  debug(text: string | null): void {
    if (text === this.lastDebug) return;
    this.lastDebug = text;
    this.debugEl.hidden = text === null;
    this.debugEl.textContent = text;
  }

  reset(): void {
    if (this.step) clearTimeout(this.step.timer);
    this.step = null;
    this.line = null;
    this.lines.length = 0;
    this.captionEl.classList.remove('on');
    this.prompt(null);
    this.dot(false);
    this.warmth(1);
    this.carrying([]);
  }

  // Captions

  private nextLine(): void {
    const line = this.line = this.lines.shift() ?? null;
    if (!line) return;
    this.wait(0, () => {
      this.captionEl.replaceChildren(...(line.speaker ? [el('strong', '', line.speaker), line.text] : [line.text]));
      this.captionEl.classList.toggle('note', !line.speaker);
      this.captionEl.classList.add('on');
      this.wait(Math.max(1, line.seconds) * 1000, () => {
        this.captionEl.classList.remove('on');
        this.wait(FADE, () => this.nextLine());
      });
    });
  }

  private wait(ms: number, run: () => void): void {
    this.step = { run, left: ms, since: 0, timer: 0 };
    if (this.screen === 'play') this.thaw();
  }

  private reading=false;
  fieldPause(value:boolean){
    this.reading=value;
    if(value)this.hold();else if(this.screen==='play')this.thaw();
  }

  private thaw(): void {
    if(this.reading)return;
    const s = this.step;
    if (!s || s.timer) return;
    s.since = performance.now();
    s.timer = window.setTimeout(() => { this.step = null; s.run(); }, s.left);
  }

  private hold(): void {
    const s = this.step;
    if (!s?.timer) return;
    clearTimeout(s.timer);
    s.timer = 0;
    s.left = Math.max(0, s.left - (performance.now() - s.since));
  }

  // Frost

  private chill(cold: number): void {
    if (cold === this.cold) return;
    this.cold = cold;
    this.frost.style.visibility = cold ? 'visible' : 'hidden';
    this.frost.style.opacity = `${cold ** 0.75}`;
    this.frost.style.transform = this.calm.matches ? 'none' : `scale(${1.4 - 0.4 * Math.sqrt(cold)})`;
  }

  // Menus

  private titleSettings(open: boolean): void {
    this.controlsButton.ariaExpanded = 'false';
    this.controlsButton.textContent = 'Controls';
    this.titleSide.hidden = !open;
    this.titleToggle.ariaExpanded = `${open}`;
    this.titleToggle.textContent = open ? 'Close settings' : 'Settings';
    if (open || this.titleSide.firstChild !== this.titleKeys) this.titleSide.replaceChildren(open ? this.form : this.titleKeys);
  }

  /** Both ways out of a run ask first, because either one loses it. */
  private ask(what: 'restart' | 'title' | null): void {
    const from = this.asking;
    this.asking = what;
    this.confirm.hidden = !what;
    this.restart.hidden = this.leave.hidden = !!what;
    if (what) {
      this.confirmText.textContent = what === 'restart' ? 'Restart from the cabin? Your checkpoint will be replaced.' : 'Return to the title? Continue restores your latest checkpoint.';
      this.confirmYes.textContent = what === 'restart' ? 'Restart' : 'Leave';
      this.confirm.querySelector<HTMLElement>('button:last-child')!.focus();
    } else if (from && this.screen === 'pause') (from === 'restart' ? this.restart : this.leave).focus();
  }

  private buildKeys(): HTMLElement {
    const list = el('ul', 'keys');
    list.ariaLabel = 'Controls';
    for (const [key, what] of [['WASD', 'Move'], ['Mouse', 'Look / orbit at rest'], ['Shift', 'Run · double-tap & hold to sprint'], ['Space', 'Jump · hold near rail or ledge to traverse'],
      ['Z / X / B','Pivot left / right / reverse'], ['Shift + Z / X / B','Sidestep left / right / backstep'],
      ['C', 'Crouch · hold to dive in deep water'], ['Space', 'Surface while swimming'], ['Hold G','Deliberate moves · G + C for low walk'], ['E', 'Use'], ['Q', 'Grab / drop'], ['F', 'Lantern'], ['V', 'Switch view'], ['M', 'Trail map'], ['1–3', 'Track relay'], ['R', 'Receiver'], ['H','Hide guide'], ['4', 'Rifle up / away'], ['Left mouse', 'Fire'], ['Right mouse', 'Aim'], ['R', 'Reload with the rifle up'], ['Esc', 'Pause']]) list.append(el('li', '', el('kbd', '', key), what));
    return list;
  }

  /** Every surface is made for one look, so a new one needs the page loaded again. */
  private noteLook(): void {
    const same = this.lookReload.hidden = this.picked === this.look;
    this.lookText.textContent = same ? '' : `${NAMES[this.picked]} appears after a reload.${this.screen === 'pause' ? ' That ends this run.' : ''}`;
  }

  private buildSettings(): HTMLElement {
    const s = this.settings;
    const save = () => {
      try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: keep them for this visit */ }
      this.on.change({ ...s });
    };

    const slider = (k: keyof typeof RANGE, name: string, step: number, show: (v: number) => string) => {
      const input = el('input'), out = el('output', '', show(s[k])), label = el('label', '', name);
      const [lo, hi] = RANGE[k];
      input.id = `ui-${k}`;
      input.type = 'range';
      input.min = `${lo}`;
      input.max = `${hi}`;
      input.step = `${step}`;
      input.value = `${s[k]}`;
      input.setAttribute('aria-valuetext', show(s[k]));
      label.htmlFor = input.id;
      out.htmlFor.add(input.id);
      input.addEventListener('input', () => {
        s[k] = input.valueAsNumber;
        out.textContent = show(s[k]);
        input.setAttribute('aria-valuetext', show(s[k]));
        save();
      });
      return el('div', 'field', label, out, el('div', 'range', input));
    };

    const choice = <V extends Quality | Look>(k: 'quality' | 'look', values: readonly V[], now: V, pick: (v: V) => void) => {
      const row = el('div', 'choice');
      for (const v of values) {
        const input = el('input');
        input.type = 'radio';
        input.name = `ui-${k}`;
        input.value = v;
        input.checked = now === v;
        input.addEventListener('change', () => { if (input.checked) pick(v); });
        row.append(el('label', '', input, el('span', '', NAMES[v])));
      }
      return row;
    };
    // Always present, so that screen readers notice when it fills
    this.lookText.id = 'ui-look-note';
    this.lookText.setAttribute('aria-live', 'polite');
    this.lookReload.setAttribute('aria-describedby', this.lookText.id);

    const bob = el('input', 'switch'), bobOut = el('span', 'state', s.bob ? 'On' : 'Off'), bobLabel = el('label', '', 'Head movement');
    bob.id = 'ui-bob';
    bob.type = 'checkbox';
    bob.setAttribute('role', 'switch');
    bob.checked = s.bob;
    bobLabel.htmlFor = bob.id;
    bobOut.setAttribute('aria-hidden', 'true');
    bob.addEventListener('change', () => { s.bob = bob.checked; bobOut.textContent = s.bob ? 'On' : 'Off'; save(); });

    return el('div', 'settings',
      slider('sensitivity', 'Mouse sensitivity', 0.05, v => v.toFixed(2)),
      slider('volume', 'Volume', 0.01, v => `${Math.round(v * 100)}%`),
      slider('fov', 'Field of view', 1, v => `${Math.round(v)}\u00b0`),
      el('fieldset', 'field', el('legend', '', 'Quality'), choice('quality', QUALITIES, s.quality, v => { s.quality = v; save(); })),
      el('div', 'field', bobLabel, el('div', 'toggle', bob, bobOut)),
      el('fieldset', 'field', el('legend', '', 'Look'), choice('look', LOOKS, this.look, v => { this.picked = s.look = v; save(); this.on.look(v); this.noteLook(); }),
        el('div', 'note-row', this.lookText, this.lookReload)));
  }
}

/** Window frost: ferns grow inwards from the edges side by side, and each stops where it meets another one's ice. */
function drawFrost(canvas: HTMLCanvasElement): void {
  const g = canvas.getContext('2d', { willReadFrequently: true });
  if (!g) return;
  const W = canvas.width, H = canvas.height, STEP = 2, CELL = 3, cols = Math.ceil(W / CELL);
  let seed = 7;
  const rnd = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  interface Tip { x: number; y: number; a: number; bend: number; life: number; age: number; level: number; id: number }
  const owner = new Uint16Array(cols * Math.ceil(H / CELL));
  let tips: Tip[] = [], id = 0;
  for (let at = 0; at < 2 * (W + H); at += 9 + rnd() * 24) {
    const [x, y, a] = at < W ? [at, 0, Math.PI / 2] : at < W + H ? [W - 1, at - W, Math.PI]
      : at < 2 * W + H ? [at - W - H, H - 1, -Math.PI / 2] : [0, at - 2 * W - H, 0];
    const life = 18 + 92 * rnd() ** 1.9;
    tips.push({ x, y, a: a + (rnd() - 0.5) * 1.8, bend: (rnd() - 0.5) * 0.045, life, age: 0, level: 0, id: ++id });
  }

  g.strokeStyle = '#eaf2f6';
  for (let age = 0; tips.length; age++) {
    const next: Tip[] = [], paths = [new Path2D(), new Path2D(), new Path2D()];
    for (const t of tips) {
      const x = t.x + Math.cos(t.a) * STEP, y = t.y + Math.sin(t.a) * STEP;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const c = ((y / CELL) | 0) * cols + ((x / CELL) | 0);
      if (owner[c] && owner[c] !== t.id) continue;
      owner[c] = t.id;
      paths[t.level].moveTo(t.x, t.y);
      paths[t.level].lineTo(x, y);
      t.x = x; t.y = y; t.a += t.bend + (rnd() - 0.5) * 0.12; t.age++;
      const left = t.life - t.age;
      if (left <= 0) continue;
      next.push(t);
      if (t.level < 2 && (t.level || t.age % 2 === 0)) for (const side of [-1, 1]) {
        const fork = !t.level && rnd() < 0.03; // now and then a barb grows into a fern of its own
        const life = fork ? left * 0.75 : t.level ? Math.min(4.5, left * 0.5) * rnd() : left * (0.15 + rnd() * 0.4);
        if (life > 1) next.push({ x, y, a: t.a + side * (0.85 + rnd() * 0.25), bend: -side * 0.014, life, age: 0, level: fork ? 0 : t.level + 1, id: t.id });
      }
    }
    paths.forEach((p, level) => {
      g.lineWidth = [0.7 + 0.9 * 0.96 ** age, 0.7, 0.5][level];
      g.globalAlpha = [0.75, 0.55, 0.4][level] * (0.75 + rnd() * 0.25);
      g.stroke(p);
    });
    tips = next;
  }

  // Milky ice behind the ferns, and a ragged limit that keeps the middle clear.
  const N = 64, grid = Float32Array.from({ length: N * N }, rnd);
  const noise = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, s = u * u * (3 - 2 * u), r = v * v * (3 - 2 * v);
    const n = (a: number, b: number) => grid[(b & (N - 1)) * N + (a & (N - 1))];
    return (n(i, j) * (1 - s) + n(i + 1, j) * s) * (1 - r) + (n(i, j + 1) * (1 - s) + n(i + 1, j + 1) * s) * r;
  };
  const img = g.getImageData(0, 0, W, H), d = img.data;
  for (let y = 0, p = 0; y < H; y++) for (let x = 0; x < W; x++, p += 4) {
    const ex = Math.min(x, W - 1 - x) + 1, ey = Math.min(y, H - 1 - y) + 1;
    const n = noise(x / 46, y / 46) * 0.65 + noise(x / 15, y / 15) * 0.35;
    const edge = (ex * ey) / Math.hypot(ex, ey) / (0.55 + n * 0.9); // the corners freeze deepest
    const ice = clamp(1 - edge / 95) ** 1.7 * (0.72 + 0.28 * noise(x / 3, y / 3));
    const keep = clamp((190 - edge) / 120);
    const fern = (d[p + 3] / 255) * keep * (0.45 + 0.75 * noise(x / 7, y / 7)), a = fern + ice * (1 - fern), lit = a ? fern / a : 0;
    d[p] = 200 + 36 * lit; d[p + 1] = 214 + 29 * lit; d[p + 2] = 224 + 23 * lit; d[p + 3] = a * 255;
  }
  g.putImageData(img, 0, 0);
}
