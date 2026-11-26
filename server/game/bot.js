'use strict';

/**
 * Basit ama makul oynayan Batak botu.
 * Sadece herkesin bildiği bilgileri (yere düşen kartlar, renk bitirmeler) ve kendi elini kullanır.
 */

const { SUITS, suitOf, rankOf } = require('./cards');
const { winningIndex, beats } = require('./rules');

function groupBySuit(hand) {
  const g = { S: [], H: [], C: [], D: [] };
  for (const c of hand) g[suitOf(c)].push(rankOf(c));
  for (const s of SUITS) g[s].sort((a, b) => b - a);
  return g;
}

/** Verilen koz ile elin kaç el alabileceğine dair kaba tahmin */
function estimateTricks(hand, trump, n) {
  const g = groupBySuit(hand);
  const tLen = trump ? g[trump].length : 0;
  let est = 0;
  for (const s of SUITS) {
    const r = g[s];
    const len = r.length;
    const has = (x) => r.includes(x);
    let t = 0;
    if (s === trump) {
      if (has(14)) t += 1;
      if (has(13)) t += has(14) || len >= 3 ? 0.95 : len === 2 ? 0.7 : 0.3;
      if (has(12)) t += has(14) && has(13) ? 0.9 : len >= 4 ? 0.6 : len >= 3 ? 0.4 : 0.15;
      if (has(11)) t += len >= 5 ? 0.45 : len >= 4 ? 0.3 : 0.1;
      const base = n === 3 ? 4 : 3;
      t += Math.max(0, len - base) * 0.85;
    } else {
      if (has(14)) t += len <= 5 ? 0.95 : 0.7;
      if (has(13)) t += len === 1 ? 0.15 : has(14) ? 0.8 : 0.55;
      if (has(12)) t += len >= 3 ? (has(14) && has(13) ? 0.6 : 0.3) : 0.05;
      if (len >= 6) t *= 0.75;
      if (tLen >= 2) {
        if (len === 0) t += Math.min(tLen - 1, 3) * 0.5;
        else if (len === 1) t += 0.3;
        else if (len === 2) t += 0.08;
      }
    }
    est += t;
  }
  return est;
}

function bestTrumpFor(hand, n, allowed = SUITS) {
  let best = allowed[0];
  let bestScore = -Infinity;
  for (const s of allowed) {
    const len = hand.filter((c) => suitOf(c) === s).length;
    const sc = estimateTricks(hand, s, n) + len * 0.01;
    if (sc > bestScore) {
      bestScore = sc;
      best = s;
    }
  }
  return { suit: best, score: bestScore };
}

function noise(game, amplitude) {
  return (game.rand(1000) / 1000 - 0.5) * 2 * amplitude;
}

// ---------------------------------------------------------------- ihale

// Simülasyonla ölçülmüş düzeltme: gerçek el ≈ a * tahmin + b  (gömmelide gömü büyük avantaj sağlar)
const CALIBRATION = {
  normal: { a: 0.96, b: 0.64, margin: 0.3 },
  gommeli4: { a: 0.7, b: 3.59, margin: 0.75 },
  gommeli3: { a: 0.76, b: 5.48, margin: 0.85 },
};

function expectedTricks(game, hand) {
  const allowed = game.kozMaca ? ['S'] : SUITS;
  const { score } = bestTrumpFor(hand, game.n, allowed);
  const cal = game.kittySize ? (game.n === 3 ? CALIBRATION.gommeli3 : CALIBRATION.gommeli4) : CALIBRATION.normal;
  return { expected: cal.a * score + cal.b, margin: cal.margin };
}

function chooseBid(game, seat) {
  const minAllowed = Math.max(game.minBid, game.highestBid + 1);
  if (!game.canPass(seat)) return Math.min(game.maxBid, minAllowed);
  const { expected, margin } = expectedTricks(game, game.hands[seat]);
  const target = Math.floor(expected - margin + noise(game, 0.35));
  if (minAllowed <= game.maxBid && target >= minAllowed) return minAllowed;
  return 'pass';
}

// ---------------------------------------------------------------- gömme

function forEachCombo(arr, k, fn) {
  const idx = [];
  for (let i = 0; i < k; i++) idx.push(i);
  if (k > arr.length) return;
  const combo = new Array(k);
  for (;;) {
    for (let i = 0; i < k; i++) combo[i] = arr[idx[i]];
    fn(combo);
    let i = k - 1;
    while (i >= 0 && idx[i] === arr.length - k + i) i--;
    if (i < 0) return;
    idx[i]++;
    for (let j = i + 1; j < k; j++) idx[j] = idx[j - 1] + 1;
  }
}

/** Gömülecek kartları ve planlanan kozu seçer (koz asla gömülmez) */
function chooseBury(game, seat) {
  const hand = game.hands[seat];
  const k = game.kittySize;
  const allowed = game.kozMaca ? ['S'] : SUITS;
  let best = null;
  for (const t of allowed) {
    let pool = hand.filter((c) => suitOf(c) !== t);
    if (pool.length < k) pool = hand.slice();
    forEachCombo(pool, k, (combo) => {
      const set = new Set(combo);
      const rest = hand.filter((c) => !set.has(c));
      let score = estimateTricks(rest, t, game.n);
      for (const c of combo) score -= rankOf(c) * 0.002;
      if (!best || score > best.score) best = { score, cards: combo.slice(), trump: t };
    });
  }
  return best;
}

function chooseTrump(game, seat) {
  const plan = game._botPlan;
  if (plan && plan.seat === seat && plan.round === game.round) return plan.trump;
  return bestTrumpFor(game.hands[seat], game.n).suit;
}

// ---------------------------------------------------------------- kart oynama

