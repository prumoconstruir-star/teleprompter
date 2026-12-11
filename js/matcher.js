// O "cérebro" do teleprompter: compara o que você falou com o roteiro
// e decide qual é a próxima palavra que você deve ler (o cursor).
//
// Regras principais:
// - Só anda para frente. Silêncio ou improviso = nada acontece.
// - Aceita pequenas diferenças de pronúncia/reconhecimento.
// - Pode pular 1 ou 2 palavras que o reconhecedor perdeu.
// - Para saltos maiores exige várias palavras seguidas batendo
//   (evita pulos falsos por palavras comuns como "de", "que", "a").

import { tokenizeSpoken, phonKey } from './text.js';

const STOP = new Set(('a o e é de da do das dos que em no na nos nas um uma uns umas se por para ' +
  'com como mas ou ao aos à às eu tu ele ela nos vos eles elas me te lhe isso isto aquilo esse essa ' +
  'este esta meu minha seu sua ja nao sim mais muito tem ter foi ser era la ai ne entao tipo bem').split(' ').map((w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '')));

const THRESHOLDS = { strict: 0.86, normal: 0.74, loose: 0.64 };

function lev(a, b) {
  if (a === b) return 0;
  const al = a.length, bl = b.length;
  if (!al) return bl;
  if (!bl) return al;
  let prev = new Array(bl + 1);
  let cur = new Array(bl + 1);
  for (let j = 0; j <= bl; j++) prev[j] = j;
  for (let i = 1; i <= al; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= bl; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[bl];
}

export function wordSim(a, b) {
  if (a.canon === b.canon) return 1;
  if (a.key === b.key) return 0.95;
  const L = Math.max(a.canon.length, b.canon.length);
  if (L <= 2) return 0;
  const d = Math.min(lev(a.canon, b.canon), lev(a.key, b.key));
  return 1 - d / L;
}

function combine(a, b) {
  const canon = a.canon + b.canon;
  return { canon, key: phonKey(canon), norm: a.norm + b.norm };
}

export class Matcher {
  /**
   * @param {Array} words palavras do roteiro (de parseScript)
   * @param {{lang?:string, sensitivity?:'strict'|'normal'|'loose'}} opts
   */
  constructor(words, opts = {}) {
    this.words = words;
    this.lang = opts.lang || 'pt-BR';
    this.setSensitivity(opts.sensitivity || 'normal');
    this.cursor = 0;
    this.seg = null;
    this.maxSkip = 2; // palavras que podem ser puladas sem confirmação extra
    this.nearWindow = 16; // busca próxima
    this.farWindow = 80; // busca ampla (você pulou um trecho)
    this.memo = new Map();
  }

  setSensitivity(s) {
    this.th = THRESHOLDS[s] || THRESHOLDS.normal;
    this.memo?.clear();
  }

  get done() {
    return this.cursor >= this.words.length;
  }

  /** Posiciona manualmente (clique numa palavra, setas). */
  setCursor(i) {
    this.cursor = Math.max(0, Math.min(this.words.length, i));
    if (this.seg) {
      this.seg.start = this.cursor;
      this.seg.from = this.seg.lastLen;
    }
  }

  /** Encerra o trecho de fala atual (ex.: pausa). */
  resetSegment() {
    this.seg = null;
  }

  /**
   * Recebe o texto reconhecido de um trecho de fala.
   * O mesmo trecho chega várias vezes, cada vez mais completo (resultados parciais).
   * @returns {number} novo cursor
   */
  update(segId, text, isFinal = false) {
    if (!this.seg || this.seg.id !== segId) {
      this.seg = { id: segId, start: this.cursor, from: 0, lastLen: 0 };
    }
    const spoken = tokenizeSpoken(text, this.lang);
    const seg = this.seg;
    if (spoken.length < seg.from) seg.from = Math.min(seg.from, spoken.length);
    seg.lastLen = spoken.length;
    const pos = this.align(spoken, seg.start, seg.from, isFinal);
    if (pos > this.cursor) this.cursor = pos;
    if (isFinal) this.seg = null;
    return this.cursor;
  }

  sim(s, j) {
    const w = this.words[j];
    const k = s.canon + '|' + j;
    let v = this.memo.get(k);
    if (v === undefined) {
      v = wordSim(s, w);
      if (this.memo.size > 50000) this.memo.clear();
      this.memo.set(k, v);
    }
    return v;
  }

  /** Tenta casar a fala na posição i com o roteiro na posição j. */
  matchAt(sp, i, j) {
    const W = this.words;
    if (i >= sp.length || j >= W.length) return null;
    const th = this.th;
    let best = null;
    const s1 = this.sim(sp[i], j);
    if (s1 >= th) best = { ds: 1, dw: 1, sim: s1 };
    if (!best || best.sim < 1) {
      // "tele prompter" falado vs "teleprompter" no texto
      // (não junta se a segunda palavra sozinha já é a do texto: "e silêncio" ≠ "silêncio")
      if (i + 1 < sp.length && this.sim(sp[i + 1], j) < th) {
        const c = combine(sp[i], sp[i + 1]);
        const v = wordSim(c, W[j]);
        if (v >= Math.max(th, 0.8) && (!best || v > best.sim + 0.05)) best = { ds: 2, dw: 1, sim: v };
      }
      // "porque" falado vs "por que" no texto
      if (j + 1 < W.length && this.sim(sp[i], j + 1) < th) {
        const c = combine(W[j], W[j + 1]);
        const v = wordSim(sp[i], c);
        if (v >= Math.max(th, 0.8) && (!best || v > best.sim + 0.05)) best = { ds: 1, dw: 2, sim: v };
      }
    }
    return best;
  }

  isWeak(s) {
    return s.canon.length <= 2 || STOP.has(s.canon);
  }

  /** Confirma que as próximas `need` palavras faladas seguem o roteiro. */
  confirm(sp, i, j, need) {
    let k = 0;
    let misheard = 0; // tolera 1 palavra mal reconhecida no meio (ex.: "e" no lugar de "em")
    while (k < need) {
      if (j >= this.words.length) return true; // chegou ao fim do roteiro
      if (i >= sp.length) return 'pending';
      let m = this.matchAt(sp, i, j);
      let off = 0;
      if (!m && j + 1 < this.words.length) {
        m = this.matchAt(sp, i, j + 1);
        off = 1;
      }
      if (!m) {
        if (misheard < 1) {
          misheard++;
          i++;
          continue;
        }
        return false;
      }
      i += m.ds;
      j += m.dw + off;
      if (!this.isWeak(sp[i - 1]) || need === 1) k++;
      else k += 0.5;
    }
    return true;
  }

  /** Procura uma sequência de `runLen` palavras seguidas entre [from, to). */
  findRun(sp, i, from, to, runLen) {
    let pending = false;
    const W = this.words;
    for (let j = from; j < to && j < W.length; j++) {
      let ii = i, jj = j, k = 0, strong = 0;
      while (k < runLen) {
        if (ii >= sp.length) { if (k > 0) pending = true; break; }
        if (jj >= W.length) break;
        const m = this.matchAt(sp, ii, jj);
        if (!m) break;
        if (!this.isWeak(sp[ii])) strong++;
        ii += m.ds;
        jj += m.dw;
        k++;
      }
      if (k >= runLen && strong >= Math.min(2, runLen)) return { endPos: jj, endI: ii };
      if (jj >= W.length && k > 0 && k === W.length - j && strong >= 1) return { endPos: jj, endI: ii };
    }
    return pending ? 'pending' : null;
  }

  align(sp, start, from, isFinal) {
    const W = this.words;
    const n = W.length;
    let pos = start;
    let i = from;
    while (i < sp.length && pos < n) {
      const s = sp[i];
      let accepted = null;
      let waiting = false;
      for (let off = 0; off <= this.maxSkip && pos + off < n; off++) {
        const m = this.matchAt(sp, i, pos + off);
        if (!m) continue;
        const weak = this.isWeak(s) && m.ds === 1;
        // Caso mais comum: é exatamente a próxima palavra.
        if (off === 0 && !weak) { accepted = { j: pos, m }; break; }
        // Pulou uma palavra, mas a palavra falada é longa e clara.
        if (off === 1 && !weak && s.canon.length >= 5 && m.sim >= 0.85) { accepted = { j: pos + off, m }; break; }
        const need = off === 0 ? 1 : (weak ? 2 : 1);
        const c = this.confirm(sp, i + m.ds, pos + off + m.dw, need);
        if (c === true) { accepted = { j: pos + off, m }; break; }
        if (c === 'pending') {
          // A frase terminou: aceita a palavra se ela é a próxima ou se é clara (não é "de", "que"…).
          if (isFinal && (off === 0 || !weak)) { accepted = { j: pos + off, m }; break; }
          waiting = true;
          break;
        }
      }
      if (accepted) {
        pos = accepted.j + accepted.m.dw;
        i += accepted.m.ds;
        continue;
      }
      if (waiting) break;
      // Você pode ter pulado um trecho: procura mais à frente.
      const nearFrom = pos + this.maxSkip + 1;
      let r = this.findRun(sp, i, nearFrom, pos + this.nearWindow, 3);
      if (r === null) r = this.findRun(sp, i, pos + this.nearWindow, pos + this.farWindow, 4);
      if (r === 'pending') break;
      if (r) {
        pos = r.endPos;
        i = r.endI;
        continue;
      }
      i++; // palavra improvisada: ignora
    }
    return pos;
  }
}
