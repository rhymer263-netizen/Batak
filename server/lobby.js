'use strict';

const crypto = require('crypto');
const { Room } = require('./room');
const { GameError } = require('./game/batak');

const MAX_ROOMS = 300;
const NAME_MAX = 16;
const ROOM_NAME_MAX = 28;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_IDLE_MS = 10 * 60 * 1000; // kimse bağlı değilse oda 10 dk sonra kapanır
const WAITING_DROP_MS = 3 * 60 * 1000; // bekleme odasında 3 dk bağlantısı olmayan çıkarılır
const PLAYER_FORGET_MS = 6 * 60 * 60 * 1000;

const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁠-⁩﻿]/g;

function cleanText(s, max) {
  if (typeof s !== 'string') return '';
  return s.replace(CONTROL_CHARS, '').replace(/\s+/g, ' ').trim().slice(0, max);
}

function fail(msg) {
  throw new GameError(msg);
}

function noop() {}

class Lobby {
  constructor(io, opts = {}) {
    this.io = io;
    this.timing = opts.timing || {};
    this.rateLimit = opts.rateLimit || 50; // 2 saniyede en fazla bu kadar işlem
    this.players = new Map(); // id -> player
    this.tokens = new Map(); // gizli token -> player
    this.rooms = new Map(); // oda kodu -> Room
    this.cleanText = cleanText;
    this._roomsTimer = null;
    io.on('connection', (socket) => this.onConnection(socket));
    this.sweeper = setInterval(() => this.sweep(), 15000);
    this.sweeper.unref();
  }

  // ------------------------------------------------------------ kimlikler

  newPlayerId() {
    let id;
    do id = 'p' + crypto.randomBytes(6).toString('hex');
    while (this.players.has(id));
    return id;
  }

  newRoomId() {
    let id;
    do {
      id = '';
      for (let i = 0; i < 5; i++) id += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    } while (this.rooms.has(id));
    return id;
  }

  onlineCount() {
    let c = 0;
    for (const p of this.players.values()) if (p.sockets.size) c++;
    return c;
  }

  // ------------------------------------------------------------ bağlantı

  onConnection(socket) {
    const auth = socket.handshake.auth || {};
    let token = typeof auth.token === 'string' && /^[A-Za-z0-9_-]{16,64}$/.test(auth.token) ? auth.token : null;
    let issued = false;
    if (!token) {
      token = crypto.randomBytes(24).toString('base64url');
      issued = true;
    }
    let player = this.tokens.get(token);
    if (!player) {
      player = {
        id: this.newPlayerId(),
        token,
        name: cleanText(auth.name, NAME_MAX) || `Oyuncu${100 + crypto.randomInt(900)}`,
        sockets: new Set(),
        roomId: null,
        disconnectedAt: Date.now(),
        chatTimes: [],
      };
      this.players.set(player.id, player);
      this.tokens.set(token, player);
    } else {
      const nm = cleanText(auth.name, NAME_MAX);
      if (nm) player.name = nm;
    }
    player.sockets.add(socket);
    socket.data.player = player;
    socket.data.rate = { start: Date.now(), count: 0 };

    socket.emit('welcome', { id: player.id, name: player.name, token: issued ? token : undefined });

    const room = player.roomId ? this.rooms.get(player.roomId) : null;
    if (room && room.members.has(player.id)) {
      room.onPlayerConnected(player, socket);
    } else {
      player.roomId = null;
      socket.join('lobby');
      socket.emit('rooms', this.roomList());
    }

    this.bindHandlers(socket, player);

    socket.on('disconnect', () => {
      player.sockets.delete(socket);
      if (player.sockets.size === 0) player.disconnectedAt = Date.now();
      const r = player.roomId ? this.rooms.get(player.roomId) : null;
      if (r) {
        try {
          r.onPlayerDisconnected(player);
        } catch (err) {
          console.error('[disconnect]', err);
        }
      }
    });
  }

  allowEvent(socket) {
    const r = socket.data.rate;
    const now = Date.now();
    if (now - r.start > 2000) {
      r.start = now;
      r.count = 0;
    }
    r.count++;
    return r.count <= this.rateLimit;
  }

