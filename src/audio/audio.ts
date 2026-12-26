/** Everything heard in the game, made from filtered noise with the Web Audio API. No samples. */

export type Surface = 'gravel' | 'grass' | 'wood' | 'rock' | 'water';
export type Cue = 'click' | 'doorOpen' | 'doorClose' | 'pickup' | 'fuse' | 'lever' | 'pour' | 'pull' | 'engineStart' | 'plug' | 'match' | 'drink' | 'static' | 'whistle' | 'lantern' | 'paper' | 'lid' | 'land'
  | 'shot' | 'shotFar' | 'shotHeavy' | 'boltOpen' | 'boltClose' | 'round' | 'dry' | 'ricochet' | 'impact' | 'glass' | 'hurt' | 'body' | 'swing' | 'whistle1' | 'phone' | 'train' | 'horn' | 'bell' | 'carStart' | 'shutter' | 'ignite' | 'blackout';
export interface P3 { x: number; y: number; z: number }
export interface Listening {
  underwater?:boolean; score?:number;
  eye: P3; yaw: number; pitch: number;
  wind: number; rain: number; indoors: number; cold: number; exertion: number;
  fires: (P3 & { level: number })[];
  stream: P3;
  generator: P3 & { level: number };
  relays: (P3 & { level: number })[];
  crank: number; crankAt: P3;
}

const MAX_VOICES = 96;
const TICK = 0.045; // the slow layers are steered about 20 times a second
const AHEAD = 0.1; // rhythmic sounds are scheduled this far in advance

const clamp01 = (v: number): number => (v > 0 ? Math.min(v, 1) : 0); // NaN becomes 0
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smooth = (a: number, b: number, v: number): number => { const t = clamp01((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const rand = (a: number, b: number): number => a + Math.random() * (b - a);
const chance = (p: number): boolean => Math.random() < p;

// ---------------------------------------------------------------- buffers

function normalise(buf: AudioBuffer, rms: number): AudioBuffer {
  let sum = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) for (const v of buf.getChannelData(c)) sum += v * v;
  const k = rms / Math.sqrt(sum / (buf.length * buf.numberOfChannels) || 1);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) d[i] *= k; }
  return buf;
}

function noise(ctx: BaseAudioContext, seconds: number, channels: number, colour: 'white' | 'pink' | 'brown'): AudioBuffer {
  const n = Math.floor(ctx.sampleRate * seconds), fade = Math.floor(ctx.sampleRate * 0.25);
  const buf = ctx.createBuffer(channels, n, ctx.sampleRate), raw = new Float32Array(n + fade);
  for (let c = 0; c < channels; c++) {
    let a = 0, b = 0, d = 0;
    for (let i = 0; i < raw.length; i++) {
      const w = Math.random() * 2 - 1;
      if (colour === 'pink') {
        a = 0.99765 * a + w * 0.099046; b = 0.963 * b + w * 0.2965164; d = 0.57 * d + w * 1.0526913;
        raw[i] = a + b + d + w * 0.1848;
      } else if (colour === 'brown') raw[i] = a = a * 0.997 + w * 0.07;
      else raw[i] = w;
    }
    const out = buf.getChannelData(c);
    out.set(raw.subarray(0, n));
    // The extra tail is folded over the head, so the loop has no seam
    for (let i = 0; i < fade; i++) out[i] = raw[i] * Math.sqrt(i / fade) + raw[n + i] * Math.sqrt(1 - i / fade);
  }
  return normalise(buf, 0.25);
}

/** Adds one damped tick, wrapping past the end so loops stay seamless. */
function tick(d: Float32Array, rate: number, at: number, f: number, decay: number, amp: number, noisy: number): void {
  const start = Math.floor(at * rate), n = Math.floor(decay * 7 * rate), w = (2 * Math.PI * f) / rate;
  for (let i = 0; i < n; i++) {
    const v = lerp(Math.sin(i * w), Math.random() * 2 - 1, noisy) * Math.min(1, i / 12);
    d[(start + i) % d.length] += amp * v * Math.exp(-i / (decay * rate));
  }
}

function sprinkle(ctx: BaseAudioContext, seconds: number, channels: number, rms: number, fill: (d: Float32Array, rate: number) => void): AudioBuffer {
  const buf = ctx.createBuffer(channels, Math.floor(seconds * ctx.sampleRate), ctx.sampleRate);
  for (let c = 0; c < channels; c++) fill(buf.getChannelData(c), ctx.sampleRate);
  return normalise(buf, rms);
}

const makeDrops = (ctx: BaseAudioContext): AudioBuffer => sprinkle(ctx, 6, 2, 0.12, (d, rate) => {
  for (let i = 0; i < 6 * 210; i++) tick(d, rate, rand(0, 6), rand(1500, 6200), rand(0.0006, 0.0032), 0.08 + 0.6 * Math.random() ** 3, rand(0.3, 0.9));
});

const makeCrackle = (ctx: BaseAudioContext): AudioBuffer => sprinkle(ctx, 11, 1, 0.045, (d, rate) => {
  for (let at = 0; at < 11; at += -Math.log(1 - Math.random()) * 0.24) { // clusters with silence between
    const n = chance(0.3) ? Math.floor(rand(3, 11)) : 1;
    for (let k = 0; k < n; k++) tick(d, rate, at + k * rand(0.004, 0.028), rand(700, 4200), rand(0.0005, 0.004), 0.06 + 0.6 * Math.random() ** 4, 0.75);
  }
});

/** A small four-stroke: every firing has its own timing and strength. */
const makeMotor = (ctx: BaseAudioContext): AudioBuffer => sprinkle(ctx, 4, 1, 0.22, (d, rate) => {
  const fires = 88, gap = 4 / fires;
  for (let k = 0; k < fires; k++) {
    const at = (k + rand(0, 0.09)) * gap, amp = chance(0.05) ? 0.35 : rand(0.75, 1);
    tick(d, rate, at, rand(56, 64), 0.018, amp, 0);
    tick(d, rate, at, rand(125, 150), 0.009, amp * 0.5, 0.15);
    tick(d, rate, at + 0.002, 900, 0.006, amp * 0.34, 1);
    tick(d, rate, at + gap * 0.52, rand(1900, 2500), 0.0016, 0.1, 0.5); // valve gear
  }
});

function impulse(ctx: BaseAudioContext, seconds: number, decay: number, dampAtEnd: number, lumps: number): AudioBuffer {
  const rate = ctx.sampleRate, n = Math.floor(seconds * rate), buf = ctx.createBuffer(2, n, rate);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c), bumps = Array.from({ length: lumps + 2 }, () => rand(0.25, 1.3));
    let y = 0;
    for (let i = 0; i < n; i++) {
      const t = i / n, p = t * lumps, k = Math.floor(p);
      y += (Math.random() * 2 - 1 - y) * lerp(0.75, dampAtEnd, Math.sqrt(t)); // the tail gets duller
      d[i] = y * Math.exp(-i / rate / decay) * lerp(bumps[k], bumps[k + 1], p - k) * Math.min(1, i / 60);
    }
  }
  return buf;
}

// ---------------------------------------------------------------- helpers

/** An AudioParam that is only touched when its target has really changed. */
class Knob {
  private last = NaN;
  private readonly p: AudioParam;
  private readonly tau: number;
  private readonly rel: number;
  private readonly abs: number;
  constructor(p: AudioParam, tau: number, rel = 0.004, abs = 0) { this.p = p; this.tau = tau; this.rel = rel; this.abs = abs; }
  to(v: number, t: number): void {
    if (!Number.isFinite(v) || Math.abs(v - this.last) <= this.abs + this.rel * Math.abs(this.last)) return;
    this.last = v;
    this.p.setTargetAtTime(v, t, this.tau);
  }
}

/** A place that makes sound. `room` spots are muffled one by one, so a stove beside you stays clear while indoors. */
class Spot {
  readonly in: GainNode;
  readonly level: Knob;
  private readonly pan: PannerNode;
  private readonly air: BiquadFilterNode;
  private readonly tone: Knob;
  private readonly px?: Knob;
  private readonly py?: Knob;
  private readonly pz?: Knob;
  private readonly room: boolean;

  constructor(ctx: AudioContext, out: AudioNode, model: PanningModelType, ref: number, rolloff: number, room: boolean, gain = 0) {
    this.room = room;
    this.in = ctx.createGain();
    this.in.channelCount = 1; this.in.channelCountMode = 'explicit';
    this.in.gain.value = gain;
    this.level = new Knob(this.in.gain, 0.12);
    this.air = ctx.createBiquadFilter();
    this.air.type = 'lowpass'; this.air.frequency.value = 12000;
    this.tone = new Knob(this.air.frequency, 0.12, 0.01);
    this.pan = ctx.createPanner();
    this.pan.panningModel = model; this.pan.distanceModel = 'inverse';
    this.pan.refDistance = ref; this.pan.rolloffFactor = rolloff; this.pan.maxDistance = 10000;
    if (this.pan.positionX) {
      this.px = new Knob(this.pan.positionX, 0.08, 0, 0.01);
      this.py = new Knob(this.pan.positionY, 0.08, 0, 0.01);
      this.pz = new Knob(this.pan.positionZ, 0.08, 0, 0.01);
    }
    this.in.connect(this.air).connect(this.pan).connect(out);
  }

