'use strict';

const { suitOf, rankOf } = require('./cards');

/**
 * `card`, şu an eli alan `best` kartını geçer mi?
 * (best her zaman ya yerdeki renkten ya da kozdur.)
 */
function beats(card, best, trump) {
  const s = suitOf(card);
  const bs = suitOf(best);
  if (s === bs) return rankOf(card) > rankOf(best);
  return s === trump; // farklı renk: sadece koz geçer (best koz değilse)
}

/** Yerdeki elde (trick) şu an kazanan kartın indeksi */
function winningIndex(trick, trump) {
  let best = 0;
  for (let i = 1; i < trick.length; i++) {
    if (beats(trick[i].card, trick[best].card, trump)) best = i;
  }
  return best;
}

/**
 * Batak kurallarına göre oynanabilecek kartlar.
 *  - El açarken: koz kırılmadıysa (elinde başka renk varsa) kozla açılamaz.
 *  - Yerdeki renge uymak zorunludur; eli o renk alıyorsa büyük atmak zorunludur.
 *  - O renk yoksa koz atmak zorunludur; yerde koz varsa ve büyüğü varsa büyük koz atılır.
 *  - Koz da yoksa istenen kart atılır.
 */
function legalMoves(hand, trick, trump, trumpBroken) {
  if (trick.length === 0) {
    if (!trumpBroken) {
      const nonTrump = hand.filter((c) => suitOf(c) !== trump);
      if (nonTrump.length) return nonTrump;
    }
    return hand.slice();
  }
  const led = suitOf(trick[0].card);
  const win = trick[winningIndex(trick, trump)].card;

  const follow = hand.filter((c) => suitOf(c) === led);
  if (follow.length) {
    if (suitOf(win) === led) {
      const higher = follow.filter((c) => rankOf(c) > rankOf(win));
      if (higher.length) return higher;
    }
    return follow;
  }

  const trumps = hand.filter((c) => suitOf(c) === trump);
  if (trumps.length) {
    if (suitOf(win) === trump) {
      const higher = trumps.filter((c) => rankOf(c) > rankOf(win));
      if (higher.length) return higher;
    }
    return trumps;
  }
  return hand.slice();
}

module.exports = { beats, winningIndex, legalMoves };
