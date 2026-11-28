import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openStore } from './store.js';

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
].map(([path, [file, type]]) => [path, {
  type: `${type}; charset=utf-8`,
  data: readFileSync(new URL(`../public/${file}`, import.meta.url)),
}]));

const sessionSeconds = 8 * 60 * 60;
const loopback = '127.0.0.1';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(status === 204 ? undefined : JSON.stringify(value));
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new HttpError(415, 'Požadavek musí být ve formátu JSON.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 4096) {
      req.resume();
      throw new HttpError(413, 'Požadavek je příliš velký.');
    }
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new HttpError(400, 'Neplatný JSON.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, 'Neplatný formát údajů.');
  }
  return data;
}

function text(value, label, max) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > max) {
    throw new HttpError(400, `${label}: vyplňte nejvýše ${max} znaků.`);
  }
  return value.trim();
}

function timestamp(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) {
    throw new HttpError(400, `${label}: zadejte platné datum a čas.`);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new HttpError(400, `${label}: zadejte platné datum a čas.`);
  }
  return value;
}

function requireRole(user, role) {
  if (!user) throw new HttpError(401, 'Nejprve se přihlaste.');
  if (user.role !== role) throw new HttpError(403, 'K této části nemáte přístup.');
}

function sessionCookie(token, age, secure) {
  return `taxi_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`;
}

const codeHash = (code) => createHash('sha256').update(code).digest();

