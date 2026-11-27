'use strict';

const { SUITS, createDeck, shuffle, suitOf, isCard, sortHand, randomInt } = require('./cards');
const { legalMoves, winningIndex } = require('./rules');

/** Oyuncuya gösterilecek (kullanıcı kaynaklı) hatalar */
class GameError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GameError';
    this.userFacing = true;
  }
}

function fail(msg) {
  throw new GameError(msg);
}

function clampInt(v, min, max, def) {
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.min(max, Math.max(min, Math.round(n)));
}

/**
 * Oyun düzeni:
 *  normal  : 4 oyuncu × 13 kart
 *  gommeli : 4 oyuncu × 12 kart + 4 gömü  |  3 oyuncu × 16 kart + 4 gömü
 */
function layoutFor(mode, players) {
  if (mode === 'gommeli') {
    const n = players === 3 ? 3 : 4;
    return { n, kittySize: 4, handSize: 48 / n };
  }
  return { n: 4, kittySize: 0, handSize: 13 };
}

/**
 * Aşamalar (phase):
 *  idle -> bidding -> [bury] -> [trump] -> playing <-> trickEnd -> roundEnd -> bidding ... -> gameEnd
 */
class BatakGame {
  constructor(opts = {}) {
    this.mode = opts.mode === 'gommeli' ? 'gommeli' : 'normal';
    const { n, kittySize, handSize } = layoutFor(this.mode, opts.players);
    this.n = n;
    this.kittySize = kittySize;
    this.handSize = handSize;
    this.maxBid = handSize;
    this.minBid = clampInt(opts.minBid, 1, this.maxBid, 4);
    this.totalRounds = clampInt(opts.rounds, 1, 100, 12);
    this.kozMaca = !!opts.kozMaca;
    this.rand = opts.rand || randomInt;

    this.round = 0;
    this.dealer = Number.isInteger(opts.firstDealer) ? opts.firstDealer % n : this.rand(n);
    this.scores = new Array(n).fill(0);
    this.history = [];
    this.phase = 'idle';
    this.turn = null;
    this.hands = Array.from({ length: n }, () => []);
    this.kitty = [];
    this.bids = new Array(n).fill(null);
    this.passed = new Array(n).fill(false);
    this.tricksWon = new Array(n).fill(0);
    this.trick = [];
    this.played = [];
    this.buried = [];
    this.kittyCards = null;
    this.lastTrick = null;
  }

  // ---------------------------------------------------------------- el başı

  startRound() {
    if (this.phase !== 'idle' && this.phase !== 'roundEnd') fail('Yeni el şu an başlatılamaz');
    if (this.round > 0) this.dealer = (this.dealer + 1) % this.n;
    this.round += 1;

    const deck = shuffle(createDeck(), this.rand);
    this.hands = [];
    for (let i = 0; i < this.n; i++) {
      this.hands.push(sortHand(deck.slice(i * this.handSize, (i + 1) * this.handSize)));
    }
    this.kitty = deck.slice(this.n * this.handSize);
    this.kittyCards = null;
    this.buried = [];

    this.bids = new Array(this.n).fill(null);
    this.passed = new Array(this.n).fill(false);
    this.bidLog = [];
    this.highestBid = 0;
    this.bidder = null;
    this.contract = 0;

    this.trump = null;
    this.trumpBroken = false;
    this.trick = [];
    this.leader = null;
    this.trickWinner = null;
    this.lastTrick = null;
    this.tricksWon = new Array(this.n).fill(0);
    this.trickNo = 0;
    this.played = [];
    this.voids = Array.from({ length: this.n }, () => new Set());

    this.phase = 'bidding';
    this.turn = (this.dealer + 1) % this.n;
  }

  // ---------------------------------------------------------------- ihale

  /** Herkes pas dediyse son kalan oyuncu pas diyemez, ihaleyi almak zorundadır */
  canPass(seat) {
    if (this.highestBid > 0) return true;
    for (let i = 0; i < this.n; i++) if (i !== seat && !this.passed[i]) return true;
    return false;
  }

