const fs = require('node:fs');
const path = require('node:path');

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function createLogger(logDir) {
  ensureDir(logDir);
  const file = path.join(logDir, 'app.log');
  function write(level, message, meta) {
    const entry = {
      ts: new Date().toISOString(),
      level,
      message,
      meta: meta ?? null,
    };
    fs.appendFileSync(file, JSON.stringify(entry) + '\n', 'utf8');
  }
  return {
    info: (message, meta) => write('info', message, meta),
    warn: (message, meta) => write('warn', message, meta),
    error: (message, meta) => write('error', message, meta),
    file,
  };
}

module.exports = { createLogger };
