// ============================================
// WASM-DAW — Browser Audio Workstation
// Zero dependencies. Web Audio API + Canvas.
// ============================================

const SAMPLE_RATE = 44100;
const TRACK_COLORS = [
  '#00ff87', '#ff4455', '#00d4ff', '#ff66cc',
  '#ffaa00', '#6c63ff', '#ff8844', '#44ffaa',
];

const KEYBOARD_MAP = {
  'a': 0, 'w': 1, 's': 2, 'e': 3, 'd': 4, 'f': 5,
  't': 6, 'g': 7, 'y': 8, 'h': 9, 'u': 10, 'j': 11,
  'k': 12, 'o': 13, 'l': 14, 'p': 15,
};

const EFFECT_DEFS = {
  reverb: {
    label: 'Reverb',
    params: [
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, def: 0.3 },
      { key: 'time', label: 'Time', min: 0.1, max: 5, step: 0.1, def: 2 },
      { key: 'decay', label: 'Decay', min: 0.1, max: 5, step: 0.1, def: 2 },
    ],
  },
  delay: {
    label: 'Delay',
    params: [
      { key: 'time', label: 'Time', min: 0.01, max: 2, step: 0.01, def: 0.3 },
      { key: 'feedback', label: 'Feedback', min: 0, max: 0.95, step: 0.01, def: 0.4 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, def: 0.3 },
    ],
  },
  eq: {
    label: '3-Band EQ',
    params: [
      { key: 'low', label: 'Low', min: -12, max: 12, step: 0.5, def: 0 },
      { key: 'mid', label: 'Mid', min: -12, max: 12, step: 0.5, def: 0 },
      { key: 'high', label: 'High', min: -12, max: 12, step: 0.5, def: 0 },
    ],
  },
  compressor: {
    label: 'Compressor',
    params: [
      { key: 'threshold', label: 'Thresh', min: -60, max: 0, step: 1, def: -24 },
      { key: 'ratio', label: 'Ratio', min: 1, max: 20, step: 0.5, def: 4 },
      { key: 'attack', label: 'Attack', min: 0, max: 1, step: 0.001, def: 0.003 },
      { key: 'release', label: 'Release', min: 0.01, max: 1, step: 0.01, def: 0.25 },
    ],
  },
  distortion: {
    label: 'Distortion',
    params: [
      { key: 'drive', label: 'Drive', min: 1, max: 100, step: 1, def: 20 },
      { key: 'mix', label: 'Mix', min: 0, max: 1, step: 0.01, def: 0.5 },
    ],
  },
  filter: {
    label: 'Filter',
    params: [
      { key: 'frequency', label: 'Freq', min: 20, max: 20000, step: 1, def: 1000 },
      { key: 'Q', label: 'Q', min: 0.1, max: 20, step: 0.1, def: 1 },
    ],
  },
};

