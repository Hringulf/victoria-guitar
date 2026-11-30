import { nearestMidiAndCents } from './audio.js';

export class WebPitchTuner {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.isRunning = false;
    this.ctx = null;
    this.stream = null;
    this.analyser = null;
    this.rafId = null;
    this.buf = new Float32Array(4096);
    this.smoothedFreq = 0;
  }

  async start() {
    if (this.isRunning) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this.onUpdate({
        isRunning: false,
        status: 'Mikrofonzugriff wird von diesem Browser-Kontext nicht unterstützt (HTTPS erforderlich). Nutze unten die Referenztöne!'
      });
      return;
    }

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AudioCtx();
      const source = this.ctx.createMediaStreamSource(this.stream);
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 4096;
      source.connect(this.analyser);

      this.isRunning = true;
      this.smoothedFreq = 0;
      this.onUpdate({ isRunning: true, status: 'Hört zu… Schlage eine einzelne Saite klar an.' });
      this._loop();
    } catch (err) {
      this.stop();
      this.onUpdate({
        isRunning: false,
        status: 'Mikrofonzugriff abgelehnt oder nicht verfügbar. Zum Üben wird kein Mikrofon benötigt.'
      });
    }
  }

  stop() {
    this.isRunning = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.analyser = null;
    this.smoothedFreq = 0;
    this.onUpdate({
      isRunning: false,
      midi: null,
      freq: 0,
      cents: 0,
      level: 0,
      status: 'Stimmgerät ist deaktiviert.'
    });
  }

  _loop() {
    if (!this.isRunning || !this.analyser) return;
    this.analyser.getFloatTimeDomainData(this.buf);

    let sumSq = 0;
    for (let i = 0; i < this.buf.length; i++) sumSq += this.buf[i] * this.buf[i];
    const rms = Math.sqrt(sumSq / this.buf.length);
    const level = Math.min(1, rms * 8);

    if (rms > 0.01) {
      const freq = this._yinDetect(this.buf, this.ctx.sampleRate, 65, 1400);
      if (freq) {
        if (!this.smoothedFreq || Math.abs(freq - this.smoothedFreq) / this.smoothedFreq > 0.08) {
          this.smoothedFreq = freq;
        } else {
          this.smoothedFreq = this.smoothedFreq * 0.65 + freq * 0.35;
        }
        const { midi, cents } = nearestMidiAndCents(this.smoothedFreq);
        this.onUpdate({
          isRunning: true,
          midi,
          freq: this.smoothedFreq,
          cents: Math.max(-50, Math.min(50, cents)),
          level,
          status: 'Hört zu…'
        });
      }
    } else {
      this.onUpdate({ isRunning: true, level });
    }

    this.rafId = requestAnimationFrame(() => this._loop());
  }

  _yinDetect(samples, sr, minFreq, maxFreq) {
    const half = samples.length >> 1;
    const minTau = Math.max(2, Math.floor(sr / maxFreq));
    const maxTau = Math.min(half - 1, Math.floor(sr / minFreq));
    if (maxTau <= minTau) return null;

    const diff = new Float32Array(maxTau + 1);
    for (let tau = minTau; tau <= maxTau; tau++) {
      let sum = 0;
      for (let i = 0; i < half; i += 2) {
        const d = samples[i] - samples[i + tau];
        sum += d * d;
      }
      diff[tau] = sum;
    }

    const cmndf = new Float32Array(maxTau + 1);
    cmndf.fill(1);
    let running = 0;
    for (let tau = 1; tau <= maxTau; tau++) {
      running += diff[tau];
      if (tau >= minTau && running > 0) {
        cmndf[tau] = (diff[tau] * tau) / running;
      }
    }

    let bestTau = -1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < 0.16) {
        while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) tau++;
        bestTau = tau;
        break;
      }
    }
    if (bestTau <= minTau || bestTau >= maxTau) return null;

    const s0 = cmndf[bestTau - 1];
    const s1 = cmndf[bestTau];
    const s2 = cmndf[bestTau + 1];
    const denom = 2 * s1 - s2 - s0;
    let refined = bestTau;
    if (Math.abs(denom) > 1e-6) {
      refined += (s2 - s0) / (2 * denom);
    }
    return refined > 0 ? sr / refined : null;
  }
}
