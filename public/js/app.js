import { $, $$, h, openModal, closeModal, modalOpen, modalDismissible, toast, copyText, genitive, initials } from './ui.js';
import { SUITS, SUIT, suitOf, cardEl, cardText, illegalReason } from './cards.js';
import { sound } from './sound.js';

// =====================================================================
// Durum
// =====================================================================

const store = {
  get(k, d = null) {
    try {
      const v = localStorage.getItem('batak.' + k);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem('batak.' + k, JSON.stringify(v));
    } catch {
      /* gizli sekme vb. */
    }
  },
};

function makeToken() {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const a = new Uint8Array(32);
  crypto.getRandomValues(a);
  return Array.from(a, (b) => chars[b & 63]).join('');
}

function validToken(t) {
  return typeof t === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(t);
}

const S = {
  token: validToken(store.get('token')) ? store.get('token') : makeToken(),
  name: store.get('name') || '',
  socket: null,
  me: null,
  rooms: [],
  online: 0,
  st: null,
  prev: null,
  chat: [],
  unread: 0,
  chatOpen: false,
  pendingJoin: parseRoomFromUrl(),
  burySel: new Set(),
  touchSel: null,
  seatEls: [],
  trickEls: [],
  timer: null,
  handKey: null,
  centerKey: null,
  lastTurnKey: null,
  shownRoundEnd: null,
  gameEndShown: false,
};
store.set('token', S.token);

const isTouch = window.matchMedia('(pointer: coarse)').matches;
const SEAT_COLORS = ['#f2c14e', '#6fd3b8', '#f4978e', '#b9a6ff'];
const QUICK = ['👍', '😂', '😮', '🔥', 'Helal!', 'Şanslısın 😄', 'Hadi ama!', 'Kozu çek!', 'İyi oyundu 👏'];
const ACTIVE = ['bidding', 'bury', 'trump', 'playing'];

// Masadaki kart konumları (x: kart genişliği, y: kart yüksekliği cinsinden)
const SLOT = {
  bottom: { x: 0, y: 0.36, r: -3 },
  top: { x: 0, y: -0.36, r: 4 },
  left: { x: -0.74, y: -0.02, r: -9 },
  right: { x: 0.74, y: 0.02, r: 8 },
  tl: { x: -0.6, y: -0.2, r: -10 },
  tr: { x: 0.6, y: -0.2, r: 10 },
};

function parseRoomFromUrl() {
  const m = location.pathname.match(/^\/oda\/([A-Za-z0-9]{4,8})\/?$/);
  if (m) return m[1].toUpperCase();
  const q = new URLSearchParams(location.search).get('oda');
  return q && /^[A-Za-z0-9]{4,8}$/.test(q) ? q.toUpperCase() : null;
}

function setUrl(code) {
  const path = code ? `/oda/${code}` : '/';
  if (location.pathname !== path || location.search) history.replaceState(null, '', path);
}

// =====================================================================
// Sunucu bağlantısı
// =====================================================================

function connect() {
  if (S.socket) return;
  // eslint-disable-next-line no-undef
  const socket = io({ auth: { token: S.token, name: S.name } });
  S.socket = socket;

  socket.on('connect', () => {
    $('#conn-banner').hidden = true;
  });
  socket.on('disconnect', () => {
    $('#conn-banner').hidden = false;
  });
  socket.on('connect_error', () => {
    $('#conn-banner').hidden = false;
  });

  socket.on('welcome', (w) => {
    S.me = { id: w.id, name: w.name };
    if (w.token) {
      S.token = w.token;
      store.set('token', w.token);
      socket.auth.token = w.token;
    }
    if (w.name && w.name !== S.name) {
      S.name = w.name;
      store.set('name', w.name);
      socket.auth.name = w.name;
    }
    renderName();
  });

  socket.on('rooms', (rooms) => {
    S.rooms = Array.isArray(rooms) ? rooms : [];
    renderRooms();
    // Sunucu bizi lobide görüyor (ör. sunucu yeniden başlatıldı) ama ekranda hâlâ oda varsa lobiye dön
    if (S.st) leaveToLobby('Oda artık yok (sunucu yeniden başlatılmış olabilir)');
    showLobby();
    tryPendingJoin();
  });

  socket.on('state', onState);
  socket.on('chatHistory', (msgs) => {
    S.chat = Array.isArray(msgs) ? msgs.slice(-150) : [];
    renderChat();
  });
  socket.on('chat', onChat);
  socket.on('left', (d) => leaveToLobby(d && d.text));
  socket.on('toast', (d) => d && d.text && toast(d.text, d.kind || ''));
}

function emit(ev, data = {}) {
  sound.unlock();
  return new Promise((resolve) => {
    if (!S.socket || !S.socket.connected) {
      toast('Sunucuya bağlı değilsin, bekle…', 'error');
      resolve({ ok: false });
      return;
    }
    S.socket.timeout(10000).emit(ev, data, (err, res) => {
      if (err) {
        toast('Sunucu yanıt vermedi', 'error');
        resolve({ ok: false });
        return;
      }
      if (!res || !res.ok) {
        if (!(res && res.needPassword)) {
          toast((res && res.error) || 'İşlem başarısız', 'error');
          sound.bad();
        }
      }
      resolve(res || { ok: false });
    });
  });
}

// =====================================================================
// Lobi
// =====================================================================

function showLobby() {
  $('#view-lobby').hidden = false;
  $('#view-room').hidden = true;
  document.body.classList.add('lobby-visible');
}

function showRoom() {
  $('#view-lobby').hidden = true;
  $('#view-room').hidden = false;
  document.body.classList.remove('lobby-visible');
}

function renderName() {
  const nm = (S.me && S.me.name) || S.name || '—';
  $('#lbl-name').textContent = nm;
  $('#lbl-avatar').textContent = initials(nm);
}

function defaultRoomName() {
  const nm = (S.me && S.me.name) || S.name || 'Batak';
  return /[a-zçğıöşü]$/i.test(nm) ? `${genitive(nm)} masası` : `${nm} masası`;
}

function renderRooms() {
  const list = $('#room-list');
  $('#room-count').textContent = S.rooms.length ? `(${S.rooms.length})` : '';
  if (!S.rooms.length) {
    list.replaceChildren(h('div.empty', 'Şu an açık oda yok. İlk masayı sen kur! 🃏'));
    return;
  }
  list.replaceChildren(...S.rooms.map(roomCard));
}

function modeLabel(s) {
  return s.mode === 'gommeli' ? `Gömmeli${s.players === 3 ? ' · 3 kişi' : ''}` : 'Normal';
}

function roomCard(r) {
  const playing = r.status === 'playing';
  const dots = h(
    'span.seat-dots',
    Array.from({ length: r.players }, (_, i) => h(i < r.humans ? 'i.h' : i < r.humans + r.bots ? 'i.b' : 'i')),
    ` ${r.filled}/${r.players}`
  );
  let label = 'İzle';
  if (!playing && r.filled < r.players) label = 'Katıl';
  else if (playing && r.bots > 0) label = 'Katıl (bot yerine)';
  return h(
    'div.room-card',
    h(
      'div.rc-top',
      h('div', h('div.rc-name', (r.hasPassword ? '🔒 ' : '') + r.name), h('div.rc-code', `Kod: ${r.id} · Kurucu: ${r.hostName}`))
    ),
    h(
      'div.rc-tags',
      h('span.tag.gold', modeLabel({ mode: r.mode, players: r.players })),
      r.kozMaca ? h('span.tag', 'Koz Maça') : null,
      h('span.tag', `${r.rounds} el`),
      playing ? h('span.tag.orange', `Oyunda · El ${r.round}/${r.rounds}`) : h('span.tag.green', 'Bekliyor'),
      r.spectators ? h('span.tag', `👁 ${r.spectators}`) : null
    ),
    h('div.rc-bottom', dots, h('button.btn.btn-primary.btn-sm', { type: 'button', on: { click: () => joinRoom(r.id) } }, label))
  );
}

