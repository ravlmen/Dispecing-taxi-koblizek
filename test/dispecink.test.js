import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { addMinutes, calendarPeriod, localDay, shiftDay, slotsOn } from '../public/calendar.js';
import { createApp } from '../src/server.js';
import { createStaffClient } from '../src/staff.js';
import { createServer } from 'node:http';

const accounts = new Map([
  ['owner', { role: 'owner', name: 'Owner', code: 'test-owner' }],
  ['driver1', { role: 'driver', name: 'Driver 1', code: 'test-driver-1' }],
  ['driver2', { role: 'driver', name: 'Driver 2', code: 'test-driver-2' }],
]);

async function listen(t, filename = ':memory:', publicUrl = null, options) {
  const server = createApp(filename, accounts, publicUrl, options);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    if (server.listening) await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  };
  t.after(close);
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, { method = 'GET', body, cookie, authorization } = {}) => fetch(`${base}${path}`, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(cookie ? { Cookie: cookie } : {}),
      ...(authorization ? { Authorization: authorization } : {}),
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
const tomorrow = () => shiftDay(localDay(Date.now()));

test('shared staff management is owner-only and calendar login uses the existing driver identity', async (t) => {
  const key = 'x'.repeat(32);
  let version = 0;
  const upstream = createServer(async (req, res) => {
    assert.equal(req.headers['x-taxi-staff-authorization'], `Bearer ${key}`);
    res.setHeader('Content-Type', 'application/json');
    const employee = { username: 'employee-test', name: 'Test Driver', version };
    if (req.url === '/api/dispatch-staff/login') {
      const body = JSON.parse((await Array.fromAsync(req)).join(''));
      assert.deepEqual(body, { username: 'nickname', password: 'shared-test-password' });
      return res.end(JSON.stringify(employee));
    }
    if (req.url === '/api/dispatch-staff/directory') return res.end(JSON.stringify({ drivers: [employee] }));
    assert.equal(req.url, '/api/driver/vehicles');
    assert.equal(req.method, 'POST');
    assert.deepEqual(JSON.parse((await Array.fromAsync(req)).join('')), { name: 'Test', plate: 'ABC' });
    res.statusCode = 201;
    return res.end(JSON.stringify({ vehicle: { id: 'vehicle-test' } }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => upstream.close());
  const staff = createStaffClient(`http://127.0.0.1:${upstream.address().port}`, key);
  const { request, login } = await listen(t, ':memory:', null, { staff });
  const owner = await login('owner');
  const loginResponse = await request('/api/login', {
    method: 'POST', body: { username: 'nickname', code: 'shared-test-password' },
  });
  const driver = loginResponse.headers.get('set-cookie').split(';')[0];
  assert.equal((await loginResponse.json()).user.username, 'employee-test');
  assert.equal((await request('/api/driver/vehicles', { method: 'POST', cookie: driver, body: {} })).status, 403);
  assert.equal((await request('/api/driver/vehicles', {
    method: 'POST', cookie: owner, body: { name: 'Test', plate: 'ABC' },
  })).status, 201);
  assert.equal((await request('/api/drivers', { method: 'POST', cookie: owner, body: {} })).status, 403);
  const day = tomorrow();
  const startAt = slotsOn(day)[0];
  const endAt = addMinutes(startAt, 180);
  assert.equal((await request('/api/shifts', { method: 'POST', cookie: driver, body: { startAt, endAt } })).status, 201);
  const calendar = await (await request(`/api/owner-calendar?date=${day}`, { cookie: owner })).json();
  assert.equal(calendar.drivers[0].shifts[0].startAt, startAt);
  version += 1;
  assert.equal((await request('/api/shifts', { cookie: driver })).status, 401);
});
const timeTomorrow = (hour) => slotsOn(tomorrow()).find((slot) => slot.endsWith(`${hour}:00:00.000Z`));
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
  assert.deepEqual(JSON.parse((await request('/api/availability')).text), { slots: [], appOnly: true });
  assert.equal((await request('/api/bookings', {
    method: 'POST', headers: { Origin: url.origin, 'Content-Type': 'application/json' },
    body: JSON.stringify(booking(timeTomorrow('10'))),
  })).status, 403);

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
  const firstSlot = timeTomorrow('10');
  const lastSlot = timeTomorrow('12');
  assert.equal((await post(booking(firstSlot))).status, 409);
  assert.equal((await request('/api/shifts', { method: 'POST', cookie: driver, body: {
    startAt: firstSlot, endAt: addMinutes(lastSlot, 60),
  } })).status, 201);
  assert.equal((await post({ ...booking(future(2)), phone: '123' })).status, 400);
  assert.equal((await post(booking(future(-2)))).status, 400);
  const late = await post(booking(lastSlot));
  const early = await post(booking(firstSlot));
  assert.equal(late.status, 201);
  assert.equal(early.status, 201);
  const cookie = await login('owner');
  const page = await request('/api/bookings', { cookie });
  assert.equal(page.status, 200);
  const rows = await page.json();
  assert.deepEqual(rows.map(({ id }) => id), [(await early.json()).id, (await late.json()).id]);
  assert.equal(rows[0].phone, '+420 123 456 789');
  assert.equal(rows[0].driver, 'driver1');
  assert.equal(rows[0].endAt, addMinutes(firstSlot, 60));
  assert.equal((await request('/api/logout', { method: 'POST', cookie, body: {} })).status, 204);
  assert.equal((await request('/api/bookings', { cookie })).status, 401);
});

test('named drivers, availability and assignment share capacity and protect personal calendars', async (t) => {
  const { request, login } = await listen(t);
  const owner = await login('owner');
  const second = await login('driver2');
  const create = (cookie, username) => request('/api/drivers', {
    method: 'POST', cookie, body: { username, name: 'Jan Novák' },
  });
  assert.equal((await create(second, 'jan')).status, 403);
  const response = await create(owner, 'jan');
  assert.equal(response.status, 201);
  const { code } = await response.json();
  assert.match(code, /^[\w-]{32}$/);
  assert.equal((await create(owner, 'JAN')).status, 409);
  const list = await (await request('/api/drivers', { cookie: owner })).json();
  assert.deepEqual(list.find(({ username }) => username === 'jan'), { username: 'jan', name: 'Jan Novák' });
  const signedIn = await request('/api/login', { method: 'POST', body: { username: 'jan', code } });
  assert.equal(signedIn.status, 200);
  const first = signedIn.headers.get('set-cookie').split(';')[0];

  const start = timeTomorrow('10');
  const end = addMinutes(start, 90);
  const day = localDay(start);
  const availability = async () => (await (await request(`/api/availability?date=${day}`)).json()).slots;
  assert.deepEqual(await availability(), []);
  const shifts = await Promise.all([first, second].map((cookie) =>
    request('/api/shifts', { method: 'POST', cookie, body: { startAt: start, endAt: end } })));
  assert.deepEqual(shifts.map(({ status }) => status), [201, 201]);
  assert.deepEqual(await availability(), [start, addMinutes(start, 30)]);
  const submissions = await Promise.all(Array.from({ length: 3 }, () =>
    request('/api/bookings', { method: 'POST', body: booking(start) })));
  assert.deepEqual(submissions.map(({ status }) => status).sort(), [201, 201, 409]);
  assert.deepEqual(await availability(), []);
  const calendar = async (cookie) => request(`/api/driver-calendar?date=${day}`, { cookie });
  assert.equal((await calendar(owner)).status, 403);
  const firstCalendar = await (await calendar(first)).json();
  const secondCalendar = await (await calendar(second)).json();
  assert.deepEqual(firstCalendar.bookings.map(({ driver }) => driver), ['jan']);
  assert.deepEqual(secondCalendar.bookings.map(({ driver }) => driver), ['driver2']);
  const deleted = await request(`/api/shifts/${firstCalendar.shifts[0].id}`, { method: 'DELETE', cookie: first });
  assert.equal(deleted.status, 409);
});

test('Prague calendars follow spring and autumn clock changes', () => {
  assert.equal(slotsOn('2026-03-29').length, 46);
  assert.equal(slotsOn('2026-10-25').length, 50);
});

test('day availability replaces multiple shifts, a full day, or the complement of breaks', async (t) => {
  const { request, login } = await listen(t, ':memory:', null, { clock: () => '2027-01-01T10:00:00.000Z' });
  const cookie = await login('driver1');
  const owner = await login('owner');
  const date = '2027-03-28';
  const save = (mode, ranges = [], auth = cookie) => request('/api/driver-calendar', {
    method: 'PUT', cookie: auth, body: { date, mode, ranges },
  });
  const calendar = async () => (await (await request(`/api/driver-calendar?date=${date}`, { cookie })).json()).shifts
    .map(({ startAt, endAt }) => [startAt, endAt]);
  assert.equal((await save('all-day', [], owner)).status, 403);
  assert.equal((await save('available', [{ from: '02:30', to: '04:00' }])).status, 400);
  assert.equal((await save('available', [{ from: '14:00', to: '16:00' }, { from: '15:00', to: '17:00' }])).status, 400);
  assert.equal((await save('available', [{ from: '17:00', to: '19:00' }, { from: '14:00', to: '15:00' }])).status, 204);
  assert.deepEqual(await calendar(), [
    ['2027-03-28T12:00:00.000Z', '2027-03-28T13:00:00.000Z'],
    ['2027-03-28T15:00:00.000Z', '2027-03-28T17:00:00.000Z'],
  ]);
  assert.equal((await save('all-day')).status, 204);
  assert.deepEqual(await calendar(), [['2027-03-27T23:00:00.000Z', '2027-03-28T22:00:00.000Z']]);
  assert.equal((await save('unavailable', [{ from: '14:00', to: '15:00' }, { from: '22:00', to: '00:00' }])).status, 204);
  const { drivers } = await (await request(`/api/owner-calendar?date=${date}`, { cookie: owner })).json();
  assert.deepEqual(drivers.find(({ username }) => username === 'driver1').free.map(({ startAt, endAt }) => [startAt, endAt]), [
    ['2027-03-27T23:00:00.000Z', '2027-03-28T12:00:00.000Z'],
    ['2027-03-28T13:00:00.000Z', '2027-03-28T20:00:00.000Z'],
  ]);
  assert.equal((await save('available')).status, 204);
  assert.deepEqual(await calendar(), []);
});

test('replacing one day preserves neighboring days and rolls back if any reservation loses coverage', async (t) => {
  const { request, login } = await listen(t);
  const cookie = await login('driver1');
  const date = shiftDay(tomorrow());
  const dayStart = slotsOn(date)[0];
  const dayEnd = slotsOn(shiftDay(date))[0];
  const startAt = addMinutes(dayStart, -120);
  const endAt = addMinutes(dayEnd, 120);
  assert.equal((await request('/api/shifts', { method: 'POST', cookie, body: { startAt, endAt } })).status, 201);
  const pickupAt = addMinutes(dayStart, 30);
  assert.equal((await request('/api/phone-bookings', { method: 'POST', cookie, body: {
    ...booking(pickupAt), startAt: addMinutes(dayStart, -30), endAt: addMinutes(dayStart, 90),
  } })).status, 201);
  const saveBreak = (from, to) => request('/api/driver-calendar', {
    method: 'PUT', cookie, body: { date, mode: 'unavailable', ranges: [{ from, to }] },
  });
  const shifts = async () => (await (await request('/api/shifts', { cookie })).json())
    .map((shift) => [shift.startAt, shift.endAt]);
  assert.equal((await saveBreak('00:00', '01:00')).status, 409);
  assert.deepEqual(await shifts(), [[startAt, endAt]]);
  assert.equal((await saveBreak('14:00', '15:00')).status, 204);
  assert.deepEqual(await shifts(), [
    [startAt, addMinutes(dayStart, 840)],
    [addMinutes(dayStart, 900), endAt],
  ]);
});

test('editing today preserves elapsed shifts and rejects edits to a past day', async (t) => {
  const date = tomorrow();
  const dayStart = slotsOn(date)[0];
  const cutoff = addMinutes(dayStart, 600);
  const { request, login } = await listen(t, ':memory:', null, { clock: () => cutoff });
  const cookie = await login('driver1');
  const endAt = addMinutes(dayStart, 720);
  assert.equal((await request('/api/shifts', { method: 'POST', cookie, body: { startAt: dayStart, endAt } })).status, 201);
  const save = (date) => request('/api/driver-calendar', {
    method: 'PUT', cookie, body: { date, mode: 'available', ranges: [] },
  });
  assert.equal((await save(shiftDay(date, -1))).status, 400);
  assert.equal((await save(date)).status, 204);
  const [shift] = await (await request('/api/shifts', { cookie })).json();
  assert.equal(shift.startAt, dayStart);
  assert.equal(shift.endAt, cutoff);
});

test('calendar periods use actual month lengths and weeks begin on Monday', () => {
  assert.deepEqual(calendarPeriod('2028-02-29', 'month'), { start: '2028-02-01', end: '2028-03-01' });
  assert.deepEqual(calendarPeriod('2027-12-31', 'month'), { start: '2027-12-01', end: '2028-01-01' });
  assert.deepEqual(calendarPeriod('2027-01-03', 'week'), { start: '2026-12-28', end: '2027-01-04' });
  assert.deepEqual(calendarPeriod('2027-10-31', 'day'), { start: '2027-10-31', end: '2027-11-01' });
});

test('visual calendar returns only authorized shifts and explicit days off within the requested period', async (t) => {
  const { request, login } = await listen(t);
  const driver1 = await login('driver1');
  const driver2 = await login('driver2');
  const owner = await login('owner');
  const from = shiftDay(tomorrow());
  const to = shiftDay(from, 2);
  const startAt = addMinutes(slotsOn(from)[0], -60);
  const endAt = addMinutes(slotsOn(from)[0], 120);
  const add = (cookie, startAt, endAt) =>
    request('/api/shifts', { method: 'POST', cookie, body: { startAt, endAt } });
  assert.equal((await add(driver1, startAt, endAt)).status, 201);
  assert.equal((await add(driver2, slotsOn(to)[0], slotsOn(to)[1])).status, 201);
  assert.equal((await request('/api/driver-calendar', {
    method: 'PUT', cookie: driver2, body: { date: shiftDay(from), mode: 'off', ranges: [] },
  })).status, 204);
  const overview = (role, cookie, end = to) =>
    request(`/api/${role}-calendar-overview?from=${from}&to=${end}`, { cookie });
  assert.equal((await overview('owner', driver1)).status, 403);
  assert.equal((await overview('driver')).status, 401);
  assert.equal((await overview('owner', owner, shiftDay(from, 32))).status, 400);
  const own = await (await overview('driver', driver1)).json();
  assert.deepEqual(own.shifts, [{ driver: 'driver1', startAt, endAt }]);
  assert.deepEqual(own.daysOff, []);
  assert.deepEqual(own.drivers, [{ username: 'driver1', name: 'Driver 1' }]);
  const all = await (await overview('owner', owner)).json();
  assert.deepEqual(all.shifts, own.shifts);
  assert.deepEqual(all.daysOff, [{ driver: 'driver2', day: shiftDay(from) }]);
  assert.equal(all.drivers.length, 2);
});

test('daily choices remain separate by driver and date, survive reopening, and appear for the owner', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-day-availability-'));
  const filename = join(directory, 'taxi.sqlite');
  const date = tomorrow();
  const next = shiftDay(date);
  const breaks = { mode: 'unavailable', ranges: [{ from: '14:00', to: '15:00' }] };
  const off = { mode: 'off', ranges: [] };
  try {
    const first = await listen(t, filename);
    try {
      const cookie = await first.login('driver1');
      for (const [day, availability] of [[date, breaks], [next, off]]) {
        assert.equal((await first.request('/api/driver-calendar', {
          method: 'PUT', cookie, body: { date: day, ...availability },
        })).status, 204);
      }
    } finally {
      await first.close();
    }

    const second = await listen(t, filename);
    try {
      const driver = await second.login('driver1');
      const other = await second.login('driver2');
      const owner = await second.login('owner');
      const day = async (date, cookie) =>
        (await second.request(`/api/driver-calendar?date=${date}`, { cookie })).json();
      assert.deepEqual((await day(date, driver)).availability, breaks);
      assert.deepEqual((await day(next, driver)).availability, off);
      assert.deepEqual((await day(next, driver)).shifts, []);
      assert.equal((await day(next, other)).availability, null);
      const { drivers } = await (await second.request(`/api/owner-calendar?date=${next}`, { cookie: owner })).json();
      assert.deepEqual(drivers.find(({ username }) => username === 'driver1').availability, off);
      const startAt = addMinutes(slotsOn(next)[0], 600);
      assert.equal((await second.request('/api/shifts', {
        method: 'POST', cookie: driver, body: { startAt, endAt: addMinutes(startAt, 60) },
      })).status, 201);
      assert.equal((await day(next, driver)).availability, null);
      assert.deepEqual((await day(date, driver)).availability, breaks);
    } finally {
      await second.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('integrated reservations block the driver from departure through return to base', async (t) => {
  const integrationKey = 'test-secret';
  let now = new Date().toISOString();
  const { request, login } = await listen(t, ':memory:', null, { integrationKey, clock: () => now });
  const cookie = await login('driver1');
  const pickupAt = timeTomorrow('10');
  const date = localDay(pickupAt);
  const startAt = addMinutes(pickupAt, -15);
  const endAt = addMinutes(pickupAt, 115);
  const drivers = ['driver1'];
  const times = { approachMinutes: 15, rideMinutes: 65, returnMinutes: 20, drivers };
  const integrated = (action, body, authorization = `Bearer ${integrationKey}`) =>
    request(`/api/integration/${action}`, { method: 'POST', body, authorization });
  assert.equal((await integrated('availability', { date, ...times }, 'Bearer wrong')).status, 403);
  assert.equal((await integrated('availability', { date, ...times, returnMinutes: -1 })).status, 400);
  assert.equal((await request('/api/bookings', { method: 'POST', body: booking(pickupAt) })).status, 403);
  const shift = await request('/api/shifts', { method: 'POST', cookie, body: { startAt, endAt } });
  assert.equal(shift.status, 201);
  const readSlots = async () => (await (await integrated('availability', { date, ...times })).json()).slots;
  assert.deepEqual(await readSlots(), [pickupAt, addMinutes(pickupAt, 30)]);
  const appRide = { email: null, distanceMeters: 1000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] };
  const payload = { ...booking(pickupAt), ...times, appRide, requestId: 'test-quote', priceCzk: 420 };
  assert.equal((await integrated('bookings', payload)).status, 403);
  payload.phone = '999000000001';
  const booked = await integrated('bookings', payload);
  assert.equal(booked.status, 201);
  const retry = await integrated('bookings', payload);
  assert.equal(retry.status, 200);
  assert.deepEqual(await retry.json(), await booked.json());
  assert.deepEqual(await readSlots(), []);
  const nextRide = { ...payload, requestId: 'during-return', pickupAt: addMinutes(pickupAt, 90), rideMinutes: 10, returnMinutes: 0 };
  const shortRideSlots = await integrated('availability', { date, approachMinutes: 15, rideMinutes: 10, returnMinutes: 0, drivers });
  assert.ok(!(await shortRideSlots.json()).slots.includes(nextRide.pickupAt));
  assert.equal((await integrated('bookings', nextRide)).status, 409);
  const afterReturn = await integrated('bookings', {
    ...nextRide, requestId: 'after-return', approachMinutes: 5,
  });
  assert.equal(afterReturn.status, 201);
  const calendar = await request(`/api/driver-calendar?date=${date}`, { cookie });
  const [reservation] = (await calendar.json()).bookings;
  assert.deepEqual([reservation.busyFrom, reservation.pickupAt, reservation.dropoffAt, reservation.endAt, reservation.priceCzk],
    [startAt, pickupAt, addMinutes(pickupAt, 65), addMinutes(pickupAt, 85), 420]);
  const owner = await login('owner');
  const overview = await (await request(`/api/owner-calendar?date=${date}`, { cookie: owner })).json();
  const assigned = overview.drivers.find(({ username }) => username === 'driver1');
  assert.equal(assigned.bookings.length, 2);
  assert.equal(assigned.bookings[0].source, 'app-demo');
  assert.equal(assigned.bookings[0].phone, payload.phone);
  assert.deepEqual(assigned.free, [{ startAt: addMinutes(pickupAt, 100), endAt }]);
  assert.deepEqual(overview.drivers.find(({ username }) => username === 'driver2').shifts, []);
  const due = async (driver) => (await (await integrated('due', { driver })).json()).bookings;
  now = addMinutes(startAt, -1);
  assert.deepEqual(await due('driver1'), []);
  now = startAt;
  assert.deepEqual((await due('driver1')).map(({ requestId, phone, email }) => ({ requestId, phone, email })),
    [{ requestId: 'test-quote', phone: payload.phone, email: null }]);
  assert.deepEqual(await due('driver2'), []);
  now = endAt;
  assert.deepEqual(await due('driver1'), []);

  const phone = { ...booking(addMinutes(pickupAt, 110)), startAt: addMinutes(pickupAt, 100), endAt, note: 'Taxametr' };
  const writePhone = (cookie, body) => request('/api/phone-bookings', { method: 'POST', cookie, body });
  assert.equal((await writePhone(cookie, { ...phone, driver: 'driver2' })).status, 403);
  assert.equal((await writePhone(owner, { ...phone, driver: 'driver1' })).status, 201);
  assert.equal((await writePhone(cookie, phone)).status, 409);
  now = phone.startAt;
  assert.deepEqual(await due('driver1'), []);
  const owned = await (await request(`/api/driver-calendar?date=${date}`, { cookie })).json();
  assert.equal(owned.bookings.find(({ source }) => source === 'phone').note, 'Taxametr');
});

test('only the owner can see all shifts, including one scheduled a year ahead across midnight', async (t) => {
  const { request, login } = await listen(t);
  const owner = await login('owner');
  const driver = await login('driver1');
  const day = shiftDay(localDay(Date.now()), 366);
  const next = shiftDay(day);
  const startAt = slotsOn(day).at(-1);
  const midnight = slotsOn(next)[0];
  const endAt = addMinutes(midnight, 60);
  const saved = await request('/api/shifts', { method: 'POST', cookie: driver, body: { startAt, endAt } });
  assert.equal(saved.status, 201);
  const overview = (date, cookie) => request(`/api/owner-calendar?date=${date}`, { cookie });
  assert.equal((await overview(day)).status, 401);
  assert.equal((await overview(day, driver)).status, 403);
  assert.equal((await overview('2026-02-31', owner)).status, 400);
  assert.equal((await request(`/api/availability?date=${day}`)).status, 400);
  for (const [date, from, to] of [[day, startAt, midnight], [next, midnight, endAt]]) {
    const response = await overview(date, owner);
    assert.equal(response.status, 200);
    const { drivers } = await response.json();
    const entry = drivers.find(({ username }) => username === 'driver1');
    assert.deepEqual(entry.shifts, [await saved.clone().json()]);
    assert.deepEqual(entry.free, [{ startAt: from, endAt: to }]);
    assert.deepEqual(entry.bookings, []);
  }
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
  const first = await listen(t, filename);
  try {
    const owner = await first.login('owner');
    const created = await first.request('/api/drivers', {
      method: 'POST', cookie: owner, body: { username: 'jan', name: 'Jan Novák' },
    });
    assert.equal(created.status, 201);
    const { username, code } = await created.json();
    const cookie = await first.login('driver1');
    const start = timeTomorrow('10');
    assert.equal((await first.request('/api/shifts', { method: 'POST', cookie, body: {
      startAt: start, endAt: addMinutes(start, 60),
    } })).status, 201);
    assert.equal((await first.request('/api/bookings', { method: 'POST', body: booking(start) })).status, 201);
    await first.close();
    const reopened = await listen(t, filename);
    try {
      const read = async (path, username) =>
        (await reopened.request(path, { cookie: await reopened.login(username) })).json();
      assert.equal((await read('/api/bookings', 'owner')).length, 1);
      assert.equal((await read('/api/shifts', 'driver1')).length, 1);
      const signedIn = await reopened.request('/api/login', { method: 'POST', body: { username, code } });
      assert.equal(signedIn.status, 200);
      assert.equal((await signedIn.json()).user.name, 'Jan Novák');
    } finally {
      await reopened.close();
    }
  } finally {
    await first.close();
    await rm(dir, { recursive: true });
  }
});

test('upgrading an existing database preserves unassigned bookings', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'taxi-migration-'));
  const filename = join(dir, 'old.sqlite');
  try {
    const db = new DatabaseSync(filename);
    try {
      db.exec(`CREATE TABLE bookings (
        id INTEGER PRIMARY KEY, customer TEXT NOT NULL, phone TEXT NOT NULL,
        pickup TEXT NOT NULL, destination TEXT NOT NULL, pickup_at TEXT NOT NULL, created_at TEXT NOT NULL
      ) STRICT;
      INSERT INTO bookings VALUES (7, 'Test', '123456789', 'A', 'B', '2026-03-01T10:00:00.000Z', '2026-02-01T10:00:00.000Z');`);
    } finally {
      db.close();
    }
    const { login, request, close } = await listen(t, filename);
    try {
      const response = await request('/api/bookings', { cookie: await login('owner') });
      const [legacy] = await response.json();
      assert.equal(legacy.id, 7);
      assert.equal(legacy.driver, null);
      assert.equal(legacy.endAt, null);
      const overview = await request('/api/owner-calendar?date=2026-03-01', { cookie: await login('owner') });
      assert.equal(overview.status, 200);
      assert.deepEqual((await overview.json()).unassigned.map(({ id }) => id), [7]);
    } finally {
      await close();
    }
  } finally {
    await rm(dir, { recursive: true });
  }
});
