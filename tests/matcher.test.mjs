// Testes do motor que segue a voz. Rode com:  node --test tests/
import test from 'node:test';
import assert from 'node:assert/strict';
import { parseScript, tokenizeSpoken, numberToWordsPt, vocabulary } from '../js/text.js';
import { Matcher } from '../js/matcher.js';

const ROTEIRO = `Fala, pessoal! Hoje eu vou mostrar três ferramentas que mudaram a forma como eu gravo meus vídeos.
[olhar para a câmera 2]
A primeira delas é um teleprompter que acompanha a sua voz enquanto você fala.
Em 2024 eu gravei mais de 150 vídeos, e 90% deles com roteiro.
A segunda ferramenta é um microfone de lapela, que custa menos de R$ 100.
Por último, uma luz simples que deixa o rosto bem iluminado e faz toda a diferença no resultado final.`;

function setup(sens = 'normal') {
  const { words, tokens } = parseScript(ROTEIRO);
  return { words, tokens, m: new Matcher(words, { sensitivity: sens }) };
}

function indexOfPhrase(words, phrase) {
  const p = tokenizeSpoken(phrase).map((w) => w.canon);
  outer: for (let i = 0; i <= words.length - p.length; i++) {
    for (let k = 0; k < p.length; k++) if (words[i + k].canon !== p[k]) continue outer;
    return i;
  }
  throw new Error('frase não encontrada: ' + phrase);
}

/** Simula o reconhecedor mandando resultados parciais palavra por palavra. */
function speak(m, segId, text, final = true) {
  const parts = text.split(' ');
  let c;
  for (let k = 1; k <= parts.length; k++) c = m.update(segId, parts.slice(0, k).join(' '), false);
  if (final) c = m.update(segId, text, true);
  return c;
}

test('números por extenso', () => {
  assert.equal(numberToWordsPt(2024), 'dois mil e vinte e quatro');
  assert.equal(numberToWordsPt(150), 'cento e cinquenta');
  assert.equal(numberToWordsPt(100), 'cem');
  assert.equal(numberToWordsPt(1500), 'mil e quinhentos');
  assert.equal(numberToWordsPt(1234), 'mil duzentos e trinta e quatro');
  assert.equal(numberToWordsPt(2000000), 'dois milhões');
});

test('lembretes entre colchetes não entram nas palavras esperadas', () => {
  const { words, tokens } = setup();
  assert.ok(tokens.some((t) => t.kind === 'cue' && t.text === '[olhar para a câmera 2]'));
  assert.ok(!words.some((w) => w.canon === 'olhar'));
  assert.ok(vocabulary(words).includes('três'));
});

test('leitura normal avança palavra por palavra', () => {
  const { m, words } = setup();
  const c1 = speak(m, 's1', 'fala pessoal hoje eu vou', false);
  assert.equal(c1, 5);
  const c2 = speak(m, 's1', 'fala pessoal hoje eu vou mostrar três ferramentas');
  assert.equal(c2, indexOfPhrase(words, 'ferramentas') + 1);
});

test('silêncio e improviso não movem o texto', () => {
  const { m } = setup();
  speak(m, 'a', 'fala pessoal hoje');
  const antes = m.cursor;
  speak(m, 'b', 'é então tipo assim deixa eu ver aqui');
  assert.equal(m.cursor, antes);
  speak(m, 'c', 'nossa que calor está fazendo hoje no estúdio');
  assert.equal(m.cursor, antes, 'improviso com palavra do roteiro ("hoje") não deve pular');
  speak(m, 'd', 'eu vou mostrar');
  assert.equal(m.cursor, antes + 3);
});

test('palavra perdida pelo reconhecedor é pulada', () => {
  const { m, words } = setup();
  speak(m, 'a', 'fala pessoal hoje eu vou mostrar três');
  // "ferramentas" não foi reconhecida
  speak(m, 'b', 'que mudaram a forma como eu gravo');
  assert.equal(m.cursor, indexOfPhrase(words, 'gravo meus') + 1);
});

