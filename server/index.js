'use strict';

const os = require('os');
const { createApp } = require('./app');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const TRUST_PROXY = process.env.TRUST_PROXY || ''; // nginx arkasındaysa: "loopback"

const { server, io, lobby } = createApp({ trustProxy: TRUST_PROXY || undefined });

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`HATA: ${PORT} portu kullanımda. Başka bir port deneyin: PORT=3001 npm start`);
  } else if (err.code === 'EACCES') {
    console.error(`HATA: ${PORT} portunu açma izni yok. 1024 altı portlar için yönetici (root) gerekir.`);
  } else {
    console.error('Sunucu hatası:', err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log('========================================');
  console.log(' Batak Online çalışıyor');
  console.log(`  Yerel:  http://localhost:${PORT}`);
  if (HOST === '0.0.0.0' || HOST === '::') {
    for (const list of Object.values(os.networkInterfaces())) {
      for (const a of list || []) {
        if (a.family === 'IPv4' && !a.internal) console.log(`  Ağ:     http://${a.address}:${PORT}`);
      }
    }
  }
  console.log('========================================');
});

let closing = false;
function shutdown(signal) {
  if (closing) return;
  closing = true;
  console.log(`${signal} alındı, sunucu kapatılıyor...`);
  lobby.close();
  io.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

// Bir hata yüzünden tüm masalar kapanmasın: hatayı kaydet, çalışmaya devam et
process.on('uncaughtException', (err) => console.error('Yakalanmamış hata:', err));
process.on('unhandledRejection', (err) => console.error('İşlenmemiş promise hatası:', err));
