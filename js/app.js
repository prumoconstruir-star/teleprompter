// Liga todas as partes: roteiros, escolha do modo, teleprompter,
// gravação, ajustes e revisão dos takes.

import {
  DEFAULT_SETTINGS, loadSettings, saveSettings, loadScripts, saveScripts, getCurrentId, setCurrentId,
  uid, takesDB, storageInfo, askPersistentStorage,
} from './storage.js';
import { parseScript, vocabulary, estimateSeconds, formatDuration } from './text.js';
import { Matcher } from './matcher.js';
import { Prompter } from './prompter.js';
import { pickEngine, createEngine, unlockAudio, isMobileDevice, localModelCached, localSpeechAvailable } from './speech.js';
import { openCamera, openMic, stopStream, listDevices, friendlyMediaError, qualityBitrate, cameraAvailable, videoInfo } from './camera.js';
import { TakeRecorder, extensionFor, recordingSupported } from './recorder.js';
import { createDiagnostics } from './diag.js';

const $ = (s) => document.querySelector(s);
const S = loadSettings();
let scripts = loadScripts();
let current = scripts.find((s) => s.id === getCurrentId()) || scripts[0];
const ui = { diagEngine: localSpeechAvailable() ? 'local' : 'browser', diagFacing: 'user' };
const save = () => saveSettings(S);
const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(navigator.userAgent);

// ---------------------------------------------------------------------------
// Avisos
// ---------------------------------------------------------------------------
let toastTimer;
function toast(msg, ms = 3800) {
  const el = $('#toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (el.hidden = true), ms);
}

const fmtMB = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : Math.max(0.1, b / 1e6).toFixed(1) + ' MB');

// ---------------------------------------------------------------------------
// Botões de opção (segmentados), ligados às configurações
// ---------------------------------------------------------------------------
function segValue(name) {
  return name in S ? S[name] : ui[name];
}

function refreshSegs() {
  document.querySelectorAll('.seg[data-name]').forEach((seg) => {
    const v = String(segValue(seg.dataset.name));
    seg.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.value === v)));
  });
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('.seg[data-name] button');
  if (!b) return;
  e.preventDefault();
  const name = b.parentElement.dataset.name;
  if (name in S) {
    S[name] = typeof DEFAULT_SETTINGS[name] === 'number' ? Number(b.value) : b.value;
    save();
  } else ui[name] = b.value;
  refreshSegs();
  onSettingChanged(name);
});

// ---------------------------------------------------------------------------
// Tela de roteiros
// ---------------------------------------------------------------------------
const listEl = $('#script-list');
const titleEl = $('#script-title');
const textEl = $('#script-text');

function wordInfo(text) {
  const n = parseScript(text).words.length;
  return { n, label: `${n} palavra${n === 1 ? '' : 's'} · cerca de ${formatDuration(estimateSeconds(n))}` };
}

function renderList() {
  listEl.textContent = '';
  [...scripts]
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .forEach((s) => {
      const li = document.createElement('li');
      li.className = s.id === current.id ? 'active' : '';
      const t = document.createElement('span');
      t.className = 't';
      t.textContent = s.title || 'Sem título';
      const m = document.createElement('span');
      m.className = 'm';
      m.textContent = wordInfo(s.text).label;
      li.append(t, m);
      li.onclick = () => {
        selectScript(s.id);
        $('#sidebar').classList.remove('open');
      };
      listEl.appendChild(li);
    });
}

function updateStats() {
  $('#script-stats').textContent = wordInfo(current.text).label;
}

async function updateTakesCount() {
  try {
    const l = await takesDB.list(current.id);
    $('#takes-count').textContent = l.length ? `Takes (${l.length})` : 'Takes';
  } catch {
    $('#takes-count').textContent = 'Takes';
  }
}

function selectScript(id) {
  current = scripts.find((s) => s.id === id) || scripts[0];
  setCurrentId(current.id);
  titleEl.value = current.title;
  textEl.value = current.text;
  updateStats();
  renderList();
  updateTakesCount();
}

let saveTimer, statsTimer;
function scheduleSave() {
  current.updatedAt = Date.now();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    saveScripts(scripts);
    renderList();
  }, 350);
}

titleEl.addEventListener('input', () => {
  current.title = titleEl.value;
  scheduleSave();
});
textEl.addEventListener('input', () => {
  current.text = textEl.value;
  scheduleSave();
  clearTimeout(statsTimer);
  statsTimer = setTimeout(updateStats, 200);
});

$('#btn-new').onclick = () => {
  const s = { id: uid(), title: 'Novo roteiro', text: '', updatedAt: Date.now() };
  scripts.unshift(s);
  saveScripts(scripts);
  selectScript(s.id);
  $('#sidebar').classList.remove('open');
  titleEl.select();
};

$('#btn-delete').onclick = async () => {
  if (!confirm(`Apagar o roteiro "${current.title || 'Sem título'}"? Os takes gravados dele também serão apagados.`)) return;
  try {
    for (const t of await takesDB.list(current.id)) await takesDB.remove(t.id);
  } catch {}
  scripts = scripts.filter((s) => s.id !== current.id);
  if (!scripts.length) scripts.push({ id: uid(), title: 'Novo roteiro', text: '', updatedAt: Date.now() });
  saveScripts(scripts);
  selectScript(scripts[0].id);
};