function tryPendingJoin() {
  if (!S.pendingJoin || !S.socket || !S.socket.connected || !S.name) return;
  const code = S.pendingJoin;
  S.pendingJoin = null;
  joinRoom(code);
}

async function joinRoom(code, password) {
  const res = await emit('joinRoom', { roomId: code, password });
  if (res.ok) return;
  if (res.needPassword) askPassword(code, !!password);
  else setUrl(null);
}

function askPassword(code, wasWrong) {
  const inp = h('input', { type: 'password', maxlength: 32, placeholder: 'Oda şifresi', autocomplete: 'off' });
  const submit = () => {
    closeModal('pw');
    joinRoom(code, inp.value);
    return false;
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submit();
  });
  openModal({
    id: 'pw',
    title: '🔒 Şifreli oda',
    body: [h('p', `${code} kodlu oda şifreli. Şifreyi oda sahibinden alabilirsin.`), inp, h('p.error-text', wasWrong ? 'Şifre yanlış, tekrar dene.' : '')],
    actions: [
      { label: 'Vazgeç', onClick: () => setUrl(null) },
      { label: 'Katıl', cls: 'btn-primary', onClick: submit },
    ],
  });
}

function askName(force) {
  const inp = h('input', { maxlength: 16, placeholder: 'Örn. Ahmet', value: (S.me && S.me.name) || S.name || '' });
  const err = h('p.error-text');
  const save = () => {
    const v = inp.value.replace(/\s+/g, ' ').trim();
    if (v.length < 2) {
      err.textContent = 'En az 2 karakter yaz';
      return false;
    }
    S.name = v;
    store.set('name', v);
    renderName();
    if (!S.socket) {
      connect();
    } else {
      S.socket.auth.name = v;
      emit('setName', { name: v }).then((r) => {
        if (r.ok && S.me) {
          S.me.name = r.name;
          renderName();
        }
      });
    }
    return undefined;
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && save() !== false) closeModal('name');
  });
  openModal({
    id: 'name',
    title: force ? 'Hoş geldin! 👋' : 'İsmini değiştir',
    dismissible: !force,
    body: [h('p', 'Masada görünecek adını yaz:'), inp, err],
    actions: [{ label: force ? 'Devam' : 'Kaydet', cls: 'btn-primary', onClick: save }],
  });
}

// ------------------------------------------------------------ oda kur / ayarlar

function seg(options, value, onChange) {
  const btns = options.map(([v, label]) =>
    h('button', { type: 'button', on: { click: () => { set(v); onChange(v); } } }, label)
  );
  const el = h('div.seg', btns);
  function set(v) {
    options.forEach(([ov], i) => btns[i].classList.toggle('on', String(ov) === String(v)));
  }
  set(value);
  return { el, set };
}

function selectEl(options, value) {
  return h('select', options.map(([v, label]) => h('option', { value: v, selected: String(v) === String(value) }, label)));
}

function openRoomForm(existing) {
  const editing = !!existing;
  const last = store.get('lastSettings', {}) || {};
  const s = { mode: 'normal', players: 4, rounds: 12, minBid: 4, kozMaca: false, turnTime: 30, ...last, ...(existing || {}) };

  const nameInp = h('input', { maxlength: 28, value: defaultRoomName() });
  const pwInp = h('input', { maxlength: 32, placeholder: 'Boş bırakırsan herkes girebilir', autocomplete: 'off' });
  const privChk = h('input', { type: 'checkbox' });
  const kozChk = h('input', { type: 'checkbox', checked: !!s.kozMaca });
  const desc = h('p.muted');
  const minBidSel = h('select');
  const roundsSel = selectEl(
    [1, 3, 4, 5, 6, 8, 9, 10, 11, 12, 15, 16, 20].map((n) => [n, n === 1 ? '1 el (deneme)' : `${n} el`]),
    s.rounds
  );
  const timeSel = selectEl(
    [[0, 'Süresiz'], [15, '15 saniye'], [20, '20 saniye'], [30, '30 saniye'], [45, '45 saniye'], [60, '60 saniye'], [90, '90 saniye']],
    s.turnTime
  );
  const modeSeg = seg([['normal', 'Normal Batak'], ['gommeli', 'Gömmeli Batak']], s.mode, (v) => {
    s.mode = v;
    if (v === 'normal') s.players = 4;
    refresh();
  });
  const playersSeg = seg([[4, '4 kişi'], [3, '3 kişi']], s.players, (v) => {
    s.players = v;
    s.minBid = v === 3 ? 6 : 4;
    refresh();
  });
  const playersField = h('div.field', h('span', 'Oyuncu sayısı'), playersSeg.el);

  function refresh() {
    if (s.mode !== 'gommeli') s.players = 4;
    playersField.hidden = s.mode !== 'gommeli';
    modeSeg.set(s.mode);
    playersSeg.set(s.players);
    const handSize = s.mode === 'gommeli' ? 48 / s.players : 13;
    const opts = [];
    for (let i = 3; i <= Math.min(10, handSize - 2); i++) opts.push(i);
    if (!opts.includes(Number(s.minBid))) s.minBid = s.players === 3 ? 6 : 4;
    minBidSel.replaceChildren(...opts.map((v) => h('option', { value: v, selected: v === Number(s.minBid) }, String(v))));
    desc.textContent =
      s.mode === 'gommeli'
        ? `Herkese ${handSize} kart dağıtılır, 4 kart ortada kapalı kalır. İhaleyi alan önce kozu seçer, elinden 4 kart gömer; ortadaki 4 kart gömdükten sonra eline gelir.`
        : 'Herkese 13 kart dağıtılır. İhaleyi alan kozu seçer ve ilk kartı atar.';
  }
  minBidSel.addEventListener('change', () => (s.minBid = Number(minBidSel.value)));
  refresh();

  const submit = () => {
    const settings = {
      mode: s.mode,
      players: s.players,
      rounds: Number(roundsSel.value),
      minBid: Number(minBidSel.value),
      kozMaca: kozChk.checked,
      turnTime: Number(timeSel.value),
    };
    store.set('lastSettings', settings);
    if (editing) {
      emit('updateSettings', { settings }).then((r) => r.ok && toast('Ayarlar güncellendi', 'ok'));
    } else {
      emit('createRoom', { name: nameInp.value, password: pwInp.value, isPrivate: privChk.checked, settings });
    }
  };

  const body = [
    editing ? null : h('label.field', h('span', 'Oda adı'), nameInp),
    h('div.field', h('span', 'Oyun türü'), modeSeg.el),
    playersField,
    desc,
    h('div.field-row', h('label.field', h('span', 'El sayısı'), roundsSel), h('label.field', h('span', 'En düşük ihale'), minBidSel)),
    h('label.field', h('span', 'Hamle süresi (süre dolunca otomatik oynanır)'), timeSel),
    h('label.toggle', h('div', 'Koz Maça', h('small', 'Koz her zaman maça olur, ihaleyi alan koz seçmez')), kozChk),
    editing ? null : h('label.field', h('span', 'Şifre (isteğe bağlı)'), pwInp),
    editing ? null : h('label.toggle', h('div', 'Gizli oda', h('small', 'Lobide listelenmez, sadece kod/link ile girilir')), privChk),
  ];
  openModal({
    id: 'roomForm',
    title: editing ? 'Oda ayarları' : 'Yeni oda kur',
    body,
    actions: [{ label: 'Vazgeç' }, { label: editing ? 'Kaydet' : 'Odayı Kur', cls: 'btn-primary', onClick: submit }],
  });
}

