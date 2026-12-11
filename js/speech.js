// Reconhecimento de voz. Dois motores com a mesma interface:
// - LocalEngine: roda dentro do aparelho (Vosk), funciona offline e pode
//   escutar o mesmo microfone que está gravando o vídeo. Padrão no celular/tablet.
// - BrowserEngine: reconhecimento do próprio navegador (Chrome/Edge/Safari).
//   Mais preciso para fala livre, precisa de internet no Chrome.
//
// Interface comum:
//   engine.onupdate = (segmentId, texto, final) => {}
//   engine.onstate = ('loading'|'listening'|'paused'|'error', detalhe) => {}
//   engine.onlevel = (0..1) => {}   (só no motor local)
//   await engine.start(stream?)  /  engine.pause()  /  engine.resume()  /  engine.stop()

export function isMobileDevice() {
  const ua = navigator.userAgent || '';
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export function browserSpeechAvailable() {
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export function localSpeechAvailable() {
  return typeof WebAssembly === 'object' && typeof Worker === 'function' && !!(window.AudioContext || window.webkitAudioContext);
}

/** Escolhe o motor de voz conforme o aparelho e o uso. */
export function pickEngine(settings, { recording }) {
  const lang = settings.lang || 'pt-BR';
  const canLocal = localSpeechAvailable() && lang.startsWith('pt');
  const canBrowser = browserSpeechAvailable();
  if (settings.engine === 'local' && canLocal) return 'local';
  if (settings.engine === 'browser' && canBrowser) return 'browser';
  if (isMobileDevice() || recording) {
    if (canLocal) return 'local';
    return canBrowser ? 'browser' : null;
  }
  if (canBrowser) return 'browser';
  return canLocal ? 'local' : null;
}

// ---------------------------------------------------------------------------
// Motor do navegador (Web Speech API)
// ---------------------------------------------------------------------------
export class BrowserEngine {
  constructor({ lang = 'pt-BR' } = {}) {
    this.kind = 'browser';
    this.lang = lang;
    this.want = false;
    this.session = 0;
    this.restarts = [];
    this.onupdate = () => {};
    this.onstate = () => {};
    this.onlevel = () => {};
  }

  async start() {
    this.want = true;
    this.spawn();
  }

  spawn() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    const r = new SR();
    this.rec = r;
    r.lang = this.lang;
    r.continuous = true;
    r.interimResults = true;
    r.maxAlternatives = 1;
    const session = ++this.session;
    r.onstart = () => this.onstate('listening');
    r.onresult = (e) => {
      for (let k = e.resultIndex; k < e.results.length; k++) {
        const res = e.results[k];
        this.onupdate(`b${session}-${k}`, res[0].transcript, res.isFinal);
      }
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
        this.want = false;
        this.onstate('error', 'Permissão do microfone negada. Libere o microfone nas configurações do navegador.');
      } else if (e.error === 'network') {
        this.onstate('error', 'Sem internet: o reconhecimento do navegador precisa de conexão. Use o reconhecimento offline nos ajustes.');
      } else if (e.error === 'audio-capture') {
        this.onstate('error', 'Nenhum microfone encontrado.');
      } else if (e.error === 'language-not-supported') {
        this.want = false;
        this.onstate('error', 'Este navegador não reconhece o idioma escolhido.');
      }
    };
    r.onend = () => {
      if (!this.want || this.rec !== r) return;
      // O navegador encerra o reconhecimento de tempos em tempos: religamos sozinhos.
      const now = Date.now();
      this.restarts = this.restarts.filter((t) => now - t < 5000);
      this.restarts.push(now);
      const delay = this.restarts.length > 6 ? 1500 : 80;
      setTimeout(() => this.want && this.rec === r && this.spawn(), delay);
    };
    try {
      r.start();
    } catch (err) {
      setTimeout(() => this.want && this.spawn(), 500);
    }
  }

  pause() {
    this.want = false;
    try { this.rec?.stop(); } catch {}
    this.onstate('paused');
  }

  resume() {
    if (this.want) return;
    this.want = true;
    this.spawn();
  }

  stop() {
    this.want = false;
    const r = this.rec;
    this.rec = null;
    try { r?.abort(); } catch {}
  }
}

// ---------------------------------------------------------------------------
// Motor offline (Vosk, roda no próprio aparelho)
// ---------------------------------------------------------------------------
const MODEL_URL = 'models/pt/model.tar.gz';
const K_MODEL_READY = 'tp.modelReady';
let voskLibPromise = null;
let modelPromise = null;

function loadScript(src) {
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.onload = resolve;
    s.onerror = () => reject(new Error('Não foi possível carregar ' + src));
    document.head.appendChild(s);
  });
}

export function localModelCached() {
  return localStorage.getItem(K_MODEL_READY) === '1';
}

