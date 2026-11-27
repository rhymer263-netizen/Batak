'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { BatakGame } = require('../server/game/batak');
const { seededRandom, createDeck } = require('../server/game/cards');

function newGame(opts = {}) {
  const g = new BatakGame({ rand: seededRandom(opts.seed || 1), firstDealer: 0, ...opts });
  g.startRound();
  return g;
}

test('normal batak: 4 oyuncu, 13er kart, gömü yok', () => {
  const g = newGame();
  assert.equal(g.n, 4);
  assert.equal(g.kitty.length, 0);
  g.hands.forEach((h) => assert.equal(h.length, 13));
  const all = new Set(g.hands.flat());
  assert.equal(all.size, 52);
  assert.equal(g.turn, 1); // dağıtanın sağındaki başlar
});

test('gömmeli 4 kişi: 12şer kart + 4 gömü', () => {
  const g = newGame({ mode: 'gommeli', players: 4 });
  assert.equal(g.n, 4);
  g.hands.forEach((h) => assert.equal(h.length, 12));
  assert.equal(g.kitty.length, 4);
  assert.equal(new Set([...g.hands.flat(), ...g.kitty]).size, 52);
});

test('gömmeli 3 kişi: 16şar kart + 4 gömü', () => {
  const g = newGame({ mode: 'gommeli', players: 3 });
  assert.equal(g.n, 3);
  g.hands.forEach((h) => assert.equal(h.length, 16));
  assert.equal(g.kitty.length, 4);
  assert.equal(g.maxBid, 16);
});

test('ihale: artırma, pas ve kazanan', () => {
  const g = newGame({ minBid: 4 });
  assert.throws(() => g.bid(2, 5), /Sıra/);
  assert.throws(() => g.bid(1, 3), /arasında/);
  g.bid(1, 5);
  assert.throws(() => g.bid(2, 5), /en az 6/);
  g.bid(2, 6);
  g.bid(3, 'pass');
  g.bid(0, 'pass');
  assert.equal(g.turn, 1);
  g.bid(1, 7);
  assert.equal(g.turn, 2); // 3 ve 0 pas dediği için atlanır
  g.bid(2, 'pass');
  assert.equal(g.phase, 'trump');
  assert.equal(g.bidder, 1);
  assert.equal(g.contract, 7);
  assert.throws(() => g.chooseTrump(2, 'S'), /ihaleyi alan/);
  g.chooseTrump(1, 'H');
  assert.equal(g.phase, 'playing');
  assert.equal(g.turn, 1); // ihaleyi alan açar
  assert.equal(g.trump, 'H');
});

test('herkes pas derse son oyuncu ihaleyi almak zorunda', () => {
  const g = newGame({ minBid: 4 });
  g.bid(1, 'pass');
  g.bid(2, 'pass');
  g.bid(3, 'pass');
  assert.equal(g.turn, 0);
  assert.equal(g.canPass(0), false);
  assert.throws(() => g.bid(0, 'pass'), /zorundasınız/);
  g.bid(0, 4);
  assert.equal(g.bidder, 0);
  assert.equal(g.phase, 'trump');
});

test('en yüksek ihale (13) söylenince ihale hemen biter', () => {
  const g = newGame();
  g.bid(1, 13);
  assert.equal(g.phase, 'trump');
  assert.equal(g.bidder, 1);
});

test('koz maça seçeneğinde koz seçimi atlanır', () => {
  const g = newGame({ kozMaca: true });
  g.bid(1, 5);
  g.bid(2, 'pass');
  g.bid(3, 'pass');
  g.bid(0, 'pass');
  assert.equal(g.phase, 'playing');
  assert.equal(g.trump, 'S');
});

test('gömmeli: ihaleyi alan önce koz seçer, elinden 4 kart gömer, sonra yerdekiler ele gelir', () => {
  const g = newGame({ mode: 'gommeli', players: 4, minBid: 4 });
  const kitty = g.kitty.slice();
  g.bid(1, 5);
  g.bid(2, 'pass');
  g.bid(3, 'pass');
  g.bid(0, 'pass');
  assert.equal(g.phase, 'trump');
  assert.throws(() => g.bury(1, g.hands[1].slice(0, 4)), /gömme zamanı değil/);
  g.chooseTrump(1, 'D');
  assert.equal(g.phase, 'bury');
  assert.equal(g.hands[1].length, 12); // yerdekiler henüz ele gelmedi
  kitty.forEach((c) => assert.ok(!g.hands[1].includes(c)));
  assert.equal(g.viewFor(1).kittyCards, null); // gömmeden önce yerdekiler görünmez

  const toBury = g.hands[1].slice(0, 4);
  assert.throws(() => g.bury(1, toBury.slice(0, 3)), /4 kart/);
  assert.throws(() => g.bury(1, [toBury[0], toBury[0], toBury[1], toBury[2]]), /iki kez/);
  assert.throws(() => g.bury(1, [...toBury.slice(0, 3), g.hands[2][0]]), /elinizde yok/);
  g.bury(1, toBury);
  assert.equal(g.hands[1].length, 12);
  kitty.forEach((c) => assert.ok(g.hands[1].includes(c))); // gömdükten sonra yerdekiler ele geldi
  toBury.forEach((c) => assert.ok(!g.hands[1].includes(c)));
  assert.deepEqual(g.viewFor(1).kittyCards.slice().sort(), kitty.slice().sort());
  assert.equal(g.viewFor(2).kittyCards, null); // başkaları göremez
  assert.equal(g.phase, 'playing');
  assert.equal(g.turn, 1);
  assert.equal(g.viewFor(0).buried, null);
  assert.deepEqual(g.viewFor(1).buried, toBury);
});