// ============================================
// Utils
// ============================================

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${s.toFixed(3).padStart(6, '0')}`;
}

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function noteToFreq(note) {
  return 440 * Math.pow(2, (note - 69) / 12);
}

function writeStr(view, offset, str) {
  for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i));
}

// ============================================
// Track Model
// ============================================

class Track {
  constructor(name, color, audioBuffer = null) {
    this.id = uid();
    this.name = name;
    this.color = color;
    this.audioBuffer = audioBuffer;
    this.volume = 0.8;
    this.pan = 0;
    this.muted = false;
    this.solo = false;
    this.effects = [];
  }
}

// ============================================
// Audio Engine
// ============================================

class AudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.masterAnalyser = null;
    this.trackNodes = new Map();
    this.sourceNodes = new Map();
    this.isPlaying = false;
    this.playStartTime = 0;
    this.playOffset = 0;
    this.looping = false;
    this._recording = null;
  }

  async init() {
    this.ctx = new AudioContext({ sampleRate: SAMPLE_RATE });
    this.masterGain = this.ctx.createGain();
    this.masterAnalyser = this.ctx.createAnalyser();
    this.masterAnalyser.fftSize = 256;
    this.masterGain.connect(this.masterAnalyser);
    this.masterAnalyser.connect(this.ctx.destination);
  }

  async resume() {
    if (this.ctx && this.ctx.state === 'suspended') await this.ctx.resume();
  }

  setupTrack(track) {
    const gain = this.ctx.createGain();
    gain.gain.value = track.volume;
    const pan = this.ctx.createStereoPanner();
    pan.pan.value = track.pan;
    const analyser = this.ctx.createAnalyser();
    analyser.fftSize = 256;
    gain.connect(pan);
    pan.connect(analyser);
    analyser.connect(this.masterGain);
    this.trackNodes.set(track.id, { gain, pan, analyser, effectNodes: [] });
  }

  teardownTrack(id) {
    this.stopTrackSource(id);
    const n = this.trackNodes.get(id);
    if (n) {
      n.gain.disconnect();
      n.pan.disconnect();
      n.analyser.disconnect();
      for (const fx of n.effectNodes) { if (fx.disconnect) fx.disconnect(); }
      this.trackNodes.delete(id);
    }
  }

  rebuildChain(track) {
    const n = this.trackNodes.get(track.id);
    if (!n) return;
    n.gain.disconnect();
    for (const fx of n.effectNodes) { if (fx.disconnect) fx.disconnect(); }
    n.effectNodes = [];
    let last = n.gain;
    for (const effect of track.effects) {
      if (!effect.nodes) {
        effect.nodes = createEffectNodes(this.ctx, effect.type, effect.params);
      }
      last.connect(effect.nodes.input);
      last = effect.nodes.output;
      n.effectNodes.push(effect.nodes);
    }
    last.connect(n.pan);
  }

  play(tracks) {
    if (this.isPlaying) return;
    this.resume();
    this.isPlaying = true;
    this.playStartTime = this.ctx.currentTime;
    const anySolo = tracks.some(t => t.solo);
    for (const track of tracks) {
      if (!track.audioBuffer || track.muted) continue;
      if (anySolo && !track.solo) continue;
      const source = this.ctx.createBufferSource();
      source.buffer = track.audioBuffer;
      source.loop = this.looping;
      const n = this.trackNodes.get(track.id);
      if (n) {
        source.connect(n.gain);
        const offset = Math.min(this.playOffset, track.audioBuffer.duration);
        source.start(0, offset);
        this.sourceNodes.set(track.id, source);
        source.onended = () => {
          if (this.sourceNodes.get(track.id) === source) this.sourceNodes.delete(track.id);
        };
      }
    }
  }

  pause() {
    if (!this.isPlaying) return;
    this.playOffset = this.getCurrentTime();
    this._stopSources();
    this.isPlaying = false;
  }

  stop() {
    this.playOffset = 0;
    this._stopSources();
    this.isPlaying = false;
  }

  _stopSources() {
    for (const [, s] of this.sourceNodes) { try { s.stop(); } catch {} }
    this.sourceNodes.clear();
  }

  stopTrackSource(id) {
    const s = this.sourceNodes.get(id);
    if (s) { try { s.stop(); } catch {} this.sourceNodes.delete(id); }
  }

  getCurrentTime() {
    if (!this.isPlaying) return this.playOffset;
    return this.playOffset + (this.ctx.currentTime - this.playStartTime);
  }

  setTrackVolume(id, v) { const n = this.trackNodes.get(id); if (n) n.gain.gain.value = v; }
  setTrackPan(id, v) { const n = this.trackNodes.get(id); if (n) n.pan.pan.value = v; }
  setMasterVolume(v) { this.masterGain.gain.value = v; }

  getLevel(analyser) {
    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i++) { const v = (buf[i] - 128) / 128; sum += v * v; }
    return Math.sqrt(sum / buf.length);
  }

  getTrackLevel(id) {
    const n = this.trackNodes.get(id);
    return n ? this.getLevel(n.analyser) : 0;
  }

  getMasterLevel() {
    return this.getLevel(this.masterAnalyser);
  }

  async startRecording() {
    await this.resume();
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const source = this.ctx.createMediaStreamSource(stream);
    const processor = this.ctx.createScriptProcessor(4096, 1, 1);
    const chunks = [];
    processor.onaudioprocess = e => chunks.push(new Float32Array(e.inputBuffer.getChannelData(0)));
    source.connect(processor);
    processor.connect(this.ctx.destination);
    this._recording = { stream, source, processor, chunks };
  }

  stopRecording() {
    if (!this._recording) return null;
    const { stream, source, processor, chunks } = this._recording;
    processor.disconnect();
    source.disconnect();
    stream.getTracks().forEach(t => t.stop());
    this._recording = null;
    if (!chunks.length) return null;
    const len = chunks.reduce((a, c) => a + c.length, 0);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    let off = 0;
    for (const c of chunks) { ch.set(c, off); off += c.length; }
    return buf;
  }
}

// ============================================
// Effect Node Factories
// ============================================

function createReverbIR(ctx, duration, decay) {
  const len = ctx.sampleRate * duration;
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
  }
  return buf;
}

function makeDistortionCurve(amount) {
  const n = 44100, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function createEffectNodes(ctx, type, params) {
  switch (type) {
    case 'reverb': {
      const input = ctx.createGain(), output = ctx.createGain();
      const dry = ctx.createGain(), wet = ctx.createGain();
      const conv = ctx.createConvolver();
      conv.buffer = createReverbIR(ctx, params.time, params.decay);
      input.connect(dry); input.connect(conv); conv.connect(wet);
      dry.connect(output); wet.connect(output);
      dry.gain.value = 1 - params.mix; wet.gain.value = params.mix;
      return {
        input, output,
        update(p) {
          dry.gain.value = 1 - p.mix; wet.gain.value = p.mix;
          if (p.time !== params.time || p.decay !== params.decay) conv.buffer = createReverbIR(ctx, p.time, p.decay);
          Object.assign(params, p);
        },
        disconnect() { input.disconnect(); conv.disconnect(); dry.disconnect(); wet.disconnect(); },
      };
    }
    case 'delay': {
      const input = ctx.createGain(), output = ctx.createGain();
      const dry = ctx.createGain(), wet = ctx.createGain();
      const del = ctx.createDelay(5), fb = ctx.createGain();
      del.delayTime.value = params.time; fb.gain.value = params.feedback;
      dry.gain.value = 1 - params.mix; wet.gain.value = params.mix;
      input.connect(dry); input.connect(del); del.connect(fb); fb.connect(del); del.connect(wet);
      dry.connect(output); wet.connect(output);
      return {
        input, output,
        update(p) {
          del.delayTime.value = p.time; fb.gain.value = p.feedback;
          dry.gain.value = 1 - p.mix; wet.gain.value = p.mix;
          Object.assign(params, p);
        },
        disconnect() { input.disconnect(); del.disconnect(); fb.disconnect(); dry.disconnect(); wet.disconnect(); },
      };
    }
    case 'eq': {
      const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 320; low.gain.value = params.low;
      const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.5; mid.gain.value = params.mid;
      const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 3200; high.gain.value = params.high;
      low.connect(mid); mid.connect(high);
      return {
        input: low, output: high,
        update(p) { low.gain.value = p.low; mid.gain.value = p.mid; high.gain.value = p.high; Object.assign(params, p); },
        disconnect() { low.disconnect(); mid.disconnect(); high.disconnect(); },
      };
    }
    case 'compressor': {
      const c = ctx.createDynamicsCompressor();
      c.threshold.value = params.threshold; c.ratio.value = params.ratio;
      c.attack.value = params.attack; c.release.value = params.release;
      return {
        input: c, output: c,
        update(p) { c.threshold.value = p.threshold; c.ratio.value = p.ratio; c.attack.value = p.attack; c.release.value = p.release; Object.assign(params, p); },
        disconnect() { c.disconnect(); },
      };
    }
    case 'distortion': {
      const input = ctx.createGain(), output = ctx.createGain();
      const dry = ctx.createGain(), wet = ctx.createGain();
      const shaper = ctx.createWaveShaper();
      shaper.curve = makeDistortionCurve(params.drive); shaper.oversample = '4x';
      dry.gain.value = 1 - params.mix; wet.gain.value = params.mix;
      input.connect(dry); input.connect(shaper); shaper.connect(wet);
      dry.connect(output); wet.connect(output);
      return {
        input, output,
        update(p) { shaper.curve = makeDistortionCurve(p.drive); dry.gain.value = 1 - p.mix; wet.gain.value = p.mix; Object.assign(params, p); },
        disconnect() { input.disconnect(); shaper.disconnect(); dry.disconnect(); wet.disconnect(); },
      };
    }
    case 'filter': {
      const f = ctx.createBiquadFilter();
      f.type = params.type || 'lowpass'; f.frequency.value = params.frequency; f.Q.value = params.Q;
      return {
        input: f, output: f,
        update(p) { if (p.type) f.type = p.type; f.frequency.value = p.frequency; f.Q.value = p.Q; Object.assign(params, p); },
        disconnect() { f.disconnect(); },
      };
    }
    default: {
      const g = ctx.createGain();
      return { input: g, output: g, update() {}, disconnect() { g.disconnect(); } };
    }
  }
}

// ============================================
// Synth
// ============================================

class Synth {
  constructor(engine) {
    this.engine = engine;
    this.voices = new Map();
    this.waveform = 'sawtooth';
    this.attack = 0.01;
    this.decay = 0.1;
    this.sustain = 0.7;
    this.release = 0.3;
    this.masterGain = 0.25;
  }

  noteOn(note, vel = 0.8) {
    const ctx = this.engine.ctx;
    if (!ctx) return;
    this.engine.resume();
    this.noteOff(note);
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = this.waveform;
    osc.frequency.value = noteToFreq(note);
    const env = ctx.createGain();
    env.gain.setValueAtTime(0, now);
    env.gain.linearRampToValueAtTime(vel * this.masterGain, now + this.attack);
    env.gain.linearRampToValueAtTime(this.sustain * vel * this.masterGain, now + this.attack + this.decay);
    osc.connect(env);
    env.connect(this.engine.masterGain);
    osc.start(now);
    this.voices.set(note, { osc, env });
  }

  noteOff(note) {
    const voice = this.voices.get(note);
    if (!voice) return;
    const ctx = this.engine.ctx;
    const now = ctx.currentTime;
    voice.env.gain.cancelScheduledValues(now);
    voice.env.gain.setValueAtTime(voice.env.gain.value, now);
    voice.env.gain.linearRampToValueAtTime(0, now + this.release);
    voice.osc.stop(now + this.release + 0.05);
    this.voices.delete(note);
  }
}

// ============================================
// Rendering Helpers
// ============================================

function drawWaveform(canvas, audioBuffer, color) {
  const c = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (w === 0 || h === 0) return;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  c.scale(dpr, dpr);
  c.clearRect(0, 0, w, h);
  if (!audioBuffer) return;

  const data = audioBuffer.getChannelData(0);
  const step = data.length / w;
  const mid = h / 2;
  c.fillStyle = color;
  c.globalAlpha = 0.85;

  for (let x = 0; x < w; x++) {
    const start = Math.floor(x * step);
    const end = Math.min(Math.floor((x + 1) * step), data.length);
    let mn = 0, mx = 0;
    for (let i = start; i < end; i++) {
      if (data[i] < mn) mn = data[i];
      if (data[i] > mx) mx = data[i];
    }
    const top = mid + mn * mid;
    const bot = mid + mx * mid;
    c.fillRect(x, top, 1, Math.max(bot - top, 1));
  }
  c.globalAlpha = 1;
}

function drawTimeRuler(canvas, duration, bpm) {
  const c = canvas.getContext('2d');
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.parentElement.clientWidth;
  const h = 28;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = w + 'px';
  c.scale(dpr, dpr);
  c.clearRect(0, 0, w, h);

  if (duration <= 0) duration = 10;
  const beat = 60 / bpm;
  const totalBeats = Math.ceil(duration / beat) + 1;

  for (let b = 0; b <= totalBeats; b++) {
    const t = b * beat;
    const x = (t / duration) * w;
    if (x > w) break;
    const isBar = b % 4 === 0;
    c.strokeStyle = isBar ? '#555570' : '#333350';
    c.lineWidth = isBar ? 1 : 0.5;
    c.beginPath();
    c.moveTo(x, isBar ? 0 : h * 0.5);
    c.lineTo(x, h);
    c.stroke();
    if (isBar) {
      c.fillStyle = '#555570';
      c.font = '10px -apple-system, system-ui, sans-serif';
      c.fillText(`${Math.floor(b / 4) + 1}`, x + 4, 12);
    }
  }
}

function drawMeter(canvas, level) {
  const c = canvas.getContext('2d');
  const w = canvas.width;
  const h = canvas.height;
  c.clearRect(0, 0, w, h);
  const barH = clamp(level * 4, 0, 1) * h;
  if (barH < 1) return;
  const grad = c.createLinearGradient(0, h, 0, 0);
  grad.addColorStop(0, '#00ff87');
  grad.addColorStop(0.6, '#ffaa00');
  grad.addColorStop(1, '#ff4455');
  c.fillStyle = grad;
  c.fillRect(4, h - barH, w - 8, barH);
}

// ============================================
// WAV Encoder
// ============================================

function encodeWAV(audioBuffer) {
  const nCh = audioBuffer.numberOfChannels;
  const sr = audioBuffer.sampleRate;
  const bps = 16;
  const blockAlign = nCh * bps / 8;
  const byteRate = sr * blockAlign;
  const dataLen = audioBuffer.length * blockAlign;
  const buf = new ArrayBuffer(44 + dataLen);
  const v = new DataView(buf);
  writeStr(v, 0, 'RIFF');
  v.setUint32(4, 36 + dataLen, true);
  writeStr(v, 8, 'WAVE');
  writeStr(v, 12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, nCh, true);
  v.setUint32(24, sr, true);
  v.setUint32(28, byteRate, true);
  v.setUint16(32, blockAlign, true);
  v.setUint16(34, bps, true);
  writeStr(v, 36, 'data');
  v.setUint32(40, dataLen, true);
  const channels = [];
  for (let ch = 0; ch < nCh; ch++) channels.push(audioBuffer.getChannelData(ch));
  let off = 44;
  for (let i = 0; i < audioBuffer.length; i++) {
    for (let ch = 0; ch < nCh; ch++) {
      const s = clamp(channels[ch][i], -1, 1);
      v.setInt16(off, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
      off += 2;
    }
  }
  return new Blob([buf], { type: 'audio/wav' });
}

// ============================================
// Demo Generator
// ============================================

async function generateDemoTracks(ctx) {
  const bpm = 120;
  const duration = 8;
  const beat = 60 / bpm;

  async function renderOffline(fn) {
    const oc = new OfflineAudioContext(1, duration * SAMPLE_RATE, SAMPLE_RATE);
    fn(oc, oc.destination);
    return await oc.startRendering();
  }

  const kick = await renderOffline((oc, dest) => {
    for (let i = 0; i < Math.floor(duration / beat); i++) {
      const t = i * beat;
      const osc = oc.createOscillator();
      const g = oc.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(150, t);
      osc.frequency.exponentialRampToValueAtTime(30, t + 0.12);
      g.gain.setValueAtTime(0.9, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
      osc.connect(g); g.connect(dest);
      osc.start(t); osc.stop(t + 0.35);
    }
  });

  const hihat = await renderOffline((oc, dest) => {
    const noiseBuf = oc.createBuffer(1, SAMPLE_RATE * 0.05, SAMPLE_RATE);
    const nd = noiseBuf.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    const eighth = beat / 2;
    for (let i = 0; i < Math.floor(duration / eighth); i++) {
      const t = i * eighth;
      const src = oc.createBufferSource(); src.buffer = noiseBuf;
      const g = oc.createGain();
      const accent = i % 2 === 0;
      g.gain.setValueAtTime(accent ? 0.25 : 0.12, t);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
      const hp = oc.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 7000;
      src.connect(hp); hp.connect(g); g.connect(dest);
      src.start(t);
    }
  });

  const bass = await renderOffline((oc, dest) => {
    const pattern = [
      [45, 2], [41, 2], [48, 2], [43, 2],
      [45, 2], [41, 2], [48, 1], [47, 1], [43, 2],
    ];
    let t = 0;
    while (t < duration) {
      for (const [note, beats] of pattern) {
        if (t >= duration) break;
        const dur = beats * beat;
        const osc = oc.createOscillator(); osc.type = 'sawtooth';
        osc.frequency.value = noteToFreq(note);
        const g = oc.createGain();
        g.gain.setValueAtTime(0.35, t);
        g.gain.setValueAtTime(0.35, t + dur - 0.05);
        g.gain.linearRampToValueAtTime(0, t + dur);
        const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 500;
        osc.connect(lp); lp.connect(g); g.connect(dest);
        osc.start(t); osc.stop(t + dur);
        t += dur;
      }
    }
  });

  const pad = await renderOffline((oc, dest) => {
    const notes = [57, 60, 64];
    for (const note of notes) {
      for (const detune of [-7, 7]) {
        const osc = oc.createOscillator(); osc.type = 'sawtooth';
        osc.frequency.value = noteToFreq(note); osc.detune.value = detune;
        const g = oc.createGain();
        g.gain.setValueAtTime(0, 0);
        g.gain.linearRampToValueAtTime(0.07, 0.8);
        g.gain.setValueAtTime(0.07, duration - 1.5);
        g.gain.linearRampToValueAtTime(0, duration);
        const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2000; lp.Q.value = 0.5;
        osc.connect(lp); lp.connect(g); g.connect(dest);
        osc.start(0); osc.stop(duration);
      }
    }
  });

  return [
    { name: 'Kick', buffer: kick, color: '#ff4455' },
    { name: 'Hi-Hat', buffer: hihat, color: '#00d4ff' },
    { name: 'Bass', buffer: bass, color: '#00ff87' },
    { name: 'Pad', buffer: pad, color: '#ff66cc' },
  ];
}

// ============================================
// App
// ============================================

class App {
  constructor() {
    this.engine = new AudioEngine();
    this.synth = null;
    this.tracks = [];
    this.selectedTrackId = null;
    this.colorIndex = 0;
    this.isRecording = false;
    this._keysDown = new Set();
    this._rafId = null;
  }

  async init() {
    await this.engine.init();
    this.synth = new Synth(this.engine);
    this.setupUI();
    this.setupKeys();
    this.setupDragDrop();
    this.setupMIDI();
    this.buildPiano();
    this.renderLoop();
  }

  // ---------- Track management ----------

  addTrack(name, audioBuffer, color) {
    if (!color) { color = TRACK_COLORS[this.colorIndex % TRACK_COLORS.length]; this.colorIndex++; }
    const track = new Track(name, color, audioBuffer);
    this.tracks.push(track);
    this.engine.setupTrack(track);
    this.engine.rebuildChain(track);
    this.renderTrackList();
    this.renderMixer();
    this.drawAllWaveforms();
    this.drawRuler();
    this.updateEmptyState();
    if (!this.selectedTrackId) this.selectTrack(track.id);
    return track;
  }

  removeTrack(id) {
    this.engine.teardownTrack(id);
    this.tracks = this.tracks.filter(t => t.id !== id);
    if (this.selectedTrackId === id) this.selectedTrackId = this.tracks[0]?.id || null;
    this.renderTrackList();
    this.renderMixer();
    this.drawAllWaveforms();
    this.drawRuler();
    this.updateEmptyState();
    this.renderEffectsPanel();
  }

  selectTrack(id) {
    this.selectedTrackId = id;
    document.querySelectorAll('.track-row').forEach(r => r.classList.toggle('selected', r.dataset.trackId === id));
    document.querySelectorAll('.mixer-strip[data-track-id]').forEach(s => s.classList.toggle('selected', s.dataset.trackId === id));
    this.renderEffectsPanel();
  }

  addEmptyTrack() {
    const n = this.tracks.length + 1;
    this.addTrack(`Track ${n}`, null);
  }

  getDuration() {
    let max = 0;
    for (const t of this.tracks) if (t.audioBuffer) max = Math.max(max, t.audioBuffer.duration);
    return max;
  }

  getSelectedTrack() {
    return this.tracks.find(t => t.id === this.selectedTrackId) || null;
  }

  // ---------- Import / Export ----------

  importAudio() {
    const input = document.getElementById('file-input');
    input.onchange = () => { if (input.files.length) this.handleFiles(Array.from(input.files)); input.value = ''; };
    input.click();
  }

  async handleFiles(files) {
    await this.engine.resume();
    for (const file of files) {
      if (!file.type.startsWith('audio/') && !file.name.match(/\.(wav|mp3|ogg|flac|aac|m4a|webm)$/i)) continue;
      try {
        const ab = await file.arrayBuffer();
        const buf = await this.engine.ctx.decodeAudioData(ab);
        this.addTrack(file.name.replace(/\.[^.]+$/, ''), buf);
      } catch (e) {
        console.error('Decode failed:', file.name, e);
      }
    }
  }

  async exportWAV() {
    const duration = this.getDuration();
    if (duration <= 0) return;
    const oc = new OfflineAudioContext(2, Math.ceil(duration * SAMPLE_RATE), SAMPLE_RATE);
    const master = oc.createGain();
    master.gain.value = this.engine.masterGain.gain.value;
    master.connect(oc.destination);
    const anySolo = this.tracks.some(t => t.solo);
    for (const track of this.tracks) {
      if (!track.audioBuffer || track.muted) continue;
      if (anySolo && !track.solo) continue;
      const src = oc.createBufferSource(); src.buffer = track.audioBuffer;
      const g = oc.createGain(); g.gain.value = track.volume;
      const p = oc.createStereoPanner(); p.pan.value = track.pan;
      src.connect(g);
      let last = g;
      for (const fx of track.effects) {
        const nodes = createEffectNodes(oc, fx.type, { ...fx.params });
        last.connect(nodes.input);
        last = nodes.output;
      }
      last.connect(p); p.connect(master);
      src.start(0);
    }
    const rendered = await oc.startRendering();
    const blob = encodeWAV(rendered);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'wasm-daw-export.wav';
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ---------- Recording ----------

  async toggleRecording() {
    if (this.isRecording) {
      this.isRecording = false;
      document.getElementById('btn-record').classList.remove('recording');
      const buf = this.engine.stopRecording();
      if (buf) this.addTrack(`Recording ${this.tracks.length + 1}`, buf);
    } else {
      try {
        await this.engine.startRecording();
        this.isRecording = true;
        document.getElementById('btn-record').classList.add('recording');
      } catch (e) {
        console.error('Mic access denied:', e);
      }
    }
  }

  // ---------- Playback ----------

  togglePlay() {
    if (this.engine.isPlaying) {
      this.engine.pause();
      document.getElementById('btn-play').classList.remove('playing');
      document.getElementById('btn-play').innerHTML = '&#9654;';
    } else {
      this.engine.play(this.tracks);
      document.getElementById('btn-play').classList.add('playing');
      document.getElementById('btn-play').innerHTML = '&#9646;&#9646;';
    }
  }

  stop() {
    this.engine.stop();
    document.getElementById('btn-play').classList.remove('playing');
    document.getElementById('btn-play').innerHTML = '&#9654;';
    document.getElementById('playhead').style.display = 'none';
    this.updateTimeDisplay(0, this.getDuration());
  }

  rewind() {
    const wasPlaying = this.engine.isPlaying;
    if (wasPlaying) this.engine.pause();
    this.engine.playOffset = 0;
    if (wasPlaying) this.engine.play(this.tracks);
    else this.updateTimeDisplay(0, this.getDuration());
  }

  toggleLoop() {
    this.engine.looping = !this.engine.looping;
    document.getElementById('btn-loop').classList.toggle('active', this.engine.looping);
  }

  // ---------- Effects ----------

  addEffect(type) {
    const track = this.getSelectedTrack();
    if (!track || !type) return;
    const def = EFFECT_DEFS[type];
    if (!def) return;
    const params = {};
    for (const p of def.params) params[p.key] = p.def;
    track.effects.push({ type, params, nodes: null });
    this.engine.rebuildChain(track);
    this.renderEffectsPanel();
    this.renderTrackList();
  }

  removeEffect(index) {
    const track = this.getSelectedTrack();
    if (!track) return;
    const fx = track.effects[index];
    if (fx && fx.nodes && fx.nodes.disconnect) fx.nodes.disconnect();
    track.effects.splice(index, 1);
    // Clear nodes so they get recreated on rebuild
    for (const f of track.effects) f.nodes = null;
    this.engine.rebuildChain(track);
    this.renderEffectsPanel();
    this.renderTrackList();
  }

  updateEffectParam(index, key, value) {
    const track = this.getSelectedTrack();
    if (!track) return;
    const fx = track.effects[index];
    if (!fx) return;
    fx.params[key] = value;
    if (fx.nodes && fx.nodes.update) fx.nodes.update(fx.params);
  }

  // ---------- Demo ----------

  async loadDemo() {
    await this.engine.resume();
    // Clear existing
    while (this.tracks.length) this.removeTrack(this.tracks[0].id);
    const demos = await generateDemoTracks(this.engine.ctx);
    for (const d of demos) this.addTrack(d.name, d.buffer, d.color);
    document.getElementById('bpm-input').value = '120';
  }

  // ---------- UI Rendering ----------

  renderTrackList() {
    const container = document.getElementById('tracks-container');
    container.innerHTML = '';
    for (const track of this.tracks) {
      container.appendChild(this.createTrackRow(track));
    }
  }

  createTrackRow(track) {
    const row = document.createElement('div');
    row.className = 'track-row' + (track.id === this.selectedTrackId ? ' selected' : '');
    row.dataset.trackId = track.id;
    row.addEventListener('click', () => this.selectTrack(track.id));

    // Info panel
    const info = document.createElement('div');
    info.className = 'track-info';

    const nameRow = document.createElement('div');
    nameRow.className = 'track-name-row';

    const dot = document.createElement('div');
    dot.className = 'track-color';
    dot.style.background = track.color;

    const nameIn = document.createElement('input');
    nameIn.className = 'track-name';
    nameIn.value = track.name;
    nameIn.addEventListener('change', () => { track.name = nameIn.value; this.renderMixer(); });
    nameIn.addEventListener('click', e => e.stopPropagation());

    const del = document.createElement('button');
    del.className = 'track-delete';
    del.textContent = '\u00d7';
    del.title = 'Remove track';
    del.addEventListener('click', e => { e.stopPropagation(); this.removeTrack(track.id); });

    nameRow.append(dot, nameIn, del);

    const ctrls = document.createElement('div');
    ctrls.className = 'track-controls';

    const mBtn = this._btn('M', 'track-btn mute' + (track.muted ? ' active' : ''), e => {
      e.stopPropagation(); track.muted = !track.muted; mBtn.classList.toggle('active'); this.renderMixer();
    });
    const sBtn = this._btn('S', 'track-btn solo' + (track.solo ? ' active' : ''), e => {
      e.stopPropagation(); track.solo = !track.solo; sBtn.classList.toggle('active'); this.renderMixer();
    });
    const fxBtn = this._btn('FX', 'track-btn fx' + (track.effects.length ? ' has-fx' : ''), e => {
      e.stopPropagation(); this.selectTrack(track.id); this.switchPanel('effects');
    });

    const vol = this._range('track-volume', 0, 1.5, 0.01, track.volume, v => {
      track.volume = v; this.engine.setTrackVolume(track.id, v);
    });
    const pan = this._range('track-pan', -1, 1, 0.01, track.pan, v => {
      track.pan = v; this.engine.setTrackPan(track.id, v);
    });

    ctrls.append(mBtn, sBtn, fxBtn, vol, pan);
    info.append(nameRow, ctrls);

    // Waveform
    const waveWrap = document.createElement('div');
    waveWrap.className = 'track-waveform-wrapper';
    const canvas = document.createElement('canvas');
    canvas.className = 'track-waveform';
    canvas.dataset.trackId = track.id;
    waveWrap.appendChild(canvas);

    if (!track.audioBuffer) {
      const msg = document.createElement('div');
      msg.className = 'track-empty-msg';
      msg.textContent = 'Empty \u2014 drop audio here or record';
      waveWrap.appendChild(msg);
    }

    // Per-track drop
    waveWrap.addEventListener('dragover', e => e.preventDefault());
    waveWrap.addEventListener('drop', async e => {
      e.preventDefault(); e.stopPropagation();
      document.getElementById('drop-overlay').classList.remove('visible');
      const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('audio/') || f.name.match(/\.(wav|mp3|ogg|flac|aac|m4a)$/i));
      if (files.length && !track.audioBuffer) {
        try {
          await this.engine.resume();
          const ab = await files[0].arrayBuffer();
          track.audioBuffer = await this.engine.ctx.decodeAudioData(ab);
          this.renderTrackList();
          this.drawAllWaveforms();
          this.drawRuler();
        } catch (e) { console.error(e); }
      } else if (files.length) {
        await this.handleFiles(files);
      }
    });

    row.append(info, waveWrap);
    return row;
  }

  _btn(text, cls, fn) {
    const b = document.createElement('button');
    b.className = cls; b.textContent = text;
    b.addEventListener('click', fn);
    return b;
  }

  _range(cls, min, max, step, val, fn) {
    const r = document.createElement('input');
    r.type = 'range'; r.className = cls;
    r.min = min; r.max = max; r.step = step; r.value = val;
    r.addEventListener('input', () => fn(parseFloat(r.value)));
    r.addEventListener('click', e => e.stopPropagation());
    return r;
  }

  drawAllWaveforms() {
    for (const track of this.tracks) {
      const canvas = document.querySelector(`.track-waveform[data-track-id="${track.id}"]`);
      if (canvas) drawWaveform(canvas, track.audioBuffer, track.color);
    }
  }

  drawRuler() {
    const bpm = parseInt(document.getElementById('bpm-input').value) || 120;
    drawTimeRuler(document.getElementById('time-ruler'), this.getDuration(), bpm);
  }

  updateEmptyState() {
    const el = document.getElementById('empty-state');
    el.classList.toggle('hidden', this.tracks.length > 0);
  }

  // -- Mixer --

  renderMixer() {
    const container = document.getElementById('mixer-strips');
    container.innerHTML = '';
    for (const track of this.tracks) {
      container.appendChild(this.createMixerStrip(track));
    }
  }

  createMixerStrip(track) {
    const strip = document.createElement('div');
    strip.className = 'mixer-strip' + (track.id === this.selectedTrackId ? ' selected' : '');
    strip.dataset.trackId = track.id;
    strip.addEventListener('click', () => this.selectTrack(track.id));

    const label = document.createElement('div');
    label.className = 'strip-label';
    label.textContent = track.name;
    label.style.color = track.color;

    const meter = document.createElement('canvas');
    meter.className = 'strip-meter';
    meter.width = 30; meter.height = 100;
    meter.dataset.trackId = track.id;

    const fader = document.createElement('input');
    fader.type = 'range'; fader.className = 'strip-fader';
    fader.min = '0'; fader.max = '1.5'; fader.step = '0.01'; fader.value = track.volume;
    fader.addEventListener('input', () => {
      track.volume = parseFloat(fader.value);
      this.engine.setTrackVolume(track.id, track.volume);
      db.textContent = track.volume > 0 ? `${(20 * Math.log10(track.volume)).toFixed(1)} dB` : '-∞ dB';
    });

    const db = document.createElement('div');
    db.className = 'strip-db';
    db.textContent = track.volume > 0 ? `${(20 * Math.log10(track.volume)).toFixed(1)} dB` : '-∞ dB';

    const btns = document.createElement('div');
    btns.className = 'strip-btns';
    const mBtn = document.createElement('button');
    mBtn.className = 'strip-btn' + (track.muted ? ' active-m' : '');
    mBtn.textContent = 'M';
    mBtn.addEventListener('click', e => {
      e.stopPropagation(); track.muted = !track.muted; mBtn.classList.toggle('active-m');
      this.renderTrackList(); this.drawAllWaveforms();
    });
    const sBtn = document.createElement('button');
    sBtn.className = 'strip-btn' + (track.solo ? ' active-s' : '');
    sBtn.textContent = 'S';
    sBtn.addEventListener('click', e => {
      e.stopPropagation(); track.solo = !track.solo; sBtn.classList.toggle('active-s');
      this.renderTrackList(); this.drawAllWaveforms();
    });
    btns.append(mBtn, sBtn);

    strip.append(label, meter, fader, db, btns);
    return strip;
  }

  // -- Effects Panel --

  renderEffectsPanel() {
    const track = this.getSelectedTrack();
    const chain = document.getElementById('effects-chain');
    const nameEl = document.getElementById('effects-track-name');

    if (!track) {
      nameEl.textContent = 'No track selected';
      chain.innerHTML = '<p class="effects-placeholder">Select a track to edit its effects</p>';
      return;
    }

    nameEl.textContent = track.name;
    chain.innerHTML = '';

    if (track.effects.length === 0) {
      chain.innerHTML = '<p class="effects-placeholder">No effects \u2014 add one above</p>';
      return;
    }

    track.effects.forEach((fx, i) => {
      const def = EFFECT_DEFS[fx.type];
      if (!def) return;

      const card = document.createElement('div');
      card.className = 'effect-card';

      const header = document.createElement('div');
      header.className = 'effect-card-header';
      const title = document.createElement('span');
      title.className = 'effect-card-title';
      title.textContent = def.label;
      const removeBtn = document.createElement('button');
      removeBtn.className = 'effect-card-remove';
      removeBtn.textContent = '\u00d7';
      removeBtn.addEventListener('click', () => this.removeEffect(i));
      header.append(title, removeBtn);
      card.appendChild(header);

      for (const p of def.params) {
        const row = document.createElement('div');
        row.className = 'effect-param';
        const lbl = document.createElement('label');
        lbl.textContent = p.label;
        const slider = document.createElement('input');
        slider.type = 'range';
        slider.min = p.min; slider.max = p.max; slider.step = p.step;
        slider.value = fx.params[p.key];
        const valSpan = document.createElement('span');
        valSpan.className = 'param-val';
        valSpan.textContent = Number(fx.params[p.key]).toFixed(p.step < 0.1 ? 3 : 1);
        slider.addEventListener('input', () => {
          const v = parseFloat(slider.value);
          this.updateEffectParam(i, p.key, v);
          valSpan.textContent = v.toFixed(p.step < 0.1 ? 3 : 1);
        });
        row.append(lbl, slider, valSpan);
        card.appendChild(row);
      }

      chain.appendChild(card);
    });
  }

  // -- Piano --

  buildPiano() {
    const container = document.getElementById('piano-keyboard');
    container.innerHTML = '';
    const octave = parseInt(document.getElementById('synth-octave').value) || 4;
    const noteNames = ['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'];
    const blacks = new Set([1,3,6,8,10]);

    for (let o = octave; o < octave + 2; o++) {
      for (let i = 0; i < 12; i++) {
        const midi = (o + 1) * 12 + i;
        const isBlack = blacks.has(i);
        const key = document.createElement('div');
        key.className = `piano-key ${isBlack ? 'black' : 'white'}`;
        key.dataset.note = midi;
        if (!isBlack) {
          const lbl = document.createElement('span');
          lbl.className = 'key-label';
          lbl.textContent = noteNames[i] + o;
          key.appendChild(lbl);
        }
        container.appendChild(key);
      }
    }

    let activeNote = null;
    container.addEventListener('mousedown', e => {
      const k = e.target.closest('.piano-key');
      if (!k) return;
      activeNote = parseInt(k.dataset.note);
      this.synth.noteOn(activeNote);
      k.classList.add('active');
    });
    document.addEventListener('mouseup', () => {
      if (activeNote !== null) {
        this.synth.noteOff(activeNote);
        container.querySelectorAll('.active').forEach(k => k.classList.remove('active'));
        activeNote = null;
      }
    });
  }

  highlightKey(note, on) {
    const k = document.querySelector(`.piano-key[data-note="${note}"]`);
    if (k) k.classList.toggle('active', on);
  }

  // -- Time display & playhead --

  updateTimeDisplay(cur, total) {
    document.getElementById('time-current').textContent = formatTime(cur || 0);
    document.getElementById('time-total').textContent = formatTime(total || this.getDuration());
  }

  updatePlayhead(time) {
    const ph = document.getElementById('playhead');
    const duration = this.getDuration();
    if (duration <= 0) { ph.style.display = 'none'; return; }
    const wrapper = document.querySelector('.track-waveform-wrapper');
    if (!wrapper) { ph.style.display = 'none'; return; }
    const wsRect = document.getElementById('workspace').getBoundingClientRect();
    const wRect = wrapper.getBoundingClientRect();
    const x = wRect.left - wsRect.left + (time / duration) * wRect.width;
    ph.style.display = 'block';
    ph.style.left = x + 'px';
  }

  updateMeters() {
    // Track meters
    for (const track of this.tracks) {
      const canvas = document.querySelector(`.strip-meter[data-track-id="${track.id}"]`);
      if (canvas) drawMeter(canvas, this.engine.getTrackLevel(track.id));
    }
    // Master meter
    const masterMeter = document.querySelector('#master-strip .strip-meter');
    if (masterMeter) drawMeter(masterMeter, this.engine.getMasterLevel());
  }

  // ---------- Panel switching ----------

  switchPanel(name) {
    document.querySelectorAll('.panel-tab').forEach(t => t.classList.toggle('active', t.dataset.panel === name));
    document.querySelectorAll('.panel-content').forEach(p => p.classList.toggle('active', p.id === `panel-${name}`));
    if (name === 'effects') this.renderEffectsPanel();
  }

  // ---------- Event setup ----------

  setupUI() {
    document.getElementById('btn-add-track').addEventListener('click', () => this.addEmptyTrack());
    document.getElementById('btn-import').addEventListener('click', () => this.importAudio());
    document.getElementById('btn-record').addEventListener('click', () => this.toggleRecording());
    document.getElementById('btn-demo').addEventListener('click', () => this.loadDemo());
    document.getElementById('btn-play').addEventListener('click', () => this.togglePlay());
    document.getElementById('btn-stop').addEventListener('click', () => this.stop());
    document.getElementById('btn-rewind').addEventListener('click', () => this.rewind());
    document.getElementById('btn-loop').addEventListener('click', () => this.toggleLoop());
    document.getElementById('btn-export').addEventListener('click', () => this.exportWAV());

    document.getElementById('btn-toggle-panel').addEventListener('click', () => {
      const panel = document.getElementById('bottom-panel');
      panel.classList.toggle('collapsed');
      document.getElementById('btn-toggle-panel').innerHTML = panel.classList.contains('collapsed') ? '&#9650;' : '&#9660;';
    });

    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => this.switchPanel(tab.dataset.panel));
    });

    document.getElementById('effect-type-select').addEventListener('change', e => {
      if (e.target.value) { this.addEffect(e.target.value); e.target.value = ''; }
    });

    document.getElementById('master-volume').addEventListener('input', e => {
      this.engine.setMasterVolume(parseFloat(e.target.value));
    });

    document.getElementById('bpm-input').addEventListener('change', () => this.drawRuler());
    document.getElementById('synth-octave').addEventListener('change', () => this.buildPiano());

    // Synth params
    const synthBindings = [
      ['synth-wave', 'waveform', v => v],
      ['synth-attack', 'attack', parseFloat],
      ['synth-decay', 'decay', parseFloat],
      ['synth-sustain', 'sustain', parseFloat],
      ['synth-release', 'release', parseFloat],
    ];
    for (const [id, prop, parse] of synthBindings) {
      document.getElementById(id).addEventListener('input', e => { this.synth[prop] = parse(e.target.value); });
    }

    // Empty state buttons
    document.querySelectorAll('#empty-state [data-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.action;
        if (action === 'add-track') this.addEmptyTrack();
        if (action === 'import') this.importAudio();
        if (action === 'demo') this.loadDemo();
      });
    });

    // Resize
    window.addEventListener('resize', () => { this.drawAllWaveforms(); this.drawRuler(); });

    // Click on waveform to seek
    document.getElementById('tracks-container').addEventListener('click', e => {
      const wrapper = e.target.closest('.track-waveform-wrapper');
      if (!wrapper) return;
      const rect = wrapper.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / rect.width;
      const duration = this.getDuration();
      if (duration <= 0) return;
      const wasPlaying = this.engine.isPlaying;
      if (wasPlaying) this.engine.pause();
      this.engine.playOffset = clamp(ratio * duration, 0, duration);
      this.updatePlayhead(this.engine.playOffset);
      this.updateTimeDisplay(this.engine.playOffset, duration);
      if (wasPlaying) { this.engine.play(this.tracks); }
    });
  }

  setupKeys() {
    document.addEventListener('keydown', e => {
      if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
      if (e.repeat) return;

      switch (e.code) {
        case 'Space': e.preventDefault(); this.togglePlay(); return;
        case 'Escape': this.stop(); return;
        case 'Home': this.rewind(); return;
        case 'KeyI': this.importAudio(); return;
        case 'KeyR': this.toggleRecording(); return;
        case 'KeyE': this.exportWAV(); return;
        case 'KeyT': this.addEmptyTrack(); return;
        case 'KeyL': this.toggleLoop(); return;
        case 'Delete': case 'Backspace': {
          if (this.selectedTrackId) this.removeTrack(this.selectedTrackId);
          return;
        }
      }

      // Piano keys
      const semitone = KEYBOARD_MAP[e.key.toLowerCase()];
      if (semitone !== undefined && !this._keysDown.has(e.key.toLowerCase())) {
        this._keysDown.add(e.key.toLowerCase());
        const octave = parseInt(document.getElementById('synth-octave').value) || 4;
        const note = (octave + 1) * 12 + semitone;
        this.synth.noteOn(note);
        this.highlightKey(note, true);
      }
    });

    document.addEventListener('keyup', e => {
      const key = e.key.toLowerCase();
      const semitone = KEYBOARD_MAP[key];
      if (semitone !== undefined && this._keysDown.has(key)) {
        this._keysDown.delete(key);
        const octave = parseInt(document.getElementById('synth-octave').value) || 4;
        const note = (octave + 1) * 12 + semitone;
        this.synth.noteOff(note);
        this.highlightKey(note, false);
      }
    });
  }

  setupDragDrop() {
    let counter = 0;
    const overlay = document.getElementById('drop-overlay');
    document.addEventListener('dragenter', e => { e.preventDefault(); counter++; overlay.classList.add('visible'); });
    document.addEventListener('dragleave', () => { counter--; if (counter <= 0) { counter = 0; overlay.classList.remove('visible'); } });
    document.addEventListener('dragover', e => e.preventDefault());
    document.addEventListener('drop', e => {
      e.preventDefault(); counter = 0; overlay.classList.remove('visible');
      const files = Array.from(e.dataTransfer.files).filter(f => f.type.startsWith('audio/') || f.name.match(/\.(wav|mp3|ogg|flac|aac|m4a|webm)$/i));
      if (files.length) this.handleFiles(files);
    });
  }

  async setupMIDI() {
    const el = document.getElementById('midi-status');
    try {
      const midi = await navigator.requestMIDIAccess();
      const bind = () => {
        const inputs = Array.from(midi.inputs.values());
        if (inputs.length) {
          el.textContent = `MIDI: ${inputs[0].name}`;
          for (const inp of inputs) inp.onmidimessage = msg => this.handleMIDI(msg);
        } else {
          el.textContent = 'MIDI: No devices';
        }
      };
      bind();
      midi.onstatechange = bind;
    } catch {
      el.textContent = 'MIDI: Not supported';
    }
  }

  handleMIDI(msg) {
    const [status, note, vel] = msg.data;
    const cmd = status >> 4;
    if (cmd === 9 && vel > 0) { this.synth.noteOn(note, vel / 127); this.highlightKey(note, true); }
    else if (cmd === 8 || (cmd === 9 && vel === 0)) { this.synth.noteOff(note); this.highlightKey(note, false); }
  }

  // ---------- Render loop ----------

  renderLoop = () => {
    if (this.engine.isPlaying) {
      const t = this.engine.getCurrentTime();
      const dur = this.getDuration();
      if (dur > 0 && t >= dur && !this.engine.looping) {
        this.stop();
      } else {
        this.updatePlayhead(t);
        this.updateTimeDisplay(t, dur);
      }
    }
    this.updateMeters();
    this._rafId = requestAnimationFrame(this.renderLoop);
  };
}

// ============================================
// Init
// ============================================

const app = new App();
app.init().then(() => {
  app.updateEmptyState();
  app.drawRuler();
});

// Expose globally for inline handlers
window.app = app;
