import {
  TUNINGS,
  GuitarAudioEngine,
  getTuningById,
  localizeChordName,
  midiToFreq,
  noteName,
  tuningMidi
} from './audio.js';
import { InteractiveFretboard, renderMiniChordCanvas } from './fretboard.js';
import {
  PATTERNS,
  PROG_STYLES,
  PROGRESSIONS,
  ROOTS,
  SCALES,
  generateProgressionExercise,
  generateScaleExercise
} from './generator.js';
import { WebPitchTuner } from './tuner.js';

const STORAGE_CUSTOM_EX = 'victoria_custom_exercises_v1';
const STORAGE_FAVS      = 'victoria_favorites_v1';
const STORAGE_SETTINGS  = 'victoria_settings_v1';

const CHORD_CATEGORIES = [
  'Alle',
  'Offene Akkorde',
  'Dur',
  'Moll',
  'Septakkorde',
  'Sus & Add',
  'Barrée-Griffe',
  'Powerchords'
];

const STRUM_SYMBOLS = {
  down: '↓',
  up: '↑',
  mute: '×',
  pick: '•',
  rest: '–'
};

const state = {
  tab: 'practice',
  mode: 'electric',
  electricTone: 'lead',
  tuningId: 'standard',
  visibleFrets: 24,
  notation: 'german',
  showNoteNames: true,
  showFretNumbers: true,
  showFingerings: true,

  builtInExercises: [],
  customExercises: [],
  chords: [],
  favorites: new Set(),

  selectedExercise: null,
  currentStepIndex: 0,
  practiceMode: 'playAlong', // 'playAlong' | 'stepByStep'
  isPlaying: false,
  isCountingIn: false,
  countInBeat: 0,

  tempoPercent: 100,
  countInEnabled: true,
  metronomeEnabled: true,
  abLoopEnabled: false,
  loopStartStep: 0,
  loopEndStep: 7,

  speedTrainerEnabled: false,
  speedStepPct: 5,
  speedLoopsPerStep: 2,
  speedTargetPct: 110,
  completedLoops: 0,

  filterDifficulty: 'Alle',
  filterFavOnly: false,

  chordCategory: 'Alle',
  chordSearch: '',
  selectedChord: null,

  livePluckMarker: null,
  vibratingStrings: new Set()
};

const audio = new GuitarAudioEngine();
let practiceFretboard = null;
let chordFretboard = null;
let tuner = null;
let playbackToken = 0;
let livePluckTimer = null;
const vibTimers = new Map();

// ---------- Helpers ----------

const $ = (id) => document.getElementById(id);

function allExercises() {
  return [...state.customExercises, ...state.builtInExercises];
}

function activeTuning() {
  return getTuningById(state.tuningId);
}

function effectiveBPM() {
  const base = state.selectedExercise?.defaultBPM || 100;
  return Math.round((base * state.tempoPercent) / 100);
}

function unlockAudioUI() {
  audio.unlock();
}

function loadLocalData() {
  try {
    const rawCustom = localStorage.getItem(STORAGE_CUSTOM_EX);
    if (rawCustom) state.customExercises = JSON.parse(rawCustom);
  } catch (_) {}
  try {
    const rawFavs = localStorage.getItem(STORAGE_FAVS);
    if (rawFavs) state.favorites = new Set(JSON.parse(rawFavs));
  } catch (_) {}
  try {
    const rawSet = localStorage.getItem(STORAGE_SETTINGS);
    if (rawSet) {
      const s = JSON.parse(rawSet);
      if (s.mode) state.mode = s.mode;
      if (s.notation) state.notation = s.notation;
      if (s.visibleFrets) state.visibleFrets = s.visibleFrets;
      if (s.electricTone) state.electricTone = s.electricTone;
    }
  } catch (_) {}
}

function saveSettings() {
  try {
    localStorage.setItem(STORAGE_SETTINGS, JSON.stringify({
      mode: state.mode,
      notation: state.notation,
      visibleFrets: state.visibleFrets,
      electricTone: state.electricTone
    }));
  } catch (_) {}
}

function saveFavorites() {
  try {
    localStorage.setItem(STORAGE_FAVS, JSON.stringify([...state.favorites]));
  } catch (_) {}
}

function saveCustomExercises() {
  try {
    localStorage.setItem(STORAGE_CUSTOM_EX, JSON.stringify(state.customExercises));
  } catch (_) {}
}

// ---------- Service Worker Registration ----------

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('./sw.js', { scope: './' })
    .then((reg) => {
      reg.addEventListener('updatefound', () => {
        const newWorker = reg.installing;
        if (!newWorker) return;
        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            $('update-toast')?.classList.remove('hidden');
          }
        });
      });
    })
    .catch(() => {});
}

// ---------- Navigation & Back Button Logic ----------

function switchTab(newTab) {
  if (state.tab === 'tuner' && newTab !== 'tuner' && tuner?.isRunning) {
    tuner.stop();
  }
  state.tab = newTab;

  document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
  $(`view-${newTab}`)?.classList.add('active');

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.tab === newTab);
  });

  updateBackButton();

  if (newTab === 'practice') {
    requestAnimationFrame(() => renderPracticeFretboard());
  } else if (newTab === 'exercises') {
    renderExerciseList();
  } else if (newTab === 'chords') {
    renderChordLibrary();
    if (state.selectedChord) {
      requestAnimationFrame(() => renderChordDetailFretboard());
    }
  } else if (newTab === 'tuner') {
    renderReferenceTones();
  }

  $('app-main')?.scrollTo({ top: 0, behavior: 'instant' });
}

