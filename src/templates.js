'use strict';

/*
 * Katalog template (Egg) — file yang dibuat saat server baru dibuat.
 * Semua template berjalan tanpa dependency kecuali Express API.
 */

const discordBot = `// Discord Bot · dibuat oleh NodePanel
const http = require('node:http');

const PORT = Number(process.env.PORT || 3001);
const TOKEN = process.env.DISCORD_TOKEN || '';
const startedAt = Date.now();

function log(tag, message) {
  console.log('[' + tag + '] ' + message);
}

log('daemon', 'Container dimulai · 1 vCPU / 1024 MiB');
log('info', 'Memuat command dari ./commands');
log('info', 'Memuat event dari ./events');

const commands = require('./commands/ping');
const events = require('./events/ready');

log('info', 'Memuat ' + commands.count + ' slash command');
log('info', 'Event terdaftar: ' + events.names.join(', '));

if (!TOKEN) {
  log('warn', 'DISCORD_TOKEN belum diisi — bot berjalan dalam mode siaga');
} else {
  log('info', 'Menghubungkan ke gateway Discord…');
}

const server = http.createServer((req, res) => {
  if (req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      status: 'ok',
      bot: process.env.BOT_NAME || 'OrbitBot',
      uptime: Math.floor((Date.now() - startedAt) / 1000),
      guilds: 0,
      ping: 0
    }));
    return;
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ name: process.env.BOT_NAME || 'Discord Bot', status: 'online' }));
});

server.listen(PORT, '127.0.0.1', () => {
  log('info', 'Siap melayani di port ' + PORT);
});

process.on('SIGTERM', () => {
  log('info', 'Menerima SIGTERM, menutup koneksi…');
  server.close(() => process.exit(0));
});
`;

const discordPing = `module.exports = {
  count: 3,
  data: { name: 'ping', description: 'Cek latensi bot' },
  async execute(interaction) {
    return interaction.reply('Pong!');
  }
};
`;

const discordReady = `module.exports = {
  names: ['ready', 'interactionCreate'],
  onReady(client) {
    console.log('[info] Terhubung ke gateway sebagai ' + (client.user ? client.user.tag : 'OrbitBot'));
  }
};
`;

const expressApi = `// Express API · dibuat oleh NodePanel
const express = require('express');

const app = express();
const PORT = Number(process.env.PORT || 3001);

app.use(express.json());

app.get('/', (req, res) => {
  res.json({
    name: process.env.APP_NAME || 'Express API',
    status: 'ok',
    uptime: process.uptime(),
    time: new Date().toISOString()
  });
});

app.get('/health', (req, res) => res.json({ status: 'ok' }));

app.get('/api/hello', (req, res) => {
  res.json({ message: 'Halo dari NodePanel!', query: req.query });
});

app.listen(PORT, '127.0.0.1', () => {
  console.log('[info] Express API berjalan di http://127.0.0.1:' + PORT);
});
`;

const telegramBot = `// Telegram Bot · dibuat oleh NodePanel
const http = require('node:http');

const PORT = Number(process.env.PORT || 3001);
const TOKEN = process.env.TELEGRAM_TOKEN || '';
const startedAt = Date.now();

function log(tag, message) {
  console.log('[' + tag + '] ' + message);
}

log('daemon', 'Container dimulai');
if (!TOKEN) {
  log('warn', 'TELEGRAM_TOKEN belum diisi — bot berjalan dalam mode siaga');
} else {
  log('info', 'Memulai long polling Telegram…');
}

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify({
    status: 'ok',
    bot: process.env.BOT_NAME || 'TelegramBot',
    uptime: Math.floor((Date.now() - startedAt) / 1000)
  }));
});

server.listen(PORT, '127.0.0.1', () => log('info', 'Health check di port ' + PORT));

process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;

const blankApp = `// Aplikasi Node.js kosong · dibuat oleh NodePanel
const http = require('node:http');

const PORT = Number(process.env.PORT || 3001);
const startedAt = Date.now();