$('#btn-open-sidebar').onclick = () => $('#sidebar').classList.add('open');
$('#btn-close-sidebar').onclick = () => $('#sidebar').classList.remove('open');
$('#btn-takes').onclick = () => openReview();
$('#btn-start').onclick = openSetup;
$('#btn-diagnostics').onclick = () => {
  $('#sidebar').classList.remove('open');
  showScreen('diag');
  diagnostics.open();
};

function showScreen(name) {
  $('#screen-library').hidden = name !== 'library';
  $('#screen-prompter').hidden = name !== 'prompter';
  $('#screen-diag').hidden = name !== 'diag';
}

// ---------------------------------------------------------------------------
// Escolha do modo
// ---------------------------------------------------------------------------
const dlgSetup = $('#dlg-setup');

function openSetup() {
  if (!parseScript(current.text).words.length) {
    toast('Escreva ou cole o roteiro antes de iniciar.');
    textEl.focus();
    return;
  }
  const canRecord = cameraAvailable() && recordingSupported();
  $('#card-record').classList.toggle('disabled', !canRecord);
  if (!canRecord && S.mode === 'record') S.mode = 'prompt';
  $('#opt-client').checked = S.clientMode;
  $('#opt-mirror').checked = S.mirrorH;
  refreshSetup();
  refreshSegs();
  fillMics();
  dlgSetup.showModal();
}

function refreshSetup() {
  dlgSetup.querySelectorAll('input[name=mode]').forEach((r) => {
    r.checked = r.value === S.mode;
    r.closest('.mode-card').classList.toggle('selected', r.checked);
  });
  $('#opts-record').hidden = S.mode !== 'record';
  $('#opts-prompt').hidden = S.mode !== 'prompt';
  let msg;
  if (S.scrollMode === 'fixed') msg = 'O texto vai rolar sozinho, na velocidade escolhida nos ajustes.';
  else {
    const kind = pickEngine(S, { recording: S.mode === 'record' });
    if (kind === 'local')
      msg = 'Voz: reconhecimento offline, no próprio aparelho.' + (localModelCached() ? '' : ' Na primeira vez ele baixa 31 MB.');
    else if (kind === 'browser') msg = 'Voz: reconhecimento do navegador (precisa de internet).';
    else msg = 'Este navegador não reconhece voz. Use o Chrome, o Edge ou o Safari, ou escolha velocidade fixa.';
  }
  if (!window.isSecureContext) msg += ' Atenção: abra o site por um endereço https para liberar câmera e microfone.';
  $('#setup-engine').textContent = msg;
}

async function fillMics() {
  const sel = $('#opt-mic');
  const { mics } = await listDevices();
  sel.length = 1;
  mics.forEach((m, i) => {
    if (!m.deviceId || m.deviceId === 'default') return;
    const o = document.createElement('option');
    o.value = m.deviceId;
    o.textContent = m.label || `Microfone ${i + 1}`;
    sel.appendChild(o);
  });
  sel.value = [...sel.options].some((o) => o.value === S.micId) ? S.micId : '';
}

dlgSetup.querySelectorAll('input[name=mode]').forEach((r) =>
  r.addEventListener('change', () => {
    S.mode = r.value;
    save();
    refreshSetup();
  }),
);
$('#opt-client').onchange = (e) => { S.clientMode = e.target.checked; save(); };
$('#opt-mirror').onchange = (e) => { S.mirrorH = e.target.checked; save(); };
$('#opt-mic').onchange = (e) => { S.micId = e.target.value; save(); };
$('#btn-setup-cancel').onclick = () => dlgSetup.close();
$('#btn-go').onclick = () => {
  unlockAudio(); // precisa acontecer dentro do toque (iPhone)
  dlgSetup.close();
  startSession();
};

// ---------------------------------------------------------------------------
// Teleprompter
// ---------------------------------------------------------------------------
const prEl = $('#screen-prompter');
const preview = $('#preview');
const voiceChip = $('#st-voice');
const recBtn = $('#c-record');
const playBtn = $('#c-play');
const settingsEl = $('#settings');
const prompter = new Prompter($('#pr-viewport'), $('#pr-text'));
let session = null;

prompter.onWordClick = (w) => {
  if (!session) return;
  if (prEl.classList.contains('client') && !prEl.classList.contains('show-controls')) return;
  if (dragMoved) return;
  jumpTo(w);
};
prompter.onFixedCursor = (w) => {
  if (!session) return;
  session.matcher.setCursor(w);
  updateProgress();
};

function applyPrompterSettings() {
  const st = prEl.style;
  st.setProperty('--fs', S.fontSize + 'px');
  st.setProperty('--fs-rec', S.fontSizeRecord + 'px');
  st.setProperty('--col', S.columnWidth + '%');
  st.setProperty('--lines', S.bandLines);
  st.setProperty('--readline', S.readingLine + '%');
  const rec = !!session?.recording;
  prEl.classList.toggle('theme-yellow', S.theme === 'yellow');
  prEl.classList.toggle('theme-light', S.theme === 'light');
  prEl.classList.toggle('dim', S.dimRead);
  prEl.classList.toggle('mirror-h', S.mirrorH && !rec);
  prEl.classList.toggle('mirror-v', S.mirrorV && !rec);
  prEl.classList.toggle('client', S.clientMode && !rec);
  $('#c-mirror').classList.toggle('on', S.mirrorH);
  prompter.fixed.wpm = S.wpm;
  prompter.readingLine = S.readingLine;
  requestAnimationFrame(() => prompter.layout());
}