function updateBackButton() {
  const btn = $('btn-back');
  const label = $('btn-back-label');
  if (!btn || !label) return;

  if (state.tab === 'practice') {
    btn.classList.remove('hidden');
    label.textContent = 'Übungen';
    btn.onclick = () => switchTab('exercises');
  } else if (state.tab === 'chords' && state.selectedChord) {
    btn.classList.remove('hidden');
    label.textContent = 'Akkorde';
    btn.onclick = () => closeChordDetail();
  } else if (state.tab === 'exercises' || state.tab === 'chords' || state.tab === 'tuner') {
    btn.classList.remove('hidden');
    label.textContent = 'Start';
    btn.onclick = () => switchTab('practice');
  } else {
    btn.classList.add('hidden');
  }
}

// ---------- Mode & Theme ----------

function setMode(newMode) {
  if (state.mode !== newMode) {
    stopPlayback();
    state.mode = newMode;
    saveSettings();
  }

  document.documentElement.setAttribute('data-mode', state.mode);
  const metaTheme = $('meta-theme-color');
  if (metaTheme) metaTheme.setAttribute('content', state.mode === 'electric' ? '#0b1021' : '#17100c');

  $('mode-electric')?.classList.toggle('active', state.mode === 'electric');
  $('mode-acoustic')?.classList.toggle('active', state.mode === 'acoustic');
  $('amp-group')?.classList.toggle('hidden', state.mode !== 'electric');
  $('brand-subtitle').textContent = state.mode === 'electric'
    ? 'JEM77 BFP · Ahorn 24-Bund'
    : 'Akustik · Palisander';

  if (!state.selectedExercise || state.selectedExercise.mode !== state.mode) {
    const match = allExercises().find((e) => e.mode === state.mode);
    if (match) selectExercise(match, false);
  }

  renderAll();
}

// ---------- Exercise Selection & Fretboard Pluck ----------

function selectExercise(ex, navigateToPractice = true) {
  stopPlayback();
  state.selectedExercise = ex;
  if (ex.mode !== state.mode) {
    state.mode = ex.mode;
    document.documentElement.setAttribute('data-mode', state.mode);
    $('mode-electric')?.classList.toggle('active', state.mode === 'electric');
    $('mode-acoustic')?.classList.toggle('active', state.mode === 'acoustic');
    $('amp-group')?.classList.toggle('hidden', state.mode !== 'electric');
  }
  state.tuningId = ex.tuningId || 'standard';
  if ((ex.maxFret || 15) > 15) {
    state.visibleFrets = 24;
  }
  state.currentStepIndex = 0;
  state.abLoopEnabled = false;
  state.loopStartStep = 0;
  state.loopEndStep = Math.max(0, (ex.steps?.length || 1) - 1);
  state.completedLoops = 0;
  state.tempoPercent = 100;

  if (navigateToPractice) {
    switchTab('practice');
  }
  renderAll();
}

function triggerVibration(stringNum) {
  state.vibratingStrings.add(stringNum);
  if (vibTimers.has(stringNum)) clearTimeout(vibTimers.get(stringNum));
  vibTimers.set(stringNum, setTimeout(() => {
    state.vibratingStrings.delete(stringNum);
    renderPracticeFretboard();
    if (state.selectedChord) renderChordDetailFretboard();
  }, 520));
}

function pluckFret(stringNum, fret) {
  unlockAudioUI();
  const midi = tuningMidi(activeTuning(), stringNum, fret);
  audio.pluck(midiToFreq(midi), state.mode, state.electricTone, 0.9);
  triggerVibration(stringNum);

  state.livePluckMarker = { string: stringNum, fret, finger: null, isRoot: false, isLivePluck: true };
  if (livePluckTimer) clearTimeout(livePluckTimer);
  livePluckTimer = setTimeout(() => {
    state.livePluckMarker = null;
    renderPracticeFretboard();
  }, 850);

  renderPracticeFretboard();
}

function playStepAudio(step) {
  if (!step || !step.notes || !step.notes.length) return;
  const dir = step.strum || (step.notes.length > 1 ? 'down' : 'pick');
  const pairs = step.notes.map((n) => ({
    string: n.string,
    freq: midiToFreq(tuningMidi(activeTuning(), n.string, n.fret))
  }));
  audio.strum(pairs, dir, state.mode, state.electricTone, Boolean(step.accent));
  step.notes.forEach((n) => triggerVibration(n.string));
}

// ---------- Playback Engine (Play-Along, Count-In, A-B Loop, Speed Trainer) ----------

function sleep(ms) {
  return new Promise((res) => setTimeout(res, ms));
}

function stopPlayback() {
  playbackToken++;
  state.isPlaying = false;
  state.isCountingIn = false;
  state.countInBeat = 0;
  updateTransportUI();
}

function togglePlayPause() {
  unlockAudioUI();
  if (state.practiceMode === 'stepByStep') {
    stepForward();
    return;
  }
  if (state.isPlaying) {
    stopPlayback();
  } else {
    startPlayback();
  }
}