// =====================================================================
// Oda durumu
// =====================================================================

function onState(st) {
  if (!st || !st.room) return;
  if (S.st && S.st.room.id === st.room.id && st.v < S.st.v) return; // eski paket
  const firstForRoom = !S.st || S.st.room.id !== st.room.id;
  if (firstForRoom) {
    resetRoomUi();
    if (S.pendingJoin === st.room.id) S.pendingJoin = null;
    if (!modalOpen('pw')) closeModal();
  }
  S.prev = firstForRoom ? null : S.st;
  S.st = st;
  setUrl(st.room.id);
  showRoom();
  renderRoom();

  if (S.pendingJoin && S.pendingJoin !== st.room.id && !modalOpen()) {
    const code = S.pendingJoin;
    S.pendingJoin = null;
    openModal({
      id: 'switch',
      title: 'Başka bir odadasın',
      body: h('p', `Şu an ${st.room.id} kodlu odadasın. ${code} odasına geçmek istiyor musun?`),
      actions: [{ label: 'Kal' }, { label: 'Geç', cls: 'btn-primary', onClick: () => joinRoom(code) }],
    });
  }
}

function resetRoomUi() {
  S.burySel.clear();
  S.touchSel = null;
  S.handKey = null;
  S.centerKey = null;
  S.lastTurnKey = null;
  S.shownRoundEnd = null;
  S.gameEndShown = false;
  S.unread = 0;
  S.trickEls = [];
  S.seatEls = [];
  S.timer = null;
  $('#trick').replaceChildren();
  $('#seats').replaceChildren();
  $('#center').replaceChildren();
  $('#hand').replaceChildren();
  updateChatBadge();
}

function leaveToLobby(text) {
  S.st = null;
  S.prev = null;
  resetRoomUi();
  closeModal();
  setChatOpen(false);
  setUrl(null);
  showLobby();
  if (text) toast(text, 'warn', 3500);
  if (S.socket && S.socket.connected) {
    S.socket.emit('listRooms', {}, (r) => {
      if (r && r.ok) {
        S.rooms = r.rooms;
        renderRooms();
      }
    });
  }
}

function seatName(i) {
  const s = S.st && S.st.room.seats[i];
  return s ? s.name : `Koltuk ${i + 1}`;
}

function posList(n) {
  return n === 3 ? ['bottom', 'tr', 'tl'] : ['bottom', 'right', 'top', 'left'];
}

function relPos(seat, st) {
  const n = st.room.seats.length;
  const base = st.me.seat == null ? 0 : st.me.seat;
  return posList(n)[(seat - base + n) % n];
}

function fmtDelta(d) {
  return d > 0 ? `+${d}` : String(d);
}

function renderRoom() {
  const st = S.st;
  if (!st) return;
  const handRects = captureHandRects();
  $('#table').classList.toggle('waiting', st.room.status === 'waiting');
  $('#view-room').classList.toggle('playing', st.room.status === 'playing');
  renderTopbar(st);
  renderSeats(st);
  renderTrick(st, handRects);
  renderCenter(st);
  renderHand(st);
  renderTimers(st);
  handleTransitions(st);
}

// ------------------------------------------------------------ üst çubuk

function renderTopbar(st) {
  $('#room-name').textContent = st.room.name;
  $('#room-code').textContent = st.room.id;
  const g = st.game;
  const s = st.room.settings;
  const badges = [h('span.badge.hide-xs', modeLabel(s) + (s.kozMaca ? ' · Koz Maça' : ''))];
  if (g && st.room.status === 'playing') {
    badges.push(h('span.badge', h('span.lbl', 'El'), h('b', `${g.round}/${g.totalRounds}`)));
    if (g.trump) {
      badges.push(h(`span.badge.trump${SUIT[g.trump].red ? '.red' : ''}`, h('span.lbl', 'Koz'), h('span.suit', SUIT[g.trump].sym)));
    }
    if (g.contract && g.bidder != null) {
      badges.push(
        h('span.badge', { title: 'İhale' }, h('span.lbl', 'İhale:'), h('span.ico', '🔨'), h('span.bn', seatName(g.bidder)), h('b', String(g.contract)))
      );
    } else if (g.phase === 'bidding' && g.highestBid) {
      badges.push(h('span.badge', { title: 'En yüksek ihale' }, h('span.lbl', 'İhale:'), h('span.ico', '🔨'), h('b', String(g.highestBid))));
    }
  }
  $('#badges').replaceChildren(...badges);
}

// ------------------------------------------------------------ koltuklar

function ensureSeatEls(n) {
  if (S.seatEls.length === n) return;
  const wrap = $('#seats');
  wrap.replaceChildren();
  S.seatEls = [];
  for (let i = 0; i < n; i++) {
    const E = {
      root: h('div.seat'),
      avatar: h('div.avatar'),
      name: h('div.seat-name'),
      sub: h('div.seat-sub'),
      actions: h('div.seat-actions'),
      bubble: h('div.bubble', { hidden: true }),
      chatBubble: h('div.bubble.chat', { hidden: true }),
      tbar: h('i.tbar', { hidden: true }, h('b')),
    };
    E.root.append(E.avatar, h('div.seat-info', E.name, E.sub), E.actions, E.bubble, E.chatBubble, E.tbar);
    wrap.append(E.root);
    S.seatEls.push(E);
  }
}

function fillAvatar(el, seat, i, g, room) {
  el.className = 'avatar';
  el.style.background = '';
  el.replaceChildren();
  if (!seat) {
    el.classList.add('none');
    el.textContent = '＋';
  } else if (seat.kind === 'bot') {
    el.classList.add('bot');
    el.textContent = '🤖';
  } else {
    el.textContent = initials(seat.name);
    el.style.background = SEAT_COLORS[i % SEAT_COLORS.length];
  }
  if (g && g.dealer === i && room.status === 'playing') el.append(h('span.dealer', { title: 'Dağıtan' }, 'D'));
  if (seat && seat.kind === 'human' && seat.id === room.hostId) el.append(h('span.host', { title: 'Oda sahibi' }, '👑'));
}

function miniBacks(count) {
  const k = Math.min(3, count);
  return h('span.mini-backs', { title: `${count} kart` }, Array.from({ length: k }, () => h('i')), ` ${count}`);
}

