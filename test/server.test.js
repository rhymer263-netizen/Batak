'use strict';

/**
 * Gerçek sunucu + socket.io istemcileriyle uçtan uca senaryolar.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioc } = require('socket.io-client');
const { createApp } = require('../server/app');

const FAST = {
  trickPause: 5,
  roundPause: 40,
  botDelay: [3, 8],
  disconnectGrace: 150,
  longDisconnect: 400,
  autoAfterLong: 20,
};

function startServer() {
  const ctx = createApp({ timing: FAST, rateLimit: 1e9 });
  return new Promise((resolve) => {
    ctx.server.listen(0, '127.0.0.1', () => {
      ctx.port = ctx.server.address().port;
      resolve(ctx);
    });
  });
}

function stopServer(ctx) {
  ctx.lobby.close();
  ctx.io.close();
  return new Promise((r) => ctx.server.close(() => r()));
}

function connect(port, auth) {
  return new Promise((resolve, reject) => {
    const s = ioc(`http://127.0.0.1:${port}`, { auth, transports: ['websocket'], forceNew: true, reconnection: false });
    s.state = null;
    s.rooms = [];
    s.chat = [];
    s.on('state', (st) => {
      if (!s.state || st.v >= s.state.v || st.room.id !== s.state.room.id) s.state = st;
    });
    s.on('rooms', (r) => (s.rooms = r));
    s.on('chat', (m) => s.chat.push(m));
    s.on('left', () => (s.state = null));
    s.once('welcome', (w) => {
      s.welcome = w;
      resolve(s);
    });
    s.on('connect_error', reject);
  });
}

const call = (s, ev, data = {}) => new Promise((res) => s.emit(ev, data, res));

function waitFor(s, pred, ms = 8000) {
  return new Promise((resolve, reject) => {
    const check = () => {
      try {
        if (pred(s.state, s)) {
          cleanup();
          resolve(s.state);
        }
      } catch {
        /* yoksay */
      }
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error('Bekleme zaman aşımı. Son durum: ' + JSON.stringify(s.state && s.state.game && s.state.game.phase)));
    }, ms);
    const cleanup = () => {
      clearTimeout(timer);
      s.off('state', check);
    };
    s.on('state', check);
    check();
  });
}

/** İstemci sırası gelince geçerli bir hamle yapar */
function autoplay(s, { bidAggressive = false, bidUpTo = 0 } = {}) {
  const onState = (st) => {
    if (!st) return;
    const g = st.game;
    if (!g || st.room.status !== 'playing' || st.me.seat === null) return;
    if (g.phase === 'roundEnd' && !st.ready.includes(st.me.id) && s._readyFor !== g.round) {
      s._readyFor = g.round;
      s.emit('readyNext', {}, () => {});
      return;
    }
    if (g.turn !== st.me.seat) return;
    const key = `${g.round}:${g.phase}:${g.trickNo}:${g.trick.length}:${g.bids.join(',')}`;
    if (s._acted === key) return;
    s._acted = key;
    setImmediate(() => {
      const ack = (r) => {
        if (!r.ok) s.lastError = r.error;
      };
      if (g.phase === 'bidding') {
        const v = Math.max(g.minBid, g.highestBid + 1);
        const doBid = !g.canPass || (bidAggressive && v <= g.minBid + 1) || v <= bidUpTo;
        s.emit('bid', { value: doBid ? v : 'pass' }, ack);
      } else if (g.phase === 'bury') {
        s.emit('bury', { cards: g.hand.slice(-g.kittySize) }, ack);
      } else if (g.phase === 'trump') {
        s.emit('trump', { suit: 'D' }, ack);
      } else if (g.phase === 'playing') {
        s.emit('play', { card: g.legal[0] }, ack);
      }
    });
  };
  s.on('state', onState);
  onState(s.state); // kayıt anında sıra bizdeyse hemen oyna
}