async function startSession() {
  const recording = S.mode === 'record';
  const parsed = parseScript(current.text, S.lang);
  if (!parsed.words.length) return toast('O roteiro está vazio.');
  session = {
    recording, parsed,
    matcher: new Matcher(parsed.words, { lang: S.lang, sensitivity: S.sensitivity }),
    engine: null, stream: null, recorder: null, following: false,
    startedAt: 0, resumedAt: 0, elapsedBefore: 0, lastAdvance: Date.now(), ended: false, engineState: 'idle',
  };
  showScreen('prompter');
  prEl.classList.toggle('record', recording);
  prEl.classList.remove('show-controls', 'idle');
  applyPrompterSettings();
  prompter.load(parsed);
  prompter.setMode(recording ? 'record' : 'prompt');
  prompter.setFixed(S.scrollMode === 'fixed', S.wpm);
  recBtn.classList.remove('recording');
  $('#st-rec').hidden = true;
  updateProgress();
  updatePlayButton();
  renderVoiceChip();
  keepAwake(true);
  askPersistentStorage();
  const s = session;
  if (!(await openMedia())) return;
  if (S.scrollMode === 'voice' && !(await prepareEngine())) return;
  if (session !== s) return;
  if (recording) showTip('Toque no botão vermelho para gravar. O texto anda junto com a sua voz.', 6000);
  else beginFollowing(true);
}

async function openMedia() {
  const s = session;
  try {
    if (s.recording) {
      s.stream = await openCamera({ facing: S.facing, quality: S.quality, micId: S.micId, rawAudio: S.rawAudio });
      if (session !== s) { stopStream(s.stream); return false; }
      preview.srcObject = s.stream;
      preview.play().catch(() => {});
      const info = videoInfo(s.stream);
      preview.classList.toggle('mirror', (info?.facing || S.facing) === 'user');
      s.stream.getVideoTracks()[0]?.addEventListener('ended', onTrackEnded);
      updateOrientationHint();
    } else if (S.scrollMode === 'voice' && pickEngine(S, { recording: false }) === 'local') {
      s.stream = await openMic({ micId: S.micId });
      if (session !== s) { stopStream(s.stream); return false; }
    }
    return true;
  } catch (err) {
    if (session !== s) return false;
    showOverlay({
      title: 'Não consegui abrir a câmera ou o microfone',
      text: friendlyMediaError(err),
      actions: [
        { label: 'Tentar de novo', primary: true, onClick: () => { hideOverlay(); retryMedia(); } },
        { label: 'Voltar', onClick: exitSession },
      ],
    });
    return false;
  }
}

async function retryMedia() {
  const s = session;
  if (!s) return;
  if (!(await openMedia())) return;
  if (S.scrollMode === 'voice' && !s.engine && !(await prepareEngine())) return;
  if (!s.recording && !s.following) beginFollowing(true);
}

async function prepareEngine() {
  const s = session;
  const kind = pickEngine(S, { recording: s.recording });
  if (!kind) {
    showOverlay({
      title: 'Sem reconhecimento de voz',
      text: 'Este navegador não reconhece voz. Use o Chrome, o Edge ou o Safari, ou role o texto em velocidade fixa.',
      actions: [
        { label: 'Usar velocidade fixa', primary: true, onClick: () => { hideOverlay(); setScrollMode('fixed'); } },
        { label: 'Voltar', onClick: exitSession },
      ],
    });
    return false;
  }
  const engine = createEngine(kind, {
    lang: S.lang,
    vocabulary: S.useVocabulary && kind === 'local' ? vocabulary(s.parsed.words) : null,
  });
  s.engine = engine;
  engine.onupdate = onHeard;
  engine.onstate = (st, detail) => {
    if (session !== s) return;
    s.engineState = st;
    if (st === 'error') toast(detail || 'Erro no reconhecimento de voz.', 7000);
    renderVoiceChip();
  };
  engine.onlevel = (l) => voiceChip.style.setProperty('--lvl', l.toFixed(2));
  if (kind === 'local') {
    try {
      if (!s.stream) s.stream = await openMic({ micId: S.micId });
      showOverlay({
        spinner: true,
        title: 'Preparando a voz',
        text: localModelCached() ? 'Só um instante…' : 'Baixando o reconhecimento de voz (31 MB). Isso só acontece na primeira vez.',
      });
      await engine.start(s.stream);
      engine.pause();
    } catch (err) {
      if (session !== s) return false;
      s.engine = null;
      engine.stop();
      showOverlay({
        title: 'O reconhecimento de voz não carregou',
        text: (err?.message || String(err)) + (navigator.onLine ? '' : ' Você parece estar sem internet.'),
        actions: [
          { label: 'Tentar de novo', primary: true, onClick: async () => { hideOverlay(); if (await prepareEngine()) afterEngineReady(); } },
          { label: 'Usar velocidade fixa', onClick: () => { hideOverlay(); setScrollMode('fixed'); } },
          { label: 'Voltar', onClick: exitSession },
        ],
      });
      return false;
    }
    if (session !== s) { engine.stop(); return false; }
    hideOverlay();
  }
  s.engineState = 'ready';
  renderVoiceChip();
  return true;
}