async function startPlayback() {
  const ex = state.selectedExercise;
  if (!ex || !ex.steps?.length) return;

  stopPlayback();
  const token = ++playbackToken;
  state.isPlaying = true;
  state.completedLoops = 0;

  const steps = ex.steps;
  if (state.abLoopEnabled) {
    state.loopStartStep = Math.max(0, Math.min(steps.length - 1, state.loopStartStep));
    state.loopEndStep = Math.max(state.loopStartStep, Math.min(steps.length - 1, state.loopEndStep));
    if (state.currentStepIndex < state.loopStartStep || state.currentStepIndex > state.loopEndStep) {
      state.currentStepIndex = state.loopStartStep;
    }
  }
  updateTransportUI();

  // 1-Bar Count-In with Metronome
  if (state.countInEnabled) {
    state.isCountingIn = true;
    const beats = Math.max(2, ex.timeSignatureNumerator || 4);
    for (let b = 1; b <= beats; b++) {
      if (token !== playbackToken) return;
      state.countInBeat = b;
      updateTransportUI();
      audio.playMetronomeClick(b === 1);
      await sleep((60 / Math.max(24, effectiveBPM())) * 1000);
    }
    if (token !== playbackToken) return;
    state.isCountingIn = false;
    state.countInBeat = 0;
    updateTransportUI();
  }

  let beatAcc = 0;
  const beatsPerBar = Math.max(2, ex.timeSignatureNumerator || 4);

  while (token === playbackToken && state.isPlaying) {
    const rangeStart = state.abLoopEnabled ? Math.max(0, Math.min(steps.length - 1, state.loopStartStep)) : 0;
    const rangeEnd = state.abLoopEnabled ? Math.max(rangeStart, Math.min(steps.length - 1, state.loopEndStep)) : (steps.length - 1);

    if (state.currentStepIndex < rangeStart || state.currentStepIndex > rangeEnd) {
      state.currentStepIndex = rangeStart;
    }

    const step = steps[state.currentStepIndex];
    highlightCurrentStep();
    playStepAudio(step);

    const stepBeats = Math.max(0.25, step.durationBeats || 0.5);
    const beatMs = (60 / Math.max(24, effectiveBPM())) * 1000;

    if (state.metronomeEnabled) {
      const frac = beatAcc - Math.floor(beatAcc);
      if (frac < 0.05 || frac > 0.95) {
        const beatInBar = Math.round(beatAcc) % beatsPerBar;
        audio.playMetronomeClick(beatInBar === 0);
      }
    }

    const wholeInside = Math.floor(stepBeats);
    if (wholeInside > 1 && state.metronomeEnabled) {
      await sleep(beatMs);
      if (token !== playbackToken) return;
      for (let extra = 1; extra < wholeInside; extra++) {
        const b = Math.round(beatAcc + extra) % beatsPerBar;
        audio.playMetronomeClick(b === 0);
        const rem = (extra === wholeInside - 1) ? (stepBeats - extra) * beatMs : beatMs;
        await sleep(rem);
        if (token !== playbackToken) return;
      }
    } else {
      await sleep(stepBeats * beatMs);
      if (token !== playbackToken) return;
    }

    beatAcc += stepBeats;

    if (state.currentStepIndex < rangeEnd) {
      state.currentStepIndex++;
    } else {
      state.currentStepIndex = rangeStart;
      beatAcc = 0;
      if (state.speedTrainerEnabled) {
        state.completedLoops++;
        if (state.completedLoops >= Math.max(1, state.speedLoopsPerStep)) {
          state.completedLoops = 0;
          if (state.tempoPercent < state.speedTargetPct) {
            state.tempoPercent = Math.min(120, Math.min(state.speedTargetPct, state.tempoPercent + state.speedStepPct));
            updateTempoUI();
          }
        }
      }
    }
  }
}

function stepForward() {
  unlockAudioUI();
  const ex = state.selectedExercise;
  if (!ex || !ex.steps?.length) return;
  stopPlayback();
  const rangeStart = state.abLoopEnabled ? Math.max(0, Math.min(ex.steps.length - 1, state.loopStartStep)) : 0;
  const rangeEnd = state.abLoopEnabled ? Math.max(rangeStart, Math.min(ex.steps.length - 1, state.loopEndStep)) : (ex.steps.length - 1);
  state.currentStepIndex = state.currentStepIndex < rangeEnd ? state.currentStepIndex + 1 : rangeStart;
  highlightCurrentStep();
  playStepAudio(ex.steps[state.currentStepIndex]);
}

function stepBackward() {
  unlockAudioUI();
  const ex = state.selectedExercise;
  if (!ex || !ex.steps?.length) return;
  stopPlayback();
  const rangeStart = state.abLoopEnabled ? Math.max(0, Math.min(ex.steps.length - 1, state.loopStartStep)) : 0;
  const rangeEnd = state.abLoopEnabled ? Math.max(rangeStart, Math.min(ex.steps.length - 1, state.loopEndStep)) : (ex.steps.length - 1);
  state.currentStepIndex = state.currentStepIndex > rangeStart ? state.currentStepIndex - 1 : rangeEnd;
  highlightCurrentStep();
  playStepAudio(ex.steps[state.currentStepIndex]);
}

function replayCurrentStep() {
  unlockAudioUI();
  const step = state.selectedExercise?.steps?.[state.currentStepIndex];
  if (step) playStepAudio(step);
}

// ---------- Rendering ----------

function renderAll() {
  renderOptionsStrip();
  renderExerciseHeader();
  renderPracticeFretboard();
  renderTablature();
  updateTempoUI();
  updateTransportUI();
  if (state.tab === 'exercises') renderExerciseList();
  if (state.tab === 'chords') renderChordLibrary();
  if (state.tab === 'tuner') renderReferenceTones();
}

function renderOptionsStrip() {
  const sel = $('select-tuning');
  if (sel) {
    sel.innerHTML = TUNINGS.map((t) => {
      const notes = t.openMidi.map((m) => noteName(m, state.notation, false)).join('-');
      return `<option value="${t.id}" ${t.id === state.tuningId ? 'selected' : ''}>${t.name} (${notes})</option>`;
    }).join('');
  }
  $('frets-15')?.classList.toggle('active', state.visibleFrets === 15);
  $('frets-24')?.classList.toggle('active', state.visibleFrets === 24);
  $('not-de')?.classList.toggle('active', state.notation === 'german');
  $('not-int')?.classList.toggle('active', state.notation === 'international');
  $('toggle-notes')?.classList.toggle('active', state.showNoteNames);
  $('toggle-frets')?.classList.toggle('active', state.showFretNumbers);
  $('toggle-fingers')?.classList.toggle('active', state.showFingerings);

  document.querySelectorAll('.amp-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.tone === state.electricTone);
  });
}

function renderExerciseHeader() {
  const ex = state.selectedExercise;
  if (!ex) return;
  $('ex-title').textContent = ex.title;
  $('ex-desc').textContent = ex.description || ex.subtitle || '';
  $('ex-badge').textContent = `${ex.category} · ${ex.difficulty}`;
  const isFav = state.favorites.has(ex.id);
  $('btn-fav-current').textContent = isFav ? '★' : '☆';
}