  private cutoff(p: P3, eye: P3, indoors: number): number {
    const d = Math.hypot(p.x - eye.x, p.y - eye.y, p.z - eye.z);
    const shut = this.room ? indoors * smooth(5, 9, d) : 0;
    return Math.max(150, (17000 / (1 + d / 45)) * 0.04 ** shut);
  }

  place(p: P3, eye: P3, indoors: number, t: number): void {
    this.tone.to(this.cutoff(p, eye, indoors), t);
    if (this.px) { this.px.to(p.x, t); this.py?.to(p.y, t); this.pz?.to(p.z, t); } else this.pan.setPosition(p.x, p.y, p.z);
  }

  /** Moves at once, for one-shots. */
  jump(p: P3, eye: P3, indoors: number, t: number): void {
    const f = this.cutoff(p, eye, indoors);
    if (!Number.isFinite(f)) return;
    this.air.frequency.setValueAtTime(f, t);
    if (this.pan.positionX) {
      this.pan.positionX.setValueAtTime(p.x, t); this.pan.positionY.setValueAtTime(p.y, t); this.pan.positionZ.setValueAtTime(p.z, t);
    } else this.pan.setPosition(p.x, p.y, p.z);
  }
}

/** Gain that keeps a band of white noise about equally loud whatever its width. */
function makeup(type: BiquadFilterType, f: number, q: number): number {
  const width = type === 'bandpass' ? (f / q) * 1.57 : type === 'lowpass' ? f * 1.1 : 24000;
  return Math.min(14, Math.max(1, Math.sqrt(24000 / width)));
}

// ---------------------------------------------------------------- engine

class Engine {
  readonly ctx: AudioContext;
  private readonly volume: GainNode;
  private readonly mix: GainNode;
  private readonly outside: GainNode;
  private readonly near: GainNode;
  private readonly hands: GainNode;
  private readonly radio: BiquadFilterNode;
  private readonly sky: StereoPannerNode[];
  private readonly feet: StereoPannerNode[];
  private readonly pool: Spot[];

  private readonly white: AudioBuffer;
  private readonly pink: AudioBuffer;
  private readonly brown: AudioBuffer;

  private readonly outTone: Knob;
  private readonly outGain: Knob;
  private readonly roomSend: Knob;
  private readonly ears?: Knob[];

  private readonly windLow: Knob;
  private readonly windMid: Knob;
  private readonly windMidTone: Knob;
  private readonly windHigh: Knob;
  private readonly whistle: Knob;
  private readonly whistleTone: Knob;
  private readonly trees: Knob;
  private readonly treesTone: Knob;
  private readonly rainHiss: Knob;
  private readonly rainBody: Knob;
  private readonly rainDrops: Knob;
  private readonly roofDrops: Knob;
  private readonly roofDrum: Knob;

  private readonly stream: Spot;
  private readonly gurgle: Knob;
  private readonly gurgleTone: Knob;
  private readonly fires: Spot[];
  private readonly flames: Knob[] = [];
  private readonly motor: Spot;
  private readonly motorRate: Knob;
  private readonly motorSaw: Knob;
  private readonly relays: Spot[];
  private readonly fizz: Knob;
  private readonly crank: Spot;
  private readonly whir: Knob;

  private readonly live = new Map<AudioScheduledSourceNode, AudioNode>();
  private readonly holding: AudioScheduledSourceNode[] = [];
  private readonly eye: P3 = { x: 0, y: 0, z: 0 };
  private readonly spare: P3 = { x: 0, y: 0, z: 0 };
  private indoors = 0;
  private readonly submerged:Knob;
  private scoreMode=0;
  private nextBar=0;
  private bar=0;
  private readonly music:GainNode;
  private readonly echoes:Knob;

  // Original, slowly voiced chords with a breath-like attack and detuned partials.
  private underscore(t:number,mode:number){
    if(mode!==this.scoreMode){
      this.scoreMode=mode;this.bar=0;this.nextBar=t+.3;
      this.music.gain.setTargetAtTime([0,.74,.62,.77,.55,.35][mode],t,.65);
    }
    if(!mode||t<this.nextBar)return;
    const tension=mode===2, resolution=mode===3;
    const span=tension?3.2:6.8;
    const root=(resolution?[41,36,43,38]:tension?[38,39,38,33]:[38,34,41,36])[this.bar++%4];
    const notes=[root,root+7,root+12,root+(resolution?16:mode===4?19:14)];
    notes.forEach((note,i)=>{
      const start=t+i*(tension?.054:.34);
      const env=this.gain(0),f=440*2**((note-69)/12);
      env.connect(this.music);
      env.gain.setValueAtTime(0,start);
      env.gain.linearRampToValueAtTime(.054/(1+i*.45),start+span*.31);
      env.gain.exponentialRampToValueAtTime(.0001,start+span*1.42);
      for(const cents of [-4,4]){
        const tone=this.ctx.createOscillator();
        tone.frequency.value=f;tone.detune.value=cents;
        const amp=this.gain(.6);
        tone.connect(amp).connect(env);tone.start(start);
        this.track(tone,amp,start+span*1.45);
      }
    });
    this.nextBar=t+span;
  }
  private wait = 0;
  private gust = 0.3;
  private gustTo = 0.4;
  private gustLeft = 0;
  private flutter = 0.5;
  private leaf = 0.3;
  private wander = 0.5;
  private rev = 0;
  private foot = 0;
  private turn = 0;
  private tooth = 0;
  private nextTooth = 0;
  private nextBreath = 0;
  private nextBeat = 0;
  private nextCreak = 0;
  private talkUntil = 0;
  private nextWord = 0;
  private phrase = 0;

  constructor(ctx: AudioContext) {
    this.ctx = ctx;
    this.white = noise(ctx, 4, 1, 'white');
    this.pink = noise(ctx, 7, 2, 'pink');
    this.brown = noise(ctx, 9, 2, 'brown');
    const drops = makeDrops(ctx), crackle = makeCrackle(ctx);

    // mix -> compressor -> soft ceiling -> volume, so turning the volume down does not change the balance
    this.mix = this.gain(0);
    const squeeze = ctx.createDynamicsCompressor();
    squeeze.threshold.value = -18; squeeze.knee.value = 14; squeeze.ratio.value = 4; squeeze.attack.value = 0.005; squeeze.release.value = 0.28;
    const trim = this.gain(0.56), ceiling = ctx.createWaveShaper(), curve = new Float32Array(1025);
    for (let i = 0; i < curve.length; i++) {
      const x = i / 512 - 1, a = Math.abs(x);
      curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.25 * Math.tanh((a - 0.7) / 0.25));
    }
    ceiling.curve = curve;
    this.volume = this.gain(0);
    const depthFilter=this.filter('lowpass',19000,.6);
    this.submerged=new Knob(depthFilter.frequency,.1);
    this.music=this.gain(0);
    this.music.connect(this.mix);
    this.mix.connect(depthFilter).connect(squeeze).connect(trim).connect(ceiling).connect(this.volume).connect(ctx.destination);
    this.mix.gain.setTargetAtTime(1, ctx.currentTime, 0.3);

    this.outside = this.gain(1);
    const wall = this.filter('lowpass', 19000, 0.2), outGain = this.gain(1);
    this.outside.connect(wall).connect(outGain).connect(this.mix);
    this.outTone = new Knob(wall.frequency, 0.18, 0.01);
    this.outGain = new Knob(outGain.gain, 0.18);

    this.near = this.gain(1);
    this.hands = this.gain(1.5);
    this.hands.connect(this.near);
    const send = this.gain(0), room = ctx.createConvolver();
    room.buffer = impulse(ctx, 0.55, 0.1, 0.12, 7);
    this.near.connect(this.mix);
    this.near.connect(send).connect(room).connect(this.mix);
    this.roomSend = new Knob(send.gain, 0.2);

    const valley = ctx.createConvolver();
    valley.buffer = impulse(ctx, 3.4, 0.95, 0.03, 13);
    const valleySend = this.gain(1.1);
    const trailSend=this.gain(0);
    this.near.connect(trailSend).connect(valleySend);
    this.echoes=new Knob(trailSend.gain,.23);
    this.music.connect(room);
    valleySend.connect(valley).connect(this.outside);
    this.sky = [-0.4, 0.4].map((p) => this.pan(p, this.outside));
    for (const s of this.sky) s.connect(valleySend);
    this.feet = [-0.13, 0.13].map((p) => this.pan(p, this.near));

    this.radio = this.filter('highpass', 380, 0.5);
    this.radio.connect(this.filter('lowpass', 3100, 1)).connect(this.near);

    const l = ctx.listener;
    if (l.positionX) {
      this.ears = [l.positionX, l.positionY, l.positionZ].map((p) => new Knob(p, 0.02, 0, 0.003))
        .concat([l.forwardX, l.forwardY, l.forwardZ, l.upX, l.upY, l.upZ].map((p) => new Knob(p, 0.02, 0, 0.001)));
    }