function afterEngineReady() {
  if (session && !session.recording && !session.following) beginFollowing(true);
}

function onHeard(seg, text, fin) {
  const s = session;
  if (!s || !s.following || S.scrollMode !== 'voice') return;
  const before = s.matcher.cursor;
  const c = s.matcher.update(seg, text, fin);
  if (c !== before) {
    prompter.setCursor(c);
    s.lastAdvance = Date.now();
    updateProgress();
    if (s.matcher.done) onReachedEnd();
  }
}

function onReachedEnd() {
  const s = session;
  if (!s || s.ended) return;
  s.ended = true;
  if (s.recorder && S.stopAtEnd) {
    showTip('Fim do texto. Parando a gravação…', 2000);
    setTimeout(() => session === s && s.recorder && stopRecording(), 2000);
  } else showTip('Fim do roteiro', 2500);
}

function countdown(sec) {
  return new Promise((resolve) => {
    const el = $('#pr-countdown');
    if (!sec) return resolve();
    let n = sec;
    el.textContent = n;
    el.hidden = false;
    const t = setInterval(() => {
      n--;
      if (n <= 0) {
        clearInterval(t);
        el.hidden = true;
        resolve();
      } else el.textContent = n;
    }, 1000);
  });
}

async function beginFollowing(withCountdown) {
  const s = session;
  if (!s || s.following || s.counting) return;
  hideTip();
  if (withCountdown) {
    s.counting = true;
    await countdown(S.countdown);
    s.counting = false;
    if (session !== s) return;
  }
  s.following = true;
  if (!s.startedAt) s.startedAt = Date.now();
  s.resumedAt = Date.now();
  if (S.scrollMode === 'fixed') {
    prompter.setFixed(true, S.wpm);
    prompter.setFixedPlaying(true);
  } else if (s.engine) {
    s.matcher.resetSegment();
    s.matcher.setCursor(prompter.cursor);
    s.lastAdvance = Date.now();
    s.engine.resume();
  }
  updatePlayButton();
  renderVoiceChip();
  scheduleIdle();
}

function pauseFollowing() {
  const s = session;
  if (!s || !s.following) return;
  s.following = false;
  if (S.scrollMode === 'fixed') prompter.setFixedPlaying(false);
  else s.engine?.pause();
  s.elapsedBefore += Date.now() - s.resumedAt;
  updatePlayButton();
  renderVoiceChip();
  setIdle(false);
}

function togglePlay() {
  const s = session;
  if (!s) return;
  if (s.following) pauseFollowing();
  else beginFollowing(!s.recording && !s.startedAt);
}

function jumpTo(w) {
  const s = session;
  if (!s) return;
  w = Math.max(0, Math.min(s.parsed.words.length, w));
  prompter.jumpTo(w);
  s.matcher.setCursor(w);
  s.lastAdvance = Date.now();
  s.ended = w >= s.parsed.words.length;
  updateProgress();
}

function updateProgress() {
  $('#st-progress').style.width = (prompter.progress * 100).toFixed(1) + '%';
}

function updatePlayButton() {
  const on = !!session?.following;
  playBtn.querySelector('use').setAttribute('href', on ? '#i-pause' : '#i-play');
  playBtn.setAttribute('aria-label', on ? 'Pausar' : session?.recording ? 'Ensaiar sem gravar' : 'Começar');
  playBtn.title = on ? 'Pausar (espaço)' : session?.recording ? 'Ensaiar sem gravar (espaço)' : 'Começar (espaço)';
}

function renderVoiceChip() {
  const s = session;
  const label = voiceChip.querySelector('span');
  voiceChip.className = 'chip';
  if (!s) return;
  if (S.scrollMode === 'fixed') {
    label.textContent = s.following ? `Rolando · ${S.wpm} palavras/min` : 'Velocidade fixa · pausado';
    voiceChip.classList.add(s.following ? 'listening' : 'idle');
    return;
  }
  const st = s.engineState;
  if (st === 'loading') { voiceChip.classList.add('loading'); label.textContent = 'Preparando a voz…'; }
  else if (st === 'error') { voiceChip.classList.add('error'); label.textContent = 'Erro na voz'; }
  else if (!s.following) { label.textContent = s.recording && !s.recorder ? 'Pronto' : 'Pausado'; }
  else if (Date.now() - s.lastAdvance > 2500) { voiceChip.classList.add('waiting'); label.textContent = 'Aguardando você'; }
  else { voiceChip.classList.add('listening'); label.textContent = 'Ouvindo'; }
}

// relógio, REC e "aguardando você"
setInterval(() => {
  const s = session;
  if (!s) return;
  const el = s.elapsedBefore + (s.following ? Date.now() - s.resumedAt : 0);
  $('#st-time').textContent = formatDuration(el / 1000);
  if (s.recorder) $('#st-rec span').textContent = 'REC ' + formatDuration(s.recorder.elapsed);
  if (s.following && S.scrollMode === 'voice') renderVoiceChip();
}, 300);

