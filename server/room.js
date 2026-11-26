'use strict';

const { BatakGame, GameError, layoutFor, clampInt } = require('./game/batak');
const bot = require('./game/bot');

const TURN_TIMES = [0, 15, 20, 30, 45, 60, 90];
const MAX_MEMBERS = 24;
const CHAT_KEEP = 100;
const BOT_NAMES = ['Ayşe', 'Mehmet', 'Zeynep', 'Can', 'Elif', 'Emre', 'Selin', 'Kaan', 'Deniz', 'Burak', 'Ece', 'Murat'];

const DEFAULT_TIMING = {
  trickPause: 1300, // tamamlanan elin masada kalma süresi
  roundPause: 12000, // el sonu özetinin süresi (herkes "Hazır" derse beklemeden geçer)
  botDelay: [700, 1200], // botun düşünme süresi
  disconnectGrace: 15000, // bağlantısı kopan oyuncu için bekleme
  longDisconnect: 60000, // bu kadar süredir yoksa hemen otomatik oynanır
  autoAfterLong: 1500,
  afkDelay: 3000, // üst üste 2 kez süresi dolan oyuncu için bekleme
};

function fail(msg) {
  throw new GameError(msg);
}

function normalizeSettings(input = {}) {
  const mode = input.mode === 'gommeli' ? 'gommeli' : 'normal';
  const players = mode === 'gommeli' && Number(input.players) === 3 ? 3 : 4;
  const { handSize } = layoutFor(mode, players);
  return {
    mode,
    players,
    rounds: clampInt(input.rounds, 1, 30, 12),
    minBid: clampInt(input.minBid, 2, Math.min(10, handSize - 2), players === 3 ? 6 : 4),
    kozMaca: !!input.kozMaca,
    turnTime: TURN_TIMES.includes(Number(input.turnTime)) ? Number(input.turnTime) : 30,
  };
}

class Room {
  constructor(lobby, opts) {
    this.lobby = lobby;
    this.id = opts.id;
    this.name = opts.name;
    this.password = opts.password || '';
    this.isPrivate = !!opts.isPrivate;
    this.settings = normalizeSettings(opts.settings);
    this.timing = { ...DEFAULT_TIMING, ...(lobby.timing || {}) };
    this.hostId = opts.hostId;
    this.seats = new Array(this.settings.players).fill(null);
    this.members = new Map(); // playerId -> { joinedAt }
    this.chat = [];
    this.chatSeq = 0;
    this.game = null;
    this.status = 'waiting'; // waiting | playing
    this.version = 0;
    this.timer = null;
    this.timerInfo = null;
    this.readyNext = new Set();
    this.afk = new Map(); // playerId -> üst üste süre aşımı sayısı
    this.createdAt = Date.now();
    this.idleSince = null;
    this.destroyed = false;
  }

  // ------------------------------------------------------------ yardımcılar

  player(id) {
    return this.lobby.players.get(id);
  }

  isConnected(id) {
    const p = this.player(id);
    return !!p && p.sockets.size > 0;
  }

  seatOf(playerId) {
    return this.seats.findIndex((s) => s && s.kind === 'human' && s.playerId === playerId);
  }

  seatName(i) {
    const s = this.seats[i];
    if (!s) return 'Boş';
    if (s.kind === 'bot') return s.name;
    const p = this.player(s.playerId);
    return p ? p.name : 'Oyuncu';
  }

  connectedHumans() {
    let c = 0;
    for (const id of this.members.keys()) if (this.isConnected(id)) c++;
    return c;
  }

  requireHost(player) {
    if (player.id !== this.hostId) fail('Bunu sadece oda sahibi yapabilir');
  }

  requireWaiting() {
    if (this.status !== 'waiting') fail('Oyun devam ederken bu yapılamaz');
  }

  seatIndex(v) {
    const i = Number(v);
    if (!Number.isInteger(i) || i < 0 || i >= this.seats.length) fail('Geçersiz koltuk');
    return i;
  }