test('başkalarının eli görünümde yer almaz', () => {
  const g = newGame();
  const v = g.viewFor(2);
  assert.deepEqual(v.hand, g.hands[2]);
  const json = JSON.stringify(v);
  for (const c of g.hands[0]) assert.ok(!v.hand.includes(c));
  assert.ok(!json.includes('"hands"'));
  const spectator = g.viewFor(null);
  assert.equal(spectator.hand, null);
});

test('geçersiz kart oynanamaz', () => {
  const g = newGame();
  g.bid(1, 4);
  g.bid(2, 'pass');
  g.bid(3, 'pass');
  g.bid(0, 'pass');
  g.chooseTrump(1, 'S');
  assert.throws(() => g.play(1, g.hands[2][0]), /elinizde yok/);
  assert.throws(() => g.play(2, g.hands[2][0]), /Sıra/);
  const illegal = g.hands[1].find((c) => !g.legalFor(1).includes(c));
  if (illegal) assert.throws(() => g.play(1, illegal), /oynayamazsınız/);
});

function playRoundFirstLegal(g) {
  while (g.phase === 'playing' || g.phase === 'trickEnd') {
    if (g.phase === 'trickEnd') g.collectTrick();
    else g.play(g.turn, g.legalFor(g.turn)[0]);
  }
}

test('puanlama: ihaleyi tutturan aldığı kadar, batan ihale kadar eksi', () => {
  // Elleri sabitle: 1 numaralı oyuncu tüm maçaları alsın
  const g = new BatakGame({ rand: seededRandom(7), firstDealer: 0, rounds: 2 });
  g.startRound();
  const deck = createDeck();
  const bySuit = (s) => deck.filter((c) => c[0] === s);
  g.hands = [bySuit('H'), bySuit('S'), bySuit('C'), bySuit('D')];
  g.bid(1, 13);
  g.chooseTrump(1, 'S');
  playRoundFirstLegal(g);
  assert.equal(g.phase, 'roundEnd');
  assert.deepEqual(g.tricksWon, [0, 13, 0, 0]);
  assert.deepEqual(g.history[0].deltas, [0, 13, 0, 0]);
  assert.equal(g.history[0].made, true);

  g.startRound();
  assert.equal(g.dealer, 1);
  assert.equal(g.turn, 2);
  g.hands = [bySuit('H'), bySuit('S'), bySuit('C'), bySuit('D')];
  // 2 numaranın elinde tüm sinekler var; sinek koz -> 13 el
  g.bid(2, 5);
  g.bid(3, 'pass');
  g.bid(0, 'pass');
  g.bid(1, 'pass');
  g.chooseTrump(2, 'C');
  playRoundFirstLegal(g);
  assert.equal(g.phase, 'gameEnd');
  const last = g.history[1];
  assert.equal(last.made, true); // sinek koz, hepsi kendisinde -> 13 el
  assert.deepEqual(last.deltas, [0, 0, 13, 0]);
  assert.deepEqual(g.scores, [0, 13, 13, 0]);
  const st = g.standings();
  assert.equal(st[0].rank, 1);
  assert.equal(st[1].rank, 1);
  assert.equal(st[2].rank, 3);
});

test('batan ihale eksi puan alır', () => {
  const g = new BatakGame({ rand: seededRandom(3), firstDealer: 3, rounds: 1 });
  g.startRound();
  const deck = createDeck();
  const bySuit = (s) => deck.filter((c) => c[0] === s);
  g.hands = [bySuit('H'), bySuit('S'), bySuit('C'), bySuit('D')];
  g.bid(0, 6);
  g.bid(1, 'pass');
  g.bid(2, 'pass');
  g.bid(3, 'pass');
  // Maça koz ama maçaların hepsi 1 numarada: 0 kupayla açmak zorunda, 1 keser ve hepsini alır
  g.chooseTrump(0, 'S');
  playRoundFirstLegal(g);
  assert.equal(g.phase, 'gameEnd');
  const h = g.history[0];
  assert.deepEqual(h.tricks, [0, 13, 0, 0]);
  assert.equal(h.made, false);
  assert.deepEqual(h.deltas, [-6, 13, 0, 0]);
  assert.deepEqual(g.scores, [-6, 13, 0, 0]);
});