// ----- Gravação -----
async function toggleRecord() {
  const s = session;
  if (!s || !s.recording || s.busy) return;
  if (s.recorder) return stopRecording();
  if (!s.stream) return toast('A câmera não está aberta.');
  s.busy = true;
  hideTip();
  closeSettings();
  recBtn.disabled = true;
  try {
    if (s.following) pauseFollowing();
    await countdown(S.countdown);
    if (session !== s) return;
    const takes = await takesDB.list(current.id);
    const number = takes.reduce((m, t) => Math.max(m, t.number || 0), 0) + 1;
    const rec = new TakeRecorder(s.stream, { videoBitsPerSecond: qualityBitrate(S.quality) });
    await rec.start({
      scriptId: current.id, scriptTitle: current.title || 'Roteiro', number,
      startWord: prompter.cursor, format: S.format, facing: S.facing,
    });
    rec.rec.onerror = () => {
      toast('A gravação parou por um erro do aparelho. O que foi gravado foi salvo.', 6000);
      stopRecording();
    };
    s.recorder = rec;
    s.ended = prompter.cursor >= s.parsed.words.length;
    $('#st-rec').hidden = false;
    recBtn.classList.add('recording');
    recBtn.setAttribute('aria-label', 'Parar gravação');
    $('#c-flip').disabled = true;
    await beginFollowing(false);
  } catch (err) {
    toast('Não foi possível gravar: ' + (err?.message || err), 6000);
  } finally {
    s.busy = false;
    recBtn.disabled = false;
  }
}

async function stopRecording({ review = true } = {}) {
  const s = session;
  const rec = s?.recorder;
  if (!rec) return null;
  s.recorder = null;
  pauseFollowing();
  recBtn.classList.remove('recording');
  recBtn.setAttribute('aria-label', 'Gravar');
  $('#st-rec').hidden = true;
  $('#c-flip').disabled = false;
  if (review) showOverlay({ spinner: true, title: 'Salvando o take…' });
  try {
    const take = await rec.stop();
    hideOverlay();
    updateTakesCount();
    if (review) openReview(take.id);
    return take;
  } catch (err) {
    hideOverlay();
    toast('Erro ao salvar o take: ' + (err?.message || err), 6000);
    return null;
  }
}

function onTrackEnded() {
  const s = session;
  if (!s) return;
  if (s.recorder) {
    toast('A câmera foi interrompida. O que foi gravado até aqui está salvo.', 6000);
    stopRecording();
  } else {
    showOverlay({
      title: 'A câmera foi desligada',
      text: 'Outro app pode ter usado a câmera, ou a tela foi bloqueada.',
      actions: [
        { label: 'Reabrir câmera', primary: true, onClick: () => { hideOverlay(); reopenCamera(); } },
        { label: 'Sair', onClick: exitSession },
      ],
    });
  }
}

async function reopenCamera() {
  const s = session;
  if (!s || !s.recording || s.recorder) return;
  const wasFollowing = s.following;
  if (wasFollowing) pauseFollowing();
  const localEngine = s.engine?.kind === 'local';
  if (localEngine) {
    s.engine.stop();
    s.engine = null;
  }
  stopStream(s.stream);
  s.stream = null;
  if (!(await openMedia())) return;
  if (localEngine && S.scrollMode === 'voice' && !(await prepareEngine())) return;
  if (wasFollowing) beginFollowing(false);
}

async function flipCamera() {
  const s = session;
  if (!s || !s.recording || s.recorder || s.busy) return;
  s.busy = true;
  S.facing = S.facing === 'user' ? 'environment' : 'user';
  save();
  refreshSegs();
  await reopenCamera();
  s.busy = false;
}

// ----- Sair -----
async function exitSession() {
  const s = session;
  if (s?.recorder) {
    if (!confirm('Parar a gravação e sair? O take será salvo.')) return;
    await stopRecording({ review: false });
  }
  session = null;
  if (s) {
    s.engine?.stop();
    stopStream(s.stream);
  }
  preview.srcObject = null;
  prompter.setFixed(false);
  hideOverlay();
  hideTip();
  closeSettings();
  $('#pr-countdown').hidden = true;
  $('#pr-orient').hidden = true;
  keepAwake(false);
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  showScreen('library');
  updateTakesCount();
}

// ----- Overlay e dicas -----
function showOverlay({ title, text = '', spinner = false, actions = [] }) {
  $('#ov-title').textContent = title;
  $('#ov-text').textContent = text;
  $('#ov-spin').hidden = !spinner;
  const box = $('#ov-actions');
  box.textContent = '';
  actions.forEach((a) => {
    const b = document.createElement('button');
    b.className = 'btn' + (a.primary ? ' primary' : '');
    b.textContent = a.label;
    b.onclick = a.onClick;
    box.appendChild(b);
  });
  $('#pr-overlay').hidden = false;
}
function hideOverlay() {
  $('#pr-overlay').hidden = true;
}

let tipTimer;
function showTip(text, ms = 4000) {
  const el = $('#pr-tip');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(tipTimer);
  tipTimer = setTimeout(() => (el.hidden = true), ms);
}
function hideTip() {
  $('#pr-tip').hidden = true;
}

function updateOrientationHint() {
  const el = $('#pr-orient');
  if (!session?.recording || !isMobileDevice()) return (el.hidden = true);
  const portrait = matchMedia('(orientation: portrait)').matches;
  const wantPortrait = S.format === '9:16';
  el.hidden = portrait === wantPortrait;
  el.textContent = wantPortrait ? 'Gire o aparelho para ficar em pé (9:16)' : 'Gire o aparelho para ficar deitado (16:9)';
}
addEventListener('resize', updateOrientationHint);