    // Weather
    const midTone = this.filter('bandpass', 380, 0.6), thin = this.filter('bandpass', 1100, 26), leafTone = this.filter('bandpass', 3000, 0.45);
    this.windLow = this.layer(this.outside, this.brown, 0.3, 0.8, this.filter('lowpass', 150, 0.4));
    this.windMid = this.layer(this.outside, this.pink, 0.25, 0.9, midTone);
    this.windHigh = this.layer(this.outside, this.pink, 0.2, 1.1, this.filter('bandpass', 1300, 0.7));
    this.whistle = this.layer(this.outside, this.white, 0.35, 1, thin);
    this.trees = this.layer(this.outside, this.pink, 0.3, 1.04, this.filter('highpass', 900, 0.3), leafTone);
    this.windMidTone = new Knob(midTone.frequency, 0.4);
    this.whistleTone = new Knob(thin.frequency, 0.5);
    this.treesTone = new Knob(leafTone.frequency, 0.4);
    this.rainHiss = this.layer(this.outside, this.pink, 0.5, 1.13, this.filter('highpass', 2200, 0.3));
    this.rainBody = this.layer(this.outside, this.pink, 0.5, 0.95, this.filter('bandpass', 620, 0.5));
    this.rainDrops = this.layer(this.outside, drops, 0.5, 1);
    // Same drops, slowed and boxed in, become fat taps on the iron roof
    this.roofDrops = this.layer(this.near, drops, 0.4, 0.42, this.filter('peaking', 640, 2.2, 9), this.filter('lowpass', 2300, 0.4));
    this.roofDrum = this.layer(this.near, this.pink, 0.4, 0.8, this.filter('bandpass', 230, 0.9));

    // Places
    this.stream = new Spot(ctx, this.outside, 'HRTF', 5, 1.25, false);
    const g = this.filter('bandpass', 420, 2.6);
    this.layer(this.stream.in, this.pink, 0.1, 1, this.filter('bandpass', 1500, 0.5)).to(0.5, 0);
    this.layer(this.stream.in, drops, 0.1, 0.55).to(0.32, 0);
    this.gurgle = this.layer(this.stream.in, this.pink, 0.13, 0.9, g);
    this.gurgleTone = new Knob(g.frequency, 0.16);

    this.fires = [0, 1].map((i) => {
      const s = new Spot(ctx, this.near, 'HRTF', 1.6, 1.5, true);
      this.flames.push(this.layer(s.in, this.brown, 0.09, 1 + i * 0.07, this.filter('lowpass', 240, 0.5)));
      this.layer(s.in, this.pink, 0.1, 1, this.filter('bandpass', 1100, 0.5)).to(0.07, 0);
      this.layer(s.in, crackle, 0.1, 0.93 + i * 0.13).to(0.62, 0);
      return s;
    });

    this.motor = new Spot(ctx, this.outside, 'HRTF', 3.5, 1.15, false);
    const thumps = this.loop(makeMotor(ctx), 0.4), saw = ctx.createOscillator(), sawLevel = this.gain(0.1);
    thumps.connect(this.motor.in);
    saw.type = 'sawtooth'; saw.frequency.value = 20; saw.start();
    saw.connect(this.filter('lowpass', 260, 1)).connect(sawLevel).connect(this.motor.in);
    this.layer(this.motor.in, this.pink, 0.1, 1, this.filter('bandpass', 850, 0.7)).to(0.22, 0);
    this.motorRate = new Knob(thumps.playbackRate, 0.08);
    this.motorSaw = new Knob(saw.frequency, 0.08);

    const hum = this.gain(1), coil = ctx.createOscillator(), coilTone = this.filter('lowpass', 330, 2), coilLevel = this.gain(0.35);
    coil.type = 'sawtooth'; coil.frequency.value = 100; coil.start(); // a transformer on 50 Hz mains
    coil.connect(coilTone).connect(coilLevel).connect(hum);
    this.fizz = this.layer(hum, this.white, 0.05, 1, this.filter('bandpass', 3400, 1.2));
    this.relays = [0, 1, 2].map(() => {
      const s = new Spot(ctx, this.outside, 'equalpower', 1.4, 1.6, false);
      hum.connect(s.in);
      return s;
    });

