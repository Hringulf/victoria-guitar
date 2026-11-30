// Web Audio API Karplus-Strong Guitar Synthesizer & Metronome (Offline, Zero Samples)
// Optimized for iOS Safari / iPhone 17 Pro audio unlock & low latency.

export const TUNINGS = [
  { id: 'standard',    name: 'Standard',            openMidi: [40, 45, 50, 55, 59, 64] },
  { id: 'drop_d',      name: 'Drop D',              openMidi: [38, 45, 50, 55, 59, 64] },
  { id: 'eb_standard', name: 'Eb Standard (½ tief)', openMidi: [39, 44, 49, 54, 58, 63] },
  { id: 'open_g',      name: 'Open G',              openMidi: [38, 43, 50, 55, 59, 62] },
  { id: 'dadgad',      name: 'DADGAD',              openMidi: [38, 45, 50, 55, 57, 62] }
];

const INTL_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const DE_NOTES   = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'B', 'H'];

export function midiToFreq(midi) {
  return 440.0 * Math.pow(2, (midi - 69) / 12);
}

export function noteName(midi, notation = 'german', includeOctave = false) {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  const base = notation === 'german' ? DE_NOTES[pc] : INTL_NOTES[pc];
  return includeOctave ? `${base}${oct}` : base;
}

export function localizeChordName(name, notation = 'german') {
  if (!name || notation !== 'german') return name || '';
  if (name.startsWith('B') && !name.startsWith('Bb')) {
    return 'H' + name.slice(1);
  }
  return name;
}

export function getTuningById(id) {
  return TUNINGS.find((t) => t.id === id) || TUNINGS[0];
}

export function tuningMidi(tuning, stringNum, fret) {
  const idx = Math.max(0, Math.min(5, 6 - stringNum));
  return tuning.openMidi[idx] + fret;
}

export function nearestMidiAndCents(freq) {
  if (!freq || freq < 20) return { midi: 69, cents: 0 };
  const exact = 69 + 12 * Math.log2(freq / 440);
  const midi = Math.round(exact);
  const cents = (exact - midi) * 100;
  return { midi, cents };
}