  newBotName() {
    const used = new Set();
    this.seats.forEach((s, i) => {
      if (s) used.add(this.seatName(i));
    });
    const free = BOT_NAMES.filter((n) => !used.has(n));
    const pool = free.length ? free : BOT_NAMES;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  emitTo(playerId, event, data) {
    const p = this.player(playerId);
    if (p) for (const s of p.sockets) s.emit(event, data);
  }

  emitAll(event, data) {
    for (const id of this.members.keys()) this.emitTo(id, event, data);
  }

  // ------------------------------------------------------------ üyelik

  join(player, password) {
    if (this.destroyed) fail('Bu oda kapanmış');
    if (!this.members.has(player.id)) {
      if (this.password && password !== this.password) {
        const err = new GameError(password ? 'Şifre yanlış' : 'Bu oda şifreli');
        err.needPassword = true;
        throw err;
      }
      if (this.members.size >= MAX_MEMBERS) fail('Oda dolu');
      this.members.set(player.id, { joinedAt: Date.now() });
      player.roomId = this.id;
      this.systemMessage(`${player.name} odaya katıldı`);
      if (this.status === 'waiting') {
        const free = this.seats.indexOf(null);
        if (free >= 0) this.seats[free] = { kind: 'human', playerId: player.id };
      }
    }
    player.roomId = this.id;
    if (!this.members.has(this.hostId)) this.hostId = player.id;
    this.idleSince = null;
    this.changed();
  }

  leave(playerId, reason = 'left') {
    if (!this.members.has(playerId)) return;
    const p = this.player(playerId);
    const name = p ? p.name : 'Oyuncu';
    this.members.delete(playerId);
    this.readyNext.delete(playerId);
    if (p && p.roomId === this.id) p.roomId = null;

    const seat = this.seatOf(playerId);
    const verb = reason === 'kicked' ? 'odadan çıkarıldı' : 'ayrıldı';
    if (seat >= 0 && this.status === 'playing') {
      const botName = this.newBotName();
      this.seats[seat] = { kind: 'bot', name: botName };
      this.systemMessage(`${name} ${verb}; yerine bot (${botName}) oynuyor`);
    } else {
      if (seat >= 0) this.seats[seat] = null;
      this.systemMessage(`${name} ${verb}`);
    }

    if (this.members.size === 0) {
      this.lobby.destroyRoom(this);
      return;
    }
    if (this.hostId === playerId) this.pickNewHost();
    this.changed();
  }

  pickNewHost() {
    let best = null;
    let bestScore = Infinity;
    for (const [id, m] of this.members) {
      const score = (this.isConnected(id) ? 0 : 2e13) + (this.seatOf(id) >= 0 ? 0 : 1e13) + m.joinedAt;
      if (score < bestScore) {
        bestScore = score;
        best = id;
      }
    }
    this.hostId = best;
    if (best) this.systemMessage(`${this.player(best)?.name || 'Bir oyuncu'} artık oda sahibi`);
  }

  onPlayerConnected(player, socket) {
    this.idleSince = null;
    socket.emit('chatHistory', this.chat);
    if (player.sockets.size === 1) this.changed();
    else socket.emit('state', this.stateFor(player));
  }

  onPlayerDisconnected(player) {
    if (player.sockets.size > 0) return;
    if (this.connectedHumans() === 0) this.idleSince = Date.now();
    this.changed();
  }

  destroy() {
    this.destroyed = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  // ------------------------------------------------------------ koltuklar & ayarlar

  sit(player, seatArg) {
    const i = this.seatIndex(seatArg);
    const cur = this.seatOf(player.id);
    const target = this.seats[i];
    if (this.status === 'playing') {
      if (cur >= 0) fail('Zaten oyundasınız');
      if (!target || target.kind !== 'bot') fail('Bu koltuk dolu');
      this.seats[i] = { kind: 'human', playerId: player.id };
      this.systemMessage(`${player.name}, ${target.name} yerine oyuna girdi`);
    } else {
      if (target) fail('Bu koltuk dolu');
      if (cur >= 0) this.seats[cur] = null;
      this.seats[i] = { kind: 'human', playerId: player.id };
    }
    this.changed();
  }

  stand(player) {
    this.requireWaiting();
    const cur = this.seatOf(player.id);
    if (cur < 0) return;
    this.seats[cur] = null;
    this.changed();
  }

  addBot(player, seatArg) {
    this.requireHost(player);
    this.requireWaiting();
    const i = this.seatIndex(seatArg);
    if (this.seats[i]) fail('Bu koltuk dolu');
    this.seats[i] = { kind: 'bot', name: this.newBotName() };
    this.changed();
  }

  fillBots(player) {
    this.requireHost(player);
    this.requireWaiting();
    for (let i = 0; i < this.seats.length; i++) {
      if (!this.seats[i]) this.seats[i] = { kind: 'bot', name: this.newBotName() };
    }
    this.changed();
  }

  kick(player, seatArg) {
    this.requireHost(player);
    const i = this.seatIndex(seatArg);
    const s = this.seats[i];
    if (!s) fail('Bu koltuk zaten boş');
    if (s.kind === 'bot') {
      this.requireWaiting();
      this.seats[i] = null;
      this.changed();
      return;
    }
    if (s.playerId === player.id) fail('Kendinizi çıkaramazsınız');
    this.lobby.kickPlayer(this, s.playerId);
  }

  updateSettings(player, input) {
    this.requireHost(player);
    this.requireWaiting();
    const next = normalizeSettings({ ...this.settings, ...input });
    if (next.players < this.seats.length) {
      const removed = this.seats.splice(next.players);
      for (const s of removed) {
        if (s && s.kind === 'human') {
          const free = this.seats.indexOf(null);
          if (free >= 0) this.seats[free] = s;
        }
      }
    }
    while (this.seats.length < next.players) this.seats.push(null);
    this.settings = next;
    this.game = null;
    this.changed();
  }

  start(player) {
    this.requireHost(player);
    this.requireWaiting();
    if (this.seats.some((s) => !s)) fail('Tüm koltuklar dolu olmalı (boş koltuklara bot ekleyebilirsiniz)');
    if (!this.seats.some((s) => s.kind === 'human')) fail('En az bir oyuncu masada oturmalı');
    this.game = new BatakGame({ ...this.settings });
    this.game.startRound();
    this.status = 'playing';
    this.readyNext.clear();
    this.afk.clear();
    this.timerInfo = null;
    this.systemMessage('Oyun başladı, iyi eğlenceler!');
    this.changed();
  }

  // ------------------------------------------------------------ oyun hamleleri

  action(player, type, data) {
    const g = this.game;
    if (!g || this.status !== 'playing') fail('Oyun başlamadı');
    const seat = this.seatOf(player.id);
    if (seat < 0) fail('Bu oyunda oyuncu değilsiniz');
    this.afk.delete(player.id);
    switch (type) {
      case 'bid':
        g.bid(seat, data.value === 'pass' ? 'pass' : Number(data.value));
        break;
      case 'bury':
        g.bury(seat, Array.isArray(data.cards) ? data.cards.slice(0, 8).map(String) : null);
        break;
      case 'trump':
        g.chooseTrump(seat, String(data.suit));
        break;
      case 'play':
        g.play(seat, String(data.card));
        break;
      default:
        fail('Bilinmeyen işlem');
    }
    this.changed();
  }

  ready(player) {
    const g = this.game;
    if (!g || g.phase !== 'roundEnd' || this.status !== 'playing') return;
    if (this.seatOf(player.id) < 0) return;
    this.readyNext.add(player.id);
    const needed = this.seats.filter((s) => s && s.kind === 'human' && this.isConnected(s.playerId));
    if (needed.every((s) => this.readyNext.has(s.playerId))) {
      this.readyNext.clear();
      g.startRound();
    }
    this.changed();
  }

  autoMove(seat, mode) {
    const g = this.game;
    if (!g || g.turn !== seat) return;
    if (mode === 'timeout' && g.phase === 'bidding') {
      g.bid(seat, g.canPass(seat) ? 'pass' : Math.max(g.minBid, g.highestBid + 1));
    } else {
      bot.act(g, seat);
    }
    const occ = this.seats[seat];
    if (mode === 'timeout' && occ && occ.kind === 'human') {
      const strikes = (this.afk.get(occ.playerId) || 0) + 1;
      this.afk.set(occ.playerId, strikes);
      this.emitTo(occ.playerId, 'toast', {
        text: strikes >= 2 ? 'Uzun süredir hamle yapmıyorsun; senin yerine hızlıca oynanıyor. Kontrolü almak için bir hamle yap.' : 'Süren doldu, senin yerine otomatik oynandı',
        kind: 'warn',
      });
    }
  }

  // ------------------------------------------------------------ zamanlama

  changed() {
    if (this.destroyed) return;
    this.version++;
    if (this.game && this.game.phase === 'gameEnd' && this.status === 'playing') this.finishGame();
    this.schedule();
    this.broadcast();
    this.lobby.roomsChanged();
  }

  finishGame() {
    this.status = 'waiting';
    this.readyNext.clear();
    const st = this.game.standings();
    const winners = st.filter((s) => s.rank === 1).map((s) => this.seatName(s.seat));
    this.systemMessage(`Oyun bitti! Kazanan: ${winners.join(', ')} 🏆`);
  }

  schedule() {
    const prev = this.timerInfo;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.timerInfo = null;
    const g = this.game;
    if (!g || this.status !== 'playing' || this.destroyed) return;
    if (this.connectedHumans() === 0) return; // herkesin bağlantısı koptuysa oyun bekler

    const T = this.timing;
    const keyBase = `${g.round}:${g.phase}:${g.trickNo}:${g.trick.length}:${g.bidLog ? g.bidLog.length : 0}`;
    const plan = (key, ms, fn, pub) => {
      const now = Date.now();
      const deadline = prev && prev.key === key ? prev.deadline : now + ms;
      const total = prev && prev.key === key ? prev.total : ms;
      this.timerInfo = { key, deadline, total, ...pub };
      this.setTimer(deadline - now, fn);
    };

    if (g.phase === 'trickEnd') {
      plan(keyBase, T.trickPause, () => g.collectTrick(), { public: false });
      return;
    }
    if (g.phase === 'roundEnd') {
      plan(
        keyBase,
        T.roundPause,
        () => {
          this.readyNext.clear();
          g.startRound();
        },
        { public: true, seat: null, phase: 'roundEnd' }
      );
      return;
    }
    if (!['bidding', 'bury', 'trump', 'playing'].includes(g.phase)) return;

    const seat = g.turn;
    const occ = this.seats[seat];
    if (!occ || occ.kind === 'bot') {
      const [a, b] = T.botDelay;
      const ms = g.phase === 'bury' ? b * 1.5 : a + Math.random() * (b - a);
      plan(`${keyBase}:bot:${seat}`, ms, () => bot.act(g, seat), { public: false });
      return;
    }
    const p = this.player(occ.playerId);
    const connected = !!p && p.sockets.size > 0;
    const base = this.settings.turnTime > 0 ? this.settings.turnTime * 1000 * (g.phase === 'bury' ? 2 : 1) : Infinity;
    let ms = base;
    let mode = 'timeout';
    if (connected && (this.afk.get(occ.playerId) || 0) >= 2) ms = Math.min(base, T.afkDelay);
    if (!connected) {
      const away = Date.now() - ((p && p.disconnectedAt) || 0);
      ms = Math.min(base, away > T.longDisconnect ? T.autoAfterLong : T.disconnectGrace);
      mode = 'away';
    }
    if (!Number.isFinite(ms)) return;
    plan(`${keyBase}:${mode}:${seat}`, ms, () => this.autoMove(seat, mode), {
      public: true,
      seat,
      phase: g.phase,
    });
  }

  setTimer(ms, fn) {
    const g = this.game;
    const v = this.version;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.destroyed || this.game !== g || this.version !== v) return;
      try {
        fn();
      } catch (err) {
        console.error(`[oda ${this.id}] zamanlayıcı hatası:`, err);
      }
      this.changed();
    }, Math.max(0, ms));
  }

  // ------------------------------------------------------------ durum yayını

  publicInfo() {
    return {
      id: this.id,
      name: this.name,
      status: this.status,
      hostId: this.hostId,
      isPrivate: this.isPrivate,
      hasPassword: !!this.password,
      settings: { ...this.settings },
      seats: this.seats.map((s) => {
        if (!s) return null;
        if (s.kind === 'bot') return { kind: 'bot', name: s.name };
        const p = this.player(s.playerId);
        return {
          kind: 'human',
          id: s.playerId,
          name: p ? p.name : 'Oyuncu',
          connected: !!p && p.sockets.size > 0,
          afk: (this.afk.get(s.playerId) || 0) >= 2,
        };
      }),
      spectators: [...this.members.keys()]
        .filter((id) => this.seatOf(id) < 0)
        .map((id) => ({ id, name: this.player(id)?.name || 'Oyuncu', connected: this.isConnected(id) })),
    };
  }

  stateFor(player, info = this.publicInfo(), now = Date.now()) {
    const seat = this.seatOf(player.id);
    const t = this.timerInfo && this.timerInfo.public ? this.timerInfo : null;
    return {
      v: this.version,
      room: info,
      me: { id: player.id, name: player.name, seat: seat >= 0 ? seat : null, isHost: player.id === this.hostId },
      game: this.game ? this.game.viewFor(seat >= 0 ? seat : null) : null,
      timer: t ? { seat: t.seat, phase: t.phase, remaining: Math.max(0, t.deadline - now), total: t.total } : null,
      ready: this.game && this.game.phase === 'roundEnd' ? [...this.readyNext] : [],
    };
  }

  broadcast() {
    const info = this.publicInfo();
    const now = Date.now();
    for (const id of this.members.keys()) {
      const p = this.player(id);
      if (!p || p.sockets.size === 0) continue;
      const st = this.stateFor(p, info, now);
      for (const s of p.sockets) s.emit('state', st);
    }
  }

  summary() {
    const g = this.game;
    return {
      id: this.id,
      name: this.name,
      mode: this.settings.mode,
      players: this.seats.length,
      kozMaca: this.settings.kozMaca,
      rounds: this.settings.rounds,
      humans: this.seats.filter((s) => s && s.kind === 'human').length,
      bots: this.seats.filter((s) => s && s.kind === 'bot').length,
      filled: this.seats.filter(Boolean).length,
      spectators: [...this.members.keys()].filter((id) => this.seatOf(id) < 0).length,
      status: this.status,
      round: g && this.status === 'playing' ? g.round : null,
      hasPassword: !!this.password,
      hostName: this.player(this.hostId)?.name || '',
      createdAt: this.createdAt,
    };
  }

  // ------------------------------------------------------------ sohbet

  say(player, text) {
    const clean = this.lobby.cleanText(text, 200);
    if (!clean) return;
    const now = Date.now();
    player.chatTimes = (player.chatTimes || []).filter((t) => now - t < 5000);
    if (player.chatTimes.length >= 6) fail('Çok hızlı mesaj gönderiyorsunuz');
    player.chatTimes.push(now);
    const seat = this.seatOf(player.id);
    this.pushChat({ from: player.name, fromId: player.id, seat: seat >= 0 ? seat : null, text: clean });
  }

  systemMessage(text) {
    this.pushChat({ system: true, text });
  }

  pushChat(m) {
    const msg = { id: ++this.chatSeq, t: Date.now(), ...m };
    this.chat.push(msg);
    if (this.chat.length > CHAT_KEEP) this.chat.splice(0, this.chat.length - CHAT_KEEP);
    this.emitAll('chat', msg);
  }
}

module.exports = { Room, normalizeSettings, DEFAULT_TIMING };