test('oda kurma, şifre, bot ekleme, tam oyun ve sohbet', async () => {
  const ctx = await startServer();
  const a = await connect(ctx.port, { token: 'tokenA_1234567890abcdef', name: 'Ahmet' });
  const b = await connect(ctx.port, { token: 'tokenB_1234567890abcdef', name: 'Banu' });
  try {
    const created = await call(a, 'createRoom', {
      name: 'Test Masası',
      password: 'gizli',
      settings: { mode: 'normal', rounds: 2, turnTime: 0, minBid: 4 },
    });
    assert.equal(created.ok, true);
    const code = created.roomId;
    assert.match(code, /^[A-Z2-9]{5}$/);
    await waitFor(a, (st) => st && st.room.id === code);
    assert.equal(a.state.me.seat, 0);
    assert.equal(a.state.me.isHost, true);

    // lobi listesinde görünür
    const list = await call(b, 'listRooms');
    assert.ok(list.rooms.some((r) => r.id === code && r.hasPassword));

    // şifre kontrolü
    const noPw = await call(b, 'joinRoom', { roomId: code });
    assert.equal(noPw.ok, false);
    assert.equal(noPw.needPassword, true);
    const wrong = await call(b, 'joinRoom', { roomId: code, password: 'yanlis' });
    assert.equal(wrong.ok, false);
    const ok = await call(b, 'joinRoom', { roomId: code.toLowerCase(), password: 'gizli' });
    assert.equal(ok.ok, true);
    await waitFor(b, (st) => st && st.me.seat === 1);

    // sadece oda sahibi bot ekleyebilir / başlatabilir
    assert.equal((await call(b, 'addBot', { seat: 2 })).ok, false);
    assert.equal((await call(a, 'startGame')).ok, false); // boş koltuk var
    assert.equal((await call(a, 'fillBots')).ok, true);
    await waitFor(a, (st) => st.room.seats.every(Boolean));
    assert.equal(a.state.room.seats[2].kind, 'bot');

    // sohbet
    assert.equal((await call(b, 'chat', { text: '  Merhaba <b>herkes</b>  ' })).ok, true);
    await waitFor(a, (_st, s) => s.chat.some((m) => m.text === 'Merhaba <b>herkes</b>' && m.from === 'Banu'));

    autoplay(a, { bidAggressive: true });
    autoplay(b);
    assert.equal((await call(a, 'startGame')).ok, true);
    await waitFor(a, (st) => st.game && st.game.phase === 'gameEnd', 20000);
    const g = a.state.game;
    assert.equal(g.history.length, 2);
    assert.equal(a.state.room.status, 'waiting');
    assert.equal(g.standings.length, 4);
    for (const h of g.history) assert.equal(h.tricks.reduce((x, y) => x + y, 0), 13);
    assert.equal(a.lastError, undefined);
    assert.equal(b.lastError, undefined);

    // tekrar oyna
    assert.equal((await call(a, 'startGame')).ok, true);
    await waitFor(a, (st) => st.game && st.game.round === 1 && st.room.status === 'playing');
  } finally {
    a.close();
    b.close();
    await stopServer(ctx);
  }
});

test('gömmeli 3 kişi: gömme ve görünürlük', async () => {
  const ctx = await startServer();
  const a = await connect(ctx.port, { token: 'tokenC_1234567890abcdef', name: 'Cem' });
  try {
    const created = await call(a, 'createRoom', {
      settings: { mode: 'gommeli', players: 3, rounds: 3, turnTime: 0 },
    });
    assert.equal(created.ok, true);
    await waitFor(a, (st) => st && st.room.seats.length === 3);
    assert.equal(a.state.room.settings.minBid, 6);
    await call(a, 'fillBots');
    // Cem her zaman ihale alır -> gömme yapmak zorunda
    let sawBury = false;
    a.on('state', (st) => {
      const g = st.game;
      if (g && g.phase === 'bury' && g.bidder === st.me.seat) {
        sawBury = true;
        assert.equal(g.hand.length, 16);
        assert.ok(g.trump, 'koz gömmeden önce seçilmiş olmalı');
        assert.equal(g.kittyCards, null);
      }
      if (g && st.me.seat !== null && g.phase === 'playing') {
        assert.ok(g.hand.length <= 16);
      }
    });
    autoplay(a, { bidUpTo: 16 });
    assert.equal((await call(a, 'startGame')).ok, true);
    await waitFor(a, (st) => st.game && st.game.phase === 'gameEnd', 20000);
    const g = a.state.game;
    assert.equal(g.history.length, 3);
    assert.ok(g.history.every((h) => h.bidder === 0));
    for (const h of g.history) {
      assert.equal(h.tricks.reduce((x, y) => x + y, 0), 16);
      assert.equal(h.buried.length, 4);
    }
    assert.ok(sawBury, 'insan oyuncu en az bir kez gömme yapmalı');
  } finally {
    a.close();
    await stopServer(ctx);
  }
});

