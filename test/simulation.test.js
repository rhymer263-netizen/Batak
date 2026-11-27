'use strict';

/**
 * Sadece botlardan oluşan binlerce oyunu baştan sona oynatır ve
 * her adımda oyunun tutarlılığını (invariant) kontrol eder.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { BatakGame } = require('../server/game/batak');
const { seededRandom, suitOf } = require('../server/game/cards');
const { legalMoves } = require('../server/game/rules');
const bot = require('../server/game/bot');

function runGame(opts, seed) {
  const g = new BatakGame({ ...opts, rand: seededRandom(seed) });
  g.startRound();
  let steps = 0;
  const stats = { made: 0, failed: 0, contracts: [] };
  for (;;) {
    if (++steps > 100000) throw new Error('sonsuz döngü');
    if (g.phase === 'gameEnd') break;
    if (g.phase === 'roundEnd') {
      g.startRound();
      continue;
    }
    if (g.phase === 'trickEnd') {
      const before = g.tricksWon.reduce((a, b) => a + b, 0);
      g.collectTrick();
      const after = g.phase === 'playing' ? g.tricksWon.reduce((a, b) => a + b, 0) : before + 1;
      assert.equal(after, before + 1);
      if (g.phase === 'roundEnd' || g.phase === 'gameEnd') {
        const h = g.history[g.history.length - 1];
        assert.equal(h.tricks.reduce((a, b) => a + b, 0), g.handSize);
        h.made ? stats.made++ : stats.failed++;
        stats.contracts.push(h.contract);
        assert.ok(h.contract >= g.minBid && h.contract <= g.maxBid);
        assert.equal(h.buried.length, g.kittySize);
        // oynanan + gömülen = tüm deste
        const all = new Set([...g.played, ...h.buried]);
        assert.equal(all.size, 52);
      }
      continue;
    }
    const seat = g.turn;
    assert.ok(Number.isInteger(seat));
    if (g.phase === 'playing') {
      const legal = g.legalFor(seat);
      assert.ok(legal.length > 0, 'oynanabilir kart olmalı');
      // kurallar tekrar: legalMoves ile aynı olmalı
      assert.deepEqual(legal, legalMoves(g.hands[seat], g.trick, g.trump, g.trumpBroken));
      const cardsLeft = g.hands.reduce((a, h) => a + h.length, 0);
      assert.equal(cardsLeft + g.played.length + g.buried.length, 52);
      const choice = bot.choosePlay(g, seat);
      assert.ok(legal.includes(choice), 'bot geçerli kart seçmeli');
      const trickLen = g.trick.length;
      g.play(seat, choice);
      if (g.phase === 'playing') assert.equal(g.trick.length, trickLen + 1);
    } else {
      bot.act(g, seat);
    }
  }
  assert.equal(g.history.length, g.totalRounds);
  const totals = g.history[g.history.length - 1].totals;
  assert.deepEqual(totals, g.scores);
  return stats;
}

const configs = [
  { name: 'normal', opts: { mode: 'normal', rounds: 8, minBid: 4 } },
  { name: 'normal koz maça', opts: { mode: 'normal', rounds: 8, minBid: 5, kozMaca: true } },
  { name: 'gömmeli 4 kişi', opts: { mode: 'gommeli', players: 4, rounds: 8, minBid: 4 } },
  { name: 'gömmeli 3 kişi', opts: { mode: 'gommeli', players: 3, rounds: 6, minBid: 6 } },
];

for (const { name, opts } of configs) {
  test(`simülasyon: ${name}`, () => {
    let made = 0;
    let failed = 0;
    const games = 150;
    for (let seed = 1; seed <= games; seed++) {
      const s = runGame(opts, seed * 7919);
      made += s.made;
      failed += s.failed;
    }
    const rate = made / (made + failed);
    // Botların ihale başarısı makul aralıkta olmalı (çok korkak / çok cesur değil)
    assert.ok(rate > 0.35 && rate < 0.97, `${name} ihale başarı oranı: ${rate.toFixed(2)}`);
    console.log(`  ${name}: ${games} oyun, ihale başarı oranı %${Math.round(rate * 100)}`);
  });
}

test('bot gömme hesabı hızlı ve kozu gömmez (3 kişilik)', () => {
  const g = new BatakGame({ mode: 'gommeli', players: 3, rand: seededRandom(42), firstDealer: 0 });
  g.startRound();
  g.bid(1, 6);
  g.bid(2, 'pass');
  g.bid(0, 'pass');
  assert.equal(g.phase, 'trump');
  g.chooseTrump(1, bot.chooseTrump(g, 1));
  assert.equal(g.phase, 'bury');
  const t0 = process.hrtime.bigint();
  const b = bot.chooseBury(g, 1);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.equal(b.cards.length, 4);
  assert.ok(b.cards.every((c) => suitOf(c) !== g.trump));
  assert.ok(ms < 500, `gömme hesabı ${ms}ms sürdü`);
});