/** Carrega a biblioteca e o modelo de português (uma vez por sessão). */
export function loadLocalModel() {
  if (modelPromise) return modelPromise;
  modelPromise = (async () => {
    if (!voskLibPromise) voskLibPromise = window.Vosk ? Promise.resolve() : loadScript('vendor/vosk.js');
    await voskLibPromise;
    // URL absoluta: o modelo fica guardado no aparelho com esta chave.
    const url = new URL(MODEL_URL, document.baseURI).href;
    const model = new window.Vosk.Model(url, -1);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('O modelo de voz demorou demais para carregar. Verifique a internet e tente de novo.')), 180000);
      model.on('load', (m) => {
        clearTimeout(timer);
        m.result ? resolve() : reject(new Error('Falha ao carregar o modelo de voz.'));
      });
      model.on('error', (m) => {
        clearTimeout(timer);
        reject(new Error('Erro no modelo de voz: ' + (m.error || '')));
      });
    });
    localStorage.setItem(K_MODEL_READY, '1');
    return model;
  })();
  modelPromise.catch(() => {
    modelPromise = null;
  });
  return modelPromise;
}

let sharedCtx = null;
/** O áudio precisa ser liberado num toque do usuário (exigência do iPhone). Chame isso no clique. */
export function unlockAudio() {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') sharedCtx = new AC();
  if (sharedCtx.state === 'suspended') sharedCtx.resume().catch(() => {});
  return sharedCtx;
}

export class LocalEngine {
  constructor({ vocabulary = null } = {}) {
    this.kind = 'local';
    this.vocabulary = vocabulary;
    this.active = false;
    this.seg = 0;
    this.lastPartial = '';
    this.onupdate = () => {};
    this.onstate = () => {};
    this.onlevel = () => {};
  }

  /** @param {MediaStream} stream stream com áudio (o mesmo da gravação, se houver) */
  async start(stream) {
    this.onstate('loading', localModelCached() ? 'Preparando o reconhecimento de voz…' : 'Baixando o reconhecimento de voz (31 MB, só na primeira vez)…');
    const model = await loadLocalModel();
    const ctx = unlockAudio();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    this.ctx = ctx;
    const grammar = this.vocabulary && this.vocabulary.length ? JSON.stringify([...this.vocabulary, '[unk]']) : undefined;
    const rec = new model.KaldiRecognizer(ctx.sampleRate, grammar);
    this.rec = rec;
    rec.on('partialresult', (m) => {
      if (!this.active) return;
      const t = (m.result.partial || '').replace(/\[unk\]/g, ' ').trim();
      if (t === this.lastPartial) return;
      this.lastPartial = t;
      if (t) this.onupdate(`v${this.seg}`, t, false);
    });
    rec.on('result', (m) => {
      const t = (m.result.text || '').replace(/\[unk\]/g, ' ').trim();
      if (t) this.onupdate(`v${this.seg}`, t, true);
      this.seg++;
      this.lastPartial = '';
    });
    rec.on('error', (m) => this.onstate('error', 'Erro no reconhecimento: ' + (m.error || '')));

    const track = stream.getAudioTracks()[0];
    if (!track) throw new Error('Sem áudio do microfone.');
    this.source = ctx.createMediaStreamSource(new MediaStream([track]));
    this.proc = ctx.createScriptProcessor(4096, 1, 1);
    this.mute = ctx.createGain();
    this.mute.gain.value = 0;
    this.proc.onaudioprocess = (e) => {
      const data = e.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < data.length; i += 4) sum += data[i] * data[i];
      this.onlevel(Math.min(1, Math.sqrt(sum / (data.length / 4)) * 4));
      if (!this.active) return;
      try {
        rec.acceptWaveformFloat(data, ctx.sampleRate);
      } catch (err) {
        console.warn('acceptWaveform', err);
      }
    };
    this.source.connect(this.proc);
    this.proc.connect(this.mute);
    this.mute.connect(ctx.destination);
    this.active = true;
    this.onstate('listening');
  }

  pause() {
    if (!this.active) return;
    this.active = false;
    try { this.rec?.retrieveFinalResult(); } catch {}
    this.onstate('paused');
  }

  resume() {
    if (!this.rec) return;
    this.active = true;
    this.onstate('listening');
  }

  stop() {
    this.active = false;
    try { this.source?.disconnect(); } catch {}
    try { this.proc?.disconnect(); } catch {}
    try { this.mute?.disconnect(); } catch {}
    if (this.proc) this.proc.onaudioprocess = null;
    try { this.rec?.remove(); } catch {}
    this.rec = null;
  }
}

/** Cria o motor escolhido. */
export function createEngine(kind, { lang, vocabulary }) {
  if (kind === 'local') return new LocalEngine({ vocabulary });
  if (kind === 'browser') return new BrowserEngine({ lang });
  throw new Error('Este navegador não tem reconhecimento de voz. Use o Chrome, Edge ou Safari.');
}
