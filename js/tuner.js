import { nearestMidiAndCents } from './audio.js';

export class WebPitchTuner {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.isRunning = false;
    this.isStarting = false;
    this.ctx = null;
    this.stream = null;
    this.analyser = null;
    this.rafId = null;
    this.buf = new Float32Array(4096);
    this.smoothedFreq = 0;
  }

  /**
   * Must be called directly and synchronously inside a user click/tap event handler!
   * Creates & resumes AudioContext and invokes getUserMedia BEFORE any await so
   * iOS Safari & Standalone Home-Screen PWAs preserve the user gesture.
   */
  start() {
    if (this.isRunning || this.isStarting) return;

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      this.onUpdate({
        isRunning: false,
        status: 'Mikrofonzugriff in diesem Modus blockiert (HTTPS erforderlich). Bitte in iOS unter Einstellungen → Safari → Mikrofon erlauben oder unten die Referenztöne nutzen.'
      });
      return;
    }

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      this.onUpdate({
        isRunning: false,
        status: 'Web Audio API wird von diesem Browser nicht unterstützt.'
      });
      return;
    }

    this.isStarting = true;
    this.onUpdate({
      isRunning: false,
      status: 'Mikrofon wird aktiviert… Bitte Zugriff erlauben.'
    });

    // 1. Synchronously create & resume AudioContext inside the click gesture
    let ctx;
    let resumePromise;
    try {
      ctx = new AudioCtx();
      this.ctx = ctx;
      resumePromise = ctx.state === 'suspended' ? ctx.resume() : Promise.resolve();
    } catch (err) {
      this.isStarting = false;
      this.onUpdate({
        isRunning: false,
        status: `AudioContext konnte nicht erstellt werden (${err?.message || 'Unbekannter Fehler'}).`
      });
      return;
    }

    // 2. Synchronously invoke getUserMedia inside the exact same click gesture
    const constraints = {
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false
      }
    };

    let mediaPromise;
    try {
      mediaPromise = navigator.mediaDevices.getUserMedia(constraints);
    } catch (err) {
      this._handleError(err);
      return;
    }

    mediaPromise
      .catch((err) => {
        // Fallback if specific audio constraints are rejected on some iOS versions
        if (err && (err.name === 'OverconstrainedError' || err.name === 'TypeError')) {
          return navigator.mediaDevices.getUserMedia({ audio: true });
        }
        throw err;
      })
      .then(async (stream) => {
        if (!this.isStarting) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        this.stream = stream;

        // Ensure AudioContext is running on iOS after permission prompt closes
        await resumePromise.catch(() => {});
        if (ctx.state === 'suspended') {
          await ctx.resume().catch(() => {});
        }

        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 4096;
        analyser.smoothingTimeConstant = 0;
        source.connect(analyser);

        this.analyser = analyser;
        this.isStarting = false;
        this.isRunning = true;
        this.smoothedFreq = 0;

        const actualSR = ctx.sampleRate || 48000;
        this.onUpdate({
          isRunning: true,
          status: `Hört zu (${Math.round(actualSR / 1000)} kHz)… Schlage eine einzelne Saite klar an.`
        });
        this._loop();
      })
      .catch((err) => {
        this._handleError(err);
      });
  }

  _handleError(err) {
    this.stop();
    const name = err?.name || '';
    let msg;
    if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
      msg = 'Mikrofonzugriff verweigert. Bitte in iOS unter Einstellungen → Safari → Mikrofon auf „Erlauben“ stellen (zum normalen Üben ist kein Mikrofon nötig).';
    } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
      msg = 'Kein Mikrofon gefunden. Prüfe die iPhone-Audio-Einstellungen oder nutze unten die Referenztöne.';
    } else if (name === 'NotReadableError' || name === 'AbortError') {
      msg = 'Mikrofon wird gerade von einer anderen App blockiert. Bitte kurz schließen und erneut versuchen.';
    } else {
      msg = `Mikrofon konnte nicht gestartet werden (${name || err?.message || 'Fehler'}). Bitte in iOS unter Einstellungen → Safari → Mikrofon erlauben.`;
    }
    this.onUpdate({
      isRunning: false,
      midi: null,
      freq: 0,
      cents: 0,
      level: 0,
      status: msg
    });
  }

  stop() {
    this.isRunning = false;
    this.isStarting = false;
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
    if (!this.isRunning || !this.analyser || !this.ctx) return;

    // On iOS, if AudioContext gets re-suspended after backgrounding, try resuming
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    this.analyser.getFloatTimeDomainData(this.buf);

    let sumSq = 0;
    for (let i = 0; i < this.buf.length; i++) sumSq += this.buf[i] * this.buf[i];
    const rms = Math.sqrt(sumSq / this.buf.length);
    const level = Math.min(1, rms * 8);

    // Use actual AudioContext sampleRate (typically 48000 Hz on iPhone 17 Pro)
    const sampleRate = this.ctx.sampleRate || 48000;

    if (rms > 0.009) {
      const freq = this._yinDetect(this.buf, sampleRate, 65, 1400);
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
          level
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