export class GuitarAudioEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.unlocked = false;
    this.bufferCache = new Map();
  }

  unlock() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx({ latencyHint: 'interactive' });
      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = 0.85;
      this.masterGain.connect(this.ctx.destination);
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    if (!this.unlocked) {
      // Play a silent 1-sample buffer to reliably unlock iOS Safari hardware audio
      try {
        const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        const src = this.ctx.createBufferSource();
        src.buffer = silent;
        src.connect(this.masterGain);
        src.start(0);
        this.unlocked = true;
      } catch (_) {}
    }
    return true;
  }

  /**
   * Generates a Karplus-Strong plucked guitar AudioBuffer with fractional delay
   * (accurate intonation up to fret 24) and Acoustic vs Electric tone shaping.
   */
  _getPluckBuffer(freq, mode, electricTone) {
    const sr = this.ctx.sampleRate;
    const key = `${Math.round(freq * 10)}-${mode}-${electricTone}`;
    if (this.bufferCache.has(key)) {
      return this.bufferCache.get(key);
    }

    const durationSec = mode === 'electric' ? 2.4 : 2.0;
    const totalSamples = Math.floor(sr * durationSec);
    const audioBuf = this.ctx.createBuffer(1, totalSamples, sr);
    const out = audioBuf.getChannelData(0);

    const exactPeriod = Math.max(12, (sr / freq) - 0.5);
    const len = Math.floor(exactPeriod);
    const frac = exactPeriod - len;
    const delayLine = new Float32Array(len + 1);

    // Excitation: filtered noise + pick-position comb filter
    let lastNoise = 0;
    const smooth = mode === 'acoustic' ? 0.56 : 0.34;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      lastNoise = lastNoise * smooth + white * (1 - smooth);
      delayLine[i] = lastNoise;
    }

    const pickPos = mode === 'acoustic' ? 0.26 : 0.14;
    const pickOffset = Math.max(1, Math.min(len - 1, Math.floor(len * pickPos)));
    for (let i = len - 1; i >= pickOffset; i--) {
      delayLine[i] -= 0.65 * delayLine[i - pickOffset];
    }

    let mean = 0;
    for (let i = 0; i < len; i++) mean += delayLine[i];
    mean /= len;
    for (let i = 0; i < len; i++) delayLine[i] -= mean;

    const freqFactor = Math.min(1, Math.max(0, (freq - 82) / 1050));
    let decay, brightness;
    if (mode === 'acoustic') {
      decay = 0.9960 - freqFactor * 0.0046;
      brightness = 0.48;
    } else {
      const sustainBoost = electricTone === 'lead' ? 0.0020 : (electricTone === 'crunch' ? 0.0012 : 0);
      decay = Math.min(0.9990, (0.9974 - freqFactor * 0.0032) + sustainBoost);
      brightness = electricTone === 'clean' ? 0.62 : 0.72;
    }

    let readIdx = 0;
    let prev = 0;
    let lpState = 0;
    let body1 = 0;
    let body2 = 0;
    const fadeLen = Math.floor(sr * 0.08);

    for (let i = 0; i < totalSamples; i++) {
      const nextIdx = (readIdx + 1) % len;
      const cur = delayLine[readIdx];
      const nxt = delayLine[nextIdx];
      const interp = cur + (nxt - cur) * (1 - frac);

      const filtered = (brightness * interp + (1 - brightness) * prev) * decay;
      prev = interp;
      delayLine[readIdx] = filtered;
      readIdx = nextIdx;

      let sample = interp * 0.55;
      if (mode === 'acoustic') {
        body1 += 0.11 * (sample - body1);
        body2 += 0.03 * (sample - body2);
        sample = sample * 0.86 + (body1 - body2) * 0.45;
      } else if (electricTone === 'clean') {
        lpState += 0.45 * (sample - lpState);
        sample = lpState * 1.1;
      } else if (electricTone === 'crunch') {
        const d = sample * 3.8;
        const c = Math.tanh(d + 0.14 * d * d) * 0.52;
        lpState += 0.34 * (c - lpState);
        sample = lpState;
      } else {
        const d = sample * 7.2;
        const c = Math.tanh(d) * 0.46;
        lpState += 0.28 * (c - lpState);
        sample = lpState;
      }

      if (i > totalSamples - fadeLen) {
        sample *= (totalSamples - i) / fadeLen;
      }
      out[i] = sample;
    }

    if (this.bufferCache.size > 140) {
      const oldestKey = this.bufferCache.keys().next().value;
      this.bufferCache.delete(oldestKey);
    }
    this.bufferCache.set(key, audioBuf);
    return audioBuf;
  }

  pluck(freq, mode = 'electric', electricTone = 'lead', velocity = 0.85, delaySec = 0) {
    if (!this.unlock() || !this.ctx) return;
    const buf = this._getPluckBuffer(freq, mode, electricTone);
    const src = this.ctx.createBufferSource();
    const gain = this.ctx.createGain();
    src.buffer = buf;
    gain.gain.value = Math.max(0.15, Math.min(1.0, velocity));
    src.connect(gain);
    gain.connect(this.masterGain);
    src.start(this.ctx.currentTime + Math.max(0, delaySec));
  }

  strum(noteFreqPairs, direction = 'down', mode = 'electric', electricTone = 'lead', accent = false) {
    if (!noteFreqPairs || !noteFreqPairs.length) return;
    if (!this.unlock() || !this.ctx) return;

    const ordered = [...noteFreqPairs].sort((a, b) =>
      direction === 'up' ? (a.string - b.string) : (b.string - a.string)
    );

    let stepSec = 0;
    if (direction === 'down') stepSec = mode === 'acoustic' ? 0.020 : 0.012;
    else if (direction === 'up') stepSec = mode === 'acoustic' ? 0.016 : 0.010;

    const baseVel = accent ? 0.92 : 0.76;
    ordered.forEach((item, idx) => {
      const vel = Math.max(0.50, baseVel - idx * 0.03);
      this.pluck(item.freq, mode, electricTone, vel, idx * stepSec);
    });
  }

  playMetronomeClick(accent = false) {
    if (!this.unlock() || !this.ctx) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, now);
    gain.gain.setValueAtTime(accent ? 0.34 : 0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }
}