  bid(seat, value) {
    if (this.phase !== 'bidding') fail('Şu an ihale zamanı değil');
    if (seat !== this.turn) fail('Sıra sizde değil');

    if (value === 'pass' || value === 0 || value === null) {
      if (!this.canPass(seat)) fail('Herkes pas geçti; ihaleyi almak zorundasınız');
      this.passed[seat] = true;
      this.bids[seat] = 'pass';
      this.bidLog.push({ seat, value: 'pass' });
    } else {
      const v = Number(value);
      if (!Number.isInteger(v) || v < this.minBid || v > this.maxBid) {
        fail(`İhale ${this.minBid} ile ${this.maxBid} arasında olmalı`);
      }
      if (v <= this.highestBid) fail(`İhale en az ${this.highestBid + 1} olmalı`);
      this.bids[seat] = v;
      this.highestBid = v;
      this.bidder = seat;
      this.bidLog.push({ seat, value: v });
    }

    const active = [];
    for (let i = 0; i < this.n; i++) if (!this.passed[i]) active.push(i);
    const finished =
      this.highestBid === this.maxBid || (active.length === 1 && this.bidder === active[0]);
    if (finished) {
      this._endBidding();
      return;
    }
    let next = (seat + 1) % this.n;
    while (this.passed[next]) next = (next + 1) % this.n;
    this.turn = next;
  }

  _endBidding() {
    this.contract = this.highestBid;
    if (this.kozMaca) {
      this.trump = 'S';
      this._afterTrump();
    } else {
      this.phase = 'trump';
      this.turn = this.bidder;
    }
  }

  /** Gömmeli: koz seçildikten sonra ihaleyi alan elinden kart gömer (yerdekileri görmeden) */
  _afterTrump() {
    if (this.kittySize > 0) {
      this.phase = 'bury';
      this.turn = this.bidder;
    } else {
      this._startPlay();
    }
  }

  bury(seat, cards) {
    if (this.phase !== 'bury') fail('Şu an kart gömme zamanı değil');
    if (seat !== this.bidder) fail('Kartları sadece ihaleyi alan gömer');
    if (!Array.isArray(cards) || cards.length !== this.kittySize) {
      fail(`Tam olarak ${this.kittySize} kart seçmelisiniz`);
    }
    const uniq = new Set(cards);
    if (uniq.size !== cards.length) fail('Aynı kart iki kez seçilemez');
    const hand = this.hands[seat];
    for (const c of cards) {
      if (!isCard(c) || !hand.includes(c)) fail('Seçilen kart elinizde yok');
    }
    this.buried = cards.slice();
    // Gömdükten sonra yerdeki kartlar ele gelir
    this.kittyCards = this.kitty.slice();
    this.hands[seat] = sortHand(hand.filter((c) => !uniq.has(c)).concat(this.kitty));
    this.kitty = [];
    this._startPlay();
  }

  chooseTrump(seat, suit) {
    if (this.phase !== 'trump') fail('Şu an koz seçme zamanı değil');
    if (seat !== this.bidder) fail('Kozu ihaleyi alan seçer');
    if (!SUITS.includes(suit)) fail('Geçersiz koz');
    this.trump = suit;
    this._afterTrump();
  }

  _startPlay() {
    this.phase = 'playing';
    this.leader = this.bidder;
    this.turn = this.bidder;
    this.trick = [];
  }

  // ---------------------------------------------------------------- oyun

  legalFor(seat) {
    if (this.phase !== 'playing' || seat !== this.turn) return [];
    return legalMoves(this.hands[seat], this.trick, this.trump, this.trumpBroken);
  }

  play(seat, card) {
    if (this.phase !== 'playing') fail('Şu an kart atma zamanı değil');
    if (seat !== this.turn) fail('Sıra sizde değil');
    const hand = this.hands[seat];
    if (!isCard(card) || !hand.includes(card)) fail('Bu kart elinizde yok');
    if (!this.legalFor(seat).includes(card)) fail('Bu kartı şu an oynayamazsınız');

    const suit = suitOf(card);
    if (this.trick.length) {
      const led = suitOf(this.trick[0].card);
      if (suit !== led) {
        this.voids[seat].add(led);
        if (suit !== this.trump) this.voids[seat].add(this.trump);
      }
    } else if (suit === this.trump && !this.trumpBroken) {
      for (const s of SUITS) if (s !== this.trump) this.voids[seat].add(s);
    }

    this.hands[seat] = hand.filter((c) => c !== card);
    this.trick.push({ seat, card });
    this.played.push(card);
    if (suit === this.trump) this.trumpBroken = true;

    if (this.trick.length === this.n) {
      this.trickWinner = this.trick[winningIndex(this.trick, this.trump)].seat;
      this.phase = 'trickEnd';
      this.turn = null;
    } else {
      this.turn = (seat + 1) % this.n;
    }
  }