function renderPracticeFretboard() {
  if (!practiceFretboard) return;
  const step = state.selectedExercise?.steps?.[state.currentStepIndex];
  const markers = [];
  if (step?.notes) {
    const lowestStr = Math.max(...step.notes.map((n) => n.string));
    for (const n of step.notes) {
      markers.push({
        string: n.string,
        fret: n.fret,
        finger: n.finger,
        isRoot: step.notes.length > 1 && n.string === lowestStr,
        isLivePluck: false
      });
    }
  }
  if (state.livePluckMarker) {
    const exists = markers.some((m) => m.string === state.livePluckMarker.string && m.fret === state.livePluckMarker.fret);
    if (!exists) markers.push(state.livePluckMarker);
  }

  practiceFretboard.update({
    mode: state.mode,
    tuning: activeTuning(),
    visibleFrets: state.visibleFrets,
    notation: state.notation,
    showNoteNames: state.showNoteNames,
    showFretNumbers: state.showFretNumbers,
    showFingerings: state.showFingerings,
    markers,
    mutedStrings: new Set(),
    barre: null,
    vibratingStrings: state.vibratingStrings
  });
}

function renderTablature() {
  const grid = $('tab-grid');
  const ex = state.selectedExercise;
  if (!grid || !ex) return;

  const tuning = activeTuning();
  let html = '<div class="tab-header-col">';
  html += '<div class="tab-h-cell">Akk</div>';
  html += '<div class="tab-h-cell">↕</div>';
  for (let s = 1; s <= 6; s++) {
    html += `<div class="tab-h-str">${noteName(tuningMidi(tuning, s, 0), state.notation, false)}</div>`;
  }
  html += '<div class="tab-h-cell">Z</div></div>';

  ex.steps.forEach((step, idx) => {
    const isActive = idx === state.currentStepIndex;
    const inLoop = state.abLoopEnabled && idx >= state.loopStartStep && idx <= state.loopEndStep;
    const isA = state.abLoopEnabled && idx === state.loopStartStep;
    const isB = state.abLoopEnabled && idx === state.loopEndStep;
    const noteMap = new Map((step.notes || []).map((n) => [n.string, n]));

    const chordDisp = step.chordName ? localizeChordName(step.chordName, state.notation) : '';
    const strumSym = step.strum ? (STRUM_SYMBOLS[step.strum] || '') : '';

    html += `<div class="tab-step-col ${isActive ? 'active' : ''} ${inLoop ? 'in-loop' : ''}" data-step="${idx}">`;
    html += `<div class="tab-chord-row">${isA ? '<span class="ab-tag a">A</span>' : ''}${chordDisp}${isB ? '<span class="ab-tag b">B</span>' : ''}</div>`;
    html += `<div class="tab-strum-row">${strumSym}</div>`;
    html += '<div class="tab-strings-box">';
    for (let s = 1; s <= 6; s++) {
      const n = noteMap.get(s);
      html += `<div class="tab-str-cell">${n ? `<span class="tab-fret-pill">${n.fret}${n.technique || ''}</span>` : ''}</div>`;
    }
    html += '</div>';
    html += `<div class="tab-beat-row">${step.beatLabel || ''}</div>`;
    html += '</div>';
  });

  grid.innerHTML = html;

  grid.querySelectorAll('.tab-step-col').forEach((col) => {
    col.addEventListener('click', () => {
      unlockAudioUI();
      const i = Number(col.dataset.step);
      state.currentStepIndex = i;
      highlightCurrentStep();
      playStepAudio(ex.steps[i]);
    });
  });

  highlightCurrentStep();
}

