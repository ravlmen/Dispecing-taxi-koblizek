import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createApp } from '../src/server.js';

const accounts = new Map([
  ['owner', { role: 'owner', name: 'Owner', code: 'test-owner' }],
  ['driver1', { role: 'driver', name: 'Driver 1', code: 'test-driver-1' }],
  ['driver2', { role: 'driver', name: 'Driver 2', code: 'test-driver-2' }],
]);

async function listen(t, filename = ':memory:', publicUrl = null) {
  const server = createApp(filename, accounts, publicUrl);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    if (server.listening) await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  };
  t.after(close);
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, { method = 'GET', body, cookie } = {}) => fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const login = async (username) => {
    const response = await request('/api/login', {
      method: 'POST', body: { username, code: accounts.get(username).code },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, accounts.get(username).role);
    return response.headers.get('set-cookie').split(';')[0];
  };
  return { request, login, close, base };
}

const future = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
const booking = (pickupAt) => ({
  customer: 'Testovaci zakaznik', phone: '+420 123 456 789',
  pickup: 'Test A', destination: 'Test B', pickupAt,
});

test('Render accepts its HTTPS hostname and origin, sets secure cookies, and serves the health probe', async (t) => {
  const url = new URL('https://taxi-test.onrender.com');
  const { base } = await listen(t, ':memory:', url);
  const request = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
    const req = httpRequest(`${base}${path}`, { method, headers: { Host: url.host, ...headers } }, (res) => {
      res.setEncoding('utf8');
      let text = '';
      res.on('data', (chunk) => { text += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }));
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(body);
  });
  const health = await request('/healthz', { headers: { Host: 'internal-probe' } });
  assert.equal(health.status, 200);
  assert.deepEqual(JSON.parse(health.text), { ok: true });
  assert.equal((await request('/', { headers: { Host: 'wrong.example' } })).status, 403);
  assert.equal((await request('/')).status, 200);

  const login = (origin) => request('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ username: 'owner', code: 'test-owner' }),
  });
  assert.equal((await login('https://wrong.example')).status, 403);
  const response = await login(url.origin);
  assert.equal(response.status, 200);
  const [cookie] = response.headers['set-cookie'];
  assert.match(cookie, /;\s*Secure(?:;|$)/);
  assert.equal((await request('/api/bookings', { headers: { Cookie: cookie.split(';')[0] } })).status, 200);
});

test('public booking is validated and only the owner can list reservations in pickup order', async (t) => {
  const { request, login } = await listen(t);
  const home = await request('/');
  assert.equal(home.status, 200);
  assert.match(await home.text(), /id="booking"/);
  assert.equal((await request('/app.js')).status, 200);
  assert.equal((await request('/styles.css')).status, 200);
  assert.equal((await request('/api/bookings')).status, 401);
  const driver = await login('driver1');
  assert.equal((await request('/api/bookings', { cookie: driver })).status, 403);
  const post = (body) => request('/api/bookings', { method: 'POST', body });
  assert.equal((await post({ ...booking(future(2)), phone: '123' })).status, 400);
  assert.equal((await post(booking(future(-2)))).status, 400);
  const late = await post(booking(future(4)));
  const early = await post(booking(future(2)));
  assert.equal(late.status, 201);
  assert.equal(early.status, 201);
  const cookie = await login('owner');
  const page = await request('/api/bookings', { cookie });
  assert.equal(page.status, 200);
  const rows = await page.json();
  assert.deepEqual(rows.map(({ id }) => id), [(await early.json()).id, (await late.json()).id]);
  assert.equal(rows[0].phone, '+420 123 456 789');
  assert.equal((await request('/api/logout', { method: 'POST', cookie, body: {} })).status, 204);
  assert.equal((await request('/api/bookings', { cookie })).status, 401);
});

test('drivers schedule only their own shifts; overlapping shifts are rejected', async (t) => {
  const { request, login } = await listen(t);
  const first = await login('driver1');
  const second = await login('driver2');
  const owner = await login('owner');
  const times = [future(1), future(2), future(3), future(4)];
  const add = (cookie, startAt, endAt) => request('/api/shifts', { method: 'POST', cookie, body: { startAt, endAt } });
  assert.equal((await add(owner, times[0], times[2])).status, 403);
  assert.equal((await add(first, times[2], times[0])).status, 400);
  const created = await add(first, times[0], times[2]);
  assert.equal(created.status, 201);
  const shift = await created.json();
  assert.equal((await add(first, times[1], times[3])).status, 409);
  assert.equal((await add(first, times[2], times[3])).status, 201);
  assert.deepEqual(await (await request('/api/shifts', { cookie: second })).json(), []);
  assert.equal((await add(second, times[0], times[2])).status, 201);
  const remove = (cookie) => request(`/api/shifts/${shift.id}`, { method: 'DELETE', cookie });
  assert.equal((await remove(second)).status, 404);
  assert.equal((await remove(first)).status, 204);
  const remaining = await (await request('/api/shifts', { cookie: first })).json();
  assert.deepEqual(remaining.map(({ startAt }) => startAt), [times[2]]);
});

test('reservations and shifts persist after the SQLite connection is reopened', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'taxi-test-'));
  const filename = join(dir, 'test.sqlite');
  try {
    const first = await listen(t, filename);
    assert.equal((await first.request('/api/bookings', { method: 'POST', body: booking(future(2)) })).status, 201);
    const cookie = await first.login('driver1');
    assert.equal((await first.request('/api/shifts', { method: 'POST', cookie, body: {
      startAt: future(1), endAt: future(2),
    } })).status, 201);
    await first.close();
    const reopened = await listen(t, filename);
    try {
      const read = async (path, username) =>
        (await reopened.request(path, { cookie: await reopened.login(username) })).json();
      assert.equal((await read('/api/bookings', 'owner')).length, 1);
      assert.equal((await read('/api/shifts', 'driver1')).length, 1);
    } finally {
      await reopened.close();
    }
  } finally {
    await rm(dir, { recursive: true });
  }
});