    this.crank = new Spot(ctx, this.near, 'HRTF', 1.6, 1.3, true, 2);
    this.whir = this.layer(this.crank.in, this.pink, 0.08, 0.8, this.filter('bandpass', 520, 1.4));
    this.pool = Array.from({ length: 8 }, () => new Spot(ctx, this.near, 'HRTF', 1.8, 1.2, true, 1.5));
  }

  // -------------------------------------------------------------- building blocks

  private gain(v: number): GainNode { const g = this.ctx.createGain(); g.gain.value = v; return g; }

  private filter(type: BiquadFilterType, f: number, q: number, db = 0): BiquadFilterNode {
    const b = this.ctx.createBiquadFilter();
    b.type = type; b.frequency.value = f; b.Q.value = q; b.gain.value = db;
    return b;
  }

  private pan(p: number, out: AudioNode): StereoPannerNode {
    const n = this.ctx.createStereoPanner();
    n.pan.value = p; n.connect(out);
    return n;
  }

  private loop(buf: AudioBuffer, rate: number): AudioBufferSourceNode {
    const s = this.ctx.createBufferSource();
    s.buffer = buf; s.loop = true; s.playbackRate.value = rate;
    s.start(0, rand(0, buf.duration)); // a random offset, so layers that share a buffer do not line up
    return s;
  }

  /** A sustained layer, silent until its knob is turned. */
  private layer(out: AudioNode, buf: AudioBuffer, tau: number, rate: number, ...filters: BiquadFilterNode[]): Knob {
    let node: AudioNode = this.loop(buf, rate);
    for (const f of filters) node = node.connect(f);
    const g = this.gain(0);
    node.connect(g).connect(out);
    return new Knob(g.gain, tau);
  }

  private readonly ended = (e: Event): void => {
    const src = e.target as AudioScheduledSourceNode;
    src.disconnect();
    this.live.get(src)?.disconnect();
    this.live.delete(src);
  };

  private track(src: AudioScheduledSourceNode, tail: AudioNode, end: number): void {
    this.live.set(src, tail);
    src.onended = this.ended;
    src.stop(end);
  }

  /** Noise through one filter. Returns the gain to shape, or null when too much is already playing. */
  private voice(out: AudioNode, t: number, end: number, type: BiquadFilterType, f0: number, f1: number, q: number, buf = this.white): AudioParam | null {
    if (this.live.size >= MAX_VOICES) return null;
    const src = this.ctx.createBufferSource(), f = this.filter(type, f0, q), g = this.gain(0);
    src.buffer = buf; src.loop = true; src.playbackRate.value = rand(0.9, 1.12);
    if (f1 !== f0) { f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, end); }
    src.connect(f).connect(g).connect(out);
    src.start(t, rand(0, buf.duration));
    this.track(src, g, end + 0.01);
    return g.gain;
  }

  /** One soft-edged grain of noise. `decay` is the time to fall by 60 dB. */
  private burst(out: AudioNode, t: number, type: BiquadFilterType, f0: number, f1: number, q: number, peak: number, attack: number, decay: number, hold = 0): void {
    if (!(peak > 0.0005)) return;
    const top = t + attack + hold, level = peak * makeup(type, Math.sqrt(f0 * f1), q);
    const g = this.voice(out, t, top + decay, type, f0, f1, q);
    if (!g) return;
    g.setValueAtTime(0, t);
    g.linearRampToValueAtTime(level, t + attack);
    if (hold > 0) g.linearRampToValueAtTime(level * 0.85, top);
    g.exponentialRampToValueAtTime(level * 0.001, top + decay);
  }

  /** Noise whose strength jumps about: scraping, tearing, static, shivering. */
  private rough(out: AudioNode, t: number, dur: number, type: BiquadFilterType, f0: number, f1: number, q: number, peak: number, rate: number, floor = 0.1): void {
    const level = peak * makeup(type, Math.sqrt(f0 * f1), q);
    const g = this.voice(out, t, t + dur, type, f0, f1, q);
    if (!g) return;
    g.setValueAtTime(0, t);
    const n = Math.max(2, Math.round(dur * rate));
    for (let i = 1; i < n; i++) g.linearRampToValueAtTime(level * lerp(floor, 1, Math.random()) * Math.sin((Math.PI * i) / n) ** 0.5, t + ((i + rand(-0.3, 0.3)) / n) * dur);
    g.linearRampToValueAtTime(0, t + dur);
  }

  /** A tiny knock heard through a resonance: metal, ceramic and wood. */
  private ring(out: AudioNode, t: number, f: number, q: number, peak: number): void {
    if (this.live.size >= MAX_VOICES || !(peak > 0.0005)) return;
    const src = this.ctx.createBufferSource(), hit = this.gain(0), body = this.filter('bandpass', f, q), g = this.gain(peak * Math.min(60, (q * 640) / f));
    src.buffer = this.white; src.loop = true;
    hit.gain.setValueAtTime(0, t);
    hit.gain.linearRampToValueAtTime(1, t + 0.0006);
    hit.gain.linearRampToValueAtTime(0, t + 0.0045);
    src.connect(hit).connect(body).connect(g).connect(out);
    src.start(t, rand(0, 3.9));
    this.track(src, g, t + 0.02 + (2.3 * q) / f); // the filter must be left to ring out
  }

  /** Weight: a very low, falling pulse. */
  private thump(out: AudioNode, t: number, f0: number, f1: number, peak: number, decay: number): void {
    if (this.live.size >= MAX_VOICES || !(peak > 0.0005)) return;
    const o = this.ctx.createOscillator(), g = this.gain(0);
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(f1, t + decay * 0.6);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(peak, t + 0.006);
    g.gain.exponentialRampToValueAtTime(peak * 0.001, t + decay);
    o.connect(g).connect(out);
    o.start(t);
    this.track(o, g, t + decay + 0.01);
  }

  /** Wood or a hinge sticking and slipping: slow irregular pulses through two resonances. */
  private creak(out: AudioNode, t: number, dur: number, peak: number, pitch: number): void {
    if (this.live.size >= MAX_VOICES) return;
    const o = this.ctx.createOscillator(), a = this.filter('bandpass', pitch, 9), b = this.filter('bandpass', pitch * rand(1.9, 2.5), 13), g = this.gain(0);
    const n = Math.max(4, Math.round(dur * 13)), from = rand(24, 48), to = from * rand(0.6, 1.9);
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(from, t);
    g.gain.setValueAtTime(0, t);
    for (let i = 1; i <= n; i++) {
      const k = i / n, at = t + k * dur;
      o.frequency.linearRampToValueAtTime(lerp(from, to, k) * rand(0.8, 1.22), at);
      g.gain.linearRampToValueAtTime(i === n ? 0 : peak * 5 * rand(0.2, 1) * Math.sin(Math.PI * k) ** 0.7, at);
    }
    o.connect(a).connect(g);
    o.connect(b).connect(g);
    g.connect(out);
    o.start(t);
    this.track(o, g, t + dur + 0.02);
  }

  private at(p?: P3): AudioNode {
    if (!p) return this.hands;
    const s = this.pool[this.turn = (this.turn + 1) % this.pool.length];
    s.jump(p, this.eye, this.indoors, this.ctx.currentTime);
    return s.in;
  }

  // -------------------------------------------------------------- every frame

  update(dt: number, s: Listening): void {
    if (this.ctx.state !== 'running') return;
    const t = this.ctx.currentTime;
    this.listen(s, t);
    this.wait += clamp01(dt);
    if (this.wait < TICK) return;
    const h = Math.min(this.wait, 0.25);
    this.wait = 0;
    this.underscore(t,s.score??0);
    this.submerged.to(s.underwater?490:19000,t);
    this.echoes.to((1-this.indoors)*(s.score===4?.22:.095),t);
    this.weather(h, t, s);
    this.places(h, t, s);
    this.body(t, s);
    this.talk(t);
  }

  private listen(s: Listening, t: number): void {
    const { x, y, z } = s.eye, sy = Math.sin(s.yaw), cy = Math.cos(s.yaw), sp = Math.sin(s.pitch), cp = Math.cos(s.pitch);
    if (!Number.isFinite(x + y + z + sy + sp)) return;
    this.eye.x = x; this.eye.y = y; this.eye.z = z;
    this.indoors = clamp01(s.indoors);
    const e = this.ears;
    if (e) {
      e[0].to(x, t); e[1].to(y, t); e[2].to(z, t);
      e[3].to(-sy * cp, t); e[4].to(sp, t); e[5].to(-cy * cp, t);
      e[6].to(sy * sp, t); e[7].to(cp, t); e[8].to(cy * sp, t);
    } else {
      this.ctx.listener.setPosition(x, y, z);
      this.ctx.listener.setOrientation(-sy * cp, sp, -cy * cp, sy * sp, cp, cy * sp);
    }
  }

  private weather(h: number, t: number, s: Listening): void {
    const wind = clamp01(s.wind), rain = clamp01(s.rain), inside = this.indoors;
    // Gusts arrive faster than they fade
    this.gustLeft -= h;
    if (this.gustLeft <= 0) { this.gustTo = Math.random() ** 1.3; this.gustLeft = rand(1.3, 7) / (0.7 + wind); }
    this.gust += (this.gustTo - this.gust) * Math.min(1, h / (this.gustTo > this.gust ? 0.8 : 2.1));
    this.flutter += (Math.random() - this.flutter) * Math.min(1, h * 3.2);
    this.leaf += (this.gust - this.leaf) * Math.min(1, h / 0.7); // branches lag behind the air
    this.wander = clamp01(this.wander + rand(-0.6, 0.6) * h);

    const w = wind * (0.34 + 0.82 * this.gust + 0.12 * this.flutter), leaves = wind * (0.32 + 0.88 * this.leaf);
    this.windLow.to(0.02 + 0.62 * w ** 1.7, t);
    this.windMid.to(0.035 + 1.05 * w ** 1.6, t);
    this.windMidTone.to(260 + 420 * w + 90 * this.flutter, t);
    this.windHigh.to(0.012 + 0.5 * w * w * (0.7 + 0.6 * this.flutter), t);
    this.whistle.to(0.34 * smooth(0.5, 1.05, w) * (0.3 + this.flutter), t);
    this.whistleTone.to(620 + 520 * w + 460 * this.wander, t);
    this.trees.to(0.03 + 0.62 * leaves ** 1.35, t);
    this.treesTone.to(2300 + 1500 * leaves, t);

    this.rainHiss.to(0.62 * rain ** 1.7 * (0.85 + 0.3 * this.leaf), t);
    this.rainBody.to(0.34 * rain ** 2, t);
    this.rainDrops.to(0.55 * rain ** 0.75, t);
    this.roofDrops.to(0.85 * rain ** 0.8 * inside, t);
    this.roofDrum.to(0.7 * rain ** 1.6 * inside * (0.85 + 0.3 * this.gust), t);

    this.outTone.to(19000 * (460 / 19000) ** inside, t);
    this.outGain.to(lerp(1, 0.6, inside), t);
    this.roomSend.to(1.5 * inside, t);

    // The cabin works in the wind: more often and harder as it rises
    if (inside > 0.5 && t > this.nextCreak) {
      if (this.nextCreak > 0 && wind > 0.08) {
        const a = rand(0, Math.PI * 2), p = this.spare;
        p.x = this.eye.x + Math.cos(a) * rand(1.8, 3.4); p.z = this.eye.z + Math.sin(a) * rand(1.8, 3.4); p.y = this.eye.y + rand(-0.4, 1.6);
        const out = this.at(p), hard = 0.05 + 0.16 * w;
        this.creak(out, t, rand(0.25, 1.1), hard, rand(240, 620));
        if (chance(0.3)) { this.ring(out, t + rand(0.05, 0.5), rand(170, 330), 7, hard * 1.6); this.burst(out, t, 'lowpass', 160, 90, 0.7, hard, 0.004, 0.16); }
      }
      this.nextCreak = t + rand(3, 15) / (0.35 + 1.5 * wind);
    }
  }

  private places(h: number, t: number, s: Listening): void {
    const eye = this.eye, inside = this.indoors;
    this.stream.place(s.stream, eye, inside, t);
    this.stream.level.to(0.7 + 0.4 * clamp01(s.rain), t);
    this.gurgle.to(rand(0.35, 1.5), t);
    this.gurgleTone.to(rand(300, 640), t);

    for (let i = 0; i < this.fires.length; i++) {
      const spot = this.fires[i], f = s.fires[i], level = f ? clamp01(f.level) : 0;
      spot.level.to(level ** 0.8 * 0.95, t);
      if (!f || level < 0.02) continue;
      spot.place(f, eye, inside, t);
      this.flames[i].to(rand(0.55, 1.25), t);
      if (chance(level * 1.1 * h)) {
        const peak = rand(0.08, 0.32), at = t + rand(0, h);
        this.burst(spot.in, at, 'bandpass', rand(900, 2600), 700, 1.2, peak, 0.0008, rand(0.012, 0.05));
        if (chance(0.35)) for (let k = 0; k < 3; k++) this.burst(spot.in, at + rand(0.03, 0.3), 'highpass', rand(2000, 4500), 2000, 0.5, peak * rand(0.15, 0.5), 0.0005, 0.012);
      }
    }

    // The motor has weight: it takes a moment to spin up, and longer to die
    const g = s.generator, want = clamp01(g.level);
    this.rev += (want - this.rev) * Math.min(1, h / (want > this.rev ? 0.55 : 1.1));
    if (this.rev < 0.012 && want === 0) this.rev = 0;
    this.motor.place(g, eye, inside, t);
    this.motor.level.to(1.05 * smooth(0, 0.35, this.rev), t);
    const speed = lerp(0.3, 1, this.rev ** 0.7) * rand(0.975, 1.025);
    this.motorRate.to(speed, t);
    this.motorSaw.to(44 * speed, t);

    this.fizz.to(chance(0.12) ? rand(0.1, 0.3) : 0.05, t);
    for (let i = 0; i < this.relays.length; i++) {
      const r = s.relays[i];
      this.relays[i].level.to(r ? 0.11 * clamp01(r.level) : 0, t);
      if (r) this.relays[i].place(r, eye, inside, t);
    }

    const turn = clamp01(s.crank);
    this.crank.place(s.crankAt, eye, inside, t);
    this.whir.to(0.3 * turn, t);
    if (turn > 0.02) {
      if (this.nextTooth < t) this.nextTooth = t;
      while (this.nextTooth < t + AHEAD) {
        const at = this.nextTooth, hard = (this.tooth++ % 6 ? 0.36 : 0.52) * rand(0.75, 1.1);
        this.ring(this.crank.in, at, rand(1850, 2150), 12, hard);
        this.ring(this.crank.in, at + 0.002, rand(780, 900), 8, hard * 0.9);
        this.burst(this.crank.in, at, 'highpass', 4200, 4200, 0.5, hard * 0.45, 0.0005, 0.012);
        this.nextTooth = at + rand(0.9, 1.1) / lerp(3, 17, turn);
      }
    }
  }

  private body(t: number, s: Listening): void {
    const tired = clamp01(s.exertion), cold = clamp01(s.cold);
    const effort = Math.max(smooth(0.25, 1, tired), 0.5 * smooth(0.4, 0.95, cold));
    if (effort > 0.03 && t + AHEAD > this.nextBreath) {
      const at = Math.max(t, this.nextBreath) + 0.02, period = lerp(3.5, 1.2, tired) * rand(0.92, 1.1), peak = 0.03 + 0.11 * effort;
      this.burst(this.near, at, 'bandpass', rand(1300, 1600), rand(2000, 2500), 1.1, peak * 0.6, period * 0.27, period * 0.13);
      const out = at + period * 0.44, len = period * 0.5;
      if (cold > 0.5 && tired < 0.7) this.rough(this.near, out, len, 'bandpass', rand(900, 1100), 560, 0.9, peak * 1.2, 11, 0.3); // shivering
      else this.burst(this.near, out, 'bandpass', rand(950, 1200), rand(480, 600), 0.9, peak, 0.07, len);
      this.nextBreath = at + period;
    }
    const k = smooth(0.75, 1, cold);
    if (k > 0 && t + AHEAD > this.nextBeat) {
      const at = Math.max(t, this.nextBeat) + 0.02;
      this.thump(this.near, at, 62, 40, 0.1 + 0.26 * k, 0.17);
      this.thump(this.near, at + rand(0.27, 0.31), 54, 38, 0.06 + 0.16 * k, 0.14);
      this.nextBeat = at + lerp(0.92, 1.25, k) * rand(0.96, 1.05);
    }
  }

  // -------------------------------------------------------------- one-shots

  step(surface: Surface, loudness: number, wet: number): void {
    const t = this.ctx.currentTime + 0.004, l = 0.12 + 0.88 * clamp01(loudness), w = clamp01(wet), a = l * rand(1.45, 2.05);
    this.foot ^= 1;
    const o = this.feet[this.foot], roll = lerp(0.13, 0.07, l) * rand(0.8, 1.25); // heel to toe
    switch (surface) {
      case 'gravel': {
        this.burst(o, t, 'lowpass', rand(150, 210), 90, 0.6, a * 0.2, 0.004, 0.1);
        const n = 6 + Math.floor(rand(0, 4) + l * 2);
        for (let i = 0; i < n; i++) {
          const f = rand(1500, 5200) * lerp(1, 0.72, w);
          this.burst(o, t + Math.random() ** 1.6 * (roll + 0.07), 'bandpass', f, f * rand(0.7, 1.1), rand(0.9, 2.8), a * rand(0.05, 0.24), rand(0.0008, 0.004), rand(0.018, 0.07));
        }
        this.burst(o, t + roll, 'bandpass', rand(900, 1500), rand(700, 1000), 0.8, a * rand(0.1, 0.17), 0.012, rand(0.07, 0.12));
        break;
      }
      case 'grass': {
        this.burst(o, t, 'lowpass', rand(100, 150), 70, 0.6, a * 0.24, 0.008, 0.11);
        for (let i = 0; i < 3; i++) this.burst(o, t + i * roll * rand(0.35, 0.6), 'bandpass', rand(2200, 4200), rand(1600, 5200), rand(0.5, 0.9), a * rand(0.03, 0.085), rand(0.014, 0.045), rand(0.08, 0.17));
        if (chance(0.22)) this.burst(o, t + rand(0.02, 0.09), 'bandpass', rand(1500, 2600), 1300, 3, a * 0.17, 0.0007, 0.02); // a twig
        break;
      }
      case 'wood': {
        const body = rand(88, 118);
        for (let k = 0; k < 2; k++) {
          const at = t + k * roll, m = a * (k ? 0.55 : 1) * rand(0.85, 1.1);
          this.burst(o, at, 'bandpass', body * (k ? 1.25 : 1), body * 0.85, 2.2, m * 0.36, 0.003, 0.17);
          this.ring(o, at, rand(215, 275), 5, m * 0.26);
          this.ring(o, at, rand(520, 760), 4, m * 0.12);
          this.burst(o, at, 'bandpass', rand(1500, 2400), 1100, 0.8, m * 0.06, 0.001, 0.025);
        }
        if (chance(0.11)) this.creak(o, t + 0.03, rand(0.12, 0.3), 0.05 * l, rand(330, 640));
        break;
      }
      case 'rock': {
        this.burst(o, t, 'lowpass', rand(190, 260), 120, 0.7, a * 0.17, 0.002, 0.06);
        this.burst(o, t, 'bandpass', rand(1500, 2300), 1200, 1.4, a * 0.17, 0.0006, 0.022);
        this.burst(o, t + roll, 'bandpass', rand(2100, 3400), 1700, 1.6, a * rand(0.07, 0.13), 0.0008, 0.02);
        this.burst(o, t + roll * rand(0.3, 0.8), 'bandpass', rand(3200, 5200), rand(2600, 4200), 0.8, a * rand(0.03, 0.07), 0.015, rand(0.04, 0.09)); // scuff
        for (let i = Math.floor(rand(0, 3)); i > 0; i--) this.burst(o, t + rand(0.03, 0.2), 'bandpass', rand(2600, 5600), 2600, 3, a * rand(0.02, 0.08), 0.0006, 0.014);
        break;
      }
      case 'water': {
        this.burst(o, t, 'bandpass', rand(420, 600), rand(900, 1500), 0.8, a * 0.27, 0.012, rand(0.16, 0.26));
        this.burst(o, t + 0.02, 'highpass', rand(2400, 3400), 4200, 0.4, a * 0.09, 0.02, rand(0.18, 0.34));
        for (let i = 0; i < 5; i++) { const f = rand(380, 1050); this.burst(o, t + rand(0.03, 0.32), 'bandpass', f, f * rand(1.3, 1.9), 9, a * rand(0.05, 0.15), 0.006, rand(0.035, 0.08)); }
        this.burst(o, t + roll * 1.6, 'bandpass', rand(700, 1000), 500, 0.8, a * 0.14, 0.02, 0.16);
        break;
      }
    }
    if (w > 0.15 && surface !== 'water') {
      const m = a * w;
      if (surface === 'grass' || surface === 'gravel') this.burst(o, t + roll * 1.1, 'bandpass', rand(420, 620), rand(1000, 1700), 3.5, m * rand(0.07, 0.15), 0.018, rand(0.05, 0.1)); // boot pulling out of mud
      this.burst(o, t + 0.006, 'highpass', rand(3000, 4500), 5200, 0.4, m * 0.05, 0.006, rand(0.05, 0.11));
    }
  }

  /** Sounds that last as long as a key is held are remembered, so letting go can end them. */
  hold(make: () => void): void {
    const before = new Set(this.live.keys());
    make();
    for (const src of this.live.keys()) if (!before.has(src)) this.holding.push(src);
  }

  hush(): void {
    const t = this.ctx.currentTime + 0.03;
    for (const src of this.holding) if (this.live.has(src)) src.stop(t);
    this.holding.length = 0;
    this.talkUntil = 0;
  }

  play(cue: Cue, p?: P3): void {
    const o = this.at(p), t = this.ctx.currentTime + 0.005;
    switch (cue) {
      case 'click':
        this.ring(o, t, rand(2300, 2700), 6, 0.2); this.ring(o, t + 0.034, rand(1700, 2000), 7, 0.28);
        this.burst(o, t + 0.034, 'lowpass', 420, 300, 0.7, 0.08, 0.001, 0.03);
        break;
      case 'doorOpen':
        this.latch(o, t);
        this.burst(o, t + 0.1, 'lowpass', 190, 110, 0.7, 0.2, 0.01, 0.2);
        this.creak(o, t + 0.16, rand(0.8, 1.15), 0.15, rand(430, 560));
        this.burst(o, t + 0.2, 'bandpass', 380, 640, 0.5, 0.05, 0.35, 0.6);
        break;
      case 'doorClose':
        this.creak(o, t, rand(0.3, 0.45), 0.1, rand(460, 600));
        this.burst(o, t + 0.12, 'bandpass', 600, 260, 0.5, 0.07, 0.22, 0.12);
        this.burst(o, t + 0.42, 'bandpass', 96, 72, 1.4, 0.75, 0.002, 0.3);
        this.ring(o, t + 0.42, 205, 6, 0.5); this.ring(o, t + 0.423, 470, 5, 0.3);
        this.burst(o, t + 0.42, 'bandpass', 1500, 700, 0.6, 0.18, 0.001, 0.06);
        this.latch(o, t + 0.47);
        break;
      case 'pickup':
        for (let i = 0; i < 3; i++) this.burst(o, t + i * rand(0.05, 0.09), 'bandpass', rand(1300, 2800), rand(1000, 2400), 0.6, rand(0.05, 0.1), rand(0.015, 0.04), rand(0.07, 0.13));
        this.ring(o, t + 0.04, rand(900, 1300), 9, 0.12);
        this.burst(o, t + 0.03, 'lowpass', 260, 160, 0.7, 0.13, 0.003, 0.07);
        break;
      case 'fuse':
        this.rough(o, t, 0.24, 'bandpass', 2900, 3600, 2, 0.08, 70); // ceramic dragged along the clip
        for (const [f, q, a] of [[3350, 24, 0.24], [2140, 18, 0.22], [860, 9, 0.24]]) this.ring(o, t + 0.27, f * rand(0.97, 1.03), q, a);
        this.burst(o, t + 0.27, 'lowpass', 300, 150, 0.8, 0.3, 0.001, 0.07);
        this.rough(o, t + 0.31, 0.2, 'highpass', 3000, 2200, 0.5, 0.08, 90, 0); // contact arcing
        break;
      case 'lever':
        this.rough(o, t, 0.28, 'bandpass', 480, 760, 1.6, 0.13, 38);
        this.creak(o, t + 0.02, 0.26, 0.06, 760);
        for (const [f, q, a] of [[212, 9, 0.6], [517, 16, 0.42], [1190, 24, 0.26], [2310, 28, 0.13]]) this.ring(o, t + 0.31, f * rand(0.97, 1.03), q, a);
        this.burst(o, t + 0.31, 'lowpass', 170, 80, 0.8, 0.55, 0.002, 0.18);
        break;
      case 'pour': {
        this.burst(o, t, 'bandpass', 900, 1500, 0.7, 0.07, 0.2, 0.5, 1.7);
        this.rough(o, t + 0.1, 2.2, 'bandpass', 420, 720, 2, 0.12, 9);
        // Air gulping back into the can, quicker and higher as the tank fills
        for (let at = 0.12, k = 0; at < 2.2 && k < 18; at += rand(0.09, 0.19), k++) {
          const f = lerp(230, 430, at / 2.2) * rand(0.85, 1.2);
          this.burst(o, t + at, 'bandpass', f, f * rand(1.5, 2.1), 6, rand(0.12, 0.3), 0.012, rand(0.07, 0.13));
        }
        break;
      }
      case 'pull':
        this.rough(o, t, 0.34, 'bandpass', 620, 1750, 1.4, 0.24, 48, 0.3); // the cord and its pawls
        for (let i = 0; i < 4; i++) this.burst(o, t + 0.09 + i * rand(0.062, 0.08), 'lowpass', 150, 85, 1, 0.42 - i * 0.05, 0.004, 0.07);
        this.burst(o, t + 0.42, 'bandpass', 1500, 800, 1.2, 0.09, 0.03, 0.3);
        this.ring(o, t + 0.7, 780, 10, 0.2);
        break;
      case 'engineStart': {
        let at = 0;
        for (let i = 0; i < 9; i++) { // coughs that close up into running
          const m = rand(0.6, 1) * (i === 3 ? 0.35 : 1);
          this.thump(o, t + at, rand(68, 80), 42, 0.42 * m, 0.13);
          this.burst(o, t + at, 'bandpass', rand(260, 420), 170, 0.8, 0.32 * m, 0.003, rand(0.07, 0.14));
          this.burst(o, t + at + 0.004, 'bandpass', rand(1100, 1700), 800, 0.7, 0.1 * m, 0.002, 0.05);
          at += lerp(0.21, 0.06, (i / 8) ** 0.7) * rand(0.8, 1.25);
        }
        this.burst(o, t + at * 0.6, 'bandpass', 700, 380, 0.5, 0.16, 0.12, 0.8);
        break;
      }
      case 'plug':
        this.rough(o, t, 0.16, 'bandpass', 1500, 2300, 1.5, 0.09, 60);
        this.burst(o, t + 0.17, 'lowpass', 240, 130, 0.8, 0.32, 0.001, 0.08);
        this.ring(o, t + 0.17, 640, 8, 0.3); this.ring(o, t + 0.24, 1480, 12, 0.26); this.ring(o, t + 0.243, 2750, 16, 0.1);
        break;
      case 'match':
        this.rough(o, t, 0.17, 'bandpass', 3000, 5200, 0.8, 0.2, 110, 0.25);
        this.burst(o, t + 0.13, 'bandpass', 2600, 700, 0.5, 0.26, 0.05, 0.8);
        this.burst(o, t + 0.16, 'lowpass', 320, 140, 0.6, 0.2, 0.06, 0.55);
        for (let i = 0; i < 5; i++) this.burst(o, t + rand(0.18, 0.8), 'highpass', rand(2500, 5000), 3000, 0.5, rand(0.04, 0.14), 0.0005, 0.012);
        break;
      case 'drink':
        this.burst(o, t, 'bandpass', 1500, 2600, 1.5, 0.06, 0.16, 0.12);
        for (let i = 0; i < 3; i++) {
          const at = t + 0.36 + i * rand(0.4, 0.47);
          this.burst(o, at, 'bandpass', rand(260, 320), rand(520, 680), 6, 0.24, 0.02, 0.1);
          this.burst(o, at + 0.09, 'bandpass', rand(600, 720), 330, 7, 0.13, 0.012, 0.07);
          this.burst(o, at, 'lowpass', 150, 90, 0.7, 0.13, 0.01, 0.1);
        }
        this.burst(o, t + 1.75, 'bandpass', 1100, 520, 0.8, 0.08, 0.08, 0.8);
        break;
      case 'whistle':
        // A short, breathy signal with a small scoop and a longer second release.
        for (const [delay, duration, pitch] of [[0,.27,1340],[.42,.38,1315]]) {
          const at=t+delay, voice=this.ctx.createOscillator(), level=this.gain(0);
          voice.frequency.setValueCurveAtTime(new Float32Array([.76,.97,1,1.008,1,.99,.91].map(v=>v*pitch)),at,duration);
          level.gain.setValueCurveAtTime(new Float32Array([0,.019,.036,.031,.032,.018,0]),at,duration);
          voice.connect(level).connect(o);
          voice.start(at);
          this.track(voice,level,at+duration+.01);
          this.burst(o,at,'bandpass',1130,1450,5,.028,.036,duration);
        }
        break;
      case 'whistle1': {
        // One breath, further off than the pair and a little unsteady.
        const voice=this.ctx.createOscillator(), level=this.gain(0);
        voice.frequency.setValueCurveAtTime(new Float32Array([.8,.97,1,1.004,.998,1.01,1,.985,.9].map(v=>v*1328)),t,.62);
        level.gain.setValueCurveAtTime(new Float32Array([0,.014,.024,.021,.026,.022,.019,.009,0]),t,.62);
        voice.connect(level).connect(o); voice.start(t); this.track(voice,level,t+.64);
        this.burst(o,t,'bandpass',1130,1400,5,.02,.05,.6);
        break;
      }
      case 'shot': // the player's own rifle: crack, body, then the valley answers
        this.burst(o, t, 'highpass', 1500, 900, 0.5, 1.5, 0.0006, 0.09);
        this.burst(o, t, 'bandpass', 820, 240, 0.5, 1.7, 0.0008, 0.22);
        this.thump(o, t, 128, 34, 1.5, 0.34);
        this.ring(o, t + 0.012, 1900, 8, 0.3);
        this.roll(this.sky[0], t + 0.09, 2.3, 900, 160, 0.5); this.roll(this.sky[1], t + 0.24, 2.9, 620, 110, 0.42);
        break;
      case 'shotFar': case 'shotHeavy': {
        const heavy = cue === 'shotHeavy', d = p ? Math.hypot(p.x - this.eye.x, p.z - this.eye.z) : 30, far = clamp01(d / 90), at = t + d / 340;
        this.burst(o, at, 'highpass', lerp(1900, 900, far), 700, 0.5, lerp(3.2, 1.6, far), 0.0008, 0.07);
        this.burst(o, at, 'bandpass', heavy ? 420 : 700, 180, 0.5, heavy ? 6 : 4, 0.001, heavy ? 0.34 : 0.2);
        this.thump(o, at, heavy ? 92 : 118, 32, heavy ? 3.6 : 2.4, 0.3);
        this.roll(this.sky[chance(.5) ? 0 : 1], at + 0.12, 2.1, 620, 110, lerp(0.34, 0.2, far));
        break;
      }
      case 'boltOpen':
        this.ring(o, t, 1750, 9, 0.3); this.burst(o, t, 'bandpass', 2300, 1700, 1, 0.14, 0.001, 0.04);
        this.rough(o, t + 0.05, 0.11, 'bandpass', 2700, 1900, 1.4, 0.16, 90); this.ring(o, t + 0.16, 1180, 8, 0.36);
        this.ring(o, t + 0.42, 4100, 26, 0.09); this.ring(o, t + 0.5, 3900, 22, 0.05); // the case lands
        break;
      case 'boltClose':
        this.rough(o, t, 0.1, 'bandpass', 1900, 2700, 1.4, 0.15, 90); this.ring(o, t + 0.1, 980, 8, 0.4); this.ring(o, t + 0.17, 1620, 10, 0.26);
        this.burst(o, t + 0.1, 'lowpass', 420, 220, 0.8, 0.2, 0.001, 0.05);
        break;
      case 'round':
        this.ring(o, t, 3100, 20, 0.12); this.rough(o, t + 0.02, 0.09, 'bandpass', 2300, 2900, 1.6, 0.1, 80); this.ring(o, t + 0.13, 1400, 9, 0.3);
        break;
      case 'dry':
        this.ring(o, t, 1500, 9, 0.34); this.burst(o, t, 'lowpass', 500, 300, 0.8, 0.1, 0.001, 0.03);
        break;
      case 'ricochet': {
        if (this.live.size >= MAX_VOICES) break;
        const s = this.ctx.createOscillator(), g = this.gain(0), f = rand(1700, 2900), len = rand(0.24, 0.5);
        s.type = 'triangle'; s.frequency.setValueAtTime(f, t); s.frequency.exponentialRampToValueAtTime(f * rand(0.35, 0.6), t + len);
        g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.16, t + 0.004); g.gain.exponentialRampToValueAtTime(0.001, t + len);
        s.connect(g).connect(o); s.start(t); this.track(s, g, t + len + 0.02);
        this.burst(o, t, 'highpass', 2400, 1800, 0.6, 0.5, 0.0006, 0.04);
        break;
      }
      case 'impact':
        this.burst(o, t, 'bandpass', rand(700, 1700), 420, 0.6, 0.85, 0.0006, 0.08); this.burst(o, t, 'lowpass', 260, 120, 0.7, 0.7, 0.001, 0.08);
        for (let i = 0; i < 4; i++) this.burst(o, t + rand(0.04, 0.3), 'bandpass', rand(1800, 4200), 2000, 1.4, 0.1, 0.001, 0.03);
        break;
      case 'glass':
        this.burst(o, t, 'highpass', 3200, 2400, 0.5, 1.3, 0.0006, 0.16);
        for (let i = 0; i < 15; i++) this.ring(o, t + rand(0, 0.7) ** 1.5, rand(2400, 7200), rand(18, 40), rand(0.08, 0.34));
        break;
      case 'hurt':
        this.thump(o, t, 96, 38, 0.9, 0.24); this.burst(o, t, 'lowpass', 480, 160, 0.7, 0.7, 0.002, 0.13);
        this.rough(o, t + 0.05, 0.4, 'bandpass', 620, 420, 3, 0.16, 26, 0.2);
        break;
      case 'body':
        this.burst(o, t, 'lowpass', 190, 80, 0.8, 0.9, 0.006, 0.22); this.rough(o, t + 0.02, 0.3, 'bandpass', 1500, 900, 0.7, 0.16, 60);
        this.burst(o, t + 0.24, 'lowpass', 160, 70, 0.8, 0.5, 0.006, 0.18);
        break;
      case 'swing':
        this.burst(o, t, 'bandpass', 420, 900, 0.7, 0.24, 0.05, 0.12); this.burst(o, t + 0.12, 'lowpass', 340, 130, 0.8, 0.8, 0.001, 0.1);
        break;
      case 'phone':
        for (const at of [0, 0.62]) for (let i = 0; i < 9; i++) { this.ring(o, t + at + i * 0.045, 1320, 40, 0.32); this.ring(o, t + at + i * 0.045 + 0.02, 1660, 40, 0.26); }
        break;
      case 'train': case 'horn': {
        // A steam whistle chord, or a small two-tone electric horn.
        const train = cue === 'train', len = train ? 1.7 : 0.26;
        for (const f of train ? [392, 494, 587, 740] : [430, 512]) {
          if (this.live.size >= MAX_VOICES) break;
          const v = this.ctx.createOscillator(), g = this.gain(0), tone = this.filter('lowpass', train ? 1700 : 2300, 0.7);
          v.type = train ? 'triangle' : 'square'; v.frequency.setValueAtTime(f * (train ? 0.94 : 1), t); v.frequency.linearRampToValueAtTime(f, t + 0.12);
          g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(train ? 0.13 : 0.07, t + 0.05); g.gain.setValueAtTime(train ? 0.12 : 0.07, t + len - 0.1); g.gain.linearRampToValueAtTime(0, t + len + (train ? 0.35 : 0.04));
          v.connect(tone).connect(g).connect(o); v.start(t); this.track(v, g, t + len + 0.4);
        }
        if (train) this.burst(o, t, 'bandpass', 2300, 1800, 0.7, 0.12, 0.08, 0.5, len);
        break;
      }
      case 'bell':
        this.ring(o, t, 2350, 45, 0.24); this.ring(o, t + 0.13, 2350, 45, 0.2);
        break;
      case 'carStart':
        for (let i = 0; i < 9; i++) this.burst(o, t + i * 0.085, 'bandpass', 210, 150, 2.4, 0.7, 0.012, 0.07);
        this.rough(o, t + 0.8, 1.5, 'lowpass', 230, 120, 0.7, 1.1, 42, 0.5); this.thump(o, t + 0.8, 72, 44, 0.8, 0.6);
        break;
      case 'shutter':
        this.rough(o, t, 1.15, 'bandpass', 1500, 2300, 0.7, 0.4, 46, 0.25); this.ring(o, t + 1.16, 280, 7, 0.7); this.burst(o, t + 1.16, 'lowpass', 300, 120, 0.8, 0.7, 0.001, 0.12);
        break;
      case 'ignite':
        this.burst(o, t, 'lowpass', 620, 150, 0.6, 1.4, 0.05, 0.9); this.burst(o, t, 'bandpass', 900, 2100, 0.5, 0.4, 0.03, 0.5);
        break;
      case 'blackout':
        this.ring(o, t, 190, 8, 0.8); this.ring(o, t + 0.03, 940, 9, 0.4); this.rough(o, t + 0.04, 0.35, 'highpass', 2600, 1500, 0.5, 0.24, 80, 0);
        this.thump(o, t + 0.05, 62, 26, 0.8, 1.3);
        break;
      case 'static':
        this.rough(o, t, rand(0.5, 0.8), 'bandpass', rand(1500, 2100), rand(1300, 2600), 0.8, 0.2, 34, 0.15);
        this.rough(o, t + 0.04, 0.45, 'bandpass', 700, 480, 4, 0.12, 14, 0);
        this.ring(o, t, 1500, 5, 0.18);
        break;
      case 'lantern':
        for (let i = 0; i < 3; i++) this.ring(o, t + i * rand(0.03, 0.06), rand(1250, 2900), 15, rand(0.05, 0.13));
        this.ring(o, t + 0.16, 1900, 8, 0.24); this.burst(o, t + 0.16, 'lowpass', 380, 240, 0.7, 0.1, 0.001, 0.04);
        this.burst(o, t + 0.19, 'bandpass', 520, 1500, 0.6, 0.1, 0.05, 0.42);
        break;
      case 'paper':
        for (let i = 0; i < 8; i++) this.burst(o, t + rand(0, 0.42), 'bandpass', rand(2300, 6200), rand(2000, 6800), rand(0.6, 1.4), rand(0.025, 0.1), rand(0.003, 0.03), rand(0.03, 0.12));
        this.rough(o, t + 0.05, 0.34, 'highpass', 2600, 3800, 0.4, 0.05, 55);
        break;
      case 'lid':
        this.creak(o, t, rand(0.35, 0.55), 0.085, rand(680, 920));
        this.ring(o, t + 0.5, 310, 8, 0.36); this.ring(o, t + 0.502, 742, 13, 0.24); this.ring(o, t + 0.61, 330, 7, 0.14);
        this.burst(o, t + 0.5, 'lowpass', 210, 110, 0.7, 0.32, 0.002, 0.12);
        break;
      case 'land':
        this.burst(o, t, 'lowpass', 140, 62, 0.8, 0.55, 0.004, 0.2);
        this.burst(o, t + 0.006, 'bandpass', rand(1100, 1900), 800, 0.6, 0.15, 0.003, 0.1);
        for (let i = 0; i < 4; i++) this.burst(o, t + rand(0.01, 0.13), 'bandpass', rand(1700, 4200), 1900, 1.4, rand(0.04, 0.13), 0.001, rand(0.02, 0.06));
        this.burst(o, t + 0.05, 'bandpass', 2300, 1500, 0.6, 0.06, 0.03, 0.16); // coat and pack
        break;
    }
  }

  /** A recorded line. Without a place it is heard close by, like a radio in the hand. */
  speak(buf: AudioBuffer, p: P3 | undefined, level: number): () => void {
    const src = this.ctx.createBufferSource(), g = this.gain(level);
    src.buffer = buf; src.connect(g).connect(p ? this.at(p) : this.near);
    src.start();
    this.track(src, g, this.ctx.currentTime + buf.duration + 0.1);
    return () => { if (this.live.has(src)) src.stop(); };
  }

  private latch(o: AudioNode, t: number): void {
    this.ring(o, t, rand(1250, 1500), 11, 0.24); this.ring(o, t + 0.028, rand(760, 900), 9, 0.3); this.ring(o, t + 0.03, rand(2500, 2900), 14, 0.12);
    this.burst(o, t + 0.028, 'lowpass', 330, 200, 0.8, 0.16, 0.001, 0.05);
  }

  thunder(distance: number): void {
    if (!Number.isFinite(distance)) return;
    const d = Math.min(9000, Math.max(20, distance)), t = this.ctx.currentTime + d / 340;
    const close = 1 - smooth(150, 1500, d), size = 1 / (1 + d / 900), o = this.sky[chance(0.5) ? 1 : 0];
    if (close > 0.05) { // the crack is torn, not a single hit
      for (let i = 0, at = 0; i < 6; i++, at += rand(0.012, 0.09)) {
        this.burst(o, t + at, 'bandpass', rand(1100, 3600), rand(500, 1100), 0.5, close * rand(0.35, 0.95), 0.001, rand(0.05, 0.3));
      }
      this.rough(o, t, 0.5, 'highpass', 1700, 700, 0.3, close * 0.42, 60, 0);
      this.thump(o, t + 0.02, 74, 30, close * 0.85, 0.75);
    }
    const dur = lerp(5.5, 10, smooth(300, 4000, d)) * rand(0.85, 1.2), top = lerp(170, 620, close);
    this.roll(o, t + 0.03, dur, top, 85, size * 1.5);
    this.roll(o, t + rand(0.1, 0.5), dur * 0.9, 105, 48, size * 1.9);
  }

  /** Rumble: brown noise with several uneven swells, each weaker than the last. */
  private roll(o: AudioNode, t: number, dur: number, f0: number, f1: number, peak: number): void {
    const g = this.voice(o, t, t + dur, 'lowpass', f0, f1, 0.4, this.brown);
    if (!g) return;
    g.setValueAtTime(0, t);
    for (let at = rand(0.04, 0.2); at < dur * 0.86;) {
      const fade = (1 - at / dur) ** 1.4;
      g.linearRampToValueAtTime(peak * fade * rand(0.55, 1), t + at);
      at += rand(0.12, 0.75);
      g.linearRampToValueAtTime(peak * fade * rand(0.15, 0.5), t + Math.min(at, dur * 0.93));
      at += rand(0.08, 0.35);
    }
    g.linearRampToValueAtTime(0, t + dur);
  }

  transmit(seconds: number): void {
    const len = Math.min(60, Math.max(0, seconds || 0)), t = this.ctx.currentTime + 0.005;
    if (len === 0) return;
    this.ring(this.near, t, 1300, 6, 0.26); // key down
    this.burst(this.radio, t + 0.03, 'bandpass', 1500, 1900, 0.5, 0.075, 0.08, 0.12, len);
    this.rough(this.radio, t + 0.05, len, 'bandpass', 2300, 1700, 1.5, 0.05, 5, 0);
    this.talkUntil = t + len; this.nextWord = t + 0.35; this.phrase = 5;
  }

  /** Speech reduced to its rhythm: two moving formants of noise, in phrases with breaths between. */
  private talk(t: number): void {
    if (this.talkUntil === 0) return;
    if (t >= this.talkUntil - 0.1) {
      const at = Math.max(t, this.talkUntil);
      this.rough(this.radio, at, 0.32, 'bandpass', 1900, 1100, 0.7, 0.2, 45, 0.2); // squelch tail
      this.ring(this.near, at + 0.3, 1050, 6, 0.24);
      this.talkUntil = 0;
      return;
    }
    while (this.nextWord < t + AHEAD && this.nextWord < this.talkUntil - 0.35) {
      const at = Math.max(t, this.nextWord), len = rand(0.07, 0.24), peak = rand(0.1, 0.24);
      const f1 = rand(420, 850), f2 = rand(1050, 2300);
      this.rough(this.radio, at, len, 'bandpass', f1, f1 * rand(0.75, 1.3), 5, peak, 65, 0.3);
      this.rough(this.radio, at, len, 'bandpass', f2, f2 * rand(0.75, 1.3), 6, peak * 0.7, 65, 0.3);
      if (chance(0.3)) this.burst(this.radio, at + len * 0.8, 'highpass', 2300, 2600, 0.5, peak * 0.5, 0.02, 0.09); // an s
      this.nextWord = at + len + rand(0.015, 0.09);
      if (--this.phrase <= 0) { this.nextWord += rand(0.25, 0.8); this.phrase = Math.floor(rand(3, 11)); }
    }
  }

  setVolume(v: number): void { this.volume.gain.setTargetAtTime(v ** 2.2, this.ctx.currentTime, 0.04); }

  reset(): void {
    const t = this.ctx.currentTime, g = this.mix.gain;
    // A short dip hides the cut
    g.cancelScheduledValues(t);
    g.setTargetAtTime(0, t, 0.015);
    g.setTargetAtTime(1, t + 0.12, 0.2);
    for (const src of this.live.keys()) src.stop(t + 0.09);
    this.motor.level.to(0, t);
    this.whir.to(0, t);
    for (const s of this.fires) s.level.to(0, t);
    for (const s of this.relays) s.level.to(0, t);
    this.nextBar=0;
    this.rev = this.wait = 0;
    this.nextTooth = this.nextBreath = this.nextBeat = this.nextCreak = this.talkUntil = 0;
  }
}

