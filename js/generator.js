import { tuningMidi } from './audio.js';

export const ROOTS = [
  { pc: 0, intl: 'C', german: 'C' },
  { pc: 1, intl: 'C#', german: 'C#' },
  { pc: 2, intl: 'D', german: 'D' },
  { pc: 3, intl: 'Eb', german: 'Eb' },
  { pc: 4, intl: 'E', german: 'E' },
  { pc: 5, intl: 'F', german: 'F' },
  { pc: 6, intl: 'F#', german: 'F#' },
  { pc: 7, intl: 'G', german: 'G' },
  { pc: 8, intl: 'Ab', german: 'Ab' },
  { pc: 9, intl: 'A', german: 'A' },
  { pc: 10, intl: 'Bb', german: 'Bb' },
  { pc: 11, intl: 'B', german: 'H' }
];

export const SCALES = [
  { id: 'minor_pent', name: 'Moll-Pentatonik', intervals: [0, 3, 5, 7, 10], nps: 2 },
  { id: 'major_pent', name: 'Dur-Pentatonik', intervals: [0, 2, 4, 7, 9], nps: 2 },
  { id: 'blues',      name: 'Blues-Skala', intervals: [0, 3, 5, 6, 7, 10], nps: 2 },
  { id: 'major_3nps', name: 'Dur (Ionisch) · 3NPS', intervals: [0, 2, 4, 5, 7, 9, 11], nps: 3 },
  { id: 'minor_3nps', name: 'Moll (Äolisch) · 3NPS', intervals: [0, 2, 3, 5, 7, 8, 10], nps: 3 },
  { id: 'lydian_3nps', name: 'Lydisch (JEM77) · 3NPS', intervals: [0, 2, 4, 6, 7, 9, 11], nps: 3 },
  { id: 'mixo_3nps',  name: 'Mixolydisch · 3NPS', intervals: [0, 2, 4, 5, 7, 9, 10], nps: 3 }
];

export const PATTERNS = [
  { id: 'up_down',  name: 'Auf- & Abwärts' },
  { id: 'seq3',     name: '3er-Sequenz (1-2-3, 2-3-4…)' },
  { id: 'seq4',     name: '4er-Sequenz (1-2-3-4…)' },
  { id: 'thirds',   name: 'Terz-Sprünge (1-3, 2-4…)' },
  { id: 'diag24',   name: 'Diagonal bis 24. Bund' }
];

export const PROGRESSIONS = [
  { id: 'pop1564', name: 'Pop / Rock (I – V – vi – IV)', degrees: [[0, 'maj'], [7, 'maj'], [9, 'min'], [5, 'maj']] },
  { id: 'bal6415', name: 'Ballade (vi – IV – I – V)', degrees: [[9, 'min'], [5, 'maj'], [0, 'maj'], [7, 'maj']] },
  { id: 'rck1451', name: 'Rock / Blues (I – IV – V – I)', degrees: [[0, 'maj'], [5, 'maj'], [7, 'maj'], [0, 'maj']] },
  { id: 'jaz251',  name: 'Jazz-Kadenz (ii7 – V7 – Imaj7)', degrees: [[2, 'm7'], [7, '7'], [0, 'maj7'], [0, 'maj7']] },
  { id: 'andal',   name: 'Andalusisch (i – VII – VI – V)', degrees: [[0, 'min'], [10, 'maj'], [8, 'maj'], [7, 'maj']] }
];

export const PROG_STYLES = [
  { id: 'campfire', name: 'Lagerfeuer-Strumming (↓ ↓↑ ↑↓↑)', mode: 'acoustic' },
  { id: 'arpeggio', name: 'Arpeggio-Zupfmuster', mode: 'acoustic' },
  { id: 'power',    name: 'E-Gitarre Powerchords (Achtel)', mode: 'electric' }
];

function rootLabel(pc, notation) {
  const entry = ROOTS[((pc % 12) + 12) % 12];
  return notation === 'german' ? entry.german : entry.intl;
}