function renderSeats(st) {
  const g = st.game;
  const room = st.room;
  const n = room.seats.length;
  ensureSeatEls(n);
  $('#seats').hidden = room.status === 'waiting';
  if (room.status === 'waiting') return;
  const inRound = g && ['bidding', 'bury', 'trump', 'playing', 'trickEnd'].includes(g.phase);

  room.seats.forEach((seat, i) => {
    const E = S.seatEls[i];
    E.root.dataset.pos = relPos(i, st);
    E.root.className = 'seat';
    fillAvatar(E.avatar, seat, i, g, room);
    const isMe = seat && seat.kind === 'human' && seat.id === st.me.id;
    E.name.textContent = seat ? seat.name + (isMe ? ' (sen)' : '') : 'Boş koltuk';
    if (seat && seat.kind === 'human' && !seat.connected) E.root.classList.add('offline');

    const sub = [];
    if (seat && seat.kind === 'human' && !seat.connected) sub.push(h('span.pill', '📴 yok'));
    else if (seat && seat.kind === 'human' && seat.afk) sub.push(h('span.pill', { title: 'Hamle yapmıyor' }, '💤'));
    if (g) {
      const afterBid = g.contract > 0 && g.bidder != null;
      if (afterBid && (inRound || g.phase === 'roundEnd')) {
        if (i === g.bidder) {
          const done = g.tricksWon[i] >= g.contract;
          sub.push(h(`span.pill.${done ? 'made' : 'bidder'}`, { title: 'Alınan / ihale' }, `${g.tricksWon[i]}/${g.contract}`));
        } else {
          sub.push(h('span.pill', { title: 'Alınan el' }, `El ${g.tricksWon[i]}`));
        }
      }
      if (!isMe && inRound && g.handCounts[i] > 0) sub.push(miniBacks(g.handCounts[i]));
      sub.push(h('span.score', { title: 'Toplam puan' }, `${g.scores[i]} p`));
    }
    E.sub.replaceChildren(...sub);

    const acts = [];
    if (room.status === 'playing' && seat && seat.kind === 'bot' && st.me.seat == null) {
      acts.push(h('button.btn.btn-primary.btn-sm', { type: 'button', title: 'Botun yerine geç', on: { click: () => emit('sit', { seat: i }) } }, 'Otur'));
    }
    E.actions.replaceChildren(...acts);

    if (g && g.turn === i && ACTIVE.includes(g.phase)) E.root.classList.add('turn');

    let b = null;
    if (g && g.phase === 'bidding') {
      const v = g.bids[i];
      if (g.turn === i) b = isMe ? null : { text: '…', cls: 'thinking' };
      else if (v === 'pass') b = { text: 'Pas', cls: 'pass' };
      else if (v != null) b = { text: String(v), cls: '' };
    } else if (g && g.phase === 'bury' && g.turn === i && !isMe) {
      b = { text: 'gömüyor…', cls: 'thinking' };
    } else if (g && g.phase === 'trump' && g.turn === i && !isMe) {
      b = { text: 'koz seçiyor…', cls: 'thinking' };
    }
    E.bubble.hidden = !b || !E.chatBubble.hidden;
    if (b) {
      E.bubble.className = `bubble ${b.cls}`;
      E.bubble.textContent = b.text;
    }
  });
}

function showChatBubble(seat, text) {
  const E = S.seatEls[seat];
  if (!E || !S.st || S.st.room.status === 'waiting') return;
  E.chatBubble.textContent = text.length > 60 ? text.slice(0, 57) + '…' : text;
  E.chatBubble.hidden = false;
  E.bubble.hidden = true;
  clearTimeout(E.chatTimer);
  E.chatTimer = setTimeout(() => {
    E.chatBubble.hidden = true;
    if (S.st) renderSeats(S.st);
  }, 4000);
}

// ------------------------------------------------------------ masadaki el (trick)

function captureHandRects() {
  const r = {};
  for (const c of $$('#hand .card')) r[c.dataset.card] = c.getBoundingClientRect();
  return r;
}

function seatRect(seat) {
  const E = S.seatEls[seat];
  if (!E || $('#seats').hidden) return null;
  const r = E.avatar.getBoundingClientRect();
  return r.width ? r : null;
}

function flyIn(mover, from) {
  const to = mover.getBoundingClientRect();
  const dx = from.left + from.width / 2 - (to.left + to.width / 2);
  const dy = from.top + from.height / 2 - (to.top + to.height / 2);
  mover.animate(
    [
      { transform: `translate(${dx}px, ${dy}px) scale(0.85)`, opacity: 0.7 },
      { transform: 'none', opacity: 1 },
    ],
    { duration: 300, easing: 'cubic-bezier(.2,.8,.25,1)' }
  );
}

function collectOut(slot, winner) {
  const mover = slot.firstElementChild;
  const target = winner != null ? seatRect(winner) : null;
  if (!target || !mover) {
    slot.remove();
    return;
  }
  const from = mover.getBoundingClientRect();
  const dx = target.left + target.width / 2 - (from.left + from.width / 2);
  const dy = target.top + target.height / 2 - (from.top + from.height / 2);
  const anim = mover.animate(
    [
      { transform: 'none', opacity: 1 },
      { transform: `translate(${dx}px, ${dy}px) scale(0.3)`, opacity: 0 },
    ],
    { duration: 420, easing: 'ease-in', fill: 'forwards' }
  );
  anim.onfinish = () => slot.remove();
  setTimeout(() => slot.remove(), 900);
}

function renderTrick(st, handRects) {
  const box = $('#trick');
  const g = st.game;
  const cur = g && st.room.status === 'playing' ? g.trick : [];
  const curKey = cur.map((e) => e.card).join(',');
  const oldKey = S.trickEls.map((e) => e.card).join(',');
  if (curKey !== oldKey) {
    const continuation = S.trickEls.length < cur.length && S.trickEls.every((e, i) => cur[i].card === e.card);
    if (!continuation) {
      const lt = g && g.lastTrick;
      const sameAsLast =
        lt && lt.cards.length === S.trickEls.length && lt.cards.every((e, i) => S.trickEls[i] && e.card === S.trickEls[i].card);
      for (const e of S.trickEls) collectOut(e.el, sameAsLast ? lt.winner : null);
      S.trickEls = [];
    }
    for (let i = S.trickEls.length; i < cur.length; i++) {
      const e = cur[i];
      const o = SLOT[relPos(e.seat, st)];
      const card = cardEl(e.card);
      card.style.setProperty('--r', `${o.r}deg`);
      const mover = h('div.mover', card);
      const slot = h('div.slot', mover);
      slot.style.setProperty('--x', `calc(var(--tw) * ${o.x})`);
      slot.style.setProperty('--y', `calc(var(--th) * ${o.y})`);
      box.append(slot);
      if (S.prev) {
        const from = (e.seat === st.me.seat && handRects[e.card]) || seatRect(e.seat);
        if (from) flyIn(mover, from);
        sound.card();
      }
      S.trickEls.push({ ...e, el: slot });
    }
  }
  const winSeat = g && g.phase === 'trickEnd' ? g.trickWinner : null;
  for (const e of S.trickEls) e.el.classList.toggle('win', e.seat === winSeat);
}

// ------------------------------------------------------------ orta panel

function statusLine(...parts) {
  return h('div.status-line', ...parts);
}

function renderCenter(st) {
  const g = st.game;
  const room = st.room;
  const me = st.me.seat;
  const key = JSON.stringify([
    room.status,
    room.seats,
    room.settings,
    room.spectators.length,
    room.hostId,
    st.me,
    g && [g.phase, g.turn, g.highestBid, g.bidder, g.canPass, g.trick.length, g.trickNo, g.round, g.contract, g.bids],
  ]);
  if (key === S.centerKey) return;
  S.centerKey = key;
  let node = null;
  if (room.status === 'waiting') node = waitingPanel(st);
  else if (g.phase === 'bidding') node = g.turn === me ? bidPanel(st) : statusLine(`${seatName(g.turn)} ihale veriyor…`);
  else if (g.phase === 'bury') node = g.turn === me ? buryPanel(st) : statusLine(`${seatName(g.turn)} elinden ${g.kittySize} kart gömüyor…`);
  else if (g.phase === 'trump') node = g.turn === me ? trumpPanel(st) : statusLine(`${seatName(g.turn)} koz seçiyor…`);
  else if (g.phase === 'playing' && g.trick.length === 0 && g.trickNo === 0 && g.trump) {
    node = statusLine(h('span.suit', SUIT[g.trump].sym), ` Koz ${SUIT[g.trump].name} · ${g.turn === me ? 'İlk kartı sen at' : seatName(g.turn) + ' başlıyor'}`);
  }
  $('#center').replaceChildren(...(node ? [node] : []));
}

