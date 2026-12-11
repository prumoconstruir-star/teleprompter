// "Testar este aparelho": confere tudo o que o teleprompter precisa
// e faz um teste real de câmera, gravação e voz.

import { cameraAvailable, openCamera, openMic, stopStream, videoInfo, friendlyMediaError } from './camera.js';
import { recordingSupported, pickMime, extensionFor } from './recorder.js';
import {
  browserSpeechAvailable, localSpeechAvailable, localModelCached, createEngine, unlockAudio, isMobileDevice,
} from './speech.js';
import { parseScript, vocabulary } from './text.js';
import { Matcher } from './matcher.js';
import { storageInfo } from './storage.js';

const PHRASE = 'O teleprompter acompanha a minha voz e espera quando eu fico em silêncio.';
const fmtMB = (b) => (b >= 1e9 ? (b / 1e9).toFixed(1) + ' GB' : (b / 1e6).toFixed(0) + ' MB');

export function createDiagnostics({ $, toast, ui, refreshSegs }) {
  let camStream = null;
  let analyser = null;
  let levelRaf = 0;
  let clipUrl = null;
  let voice = null; // { engine, stream, matcher }
  const parsed = parseScript(PHRASE);

  function check(title, state, detail) {
    const li = document.createElement('li');
    li.className = state;
    li.innerHTML = '<span class="st"></span><div><b></b><span class="d"></span></div>';
    li.querySelector('.st').textContent = state === 'ok' ? '✓' : state === 'bad' ? '✕' : '!';
    li.querySelector('b').textContent = title;
    li.querySelector('.d').textContent = detail;
    return li;
  }

  async function renderChecks() {
    const ul = $('#diag-checks');
    ul.textContent = '';
    const secure = window.isSecureContext;
    const mime = pickMime();
    const wake = 'wakeLock' in navigator;
    const items = [
      check('Endereço seguro (https)', secure ? 'ok' : 'bad', secure
        ? 'Câmera e microfone podem ser usados.'
        : 'Sem https a câmera e o microfone ficam bloqueados. Publique o site (veja o LEIA-ME) ou abra por localhost.'),
      check('Câmera e microfone', cameraAvailable() ? 'ok' : 'bad', cameraAvailable()
        ? 'O navegador permite usar câmera e microfone.'
        : 'Este navegador não dá acesso à câmera.'),
      check('Gravação de vídeo', !recordingSupported() ? 'bad' : /mp4/.test(mime) ? 'ok' : 'warn', !recordingSupported()
        ? 'Este navegador não grava vídeo. Atualize o sistema ou use outro navegador.'
        : /mp4/.test(mime) ? 'Grava em MP4, que abre em qualquer app de edição.'
          : 'Grava em WebM. Alguns apps de edição não abrem WebM; o CapCut e o computador abrem.'),
      check('Voz offline (no aparelho)', localSpeechAvailable() ? 'ok' : 'bad', localSpeechAvailable()
        ? localModelCached() ? 'Disponível e já baixada neste aparelho.' : 'Disponível. Baixa 31 MB no primeiro uso.'
        : 'Este navegador não consegue rodar o reconhecimento offline.'),
      check('Voz do navegador', browserSpeechAvailable() ? 'ok' : 'warn', browserSpeechAvailable()
        ? 'Disponível (no Chrome precisa de internet).'
        : 'Não existe neste navegador. Use a voz offline.'),
      check('Tela sempre acesa', wake ? 'ok' : 'warn', wake
        ? 'A tela não apaga enquanto o teleprompter estiver aberto.'
        : 'Este navegador não segura a tela acesa. Aumente o tempo de bloqueio automático nas configurações do aparelho.'),
    ];
    items.forEach((li) => ul.appendChild(li));
    const info = await storageInfo();
    if (info.quota) {
      const free = info.quota - info.usage;
      ul.appendChild(check('Espaço para os vídeos', free > 2e9 ? 'ok' : 'warn',
        `Cerca de ${fmtMB(free)} livres para o app. Um minuto em 1080p ocupa uns 90 MB. Salve os takes na galeria e apague os antigos.`));
    }
  }

  function renderInstall() {
    const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    $('#diag-install').textContent = standalone
      ? 'Já está instalado como app neste aparelho.'
      : ios
        ? 'No iPhone ou iPad (Safari): toque em Compartilhar e depois em "Adicionar à Tela de Início". O teleprompter abre em tela cheia, como um app.'
        : /Android/.test(navigator.userAgent)
          ? 'No Android (Chrome): abra o menu ⋮ e toque em "Instalar app" ou "Adicionar à tela inicial".'
          : 'No computador (Chrome ou Edge): clique no ícone de instalar na barra de endereço.';
  }

  // ---------------- Câmera ----------------
  function stopLevel() {
    cancelAnimationFrame(levelRaf);
    try { analyser?.src.disconnect(); } catch {}
    analyser = null;
    $('#diag-level').style.width = '0';
  }

  function startLevel(stream) {
    stopLevel();
    const ctx = unlockAudio();
    if (!ctx || !stream.getAudioTracks().length) return;
    const src = ctx.createMediaStreamSource(stream);
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    src.connect(an);
    analyser = { an, src };
    const buf = new Float32Array(an.fftSize);
    const loop = () => {
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      $('#diag-level').style.width = Math.min(100, Math.sqrt(sum / buf.length) * 400) + '%';
      levelRaf = requestAnimationFrame(loop);
    };
    loop();
  }

  function stopCamera() {
    stopLevel();
    stopStream(camStream);
    camStream = null;
    $('#diag-rec').disabled = true;
  }

  async function openCam() {
    unlockAudio();
    stopCamera();
    const video = $('#diag-video');
    if (clipUrl) URL.revokeObjectURL(clipUrl);
    clipUrl = null;
    video.removeAttribute('src');
    video.controls = false;
    video.muted = true;
    const out = $('#diag-cam-out');
    out.textContent = 'Abrindo a câmera…';
    try {
      camStream = await openCamera({ facing: ui.diagFacing, quality: '1080', rawAudio: true });
      video.srcObject = camStream;
      video.classList.toggle('mirror', ui.diagFacing === 'user');
      video.style.transform = ui.diagFacing === 'user' ? 'scaleX(-1)' : '';
      video.play().catch(() => {});
      startLevel(camStream);
      const i = videoInfo(camStream);
      out.textContent = `Câmera ${ui.diagFacing === 'user' ? 'frontal' : 'traseira'} · ${i.width}×${i.height} · ${i.fps} quadros por segundo. Fale algo: a barra verde mostra o microfone.`;
      $('#diag-rec').disabled = !recordingSupported();
    } catch (err) {
      out.textContent = friendlyMediaError(err);
    }
  }

  async function recordClip() {
    if (!camStream) return;
    const mime = pickMime();
    const rec = new MediaRecorder(camStream, mime ? { mimeType: mime, videoBitsPerSecond: 12_000_000 } : undefined);
    const chunks = [];
    rec.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    const btn = $('#diag-rec');
    btn.disabled = true;
    rec.start(1000);
    for (let s = 5; s > 0; s--) {
      btn.textContent = `Gravando… ${s}`;
      await new Promise((r) => setTimeout(r, 1000));
    }
    rec.stop();
    await done;
    btn.textContent = 'Gravar 5 segundos';
    const i = videoInfo(camStream);
    stopCamera();
    const blob = new Blob(chunks, { type: rec.mimeType || mime });
    const video = $('#diag-video');
    video.srcObject = null;
    video.style.transform = '';
    clipUrl = URL.createObjectURL(blob);
    video.src = clipUrl;
    video.muted = false;
    video.controls = true;
    $('#diag-cam-out').textContent = `Gravado: ${extensionFor(blob.type).toUpperCase()} · ${i.width}×${i.height} · ${(blob.size / 1e6).toFixed(1)} MB em 5 s. Dê play para conferir imagem e som.`;
  }

  // ---------------- Voz ----------------
  function paintPhrase(cursor) {
    const el = $('#diag-phrase');
    if (!el.childElementCount) {
      parsed.tokens.forEach((t) => {
        if (t.kind !== 'word') return;
        const s = document.createElement('span');
        s.className = 'w';
        s.dataset.w0 = t.w0;
        s.dataset.w1 = t.w1;
        s.textContent = t.text;
        el.append(s, ' ');
      });
    }
    el.querySelectorAll('.w').forEach((s) => {
      const w0 = +s.dataset.w0, w1 = +s.dataset.w1;
      s.classList.toggle('read', w1 <= cursor);
      s.classList.toggle('cur', w0 <= cursor && cursor < w1);
    });
  }

  function stopVoice() {
    if (!voice) return;
    voice.engine?.stop();
    stopStream(voice.stream);
    voice = null;
    $('#diag-voice').textContent = 'Começar teste de voz';
  }

  async function toggleVoice() {
    if (voice) {
      stopVoice();
      return;
    }
    unlockAudio();
    const kind = ui.diagEngine;
    const out = $('#diag-voice-out');
    const heard = $('#diag-heard');
    heard.textContent = '';
    if (kind === 'local' && !localSpeechAvailable()) return (out.textContent = 'A voz offline não funciona neste navegador.');
    if (kind === 'browser' && !browserSpeechAvailable()) return (out.textContent = 'Este navegador não tem reconhecimento de voz próprio. Use o offline.');
    const matcher = new Matcher(parsed.words);
    paintPhrase(0);
    const engine = createEngine(kind, { lang: 'pt-BR', vocabulary: kind === 'local' ? vocabulary(parsed.words) : null });
    voice = { engine, matcher, stream: null };
    $('#diag-voice').textContent = 'Parar teste';
    const t0 = performance.now();
    engine.onstate = (st, detail) => {
      if (st === 'loading') out.textContent = detail;
      else if (st === 'listening') out.textContent = 'Ouvindo… leia a frase em voz alta.';
      else if (st === 'error') out.textContent = detail;
    };
    engine.onupdate = (seg, text, fin) => {
      heard.textContent = 'Ouvi: ' + text;
      const c = matcher.update(seg, text, fin);
      paintPhrase(c);
      if (matcher.done && voice) {
        out.textContent = `Funcionou! O texto acompanhou a sua voz (${((performance.now() - t0) / 1000).toFixed(0)} s).`;
        stopVoice();
      }
    };
    try {
      if (kind === 'local') {
        voice.stream = await openMic();
        await engine.start(voice.stream);
      } else engine.resume();
    } catch (err) {
      out.textContent = err?.name ? friendlyMediaError(err) : err?.message || String(err);
      stopVoice();
    }
  }

  $('#diag-cam').onclick = openCam;
  $('#diag-rec').onclick = recordClip;
  $('#diag-voice').onclick = toggleVoice;

  return {
    open() {
      if (!localSpeechAvailable()) ui.diagEngine = 'browser';
      if (!isMobileDevice() && !browserSpeechAvailable()) ui.diagEngine = 'local';
      refreshSegs();
      renderChecks();
      renderInstall();
      $('#diag-phrase').textContent = '';
      paintPhrase(0);
      $('#diag-voice-out').textContent = '';
      $('#diag-heard').textContent = '';
      $('#diag-cam-out').textContent = '';
    },
    close() {
      stopVoice();
      stopCamera();
      const video = $('#diag-video');
      video.srcObject = null;
      if (clipUrl) URL.revokeObjectURL(clipUrl);
      clipUrl = null;
      video.removeAttribute('src');
    },
    onSeg(name) {
      if (name === 'diagEngine') stopVoice();
      if (name === 'diagFacing' && camStream) openCam();
    },
  };
}