test('yeniden bağlanma koltuğu korur, ayrılınca yerine bot geçer', async () => {
  const ctx = await startServer();
  const tokenB = 'tokenE_1234567890abcdef';
  const a = await connect(ctx.port, { token: 'tokenD_1234567890abcdef', name: 'Deniz' });
  let b = await connect(ctx.port, { token: tokenB, name: 'Ege' });
  try {
    const { roomId } = await call(a, 'createRoom', { settings: { rounds: 3, turnTime: 0 } });
    assert.equal((await call(b, 'joinRoom', { roomId })).ok, true);
    await call(a, 'fillBots');
    autoplay(a);
    await call(a, 'startGame');
    await waitFor(b, (st) => st && st.game && st.game.phase === 'bidding');
    const handBefore = b.state.game.hand.slice();
    assert.equal(handBefore.length, 13);

    // B kopar -> A'nın ekranında bağlantı yok görünür
    b.close();
    await waitFor(a, (st) => st.room.seats[1].connected === false);
    // B yokken oyun devam eder (otomatik hamle)
    await waitFor(a, (st) => st.game.round >= 1 && st.game.phase === 'playing', 10000);

    b = await connect(ctx.port, { token: tokenB, name: 'Ege' });
    await waitFor(b, (st) => st && st.room.id === roomId && st.me.seat === 1);
    assert.ok(Array.isArray(b.state.game.hand));
    await waitFor(a, (st) => st.room.seats[1].connected === true);

    // B oyundan çıkar -> yerine bot
    await call(b, 'leaveRoom');
    await waitFor(a, (st) => st.room.seats[1].kind === 'bot');
    // B geri gelip bot koltuğunu devralabilir
    assert.equal((await call(b, 'joinRoom', { roomId })).ok, true);
    await waitFor(b, (st) => st && st.me.seat === null);
    assert.equal((await call(b, 'sit', { seat: 1 })).ok, true);
    await waitFor(b, (st) => st.me.seat === 1 && Array.isArray(st.game.hand));
    autoplay(b);
    await waitFor(a, (st) => st.game && st.game.phase === 'gameEnd', 20000);
  } finally {
    a.close();
    b.close();
    await stopServer(ctx);
  }
});

test('oda sahibi ayarları değiştirir, oyuncu atabilir; son kişi çıkınca oda kapanır', async () => {
  const ctx = await startServer();
  const a = await connect(ctx.port, { token: 'tokenF_1234567890abcdef', name: 'Fatma' });
  const b = await connect(ctx.port, { token: 'tokenG_1234567890abcdef', name: 'Gül' });
  try {
    const { roomId } = await call(a, 'createRoom', { isPrivate: true, settings: { mode: 'normal' } });
    // gizli oda listede yok
    const list = await call(b, 'listRooms');
    assert.ok(!list.rooms.some((r) => r.id === roomId));
    await call(b, 'joinRoom', { roomId });
    await waitFor(a, (st) => st.room.seats[1] && st.room.seats[1].name === 'Gül');

    assert.equal((await call(b, 'updateSettings', { settings: { mode: 'gommeli' } })).ok, false);
    assert.equal((await call(a, 'updateSettings', { settings: { mode: 'gommeli', players: 3, rounds: 5 } })).ok, true);
    await waitFor(a, (st) => st.room.seats.length === 3 && st.room.settings.mode === 'gommeli');

    const leftMsg = new Promise((r) => b.once('left', (d) => r(d.text || '')));
    assert.equal((await call(a, 'kick', { seat: 1 })).ok, true);
    await waitFor(a, (st) => st.room.seats[1] === null);
    assert.match(await leftMsg, /çıkardı/);

    await call(a, 'leaveRoom');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(ctx.lobby.rooms.has(roomId), false);
  } finally {
    a.close();
    b.close();
    await stopServer(ctx);
  }
});

test('geçersiz girdiler sunucuyu çökertmez', async () => {
  const ctx = await startServer();
  const a = await connect(ctx.port, { token: 'bad token!!', name: '<script>x</script>'.repeat(5) });
  try {
    assert.ok(a.welcome.token, 'geçersiz token yerine yenisi verilmeli');
    assert.ok(a.welcome.name.length <= 16);
    for (const ev of ['bid', 'play', 'bury', 'trump', 'sit', 'kick', 'chat', 'startGame']) {
      const r = await call(a, ev, { value: 'x', card: { evil: true }, cards: 'abc', seat: -5 });
      assert.equal(r.ok, false);
    }
    const { roomId } = await call(a, 'createRoom', { name: 'x'.repeat(500), settings: { mode: 'hack', rounds: 9999, minBid: -3 } });
    await waitFor(a, (st) => st && st.room.id === roomId);
    assert.ok(a.state.room.name.length <= 28);
    assert.equal(a.state.room.settings.mode, 'normal');
    assert.equal(a.state.room.settings.rounds, 30);
    assert.equal(a.state.room.settings.minBid, 2);
    await call(a, 'fillBots');
    await call(a, 'startGame');
    const bad = await call(a, 'play', { card: '__proto__' });
    assert.equal(bad.ok, false);
    const bad2 = await call(a, 'bury', { cards: [1, 2, 3, 4] });
    assert.equal(bad2.ok, false);
    const res = await fetchJson(`http://127.0.0.1:${ctx.port}/saglik`);
    assert.equal(res.ok, true);
  } finally {
    a.close();
    await stopServer(ctx);
  }
});

async function fetchJson(url) {
  const r = await fetch(url);
  return r.json();
}
