// Desenha o texto na tela, marca as palavras lidas e faz a rolagem suave
// para manter a palavra atual na linha de leitura.

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export class Prompter {
  constructor(viewport, textEl) {
    this.viewport = viewport;
    this.textEl = textEl;
    this.tokens = [];
    this.words = [];
    this.tokEls = [];
    this.curTok = -1;
    this.cursor = 0;
    this.y = 0;
    this.targetY = 0;
    this.mode = 'prompt';
    this.readingLine = 32;
    this.fixed = { on: false, playing: false, wpm: 140 };
    this.onWordClick = null;
    this.onFixedCursor = null;
    this.lastT = 0;
    this.running = false;

    textEl.addEventListener('click', (e) => {
      const el = e.target.closest('[data-w]');
      if (!el || !this.onWordClick) return;
      this.onWordClick(Number(el.dataset.w));
    });
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(viewport);
    this.ro.observe(textEl);
  }

  load({ tokens, words }) {
    this.tokens = tokens;
    this.words = words;
    let html = '';
    let open = false;
    tokens.forEach((t, i) => {
      if (t.kind === 'para') {
        if (open) html += '</p>';
        html += `<p class="para${t.empty ? ' empty' : ''}">`;
        open = true;
      } else if (t.kind === 'cue') {
        html += `<span class="cue" data-t="${i}" data-w="${t.w0}">${esc(t.text)}</span> `;
      } else {
        html += `<span class="w" data-t="${i}" data-w="${t.w0}">${esc(t.text)}</span> `;
      }
    });
    if (open) html += '</p>';
    html += '<p class="para end-mark"><span>• fim •</span></p>';
    this.textEl.innerHTML = html;
    this.tokEls = new Array(tokens.length);
    this.textEl.querySelectorAll('[data-t]').forEach((el) => (this.tokEls[Number(el.dataset.t)] = el));
    this.curTok = -1;
    this.cursor = -1;
    this.y = 0;
    this.layout();
    this.setCursor(0, true);
  }

  /** Índice do token (elemento na tela) que contém a palavra `w`. */
  tokenOfWord(w) {
    if (w >= this.words.length) return this.tokens.length;
    return this.words[w].tok;
  }

  setCursor(w, instant = false) {
    w = Math.max(0, Math.min(this.words.length, w));
    if (w === this.cursor && !instant) return;
    this.cursor = w;
    const t = this.tokenOfWord(w);
    this.paint(t);
    this.retarget(instant);
  }

  /** Atualiza as classes lida/atual só no trecho que mudou. */
  paint(t) {
    const prev = this.curTok;
    this.curTok = t;
    const lo = prev < 0 ? 0 : Math.min(prev, t);
    const hi = prev < 0 ? this.tokens.length - 1 : Math.max(prev, t);
    for (let i = lo; i <= hi && i < this.tokEls.length; i++) {
      const el = this.tokEls[i];
      if (!el) continue;
      el.classList.toggle('read', i < t);
      el.classList.toggle('cur', i === t);
    }
  }

  readingY() {
    if (this.mode === 'record') return 6;
    return (this.viewport.clientHeight * this.readingLine) / 100;
  }

  topOfToken(t) {
    if (t >= this.tokEls.length) {
      const end = this.textEl.querySelector('.end-mark');
      return end ? end.offsetTop : this.textEl.scrollHeight;
    }
    let el = this.tokEls[t];
    // tokens sem elemento (parágrafo) -> procura o próximo
    for (let k = t; !el && k < this.tokEls.length; k++) el = this.tokEls[k];
    return el ? el.offsetTop : 0;
  }

  retarget(instant = false) {
    if (this.fixed.on) return;
    const t = this.curTok < 0 ? 0 : this.curTok;
    this.targetY = this.readingY() - this.topOfToken(t);
    if (instant) this.y = this.targetY;
    this.ensureLoop();
  }

  layout() {
    if (!this.tokEls.length) return;
    // linhas (para as setas ↑ ↓)
    const lines = [];
    let lastTop = -1;
    this.tokEls.forEach((el, i) => {
      if (!el || !el.classList.contains('w')) return;
      const top = el.offsetTop;
      if (Math.abs(top - lastTop) > 2) {
        lines.push({ top, tok: i, word: this.tokens[i].w0 });
        lastTop = top;
      }
    });
    this.lines = lines;
    const cs = getComputedStyle(this.textEl);
    this.lineH = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.4;
    this.retarget(true);
    if (this.fixed.on) this.syncFixedCursor();
  }

  /** Palavra inicial da linha anterior/seguinte. */
  lineStep(dir) {
    if (!this.lines?.length) return this.cursor;
    const t = this.curTok;
    let idx = this.lines.findIndex((l, k) => t >= l.tok && (k === this.lines.length - 1 || t < this.lines[k + 1].tok));
    if (idx < 0) idx = t >= this.tokens.length ? this.lines.length : 0;
    const target = Math.max(0, Math.min(this.lines.length, idx + dir));
    if (target >= this.lines.length) return this.words.length;
    return this.lines[target].word;
  }

  setMode(mode) {
    this.mode = mode;
    this.layout();
  }

  setReadingLine(pct) {
    this.readingLine = pct;
    this.retarget(true);
  }

  // ----- Modo velocidade fixa -----
  setFixed(on, wpm) {
    this.fixed.on = on;
    if (wpm) this.fixed.wpm = wpm;
    if (!on) {
      this.fixed.playing = false;
      this.retarget();
    } else {
      this.targetY = this.y;
    }
    this.ensureLoop();
  }

  setFixedPlaying(playing) {
    this.fixed.playing = playing;
    this.ensureLoop();
  }

  syncFixedCursor() {
    // a palavra que está na linha de leitura vira a "atual"
    const lineY = this.readingY() - this.y + (this.lineH || 0) * 0.5;
    let lo = 0, hi = this.lines.length - 1, ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.lines[mid].top <= lineY) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    const line = this.lines[ans];
    if (!line) return;
    const t = line.tok;
    if (t !== this.curTok) {
      this.paint(t);
      this.cursor = this.tokens[t].w0;
      this.onFixedCursor?.(this.cursor);
    }
  }

  ensureLoop() {
    if (this.running) return;
    this.running = true;
    this.lastT = performance.now();
    const step = (now) => {
      const dt = Math.min(0.1, (now - this.lastT) / 1000);
      this.lastT = now;
      let moving = false;
      if (this.fixed.on && this.fixed.playing) {
        const totalH = this.textEl.scrollHeight;
        const pxPerWord = totalH / Math.max(1, this.words.length);
        this.y -= (this.fixed.wpm / 60) * pxPerWord * dt;
        const minY = this.readingY() - this.topOfToken(this.tokens.length);
        if (this.y < minY) this.y = minY;
        this.targetY = this.y;
        this.syncFixedCursor();
        moving = true;
      } else {
        const d = this.targetY - this.y;
        if (Math.abs(d) > 0.3) {
          this.y += d * (1 - Math.exp(-dt * 9));
          moving = true;
        } else this.y = this.targetY;
      }
      this.textEl.style.transform = `translate3d(0, ${this.y.toFixed(2)}px, 0)`;
      if (moving) requestAnimationFrame(step);
      else this.running = false;
    };
    requestAnimationFrame(step);
  }

  /** Pula para uma palavra (clique, setas) nos dois modos de rolagem. */
  jumpTo(w) {
    const wasFixed = this.fixed.on;
    this.fixed.on = false;
    this.setCursor(w, wasFixed);
    this.fixed.on = wasFixed;
    if (wasFixed) this.targetY = this.y;
    this.ensureLoop();
  }

  /** Desloca manualmente (arrastar o dedo no modo velocidade fixa). */
  nudge(dy) {
    this.y += dy;
    this.targetY = this.y;
    if (this.fixed.on) this.syncFixedCursor();
    this.ensureLoop();
  }

  get progress() {
    return this.words.length ? this.cursor / this.words.length : 0;
  }
}