export function createApp(filename, accounts, publicUrl = null) {
  const store = openStore(filename);
  const sessions = new Map();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const path = req.url.split('?')[0];
      // Render can use a different Host header for internal probes.
      if (req.method === 'GET' && path === '/healthz') return send(res, 200, { ok: true });

      const authority = publicUrl?.host ?? `${loopback}:${server.address().port}`;
      const origin = publicUrl?.origin ?? `http://${authority}`;
      if (req.headers.host !== authority ||
          (req.headers.origin && req.headers.origin !== origin)) {
        throw new HttpError(403, 'Použijte oficiální adresu dispečinku.');
      }

      const asset = assets.get(path);
      if (req.method === 'GET' && asset) {
        res.writeHead(200, { 'Content-Type': asset.type });
        return res.end(asset.data);
      }

      const token = req.headers.cookie?.match(/(?:^|;\s*)taxi_session=([a-f0-9]+)(?:;|$)/)?.[1];
      const current = sessions.get(token);
      const user = current?.expires > Date.now() ? current.user : null;
      const now = new Date().toISOString();
      const route = `${req.method} ${path}`;

      switch (route) {
        case 'GET /api/session':
          return send(res, 200, { user });
        case 'POST /api/login': {
          const { username, code } = await readJson(req);
          const account = accounts.get(username);
          if (!account || typeof code !== 'string' || !timingSafeEqual(codeHash(account.code), codeHash(code))) {
            throw new HttpError(401, 'Nesprávné uživatelské jméno nebo kód.');
          }
          for (const [key, session] of sessions) {
            if (session.expires <= Date.now() || key === token) sessions.delete(key);
          }
          const id = randomBytes(32).toString('hex');
          const user = { username, name: account.name, role: account.role };
          sessions.set(id, { user, expires: Date.now() + sessionSeconds * 1000 });
          return send(res, 200, { user }, { 'Set-Cookie': sessionCookie(id, sessionSeconds, publicUrl !== null) });
        }
        case 'POST /api/logout':
          await readJson(req);
          sessions.delete(token);
          return send(res, 204, null, { 'Set-Cookie': sessionCookie('', 0, publicUrl !== null) });
        case 'POST /api/bookings': {
          const body = await readJson(req);
          const data = {
            customer: text(body.customer, 'Jméno', 100),
            phone: text(body.phone, 'Telefon', 25),
            pickup: text(body.pickup, 'Místo vyzvednutí', 200),
            destination: text(body.destination, 'Cíl', 200),
            pickupAt: timestamp(body.pickupAt, 'Čas vyzvednutí'),
          };
          if (!/^\+?[\d ()-]+$/.test(data.phone) || !/^\d{7,15}$/.test(data.phone.replace(/\D/g, ''))) {
            throw new HttpError(400, 'Zadejte platné telefonní číslo (7 až 15 číslic).');
          }
          if (data.pickupAt <= new Date().toISOString()) {
            throw new HttpError(400, 'Čas vyzvednutí musí být v budoucnosti.');
          }
          return send(res, 201, store.book(data, now));
        }
        case 'GET /api/bookings':
          requireRole(user, 'owner');
          return send(res, 200, store.bookings());
        case 'GET /api/shifts':
          requireRole(user, 'driver');
          return send(res, 200, store.shifts(user.username));
        case 'POST /api/shifts': {
          requireRole(user, 'driver');
          const body = await readJson(req);
          const start = timestamp(body.startAt, 'Začátek směny');
          const end = timestamp(body.endAt, 'Konec směny');
          if (start <= new Date().toISOString() || end <= start) {
            throw new HttpError(400, 'Směna musí začít v budoucnosti a skončit až po začátku.');
          }
          const shift = store.addShift(user.username, start, end);
          if (!shift) throw new HttpError(409, 'Směna se překrývá s již naplánovanou směnou.');
          return send(res, 201, shift);
        }
        default: {
          const match = route.match(/^DELETE \/api\/shifts\/([1-9]\d*)$/);
          if (match) {
            requireRole(user, 'driver');
            const id = Number(match[1]);
            if (Number.isSafeInteger(id) && store.removeShift(id, user.username, now)) {
              return send(res, 204);
            }
            throw new HttpError(404, 'Budoucí směna nebyla nalezena.');
          }
          throw new HttpError(404, 'Stránka nebo akce nebyla nalezena.');
        }
      }
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      console.error(error);
      if (!res.destroyed) send(res, 500, { error: 'Došlo k chybě serveru.' });
    }
  });
  server.once('close', () => store.close());
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let publicUrl = null;
  if (process.env.RENDER === 'true') {
    if (!process.env.RENDER_EXTERNAL_URL) throw new Error('Na Renderu chybí RENDER_EXTERNAL_URL.');
    publicUrl = new URL(process.env.RENDER_EXTERNAL_URL);
    if (publicUrl.protocol !== 'https:' || publicUrl.href !== `${publicUrl.origin}/`) {
      throw new Error('RENDER_EXTERNAL_URL musí být veřejná HTTPS adresa bez cesty.');
    }
  }
  const accounts = new Map([
    ['ridic1', { name: 'Řidič 1', role: 'driver', codeEnv: 'TAXI_DRIVER1_CODE' }],
    ['ridic2', { name: 'Řidič 2', role: 'driver', codeEnv: 'TAXI_DRIVER2_CODE' }],
    ['majitel', { name: 'Majitel', role: 'owner', codeEnv: 'TAXI_OWNER_CODE' }],
  ]);
  for (const account of accounts.values()) {
    account.code = publicUrl ? process.env[account.codeEnv] : randomBytes(12).toString('base64url');
    if (publicUrl && (!account.code || !/^[A-Za-z0-9_-]{32,128}$/.test(account.code))) {
      throw new Error(`${account.codeEnv} musí obsahovat 32 až 128 znaků ve formátu base64url.`);
    }
  }
  if (new Set(Array.from(accounts.values(), ({ code }) => code)).size !== accounts.size) {
    throw new Error('Každý účet musí mít jiný přístupový kód.');
  }

  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT musí být 1 až 65535.');
  const data = process.env.TAXI_DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url));
  mkdirSync(data, { recursive: true });
  const server = createApp(join(data, 'taxi.sqlite'), accounts, publicUrl);
  server.listen(port, publicUrl ? '0.0.0.0' : loopback, () => {
    console.log(`Taxi dispečink: ${publicUrl?.origin ?? `http://${loopback}:${port}`}`);
    if (!publicUrl) {
      console.log('Místní zkušební účty (kódy platí do restartu):');
      for (const [username, { code }] of accounts) console.log(`  ${username}: ${code}`);
    }
  });
}