function highlightCurrentStep() {
  const ex = state.selectedExercise;
  if (!ex) return;
  $('step-counter').textContent = `${state.currentStepIndex + 1} / ${ex.steps.length}`;

  const cols = $('tab-grid')?.querySelectorAll('.tab-step-col');
  if (cols) {
    cols.forEach((c, idx) => {
      c.classList.toggle('active', idx === state.currentStepIndex);
    });
    const activeCol = cols[state.currentStepIndex];
    if (activeCol) {
      activeCol.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }
  renderPracticeFretboard();
}

function updateTempoUI() {
  $('tempo-slider').value = String(state.tempoPercent);
  $('tempo-readout').textContent = `${state.tempoPercent}% · ${effectiveBPM()} BPM`;
  document.querySelectorAll('.tempo-preset-btn').forEach((b) => {
    b.classList.toggle('active', Number(b.dataset.pct) === state.tempoPercent);
  });
  $('speed-step-val').textContent = `+${state.speedStepPct}%`;
  $('speed-loops-val').textContent = `${state.speedLoopsPerStep}×`;
  $('speed-target-val').textContent = `${state.speedTargetPct}%`;
}

function updateTransportUI() {
  const isStep = state.practiceMode === 'stepByStep';
  $('pm-playalong').classList.toggle('active', !isStep);
  $('pm-step').classList.toggle('active', isStep);
  $('transport-playalong').classList.toggle('hidden', isStep);
  $('transport-step').classList.toggle('hidden', !isStep);

  $('btn-play').textContent = state.isPlaying ? '⏸ Pause' : '▶ Abspielen';

  const ciPill = $('countin-pill');
  if (state.isCountingIn) {
    ciPill.classList.remove('hidden');
    ciPill.textContent = `Vorzähler: ${state.countInBeat}`;
  } else {
    ciPill.classList.add('hidden');
  }

  const lpPill = $('loop-pill');
  if (state.abLoopEnabled) {
    lpPill.classList.remove('hidden');
    lpPill.textContent = `A–B: ${state.loopStartStep + 1}–${state.loopEndStep + 1}`;
  } else {
    lpPill.classList.add('hidden');
  }

  $('toggle-countin').classList.toggle('active', state.countInEnabled);
  $('toggle-metronome').classList.toggle('active', state.metronomeEnabled);
  $('toggle-ab').classList.toggle('active', state.abLoopEnabled);
  $('toggle-speed').classList.toggle('active', state.speedTrainerEnabled);
  $('speed-config').classList.toggle('hidden', !state.speedTrainerEnabled);
}

// ---------- Exercise List View ----------

function renderExerciseList() {
  const container = $('exercise-list-container');
  if (!container) return;

  const list = allExercises().filter((ex) => {
    if (ex.mode !== state.mode) return false;
    if (state.filterFavOnly && !state.favorites.has(ex.id)) return false;
    if (state.filterDifficulty !== 'Alle' && ex.difficulty !== state.filterDifficulty) return false;
    return true;
  });

  $('ex-list-heading').textContent = state.mode === 'electric' ? 'E-Gitarren-Übungen' : 'Akustik-Übungen';
  $('ex-list-count').textContent = `${list.length} Übung${list.length === 1 ? '' : 'en'}`;
  $('btn-filter-fav').classList.toggle('active', state.filterFavOnly);
  document.querySelectorAll('.diff-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.diff === state.filterDifficulty);
  });

  if (!list.length) {
    container.innerHTML = `<div class="card"><p class="muted-sub">Keine Übungen für diesen Filter gefunden.</p></div>`;
    return;
  }

  const grouped = new Map();
  for (const ex of list) {
    const cat = ex.category || 'Sonstige';
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat).push(ex);
  }

  let html = '';
  for (const [cat, items] of grouped.entries()) {
    html += `<div><h3 class="cat-group-title">${cat}</h3><div class="ex-list-items">`;
    for (const ex of items) {
      const isSel = state.selectedExercise?.id === ex.id;
      const isFav = state.favorites.has(ex.id);
      html += `
        <div class="ex-card ${isSel ? 'selected' : ''}" data-exid="${ex.id}">
          <div class="ex-card-main">
            <div class="ex-card-title">${ex.title}</div>
            <div class="ex-card-meta">
              <span>${ex.difficulty}</span>
              <span>· ${ex.defaultBPM} BPM</span>
              ${ex.maxFret > 15 ? '<span>· 24 Bünde</span>' : ''}
            </div>
          </div>
          <div class="ex-card-actions">
            <button class="icon-btn fav-list-btn" data-favid="${ex.id}" type="button" aria-label="Favorit">${isFav ? '★' : '☆'}</button>
            ${ex.isCustom ? `<button class="icon-btn del-list-btn" data-delid="${ex.id}" type="button" aria-label="Löschen">🗑</button>` : ''}
          </div>
        </div>
      `;
    }
    html += '</div></div>';
  }

  container.innerHTML = html;

  container.querySelectorAll('.ex-card').forEach((card) => {
    card.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      const ex = allExercises().find((item) => item.id === card.dataset.exid);
      if (ex) selectExercise(ex, true);
    });
  });

  container.querySelectorAll('.fav-list-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.favid;
      if (state.favorites.has(id)) state.favorites.delete(id);
      else state.favorites.add(id);
      saveFavorites();
      renderExerciseList();
      renderExerciseHeader();
    });
  });

  container.querySelectorAll('.del-list-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const id = btn.dataset.delid;
      state.customExercises = state.customExercises.filter((x) => x.id !== id);
      state.favorites.delete(id);
      saveCustomExercises();
      saveFavorites();
      renderExerciseList();
    });
  });
}

// ---------- Chord Library View ----------

function chordMatchesMode(chord) {
  return chord.mode === 'both' || chord.mode === state.mode;
}

function renderChordLibrary() {
  const modeChords = state.chords.filter(chordMatchesMode);
  const presentCats = new Set(modeChords.map((c) => c.category));
  const cats = CHORD_CATEGORIES.filter((c) => c === 'Alle' || presentCats.has(c));

  if (!cats.includes(state.chordCategory)) state.chordCategory = 'Alle';

  const catBar = $('chord-categories');
  catBar.innerHTML = cats.map((c) =>
    `<button class="chip-btn ${c === state.chordCategory ? 'active' : ''}" data-ccat="${c}" type="button">${c}</button>`
  ).join('');
  catBar.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      state.chordCategory = b.dataset.ccat;
      renderChordLibrary();
    });
  });

  const q = state.chordSearch.trim().toLowerCase();
  const filtered = modeChords.filter((chord) => {
    if (state.chordCategory !== 'Alle' && chord.category !== state.chordCategory) return false;
    if (!q) return true;
    const locShort = localizeChordName(chord.shortName, state.notation).toLowerCase();
    const locName = localizeChordName(chord.name, state.notation).toLowerCase();
    return locShort.includes(q)
      || locName.includes(q)
      || chord.shortName.toLowerCase().includes(q)
      || chord.name.toLowerCase().includes(q)
      || chord.category.toLowerCase().includes(q);
  });

  $('chord-count').textContent = `${filtered.length}`;

  const grid = $('chord-grid');
  if (!filtered.length) {
    grid.innerHTML = `<div class="card"><p class="muted-sub">Keine Akkorde für „${state.chordSearch}“ gefunden.</p></div>`;
    return;
  }

  grid.innerHTML = '';
  for (const chord of filtered) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `chord-card ${state.selectedChord?.id === chord.id ? 'selected' : ''}`;
    const shortDisp = localizeChordName(chord.shortName, state.notation);
    const nameDisp = localizeChordName(chord.name, state.notation);

    card.innerHTML = `
      <div class="chord-card-head">
        <span class="chord-card-short">${shortDisp}</span>
        <span class="chord-card-cat">${chord.category}</span>
      </div>
      <div class="chord-card-name">${nameDisp}</div>
    `;
    const miniCanvas = document.createElement('canvas');
    renderMiniChordCanvas(miniCanvas, chord, state.mode);
    card.appendChild(miniCanvas);

    card.addEventListener('click', () => openChordDetail(chord));
    grid.appendChild(card);
  }
}

