'use strict';

const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const { Lobby } = require('./lobby');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const startedAt = Date.now();

function createApp(opts = {}) {
  const app = express();
  app.disable('x-powered-by');
  if (opts.trustProxy) app.set('trust proxy', opts.trustProxy);

  app.use((req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    next();
  });

  // Güncellemelerin hemen görünmesi için tarayıcı her seferinde doğrular (ETag ile 304 döner)
  app.use(
    express.static(PUBLIC_DIR, {
      etag: true,
      lastModified: true,
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
    })
  );

  const server = http.createServer(app);
  const io = new Server(server, {
    pingInterval: 20000,
    pingTimeout: 25000,
    maxHttpBufferSize: 64 * 1024,
  });
  const lobby = new Lobby(io, { timing: opts.timing, rateLimit: opts.rateLimit });

  app.get('/saglik', (req, res) => {
    res.json({
      ok: true,
      odalar: lobby.rooms.size,
      cevrimici: lobby.onlineCount(),
      calismaSuresiSn: Math.round((Date.now() - startedAt) / 1000),
    });
  });

  // Davet linki: /oda/ABCDE
  app.get('/oda/:code', (req, res) => res.sendFile(path.join(PUBLIC_DIR, 'index.html')));

  app.use((req, res) => res.status(404).sendFile(path.join(PUBLIC_DIR, 'index.html')));

  return { app, server, io, lobby };
}

module.exports = { createApp };
