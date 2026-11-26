// Kart çizimi ve istemci tarafı kural ipuçları (asıl kontrol sunucudadır)

export const SUITS = ['S', 'H', 'C', 'D'];
export const SUIT = {
  S: { name: 'Maça', sym: '♠︎', red: false },
  H: { name: 'Kupa', sym: '♥︎', red: true },
  C: { name: 'Sinek', sym: '♣︎', red: false },
  D: { name: 'Karo', sym: '♦︎', red: true },
};
const RANK_LABEL = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
const RANK_NAME = { 11: 'Vale', 12: 'Kız', 13: 'Papaz', 14: 'As' };

export const suitOf = (c) => c[0];
export const rankOf = (c) => parseInt(c.slice(1), 10);
export const rankLabel = (r) => RANK_LABEL[r] || String(r);

export function cardName(c) {
  const r = rankOf(c);
  return `${SUIT[suitOf(c)].name} ${RANK_NAME[r] || r}`;
}

export function cardText(c) {
  return SUIT[suitOf(c)].sym + rankLabel(rankOf(c));
}

/** Kart DOM öğesi */
export function cardEl(card, extraClass = '') {
  const s = suitOf(card);
  const r = rankOf(card);
  const info = SUIT[s];
  const el = document.createElement('div');
  el.className = `card ${info.red ? 'red' : 'black'} ${r >= 11 && r <= 13 ? 'face' : ''} ${r === 14 ? 'ace' : ''} ${extraClass}`.trim();
  el.dataset.card = card;
  el.setAttribute('role', 'img');
  el.setAttribute('aria-label', cardName(card));

  const idx = () => {
    const d = document.createElement('span');
    d.className = 'ci';
    const rk = document.createElement('span');
    rk.textContent = rankLabel(r);
    const sm = document.createElement('span');
    sm.className = 's';
    sm.textContent = info.sym;
    d.append(rk, sm);
    return d;
  };
  const top = idx();
  const bottom = idx();
  bottom.classList.add('b');
  const center = document.createElement('span');
  center.className = 'cc';
  if (r >= 11 && r <= 13) {
    center.textContent = rankLabel(r);
    const small = document.createElement('small');
    small.textContent = info.sym;
    center.append(small);
  } else {
    center.textContent = info.sym;
  }
  el.append(top, center, bottom);
  return el;
}

export function backEl() {
  const el = document.createElement('div');
  el.className = 'card back';
  return el;
}

function beats(card, best, trump) {
  const s = suitOf(card);
  const bs = suitOf(best);
  if (s === bs) return rankOf(card) > rankOf(best);
  return s === trump;
}

export function winningIndex(trick, trump) {
  let best = 0;
  for (let i = 1; i < trick.length; i++) if (beats(trick[i].card, trick[best].card, trump)) best = i;
  return best;
}

/** Oynanamayan kart için kullanıcıya gösterilecek sebep */
export function illegalReason(card, g) {
  const hand = g.hand || [];
  const trick = g.trick || [];
  const trump = g.trump;
  const s = suitOf(card);
  if (!trick.length) {
    if (s === trump && !g.trumpBroken && hand.some((c) => suitOf(c) !== trump)) {
      return 'Koz henüz kırılmadı, kozla el açamazsın';
    }
    return null;
  }
  const led = suitOf(trick[0].card);
  const win = trick[winningIndex(trick, trump)].card;
  const follow = hand.filter((c) => suitOf(c) === led);
  if (follow.length) {
    if (s !== led) return `Elinde ${SUIT[led].name} var, renge uymak zorundasın`;
    if (suitOf(win) === led && follow.some((c) => rankOf(c) > rankOf(win)) && rankOf(card) <= rankOf(win)) {
      return 'Yerdekinden büyük kart atmak zorundasın';
    }
    return null;
  }
  const trumps = hand.filter((c) => suitOf(c) === trump);
  if (trumps.length) {
    if (s !== trump) return `Elinde ${SUIT[led].name} yok, koz atmak zorundasın`;
    if (suitOf(win) === trump && trumps.some((c) => rankOf(c) > rankOf(win)) && rankOf(card) <= rankOf(win)) {
      return 'Yerdeki kozdan büyük koz atmak zorundasın';
    }
  }
  return null;
}