function openChordDetail(chord) {
  unlockAudioUI();
  state.selectedChord = chord;
  $('chord-detail-panel').classList.remove('hidden');
  $('cd-short').textContent = localizeChordName(chord.shortName, state.notation);
  $('cd-name').textContent = localizeChordName(chord.name, state.notation);
  $('cd-desc').textContent = chord.description || '';

  strumChord(chord);
  renderChordDetailFretboard();
  updateBackButton();
  $('app-main')?.scrollTo({ top: 0, behavior: 'smooth' });
  renderChordLibrary();
}

function closeChordDetail() {
  state.selectedChord = null;
  $('chord-detail-panel').classList.add('hidden');
  updateBackButton();
  renderChordLibrary();
}

function strumChord(chord) {
  unlockAudioUI();
  const pairs = [];
  chord.frets.forEach((f, idx) => {
    if (f >= 0) {
      const s = 6 - idx;
      pairs.push({ string: s, freq: midiToFreq(tuningMidi(activeTuning(), s, f)) });
      triggerVibration(s);
    }
  });
  audio.strum(pairs, 'down', state.mode, state.electricTone, true);
}

function renderChordDetailFretboard() {
  if (!chordFretboard || !state.selectedChord) return;
  const chord = state.selectedChord;
  const markers = [];
  const muted = new Set();
  chord.frets.forEach((f, idx) => {
    const s = 6 - idx;
    if (f < 0) muted.add(s);
    else {
      markers.push({
        string: s,
        fret: f,
        finger: chord.fingers?.[idx] || 0,
        isRoot: chord.rootString === s,
        isLivePluck: false
      });
    }
  });
  chordFretboard.update({
    mode: state.mode,
    tuning: activeTuning(),
    visibleFrets: Math.max(15, ...chord.frets) > 15 ? 24 : 15,
    notation: state.notation,
    showNoteNames: state.showNoteNames,
    showFretNumbers: state.showFretNumbers,
    showFingerings: state.showFingerings,
    markers,
    mutedStrings: muted,
    barre: chord.barre || null,
    vibratingStrings: state.vibratingStrings
  });
}

// ---------- Tuner View ----------

function renderReferenceTones() {
  const grid = $('ref-tones-grid');
  if (!grid) return;
  const tuning = activeTuning();
  let html = '';
  for (let s = 6; s >= 1; s--) {
    const m = tuningMidi(tuning, s, 0);
    const lbl = noteName(m, state.notation, true);
    const hz = midiToFreq(m).toFixed(1);
    html += `
      <button class="ref-tone-btn" data-refstr="${s}" type="button">
        <span>Saite ${s}</span>
        <strong>${lbl}</strong>
        <span>${hz} Hz</span>
      </button>
    `;
  }
  grid.innerHTML = html;
  grid.querySelectorAll('.ref-tone-btn').forEach((b) => {
    b.addEventListener('click', () => pluckFret(Number(b.dataset.refstr), 0));
  });
}

// ---------- Studio Modal (Generator & JSON Import/Export) ----------

function populateGeneratorSelectors() {
  const rootOpts = ROOTS.map((r) =>
    `<option value="${r.pc}">${state.notation === 'german' ? r.german : r.intl}</option>`
  ).join('');
  $('gen-scale-root').innerHTML = rootOpts;
  $('gen-scale-root').value = '9'; // A
  $('gen-prog-root').innerHTML = rootOpts;
  $('gen-prog-root').value = '7'; // G

  $('gen-scale-type').innerHTML = SCALES.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
  $('gen-scale-pattern').innerHTML = PATTERNS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  $('gen-scale-pattern').value = 'seq3';

  $('gen-prog-template').innerHTML = PROGRESSIONS.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
  $('gen-prog-style').innerHTML = PROG_STYLES.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
}

function openStudioModal() {
  populateGeneratorSelectors();
  $('gen-scale-mode').value = state.mode;
  $('json-status').textContent = '';
  $('studio-modal').classList.remove('hidden');
}

function closeStudioModal() {
  $('studio-modal').classList.add('hidden');
}

