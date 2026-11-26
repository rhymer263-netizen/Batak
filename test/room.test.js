'use strict';

/**
 * Room zamanlayıcı mantığı: sahte saatle (mock timers) süre aşımı ve AFK davranışı.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const { Room } = require('../server/room');

function setup(t, settings) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const emitted = [];
  const lobby = {
    players: new Map(),
    timing: { botDelay: [10, 20], trickPause: 10, roundPause: 50 },
    roomsChanged() {},
    destroyRoom() {},
    cleanText: (s) => String(s || '').trim(),
  };
  const player = { id: 'p1', name: 'Ali', sockets: new Set([{ emit: (ev, d) => emitted.push([ev, d]) }]), roomId: null };
  lobby.players.set(player.id, player);
  const room = new Room(lobby, { id: 'ODA01', name: 'Test', settings, hostId: player.id });
  room.join(player, '');
  room.fillBots(player);
  room.start(player);
  return { room, player, emitted, tick: (ms) => t.mock.timers.tick(ms) };
}

function untilMyTurn(room, tick) {
  for (let i = 0; i < 20000; i++) {
    const g = room.game;
    if (g.turn === 0 && ['bidding', 'playing'].includes(g.phase)) return;
    tick(25);
  }
  throw new Error('sıra hiç gelmedi');
}

test('süre dolunca otomatik oynanır; 2 kez üst üste dolunca bekleme kısalır', (t) => {
  const { room, player, emitted, tick } = setup(t, { mode: 'normal', rounds: 3, turnTime: 15 });

  untilMyTurn(room, tick);
  assert.equal(room.timerInfo.total, 15000);
  const v1 = room.version;
  tick(15000);
  assert.ok(room.version > v1, 'süre dolunca hamle yapılmalı');
  assert.equal(room.afk.get(player.id), 1);

  untilMyTurn(room, tick);
  assert.equal(room.timerInfo.total, 15000);
  tick(15000);
  assert.equal(room.afk.get(player.id), 2);
  assert.equal(room.publicInfo().seats[0].afk, true);

  untilMyTurn(room, tick);
  assert.equal(room.timerInfo.total, 3000, 'AFK oyuncu için bekleme kısalmalı');

  // Oyuncu kendisi hamle yapınca AFK durumu sıfırlanır
  const g = room.game;
  if (g.phase === 'bidding') room.action(player, 'bid', { value: g.canPass(0) ? 'pass' : g.minBid });
  else room.action(player, 'play', { card: g.legalFor(0)[0] });
  assert.equal(room.afk.has(player.id), false);
  untilMyTurn(room, tick);
  assert.equal(room.timerInfo.total, 15000);
  assert.ok(emitted.some(([ev, d]) => ev === 'toast' && /Süren doldu/.test(d.text)));
});

test('süresiz masada insan oyuncu beklenir, botlar oynar', (t) => {
  const { room, tick } = setup(t, { mode: 'gommeli', players: 3, rounds: 1, turnTime: 0 });
  untilMyTurn(room, tick);
  assert.equal(room.timerInfo, null);
  const v = room.version;
  tick(600000);
  assert.equal(room.version, v, 'süresiz modda kimse beklemeden oynamamalı');
});

test('herkesin bağlantısı koparsa oyun durur, geri gelince devam eder', (t) => {
  const { room, player, tick } = setup(t, { mode: 'normal', rounds: 2, turnTime: 30 });
  const sock = [...player.sockets][0];
  player.sockets.clear();
  player.disconnectedAt = Date.now();
  room.onPlayerDisconnected(player);
  assert.equal(room.timer, null);
  const v = room.version;
  tick(120000);
  assert.equal(room.version, v, 'kimse bağlı değilken botlar oynamamalı');
  player.sockets.add(sock);
  room.onPlayerConnected(player, sock);
  assert.ok(room.timer, 'bağlanınca zamanlayıcı yeniden kurulmalı');
});
