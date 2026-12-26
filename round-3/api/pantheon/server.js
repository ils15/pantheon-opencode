import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequestHandler } from './src/app.js';
import { openDatabase } from './src/database.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const port = Number(process.env.PORT) || 3000;
const dbFileEnv = process.env.DB_FILE || path.join(__dirname, 'data', 'padaria.sqlite');
const dbFile = dbFileEnv === ':memory:' ? dbFileEnv : path.resolve(dbFileEnv);

const db = openDatabase({
  dbFile,
  adminEmail: process.env.ADMIN_EMAIL,
  adminSenha: process.env.ADMIN_SENHA,
});

const server = http.createServer(createRequestHandler(db));

server.listen(port, () => {
  console.log(`API da Forno Marejá rodando na porta ${port}`);
});

let shuttingDown = false;

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  server.close(() => {
    try {
      db.close();
    } catch {
      // Banco já fechado.
    }
    process.exit(0);
  });
  server.closeAllConnections?.();
  setTimeout(() => process.exit(0), 3000).unref();
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// Se o processo que subiu a API (ex.: npm) morrer, encerra junto para não
// deixar um servidor órfão segurando a porta.
const parentPid = process.ppid;
if (parentPid > 1) {
  const parentWatch = setInterval(() => {
    if (process.ppid !== parentPid) {
      clearInterval(parentWatch);
      shutdown();
    }
  }, 200);
  parentWatch.unref();
}