function importExercisesJSON(rawText) {
  const statusEl = $('json-status');
  try {
    const parsed = JSON.parse(rawText);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    if (!items.length) throw new Error('Leeres Array');

    let last = null;
    for (const item of items) {
      if (!item || typeof item.title !== 'string' || !Array.isArray(item.steps)) {
        throw new Error('Fehlende Pflichtfelder (title, steps)');
      }
      const normalized = {
        id: item.id || `import-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: item.title,
        subtitle: item.subtitle || 'Importierte Übung',
        mode: item.mode === 'acoustic' ? 'acoustic' : 'electric',
        category: item.category || 'Eigene Übungen',
        difficulty: item.difficulty || 'Mittel',
        tuningId: item.tuningId || 'standard',
        defaultBPM: Number(item.defaultBPM) || 100,
        timeSignatureNumerator: Number(item.timeSignatureNumerator) || 4,
        maxFret: Number(item.maxFret) || 15,
        isCustom: true,
        description: item.description || 'Importierte JSON-Übung.',
        steps: item.steps
      };
      const existingIdx = state.customExercises.findIndex((x) => x.id === normalized.id);
      if (existingIdx >= 0) state.customExercises[existingIdx] = normalized;
      else state.customExercises.unshift(normalized);
      last = normalized;
    }

    saveCustomExercises();
    statusEl.className = 'json-status ok';
    statusEl.textContent = `${items.length} Übung(en) erfolgreich importiert!`;
    if (last) {
      selectExercise(last, true);
      setTimeout(() => closeStudioModal(), 450);
    }
  } catch (err) {
    statusEl.className = 'json-status err';
    statusEl.textContent = `Ungültiges JSON: ${err.message}`;
  }
}

function exportCurrentExerciseJSON() {
  const ex = state.selectedExercise;
  if (!ex) return;
  const blob = new Blob([JSON.stringify(ex, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `${ex.title.replace(/[^\w\-äöüÄÖÜß ]+/g, '_')}.json`;
  a.click();
  URL.revokeObjectURL(url);
  const statusEl = $('json-status');
  statusEl.className = 'json-status ok';
  statusEl.textContent = 'JSON-Datei exportiert.';
}

// ---------- Wiring & Init ----------

function bindUI() {
  // Silent iOS AudioContext unlock on first user interaction (no banner)
  const silentUnlock = () => {
    if (!audio.unlocked) audio.unlock();
  };
  document.addEventListener('touchstart', silentUnlock, { once: true, passive: true });
  document.addEventListener('pointerdown', silentUnlock, { once: true });

  $('btn-reload-app')?.addEventListener('click', () => window.location.reload());

  // Header Brand Home & Mode Switch
  $('btn-brand-home')?.addEventListener('click', () => switchTab('practice'));
  $('mode-electric')?.addEventListener('click', () => setMode('electric'));
  $('mode-acoustic')?.addEventListener('click', () => setMode('acoustic'));

  // Bottom Navigation Tabs
  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  // Exercise Banner Shortcuts
  $('btn-open-list')?.addEventListener('click', () => switchTab('exercises'));
  $('btn-open-studio')?.addEventListener('click', openStudioModal);
  $('btn-open-studio-2')?.addEventListener('click', openStudioModal);
  $('btn-fav-current')?.addEventListener('click', () => {
    const id = state.selectedExercise?.id;
    if (!id) return;
    if (state.favorites.has(id)) state.favorites.delete(id);
    else state.favorites.add(id);
    saveFavorites();
    renderExerciseHeader();
  });

  // Fretboard Options Strip
  $('select-tuning')?.addEventListener('change', (e) => {
    state.tuningId = e.target.value;
    renderAll();
  });
  $('frets-15')?.addEventListener('click', () => { state.visibleFrets = 15; saveSettings(); renderAll(); });
  $('frets-24')?.addEventListener('click', () => { state.visibleFrets = 24; saveSettings(); renderAll(); });
  $('not-de')?.addEventListener('click', () => { state.notation = 'german'; saveSettings(); renderAll(); });
  $('not-int')?.addEventListener('click', () => { state.notation = 'international'; saveSettings(); renderAll(); });
  $('toggle-notes')?.addEventListener('click', () => { state.showNoteNames = !state.showNoteNames; renderAll(); });
  $('toggle-frets')?.addEventListener('click', () => { state.showFretNumbers = !state.showFretNumbers; renderAll(); });
  $('toggle-fingers')?.addEventListener('click', () => { state.showFingerings = !state.showFingerings; renderAll(); });

  document.querySelectorAll('.amp-btn').forEach((b) => {
    b.addEventListener('click', () => {
      state.electricTone = b.dataset.tone;
      saveSettings();
      renderOptionsStrip();
    });
  });

  // Transport & Practice Mode
  $('pm-playalong')?.addEventListener('click', () => {
    state.practiceMode = 'playAlong';
    updateTransportUI();
  });
  $('pm-step')?.addEventListener('click', () => {
    stopPlayback();
    state.practiceMode = 'stepByStep';
    updateTransportUI();
  });

  $('btn-play')?.addEventListener('click', togglePlayPause);
  $('btn-reset')?.addEventListener('click', () => {
    stopPlayback();
    state.currentStepIndex = state.abLoopEnabled ? state.loopStartStep : 0;
    state.completedLoops = 0;
    highlightCurrentStep();
  });
  $('btn-step-prev')?.addEventListener('click', stepBackward);
  $('btn-step-next')?.addEventListener('click', stepForward);
  $('btn-step-replay')?.addEventListener('click', replayCurrentStep);

  // Prominent Tempo Slider & Presets
  $('tempo-slider')?.addEventListener('input', (e) => {
    state.tempoPercent = Number(e.target.value);
    updateTempoUI();
  });
  document.querySelectorAll('.tempo-preset-btn').forEach((b) => {
    b.addEventListener('click', () => {
      state.tempoPercent = Number(b.dataset.pct);
      updateTempoUI();
    });
  });

  // Count-In, Metronome, A-B Loop, Speed Trainer
  $('toggle-countin')?.addEventListener('click', () => {
    state.countInEnabled = !state.countInEnabled;
    updateTransportUI();
  });
  $('toggle-metronome')?.addEventListener('click', () => {
    state.metronomeEnabled = !state.metronomeEnabled;
    updateTransportUI();
  });
  $('toggle-ab')?.addEventListener('click', () => {
    state.abLoopEnabled = !state.abLoopEnabled;
    renderTablature();
    updateTransportUI();
  });
  $('btn-set-a')?.addEventListener('click', () => {
    state.loopStartStep = state.currentStepIndex;
    if (state.loopEndStep < state.loopStartStep) state.loopEndStep = state.loopStartStep;
    state.abLoopEnabled = true;
    renderTablature();
    updateTransportUI();
  });
  $('btn-set-b')?.addEventListener('click', () => {
    state.loopEndStep = state.currentStepIndex;
    if (state.loopStartStep > state.loopEndStep) state.loopStartStep = state.loopEndStep;
    state.abLoopEnabled = true;
    renderTablature();
    updateTransportUI();
  });
  $('toggle-speed')?.addEventListener('click', () => {
    state.speedTrainerEnabled = !state.speedTrainerEnabled;
    updateTransportUI();
  });

  document.querySelectorAll('.stepper button').forEach((btn) => {
    btn.addEventListener('click', () => {
      const kind = btn.dataset.speed;
      const delta = Number(btn.dataset.delta);
      if (kind === 'step') state.speedStepPct = Math.max(2, Math.min(20, state.speedStepPct + delta));
      if (kind === 'loops') state.speedLoopsPerStep = Math.max(1, Math.min(8, state.speedLoopsPerStep + delta));
      if (kind === 'target') state.speedTargetPct = Math.max(60, Math.min(120, state.speedTargetPct + delta));
      updateTempoUI();
    });
  });

  // Exercise List Filters
  $('btn-filter-fav')?.addEventListener('click', () => {
    state.filterFavOnly = !state.filterFavOnly;
    renderExerciseList();
  });
  document.querySelectorAll('.diff-btn').forEach((b) => {
    b.addEventListener('click', () => {
      state.filterDifficulty = b.dataset.diff;
      renderExerciseList();
    });
  });

  // Chord Library Search & Detail
  $('chord-search')?.addEventListener('input', (e) => {
    state.chordSearch = e.target.value;
    renderChordLibrary();
  });
  $('btn-chord-back')?.addEventListener('click', closeChordDetail);
  $('btn-chord-strum')?.addEventListener('click', () => {
    if (state.selectedChord) strumChord(state.selectedChord);
  });

  // Tuner Toggle
  $('btn-tuner-toggle')?.addEventListener('click', () => {
    if (!tuner) return;
    if (tuner.isRunning) tuner.stop();
    else tuner.start();
  });

  // Studio Modal
  $('btn-close-studio')?.addEventListener('click', closeStudioModal);
  document.querySelectorAll('.modal-tab').forEach((tabBtn) => {
    tabBtn.addEventListener('click', () => {
      document.querySelectorAll('.modal-tab').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.mtab-panel').forEach((p) => p.classList.remove('active'));
      tabBtn.classList.add('active');
      $(`mtab-${tabBtn.dataset.mtab}`)?.classList.add('active');
    });
  });

  $('btn-gen-scale')?.addEventListener('click', () => {
    const ex = generateScaleExercise({
      rootPC: Number($('gen-scale-root').value),
      scaleId: $('gen-scale-type').value,
      patternId: $('gen-scale-pattern').value,
      startFret: Number($('gen-scale-fret').value) || 0,
      bpm: Number($('gen-scale-bpm').value) || 100,
      tuning: activeTuning(),
      mode: $('gen-scale-mode').value,
      notation: state.notation
    });
    state.customExercises.unshift(ex);
    saveCustomExercises();
    selectExercise(ex, true);
    closeStudioModal();
  });

  $('btn-gen-prog')?.addEventListener('click', () => {
    const ex = generateProgressionExercise({
      rootPC: Number($('gen-prog-root').value),
      progId: $('gen-prog-template').value,
      styleId: $('gen-prog-style').value,
      bpm: Number($('gen-prog-bpm').value) || 92,
      notation: state.notation
    });
    state.customExercises.unshift(ex);
    saveCustomExercises();
    selectExercise(ex, true);
    closeStudioModal();
  });

  $('json-file-input')?.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      $('json-textarea').value = txt;
      importExercisesJSON(txt);
    };
    reader.readAsText(file);
    e.target.value = '';
  });

  $('btn-json-import-text')?.addEventListener('click', () => {
    importExercisesJSON($('json-textarea').value);
  });
  $('btn-json-export')?.addEventListener('click', exportCurrentExerciseJSON);
  $('btn-json-load-current')?.addEventListener('click', () => {
    if (!state.selectedExercise) return;
    $('json-textarea').value = JSON.stringify(state.selectedExercise, null, 2);
    const statusEl = $('json-status');
    statusEl.className = 'json-status ok';
    statusEl.textContent = 'Aktuelle Übung als JSON geladen.';
  });

  // Keyboard shortcuts (great for iPad / Mac testing too!)
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.tagName === 'SELECT') return;
    if (state.tab !== 'practice') return;
    if (e.code === 'Space') { e.preventDefault(); togglePlayPause(); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); stepForward(); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); stepBackward(); }
    else if (e.key === 'r' || e.key === 'R') { replayCurrentStep(); }
  });

  // Re-render canvases cleanly on iPhone Portrait <-> Landscape rotation
  window.addEventListener('resize', () => {
    renderPracticeFretboard();
    if (state.selectedChord) renderChordDetailFretboard();
  });
}

async function init() {
  loadLocalData();
  registerServiceWorker();

  practiceFretboard = new InteractiveFretboard($('practice-fretboard'), pluckFret);
  chordFretboard = new InteractiveFretboard($('chord-fretboard'), pluckFret);

  tuner = new WebPitchTuner((info) => {
    const btn = $('btn-tuner-toggle');
    if (btn) btn.textContent = info.isRunning ? '⏹ Ausschalten' : '🎙 Einschalten';
    if (info.status !== undefined) $('tuner-status').textContent = info.status;

    const noteEl = $('tuner-note');
    const needle = $('tuner-needle');
    if (info.midi !== undefined && info.midi !== null) {
      const inTune = Math.abs(info.cents) <= 4;
      noteEl.textContent = noteName(info.midi, state.notation, true);
      noteEl.classList.toggle('in-tune', inTune);
      $('tuner-freq').textContent = `${info.freq.toFixed(1)} Hz`;
      $('tuner-cents').textContent = `${info.cents >= 0 ? '+' : ''}${Math.round(info.cents)} Cent`;
      needle.classList.remove('hidden');
      const pct = 50 + (info.cents / 50) * 44;
      needle.style.left = `${pct}%`;
    } else if (!info.isRunning) {
      noteEl.textContent = '—';
      noteEl.classList.remove('in-tune');
      $('tuner-freq').textContent = '0.0 Hz';
      $('tuner-cents').textContent = 'Deaktiviert';
      needle.classList.add('hidden');
    }
  });

  bindUI();

  try {
    const [chordsRes, exRes] = await Promise.all([
      fetch('./data/chords.json'),
      fetch('./data/exercises.json')
    ]);
    state.chords = await chordsRes.json();
    state.builtInExercises = await exRes.json();
  } catch (err) {
    $('ex-title').textContent = 'Offline-Daten konnten nicht geladen werden';
    $('ex-desc').textContent = 'Bitte öffne die App über einen Webserver (z. B. GitHub Pages oder python3 -m http.server).';
  }

  setMode(state.mode);
  updateBackButton();
}

init();
