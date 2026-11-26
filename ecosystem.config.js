// PM2 ile çalıştırmak için (Linux veya Windows):
//   npm install -g pm2
//   pm2 start ecosystem.config.js
//   pm2 save
// ÖNEMLİ: Oyun durumu bellekte tutulduğu için tek örnek (instances: 1) çalışmalıdır; cluster modu kullanmayın.
module.exports = {
  apps: [
    {
      name: 'batak',
      script: 'server/index.js',
      instances: 1,
      exec_mode: 'fork',
      max_memory_restart: '500M',
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
        HOST: '0.0.0.0',
      },
    },
  ],
};