function seatRow(st, seat, i) {
  const room = st.room;
  const isHost = st.me.isHost;
  const isMe = seat && seat.kind === 'human' && seat.id === st.me.id;
  const avatar = h('div.avatar');
  fillAvatar(avatar, seat, i, null, room);
  let sub = 'Boş koltuk';
  if (seat && seat.kind === 'bot') sub = 'Bot';
  else if (seat) sub = seat.connected ? (seat.id === room.hostId ? 'Oda sahibi' : 'Hazır') : '📴 Bağlantı yok';
  const acts = [];
  if (!seat) {
    acts.push(h('button.btn.btn-sm', { type: 'button', on: { click: () => emit('sit', { seat: i }) } }, 'Otur'));
    if (isHost) acts.push(h('button.btn.btn-sm', { type: 'button', on: { click: () => emit('addBot', { seat: i }) } }, '+ Bot'));
  } else if (isHost && !isMe) {
    acts.push(h('button.btn.btn-sm.btn-danger', { type: 'button', title: 'Masadan çıkar', on: { click: () => confirmKick(i, seat) } }, '✕'));
  } else if (isMe) {
    acts.push(h('button.btn.btn-sm.btn-ghost', { type: 'button', title: 'Koltuktan kalk, izleyici ol', on: { click: () => emit('stand') } }, 'Kalk'));
  }
  return h(
    `div.seat-row${isMe ? '.me' : ''}`,
    h('span.sr-no', `${i + 1}`),
    avatar,
    h('div.sr-name', seat ? seat.name + (isMe ? ' (sen)' : '') : '—', h('small', sub)),
    h('div.sr-actions', acts)
  );
}

function waitingPanel(st) {
  const room = st.room;
  const s = room.settings;
  const g = st.game;
  const isHost = st.me.isHost;
  const n = room.seats.length;
  const filled = room.seats.filter(Boolean).length;
  const empty = n - filled;
  const finished = g && g.phase === 'gameEnd';

  const tags = h(
    'div.settings-sum',
    h('span.tag.gold', s.mode === 'gommeli' ? `Gömmeli Batak · ${s.players} kişi` : 'Normal Batak'),
    h('span.tag', `${s.rounds} el`),
    h('span.tag', `En az ihale ${s.minBid}`),
    s.kozMaca ? h('span.tag', 'Koz Maça') : null,
    h('span.tag', s.turnTime ? `Hamle ${s.turnTime} sn` : 'Süresiz'),
    room.hasPassword ? h('span.tag', '🔒 Şifreli') : null,
    room.isPrivate ? h('span.tag', 'Gizli oda') : null
  );
  const actions = [];
  if (isHost && empty) actions.push(h('button.btn', { type: 'button', on: { click: () => emit('fillBots') } }, `🤖 Boşlara bot ekle (${empty})`));
  if (isHost) actions.push(h('button.btn', { type: 'button', on: { click: () => openRoomForm(room.settings) } }, '⚙ Ayarlar'));
  actions.push(h('button.btn', { type: 'button', on: { click: invite } }, '🔗 Davet et'));
  if (finished) actions.push(h('button.btn', { type: 'button', on: { click: showScores } }, '📊 Son oyunun puanları'));

  const start = isHost
    ? h(
        'button.btn.btn-primary.btn-lg',
        { type: 'button', disabled: empty > 0, on: { click: () => emit('startGame') } },
        finished ? '▶ Yeni Oyun Başlat' : '▶ Oyunu Başlat'
      )
    : null;

  return h(
    'div.panel.waiting-panel',
    h('h3', finished ? 'Oyun bitti — yeni oyun?' : 'Masa hazırlanıyor'),
    h('p.muted', `${filled}/${n} koltuk dolu${room.spectators.length ? ` · ${room.spectators.length} izleyici` : ''} · Oda kodu: ${room.id}`),
    tags,
    h('div.seat-list', room.seats.map((seat, i) => seatRow(st, seat, i))),
    h('div.panel-actions', actions),
    start ? h('div.panel-actions', start) : h('p.muted', 'Oda sahibinin oyunu başlatması bekleniyor…'),
    isHost && empty ? h('p.muted', 'Başlatmak için tüm koltuklar dolmalı. Arkadaşlarına davet linkini gönder ya da bot ekle.') : null
  );
}

function bidPanel(st) {
  const g = st.game;
  const min = Math.max(g.minBid, g.highestBid + 1);
  const btns = [];
  if (g.canPass) btns.push(h('button.btn.pass', { type: 'button', on: { click: () => emit('bid', { value: 'pass' }) } }, 'Pas'));
  for (let v = min; v <= g.maxBid; v++) {
    btns.push(h('button.btn', { type: 'button', on: { click: () => emit('bid', { value: v }) } }, String(v)));
  }
  const others = st.room.seats
    .map((s, i) => (i === st.me.seat ? null : `${seatName(i)}: ${g.bids[i] === 'pass' ? 'Pas' : g.bids[i] ?? '—'}`))
    .filter(Boolean)
    .join(' · ');
  return h(
    'div.panel',
    h('h3', 'İhale sırası sende'),
    g.highestBid
      ? h('p', 'En yüksek ihale: ', h('b', String(g.highestBid)), ` (${seatName(g.bidder)})`)
      : h('p', g.canPass ? `Kaç el alabileceğini söyle (en az ${g.minBid}) ya da pas geç.` : 'Herkes pas geçti — ihaleyi almak zorundasın.'),
    h('div.bid-grid', btns),
    h('p.muted.bids-line', others)
  );
}

function trumpPanel(st) {
  const g = st.game;
  const counts = { S: 0, H: 0, C: 0, D: 0 };
  for (const c of g.hand || []) counts[suitOf(c)]++;
  return h(
    'div.panel',
    h('h3', 'Kozu seç'),
    h('p', `İhale ${g.contract} el. Kozu sen belirliyorsun.`),
    h(
      'div.trump-grid',
      SUITS.map((s) =>
        h(
          `button.trump-btn${SUIT[s].red ? '.red' : ''}`,
          { type: 'button', on: { click: () => emit('trump', { suit: s }) } },
          h('span.big', SUIT[s].sym),
          SUIT[s].name,
          h('small', `${counts[s]} kart`)
        )
      )
    )
  );
}

function buryPanel(st) {
  const g = st.game;
  const btn = h('button.btn.btn-primary#bury-btn', { type: 'button', on: { click: doBury } });
  const panel = h(
    'div.panel',
    h('h3', `Elinden gömeceğin ${g.kittySize} kartı seç`),
    h('p', `Koz: ${SUIT[g.trump].sym} ${SUIT[g.trump].name}. Gömdükten sonra ortadaki ${g.kittySize} kart eline gelecek. Gömülen kartlar oyuna girmez ve kimseye el sayılmaz.`),
    h('div.panel-actions', btn)
  );
  updateBuryBtn(btn, g);
  return panel;
}

function updateBuryBtn(btn = $('#bury-btn'), g = S.st && S.st.game) {
  if (!btn || !g) return;
  btn.textContent = `Seçilenleri Göm (${S.burySel.size}/${g.kittySize})`;
  btn.disabled = S.burySel.size !== g.kittySize;
}

async function doBury() {
  const g = S.st && S.st.game;
  if (!g || S.burySel.size !== g.kittySize) return;
  const r = await emit('bury', { cards: [...S.burySel] });
  if (r.ok) S.burySel.clear();
}

// ------------------------------------------------------------ el (kartlarım)