const server = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end('<!doctype html><html lang="id"><meta charset="utf-8"><title>Aplikasi NodePanel</title>'
    + '<body style="font-family:system-ui;background:#F8F3D9;color:#504B38;display:grid;place-items:center;height:100vh;margin:0">'
    + '<div style="text-align:center"><h1 style="font-size:32px">Aplikasi berjalan 🎉</h1>'
    + '<p>Uptime: ' + Math.floor((Date.now() - startedAt) / 1000) + ' detik</p></div></body></html>');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log('[info] Aplikasi berjalan di port ' + PORT);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
`;

const TEMPLATES = [
  {
    id: 'discord-bot',
    label: 'Discord Bot (Node.js)',
    short: 'Discord Bot',
    description: 'Bot Discord dengan struktur commands/, events/, health check HTTP, dan .env.',
    icon: 'bot',
    mainFile: 'index.js',
    startCommand: 'node index.js',
    files: {
      'index.js': discordBot,
      'commands/ping.js': discordPing,
      'events/ready.js': discordReady,
      'package.json': JSON.stringify(
        {
          name: 'discord-bot',
          version: '1.0.0',
          private: true,
          main: 'index.js',
          scripts: { start: 'node index.js' },
        },
        null,
        2
      ),
      '.env': 'DISCORD_TOKEN=\nBOT_NAME=OrbitBot\n',
      'README.md': '# Discord Bot\n\nDibuat otomatis oleh NodePanel.\n\n```bash\nnpm install\nnpm start\n```\n',
    },
  },
  {
    id: 'express-api',
    label: 'Express API',
    short: 'Express API',
    description: 'REST API Express dengan endpoint /health dan /api/hello.',
    icon: 'api',
    mainFile: 'index.js',
    startCommand: 'node index.js',
    files: {
      'index.js': expressApi,
      'package.json': JSON.stringify(
        {
          name: 'express-api',
          version: '1.0.0',
          private: true,
          main: 'index.js',
          scripts: { start: 'node index.js' },
          dependencies: { express: '^4.21.2' },
        },
        null,
        2
      ),
      '.env': 'APP_NAME=Express API\n',
      'README.md': '# Express API\n\nDibuat otomatis oleh NodePanel.\n',
    },
  },
  {
    id: 'telegram-bot',
    label: 'Telegram Bot (Node.js)',
    short: 'Telegram Bot',
    description: 'Bot Telegram ringan dengan health check dan konfigurasi .env.',
    icon: 'send',
    mainFile: 'index.js',
    startCommand: 'node index.js',
    files: {
      'index.js': telegramBot,
      'package.json': JSON.stringify(
        {
          name: 'telegram-bot',
          version: '1.0.0',
          private: true,
          main: 'index.js',
          scripts: { start: 'node index.js' },
        },
        null,
        2
      ),
      '.env': 'TELEGRAM_TOKEN=\nBOT_NAME=TelegramBot\n',
      'README.md': '# Telegram Bot\n\nDibuat otomatis oleh NodePanel.\n',
    },
  },
  {
    id: 'zip',
    label: 'Import ZIP',
    short: 'Import ZIP',
    description: 'Project yang diunggah dari arsip ZIP/TAR.GZ.',
    icon: 'archive',
    mainFile: 'index.js',
    startCommand: 'node index.js',
    files: {},
  },
  {
    id: 'blank',
    label: 'Blank (Node.js)',
    short: 'Blank',
    description: 'Aplikasi Node.js minimal tanpa dependency, siap dikembangkan.',
    icon: 'node',
    mainFile: 'index.js',
    startCommand: 'node index.js',
    files: {
      'index.js': blankApp,
      'package.json': JSON.stringify(
        {
          name: 'blank-app',
          version: '1.0.0',
          private: true,
          main: 'index.js',
          scripts: { start: 'node index.js' },
        },
        null,
        2
      ),
      '.env': '',
      'README.md': '# Aplikasi Node.js\n\nDibuat otomatis oleh NodePanel.\n',
    },
  },
];

function getTemplate(id) {
  return TEMPLATES.find((t) => t.id === id) || TEMPLATES[TEMPLATES.length - 1];
}

module.exports = { TEMPLATES, getTemplate };
