'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { legalMoves, winningIndex, beats } = require('../server/game/rules');

const T = (pairs) => pairs.map(([seat, card]) => ({ seat, card }));
const sorted = (a) => a.slice().sort();

test('el açarken koz kırılmadıysa kozla açılamaz', () => {
  const hand = ['S14', 'S2', 'H5', 'D9'];
  assert.deepEqual(sorted(legalMoves(hand, [], 'S', false)), sorted(['H5', 'D9']));
  assert.deepEqual(sorted(legalMoves(hand, [], 'S', true)), sorted(hand));
});

test('elinde sadece koz varsa koz kırılmamış olsa da açabilir', () => {
  const hand = ['S14', 'S2'];
  assert.deepEqual(sorted(legalMoves(hand, [], 'S', false)), sorted(hand));
});

test('renge uymak ve büyük atmak zorunlu', () => {
  const hand = ['H3', 'H12', 'H14', 'S5'];
  const trick = T([[0, 'H10']]);
  assert.deepEqual(sorted(legalMoves(hand, trick, 'S', false)), sorted(['H12', 'H14']));
});

test('büyük kartı yoksa aynı renkten küçük atar', () => {
  const hand = ['H3', 'H5', 'S5'];
  const trick = T([[0, 'H10']]);
  assert.deepEqual(sorted(legalMoves(hand, trick, 'S', false)), sorted(['H3', 'H5']));
});

test('el kozla kesildiyse renge uyan büyük atmak zorunda değil', () => {
  const hand = ['H3', 'H14', 'C2'];
  const trick = T([[0, 'H10'], [1, 'S2']]); // S koz, H yok -> kesti
  assert.deepEqual(sorted(legalMoves(hand, trick, 'S', true)), sorted(['H3', 'H14']));
});

test('renk yoksa koz atmak zorunlu', () => {
  const hand = ['S3', 'S9', 'C2', 'D7'];
  const trick = T([[0, 'H10']]);
  assert.deepEqual(sorted(legalMoves(hand, trick, 'S', false)), sorted(['S3', 'S9']));
});

test('yerde koz varsa daha büyük koz atmak zorunlu', () => {
  const hand = ['S3', 'S11', 'C2'];
  const trick = T([[0, 'H10'], [1, 'S5']]);
  assert.deepEqual(legalMoves(hand, trick, 'S', true), ['S11']);
});

test('yerdeki kozdan büyük koz yoksa küçük koz yine de zorunlu', () => {
  const hand = ['S3', 'S4', 'C2'];
  const trick = T([[0, 'H10'], [1, 'S12']]);
  assert.deepEqual(sorted(legalMoves(hand, trick, 'S', true)), sorted(['S3', 'S4']));
});

test('ne renk ne koz varsa her kart serbest', () => {
  const hand = ['C2', 'D7'];
  const trick = T([[0, 'H10']]);
  assert.deepEqual(sorted(legalMoves(hand, trick, 'S', false)), sorted(hand));
});

test('kozla açılan elde büyük koz zorunlu', () => {
  const hand = ['S3', 'S13', 'H2'];
  const trick = T([[0, 'S10']]);
  assert.deepEqual(legalMoves(hand, trick, 'S', true), ['S13']);
});

test('eli kazanan kart', () => {
  assert.equal(winningIndex(T([[0, 'H10'], [1, 'H14'], [2, 'H2'], [3, 'C14']]), 'S'), 1);
  assert.equal(winningIndex(T([[0, 'H10'], [1, 'H14'], [2, 'S2'], [3, 'C14']]), 'S'), 2);
  assert.equal(winningIndex(T([[0, 'H10'], [1, 'S3'], [2, 'S9'], [3, 'S4']]), 'S'), 2);
  assert.equal(winningIndex(T([[0, 'D2'], [1, 'C14'], [2, 'H14'], [3, 'S14']]), 'H'), 2);
  assert.equal(beats('C14', 'D2', 'S'), false);
});