function renderHand(st) {
  const el = $('#hand');
  const g = st.game;
  const room = st.room;
  const hand = g && g.hand && room.status === 'playing' ? g.hand : [];
  const myTurn = !!g && st.me.seat != null && g.turn === st.me.seat && room.status === 'playing';
  const playing = myTurn && g.phase === 'playing';
  const burying = myTurn && g.phase === 'bury';

  if (!burying) S.burySel.clear();
  else for (const c of [...S.burySel]) if (!hand.includes(c)) S.burySel.delete(c);
  if (!playing || !hand.includes(S.touchSel)) S.touchSel = null;

  const legal = new Set(playing ? g.legal : []);
  // Gömmeli: gömdükten sonra yerden gelen kartlar ilk el boyunca YENİ işaretli görünür
  const showNew = !!g && g.kittyCards && g.bidder === st.me.seat && ['playing', 'trickEnd'].includes(g.phase) && g.trickNo === 0;
  const kitty = new Set(showNew ? g.kittyCards : []);
  el.classList.toggle('my-turn', playing);
  el.classList.toggle('selectable', burying);
  el.classList.toggle('no-hand', st.me.seat == null || room.status !== 'playing');

  const key = JSON.stringify([hand, [...legal], [...S.burySel], S.touchSel, playing, burying, g && g.trump, [...kitty]]);
  if (key === S.handKey) return;
  S.handKey = key;

  const cards = hand.map((c) => {
    const ce = cardEl(c);
    if (playing) ce.classList.add(legal.has(c) ? 'playable' : 'unplayable');
    if (S.burySel.has(c) || S.touchSel === c) ce.classList.add('selected');
    if (kitty.has(c)) ce.classList.add('new');
    if (g && g.trump && suitOf(c) === g.trump) ce.classList.add('is-trump');
    return ce;
  });
  el.replaceChildren(...cards);
  if (S.touchSel) el.append(h('div.hand-hint', 'Oynamak için tekrar dokun'));
  layoutHand();
}

function layoutHand() {
  const el = $('#hand');
  const cards = $$('.card', el);
  const n = cards.length;
  if (!n) {
    el.classList.remove('two-rows');
    return;
  }
  const W = el.clientWidth;
  const cw = cards[0].offsetWidth;
  const ch = cards[0].offsetHeight;
  const maxStep = cw * 0.66;
  let rows = 1;
  let perRow = n;
  let step = n > 1 ? Math.min(maxStep, (W - cw) / (n - 1)) : 0;
  if (n > 10 && step < cw * 0.34) {
    rows = 2;
    perRow = Math.ceil(n / 2);
    step = Math.min(maxStep, (W - cw) / Math.max(1, perRow - 1));
  }
  el.classList.toggle('two-rows', rows === 2);
  cards.forEach((c, i) => {
    const row = rows === 2 && i >= perRow ? 1 : 0;
    const idx = row ? i - perRow : i;
    const count = row ? n - perRow : perRow;
    const rowW = cw + step * (count - 1);
    c.style.left = `${Math.round((W - rowW) / 2 + idx * step)}px`;
    c.style.top = `${16 + Math.round(row * ch * 0.52)}px`;
    c.style.zIndex = String(i + 1);
  });
}

function onHandClick(e) {
  const ce = e.target.closest('.card');
  if (!ce) return;
  sound.unlock();
  const st = S.st;
  const g = st && st.game;
  if (!g || st.room.status !== 'playing') return;
  const card = ce.dataset.card;
  const myTurn = st.me.seat != null && g.turn === st.me.seat;

  if (myTurn && g.phase === 'bury') {
    if (S.burySel.has(card)) S.burySel.delete(card);
    else if (S.burySel.size >= g.kittySize) {
      toast(`En fazla ${g.kittySize} kart seçebilirsin`, 'warn', 1600);
      return;
    } else S.burySel.add(card);
    sound.click();
    renderHand(st);
    updateBuryBtn();
    return;
  }
  if (g.phase !== 'playing') return;
  if (!myTurn) {
    toast('Sıra sende değil', '', 1200);
    return;
  }
  if (!g.legal.includes(card)) {
    toast(illegalReason(card, g) || 'Bu kartı şu an oynayamazsın', 'warn');
    sound.bad();
    ce.classList.remove('shake');
    void ce.offsetWidth;
    ce.classList.add('shake');
    return;
  }
  if (isTouch && g.legal.length > 1 && S.touchSel !== card) {
    S.touchSel = card;
    sound.click();
    renderHand(st);
    return;
  }
  S.touchSel = null;
  emit('play', { card });
}

// ------------------------------------------------------------ zamanlayıcı çubukları

function renderTimers(st) {
  const t = st.timer;
  S.timer = t ? { ...t, until: performance.now() + t.remaining } : null;
  for (const E of S.seatEls) E.tbar.hidden = true;
  if (S.timer && S.timer.seat != null && S.timer.seat !== st.me.seat && S.seatEls[S.timer.seat] && st.room.status === 'playing') {
    S.seatEls[S.timer.seat].tbar.hidden = false;
  }
  const mine = !!S.timer && S.timer.seat != null && S.timer.seat === st.me.seat;
  let bar = $('#hand .my-turn-bar');
  if (mine && !bar) {
    bar = h('i.tbar.my-turn-bar', h('b'));
    $('#hand').append(bar);
  } else if (!mine && bar) bar.remove();
  tickTimers();
}

function tickTimers() {
  const t = S.timer;
  if (!t) return;
  const left = Math.max(0, t.until - performance.now());
  const frac = t.total ? Math.min(1, left / t.total) : 0;
  const bars = [];
  if (t.seat != null && S.seatEls[t.seat] && !S.seatEls[t.seat].tbar.hidden) bars.push(S.seatEls[t.seat].tbar);
  const mb = $('#hand .my-turn-bar');
  if (mb) bars.push(mb);
  for (const b of bars) {
    b.firstElementChild.style.transform = `scaleX(${frac})`;
    b.classList.toggle('low', left < 5000);
  }
  const cd = $('#round-countdown');
  if (cd && t.phase === 'roundEnd') cd.textContent = `Sonraki el ${Math.ceil(left / 1000)} sn içinde başlıyor…`;
}
setInterval(tickTimers, 200);

// ------------------------------------------------------------ geçişler: ses, modallar

let titleTimer = null;
function flashTitle(on) {
  if (on && document.hidden) {
    if (titleTimer) return;
    let t = false;
    titleTimer = setInterval(() => {
      t = !t;
      document.title = t ? '🔔 Sıra sende!' : 'Batak Online';
    }, 900);
  } else if (!on || !document.hidden) {
    clearInterval(titleTimer);
    titleTimer = null;
    document.title = 'Batak Online';
  }
}

function handleTransitions(st) {
  const g = st.game;
  const p = S.prev && S.prev.game;
  const me = st.me.seat;
  if (!g) {
    closeModal('roundEnd');
    closeModal('gameEnd');
    return;
  }

  const turnKey =
    me != null && g.turn === me && ACTIVE.includes(g.phase) && st.room.status === 'playing'
      ? `${g.round}:${g.phase}:${g.trickNo}:${g.trick.length}:${g.bids.join()}`
      : null;
  if (turnKey && turnKey !== S.lastTurnKey && S.prev) {
    sound.turn();
    if (navigator.vibrate) {
      try {
        navigator.vibrate(60);
      } catch {
        /* yoksay */
      }
    }
  }
  flashTitle(!!turnKey);
  S.lastTurnKey = turnKey;

  if (p && g.round === p.round) {
    if (p.phase === 'bidding' && g.phase !== 'bidding' && g.bidder != null) {
      toast(`${seatName(g.bidder)} ihaleyi ${g.contract} ile aldı`, 'ok');
    }
    if (!p.trump && g.trump) toast(`Koz: ${SUIT[g.trump].sym} ${SUIT[g.trump].name}`, 'ok');
    if (p.phase === 'bury' && g.phase !== 'bury' && g.bidder === me && g.kittyCards) {
      toast(`Yerden gelenler: ${g.kittyCards.map(cardText).join('  ')}`, 'ok', 4500);
    }
    if (p.phase === 'playing' && g.phase === 'trickEnd' && g.trickWinner === me && me != null) sound.win();
  }

  if (g.phase === 'roundEnd') {
    if (S.shownRoundEnd !== g.round) {
      S.shownRoundEnd = g.round;
      showRoundSummary(st);
    }
    const info = $('#ready-info');
    if (info) {
      const humans = st.room.seats.filter((s) => s && s.kind === 'human' && s.connected);
      info.textContent = `Hazır: ${humans.filter((s) => st.ready.includes(s.id)).length}/${humans.length}`;
    }
  } else {
    closeModal('roundEnd');
  }

  if (g.phase === 'gameEnd') {
    if (!S.gameEndShown) {
      S.gameEndShown = true;
      showGameEnd(st);
    }
  } else {
    S.gameEndShown = false;
    closeModal('gameEnd');
  }
}