// ---------------------------------------------------------------- public face

const quiet = (): void => undefined;

export class Sound {
  private engine?: Engine;
  private broken = false;
  private vol = 0.8;
  private held = false;

  /** Called on the first click. Safe to call again. */
  async start(): Promise<void> {
    this.held = false;
    if (!this.engine && !this.broken) {
      let ctx: AudioContext | undefined;
      try {
        ctx = new AudioContext({ latencyHint: 'interactive' });
        this.engine = new Engine(ctx);
        this.engine.setVolume(this.vol);
      } catch {
        this.broken = true; // no Web Audio here: the game stays silent
        void ctx?.close().catch(quiet);
      }
    }
    const ctx = this.engine?.ctx;
    // Without a user gesture resume() can stay pending for ever, so never wait long for it
    if (ctx && ctx.state !== 'running') await Promise.race([ctx.resume().catch(quiet), new Promise<void>((done) => setTimeout(done, 400))]);
  }

  setVolume(v: number): void { this.vol = clamp01(v); this.engine?.setVolume(this.vol); }
  suspend(): void { this.held = true; void this.engine?.ctx.suspend().catch(quiet); }
  resume(): void { this.held = false; void this.engine?.ctx.resume().catch(quiet); }
  update(dt: number, s: Listening): void { this.engine?.update(dt, s); }
  // While the clock is stopped, one-shots would pile up and all sound at once on resume
  private get open(): Engine | undefined { return this.held ? undefined : this.engine; }
  step(surface: Surface, loudness: number, wet: number): void { this.open?.step(surface, loudness, wet); }
  play(cue: Cue, at?: P3): void { this.open?.play(cue, at); }
  thunder(distance: number): void { this.open?.thunder(distance); }
  transmit(seconds: number): void { const e = this.open; e?.hold(() => e.transmit(seconds)); }
  /** Like `play`, but `hush` can cut it short. */
  playHeld(cue: Cue, at?: P3): void { const e = this.open; e?.hold(() => e.play(cue, at)); }
  hush(): void { this.open?.hush(); }
  private readonly clips = new Map<string, ArrayBuffer | AudioBuffer>();
  /** Fetches spoken lines ahead of time. They are decoded the first time they are needed. */
  async lines(ids: string[]): Promise<void> {
    await Promise.all(ids.map(async (id) => {
      const res = await fetch(import.meta.env.BASE_URL + 'assets/audio/ch1/' + id + '.mp3');
      if (res.ok) this.clips.set(id, await res.arrayBuffer());
    }));
  }
  /** Says a line and returns a way to cut it off. */
  speak(id: string, at?: P3, level = 1): () => void {
    let stop = quiet, off = false;
    const e = this.open, clip = this.clips.get(id);
    if (!e || !clip) return quiet;
    const go = (b: AudioBuffer) => { if (!off) stop = e.speak(b, at, level); };
    if (clip instanceof AudioBuffer) go(clip);
    else void e.ctx.decodeAudioData(clip.slice(0)).then((b) => { this.clips.set(id, b); go(b); }).catch(quiet);
    return () => { off = true; stop(); };
  }
  reset(): void { this.engine?.reset(); }
}