export function generateScaleExercise({ rootPC, scaleId, patternId, startFret, bpm, tuning, mode, notation }) {
  const scale = SCALES.find((s) => s.id === scaleId) || SCALES[0];
  const pat = PATTERNS.find((p) => p.id === patternId) || PATTERNS[0];
  const scaleSet = new Set(scale.intervals.map((iv) => (iv + rootPC) % 12));

  let base = [];
  if (pat.id === 'diag24') {
    let curFret = 0;
    let lastMidi = -1;
    for (let s = 6; s >= 1; s--) {
      const openM = tuningMidi(tuning, s, 0);
      const count = s === 1 ? 5 : 3;
      const picked = [];
      for (let f = curFret; f <= 24; f++) {
        const m = openM + f;
        if (m > lastMidi && scaleSet.has(m % 12)) {
          picked.push(f);
          lastMidi = m;
          if (picked.length === count) break;
        }
      }
      if (picked.length) {
        const first = picked[0];
        picked.forEach((f, i) => {
          const fing = f === 0 ? 0 : Math.max(1, Math.min(4, (f - first) + 1));
          base.push({ string: s, fret: f, finger: Math.min(4, Math.max(fing, i === 0 ? 1 : 2)) });
        });
        curFret = Math.max(curFret, picked[picked.length - 1] - 1);
      }
    }
  } else {
    const lowE = tuningMidi(tuning, 6, 0);
    let anchor = startFret;
    for (let f = startFret; f <= Math.min(18, startFret + 11); f++) {
      if ((lowE + f) % 12 === rootPC) { anchor = f; break; }
    }
    const winMin = Math.max(0, anchor - 1);
    const winSpan = scale.nps >= 3 ? 5 : 4;
    let lastMidi = -1;

    for (let s = 6; s >= 1; s--) {
      const openM = tuningMidi(tuning, s, 0);
      const picked = [];
      for (let f = winMin; f <= Math.min(24, winMin + winSpan + 2); f++) {
        const m = openM + f;
        if (m > lastMidi && scaleSet.has(m % 12)) {
          picked.push(f);
          if (picked.length === scale.nps) break;
        }
      }
      if (picked.length) {
        const minF = picked[0];
        for (const f of picked) {
          const fing = f === 0 ? 0 : Math.max(1, Math.min(4, f - minF + 1));
          base.push({ string: s, fret: f, finger: fing });
          lastMidi = openM + f;
        }
      }
    }
  }

  let seq = [];
  if (pat.id === 'up_down') {
    seq = [...base, ...base.slice(0, -1).reverse()];
  } else if (pat.id === 'seq3' && base.length >= 3) {
    for (let i = 0; i <= base.length - 3; i++) seq.push(base[i], base[i + 1], base[i + 2]);
  } else if (pat.id === 'seq4' && base.length >= 4) {
    for (let i = 0; i <= base.length - 4; i++) seq.push(base[i], base[i + 1], base[i + 2], base[i + 3]);
  } else if (pat.id === 'thirds' && base.length >= 3) {
    for (let i = 0; i < base.length - 2; i++) seq.push(base[i], base[i + 2]);
    seq.push(base[base.length - 1]);
  } else {
    seq = base;
  }

  seq = seq.slice(0, 36);
  const beats = ['1', '+', '2', '+', '3', '+', '4', '+'];
  let maxFret = 15;
  const steps = seq.map((n, idx) => {
    maxFret = Math.max(maxFret, n.fret);
    return {
      id: idx,
      beatLabel: beats[idx % beats.length],
      durationBeats: 0.5,
      strum: idx % 2 === 0 ? 'down' : 'up',
      accent: idx % 4 === 0,
      notes: [{ string: n.string, fret: n.fret, finger: n.finger }]
    };
  });

  const keyStr = rootLabel(rootPC, notation);
  return {
    id: `gen-scale-${Date.now().toString(36)}`,
    title: `${keyStr} ${scale.name} · ${pat.name}`,
    subtitle: `Generierte Skalen-Übung (${tuning.name})`,
    mode,
    category: 'Eigene Übungen',
    difficulty: pat.id === 'up_down' ? 'Einsteiger' : (pat.id === 'diag24' ? 'Fortgeschritten' : 'Mittel'),
    tuningId: tuning.id,
    defaultBPM: bpm,
    timeSignatureNumerator: 4,
    maxFret: maxFret > 15 ? 24 : 15,
    isCustom: true,
    description: `Automatisch generierte ${keyStr}-${scale.name}-Übung im Muster „${pat.name}“ mit Wechselschlag und Fingersätzen 1–4.`,
    steps
  };
}

function buildVoicingNotes(rootPC, quality) {
  const useE = rootPC >= 4 && rootPC <= 11;
  const basePC = useE ? 4 : 9;
  const shift = (rootPC - basePC + 12) % 12;

  let frets, fingers;
  if (quality === '5') {
    if (useE) { frets = [0, 2, 2, -1, -1, -1]; fingers = shift === 0 ? [0, 1, 3, 0, 0, 0] : [1, 3, 4, 0, 0, 0]; }
    else      { frets = [-1, 0, 2, 2, -1, -1]; fingers = shift === 0 ? [0, 0, 1, 3, 0, 0] : [0, 1, 3, 4, 0, 0]; }
  } else if (useE) {
    if (quality === 'min')      { frets = [0, 2, 2, 0, 0, 0]; fingers = shift === 0 ? [0, 2, 3, 0, 0, 0] : [1, 3, 4, 1, 1, 1]; }
    else if (quality === '7')   { frets = [0, 2, 0, 1, 0, 0]; fingers = shift === 0 ? [0, 2, 0, 1, 0, 0] : [1, 3, 1, 2, 1, 1]; }
    else if (quality === 'm7')  { frets = [0, 2, 0, 0, 0, 0]; fingers = shift === 0 ? [0, 2, 0, 0, 0, 0] : [1, 3, 1, 1, 1, 1]; }
    else if (quality === 'maj7'){ frets = [0, -1, 1, 1, 0, -1]; fingers = [1, 0, 3, 4, 2, 0]; }
    else                        { frets = [0, 2, 2, 1, 0, 0]; fingers = shift === 0 ? [0, 2, 3, 1, 0, 0] : [1, 3, 4, 2, 1, 1]; }
  } else {
    if (quality === 'min')      { frets = [-1, 0, 2, 2, 1, 0]; fingers = shift === 0 ? [0, 0, 2, 3, 1, 0] : [0, 1, 3, 4, 2, 1]; }
    else if (quality === '7')   { frets = [-1, 0, 2, 0, 2, 0]; fingers = shift === 0 ? [0, 0, 2, 0, 3, 0] : [0, 1, 3, 1, 4, 1]; }
    else if (quality === 'm7')  { frets = [-1, 0, 2, 0, 1, 0]; fingers = shift === 0 ? [0, 0, 2, 0, 1, 0] : [0, 1, 3, 1, 2, 1]; }
    else if (quality === 'maj7'){ frets = [-1, 0, 2, 1, 2, 0]; fingers = shift === 0 ? [0, 0, 2, 1, 3, 0] : [0, 1, 3, 2, 4, 1]; }
    else                        { frets = [-1, 0, 2, 2, 2, 0]; fingers = shift === 0 ? [0, 0, 1, 2, 3, 0] : [0, 1, 3, 3, 3, 1]; }
  }

  const out = [];
  for (let i = 0; i < 6; i++) {
    if (frets[i] >= 0) {
      const f = frets[i] + shift;
      out.push({ string: 6 - i, fret: f, finger: f === 0 ? 0 : fingers[i] });
    }
  }
  return out;
}

