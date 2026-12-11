// Preparação do texto: separa o roteiro em palavras e cria versões
// "limpas" (sem acento, sem pontuação) para comparar com a fala.

const ACCENTS = /[̀-ͯ]/g;

/** Minúsculas, mantém acentos e letras/números. Usado no vocabulário do reconhecedor offline. */
export function cleanLower(s) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** Minúsculas, sem acentos, só letras e números. */
export function normWord(s) {
  return s.toLowerCase().normalize('NFD').replace(ACCENTS, '').replace(/[^a-z0-9]+/g, '');
}

// Formas faladas/escritas que significam a mesma coisa.
const EQUIV_PT = {
  pra: 'para', pras: 'paras', ta: 'esta', tah: 'esta', to: 'estou', tou: 'estou',
  ce: 'voce', vc: 'voce', vcs: 'voces', tb: 'tambem', tbm: 'tambem', pq: 'porque',
  oq: 'oque', ok: 'okei', okay: 'okei', cmg: 'comigo', hj: 'hoje', qdo: 'quando',
  q: 'que', n: 'nao', mto: 'muito', mt: 'muito', blz: 'beleza', vamo: 'vamos',
};

/** Chave "fonética" simples para o português: aproxima grafias que soam igual. */
export function phonKey(n) {
  let s = n
    .replace(/ch/g, 'x').replace(/lh/g, 'li').replace(/nh/g, 'ni')
    .replace(/ph/g, 'f').replace(/th/g, 't')
    .replace(/h/g, '')
    .replace(/sc([ei])/g, 's$1').replace(/ss/g, 's')
    .replace(/c([ei])/g, 's$1')
    .replace(/qu([ei])/g, 'k$1').replace(/qu/g, 'k').replace(/q/g, 'k')
    .replace(/c/g, 'k').replace(/ck/g, 'k')
    .replace(/y/g, 'i').replace(/w/g, 'u')
    .replace(/z$/, 's').replace(/am$/, 'ao').replace(/l$/, 'u')
    .replace(/rr/g, 'r');
  return s.replace(/(.)\1+/g, '$1');
}

function makeWord(lower, lang) {
  const norm = normWord(lower);
  const canon = lang.startsWith('pt') ? (EQUIV_PT[norm] || norm) : norm;
  return { lower, norm, canon, key: phonKey(canon) };
}

// ---------- Números por extenso (pt-BR) ----------
const UN = ['zero', 'um', 'dois', 'três', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez',
  'onze', 'doze', 'treze', 'catorze', 'quinze', 'dezesseis', 'dezessete', 'dezoito', 'dezenove'];
const DEZ = ['', '', 'vinte', 'trinta', 'quarenta', 'cinquenta', 'sessenta', 'setenta', 'oitenta', 'noventa'];
const CEN = ['', 'cento', 'duzentos', 'trezentos', 'quatrocentos', 'quinhentos', 'seiscentos',
  'setecentos', 'oitocentos', 'novecentos'];

function upTo999(n) {
  if (n < 20) return UN[n];
  if (n < 100) return DEZ[Math.floor(n / 10)] + (n % 10 ? ' e ' + UN[n % 10] : '');
  if (n === 100) return 'cem';
  return CEN[Math.floor(n / 100)] + (n % 100 ? ' e ' + upTo999(n % 100) : '');
}

export function numberToWordsPt(n) {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1000) return upTo999(n);
  const groups = [
    [1e9, 'bilhão', 'bilhões'],
    [1e6, 'milhão', 'milhões'],
    [1e3, 'mil', 'mil'],
  ];
  const parts = [];
  let rest = n;
  for (const [size, one, many] of groups) {
    const g = Math.floor(rest / size);
    if (g > 0) {
      if (size === 1e3) parts.push(g === 1 ? 'mil' : upTo999(g) + ' mil');
      else parts.push(upTo999(g) + ' ' + (g === 1 ? one : many));
      rest %= size;
    }
  }
  if (rest > 0) parts.push((rest < 100 || rest % 100 === 0 ? 'e ' : '') + upTo999(rest));
  return parts.join(' ');
}

