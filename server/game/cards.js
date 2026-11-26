'use strict';

const crypto = require('crypto');

// Renk sırası (eldeki dizilişte siyah/kırmızı sırayla gelsin diye): Maça, Kupa, Sinek, Karo
const SUITS = ['S', 'H', 'C', 'D'];
const SUIT_INFO = {
  S: { name: 'Maça', symbol: '♠' },
  H: { name: 'Kupa', symbol: '♥' },
  C: { name: 'Sinek', symbol: '♣' },
  D: { name: 'Karo', symbol: '♦' },
};
const RANKS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14]; // 11=J 12=Q 13=K 14=A
const RANK_LABEL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };

const CARD_RE = /^[SHCD](?:[2-9]|1[0-4])$/;

/** Kart kimliği: renk harfi + değer, ör. "S14" = Maça As, "H10" = Kupa 10 */
function suitOf(card) {
  return card[0];
}

function rankOf(card) {
  return parseInt(card.slice(1), 10);
}

function isCard(card) {
  return typeof card === 'string' && CARD_RE.test(card);
}

function createDeck() {
  const deck = [];
  for (const s of SUITS) for (const r of RANKS) deck.push(s + r);
  return deck;
}

/** 0..n-1 arası kriptografik olarak güvenli rastgele tamsayı */
function randomInt(n) {
  return crypto.randomInt(n);
}

/** Fisher–Yates karıştırma */
function shuffle(arr, rand = randomInt) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

function sortHand(hand) {
  return hand
    .slice()
    .sort((a, b) => SUITS.indexOf(suitOf(a)) - SUITS.indexOf(suitOf(b)) || rankOf(b) - rankOf(a));
}

function cardLabel(card) {
  const r = rankOf(card);
  return SUIT_INFO[suitOf(card)].symbol + (RANK_LABEL[r] || String(r));
}

/** Testler için tohumlu (deterministik) rastgele üreteç: rand(n) -> 0..n-1 */
function seededRandom(seed) {
  let a = seed >>> 0;
  return function rand(n) {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    const x = ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    return Math.floor(x * n);
  };
}

module.exports = {
  SUITS,
  SUIT_INFO,
  RANKS,
  RANK_LABEL,
  suitOf,
  rankOf,
  isCard,
  createDeck,
  randomInt,
  shuffle,
  sortHand,
  cardLabel,
  seededRandom,
};
