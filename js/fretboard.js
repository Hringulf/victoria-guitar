import { noteName, tuningMidi } from './audio.js';

export class InteractiveFretboard {
  constructor(canvas, onPluck) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.onPluck = onPluck;

    this.state = {
      mode: 'electric',
      tuning: null,
      visibleFrets: 24,
      notation: 'german',
      showNoteNames: true,
      showFretNumbers: true,
      showFingerings: true,
      markers: [],        // [{ string, fret, finger, isRoot, isLivePluck }]
      mutedStrings: new Set(),
      barre: null,        // { fret, fromString, toString }
      vibratingStrings: new Set()
    };

    this._layout = null;
    this._bindEvents();
  }

  _bindEvents() {
    let downPos = null;
    this.canvas.addEventListener('pointerdown', (e) => {
      downPos = { x: e.clientX, y: e.clientY };
    });

    this.canvas.addEventListener('pointerup', (e) => {
      if (!downPos || !this._layout) return;
      const dx = Math.abs(e.clientX - downPos.x);
      const dy = Math.abs(e.clientY - downPos.y);
      downPos = null;
      // Ignore horizontal scroll drags
      if (dx > 12 || dy > 14) return;

      const rect = this.canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const hit = this._hitTest(x, y);
      if (hit && this.onPluck) {
        this.onPluck(hit.string, hit.fret);
      }
    });
  }

  update(partial) {
    Object.assign(this.state, partial);
    this.render();
  }

  _computeFretEdges(fretCount, width) {
    const weights = [];
    for (let f = 1; f <= fretCount; f++) {
      weights.push(Math.pow(0.964, f - 1));
    }
    const sum = weights.reduce((a, b) => a + b, 0);
    const edges = [0];
    let acc = 0;
    for (const w of weights) {
      acc += (w / sum) * width;
      edges.push(acc);
    }
    return edges;
  }

  _hitTest(x, y) {
    const L = this._layout;
    if (!L) return null;

    // Nearest string (1 = top, 6 = bottom)
    let bestString = 1;
    let bestDist = Infinity;
    for (let s = 1; s <= 6; s++) {
      const sy = L.stringY(s);
      const d = Math.abs(y - sy);
      if (d < bestDist) {
        bestDist = d;
        bestString = s;
      }
    }
    if (bestDist > 26) return null;

    // Open string area (left of nut inner edge)
    if (x < L.boardStartX) {
      return { string: bestString, fret: 0 };
    }

    // Frets 1..visibleFrets
    for (let f = 1; f <= L.fretCount; f++) {
      const x1 = L.boardStartX + L.fretEdges[f - 1];
      const x2 = L.boardStartX + L.fretEdges[f];
      if (x >= x1 && x <= x2) {
        return { string: bestString, fret: f };
      }
    }
    return null;
  }

  render() {
    const { state, canvas, ctx } = this;
    if (!state.tuning) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const isLandscape = window.innerWidth > window.innerHeight;
    const minW = state.visibleFrets === 24
      ? (isLandscape ? Math.max(760, canvas.parentElement?.clientWidth || 760) : 920)
      : (isLandscape ? Math.max(660, canvas.parentElement?.clientWidth || 660) : 640);

    const cssW = Math.max(minW, canvas.parentElement?.clientWidth || minW);
    const cssH = isLandscape ? 196 : 216;

    canvas.style.width = `${cssW}px`;
    canvas.style.height = `${cssH}px`;
    if (canvas.width !== Math.round(cssW * dpr) || canvas.height !== Math.round(cssH * dpr)) {
      canvas.width = Math.round(cssW * dpr);
      canvas.height = Math.round(cssH * dpr);
    }

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, cssW, cssH);

    const openStripW = 36;
    const nutW = state.mode === 'electric' ? 30 : 16;
    const topPad = 14;
    const bottomPad = state.showFretNumbers ? 24 : 10;
    const boardH = cssH - topPad - bottomPad;
    const boardStartX = openStripW + nutW;
    const fretAreaW = cssW - boardStartX - 10;
    const fretCount = state.visibleFrets;
    const fretEdges = this._computeFretEdges(fretCount, fretAreaW);

    const stringY = (s) => {
      const inset = 15;
      return topPad + inset + ((s - 1) / 5) * (boardH - inset * 2);
    };
    const fretCenterX = (f) => {
      if (f === 0) return openStripW * 0.5;
      return boardStartX + (fretEdges[f - 1] + fretEdges[f]) * 0.5;
    };

    this._layout = { boardStartX, fretEdges, fretCount, stringY, fretCenterX };

    const boardRect = { x: boardStartX, y: topPad, w: fretAreaW, h: boardH };

    // 1. Fretboard Wood (JEM77 Maple vs Acoustic Rosewood)
    if (state.mode === 'electric') {
      const grad = ctx.createLinearGradient(0, boardRect.y, 0, boardRect.y + boardRect.h);
      grad.addColorStop(0, '#f0d9ab');
      grad.addColorStop(0.35, '#e6c88e');
      grad.addColorStop(0.7, '#dcb879');
      grad.addColorStop(1, '#ebd09c');
      this._roundRect(ctx, boardRect.x, boardRect.y, boardRect.w, boardRect.h, 4);
      ctx.fillStyle = grad;
      ctx.fill();

      // Subtle maple woodgrain
      ctx.strokeStyle = 'rgba(170, 130, 68, 0.12)';
      ctx.lineWidth = 1;
      for (let i = 0; i < 16; i++) {
        const gy = boardRect.y + (i / 16) * boardRect.h;
        ctx.beginPath();
        ctx.moveTo(boardRect.x, gy);
        ctx.bezierCurveTo(
          boardRect.x + boardRect.w * 0.33, gy + 2.5,
          boardRect.x + boardRect.w * 0.66, gy - 2.5,
          boardRect.x + boardRect.w, gy + ((i % 3) - 1) * 2
        );
        ctx.stroke();
      }

      // Cosmo-Black dark binding
      this._roundRect(ctx, boardRect.x, boardRect.y, boardRect.w, boardRect.h, 4);
      ctx.strokeStyle = '#1e2536';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      const grad = ctx.createLinearGradient(0, boardRect.y, 0, boardRect.y + boardRect.h);
      grad.addColorStop(0, '#4a2b1e');
      grad.addColorStop(0.4, '#381f15');
      grad.addColorStop(0.75, '#2d1810');
      grad.addColorStop(1, '#412519');
      this._roundRect(ctx, boardRect.x, boardRect.y, boardRect.w, boardRect.h, 4);
      ctx.fillStyle = grad;
      ctx.fill();

      // Rosewood grain streaks
      ctx.strokeStyle = 'rgba(20, 8, 4, 0.28)';
      ctx.lineWidth = 1.2;
      for (let i = 0; i < 18; i++) {
        const gy = boardRect.y + (i / 18) * boardRect.h;
        ctx.beginPath();
        ctx.moveTo(boardRect.x, gy);
        ctx.bezierCurveTo(
          boardRect.x + boardRect.w * 0.3, gy - 2,
          boardRect.x + boardRect.w * 0.7, gy + 2,
          boardRect.x + boardRect.w, gy + (i % 2 === 0 ? 1.5 : -1.5)
        );
        ctx.stroke();
      }

      // Warm cream acoustic binding
      this._roundRect(ctx, boardRect.x, boardRect.y, boardRect.w, boardRect.h, 4);
      ctx.strokeStyle = 'rgba(220, 190, 145, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }

    // 2. Inlays: Blue Tree-of-Life Vine (JEM77) vs Mother-of-Pearl Dots (Acoustic)
    if (state.mode === 'electric') {
      this._drawTreeOfLife(ctx, boardRect, fretCount, fretCenterX);
    } else {
      this._drawAcousticDots(ctx, boardRect, fretCount, fretCenterX);
    }

    // 3. Fretwires
    for (let f = 1; f <= fretCount; f++) {
      const fx = boardStartX + fretEdges[f];
      ctx.beginPath();
      ctx.moveTo(fx, boardRect.y + 1);
      ctx.lineTo(fx, boardRect.y + boardRect.h - 1);
      ctx.strokeStyle = state.mode === 'electric' ? '#262d3d' : '#b8b1a0';
      ctx.lineWidth = state.mode === 'electric' ? 2.8 : 2.4;
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(fx - 0.6, boardRect.y + 1);
      ctx.lineTo(fx - 0.6, boardRect.y + boardRect.h - 1);
      ctx.strokeStyle = state.mode === 'electric' ? 'rgba(165, 185, 220, 0.45)' : 'rgba(255, 255, 255, 0.42)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // 4. Nut (Cosmo-Black Locking Nut vs Bone Nut)
    const nutX = boardStartX - nutW;
    if (state.mode === 'electric') {
      const ng = ctx.createLinearGradient(nutX, 0, nutX + nutW, 0);
      ng.addColorStop(0, '#222836');
      ng.addColorStop(0.5, '#3b4459');
      ng.addColorStop(1, '#181d28');
      this._roundRect(ctx, nutX, topPad - 2, nutW, boardH + 4, 3);
      ctx.fillStyle = ng;
      ctx.fill();
      ctx.strokeStyle = 'rgba(110, 145, 210, 0.5)';
      ctx.lineWidth = 1;
      ctx.stroke();

      // 3 Locking clamp blocks + hex screws
      for (let pair = 0; pair < 3; pair++) {
        const y1 = stringY(pair * 2 + 1) - 6;
        const y2 = stringY(pair * 2 + 2) + 6;
        this._roundRect(ctx, nutX + 4, y1, nutW - 8, y2 - y1, 2);
        ctx.fillStyle = '#121620';
        ctx.fill();
        ctx.strokeStyle = 'rgba(120, 140, 175, 0.5)';
        ctx.lineWidth = 0.8;
        ctx.stroke();

        const bx = nutX + nutW * 0.5;
        const by = (y1 + y2) * 0.5;
        ctx.beginPath();
        ctx.arc(bx, by, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#4e5970';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(bx, by, 1.3, 0, Math.PI * 2);
        ctx.fillStyle = '#07090d';
        ctx.fill();
      }
    } else {
      const bg = ctx.createLinearGradient(nutX, 0, nutX + nutW, 0);
      bg.addColorStop(0, '#f5efe0');
      bg.addColorStop(1, '#e1d5bc');
      this._roundRect(ctx, nutX, topPad - 1, nutW, boardH + 2, 2.5);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.35)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
    }

    // 5. Six Strings
    for (let s = 1; s <= 6; s++) {
      const sy = stringY(s);
      const thick = 1.0 + (s - 1) * 0.40;
      const isVib = state.vibratingStrings.has(s);

      // Shadow
      ctx.beginPath();
      ctx.moveTo(openStripW, sy + 1.8);
      ctx.lineTo(boardStartX + fretAreaW, sy + 1.8);
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.28)';
      ctx.lineWidth = thick;
      ctx.stroke();

      if (isVib) {
        ctx.beginPath();
        ctx.moveTo(openStripW, sy);
        ctx.lineTo(boardStartX + fretAreaW, sy);
        ctx.strokeStyle = state.mode === 'electric'
          ? 'rgba(65, 175, 255, 0.50)'
          : 'rgba(250, 198, 85, 0.50)';
        ctx.lineWidth = thick + 4.5;
        ctx.stroke();
      }

      ctx.beginPath();
      ctx.moveTo(openStripW, sy);
      if (isVib) {
        ctx.quadraticCurveTo(boardStartX + fretAreaW * 0.5, sy - 2, boardStartX + fretAreaW, sy);
      } else {
        ctx.lineTo(boardStartX + fretAreaW, sy);
      }
      if (state.mode === 'acoustic') {
        ctx.strokeStyle = s >= 4 ? '#d6a86c' : '#e2e2e6';
      } else {
        ctx.strokeStyle = s >= 4 ? '#b8c0ce' : '#dce3f0';
      }
      ctx.lineWidth = thick;
      ctx.stroke();
    }

    // 6. Barre Bar (when viewing a Barre chord)
    if (state.barre && state.barre.fret <= fretCount) {
      const bx = fretCenterX(state.barre.fret);
      const yTop = stringY(Math.min(state.barre.fromString, state.barre.toString));
      const yBot = stringY(Math.max(state.barre.fromString, state.barre.toString));
      const barCol = state.mode === 'electric' ? 'rgba(30, 115, 245, 0.45)' : 'rgba(225, 145, 46, 0.48)';
      this._roundRect(ctx, bx - 10, yTop - 10, 20, (yBot - yTop) + 20, 10);
      ctx.fillStyle = barCol;
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    // 7. Open String Labels / Muted X / Open Active Markers
    const markerMap = new Map();
    for (const m of state.markers) {
      markerMap.set(`${m.string}-${m.fret}`, m);
    }

    for (let s = 1; s <= 6; s++) {
      const sy = stringY(s);
      const ox = openStripW * 0.5;
      const openMarker = markerMap.get(`${s}-0`);
      const isMuted = state.mutedStrings.has(s);
      const label = noteName(tuningMidi(state.tuning, s, 0), state.notation, false);

      if (openMarker) {
        this._drawMarker(ctx, ox, sy, openMarker, label, 22, state);
      } else if (isMuted) {
        ctx.fillStyle = 'rgba(248, 113, 113, 0.92)';
        ctx.font = '700 15px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('×', ox, sy);
      } else {
        this._roundRect(ctx, ox - 12, sy - 9, 24, 18, 4);
        ctx.fillStyle = 'rgba(0, 0, 0, 0.34)';
        ctx.fill();
        ctx.fillStyle = state.mode === 'electric' ? '#adc3eb' : '#d6bfa8';
        ctx.font = '700 11px ui-monospace, SFMono-Regular, monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(label, ox, sy + 0.5);
      }
    }

    // 8. Fretted Active Note Markers (1..fretCount)
    for (const m of state.markers) {
      if (m.fret < 1 || m.fret > fretCount) continue;
      const cx = fretCenterX(m.fret);
      const cy = stringY(m.string);
      const cellW = fretEdges[m.fret] - fretEdges[m.fret - 1];
      const dia = Math.min(26, Math.max(19, cellW - 4));
      const label = noteName(tuningMidi(state.tuning, m.string, m.fret), state.notation, false);
      this._drawMarker(ctx, cx, cy, m, label, dia, state);
    }

    // 9. Fret Numbers (Bottom)
    if (state.showFretNumbers) {
      const landmarks = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
      const yNum = topPad + boardH + 13;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (let f = 1; f <= fretCount; f++) {
        const cx = fretCenterX(f);
        const isMark = landmarks.has(f);
        ctx.font = isMark
          ? '700 11px ui-monospace, SFMono-Regular, monospace'
          : '500 10px ui-monospace, SFMono-Regular, monospace';
        ctx.fillStyle = isMark
          ? (state.mode === 'electric' ? '#60a5fa' : '#f5be66')
          : (state.mode === 'electric' ? 'rgba(173, 195, 235, 0.65)' : 'rgba(214, 191, 168, 0.65)');
        ctx.fillText(String(f), cx, yNum);
      }
    }

    ctx.restore();
  }

  _drawMarker(ctx, cx, cy, m, noteLabel, dia, state) {
    const r = dia * 0.5;
    let fill;
    if (m.isLivePluck) {
      fill = state.mode === 'electric' ? '#14c8f2' : '#facc15';
    } else if (m.isRoot) {
      fill = state.mode === 'electric' ? '#1747d1' : '#c75b1e';
    } else {
      fill = state.mode === 'electric' ? '#2072f5' : '#e08e2e';
    }

    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.55)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();

    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = m.isRoot ? 2.1 : 1.5;
    ctx.stroke();

    const hasFinger = state.showFingerings && m.finger && m.finger > 0;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff';

    if (state.showNoteNames) {
      ctx.font = `800 ${dia < 22 ? 9.5 : 10.5}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillText(noteLabel, cx, cy + 0.5);
    } else if (hasFinger) {
      ctx.font = '800 11.5px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(String(m.finger), cx, cy + 0.5);
    }

    // Compact white finger badge when both Note Names & Fingerings are enabled
    if (state.showNoteNames && hasFinger) {
      const bx = cx + r * 0.72;
      const by = cy - r * 0.72;
      ctx.beginPath();
      ctx.arc(bx, by, 6.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.strokeStyle = fill;
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.fillStyle = '#111827';
      ctx.font = '900 8px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(String(m.finger), bx, by + 0.5);
    }
  }

  _drawTreeOfLife(ctx, rect, fretCount, fretCenterX) {
    const midY = rect.y + rect.h * 0.5;
    const amp = rect.h * 0.21;

    // Continuous sinuous vine stem
    ctx.beginPath();
    for (let f = 1; f <= fretCount; f++) {
      const x = fretCenterX(f);
      const y = midY + Math.sin(f * 0.68) * amp;
      if (f === 1) {
        ctx.moveTo(x, y);
      } else {
        const px = fretCenterX(f - 1);
        const py = midY + Math.sin((f - 1) * 0.68) * amp;
        const cx = (px + x) * 0.5;
        ctx.bezierCurveTo(cx, py, cx, y, x, y);
      }
    }
    ctx.strokeStyle = 'rgba(28, 76, 188, 0.30)';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.stroke();

    ctx.strokeStyle = 'rgba(115, 190, 255, 0.20)';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    const blossoms = new Set([3, 5, 7, 9, 12, 15, 17, 19, 21, 24]);
    for (let f = 1; f <= fretCount; f++) {
      const x = fretCenterX(f);
      const y = midY + Math.sin(f * 0.68) * amp;
      const dir = f % 2 === 0 ? -1 : 1;
      const leafLen = Math.max(7, Math.min(14, rect.h * 0.08));

      // Leaf
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x - 5, y + dir * leafLen * 0.65, x + leafLen * 0.45, y + dir * leafLen);
      ctx.quadraticCurveTo(x + 5, y + dir * leafLen * 0.45, x, y);
      ctx.fillStyle = 'rgba(30, 92, 210, 0.26)';
      ctx.fill();

      // Floral blossom at landmark frets
      if (blossoms.has(f)) {
        const r = (f === 12 || f === 24) ? 9.5 : 7.0;
        for (let p = 0; p < 5; p++) {
          const ang = (p * 72 + f * 15) * (Math.PI / 180);
          const tx = x + Math.cos(ang) * r;
          const ty = y + Math.sin(ang) * r;
          const c1x = x + Math.cos(ang - 0.5) * r * 0.65;
          const c1y = y + Math.sin(ang - 0.5) * r * 0.65;
          const c2x = x + Math.cos(ang + 0.5) * r * 0.65;
          const c2y = y + Math.sin(ang + 0.5) * r * 0.65;
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.quadraticCurveTo(c1x, c1y, tx, ty);
          ctx.quadraticCurveTo(c2x, c2y, x, y);
          ctx.fillStyle = 'rgba(40, 112, 240, 0.30)';
          ctx.fill();
        }
        ctx.beginPath();
        ctx.arc(x, y, 2.0, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(210, 238, 255, 0.45)';
        ctx.fill();
      }
    }
  }

  _drawAcousticDots(ctx, rect, fretCount, fretCenterX) {
    const singles = new Set([3, 5, 7, 9, 15, 17, 19, 21]);
    const doubles = new Set([12, 24]);
    for (let f = 1; f <= fretCount; f++) {
      const x = fretCenterX(f);
      let pts = [];
      if (singles.has(f)) pts = [[x, rect.y + rect.h * 0.5]];
      else if (doubles.has(f)) pts = [[x, rect.y + rect.h * 0.28], [x, rect.y + rect.h * 0.72]];
      else continue;

      for (const [px, py] of pts) {
        const g = ctx.createRadialGradient(px - 1.5, py - 1.5, 0.8, px, py, 5.5);
        g.addColorStop(0, '#faf6ec');
        g.addColorStop(0.65, '#d7d1c3');
        g.addColorStop(1, '#ede6d6');
        ctx.beginPath();
        ctx.arc(px, py, 4.8, 0, Math.PI * 2);
        ctx.fillStyle = g;
        ctx.fill();
        ctx.strokeStyle = 'rgba(0,0,0,0.3)';
        ctx.lineWidth = 0.6;
        ctx.stroke();
      }
    }
  }

  _roundRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
}

export function renderMiniChordCanvas(canvas, chord, mode) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = 128;
  const h = 84;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  canvas.style.width = `${w}px`;
  canvas.style.height = `${h}px`;

  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);

  const accent = mode === 'electric' ? '#2563eb' : '#d98a36';
  const left = 24, right = 10, top = 14, bottom = 6;
  const gw = w - left - right;
  const gh = h - top - bottom;
  const fretsToShow = 4;
  const sStep = gw / 5;
  const fStep = gh / fretsToShow;
  const minFret = Math.max(1, chord.baseFret || 1);

  if (minFret === 1) {
    ctx.beginPath();
    ctx.moveTo(left, top);
    ctx.lineTo(left + gw, top);
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 3;
    ctx.stroke();
  } else {
    ctx.fillStyle = 'rgba(255,255,255,0.78)';
    ctx.font = '700 9.5px ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(`${minFret}fr`, 11, top + fStep * 0.5);
  }

  for (let f = 0; f <= fretsToShow; f++) {
    const y = top + f * fStep;
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(left + gw, y);
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  for (let s = 0; s < 6; s++) {
    const x = left + s * sStep;
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, top + gh);
    ctx.strokeStyle = 'rgba(255,255,255,0.32)';
    ctx.lineWidth = 1;
    ctx.stroke();
  }

  if (chord.barre) {
    const rel = chord.barre.fret - minFret + 1;
    if (rel >= 1 && rel <= fretsToShow) {
      const cy = top + (rel - 0.5) * fStep;
      const i1 = Math.max(0, Math.min(5, 6 - chord.barre.fromString));
      const i2 = Math.max(0, Math.min(5, 6 - chord.barre.toString));
      const x1 = left + Math.min(i1, i2) * sStep - 5;
      const x2 = left + Math.max(i1, i2) * sStep + 5;
      ctx.fillStyle = mode === 'electric' ? 'rgba(37, 99, 235, 0.55)' : 'rgba(217, 138, 54, 0.55)';
      ctx.beginPath();
      ctx.roundRect(x1, cy - 5, x2 - x1, 10, 5);
      ctx.fill();
    }
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let s = 0; s < 6; s++) {
    const x = left + s * sStep;
    const f = chord.frets[s];
    if (f < 0) {
      ctx.fillStyle = 'rgba(248, 113, 113, 0.9)';
      ctx.font = '700 10px -apple-system, sans-serif';
      ctx.fillText('×', x, top - 7);
    } else if (f === 0) {
      ctx.beginPath();
      ctx.arc(x, top - 7, 3.4, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(255,255,255,0.88)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else {
      const rel = f - minFret + 1;
      if (rel >= 1 && rel <= fretsToShow) {
        const cy = top + (rel - 0.5) * fStep;
        ctx.beginPath();
        ctx.arc(x, cy, 5.5, 0, Math.PI * 2);
        ctx.fillStyle = accent;
        ctx.fill();
        const fing = chord.fingers?.[s] || 0;
        if (fing > 0) {
          ctx.fillStyle = '#fff';
          ctx.font = '700 8px -apple-system, sans-serif';
          ctx.fillText(String(fing), x, cy + 0.5);
        }
      }
    }
  }
}