  bindHandlers(socket, player) {
    const on = (event, fn) => {
      socket.on(event, (data, ack) => {
        if (typeof ack !== 'function') ack = noop;
        if (!this.allowEvent(socket)) {
          ack({ ok: false, error: 'Çok hızlı işlem yapıyorsunuz' });
          return;
        }
        try {
          const res = fn(data && typeof data === 'object' ? data : {}) || {};
          ack({ ok: true, ...res });
        } catch (err) {
          if (err && err.userFacing) {
            ack({ ok: false, error: err.message, needPassword: !!err.needPassword });
          } else {
            console.error(`[${event}]`, err);
            ack({ ok: false, error: 'Beklenmeyen bir hata oluştu' });
          }
        }
      });
    };
    const room = () => {
      const r = player.roomId ? this.rooms.get(player.roomId) : null;
      if (!r) fail('Bir odada değilsiniz');
      return r;
    };

    on('setName', ({ name }) => {
      const nm = cleanText(name, NAME_MAX);
      if (!nm) fail('Geçerli bir isim girin');
      player.name = nm;
      const r = player.roomId ? this.rooms.get(player.roomId) : null;
      if (r) r.changed();
      this.roomsChanged();
      return { name: nm };
    });

    on('listRooms', () => ({ rooms: this.roomList() }));

    on('createRoom', (d) => {
      if (this.rooms.size >= MAX_ROOMS) fail('Sunucuda çok fazla oda var, biraz sonra tekrar deneyin');
      this.leaveCurrent(player, true);
      const id = this.newRoomId();
      const r = new Room(this, {
        id,
        name: cleanText(d.name, ROOM_NAME_MAX) || `${player.name} masası`,
        password: cleanText(d.password, 32),
        isPrivate: !!d.isPrivate,
        settings: d.settings || {},
        hostId: player.id,
      });
      this.rooms.set(id, r);
      this.enterRoom(player, r, r.password);
      return { roomId: id };
    });

    on('joinRoom', (d) => {
      const id = String(d.roomId || '')
        .toUpperCase()
        .trim();
      const r = this.rooms.get(id);
      if (!r || r.destroyed) fail('Oda bulunamadı. Kod doğru mu?');
      if (player.roomId && player.roomId !== id) this.leaveCurrent(player, true);
      this.enterRoom(player, r, typeof d.password === 'string' ? d.password : '');
      return { roomId: id };
    });

    on('leaveRoom', () => {
      this.leaveCurrent(player);
    });
    on('sit', (d) => room().sit(player, d.seat));
    on('stand', () => room().stand(player));
    on('addBot', (d) => room().addBot(player, d.seat));
    on('fillBots', () => room().fillBots(player));
    on('kick', (d) => room().kick(player, d.seat));
    on('updateSettings', (d) => room().updateSettings(player, d.settings || {}));
    on('startGame', () => room().start(player));
    on('readyNext', () => room().ready(player));
    on('bid', (d) => room().action(player, 'bid', d));
    on('bury', (d) => room().action(player, 'bury', d));
    on('trump', (d) => room().action(player, 'trump', d));
    on('play', (d) => room().action(player, 'play', d));
    on('chat', (d) => room().say(player, d.text));
  }

  // ------------------------------------------------------------ odalar

  enterRoom(player, room, password) {
    room.join(player, password); // şifre yanlışsa hata fırlatır
    for (const s of player.sockets) {
      s.leave('lobby');
      s.emit('chatHistory', room.chat);
    }
  }

  leaveCurrent(player, silent = false) {
    const r = player.roomId ? this.rooms.get(player.roomId) : null;
    player.roomId = null;
    if (r) r.leave(player.id);
    for (const s of player.sockets) {
      s.join('lobby');
      if (!silent) {
        s.emit('left', {});
        s.emit('rooms', this.roomList());
      }
    }
  }

  kickPlayer(room, playerId) {
    const p = this.players.get(playerId);
    room.leave(playerId, 'kicked');
    if (p) {
      for (const s of p.sockets) {
        s.join('lobby');
        s.emit('left', { text: 'Oda sahibi sizi odadan çıkardı' });
        s.emit('rooms', this.roomList());
      }
    }
  }

  destroyRoom(room) {
    room.destroy();
    this.rooms.delete(room.id);
    for (const id of room.members.keys()) {
      const p = this.players.get(id);
      if (p && p.roomId === room.id) {
        p.roomId = null;
        for (const s of p.sockets) {
          s.join('lobby');
          s.emit('left', { text: 'Oda kapandı' });
          s.emit('rooms', this.roomList());
        }
      }
    }
    this.roomsChanged();
  }

  roomsChanged() {
    if (this._roomsTimer) return;
    this._roomsTimer = setTimeout(() => {
      this._roomsTimer = null;
      this.io.to('lobby').emit('rooms', this.roomList());
    }, 300);
  }

  roomList() {
    return [...this.rooms.values()]
      .filter((r) => !r.isPrivate && !r.destroyed)
      .map((r) => r.summary())
      .sort((a, b) => (a.status === b.status ? b.createdAt - a.createdAt : a.status === 'waiting' ? -1 : 1));
  }

  // ------------------------------------------------------------ temizlik

  sweep() {
    const now = Date.now();
    for (const room of [...this.rooms.values()]) {
      try {
        if (room.connectedHumans() === 0) {
          if (!room.idleSince) room.idleSince = now;
          if (now - room.idleSince > ROOM_IDLE_MS) {
            this.destroyRoom(room);
            continue;
          }
        } else {
          room.idleSince = null;
        }
        if (room.status === 'waiting') {
          for (const id of [...room.members.keys()]) {
            const p = this.players.get(id);
            if (!p || (p.sockets.size === 0 && now - p.disconnectedAt > WAITING_DROP_MS)) {
              room.leave(id, 'timeout');
              if (room.destroyed) break;
            }
          }
        }
      } catch (err) {
        console.error('[sweep]', err);
      }
    }
    for (const p of [...this.players.values()]) {
      if (p.sockets.size === 0 && !p.roomId && now - p.disconnectedAt > PLAYER_FORGET_MS) {
        this.players.delete(p.id);
        this.tokens.delete(p.token);
      }
    }
  }

  close() {
    clearInterval(this.sweeper);
    if (this._roomsTimer) clearTimeout(this._roomsTimer);
    for (const r of this.rooms.values()) r.destroy();
  }
}

module.exports = { Lobby, cleanText };