function parseNumber(s) {
  // "1.000", "1.000,5", "1,5", "2024", "3.5"
  let t = s;
  if (t.includes('.') && t.includes(',')) t = t.replace(/\./g, '').replace(',', '.');
  else if (t.includes(',')) t = t.replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(t)) t = t.replace(/\./g, '');
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

function numberWords(raw, lang) {
  const v = parseNumber(raw);
  if (v === null || !lang.startsWith('pt')) return [raw];
  const int = Math.floor(v);
  let txt = numberToWordsPt(int);
  const dec = raw.match(/[.,](\d+)$/);
  if (dec && !/^\d{1,3}(\.\d{3})+$/.test(raw) && v !== int) {
    txt += ' vírgula ' + dec[1].split('').map((d) => UN[+d]).join(' ');
  }
  return txt.split(' ');
}

/**
 * Converte um pedaço do texto (como aparece no roteiro ou na fala) nas
 * palavras que seriam faladas. Ex.: "2024" -> dois mil e vinte e quatro.
 */
export function spokenForms(piece, lang = 'pt-BR') {
  let p = piece.toLowerCase();
  const out = [];
  let currency = false;
  if (/^r\$/.test(p)) { currency = true; p = p.slice(2); }
  const percent = /%$/.test(p);
  if (percent) p = p.slice(0, -1);
  const num = p.replace(/^[^\d]+|[^\d]+$/g, '');
  if (/^\d+([.,]\d+)*$/.test(num) && /\d/.test(p) && cleanLower(p).length === num.replace(/[.,]/g, '').length) {
    out.push(...numberWords(num, lang));
    if (percent) out.push('por', 'cento');
    if (currency) out.push('reais');
    return out;
  }
  // Palavra com número grudado (ex.: "10h", "3x"): separa partes.
  const parts = p.match(/\d+|[^\d]+/g) || [];
  for (const part of parts) {
    if (/^\d+$/.test(part)) out.push(...numberWords(part, lang));
    else {
      const c = cleanLower(part);
      if (c) out.push(c);
    }
  }
  if (percent) out.push('por', 'cento');
  if (currency) out.push('reais');
  return out;
}

/**
 * Lê o roteiro e devolve:
 * - tokens: o que aparece na tela (palavras, lembretes [assim] e quebras de parágrafo)
 * - words: as palavras que o sistema espera ouvir, na ordem
 */
export function parseScript(text, lang = 'pt-BR') {
  const tokens = [];
  const words = [];
  const lines = (text || '').replace(/\r/g, '').split('\n');
  const re = /(\[[^\]\n]*\]?)|([^\s[]+)/g;
  lines.forEach((line, li) => {
    tokens.push({ kind: 'para', empty: line.trim() === '', first: li === 0 });
    let m;
    re.lastIndex = 0;
    while ((m = re.exec(line))) {
      if (m[1]) {
        tokens.push({ kind: 'cue', text: m[1], w0: words.length, w1: words.length });
        continue;
      }
      const raw = m[2];
      const ti = tokens.length;
      const w0 = words.length;
      for (const piece of raw.split(/[-–—/'’]+/)) {
        for (const lower of spokenForms(piece, lang)) {
          const w = makeWord(lower, lang);
          if (!w.norm) continue;
          w.tok = ti;
          words.push(w);
        }
      }
      tokens.push({ kind: 'word', text: raw, w0, w1: words.length });
    }
  });
  return { tokens, words };
}

/** Converte o texto reconhecido da fala em palavras comparáveis. */
export function tokenizeSpoken(text, lang = 'pt-BR') {
  const out = [];
  for (const raw of (text || '').split(/\s+/)) {
    if (!raw || raw === '[unk]') continue;
    for (const piece of raw.split(/[-–—/'’]+/)) {
      for (const lower of spokenForms(piece, lang)) {
        const w = makeWord(lower, lang);
        if (w.norm) out.push(w);
      }
    }
  }
  return out;
}

/** Palavras únicas do roteiro, para o vocabulário do reconhecedor offline. */
export function vocabulary(words) {
  return [...new Set(words.map((w) => w.lower))];
}

export function countWords(text) {
  return parseScript(text).words.length;
}

export function estimateSeconds(wordCount, wpm = 150) {
  return Math.round((wordCount / wpm) * 60);
}

export function formatDuration(sec) {
  sec = Math.max(0, Math.round(sec));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}