function lowest(cards) {
  return cards.reduce((a, b) => (rankOf(b) < rankOf(a) ? b : a));
}

function makeKnowledge(game, seat) {
  const known = new Set(game.played);
  for (const c of game.hands[seat]) known.add(c);
  if (seat === game.bidder) for (const c of game.buried) known.add(c);
  for (const e of game.trick) known.add(e.card);
  const isMaster = (c) => {
    const s = suitOf(c);
    for (let r = rankOf(c) + 1; r <= 14; r++) if (!known.has(s + r)) return false;
    return true;
  };
  const outstanding = (s) => {
    let cnt = 0;
    for (let r = 2; r <= 14; r++) if (!known.has(s + r)) cnt++;
    return cnt;
  };
  return { known, isMaster, outstanding };
}

/** Bu elde benden sonra oynayacak oyuncular */
function playersAfter(game, seat) {
  const res = [];
  const remaining = game.n - game.trick.length - 1;
  for (let i = 1; i <= remaining; i++) res.push((seat + i) % game.n);
  return res;
}

function mayRuff(game, p, suit) {
  const v = game.voids[p];
  return v.has(suit) && !v.has(game.trump);
}

function discardValue(game, c, isMaster) {
  let v = rankOf(c);
  if (suitOf(c) === game.trump) v += 20;
  if (isMaster(c)) v += 15;
  return v;
}

function chooseLead(game, seat, legal, kn) {
  const trump = game.trump;
  const hand = game.hands[seat];
  const myTrumps = hand.filter((c) => suitOf(c) === trump);
  const opponents = [];
  for (let i = 1; i < game.n; i++) opponents.push((seat + i) % game.n);

  // 1) Elimde en büyük koz var ve rakiplerde koz kalmış olabilir -> koz çek
  const legalTrumps = legal.filter((c) => suitOf(c) === trump);
  if (legalTrumps.length && kn.outstanding(trump) > 0 && myTrumps.length >= 2) {
    const masterTrumps = legalTrumps.filter(kn.isMaster);
    if (masterTrumps.length) return lowest(masterTrumps);
  }

  // 2) Kesilme riski düşük, en büyük olan yan renk kartı
  const sideMasters = legal.filter(
    (c) => suitOf(c) !== trump && kn.isMaster(c) && !opponents.some((p) => mayRuff(game, p, suitOf(c)))
  );
  if (sideMasters.length) {
    sideMasters.sort((a, b) => kn.outstanding(suitOf(b)) - kn.outstanding(suitOf(a)) || rankOf(b) - rankOf(a));
    return sideMasters[0];
  }

  const nonTrump = legal.filter((c) => suitOf(c) !== trump);
  if (nonTrump.length) {
    const g = {};
    for (const c of nonTrump) (g[suitOf(c)] = g[suitOf(c)] || []).push(c);
    const suits = Object.keys(g);
    // 3) Kozum varsa tekli (singleton) bir rengi bitirip sonra kesmeyi dene
    if (myTrumps.length >= 2) {
      const single = suits.find((s) => g[s].length === 1 && !kn.isMaster(g[s][0]) && rankOf(g[s][0]) < 13);
      if (single) return g[single][0];
    }
    // 4) En uzun rengimden küçük kart
    suits.sort((a, b) => g[b].length - g[a].length);
    return lowest(g[suits[0]]);
  }
  return lowest(legal);
}

function choosePlay(game, seat) {
  const legal = game.legalFor(seat);
  if (legal.length <= 1) return legal[0];
  const kn = makeKnowledge(game, seat);
  if (game.trick.length === 0) return chooseLead(game, seat, legal, kn);

  const trump = game.trump;
  const led = suitOf(game.trick[0].card);
  const winCard = game.trick[winningIndex(game.trick, trump)].card;
  const after = playersAfter(game, seat);
  const winners = legal.filter((c) => beats(c, winCard, trump));

  if (winners.length) {
    if (after.length === 0) return lowest(winners);
    const ruffRisk = (c) => suitOf(c) !== trump && after.some((p) => mayRuff(game, p, led));
    const safe = winners.filter((c) => kn.isMaster(c) && !ruffRisk(c));
    if (safe.length) return lowest(safe);
    const trumpWinners = winners.filter((c) => suitOf(c) === trump);
    if (trumpWinners.length) {
      // Kesiyorum: sonrakiler de kesebilecekse büyük koz, değilse en küçük yeterli koz
      const overRuff = after.some((p) => game.voids[p].has(led) && !game.voids[p].has(trump));
      if (overRuff) {
        const masters = trumpWinners.filter(kn.isMaster);
        if (masters.length) return lowest(masters);
      }
      return lowest(trumpWinners);
    }
    // Kazanabilir ama garanti değil: büyük kartı boşa harcamamak için en küçüğünü oyna
    return lowest(winners);
  }
  // Kazanamıyorum: en değersiz kartı at
  return legal.reduce((a, b) => (discardValue(game, b, kn.isMaster) < discardValue(game, a, kn.isMaster) ? b : a));
}

// ---------------------------------------------------------------- dağıtıcı

/** Sırası gelen bot (veya süresi dolan oyuncu) adına tek bir hamle yapar */
function act(game, seat) {
  switch (game.phase) {
    case 'bidding':
      return game.bid(seat, chooseBid(game, seat));
    case 'bury': {
      const b = chooseBury(game, seat);
      game._botPlan = { seat, round: game.round, trump: b.trump };
      return game.bury(seat, b.cards);
    }
    case 'trump':
      return game.chooseTrump(seat, chooseTrump(game, seat));
    case 'playing':
      return game.play(seat, choosePlay(game, seat));
    default:
      return undefined;
  }
}

module.exports = { act, chooseBid, chooseBury, chooseTrump, choosePlay, estimateTricks, forEachCombo };