// ----- Botões da tela -----
$('#c-exit').onclick = exitSession;
$('#c-restart').onclick = () => jumpTo(0);
$('#c-flip').onclick = flipCamera;
recBtn.onclick = toggleRecord;
playBtn.onclick = togglePlay;
$('#c-mirror').onclick = () => setSetting('mirrorH', !S.mirrorH);
$('#c-full').onclick = toggleFullscreen;
$('#c-settings').onclick = () => (settingsEl.hidden ? openSettings() : closeSettings());

const fsEl = document.documentElement;
if (!(fsEl.requestFullscreen || fsEl.webkitRequestFullscreen)) $('#c-full').hidden = true;
function toggleFullscreen() {
  if (document.fullscreenElement || document.webkitFullscreenElement) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
  else (fsEl.requestFullscreen || fsEl.webkitRequestFullscreen)?.call(fsEl)?.catch?.(() => {});
}

// ----- Esconder os botões enquanto lê -----
let idleTimer;
function setIdle(v) {
  prEl.classList.toggle('idle', v);
}
function scheduleIdle() {
  clearTimeout(idleTimer);
  setIdle(false);
  if (session?.following && !session.recording && settingsEl.hidden)
    idleTimer = setTimeout(() => session?.following && settingsEl.hidden && setIdle(true), 3000);
}

// Modo cliente: segurar o dedo 1 s mostra os botões.
let lpTimer, lpStart, hideCtlTimer;
let dragStart = null, dragMoved = false;
prEl.addEventListener('pointerdown', (e) => {
  scheduleIdle();
  dragMoved = false;
  if (e.target.closest('.pr-controls, .pr-overlay, button')) return;
  dragStart = { y: e.clientY };
  if (prEl.classList.contains('client')) {
    lpStart = { x: e.clientX, y: e.clientY };
    clearTimeout(lpTimer);
    lpTimer = setTimeout(() => {
      prEl.classList.toggle('show-controls');
      clearTimeout(hideCtlTimer);
      if (prEl.classList.contains('show-controls'))
        hideCtlTimer = setTimeout(() => prEl.classList.remove('show-controls'), 8000);
    }, 800);
  }
});
prEl.addEventListener('pointermove', (e) => {
  if (lpStart && Math.hypot(e.clientX - lpStart.x, e.clientY - lpStart.y) > 12) clearTimeout(lpTimer);
  if (dragStart && S.scrollMode === 'fixed' && session && e.buttons) {
    const dy = e.clientY - dragStart.y;
    if (Math.abs(dy) > 6 || dragMoved) {
      dragMoved = true;
      prompter.nudge(dy);
      dragStart.y = e.clientY;
    }
  }
  if (!e.buttons) scheduleIdle();
});
const endPointer = () => {
  clearTimeout(lpTimer);
  lpStart = null;
  dragStart = null;
  setTimeout(() => (dragMoved = false), 0);
};
prEl.addEventListener('pointerup', endPointer);
prEl.addEventListener('pointercancel', endPointer);

// ----- Teclado (e pedais/controles Bluetooth que enviam setas) -----
document.addEventListener('keydown', (e) => {
  if (!session || prEl.hidden) return;
  if (e.target.closest?.('input, select, textarea') || document.querySelector('dialog[open]')) return;
  const k = e.key;
  let handled = true;
  if (k === ' ') togglePlay();
  else if (k === 'ArrowRight') jumpTo(prompter.cursor + 1);
  else if (k === 'ArrowLeft') jumpTo(prompter.cursor - 1);
  else if (k === 'ArrowDown' || k === 'PageDown') jumpTo(prompter.lineStep(1));
  else if (k === 'ArrowUp' || k === 'PageUp') jumpTo(prompter.lineStep(-1));
  else if (k === 'Home') jumpTo(0);
  else if (k === 'g' || k === 'G') toggleRecord();
  else if (k === 'm' || k === 'M') setSetting('mirrorH', !S.mirrorH);
  else if (k === 'f' || k === 'F') toggleFullscreen();
  else if (k === '+' || k === '=') bumpFont(1);
  else if (k === '-' || k === '_') bumpFont(-1);
  else if (k === 'Escape') settingsEl.hidden ? exitSession() : closeSettings();
  else handled = false;
  if (handled) e.preventDefault();
  scheduleIdle();
});

function bumpFont(dir) {
  if (session?.recording) setSetting('fontSizeRecord', Math.max(16, Math.min(60, S.fontSizeRecord + dir * 2)));
  else setSetting('fontSize', Math.max(20, Math.min(150, S.fontSize + dir * 4)));
}

// ---------------------------------------------------------------------------
// Ajustes
// ---------------------------------------------------------------------------
const RANGES = [
  ['s-font', 'o-font', 'fontSize', (v) => v + ' px'],
  ['s-fontrec', 'o-fontrec', 'fontSizeRecord', (v) => v + ' px'],
  ['s-lines', 'o-lines', 'bandLines', (v) => v + (v == 1 ? ' linha' : ' linhas')],
  ['s-width', 'o-width', 'columnWidth', (v) => v + '%'],
  ['s-readline', 'o-readline', 'readingLine', (v) => v + '% da tela'],
  ['s-wpm', 'o-wpm', 'wpm', (v) => v + ' palavras/min'],
];
const CHECKS = [
  ['s-dim', 'dimRead'], ['s-mirrorH', 'mirrorH'], ['s-mirrorV', 'mirrorV'],
  ['s-vocab', 'useVocabulary'], ['s-raw', 'rawAudio'], ['s-stopend', 'stopAtEnd'],
];