function showRoundSummary(st) {
  const g = st.game;
  const last = g.history[g.history.length - 1];
  if (!last) return;
  const rows = st.room.seats.map((seat, i) =>
    h(
      `div.rs-row${i === last.bidder ? '.bidder' : ''}`,
      h('div.rs-name', seatName(i), h('small', i === last.bidder ? `İhale ${last.contract} · aldı ${last.tricks[i]}` : `aldı ${last.tricks[i]}`)),
      h(`div.rs-delta.${last.deltas[i] < 0 ? 'neg' : 'pos'}`, fmtDelta(last.deltas[i])),
      h('div.rs-total', `${last.totals[i]} p`)
    )
  );
  const bidderName = seatName(last.bidder);
  const verdict = h(
    `div.verdict.${last.made ? 'made' : 'sank'}`,
    last.made ? `✅ ${bidderName} ihaleyi tuttu!` : `❌ ${bidderName} battı! (−${last.contract})`
  );
  const buried =
    last.buried && last.buried.length
      ? h('div', h('p.muted', 'Gömülen kartlar:'), h('div.mini-cards', last.buried.map((c) => cardEl(c))))
      : null;
  const actions =
    st.me.seat != null
      ? [
          {
            label: 'Hazırım',
            cls: 'btn-primary',
            close: false,
            onClick: (e) => {
              e.currentTarget.disabled = true;
              e.currentTarget.textContent = 'Diğerleri bekleniyor…';
              emit('readyNext');
            },
          },
        ]
      : [];
  if (last.made && last.bidder === st.me.seat) sound.win();
  openModal({
    id: 'roundEnd',
    title: `${last.round}. el bitti · Koz ${SUIT[last.trump].sym}`,
    body: [verdict, h('div.round-sum', rows), buried, h('p.muted#round-countdown', ''), h('p.muted#ready-info', '')],
    actions,
  });
}

function showGameEnd(st) {
  const g = st.game;
  const medals = ['🥇', '🥈', '🥉'];
  const rows = (g.standings || []).map((s) =>
    h(
      `div.rs-row${s.seat === st.me.seat ? '.bidder' : ''}`,
      h('span.medal', s.rank <= 3 ? medals[s.rank - 1] : `${s.rank}.`),
      h('div.rs-name', seatName(s.seat)),
      h(`div.rs-delta.${s.score < 0 ? 'neg' : 'pos'}`, `${s.score} p`)
    )
  );
  const mine = (g.standings || []).find((s) => s.seat === st.me.seat);
  const iWon = !!mine && mine.rank === 1;
  if (iWon) sound.fanfare();
  const actions = [{ label: '📊 Puan tablosu', onClick: () => setTimeout(showScores, 0) }];
  if (st.me.isHost) {
    actions.push({ label: '▶ Tekrar Oyna', cls: 'btn-primary', onClick: () => emit('startGame') });
  } else {
    actions.push({ label: 'Tamam', cls: 'btn-primary' });
  }
  const last = g.history[g.history.length - 1];
  const lastLine = last
    ? h(
        `p.verdict.${last.made ? 'made' : 'sank'}`,
        `Son el: ${seatName(last.bidder)} ${last.contract} ihalesini ${last.made ? `tuttu (${fmtDelta(last.deltas[last.bidder])})` : `tutturamadı (−${last.contract})`}`
      )
    : null;
  openModal({
    id: 'gameEnd',
    title: iWon ? '🏆 Tebrikler, kazandın!' : '🏁 Oyun bitti',
    body: [lastLine, h('div.podium', rows), st.me.isHost ? null : h('p.muted', 'Oda sahibi yeni oyunu başlatabilir.')],
    actions,
  });
}

function showScores() {
  const st = S.st;
  const g = st && st.game;
  if (!g || !g.history.length) {
    toast('Henüz tamamlanan el yok');
    return;
  }
  const head = h('tr', h('th', 'El'), st.room.seats.map((_, i) => h('th.pl', seatName(i))));
  const rows = g.history.map((hh) =>
    h(
      'tr',
      h('td', `${hh.round} `, h('span', { title: SUIT[hh.trump].name }, SUIT[hh.trump].sym)),
      hh.deltas.map((d, i) => {
        const td = h(`td.${d < 0 ? 'neg' : 'pos'}${i === hh.bidder ? '.bid' : ''}`, fmtDelta(d));
        if (i === hh.bidder) td.dataset.bid = `İ${hh.contract}`;
        return td;
      })
    )
  );
  const foot = h('tr', h('td', 'Toplam'), g.scores.map((s) => h('td', String(s))));
  openModal({
    id: 'scores',
    title: 'Puan Tablosu',
    wide: true,
    body: [
      h('div', { style: { overflowX: 'auto' } }, h('table.scores', h('thead', head), h('tbody', rows), h('tfoot', foot))),
      h('p.muted', 'Köşesinde "İ" yazan hücre o elde ihaleyi alan oyuncuyu ve ihale miktarını gösterir.'),
    ],
  });
}

function showLastTrick() {
  const g = S.st && S.st.game;
  if (!g || !g.lastTrick) {
    toast('Bu elde henüz tamamlanan el yok');
    return;
  }
  const lt = g.lastTrick;
  openModal({
    id: 'last',
    title: 'Son el',
    body: h(
      'div.last-trick',
      lt.cards.map((e) =>
        h(`figure${e.seat === lt.winner ? '.win' : ''}`, cardEl(e.card), h('figcaption', (e.seat === lt.winner ? '👑 ' : '') + seatName(e.seat)))
      )
    ),
  });
}

function showRules() {
  const li = (t) => h('li', t);
  openModal({
    id: 'rules',
    title: '📖 Kurallar',
    wide: true,
    body: h(
      'div.rules',
      h('h3', 'Genel'),
      h(
        'ul',
        li('52 kartlık deste. Büyükten küçüğe: A, K, Q, J, 10 … 2.'),
        li('Oyun sağa doğru (saat yönünün tersine) döner. Dağıtıcı her el bir sağa kayar.'),
        li('İhale dağıtanın sağındaki oyuncudan başlar. Herkes daha yüksek bir sayı söyler ya da pas der; pas diyen o elde ihaleye tekrar giremez.'),
        li('Herkes pas derse son oyuncu en düşük ihaleyi almak zorundadır.'),
        li('İhaleyi alan kozu seçer ve ilk kartı o atar. Eli en büyük kartı (ya da en büyük kozu) atan alır ve sonraki eli o açar.')
      ),
      h('h3', 'Kart atma zorunlulukları'),
      h(
        'ul',
        li('Yerdeki renge uymak zorunludur.'),
        li('Yerdeki en büyük karttan daha büyüğün varsa onu atmak zorundasın (el kozla kesilmişse renge uyman yeterli).'),
        li('O renk elinde yoksa koz atmak zorundasın; yerde koz varsa ve daha büyük kozun varsa büyük koz atarsın.'),
        li('Koz da yoksa istediğin kartı atabilirsin.'),
        li('Koz kırılmadan (biri kozla kesmeden) kozla el açılamaz; elinde sadece koz kaldıysa açabilirsin.')
      ),
      h('h3', 'Puanlama'),
      h(
        'ul',
        li('İhaleyi alan, söylediği kadar ya da daha fazla el alırsa aldığı el sayısı kadar puan kazanır.'),
        li('Söylediği kadar alamazsa ihale miktarı kadar puan kaybeder (batar).'),
        li('Diğer oyuncular aldıkları el kadar puan alır.'),
        li('Belirlenen el sayısı sonunda en çok puanı olan kazanır.')
      ),
      h('h3', 'Normal (İhaleli) Batak'),
      h('ul', li('4 kişi, herkese 13 kart.')),
      h('h3', 'Gömmeli Batak'),
      h(
        'ul',
        li('4 kişiyle herkese 12 kart, 3 kişiyle 16 kart dağıtılır; 4 kart ortaya kapalı konur.'),
        li('İhaleyi alan önce kozu seçer, sonra elinden istediği 4 kartı gömer (ortadakileri görmeden).'),
        li('Gömdükten sonra ortadaki 4 kart eline gelir ve oyuna o başlar.'),
        li('Gömülen kartlar oyuna girmez, kimseye el sayılmaz. El sonunda herkese gösterilir.')
      ),
      h('h3', 'Seçenekler'),
      h(
        'ul',
        li('Koz Maça: koz her zaman maçadır, ihaleyi alan koz seçmez.'),
        li('Hamle süresi: süre dolarsa senin yerine otomatik hamle yapılır (ihalede otomatik pas).'),
        li('Bağlantısı kopan oyuncu geri gelene kadar yerine otomatik oynanır; oyundan çıkan oyuncunun yerine bot geçer. İzleyiciler bot koltuklarına oturabilir.')
      )
    ),
  });
}