test('palavra mal reconhecida ou separada ainda conta', () => {
  const { m, words } = setup();
  m.setCursor(indexOfPhrase(words, 'a primeira delas'));
  speak(m, 'a', 'a primeira delas é um tele prompter que acompanha a sua vós');
  assert.equal(m.cursor, indexOfPhrase(words, 'voz enquanto') + 1);
});

test('números falados por extenso ou em algarismos', () => {
  const { m, words } = setup();
  const start = indexOfPhrase(words, 'em dois mil');
  m.setCursor(start);
  speak(m, 'a', 'em dois mil e vinte e quatro eu gravei mais de cento e cinquenta vídeos');
  assert.equal(m.cursor, indexOfPhrase(words, 'videos e noventa') + 1);
  const m2 = new Matcher(words);
  m2.setCursor(start);
  m2.update('x', 'em 2024 eu gravei mais de 150 vídeos e 90% deles', true);
  assert.equal(m2.cursor, indexOfPhrase(words, 'deles com roteiro') + 1);
});

test('pulou um trecho grande: reencontra mais à frente', () => {
  const { m, words } = setup();
  speak(m, 'a', 'fala pessoal hoje eu vou mostrar');
  speak(m, 'b', 'a segunda ferramenta é um microfone de lapela');
  assert.equal(m.cursor, indexOfPhrase(words, 'lapela que') + 1);
});

test('repetir uma frase já lida não volta nem pula', () => {
  const { m } = setup();
  speak(m, 'a', 'fala pessoal hoje eu vou mostrar três ferramentas');
  const c = m.cursor;
  speak(m, 'b', 'fala pessoal hoje eu vou');
  assert.equal(m.cursor, c);
  speak(m, 'c', 'que mudaram');
  assert.equal(m.cursor, c + 2);
});

test('resultados parciais que mudam não quebram o cursor', () => {
  const { m } = setup();
  m.update('a', 'fala pesso', false);
  m.update('a', 'fala pessoal ho', false);
  m.update('a', 'fala pessoal hoje', false);
  assert.equal(m.cursor, 3);
  m.update('a', 'fala pessoal hoje eu', true);
  assert.equal(m.cursor, 4);
});

test('palavra curta no fim de uma frase final é aceita', () => {
  const { m, words } = setup();
  speak(m, 'a', 'fala pessoal hoje eu vou mostrar três ferramentas que');
  assert.equal(m.cursor, indexOfPhrase(words, 'que mudaram') + 1);
});

test('clique numa palavra muda o ponto de leitura', () => {
  const { m, words } = setup();
  m.update('a', 'fala pessoal', false);
  const alvo = indexOfPhrase(words, 'por último');
  m.setCursor(alvo);
  m.update('a', 'fala pessoal por último uma luz', false);
  assert.equal(m.cursor, alvo + 4);
});

test('ruído reconhecido como palavras curtas não move o texto', () => {
  const { m, words } = setup();
  m.setCursor(indexOfPhrase(words, 'que mudaram a forma'));
  const antes = m.cursor;
  for (let k = 0; k < 6; k++) m.update('r' + k, 'e a o é de que a', true);
  assert.ok(m.cursor <= antes + 1, `andou demais com ruído: ${m.cursor - antes}`);
});

test('reconhecedor perde palavras curtas e troca "em" por "e" (caso real do teste offline)', () => {
  const { words } = parseScript('O teleprompter acompanha a minha voz e espera quando eu fico em silêncio.');
  const m = new Matcher(words);
  speak(m, 'a', 'teleprompter acompanha minha voz espera quando fico e silêncio');
  assert.equal(m.cursor, words.length);
});

test('chega ao fim do roteiro', () => {
  const { m, words } = setup();
  m.setCursor(indexOfPhrase(words, 'faz toda a diferença'));
  speak(m, 'a', 'faz toda a diferença no resultado final');
  assert.equal(m.cursor, words.length);
  assert.ok(m.done);
});