function fillSettings() {
  RANGES.forEach(([id, out, key, fmt]) => {
    $('#' + id).value = S[key];
    $('#' + out).textContent = fmt(S[key]);
  });
  CHECKS.forEach(([id, key]) => ($('#' + id).checked = !!S[key]));
  $('#s-lang').value = S.lang;
  refreshSegs();
}

RANGES.forEach(([id, out, key, fmt]) =>
  $('#' + id).addEventListener('input', (e) => {
    $('#' + out).textContent = fmt(e.target.value);
    setSetting(key, Number(e.target.value), { fill: false });
  }),
);
CHECKS.forEach(([id, key]) => $('#' + id).addEventListener('change', (e) => setSetting(key, e.target.checked)));
$('#s-lang').addEventListener('change', (e) => setSetting('lang', e.target.value));

function setSetting(key, value, { fill = true } = {}) {
  S[key] = value;
  save();
  if (fill && !settingsEl.hidden) fillSettings();
  onSettingChanged(key);
}

function onSettingChanged(name) {
  if (dlgSetup.open) refreshSetup();
  if (name === 'diagEngine' || name === 'diagFacing') return diagnostics.onSeg(name);
  if (!session) return;
  if (name === 'scrollMode') return switchScrollMode();
  if (name === 'sensitivity') session.matcher.setSensitivity(S.sensitivity);
  if (name === 'wpm') prompter.fixed.wpm = S.wpm;
  applyPrompterSettings();
}

function setScrollMode(mode) {
  S.scrollMode = mode;
  save();
  refreshSegs();
  switchScrollMode();
}

async function switchScrollMode() {
  const s = session;
  if (!s) return;
  const wasFollowing = s.following;
  if (wasFollowing) pauseFollowing();
  prompter.setFixed(S.scrollMode === 'fixed', S.wpm);
  if (S.scrollMode === 'voice') {
    if (!s.engine) {
      if (!s.recording && !s.stream && pickEngine(S, { recording: false }) === 'local') {
        try { s.stream = await openMic({ micId: S.micId }); } catch (err) { toast(friendlyMediaError(err), 6000); }
      }
      if (!(await prepareEngine())) return;
    }
    s.matcher.setCursor(prompter.cursor);
  }
  renderVoiceChip();
  if (wasFollowing || (!s.recording && !s.startedAt)) beginFollowing(false);
}

function openSettings() {
  settingsEl.classList.toggle('rec-mode', !!session?.recording);
  fillSettings();
  settingsEl.hidden = false;
  setIdle(false);
  clearTimeout(idleTimer);
}
function closeSettings() {
  settingsEl.hidden = true;
  scheduleIdle();
}
$('#settings-close').onclick = closeSettings;

// ---------------------------------------------------------------------------
// Tela sempre acesa
// ---------------------------------------------------------------------------
let wakeLock = null;
let wantAwake = false;
async function keepAwake(on) {
  wantAwake = on;
  try {
    if (on) wakeLock = (await navigator.wakeLock?.request('screen')) || null;
    else {
      await wakeLock?.release();
      wakeLock = null;
    }
  } catch {}
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (wantAwake) keepAwake(true);
  if (session) unlockAudio();
});

// ---------------------------------------------------------------------------
// Revisar takes
// ---------------------------------------------------------------------------
const dlgReview = $('#dlg-review');
const rvVideo = $('#rv-video');
let rvTake = null;
let rvBlob = null;
let rvUrl = null;

async function openReview(takeId = null) {
  let takes = [];
  try {
    takes = await takesDB.list(current.id);
  } catch (err) {
    toast('Não consegui ler os takes salvos: ' + (err?.message || err));
  }
  $('#rv-title').textContent = `Takes · ${current.title || 'Roteiro'}`;
  rvTake = (takeId && takes.find((t) => t.id === takeId)) || takes[0] || null;
  await showTake(rvTake);
  renderTakeList(takes);
  const info = await storageInfo();
  $('#rv-storage').textContent = info.quota
    ? `Espaço usado pelo app: ${fmtMB(info.usage)} de ${fmtMB(info.quota)} disponíveis no navegador.`
    : '';
  $('#rv-retake').hidden = !session?.recording;
  if (!dlgReview.open) dlgReview.showModal();
}

async function showTake(take) {
  rvVideo.pause();
  if (rvUrl) URL.revokeObjectURL(rvUrl);
  rvUrl = null;
  rvBlob = null;
  $('#rv-player').hidden = !take;
  if (!take) return;
  rvBlob = await takesDB.blob(take);
  rvUrl = URL.createObjectURL(rvBlob);
  rvVideo.src = rvUrl;
  const ext = extensionFor(take.mime).toUpperCase();
  const dims = take.width && take.height ? ` · ${take.width}×${take.height}` : '';
  $('#rv-info').textContent =
    `Take ${take.number} · ${formatDuration(take.duration)}${dims} · ${fmtMB(rvBlob.size)} · ${ext}` +
    (take.status === 'recovered' ? ' · recuperado depois que o app fechou' : '');
  $('#rv-hint').textContent = isIOS
    ? 'No iPhone ou iPad: toque em "Salvar no aparelho" e escolha "Salvar vídeo" para ir para o app Fotos.'
    : isAndroid
      ? 'No Android: toque em "Salvar no aparelho" e escolha Fotos, Galeria ou Arquivos. "Baixar arquivo" salva na pasta Downloads.'
      : '"Baixar arquivo" salva o vídeo na sua pasta de downloads.';
}