export function generateProgressionExercise({ rootPC, progId, styleId, bpm, notation }) {
  const tmpl = PROGRESSIONS.find((p) => p.id === progId) || PROGRESSIONS[0];
  const style = PROG_STYLES.find((s) => s.id === styleId) || PROG_STYLES[0];
  const steps = [];
  let idx = 0;
  let maxFret = 15;

  for (const [offset, qual] of tmpl.degrees) {
    const cpc = (rootPC + offset) % 12;
    const base = rootLabel(cpc, notation);
    const label = style.id === 'power'
      ? `${base}5`
      : (qual === 'maj' ? base : (qual === 'min' ? `${base}m` : `${base}${qual}`));

    const notes = buildVoicingNotes(cpc, style.id === 'power' ? '5' : qual);
    notes.forEach((n) => { maxFret = Math.max(maxFret, n.fret); });
    const high = notes.filter((n) => n.string <= 4);
    const upNotes = high.length ? high : notes;

    if (style.id === 'campfire') {
      const pat = [
        ['1', 1.0, 'down', true, false],
        ['2', 0.5, 'down', false, false],
        ['+', 1.0, 'up', false, true],
        ['+', 0.5, 'up', true, true],
        ['4', 0.5, 'down', false, false],
        ['+', 0.5, 'up', false, true]
      ];
      pat.forEach(([bl, dur, sd, acc, hi], pi) => {
        const st = { id: idx++, beatLabel: bl, durationBeats: dur, strum: sd, notes: hi ? upNotes : notes };
        if (pi === 0) st.chordName = label;
        if (acc) st.accent = true;
        steps.push(st);
      });
    } else if (style.id === 'arpeggio') {
      const sorted = [...notes].sort((a, b) => b.string - a.string);
      const bass = sorted[0] || { string: 6, fret: 0, finger: 0 };
      const hi3 = sorted.slice(-3);
      const n1 = hi3[0] || bass, n2 = hi3[1] || n1, n3 = hi3[2] || n2;
      [['1', bass, true], ['+', n1, false], ['2', n2, false], ['+', n3, false],
       ['3', n2, true], ['+', n1, false], ['4', n2, false], ['+', n1, false]].forEach(([bl, n, acc], pi) => {
        const st = { id: idx++, beatLabel: bl, durationBeats: 0.5, strum: 'pick', notes: [n] };
        if (pi === 0) st.chordName = label;
        if (acc) st.accent = true;
        steps.push(st);
      });
    } else {
      [['1', 0.5, true], ['+', 0.5, false], ['2', 0.5, true], ['+', 0.5, false],
       ['3', 0.5, true], ['+', 0.5, false], ['4', 1.0, true]].forEach(([bl, dur, acc], pi) => {
        const st = { id: idx++, beatLabel: bl, durationBeats: dur, strum: 'down', notes };
        if (pi === 0) st.chordName = label;
        if (acc) st.accent = true;
        steps.push(st);
      });
    }
  }

  const keyStr = rootLabel(rootPC, notation);
  return {
    id: `gen-prog-${Date.now().toString(36)}`,
    title: `${keyStr}-Progression · ${tmpl.name}`,
    subtitle: `Generierte Akkord-Übung (${style.name})`,
    mode: style.mode,
    category: 'Eigene Übungen',
    difficulty: 'Mittel',
    tuningId: 'standard',
    defaultBPM: bpm,
    timeSignatureNumerator: 4,
    maxFret: maxFret > 15 ? 24 : 15,
    isCustom: true,
    description: `Automatisch generierte Akkordfolge in ${keyStr} (${tmpl.name}) im Stil „${style.name}“.`,
    steps
  };
}