function confirmKick(i, seat) {
  if (seat.kind === 'bot') {
    emit('kick', { seat: i });
    return;
  }
  openModal({
    id: 'kick',
    title: 'Oyuncu çıkarılsın mı?',
    body: h('p', `${seat.name} odadan çıkarılacak.`),
    actions: [{ label: 'Vazgeç' }, { label: 'Çıkar', cls: 'btn-danger', onClick: () => emit('kick', { seat: i }) }],
  });
}

async function invite() {
  if (!S.st) return;
  const url = `${location.origin}/oda/${S.st.room.id}`;
  if (navigator.share && isTouch) {
    try {
      await navigator.share({ title: 'Batak Online', text: `Batak masama gel! Oda kodu: ${S.st.room.id}`, url });
      return;
    } catch {
      /* iptal edildi, kopyalamayı dene */
    }
  }
  if (await copyText(url)) {
    toast('Davet linki kopyalandı ✓', 'ok');
    return;
  }
  openModal({
    id: 'invite',
    title: 'Davet linki',
    body: [
      h('p', 'Bu linki arkadaşlarına gönder:'),
      h('input', { value: url, readonly: true, on: { focus: (e) => e.target.select() } }),
      h('p.muted', `Ya da oda kodunu söyle: ${S.st.room.id}`),
    ],
  });
}

// =====================================================================
// Sohbet
// =====================================================================

function fmtTime(t) {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function msgEl(m) {
  if (m.system) return h('div.msg.system', m.text);
  const mine = S.me && m.fromId === S.me.id;
  return h(`div.msg${mine ? '.mine' : ''}`, h('b', m.from), ': ', m.text, h('span.time', fmtTime(m.t)));
}

function renderChat() {
  const list = $('#chat-list');
  list.replaceChildren(...S.chat.map(msgEl));
  list.scrollTop = list.scrollHeight;
}

function onChat(m) {
  if (!m) return;
  S.chat.push(m);
  if (S.chat.length > 150) S.chat.shift();
  const list = $('#chat-list');
  const atBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 40;
  list.append(msgEl(m));
  if (list.children.length > 150) list.firstChild.remove();
  if (atBottom) list.scrollTop = list.scrollHeight;
  if (!m.system) {
    const mine = S.me && m.fromId === S.me.id;
    if (!S.chatOpen && !mine) {
      S.unread++;
      updateChatBadge();
      sound.chat();
    }
    if (m.seat != null) showChatBubble(m.seat, m.text);
  }
}

function updateChatBadge() {
  const b = $('#chat-badge');
  b.hidden = S.unread === 0;
  b.textContent = S.unread > 9 ? '9+' : String(S.unread);
}

function setChatOpen(open) {
  S.chatOpen = open;
  $('#chat-panel').classList.toggle('open', open);
  $('#chat-panel').setAttribute('aria-hidden', open ? 'false' : 'true');
  if (open) {
    S.unread = 0;
    updateChatBadge();
    const list = $('#chat-list');
    list.scrollTop = list.scrollHeight;
    if (!isTouch) setTimeout(() => $('#chat-input').focus(), 50);
  }
}

function sendChat(text) {
  const t = String(text || '').trim();
  if (!t) return;
  emit('chat', { text: t });
}

// =====================================================================
// Başlangıç
// =====================================================================

function bindStatic() {
  $('#btn-name').addEventListener('click', () => askName(false));
  $('#btn-create').addEventListener('click', () => openRoomForm(null));
  $('#btn-refresh').addEventListener('click', () =>
    S.socket &&
    S.socket.emit('listRooms', {}, (r) => {
      if (r && r.ok) {
        S.rooms = r.rooms;
        renderRooms();
        toast('Liste yenilendi', '', 1200);
      }
    })
  );
  $('#form-code').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('#inp-code').value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,8}$/.test(code)) {
      toast('Geçerli bir oda kodu yaz (5 karakter)', 'warn');
      return;
    }
    joinRoom(code);
  });
  $('#btn-leave').addEventListener('click', () => {
    const st = S.st;
    if (st && st.room.status === 'playing' && st.me.seat != null) {
      openModal({
        id: 'leave',
        title: 'Oyundan çıkılsın mı?',
        body: h('p', 'Oyun devam ediyor. Çıkarsan yerine bot oynayacak.'),
        actions: [{ label: 'Vazgeç' }, { label: 'Çık', cls: 'btn-danger', onClick: () => emit('leaveRoom') }],
      });
    } else {
      emit('leaveRoom');
    }
  });
  $('#btn-invite').addEventListener('click', invite);
  $('#btn-invite2').addEventListener('click', invite);
  $('#btn-sound').addEventListener('click', () => {
    const m = sound.toggle();
    $('#btn-sound').textContent = m ? '🔇' : '🔊';
    toast(m ? 'Ses kapalı' : 'Ses açık', '', 1000);
  });
  $('#btn-sound').textContent = sound.muted ? '🔇' : '🔊';
  $('#btn-chat').addEventListener('click', () => setChatOpen(!S.chatOpen));
  $('#btn-chat-close').addEventListener('click', () => setChatOpen(false));
  $('#chat-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const inp = $('#chat-input');
    sendChat(inp.value);
    inp.value = '';
  });
  $('#quick').replaceChildren(...QUICK.map((q) => h('button', { type: 'button', on: { click: () => sendChat(q) } }, q)));
  $('#hand').addEventListener('click', onHandClick);

  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-action]');
    if (!a) return;
    const act = a.dataset.action;
    if (act === 'rules') showRules();
    else if (act === 'scores') showScores();
    else if (act === 'lastTrick') showLastTrick();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (modalOpen() && modalDismissible()) closeModal();
    else if (S.chatOpen) setChatOpen(false);
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) flashTitle(false);
  });
  document.addEventListener('pointerdown', () => sound.unlock(), { once: true });

  let resizeRaf = 0;
  window.addEventListener('resize', () => {
    cancelAnimationFrame(resizeRaf);
    resizeRaf = requestAnimationFrame(() => {
      layoutHand();
    });
  });
}

function init() {
  bindStatic();
  renderName();
  renderRooms();
  showLobby();
  if (!S.name) askName(true);
  else connect();
}

init();