function renderTakeList(takes) {
  const ul = $('#rv-list');
  ul.textContent = '';
  if (!takes.length) {
    const li = document.createElement('li');
    li.className = 'empty-state';
    li.textContent = 'Nenhum take gravado ainda. Escolha "Gravar com este aparelho" ao iniciar.';
    ul.appendChild(li);
    return;
  }
  takes.forEach((t) => {
    const li = document.createElement('li');
    if (rvTake && t.id === rvTake.id) li.className = 'active';
    const info = document.createElement('div');
    info.className = 'info';
    const d = new Date(t.createdAt);
    info.innerHTML = '<span></span><small></small>';
    info.firstChild.textContent = `Take ${t.number}`;
    info.lastChild.textContent = `${formatDuration(t.duration)} · ${d.toLocaleDateString('pt-BR')} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })} · ${fmtMB(t.size || 0)}`;
    const see = document.createElement('button');
    see.className = 'btn ghost';
    see.textContent = 'Ver';
    see.onclick = async () => {
      rvTake = t;
      await showTake(t);
      renderTakeList(takes);
    };
    const del = document.createElement('button');
    del.className = 'icon-btn';
    del.setAttribute('aria-label', `Apagar take ${t.number}`);
    del.innerHTML = '<svg class="ic"><use href="#i-trash"/></svg>';
    del.onclick = () => discardTake(t);
    li.append(info, see, del);
    ul.appendChild(li);
  });
}

function takeFile() {
  const ext = extensionFor(rvTake.mime);
  const base = (current.title || 'Roteiro').replace(/[\\/:*?"<>|]+/g, '').trim().slice(0, 60) || 'Roteiro';
  return new File([rvBlob], `${base} - take ${rvTake.number}.${ext}`, { type: rvBlob.type || rvTake.mime });
}

function downloadFile(file) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 5000);
}

$('#rv-save').onclick = async () => {
  if (!rvTake || !rvBlob) return;
  const file = takeFile();
  if (navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: file.name });
    } catch (err) {
      if (err?.name !== 'AbortError') downloadFile(file);
    }
  } else downloadFile(file);
};
$('#rv-download').onclick = () => rvTake && rvBlob && downloadFile(takeFile());

async function discardTake(t) {
  if (!confirm(`Descartar o take ${t.number}? Ele será apagado deste aparelho.`)) return;
  await takesDB.remove(t.id);
  updateTakesCount();
  const wasShown = rvTake && rvTake.id === t.id;
  await openReview(wasShown ? null : rvTake?.id);
}
$('#rv-discard').onclick = () => rvTake && discardTake(rvTake);
$('#rv-retake').onclick = () => {
  const start = rvTake?.startWord || 0;
  dlgReview.close();
  if (session) {
    jumpTo(start);
    showTip('Pronto para regravar. Toque no botão vermelho.', 5000);
  }
};
$('#rv-close').onclick = () => dlgReview.close();
dlgReview.addEventListener('close', () => {
  rvVideo.pause();
  rvVideo.removeAttribute('src');
  rvVideo.load();
  if (rvUrl) URL.revokeObjectURL(rvUrl);
  rvUrl = null;
  rvBlob = null;
});

// ---------------------------------------------------------------------------
// Testar este aparelho
// ---------------------------------------------------------------------------
const diagnostics = createDiagnostics({ $, toast, ui, refreshSegs });
$('#diag-back').onclick = () => {
  diagnostics.close();
  showScreen('library');
};

// ---------------------------------------------------------------------------
// Instalar como app (PWA)
// ---------------------------------------------------------------------------
let installEvt = null;
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  installEvt = e;
  $('#btn-install').hidden = false;
});
$('#btn-install').onclick = async () => {
  if (!installEvt) return;
  installEvt.prompt();
  await installEvt.userChoice.catch(() => {});
  installEvt = null;
  $('#btn-install').hidden = true;
};
const canSW = 'serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname));
if (canSW) navigator.serviceWorker.register('sw.js').catch((err) => console.warn('service worker', err));

// ---------------------------------------------------------------------------
// Início
// ---------------------------------------------------------------------------
renderList();
selectScript(current.id);
refreshSegs();
takesDB
  .recoverUnfinished()
  .then((n) => n && toast(`Recuperei ${n} take${n > 1 ? 's' : ''} que estava${n > 1 ? 'm' : ''} gravando quando o app fechou. Veja em "Takes".`, 7000))
  .catch(() => {});

// Acesso para testes no console do navegador.
window.teleprompter = {
  get session() { return session; },
  prompter, settings: S, jumpTo, startSession, exitSession,
  simulate: (text, final = true, seg = 'sim' + Date.now()) => onHeard(seg, text, final),
};