  /** Tamamlanan eli kazanana verir; el bittiyse puanlar */
  collectTrick() {
    if (this.phase !== 'trickEnd') return;
    const w = this.trickWinner;
    this.tricksWon[w] += 1;
    this.lastTrick = { cards: this.trick.map((e) => ({ ...e })), winner: w };
    this.trick = [];
    this.trickNo += 1;
    this.trickWinner = null;
    if (this.hands.every((h) => h.length === 0)) {
      this._endRound();
    } else {
      this.phase = 'playing';
      this.leader = w;
      this.turn = w;
    }
  }

  _endRound() {
    const b = this.bidder;
    const made = this.tricksWon[b] >= this.contract;
    const deltas = this.tricksWon.map((t, i) => (i === b ? (made ? t : -this.contract) : t));
    for (let i = 0; i < this.n; i++) this.scores[i] += deltas[i];
    this.history.push({
      round: this.round,
      dealer: this.dealer,
      bidder: b,
      contract: this.contract,
      trump: this.trump,
      made,
      tricks: this.tricksWon.slice(),
      deltas,
      totals: this.scores.slice(),
      buried: this.buried.slice(),
    });
    this.phase = this.round >= this.totalRounds ? 'gameEnd' : 'roundEnd';
    this.turn = null;
  }

  /** Oyun sonu sıralaması: [{seat, score, rank}] */
  standings() {
    const order = this.scores.map((score, seat) => ({ seat, score })).sort((a, b) => b.score - a.score);
    let rank = 0;
    let prev = null;
    order.forEach((o, i) => {
      if (o.score !== prev) rank = i + 1;
      o.rank = rank;
      prev = o.score;
    });
    return order;
  }

  // ---------------------------------------------------------------- görünüm

  /** Oyuncuya özel durum. Başkalarının eli ve gömü asla gönderilmez. */
  viewFor(seat) {
    const isPlayer = Number.isInteger(seat) && seat >= 0 && seat < this.n;
    const v = {
      mode: this.mode,
      n: this.n,
      handSize: this.handSize,
      kittySize: this.kittySize,
      totalRounds: this.totalRounds,
      minBid: this.minBid,
      maxBid: this.maxBid,
      kozMaca: this.kozMaca,
      round: this.round,
      dealer: this.dealer,
      phase: this.phase,
      turn: this.turn,
      bids: this.bids.slice(),
      highestBid: this.highestBid || 0,
      bidder: this.bidder ?? null,
      contract: this.contract || 0,
      trump: this.trump ?? null,
      trumpBroken: !!this.trumpBroken,
      trick: this.trick.map((e) => ({ seat: e.seat, card: e.card })),
      leader: this.leader ?? null,
      trickWinner: this.phase === 'trickEnd' ? this.trickWinner : null,
      lastTrick: this.lastTrick
        ? { winner: this.lastTrick.winner, cards: this.lastTrick.cards.map((e) => ({ ...e })) }
        : null,
      tricksWon: this.tricksWon.slice(),
      trickNo: this.trickNo || 0,
      handCounts: this.hands.map((h) => h.length),
      kittyCount: this.kitty.length,
      scores: this.scores.slice(),
      history: this.history.map((h) => ({
        ...h,
        tricks: h.tricks.slice(),
        deltas: h.deltas.slice(),
        totals: h.totals.slice(),
        buried: h.buried.slice(),
      })),
      standings: this.phase === 'gameEnd' ? this.standings() : null,
      hand: null,
      legal: [],
      canPass: null,
      kittyCards: null,
      buried: null,
    };
    if (isPlayer) {
      v.hand = this.hands[seat].slice();
      v.legal = this.legalFor(seat);
      v.canPass = this.phase === 'bidding' && this.turn === seat ? this.canPass(seat) : null;
      if (seat === this.bidder && this.kittySize > 0) {
        v.kittyCards = this.kittyCards ? this.kittyCards.slice() : null;
        v.buried = this.buried.slice();
      }
    }
    return v;
  }
}

module.exports = { BatakGame, GameError, layoutFor, clampInt };
