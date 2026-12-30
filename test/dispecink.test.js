import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { addMinutes, calendarPeriod, hoursOn, localDay, pragueInstants, shiftDay, slotsOn } from '../public/calendar.js';
import { createApp } from '../src/server.js';
import { createStaffClient } from '../src/staff.js';
import { createServer } from 'node:http';
import { randomBytes } from 'node:crypto';

const accounts = new Map([
  ['owner', { role: 'owner', name: 'Owner', code: 'test-owner' }],
  ['driver1', { role: 'driver', name: 'Driver 1', code: 'test-driver-1' }],
  ['driver2', { role: 'driver', name: 'Driver 2', code: 'test-driver-2' }],
]);

async function listen(t, filename = ':memory:', publicUrl = null, options, testAccounts = accounts) {
  const upstreamStaff = options?.staff;
  const staff = upstreamStaff && {
    matches: upstreamStaff.matches,
    async request(method, path, body, query) {
      if (method === 'GET' && path === '/api/dispatch-staff/vehicle-claims') return Response.json({ claims: [] });
      if (method === 'GET' && ['/api/dispatch-staff/directory', '/api/driver/vehicles'].includes(path)) {
        const response = await upstreamStaff.request('GET', '/api/dispatch-staff/directory');
        if (!response.ok) return response;
        const directory = await response.json();
        const drivers = directory.drivers.map((driver) => ({ ...driver, id: driver.id ?? `fixture-${driver.username}` }));
        if (path === '/api/dispatch-staff/directory') return Response.json({ ...directory, drivers });
        return Response.json({ vehicles: drivers.map((driver) => ({
          id: `car-${driver.username}`, name: `Auto ${driver.name}`, plate: `TEST-${driver.username}`,
          employees: [{ id: driver.id }],
        })) });
      }
      return upstreamStaff.request(method, path, body, query);
    },
  };
  const server = createApp(filename, testAccounts, publicUrl, { ...options, ...(staff ? { staff } : {}) });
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
      method: 'POST', body: { username, code: testAccounts.get(username).code },
    });
    assert.equal(response.status, 200);
    assert.equal((await response.json()).user.role, testAccounts.get(username).role);
    return response.headers.get('set-cookie').split(';')[0];
  };
  let ownerSession;
  const ownerCookie = () => {
    ownerSession ??= login([...testAccounts].find(([, account]) => account.role === 'owner')[0]);
    return ownerSession;
  };
  async function vehicleFor(username) {
    const cookie = await ownerCookie();
    const fleet = await (await request('/api/fleet-status', { cookie })).json();
    const existing = fleet.vehicles.find((vehicle) => vehicle.drivers.some((driver) => driver.username === username));
    if (existing) return existing.id;
    assert.equal(fleet.local, true);
    const created = await request('/api/local-fleet', { method: 'PUT', cookie, body: {
      name: `Auto ${username}`, plate: `T${randomBytes(6).toString('hex')}`, drivers: [username],
    } });
    assert.equal(created.status, 200);
    return (await created.json()).id;
  }
  async function approveEntry(entry) {
    const cookie = await ownerCookie();
    const needsVehicle = entry.kind !== 'remove' && (entry.kind !== 'day' || entry.payload.intervals.length);
    const vehicleId = needsVehicle ? await vehicleFor(entry.driver) : undefined;
    return request('/api/owner-shift-requests/decision', {
      method: 'POST', cookie, body: { id: entry.id, approved: true, ...(vehicleId ? { vehicleId } : {}) },
    });
  }
  async function schedule({ cookie, body }) {
    const response = await request('/api/shifts', { method: 'POST', cookie, body });
    if (!response.ok) return response;
    const entry = await response.json();
    const approved = await approveEntry(entry);
    if (!approved.ok) return approved;
    const shifts = await (await request('/api/shifts', { cookie })).json();
    const shift = shifts.find((row) => row.startAt === body.startAt && row.endAt === body.endAt);
    assert.ok(shift);
    return Response.json(shift, { status: 201 });
  }
  async function saveDay({ cookie, body }) {
    const response = await request('/api/driver-calendar', { method: 'PUT', cookie, body });
    if (!response.ok) return response;
    const calendar = await (await request(`/api/driver-calendar?date=${body.date}`, { cookie })).json();
    const entry = calendar.requests.find((row) => row.kind === 'day' && row.status === 'pending'
      && row.payload.day === body.date);
    const approved = await approveEntry(entry);
    return approved.ok ? response : approved;
  }
  async function ownerShift({ method, cookie, body }) {
    const response = await request('/api/session', { cookie });
    const session = await response.json();
    const validDriver = (await (await request('/api/drivers', { cookie: await ownerCookie() })).json())
      .some(({ username }) => username === body.driver);
    const vehicleId = session.user?.role === 'owner' && validDriver ? await vehicleFor(body.driver) : undefined;
    const result = await request('/api/owner-shifts', {
      method, cookie, body: { ...body, ...(vehicleId ? { vehicleId } : {}) },
    });
    if (!result.ok) return result;
    const { vehicleId: ignored, ...shift } = await result.json();
    return Response.json(shift, { status: result.status });
  }
  return { request, login, close, base, schedule, saveDay, ownerShift, approveEntry, vehicleFor };
}

const future = (hours) => new Date(Date.now() + hours * 3600000).toISOString();
const tomorrow = () => shiftDay(localDay(Date.now()));

test('driver base is self-editable but service areas are owner-only and persist after reopen', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-planning-'));
  const file = join(directory, 'taxi.sqlite');
  const { request, login, close } = await listen(t, file);
  let reopened;
  t.after(async () => {
    if (reopened) await reopened.close();
    await close();
    await rm(directory, { recursive: true, force: true });
  });

  const owner = await login('owner');
  const driver = await login('driver1');
  const save = (cookie, body) => request('/api/driver-planning', { method: 'PUT', cookie, body });
  assert.equal((await request('/api/driver-planning')).status, 401);
  assert.equal((await save(driver, { driver: 'driver2', baseId: 'pohori' })).status, 403);
  assert.equal((await save(driver, { baseId: 'pohori', areas: ['pohori'] })).status, 403);
  assert.equal((await save(owner, { driver: 'driver1', baseId: 'trebechovice', areas: ['pohori', 'trebechovice'] })).status, 204);
  assert.equal((await save(driver, { baseId: 'invalid' })).status, 400);
  assert.equal((await save(driver, { baseId: 'pohori' })).status, 204);
  const bases = (await (await request('/api/driver-planning', { cookie: owner })).json()).bases;
  assert.equal(bases[0].address, 'Masarykovo náměstí 7, Třebechovice pod Orebem');
  assert.equal(bases[1].address, 'Pohoří 235, Pohoří u Dobrušky');
  const own = (await (await request('/api/driver-planning', { cookie: driver })).json()).drivers;
  assert.deepEqual(own, [{ username: 'driver1', name: 'Driver 1', baseId: 'pohori', areas: ['pohori', 'trebechovice'] }]);
  assert.equal((await save(owner, { driver: 'missing', baseId: 'pohori', areas: [] })).status, 400);
  assert.equal((await save(owner, { driver: 'driver1', baseId: 'pohori', areas: ['invalid'] })).status, 400);
  await close();
  reopened = await listen(t, file);
  const again = await reopened.login('driver1');
  assert.deepEqual((await (await reopened.request('/api/driver-planning', { cookie: again })).json()).drivers, own);
});

test('area integration returns only requested driver permissions and requires its own key', async (t) => {
  const { request, login } = await listen(t, ':memory:', null, { integrationKey: 'test-secret' });
  const owner = await login('owner');
  for (const [driver, areas] of [['driver1', ['pohori']], ['driver2', ['trebechovice']]]) {
    assert.equal((await request('/api/driver-planning', { method: 'PUT', cookie: owner, body: { driver, baseId: 'pohori', areas } })).status, 204);
  }
  const query = (authorization, drivers) => request('/api/integration/driver-areas', {
    method: 'POST', authorization, body: { drivers },
  });
  assert.equal((await query('Bearer wrong', ['driver1'])).status, 403);
  assert.equal((await query('Bearer test-secret', [])).status, 400);
  assert.deepEqual(await (await query('Bearer test-secret', ['driver1'])).json(), {
    drivers: [{ driver: 'driver1', areas: ['pohori'] }],
  });
});

test('a newly created telephone reservation triggers owner and assigned-employee SMS notifications', async (t) => {
  const day = localDay(Date.now());
  const smsCalls = [];
  let failDriver = false;
  const staff = {
    matches: () => false,
    request: async (_method, path) => {
      if (path === '/api/dispatch-staff/directory') {
        return Response.json({ drivers: [
          { username: 'driver1', name: 'Driver 1' }, { username: 'driver2', name: 'Driver 2' },
        ] });
      }
      if (path === '/api/dispatch-staff/sms-recipients') {
        return Response.json({ drivers: [
          { username: 'driver1', smsNotificationsEnabled: true, phones: ['+420777123456'] },
          { username: 'driver2', smsNotificationsEnabled: true, phones: ['+420777222222'] },
        ] });
      }
      assert.fail(`Unexpected staff request: ${path}`);
    },
  };
  const smsSender = {
    configured: true,
    send: async (to, message) => {
      smsCalls.push({ to, message });
      if (failDriver && to === '+420777222222') throw new Error('test SMS failure');
    },
  };
  const clock = () => pragueInstants(`${day}T15:01`)[0];
  const { request, login, ownerShift } = await listen(t, ':memory:', null, { staff, smsSender, clock });
  const owner = await login('owner');
  const pickupAt = pragueInstants(`${shiftDay(day)}T16:00`)[0];
  const startAt = addMinutes(pickupAt, -10);
  const endAt = addMinutes(pickupAt, 60);
  assert.equal((await ownerShift({
    method: 'POST', cookie: owner, body: { driver: 'driver1', startAt, endAt },
  })).status, 201);
  assert.equal((await ownerShift({
    method: 'POST', cookie: owner, body: { driver: 'driver2', startAt, endAt },
  })).status, 201);

  const response = await request('/api/phone-bookings', {
    method: 'POST',
    cookie: owner,
    body: {
      driver: 'driver1', pickupAt, startAt, endAt, customer: 'Jan Novák',
      phone: '+420777111222', pickup: 'Třebechovice', destination: 'Hradec Králové',
    },
  });
  assert.equal(response.status, 201);
  const { id, smsWarning } = await response.json();
  assert.equal(smsWarning, undefined);
  assert.deepEqual(smsCalls.map(({ to }) => to), ['+420777182346', '+420777123456']);
  assert.match(smsCalls[0].message, /Třebechovice → Hradec Králové/);
  assert.match(smsCalls[1].message, /nová rezervace na zítra/);

  smsCalls.length = 0;
  assert.equal((await request('/api/booking-driver', {
    method: 'PUT', cookie: owner, body: { id, driver: 'driver2', expectedDriver: 'driver1' },
  })).status, 200);
  assert.deepEqual(smsCalls.map(({ to }) => to), ['+420777123456', '+420777222222']);
  assert.match(smsCalls[0].message, /předána jinému řidiči/);
  assert.match(smsCalls[1].message, /přidělena rezervace/);
  smsCalls.length = 0;
  failDriver = true;
  const cancel = () => request('/api/cancel-booking', { method: 'POST', cookie: owner, body: { id } });
  const cancelled = await cancel();
  assert.equal(cancelled.status, 200);
  assert.match((await cancelled.json()).smsWarning, /SMS se nepodařilo/);
  assert.equal((await cancel()).status, 200);
  assert.deepEqual(smsCalls.map(({ to }) => to), ['+420777222222']);
  assert.match(smsCalls[0].message, /rezervace byla zrušena/);
});

test('employee shift requests notify the owner and report SMS failures without losing requests', async (t) => {
  const messages = [];
  let fail = false;
  const smsSender = {
    configured: true,
    send: async (to, message) => {
      if (fail) throw new Error('test SMS failure');
      messages.push({ to, message });
    },
  };
  const { request, login } = await listen(t, ':memory:', null, { smsSender });
  const driver = await login('driver1');
  const date = tomorrow();
  const startAt = slotsOn(date)[1];
  const endAt = addMinutes(startAt, 60);
  const add = (cookie, start, end) => request('/api/shifts', {
    method: 'POST', cookie, body: { startAt: start, endAt: end },
  });
  const created = await add(driver, startAt, endAt);
  assert.equal(created.status, 201);
  assert.equal((await created.json()).smsWarning, undefined);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, '+420777182346');
  assert.match(messages[0].message, /Driver 1 odeslal žádost o směnu/);
  assert.equal((await add(driver, endAt, startAt)).status, 400);
  assert.equal(messages.length, 1);

  const day = shiftDay(date);
  const save = await request('/api/driver-calendar', {
    method: 'PUT', cookie: driver, body: { date: day, mode: 'all-day', ranges: [] },
  });
  assert.equal(save.status, 204);
  assert.match(messages.at(-1).message, new RegExp(day));
  const target = shiftDay(day);
  const copy = await request('/api/driver-calendar/copy', {
    method: 'POST', cookie: driver, body: { sourceDate: day, dates: [target] },
  });
  assert.equal(copy.status, 200);
  assert.match(messages.at(-1).message, new RegExp(target));
  assert.equal(messages.length, 3);

  fail = true;
  const failed = await add(driver, addMinutes(startAt, 180), addMinutes(endAt, 180));
  assert.equal(failed.status, 201);
  assert.match((await failed.json()).smsWarning, /SMS majiteli se nepodařilo/);
  assert.ok((await (await request('/api/shift-requests', { cookie: driver })).json())
    .some((entry) => entry.startAt === addMinutes(startAt, 180) && entry.status === 'pending'));
  assert.deepEqual(await (await request('/api/shifts', { cookie: driver })).json(), []);
  const failedDay = shiftDay(target);
  const failedSave = await request('/api/driver-calendar', {
    method: 'PUT', cookie: driver, body: { date: failedDay, mode: 'all-day', ranges: [] },
  });
  assert.equal(failedSave.status, 204);
  assert.equal(failedSave.headers.get('X-Shift-Sms-Warning'), '1');
});

test('public dispatcher assets expose area names but not precise base addresses', async (t) => {
  const { request } = await listen(t);
  const response = await request('/dispatch-bases.js');
  assert.equal(response.status, 200);
  const script = await response.text();
  assert.match(script, /Třebechovice pod Orebem/);
  assert.match(script, /Pohoří u Dobrušky/);
  assert.doesNotMatch(script, /Masarykovo náměstí 7|Pohoří 235/);
  const wallets = await request('/wallets.js');
  assert.equal(wallets.status, 200);
  assert.match(wallets.headers.get('content-type'), /text\/javascript/);
});

test('owner workspace retains the previous terms PDF without inventing publication dates', async (t) => {
  const { request } = await listen(t);
  const html = await (await request('/')).text();
  assert.match(html, /Archiv obchodních podmínek/);
  assert.match(html, /Začátek i konec zveřejnění: nezjištěno/);
  const pdf = await request('/vop-predchozi.pdf');
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /application\/pdf/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
});

test('owner workspace retains the previous terms PDF without inventing publication dates', async (t) => {
  const { request } = await listen(t);
  const html = await (await request('/')).text();
  assert.match(html, /Archiv obchodních podmínek/);
  assert.match(html, /Začátek i konec zveřejnění: nezjištěno/);
  const pdf = await request('/vop-predchozi.pdf');
  assert.equal(pdf.status, 200);
  assert.match(pdf.headers.get('content-type'), /application\/pdf/);
  assert.equal(Buffer.from(await pdf.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
});

test('owner can add future shifts for active drivers but drivers cannot use owner shift assignment', async (t) => {
  const { request, login, ownerShift } = await listen(t);
  const owner = await login('owner');
  const driver = await login('driver1');
  const startAt = future(48);
  const endAt = future(56);
  const add = (cookie, body) => ownerShift({ method: 'POST', cookie, body });

  assert.equal((await ownerShift({ method: 'POST', body: { driver: 'driver1', startAt, endAt } })).status, 401);
  assert.equal((await add(driver, { driver: 'driver1', startAt, endAt })).status, 403);
  assert.equal((await add(owner, { driver: 'missing', startAt, endAt })).status, 400);
  assert.equal((await add(owner, { driver: 'driver1', startAt: 'invalid', endAt })).status, 400);
  assert.equal((await add(owner, { driver: 'driver1', startAt: endAt, endAt: startAt })).status, 400);
  const created = await add(owner, { driver: 'driver1', startAt, endAt });
  assert.equal(created.status, 201);
  const original = await created.json();
  assert.deepEqual(original, { id: 1, startAt, endAt });

  const pickupAt = future(52);
  assert.equal((await request('/api/phone-bookings', { method: 'POST', cookie: owner, body: {
    ...booking(pickupAt), driver: 'driver1', startAt: future(51), endAt: future(53),
  } })).status, 201);

  const replace = (body) => ownerShift({ method: 'PUT', cookie: owner, body: { id: 1, ...body } });
  const adjustedStart = future(50);
  assert.equal((await replace({ driver: 'driver1', startAt: adjustedStart, endAt })).status, 200);
  assert.equal((await replace({ driver: 'driver1', startAt: future(52), endAt })).status, 409);
  assert.equal((await replace({ driver: 'driver2', startAt, endAt })).status, 409);
  assert.equal((await add(owner, { driver: 'driver1', startAt: future(52), endAt: future(60) })).status, 409);

  const date = localDay(adjustedStart);
  const calendar = await request(`/api/owner-calendar?date=${date}`, { cookie: owner }).then((response) => response.json());
  const shifts = calendar.drivers.find(({ username }) => username === 'driver1').shifts;
  assert.equal(shifts.length, 1);
  assert.equal(shifts[0].id, original.id);
  assert.equal(shifts[0].startAt, adjustedStart);
  assert.equal(shifts[0].endAt, endAt);
});

test('planned assignments enforce areas and own-base coverage at booking time, keeping DEMO isolated', async (t) => {
  const key = 'x'.repeat(32);
  const { request, login, schedule, saveDay } = await listen(t, ':memory:', null, { integrationKey: key });
  const owner = await login('owner');
  const drivers = ['driver1', 'driver2'];
  const date = tomorrow();
  const pickupAt = addMinutes(slotsOn(date)[0], 12 * 60);
  const payload = {
    ...booking(pickupAt), phone: '420777111222', requestId: 'planned-base-1', drivers, priceCzk: 420,
    approachMinutes: 10, rideMinutes: 60, returnMinutes: 10,
    areaId: 'trebechovice',
    routePlans: [
      { baseId: 'trebechovice', approachMinutes: 10, rideMinutes: 60, returnMinutes: 10 },
      { baseId: 'pohori', approachMinutes: 50, rideMinutes: 60, returnMinutes: 80 },
    ],
    appRide: { email: null, distanceMeters: 1000, billableMeters: 0, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
    payment: { mode: 'cash' },
  };
  const integrated = (action, body) => request(`/api/integration/${action}`, {
    method: 'POST', authorization: `Bearer ${key}`, body,
  });
  const settings = (driver, areas) => request('/api/driver-planning', {
    method: 'PUT', cookie: owner, body: { driver, baseId: driver === 'driver1' ? 'pohori' : 'trebechovice', areas },
  });
  for (const username of drivers) {
    const cookie = await login(username);
    assert.equal((await schedule({ method: 'POST', cookie, body: {
      startAt: addMinutes(pickupAt, -55), endAt: addMinutes(pickupAt, 120),
    } })).status, 201);
  }
  const availability = () => integrated('availability', { ...payload, date, time: '12:00' });
  assert.deepEqual((await (await availability()).json()).slots, []);
  await settings('driver1', ['pohori']);
  await settings('driver2', []);
  assert.deepEqual((await (await availability()).json()).slots, []);
  await settings('driver1', ['trebechovice', 'pohori']);
  assert.deepEqual((await (await availability()).json()).slots, []);
  const firstDriver = await login('driver1');
  assert.equal((await saveDay({ method: 'PUT', cookie: firstDriver, body: {
    date, mode: 'all-day', ranges: [],
  } })).status, 204);
  assert.deepEqual((await (await availability()).json()).slots, [pickupAt]);
  await settings('driver1', ['pohori']);
  assert.equal((await integrated('bookings', payload)).status, 409);
  await settings('driver1', ['trebechovice', 'pohori']);
  const demo = await integrated('bookings', {
    ...payload, phone: '999000000001', requestId: 'planned-demo', payment: { mode: 'cash', demoVersion: 0 },
  });
  assert.equal(demo.status, 201);
  assert.deepEqual((await (await availability()).json()).slots, [pickupAt]);
  const booked = await integrated('bookings', payload);
  assert.equal(booked.status, 201);
  const saved = await booked.json();
  assert.deepEqual([saved.baseId, saved.busyFrom, saved.endAt, saved.dropoffAt],
    ['pohori', addMinutes(pickupAt, -50), addMinutes(pickupAt, 140), addMinutes(pickupAt, 60)]);
  assert.deepEqual(await (await integrated('bookings', payload)).json(), saved);
  const calendar = await request(`/api/owner-calendar?date=${date}`, { cookie: owner }).then((response) => response.json());
  const calendarBooking = calendar.drivers.flatMap(({ bookings }) => bookings).find(({ id }) => id === saved.id);
  assert.deepEqual(calendarBooking.pickupCoordinates, [15, 50]);
  assert.deepEqual(calendarBooking.destinationCoordinates, [16, 50]);
  assert.deepEqual((await (await availability()).json()).slots, []);
  // An owner can still manually assign an out-of-area driver with a covering shift.
  await settings('driver2', ['pohori']);
  const phoneBooking = await request('/api/phone-bookings', { method: 'POST', cookie: owner, body: {
    ...booking(pickupAt), driver: 'driver2', startAt: addMinutes(pickupAt, -10), endAt: addMinutes(pickupAt, 100),
  } });
  assert.equal(phoneBooking.status, 201);
  const phoneId = (await phoneBooking.json()).id;
  const move = () => request('/api/booking-driver', { method: 'PUT', cookie: owner, body: {
    id: saved.id, driver: 'driver2', expectedDriver: 'driver1',
  } });
  assert.equal((await move()).status, 409);
  assert.equal((await request('/api/cancel-booking', { method: 'POST', cookie: owner, body: { id: phoneId } })).status, 200);
  assert.equal((await request('/api/driver-planning', { method: 'PUT', cookie: owner, body: {
    driver: 'driver2', baseId: 'pohori', areas: ['pohori'],
  } })).status, 204);
  assert.equal((await move()).status, 409);
  await settings('driver2', ['pohori']);
  assert.equal((await move()).status, 200);
  const moved = (await (await request('/api/bookings', { cookie: owner })).json()).find(({ id }) => id === saved.id);
  assert.deepEqual([moved.driver, moved.busyFrom, moved.endAt, moved.priceCzk],
    ['driver2', addMinutes(pickupAt, -10), addMinutes(pickupAt, 70), 420]);
  const invalid = await integrated('availability', { ...payload, date, routePlans: [payload.routePlans[0]] });
  assert.equal(invalid.status, 400);
  const simultaneous = await Promise.all(['planned-race-a', 'planned-race-b'].map((requestId) =>
    integrated('bookings', { ...payload, areaId: 'pohori', requestId })));
  assert.deepEqual(simultaneous.map(({ status }) => status).sort(), [201, 409]);
});

test('a planned card hold expires at the selected home-base departure, without marking payment paid', async (t) => {
  const pickupAt = addMinutes(slotsOn(tomorrow())[0], 12 * 60);
  let now = addMinutes(pickupAt, -130);
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret', clock: () => now });
  const owner = await login('owner');
  const driver = await login('driver1');
  assert.equal((await request('/api/driver-planning', { method: 'PUT', cookie: owner, body: {
    driver: 'driver1', baseId: 'pohori', areas: ['trebechovice'],
  } })).status, 204);
  assert.equal((await schedule({ method: 'POST', cookie: driver, body: {
    startAt: addMinutes(now, 1), endAt: addMinutes(pickupAt, 150),
  } })).status, 201);
  const call = (action, body) => request(`/api/integration/${action}`, {
    method: 'POST', authorization: 'Bearer test-secret', body,
  });
  const phone = '420777111222';
  const departure = addMinutes(pickupAt, -125);
  const booked = await call('bookings', {
    ...booking(pickupAt), phone, requestId: 'own-base-card-deadline', priceCzk: 420,
    drivers: ['driver1'], approachMinutes: 10, rideMinutes: 60, returnMinutes: 60, areaId: 'trebechovice',
    routePlans: [
      { baseId: 'trebechovice', approachMinutes: 10, rideMinutes: 60, returnMinutes: 60 },
      { baseId: 'pohori', approachMinutes: 125, rideMinutes: 60, returnMinutes: 60 },
    ],
    payment: { mode: 'card-now' },
    appRide: { email: null, distanceMeters: 10000, billableMeters: 2000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
  });
  assert.equal(booked.status, 201);
  assert.equal((await booked.json()).busyFrom, departure);
  const list = async () => (await (await call('customer-reservations', { phone })).json()).reservations;
  assert.equal((await list())[0].payment.holdUntil, departure);
  assert.equal((await list())[0].payment.state, 'held');
  now = departure;
  const expired = (await list())[0];
  assert.equal(expired.payment.state, 'expired');
  assert.ok(!(await (await call('due', { driver: 'driver1' })).json()).bookings.length);
});

test('verified website bookings use real capacity and retain taximeter pricing and contact email', async (t) => {
  const pickupAt = addMinutes(slotsOn(tomorrow())[0], 12 * 60);
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret' });
  const owner = await login('owner');
  const driver = await login('driver1');
  await request('/api/driver-planning', { method: 'PUT', cookie: owner, body: {
    driver: 'driver1', baseId: 'pohori', areas: ['trebechovice'],
  } });
  await schedule({ method: 'POST', cookie: driver, body: {
    startAt: addMinutes(pickupAt, -100), endAt: addMinutes(pickupAt, 180),
  } });
  const data = { ...booking(pickupAt), phone: '420777111222', email: 'guest@example.cz',
    requestId: 'web-verified-test', drivers: ['driver1'], areaId: 'trebechovice',
    routePlans: [
      { baseId: 'trebechovice', approachMinutes: 10, rideMinutes: 60, returnMinutes: 30 },
      { baseId: 'pohori', approachMinutes: 50, rideMinutes: 60, returnMinutes: 80 },
    ], priceCzk: 1, payment: { mode: 'card-now' } };
  const send = (body = data, authorization = 'Bearer test-secret') =>
    request('/api/integration/web-bookings', { method: 'POST', authorization, body });
  assert.equal((await send(data, 'Bearer wrong')).status, 403);
  assert.equal((await send({ ...data, email: '' })).status, 400);
  const booked = await send();
  assert.equal(booked.status, 201);
  const saved = await booked.json();
  assert.deepEqual(await (await send()).json(), saved);
  const row = (await (await request('/api/bookings', { cookie: owner })).json())[0];
  assert.deepEqual([row.source, row.busyFrom, row.endAt, row.priceCzk, row.paymentMode],
    ['web', addMinutes(pickupAt, -50), addMinutes(pickupAt, 140), null, null]);
  assert.match(row.note, /guest@example\.cz/);
  const conflict = await send({ ...data, requestId: 'web-other-request' });
  assert.equal(conflict.status, 409);
  const due = await request('/api/integration/due', { method: 'POST', authorization: 'Bearer test-secret', body: { driver: 'driver1' } });
  assert.deepEqual((await due.json()).bookings, []);
  assert.equal((await request('/api/cancel-booking', { method: 'POST', cookie: owner, body: { id: saved.id } })).status, 200);
  assert.equal((await send({ ...data, requestId: 'web-after-cancel' })).status, 201);
});

test('telephone route calculation uses the saved base and protects driver identity, while times remain manually editable', async (t) => {
  const pickupAt = addMinutes(slotsOn(tomorrow())[0], 12 * 60);
  const routePlans = [
    { baseId: 'trebechovice', approachMinutes: 20, rideMinutes: 180, returnMinutes: 160 },
    { baseId: 'pohori', approachMinutes: 40, rideMinutes: 180, returnMinutes: 180 },
  ];
  const calls = [];
  const staff = {
    matches: () => false,
    request: async (method, path, body) => {
      if (path === '/api/dispatch-staff/directory') return Response.json({ drivers: [
        { username: 'driver1', name: 'Driver 1', version: 0 },
        { username: 'driver2', name: 'Driver 2', version: 0 },
      ] });
      if (path === '/api/dispatch-staff/login') return Response.json({ username: body.username, name: 'Driver 1', version: 0 });
      assert.equal(path, '/api/dispatch-staff/route-plan');
      calls.push(body);
      return Response.json({
        baseId: body.baseId, areaId: 'pohori', routePlans, pickupAt,
        busyFrom: addMinutes(pickupAt, -40), dropoffAt: addMinutes(pickupAt, 180), endAt: addMinutes(pickupAt, 360),
      });
    },
  };
  const { request, login, schedule } = await listen(t, ':memory:', null, { staff });
  const owner = await login('owner');
  const driver = await login('driver1');
  const plan = (cookie, body) => request('/api/phone-route-plan', { method: 'POST', cookie, body });
  const body = { driver: 'driver1', baseId: 'trebechovice', pickupAt,
    pickupCoords: { lat: 50, lon: 15 }, destinationCoords: { lat: 50.1, lon: 14.3 }, reserveMinutes: 10 };
  assert.equal((await plan(null, body)).status, 401);
  assert.equal((await plan(owner, body)).status, 409);
  assert.equal((await request('/api/driver-planning', { method: 'PUT', cookie: owner, body: {
    driver: 'driver1', baseId: 'pohori', areas: ['pohori'],
  } })).status, 204);
  assert.equal((await plan(driver, { ...body, driver: 'driver2' })).status, 403);
  assert.equal((await plan(owner, { ...body, pickupCoords: null })).status, 400);
  assert.equal((await plan(owner, { ...body, reserveMinutes: 181 })).status, 400);
  assert.equal(calls.length, 0);
  const response = await plan(driver, body);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).baseId, 'pohori');
  assert.deepEqual(calls, [{ pickupCoords: body.pickupCoords, destinationCoords: body.destinationCoords, pickupAt, baseId: 'pohori', reserveMinutes: 10 }]);
  assert.equal((await schedule({ method: 'POST', cookie: driver, body: {
    startAt: addMinutes(pickupAt, -60), endAt: addMinutes(pickupAt, 400),
  } })).status, 201);
  const generated = await request('/api/phone-bookings', { method: 'POST', cookie: driver, body: {
    ...booking(pickupAt), startAt: addMinutes(pickupAt, -40), endAt: addMinutes(pickupAt, 360), routePlans, areaId: 'pohori',
  } });
  assert.equal(generated.status, 201);
  const generatedId = (await generated.json()).id;
  const automatic = (await (await request(`/api/driver-calendar?date=${localDay(pickupAt)}`, { cookie: driver })).json()).bookings[0];
  assert.equal(automatic.dropoffAt, addMinutes(pickupAt, 180));
  assert.equal((await request('/api/cancel-booking', { method: 'POST', cookie: owner, body: { id: generatedId } })).status, 200);
  assert.equal((await request('/api/driver-planning', { method: 'PUT', cookie: owner, body: {
    driver: 'driver1', baseId: 'pohori', areas: ['trebechovice'],
  } })).status, 204);
  assert.equal((await plan(driver, body)).status, 403);
  assert.equal((await plan(owner, body)).status, 200);
  assert.equal((await request('/api/phone-bookings', { method: 'POST', cookie: driver, body: {
    ...booking(pickupAt), startAt: addMinutes(pickupAt, -40), endAt: addMinutes(pickupAt, 360), routePlans, areaId: 'pohori',
  } })).status, 403);
  const manual = { ...booking(pickupAt), startAt: addMinutes(pickupAt, -50), endAt: addMinutes(pickupAt, 380) };
  assert.equal((await request('/api/phone-bookings', { method: 'POST', cookie: driver, body: manual })).status, 201);
  const day = await (await request(`/api/driver-calendar?date=${localDay(pickupAt)}`, { cookie: driver })).json();
  assert.equal(day.bookings[0].busyFrom, manual.startAt);
  assert.equal(day.bookings[0].endAt, manual.endAt);
});

test('shared staff management is owner-only and calendar login uses the existing driver identity', async (t) => {
  const key = 'x'.repeat(32);
  let version = 0;
  let financialRequests = 0;
  const financialDetailRequests = [];
  const eetRequests = [];
  let voucherPresetAmountsCzk = [300, 500, 1000, 2000];
  let serviceAreas = { mode: 'nearest', polygons: {} };
  const financialSummary = {
    generatedAt: '2025-01-01T00:00:00.000Z',
    rides: { count: 1, revenueCzk: 100, cashCzk: 100, cardCzk: 0, walletCzk: 0 },
    wallets: { accounts: 0, positiveAccounts: 0, balanceCzk: 0, reservedCzk: 0, rideReservedCzk: 0,
      refundReservedCzk: 0, availableCzk: 0, balances: {} },
    topups: { count: 0, pendingCount: 0, failedCount: 0, paidCzk: 0, refundedCzk: 0,
      netReceivedCzk: 0, bonusCzk: 0 },
    vouchers: { soldCount: 0, paidCzk: 0, bonusCzk: 0, valueCzk: 0, outstandingCount: 0,
      outstandingCzk: 0, redeemedCount: 0, invalidCount: 0, cancelledCount: 0, refundedCount: 0, pendingCount: 0 },
    discounts: { count: 0, amountCzk: 0 },
    rideCredit: { amountCzk: 0 },
    refunds: { count: 0, amountCzk: 0, pendingCount: 0, pendingCzk: 0 },
  };
  const upstream = createServer(async (req, res) => {
    assert.equal(req.headers['x-taxi-staff-authorization'], `Bearer ${key}`);
    res.setHeader('Content-Type', 'application/json');
    const employee = { id: 'employee-123', username: 'employee-test', name: 'Test Driver', version };
    if (req.url === '/api/dispatch-staff/login') {
      const body = JSON.parse((await Array.fromAsync(req)).join(''));
      assert.deepEqual(body, { username: 'nickname', password: 'shared-test-password' });
      return res.end(JSON.stringify(employee));
    }
    if (req.url === '/api/dispatch-staff/directory') return res.end(JSON.stringify({ drivers: [employee] }));
    if (req.url === '/api/dispatch-staff/sms-recipients') {
      return res.end(JSON.stringify({ drivers: [
        { username: 'employee-test', smsNotificationsEnabled: true, phones: ['+420777123456'] },
      ] }));
    }
    if (req.url.startsWith('/api/dispatch-staff/eet/')) {
      const body = req.method === 'POST' ? JSON.parse((await Array.fromAsync(req)).join('')) : null;
      eetRequests.push({ method: req.method, url: req.url, body });
      if (req.url === '/api/dispatch-staff/eet/status') {
        return res.end(JSON.stringify({
          environment: 'playground', unitId: '859733', registerId: 'taxi-app',
          enabled: true, productionEnabled: false, sendingEnabled: true,
          configurationErrors: [], certificate: { ready: true, expiresAt: '2027-12-28T00:00:00.000Z', warningDays: null },
          counts: { queued: 0, sending: 0, accepted: 1, failed: 0, rejected: 0 },
        }));
      }
      if (req.url.startsWith('/api/dispatch-staff/eet/events/')) {
        return res.end(JSON.stringify({ queued: true }));
      }
      return res.end(JSON.stringify({ events: [] }));
    }
    if (req.url === '/api/dispatch-staff/financial/summary') {
      financialRequests++;
      return res.end(JSON.stringify(financialSummary));
    }
    if (req.url === '/api/dispatch-staff/financial/settings') {
      if (req.method === 'PUT') {
        voucherPresetAmountsCzk = JSON.parse((await Array.fromAsync(req)).join('')).voucherPresetAmountsCzk;
      }
      return res.end(JSON.stringify({ voucherPresetAmountsCzk }));
    }
    if (req.url === '/api/dispatch-staff/financial/vouchers/test/pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'inline; filename="darek-test.pdf"');
      return res.end('%PDF-test');
    }
    if (req.url === '/api/dispatch-staff/financial/vouchers/promotional/preview/pdf') {
      assert.equal(req.method, 'POST');
      assert.deepEqual(JSON.parse((await Array.fromAsync(req)).join('')), { valueCzk: 500 });
      res.setHeader('Content-Type', 'application/pdf');
      return res.end('%PDF-preview');
    }
    if (req.url === '/api/dispatch-staff/financial/vouchers/test/receipt/pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="potvrzeni-test.pdf"');
      return res.end('%PDF-receipt');
    }
    if (req.url === '/api/dispatch-staff/financial/topups/test/receipt/pdf') {
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', 'attachment; filename="dobiti-test.pdf"');
      return res.end('%PDF-topup');
    }
    if (req.url === '/api/dispatch-staff/financial/vouchers/series/test/zip') {
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="test.zip"');
      return res.end('zip-test');
    }
    if (req.url === '/api/dispatch-staff/financial/vouchers/missing/pdf') {
      res.statusCode = 404;
      return res.end(JSON.stringify({ error: 'Poukaz nebyl nalezen.' }));
    }
    if (req.url.startsWith('/api/dispatch-staff/financial/')) {
      const body = ['POST', 'PUT'].includes(req.method) ? JSON.parse((await Array.fromAsync(req)).join('')) : null;
      financialDetailRequests.push({ method: req.method, url: req.url, body });
      if (req.method === 'POST') res.statusCode = 202;
      if (req.url.startsWith('/api/dispatch-staff/financial/wallets')) {
        return res.end(JSON.stringify({ wallets: [{
          customerName: 'Test zákazník',
          customerPhone: '+420777123456',
          customerEmail: 'test@example.cz',
          paidCzk: 500,
          bonusCzk: 50,
          balanceCzk: 550,
          lastTopupAt: '2025-01-01T10:00:00.000Z',
          expiresAt: '2025-02-01T10:00:00.000Z',
          walletStatus: 'expiring',
          expiredPaidCzk: 0,
        }] }));
      }
      if (req.url.startsWith('/api/dispatch-staff/financial/vouchers')) {
        return res.end(JSON.stringify({ vouchers: [{ code: 'TEST-CODE' }] }));
      }
      if (req.url.startsWith('/api/dispatch-staff/financial/payments')) {
        return res.end(JSON.stringify({ payments: [], discrepancies: [] }));
      }
      if (req.url.startsWith('/api/dispatch-staff/financial/transactions')) {
        return res.end(JSON.stringify({ transactions: [] }));
      }
      return res.end(JSON.stringify({ ok: true }));
    }
    if (req.url === '/sprava-tymu') {
      res.setHeader('Content-Type', 'text/html');
      return res.end('<html><head><title>Zákaznická aplikace</title><link rel="icon" href="/taxi-koblizek-logo.png"></head></html>');
    }
    if (req.url === '/api/driver/service-areas') {
      if (req.method === 'PUT') serviceAreas = JSON.parse((await Array.fromAsync(req)).join(''));
      return res.end(JSON.stringify(serviceAreas));
    }
    if (req.url === '/api/maps/tiles/10/557/346') {
      res.setHeader('Content-Type', 'image/png');
      return res.end(Buffer.from([137, 80, 78, 71]));
    }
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
  assert.equal(staff.matches('GET', '/api/maps/tiles/10/557/346'), true);
  assert.equal(staff.matches('POST', '/api/maps/tiles/10/557/346'), false);
  assert.equal(staff.matches('GET', '/api/maps/tiles/../test'), false);
  assert.equal(staff.matches('GET', '/api/dispatch-staff/financial/settings'), true);
  assert.equal(staff.matches('PUT', '/api/dispatch-staff/financial/settings'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/financial/payments/123456789012345/reconcile'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/financial/payments/not-an-order/reconcile'), false);
  assert.equal(staff.matches('GET', '/api/dispatch-staff/eet/status'), true);
  assert.equal(staff.matches('GET', '/api/dispatch-staff/eet/events'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/eet/events/123e4567-e89b-42d3-a456-426614174000/retry'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/eet/events/123e4567-e89b-42d3-a456-426614174000/corrections'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/eet/events/not-a-uuid/retry'), false);
  assert.equal(staff.matches('PUT', '/api/dispatch-staff/eet/status'), false);
  assert.equal(staff.matches('PUT', '/api/dispatch-staff/financial/vouchers/voucher-1/email'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/financial/vouchers/voucher-1/resend'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/financial/vouchers/voucher-1/send'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/financial/vouchers/voucher-1/cancel'), true);
  assert.equal(staff.matches('PUT', '/api/dispatch-staff/financial/vouchers/voucher-1/delivery-recipient'), true);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/financial/vouchers/voucher-1/delivery-recipient'), false);
  assert.equal(staff.matches('GET', '/api/dispatch-staff/financial/vouchers/voucher-1/cancel'), false);
  assert.equal(staff.matches('POST', '/api/dispatch-staff/financial/vouchers/voucher-1/cancel/extra'), false);
  assert.equal(staff.matches('PUT', '/api/dispatch-staff/financial/vouchers/voucher-1/unknown'), false);
  assert.equal(staff.matches('GET', '/api/dispatch-staff/sms-recipients'), false);
  assert.deepEqual(await (await staff.request('GET', '/api/dispatch-staff/sms-recipients')).json(), {
    drivers: [{ username: 'employee-test', smsNotificationsEnabled: true, phones: ['+420777123456'] }],
  });
  const { request, login, schedule } = await listen(t, ':memory:', null, { staff });
  const financeModule = await request('/finance-vouchers.js');
  assert.equal(financeModule.status, 200);
  assert.match(financeModule.headers.get('content-type'), /text\/javascript/);
  assert.match(await financeModule.text(), /export function voucherExportRows/);
  for (const path of ['/voucher-image.js', '/vendor/pdfjs/pdf.min.mjs', '/vendor/pdfjs/pdf.worker.min.mjs']) {
    const asset = await request(path);
    assert.equal(asset.status, 200);
    assert.match(asset.headers.get('content-type'), /text\/javascript/);
  }
  assert.equal((await request('/api/financial-summary')).status, 401);
  assert.equal((await request('/api/dispatch-staff/financial/settings')).status, 401);
  assert.equal((await request('/api/dispatch-staff/financial/wallets')).status, 401);
  assert.equal((await request('/api/dispatch-staff/eet/status')).status, 401);
  const owner = await login('owner');
  const eetStatus = await request('/api/dispatch-staff/eet/status', { cookie: owner });
  assert.equal(eetStatus.status, 200);
  assert.equal(eetStatus.headers.get('cache-control'), 'private, no-store');
  assert.equal((await eetStatus.json()).environment, 'playground');
  const eetEvents = await request('/api/dispatch-staff/eet/events?status=failed', { cookie: owner });
  assert.equal(eetEvents.status, 200);
  const eetRetryId = '123e4567-e89b-42d3-a456-426614174000';
  const eetRetry = await request(`/api/dispatch-staff/eet/events/${eetRetryId}/retry`, {
    method: 'POST', cookie: owner, body: {},
  });
  assert.equal(eetRetry.status, 200);
  assert.deepEqual(await eetRetry.json(), { queued: true });
  assert.equal(eetRequests.at(-1).url, `/api/dispatch-staff/eet/events/${eetRetryId}/retry`);
  const eetCorrectionPath = `/api/dispatch-staff/eet/events/${eetRetryId}/corrections`;
  const eetCorrectionBody = { reference: 'cash-test', amountCzk: -100, reason: 'vrácení', confirmed: true };
  assert.equal((await request(eetCorrectionPath, { method: 'POST', body: eetCorrectionBody })).status, 401);
  assert.equal((await request(eetCorrectionPath, { method: 'POST', cookie: owner, body: eetCorrectionBody })).status, 200);
  assert.deepEqual(eetRequests.at(-1).body, eetCorrectionBody);
  const previewPath = '/api/dispatch-staff/financial/vouchers/promotional/preview/pdf';
  assert.equal((await request(previewPath, { method: 'POST', body: { valueCzk: 500 } })).status, 401);
  const preview = await request(previewPath, { method: 'POST', cookie: owner, body: { valueCzk: 500 } });
  assert.equal(preview.status, 200);
  assert.equal(preview.headers.get('content-type'), 'application/pdf');
  assert.equal(await preview.text(), '%PDF-preview');
  const pdfPath = '/api/dispatch-staff/financial/vouchers/test/pdf';
  assert.equal((await request(pdfPath)).status, 401);
  const pdf = await request(pdfPath, { cookie: owner });
  assert.equal(pdf.status, 200);
  assert.equal(pdf.headers.get('content-type'), 'application/pdf');
  assert.equal(pdf.headers.get('content-disposition'), 'inline; filename="darek-test.pdf"');
  assert.equal(await pdf.text(), '%PDF-test');
  const receiptPath = '/api/dispatch-staff/financial/vouchers/test/receipt/pdf';
  assert.equal((await request(receiptPath)).status, 401);
  const receipt = await request(receiptPath, { cookie: owner });
  assert.equal(receipt.status, 200);
  assert.equal(receipt.headers.get('cache-control'), 'private, no-store');
  assert.equal(receipt.headers.get('content-disposition'), 'attachment; filename="potvrzeni-test.pdf"');
  assert.equal(await receipt.text(), '%PDF-receipt');
  const topupReceiptPath = '/api/dispatch-staff/financial/topups/test/receipt/pdf';
  assert.equal((await request(topupReceiptPath)).status, 401);
  const topupReceipt = await request(topupReceiptPath, { cookie: owner });
  assert.equal(topupReceipt.status, 200);
  assert.equal(topupReceipt.headers.get('cache-control'), 'private, no-store');
  assert.equal(topupReceipt.headers.get('content-disposition'), 'attachment; filename="dobiti-test.pdf"');
  assert.equal(await topupReceipt.text(), '%PDF-topup');
  const zip = await request('/api/dispatch-staff/financial/vouchers/series/test/zip', { cookie: owner });
  assert.equal(zip.headers.get('content-disposition'), 'attachment; filename="test.zip"');
  assert.equal(await zip.text(), 'zip-test');
  const missingPdf = await request('/api/dispatch-staff/financial/vouchers/missing/pdf', { cookie: owner });
  assert.equal(missingPdf.status, 404);
  assert.deepEqual(await missingPdf.json(), { error: 'Poukaz nebyl nalezen.' });
  const financial = await request('/api/financial-summary', { cookie: owner });
  assert.equal(financial.status, 200);
  assert.deepEqual(await financial.json(), financialSummary);
  assert.equal(financialRequests, 1);
  const paymentCheckPath = '/api/dispatch-staff/financial/payments/123456789012345/reconcile';
  assert.equal((await request(paymentCheckPath, { method: 'POST', body: {} })).status, 401);
  const paymentCheck = await request(paymentCheckPath, { method: 'POST', cookie: owner, body: {} });
  assert.equal(paymentCheck.status, 202);
  assert.equal(financialDetailRequests.at(-1).url, paymentCheckPath);
  const ownerVoucherSettings = await request('/api/dispatch-staff/financial/settings', { cookie: owner });
  assert.equal(ownerVoucherSettings.status, 200);
  assert.deepEqual(await ownerVoucherSettings.json(), { voucherPresetAmountsCzk: [300, 500, 1000, 2000] });
  const updatedVoucherSettings = await request('/api/dispatch-staff/financial/settings', {
    method: 'PUT', cookie: owner, body: { voucherPresetAmountsCzk: [300, 500, 750] },
  });
  assert.equal(updatedVoucherSettings.status, 200);
  assert.deepEqual(await updatedVoucherSettings.json(), { voucherPresetAmountsCzk: [300, 500, 750] });
  assert.deepEqual(voucherPresetAmountsCzk, [300, 500, 750]);
  const filteredWallets = await request('/api/dispatch-staff/financial/wallets?from=2025-01-01&customer=777', { cookie: owner });
  assert.equal(filteredWallets.status, 200);
  assert.deepEqual(await filteredWallets.json(), { wallets: [{
    customerName: 'Test zákazník',
    customerPhone: '+420777123456',
    customerEmail: 'test@example.cz',
    paidCzk: 500,
    bonusCzk: 50,
    balanceCzk: 550,
    lastTopupAt: '2025-01-01T10:00:00.000Z',
    expiresAt: '2025-02-01T10:00:00.000Z',
    walletStatus: 'expiring',
    expiredPaidCzk: 0,
  }] });
  const refundRequest = await request('/api/dispatch-staff/financial/wallet-refunds', {
    method: 'POST', cookie: owner, body: { phone: '+420777123456', amountCzk: 150, paymentId: 'PAY-1', reason: 'Chybná platba' },
  });
  assert.equal(refundRequest.status, 202);
  assert.equal(financialDetailRequests.length, 3);
  assert.equal(financialDetailRequests[0].url, paymentCheckPath);
  assert.equal(financialDetailRequests[1].url, '/api/dispatch-staff/financial/wallets?from=2025-01-01&customer=777');
  assert.deepEqual(financialDetailRequests[2].body, {
    phone: '+420777123456', amountCzk: 150, paymentId: 'PAY-1', reason: 'Chybná platba',
  });
  const walletTransactions = await request('/api/dispatch-staff/financial/transactions?customer=777', { cookie: owner });
  assert.equal(walletTransactions.status, 200);
  assert.deepEqual(await walletTransactions.json(), { transactions: [] });
  assert.equal(financialDetailRequests[3].url, '/api/dispatch-staff/financial/transactions?customer=777');
  assert.equal((await request('/sprava-tymu')).status, 401);
  const staffPage = await request('/sprava-tymu', { cookie: owner });
  assert.equal(staffPage.status, 200);
  assert.match(staffPage.headers.get('content-security-policy'), /style-src 'self' 'unsafe-inline'/);
  assert.match(staffPage.headers.get('content-security-policy'), /img-src 'self' data: https:\/\/api\.mapy\.com/);
  const staffHtml = await staffPage.text();
  assert.match(staffHtml, /<title>Taxi Koblížek Dispečink<\/title>/);
  assert.match(staffHtml, /rel="manifest" href="\/dispatch\.webmanifest"/);
  assert.doesNotMatch(staffHtml, /taxi-koblizek-logo\.png/);
  const loginResponse = await request('/api/login', {
    method: 'POST', body: { username: 'nickname', code: 'shared-test-password' },
  });
  const driver = loginResponse.headers.get('set-cookie').split(';')[0];
  assert.equal((await request(eetCorrectionPath, { method: 'POST', cookie: driver, body: eetCorrectionBody })).status, 403);
  assert.equal((await request(pdfPath, { cookie: driver })).status, 403);
  assert.equal((await request(receiptPath, { cookie: driver })).status, 403);
  assert.equal((await request(topupReceiptPath, { cookie: driver })).status, 403);
  assert.equal((await loginResponse.json()).user.username, 'employee-test');
  assert.equal((await request('/api/financial-summary', { cookie: driver })).status, 403);
  assert.equal((await request('/api/dispatch-staff/financial/settings', { cookie: driver })).status, 403);
  assert.equal((await request('/api/dispatch-staff/financial/settings', {
    method: 'PUT', cookie: driver, body: { voucherPresetAmountsCzk: [300] },
  })).status, 403);
  assert.equal((await request('/api/dispatch-staff/financial/payments', { cookie: driver })).status, 403);
  assert.equal((await request(paymentCheckPath, { method: 'POST', cookie: driver, body: {} })).status, 403);
  assert.equal((await request('/api/dispatch-staff/financial/ride-refunds', {
    method: 'POST', cookie: driver, body: { rideId: 'ride-1', amountCzk: 100, externalReference: 'ref' },
  })).status, 403);
  assert.equal(financialRequests, 1);
  assert.equal(financialDetailRequests.length, 4);
  for (const [action, body] of [
    ['send', { email: 'test@example.cz' }],
    ['cancel', { reason: 'Omyl', confirmNoRefundIssued: true }],
  ]) {
    const path = `/api/dispatch-staff/financial/vouchers/voucher-1/${action}`;
    assert.equal((await request(path, { method: 'POST', body })).status, 401);
    assert.equal((await request(path, { method: 'POST', cookie: driver, body })).status, 403);
    assert.equal((await request(path, { method: 'POST', cookie: owner, body })).status, 202);
    assert.deepEqual(financialDetailRequests.at(-1), { method: 'POST', url: path, body });
  }
  const correctionPath = '/api/dispatch-staff/financial/vouchers/voucher-1/delivery-recipient';
  const correctionBody = { email: 'new@example.cz', verificationNote: 'Ověřeno osobně' };
  assert.equal((await request(correctionPath, { method: 'PUT', body: correctionBody })).status, 401);
  assert.equal((await request(correctionPath, { method: 'PUT', cookie: driver, body: correctionBody })).status, 403);
  assert.equal((await request(correctionPath, { method: 'PUT', cookie: owner, body: correctionBody })).status, 200);
  assert.deepEqual(financialDetailRequests.at(-1), { method: 'PUT', url: correctionPath, body: correctionBody });
  const mapPath = '/api/driver/service-areas';
  assert.equal((await request(mapPath)).status, 401);
  assert.equal((await request(mapPath, { cookie: driver })).status, 403);
  assert.equal((await request(mapPath, { method: 'PUT', cookie: driver, body: { mode: 'nearest' } })).status, 403);
  assert.deepEqual(await (await request(mapPath, { cookie: owner })).json(), serviceAreas);
  const newAreas = { mode: 'polygons', polygons: { trebechovice: [[15, 50], [16, 50], [16, 51]], pohori: [[16, 50], [17, 50], [17, 51]] } };
  assert.deepEqual(await (await request(mapPath, { method: 'PUT', cookie: owner, body: newAreas })).json(), newAreas);
  assert.deepEqual(await (await request(mapPath, { cookie: owner })).json(), newAreas);
  const tilePath = '/api/maps/tiles/10/557/346';
  assert.equal((await request(tilePath)).status, 401);
  assert.equal((await request(tilePath, { cookie: driver })).status, 403);
  const tile = await request(tilePath, { cookie: owner });
  assert.equal(tile.headers.get('content-type'), 'image/png');
  assert.deepEqual([...new Uint8Array(await tile.arrayBuffer())], [137, 80, 78, 71]);
  const areas = (cookie, body) => request('/api/driver-areas', { method: 'PUT', cookie, body });
  assert.equal((await areas(undefined, { employeeId: 'employee-123', areas: [] })).status, 401);
  assert.equal((await areas(driver, { employeeId: 'employee-123', areas: [] })).status, 403);
  assert.equal((await areas(owner, { employeeId: 'employee-test', areas: ['pohori'] })).status, 400);
  assert.equal((await areas(owner, { employeeId: 'employee-123', areas: ['pohori', 'pohori'] })).status, 400);
  assert.equal((await areas(owner, { employeeId: 'employee-123', areas: ['invalid'] })).status, 400);
  assert.equal((await areas(owner, { employeeId: 'employee-123', areas: ['pohori'] })).status, 204);
  let planning = await (await request('/api/driver-planning', { cookie: owner })).json();
  assert.deepEqual(planning.drivers, [{ employeeId: 'employee-123', username: 'employee-test',
    name: 'Test Driver', baseId: null, areas: ['pohori'] }]);
  assert.equal((await request('/api/driver-planning', {
    method: 'PUT', cookie: owner, body: { driver: 'employee-test', baseId: 'trebechovice' },
  })).status, 204);
  assert.equal((await areas(owner, { employeeId: 'employee-123', areas: ['trebechovice', 'pohori'] })).status, 204);
  planning = await (await request('/api/driver-planning', { cookie: owner })).json();
  assert.equal(planning.drivers[0].baseId, 'trebechovice');
  assert.deepEqual(planning.drivers[0].areas, ['trebechovice', 'pohori']);
  assert.equal((await areas(owner, { employeeId: 'employee-123', areas: [] })).status, 204);
  planning = await (await request('/api/driver-planning', { cookie: owner })).json();
  assert.equal(planning.drivers[0].baseId, 'trebechovice');
  assert.deepEqual(planning.drivers[0].areas, []);
  const priority = await request('/api/driver-priority', {
    method: 'PUT', cookie: owner, body: { usernames: ['employee-test'] },
  });
  assert.equal(priority.status, 200);
  assert.deepEqual(await priority.json(), {
    configured: true, drivers: [{ username: 'employee-test', name: 'Test Driver' }],
  });
  assert.equal((await request('/api/driver/vehicles', { method: 'POST', cookie: driver, body: {} })).status, 403);
  assert.equal((await request('/api/driver/vehicles', {
    method: 'POST', cookie: owner, body: { name: 'Test', plate: 'ABC' },
  })).status, 201);
  assert.equal((await request('/api/drivers', { method: 'POST', cookie: owner, body: {} })).status, 403);
  const day = tomorrow();
  const startAt = slotsOn(day)[0];
  const endAt = addMinutes(startAt, 180);
  assert.equal((await schedule({ method: 'POST', cookie: driver, body: { startAt, endAt } })).status, 201);
  const calendar = await (await request(`/api/owner-calendar?date=${day}`, { cookie: owner })).json();
  assert.equal(calendar.drivers[0].shifts[0].startAt, startAt);
  version += 1;
  assert.equal((await request('/api/shifts', { cookie: driver })).status, 401);
});

test('dispatcher branding provides a usable home screen shortcut and PNG icons', async (t) => {
  const { request } = await listen(t);
  const html = await (await request('/')).text();
  assert.match(html, /rel="icon" type="image\/png" sizes="48x48" href="\/dispatch-icon-48\.png"/);
  assert.match(html, /rel="apple-touch-icon" sizes="192x192" href="\/dispatch-icon-192\.png"/);
  assert.match(html, /rel="manifest" href="\/dispatch\.webmanifest"/);
  const manifestResponse = await request('/dispatch.webmanifest');
  assert.match(manifestResponse.headers.get('content-type'), /^application\/manifest\+json\b/);
  const manifest = await manifestResponse.json();
  assert.equal(manifest.start_url, '/#dispecink');
  assert.equal(manifest.display, 'standalone');
  assert.deepEqual(manifest.icons.map(({ sizes }) => sizes), ['192x192', '512x512']);
  for (const { src, sizes, type } of [{ src: '/dispatch-icon-48.png', sizes: '48x48', type: 'image/png' }, ...manifest.icons]) {
    const response = await request(src);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), type);
    const png = Buffer.from(await response.arrayBuffer());
    assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    assert.equal(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, sizes);
  }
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
  const { request, login, schedule } = await listen(t);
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
  assert.equal((await schedule({ method: 'POST', cookie: driver, body: {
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
  const { request, login, schedule, approveEntry } = await listen(t);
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
    schedule({ method: 'POST', cookie, body: { startAt: start, endAt: end } })));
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
  assert.equal(deleted.status, 202);
  assert.equal((await approveEntry(await deleted.json())).status, 409);
});

test('Prague calendars follow spring and autumn clock changes', () => {
  assert.equal(slotsOn('2026-03-29').length, 46);
  assert.equal(slotsOn('2026-10-25').length, 50);
});

test('day availability replaces multiple shifts, a full day, or the complement of breaks', async (t) => {
  const { request, login, saveDay } = await listen(t, ':memory:', null, { clock: () => '2027-01-01T10:00:00.000Z' });
  const cookie = await login('driver1');
  const owner = await login('owner');
  const date = '2027-03-28';
  const save = (mode, ranges = [], auth = cookie) => saveDay({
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

test('copying shift days preserves local times and requires approval for each target', async (t) => {
  const { request, login, saveDay, approveEntry } = await listen(t, ':memory:', null, { clock: () => '2027-01-01T10:00:00.000Z' });
  const cookie = await login('driver1');
  const other = await login('driver2');
  const owner = await login('owner');
  const sourceDate = '2027-03-26';
  const save = (date, mode, ranges = []) => saveDay({
    method: 'PUT', cookie, body: { date, mode, ranges },
  });
  const copy = (dates, auth = cookie) => request('/api/driver-calendar/copy', {
    method: 'POST', cookie: auth, body: { sourceDate, dates },
  });
  const calendar = async (date, auth = cookie) =>
    (await request(`/api/driver-calendar?date=${date}`, { cookie: auth })).json();
  const ranges = [{ from: '02:30', to: '04:00' }, { from: '12:00', to: '16:00' }];
  assert.equal((await save(sourceDate, 'available', ranges)).status, 204);
  assert.equal((await save('2027-03-27', 'off')).status, 204);
  assert.equal((await save('2027-03-30', 'all-day')).status, 204);
  assert.equal((await copy(['2027-03-29'], owner)).status, 403);
  assert.equal((await copy(['2027-03-29'], other)).status, 400);
  assert.equal((await copy([sourceDate, '2027-03-29'])).status, 400);
  assert.equal((await calendar('2027-03-29')).availability, null);

  const response = await copy(['2027-03-29', '2027-03-30', '2027-03-28', '2027-03-27', '2027-03-29', '2027-03-31']);
  assert.equal(response.status, 200);
  const { copied, skipped } = await response.json();
  assert.deepEqual(copied, ['2027-03-27', '2027-03-29', '2027-03-30', '2027-03-31']);
  assert.deepEqual(skipped.map(({ date }) => date), ['2027-03-28']);
  assert.match(skipped[0].reason, /změně času/);
  for (const date of copied) {
    const pending = (await calendar(date)).requests.find((entry) => entry.kind === 'day' && entry.status === 'pending'
      && entry.payload.day === date);
    assert.equal((await approveEntry(pending)).status, 200);
  }
  const result = await calendar('2027-03-29');
  assert.deepEqual(result.availability, { mode: 'available', ranges });
  assert.deepEqual(result.shifts.map(({ startAt, endAt }) => [startAt, endAt]), [
    ['2027-03-29T00:30:00.000Z', '2027-03-29T02:00:00.000Z'],
    ['2027-03-29T10:00:00.000Z', '2027-03-29T14:00:00.000Z'],
  ]);
  assert.deepEqual(result.bookings, []);
  for (const date of ['2027-03-27', '2027-03-30']) {
    const target = await calendar(date);
    assert.deepEqual(target.availability, { mode: 'available', ranges });
    assert.equal(target.shifts.length, 2);
  }
  assert.equal((await calendar('2027-03-29', other)).availability, null);
});

test('copied requests preserve booked days unless the owner approves covering availability', async (t) => {
  const { request, login, saveDay, approveEntry } = await listen(t);
  const cookie = await login('driver1');
  const allDay = tomorrow();
  const sourceOff = shiftDay(allDay);
  const bookedDay = shiftDay(sourceOff);
  const unbookedDay = shiftDay(bookedDay);
  const save = (date, mode, ranges = []) =>
    saveDay({ method: 'PUT', cookie, body: { date, mode, ranges } });
  const calendar = async (date) => (await request(`/api/driver-calendar?date=${date}`, { cookie })).json();
  const copy = async (sourceDate, dates) => {
    const response = await request('/api/driver-calendar/copy', { method: 'POST', cookie, body: { sourceDate, dates } });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await save(allDay, 'all-day')).status, 204);
  assert.equal((await save(sourceOff, 'off')).status, 204);
  const ranges = [{ from: '10:00', to: '16:00' }];
  assert.equal((await save(bookedDay, 'available', ranges)).status, 204);
  assert.equal((await save(unbookedDay, 'all-day')).status, 204);
  const pickupAt = addMinutes(slotsOn(bookedDay)[0], 12 * 60);
  assert.equal((await request('/api/phone-bookings', { method: 'POST', cookie, body: {
    ...booking(pickupAt), startAt: addMinutes(pickupAt, -30), endAt: addMinutes(pickupAt, 60),
  } })).status, 201);
  const before = await calendar(bookedDay);

  assert.equal((await save(bookedDay, 'off')).status, 409);
  const { copied, skipped } = await copy(sourceOff, [unbookedDay, bookedDay]);
  assert.deepEqual(copied, [bookedDay, unbookedDay]);
  assert.deepEqual(skipped, []);
  const dayRequest = async (date) => (await calendar(date)).requests.find((entry) =>
    entry.kind === 'day' && entry.status === 'pending' && entry.payload.day === date);
  assert.equal((await approveEntry(await dayRequest(bookedDay))).status, 409);
  assert.equal((await approveEntry(await dayRequest(unbookedDay))).status, 200);
  const unchanged = await calendar(bookedDay);
  assert.deepEqual(unchanged.shifts, before.shifts);
  assert.deepEqual(unchanged.bookings, before.bookings);
  assert.deepEqual(unchanged.availability, before.availability);
  const off = await calendar(unbookedDay);
  assert.equal(off.availability.mode, 'off');
  assert.deepEqual(off.shifts, []);

  const copiedAllDay = await copy(allDay, [bookedDay]);
  assert.deepEqual(copiedAllDay.copied, [bookedDay]);
  assert.deepEqual(copiedAllDay.skipped, []);
  assert.match(copiedAllDay.smsWarning, /SMS majiteli se nepodařilo/);
  assert.equal((await approveEntry(await dayRequest(bookedDay))).status, 200);
  const updated = await calendar(bookedDay);
  assert.equal(updated.availability.mode, 'all-day');
  assert.deepEqual(updated.bookings, before.bookings);
});

test('replacing one day preserves neighboring days and rolls back if any reservation loses coverage', async (t) => {
  const { request, login, schedule, saveDay } = await listen(t);
  const cookie = await login('driver1');
  const date = shiftDay(tomorrow());
  const dayStart = slotsOn(date)[0];
  const dayEnd = slotsOn(shiftDay(date))[0];
  const startAt = addMinutes(dayStart, -120);
  const endAt = addMinutes(dayEnd, 120);
  assert.equal((await schedule({ method: 'POST', cookie, body: { startAt, endAt } })).status, 201);
  const pickupAt = addMinutes(dayStart, 30);
  assert.equal((await request('/api/phone-bookings', { method: 'POST', cookie, body: {
    ...booking(pickupAt), startAt: addMinutes(dayStart, -30), endAt: addMinutes(dayStart, 90),
  } })).status, 201);
  const saveBreak = (from, to) => saveDay({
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
  let now = addMinutes(dayStart, -60);
  const { request, login, schedule, saveDay } = await listen(t, ':memory:', null, { clock: () => now });
  const cookie = await login('driver1');
  const endAt = addMinutes(dayStart, 720);
  assert.equal((await schedule({ method: 'POST', cookie, body: { startAt: dayStart, endAt } })).status, 201);
  now = cutoff;
  const save = (date) => saveDay({
    method: 'PUT', cookie, body: { date, mode: 'available', ranges: [] },
  });
  assert.equal((await save(shiftDay(date, -1))).status, 400);
  assert.equal((await save(date)).status, 204);
  const [shift] = await (await request('/api/shifts', { cookie })).json();
  assert.equal(shift.startAt, dayStart);
  assert.equal(shift.endAt, cutoff);
});

test('only the owner can cancel an upcoming reservation and free its calendar slot', async (t) => {
  const date = tomorrow();
  const [pickupAt] = pragueInstants(`${date}T15:00`);
  const startAt = addMinutes(pickupAt, -15);
  const endAt = addMinutes(pickupAt, 45);
  let now = addMinutes(startAt, -120);
  const { request, login, schedule } = await listen(t, ':memory:', null, { clock: () => now });
  const owner = await login('owner');
  const driver = await login('driver1');
  assert.equal((await schedule({ method: 'POST', cookie: driver, body: { startAt, endAt } })).status, 201);
  const book = () => request('/api/phone-bookings', {
    method: 'POST', cookie: driver, body: { ...booking(pickupAt), startAt, endAt },
  });
  const created = await book();
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const cancel = (cookie, idToCancel = id) => request('/api/cancel-booking', {
    method: 'POST', cookie, body: { id: idToCancel },
  });
  const counts = async () => (await (await request(`/api/owner-calendar-overview?from=${date}&to=${shiftDay(date)}`, { cookie: owner })).json()).bookingDays;
  assert.equal((await cancel()).status, 401);
  assert.equal((await cancel(driver)).status, 403);
  assert.deepEqual(await counts(), { [date]: 1 });
  const driverCounts = async (cookie) => (await (await request(`/api/driver-calendar-overview?from=${date}&to=${shiftDay(date)}`, { cookie })).json()).bookingDays;
  assert.deepEqual(await driverCounts(driver), { [date]: 1 });
  assert.deepEqual(await driverCounts(await login('driver2')), {});
  assert.equal((await book()).status, 409);
  assert.equal((await cancel(owner)).status, 200);
  assert.equal((await cancel(owner)).status, 200);
  assert.deepEqual(await counts(), {});
  const ownerOverview = await (await request(`/api/owner-calendar-overview?from=${date}&to=${shiftDay(date)}`, { cookie: owner })).json();
  assert.deepEqual(ownerOverview.bookings, []);
  assert.deepEqual(await driverCounts(driver), {});
  const day = await (await request(`/api/driver-calendar?date=${date}`, { cookie: driver })).json();
  assert.deepEqual(day.bookings, []);
  const [saved] = await (await request('/api/bookings', { cookie: owner })).json();
  assert.equal(saved.cancelledByOwner, 1);
  assert.equal(saved.cancelledAt, now);
  const replacement = await book();
  assert.equal(replacement.status, 201);
  now = startAt;
  assert.equal((await cancel(owner, (await replacement.json()).id)).status, 409);
});

test('assigned driver and owner can record who delivered a reservation and its pickup coordinates', async (t) => {
  const date = tomorrow();
  const [pickupAt] = pragueInstants(`${date}T15:00`);
  const startAt = addMinutes(pickupAt, -15);
  const endAt = addMinutes(pickupAt, 45);
  let now = addMinutes(startAt, -120);
  const { request, login, schedule } = await listen(t, ':memory:', null, { clock: () => now });
  const [owner, driver, other] = await Promise.all(['owner', 'driver1', 'driver2'].map(login));
  assert.equal((await schedule({ method: 'POST', cookie: driver, body: { startAt, endAt } })).status, 201);
  const created = await request('/api/phone-bookings', {
    method: 'POST', cookie: driver, body: {
      ...booking(pickupAt), startAt, endAt,
      pickupCoordinates: [14.42, 50.08], destinationCoordinates: [14.51, 50.09],
    },
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const secondPickup = pragueInstants(`${date}T18:00`)[0];
  const secondStart = addMinutes(secondPickup, -15);
  const secondEnd = addMinutes(secondPickup, 45);
  assert.equal((await schedule({
    method: 'POST', cookie: other, body: { startAt: secondStart, endAt: secondEnd },
  })).status, 201);
  const ownerCreated = await request('/api/phone-bookings', {
    method: 'POST', cookie: owner, body: {
      ...booking(secondPickup), driver: 'driver2', startAt: secondStart, endAt: secondEnd,
    },
  });
  assert.equal(ownerCreated.status, 201);
  const { id: ownerBookingId } = await ownerCreated.json();
  const markDelivered = (cookie) => request('/api/booking-delivered', {
    method: 'POST', cookie, body: { id },
  });
  assert.equal((await markDelivered()).status, 401);
  assert.equal((await markDelivered(other)).status, 403);
  assert.equal((await markDelivered(driver)).status, 409);

  now = pickupAt;
  const delivered = await markDelivered(driver);
  assert.equal(delivered.status, 200);
  assert.deepEqual(await delivered.json(), {
    deliveredAt: pickupAt, deliveredBy: 'driver1', deliveredByName: 'Driver 1',
  });

  now = addMinutes(pickupAt, 10);
  const repeated = await markDelivered(owner);
  assert.equal(repeated.status, 200);
  assert.deepEqual(await repeated.json(), {
    deliveredAt: pickupAt, deliveredBy: 'driver1', deliveredByName: 'Driver 1',
  });
  now = secondPickup;
  const ownerMarked = await request('/api/booking-delivered', {
    method: 'POST', cookie: owner, body: { id: ownerBookingId },
  });
  assert.equal(ownerMarked.status, 200);
  assert.deepEqual(await ownerMarked.json(), {
    deliveredAt: secondPickup, deliveredBy: 'owner', deliveredByName: 'Owner',
  });
  const calendar = await request(`/api/owner-calendar?date=${date}`, { cookie: owner }).then((response) => response.json());
  const saved = calendar.drivers.find(({ username }) => username === 'driver1').bookings[0];
  assert.deepEqual(saved.pickupCoordinates, [14.42, 50.08]);
  assert.deepEqual(saved.destinationCoordinates, [14.51, 50.09]);
  assert.equal(saved.deliveredAt, pickupAt);
  assert.equal(saved.deliveredByName, 'Driver 1');
  const allBookings = await request('/api/bookings', { cookie: owner }).then((response) => response.json());
  const listed = allBookings.find(({ id: bookingId }) => bookingId === id);
  assert.equal(listed.deliveredAt, pickupAt);
  assert.equal(listed.deliveredByName, 'Driver 1');
});

test('phone reservations crossing midnight are returned on both days for the owner and assigned driver only', async (t) => {
  const { request, login, schedule } = await listen(t);
  const [owner, driver, other] = await Promise.all(['owner', 'driver1', 'driver2'].map(login));
  const date = tomorrow();
  const startAt = pragueInstants(`${date}T23:15`)[0];
  const pickupAt = addMinutes(startAt, 15);
  const endAt = addMinutes(pickupAt, 75);
  assert.equal((await schedule({ method: 'POST', cookie: driver, body: { startAt, endAt } })).status, 201);
  const created = await request('/api/phone-bookings', {
    method: 'POST', cookie: driver, body: { ...booking(pickupAt), startAt, endAt },
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const readDay = async (role, cookie, day) => (await (await request(`/api/${role}-calendar?date=${day}`, { cookie })).json());
  for (const day of [date, shiftDay(date)]) {
    const assigned = (await readDay('owner', owner, day)).drivers.find(({ username }) => username === 'driver1');
    assert.deepEqual(assigned.bookings.map((row) => [row.id, row.pickupAt, row.endAt]), [[id, pickupAt, endAt]]);
    assert.deepEqual((await readDay('driver', driver, day)).bookings.map((row) => row.id), [id]);
    assert.deepEqual((await readDay('driver', other, day)).bookings, []);
    const path = `/api/owner-calendar-overview?from=${day}&to=${shiftDay(day)}`;
    assert.equal((await request(path, { cookie: driver })).status, 403);
    const overview = await (await request(path, { cookie: owner })).json();
    assert.deepEqual(overview.bookings.map((row) => [row.id, row.pickupAt, row.driver, row.source]),
      [[id, pickupAt, 'driver1', 'phone']]);
    const driverOverview = await (await request(`/api/driver-calendar-overview?from=${day}&to=${shiftDay(day)}`, { cookie: driver })).json();
    assert.equal('bookings' in driverOverview, false);
  }
});

test('hourly plan follows Prague clock changes and distinguishes both autumn hours', () => {
  assert.equal(hoursOn('2027-03-27').length, 24);
  const spring = hoursOn('2027-03-28');
  assert.equal(spring.length, 23);
  assert.ok(!spring.some(({ label }) => label === '02:00'));
  const autumn = hoursOn('2027-10-31');
  assert.equal(autumn.length, 25);
  assert.deepEqual(autumn.filter(({ label }) => label.startsWith('02:00')), [
    { start: '2027-10-31T00:00:00.000Z', end: '2027-10-31T01:00:00.000Z', label: '02:00 (letní)' },
    { start: '2027-10-31T01:00:00.000Z', end: '2027-10-31T02:00:00.000Z', label: '02:00 (zimní)' },
  ]);
});

test('calendar periods use actual month lengths and weeks begin on Monday', () => {
  assert.deepEqual(calendarPeriod('2028-02-29', 'month'), { start: '2028-02-01', end: '2028-03-01' });
  assert.deepEqual(calendarPeriod('2027-12-31', 'month'), { start: '2027-12-01', end: '2028-01-01' });
  assert.deepEqual(calendarPeriod('2027-01-03', 'week'), { start: '2026-12-28', end: '2027-01-04' });
  assert.deepEqual(calendarPeriod('2027-10-31', 'day'), { start: '2027-10-31', end: '2027-11-01' });
});

test('visual calendar returns only authorized shifts and explicit days off within the requested period', async (t) => {
  const { request, login, schedule, saveDay } = await listen(t);
  const driver1 = await login('driver1');
  const driver2 = await login('driver2');
  const owner = await login('owner');
  const from = shiftDay(tomorrow());
  const to = shiftDay(from, 2);
  const startAt = addMinutes(slotsOn(from)[0], -60);
  const endAt = addMinutes(slotsOn(from)[0], 120);
  const add = (cookie, startAt, endAt) =>
    schedule({ method: 'POST', cookie, body: { startAt, endAt } });
  assert.equal((await add(driver1, startAt, endAt)).status, 201);
  assert.equal((await add(driver2, slotsOn(to)[0], slotsOn(to)[1])).status, 201);
  assert.equal((await saveDay({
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
  assert.deepEqual(own.bookingDays, {});
  const all = await (await overview('owner', owner)).json();
  assert.deepEqual(all.shifts, own.shifts);
  assert.deepEqual(all.daysOff, [{ driver: 'driver2', day: shiftDay(from) }]);
  assert.equal(all.drivers.length, 2);
  assert.deepEqual(all.bookingDays, {});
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
        assert.equal((await first.saveDay({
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
      assert.equal((await second.schedule({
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

test('exact local pickup times are checked and booked without rounding', async (t) => {
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret' });
  const cookie = await login('driver1');
  const date = tomorrow();
  const [pickupAt] = pragueInstants(`${date}T14:36`);
  const startAt = addMinutes(pickupAt, -10);
  const endAt = addMinutes(pickupAt, 25);
  const timing = { approachMinutes: 10, rideMinutes: 20, returnMinutes: 5, drivers: ['driver1'], phone: '999000000001' };
  const integrated = (action, body) => request(`/api/integration/${action}`, {
    method: 'POST', authorization: 'Bearer test-secret', body,
  });
  assert.equal((await schedule({ method: 'POST', cookie, body: { startAt, endAt } })).status, 201);
  const available = async (time) => (await (await integrated('availability', { ...timing, date, time })).json());
  assert.deepEqual(await available(), { slots: [] });
  assert.deepEqual(await available('14:35'), { time: '14:35', slots: [] });
  assert.deepEqual(await available('14:37'), { time: '14:37', slots: [] });
  assert.deepEqual(await available('14:36'), { time: '14:36', slots: [pickupAt] });
  assert.equal((await integrated('availability', { ...timing, date, time: '14:60' })).status, 400);
  const payload = {
    ...booking(pickupAt), ...timing, phone: '999000000001', requestId: 'exact-minute', priceCzk: 420,
    appRide: { email: null, distanceMeters: 1000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
  };
  assert.equal((await integrated('bookings', { ...payload, pickupAt: pickupAt.replace(':00.000Z', ':01.000Z') })).status, 400);
  assert.equal((await integrated('bookings', payload)).status, 201);
  assert.deepEqual(await available('14:36'), { time: '14:36', slots: [] });
  assert.equal((await integrated('bookings', { ...payload, requestId: 'conflict' })).status, 409);
  const { bookings } = await (await request(`/api/driver-calendar?date=${date}`, { cookie })).json();
  assert.deepEqual(bookings.map((row) => [row.busyFrom, row.pickupAt, row.endAt]), [[startAt, pickupAt, endAt]]);
});

test('online pickups require two hours even if a previously checked slot was available', async (t) => {
  const [pickupAt] = pragueInstants(`${tomorrow()}T14:36`);
  let now = addMinutes(pickupAt, -120);
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret', clock: () => now });
  const cookie = await login('driver1');
  assert.equal((await schedule({ method: 'POST', cookie, body: {
    startAt: addMinutes(pickupAt, -90), endAt: addMinutes(pickupAt, 180),
  } })).status, 201);
  const phone = '420777111222';
  const timing = { approachMinutes: 10, rideMinutes: 20, returnMinutes: 5, drivers: ['driver1'] };
  const call = (action, body) => request(`/api/integration/${action}`, {
    method: 'POST', authorization: 'Bearer test-secret', body,
  });
  const slots = (time) => call('availability', { ...timing, phone, date: localDay(pickupAt), time }).then((res) => res.json());
  const payload = {
    ...booking(pickupAt), ...timing, phone, priceCzk: 420, payment: { mode: 'cash' },
    appRide: { email: null, distanceMeters: 10000, billableMeters: 0, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
  };
  assert.deepEqual(await slots('14:35'), { time: '14:35', slots: [], tooSoon: true });
  assert.deepEqual(await slots('14:36'), { time: '14:36', slots: [pickupAt] });
  assert.equal((await slots()).slots[0], addMinutes(pickupAt, 24));
  assert.equal((await call('bookings', { ...payload, requestId: 'boundary' })).status, 201);
  now = new Date(Date.parse(now) + 1).toISOString();
  const rejected = await call('bookings', { ...payload, requestId: 'too-soon' });
  assert.equal(rejected.status, 409);
  assert.equal((await rejected.json()).code, 'PICKUP_TOO_SOON');
  assert.equal((await call('bookings', { ...payload, requestId: 'boundary' })).status, 200);
  assert.equal((await request('/api/phone-bookings', { method: 'POST', cookie, body: {
    ...booking(addMinutes(pickupAt, -60)), startAt: addMinutes(pickupAt, -60), endAt: addMinutes(pickupAt, -30),
  } })).status, 201);
});

test('DEMO online payments open to the driver on time and protect paid bookings from cancellation for nonpayment', async (t) => {
  let now = new Date().toISOString();
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret', clock: () => now });
  const cookie = await login('driver1');
  const [pickupAt] = pragueInstants(`${tomorrow()}T14:36`);
  const busyFrom = addMinutes(pickupAt, -10);
  const endAt = addMinutes(pickupAt, 200);
  assert.equal((await schedule({ method: 'POST', cookie, body: { startAt: busyFrom, endAt } })).status, 201);
  const integration = (action, body) => request(`/api/integration/${action}`, {
    method: 'POST', authorization: 'Bearer test-secret', body,
  });
  const phone = '999000000001';
  const demoVersion = 4;
  const base = {
    ...booking(pickupAt), phone, priceCzk: 420, approachMinutes: 10, rideMinutes: 20, returnMinutes: 5, drivers: ['driver1'],
    appRide: { email: null, distanceMeters: 10000, billableMeters: 2000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
  };
  const create = (requestId, mode, minute) => integration('bookings', {
    ...base, requestId, pickupAt: addMinutes(pickupAt, minute), payment: { mode, demoVersion },
  });
  const mutate = (requestId, action, fields = {}) => integration('reservation-payment', { requestId, action, phone, demoVersion, ...fields });
  const due = async () => (await (await integration('due', { driver: 'driver1' })).json()).bookings;
  const confirm = (driver = 'driver1', version = demoVersion) =>
    integration('confirm-reservation', { requestId: 'deferred', driver, phone, demoVersion: version });
  const snapshot = async () => (await (await integration('customer-reservations', { phone, demoVersion })).json());
  for (const [id, mode, offset] of [['deferred', 'card-later', 0], ['prepaid', 'card-now', 40], ['unpaid', 'card-later', 80],
    ['cash', 'cash', 120], ['fallback', 'card-later', 160]]) {
    assert.equal((await create(id, mode, offset)).status, 201);
  }
  assert.equal((await snapshot()).reservations.find(({ requestId }) => requestId === 'prepaid').payment.amountCzk, 420);
  now = addMinutes(pickupAt, -121);
  assert.deepEqual(await due(), []);
  assert.equal((await confirm()).status, 409);
  now = addMinutes(pickupAt, -120);
  assert.deepEqual((await due()).map(({ requestId }) => requestId), ['deferred']);
  assert.equal((await confirm('driver2')).status, 409);
  assert.equal((await confirm('driver1', 42)).status, 409);
  const confirmation = await confirm();
  assert.equal(confirmation.status, 200);
  assert.deepEqual(await confirmation.json(), { driverConfirmedAt: now });
  assert.equal((await due())[0].driverConfirmedAt, now);
  assert.equal((await due())[0].payment.state, 'unpaid');
  assert.equal((await mutate('deferred', 'cash-agreed', { driver: 'driver1', amountCzk: 480 })).status, 409);
  assert.equal((await mutate('deferred', 'pay', { amountCzk: 480, early: false })).status, 200);
  assert.equal((await mutate('deferred', 'pay', { amountCzk: 490 })).status, 409);
  now = busyFrom;
  assert.equal((await mutate('deferred', 'no-answer', { driver: 'driver1' })).status, 409);
  now = addMinutes(pickupAt, 70);
  assert.equal((await mutate('unpaid', 'pay', { amountCzk: 480 })).status, 409);
  assert.equal((await mutate('unpaid', 'no-answer', { driver: 'driver2' })).status, 409);
  assert.equal((await mutate('unpaid', 'no-answer', { driver: 'driver1' })).status, 200);
  assert.ok(!(await due()).some(({ requestId }) => requestId === 'unpaid'));
  const customer = await snapshot();
  assert.equal(customer.blocked, true);
  assert.equal(customer.reservations.find(({ requestId }) => requestId === 'unpaid').payment.state, 'no-answer');
  assert.equal((await create('blocked', 'cash', 80)).status, 409);
  assert.equal((await (await integration('availability', { ...base, date: localDay(pickupAt), time: '15:57' })).json()).tooSoon, true);
  now = addMinutes(pickupAt, 110);
  assert.equal((await mutate('cash', 'lock-cash', { driver: 'driver1', amountCzk: 490 })).status, 200);
  assert.equal((await snapshot()).reservations.find(({ requestId }) => requestId === 'cash').payment.amountCzk, 490);
  now = addMinutes(pickupAt, 150);
  assert.equal((await mutate('fallback', 'cash-agreed', { driver: 'driver1', amountCzk: 510 })).status, 200);
  assert.equal((await snapshot()).reservations.find(({ requestId }) => requestId === 'fallback').payment.state, 'cash-agreed');
  assert.equal((await mutate('fallback', 'no-answer', { driver: 'driver1' })).status, 409);
});

test('real card holds expire without consuming capacity or turning a late payment into a ride', async (t) => {
  const [pickupAt] = pragueInstants(`${tomorrow()}T14:36`);
  let now = addMinutes(pickupAt, -180);
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret', clock: () => now });
  const driver = await login('driver1');
  assert.equal((await schedule({ method: 'POST', cookie: driver,
    body: { startAt: addMinutes(pickupAt, -10), endAt: addMinutes(pickupAt, 180) } })).status, 201);
  const call = (action, body) => request(`/api/integration/${action}`, {
    method: 'POST', authorization: 'Bearer test-secret', body,
  });
  const phone = '420777111222';
  const demo = '999000000001';
  const timing = { approachMinutes: 10, rideMinutes: 20, returnMinutes: 5, drivers: ['driver1'] };
  const make = (requestId, mode, when = pickupAt, customerPhone = phone, approachMinutes = timing.approachMinutes) => call('bookings', {
    ...booking(when), ...timing, approachMinutes, phone: customerPhone, requestId, priceCzk: 420,
    payment: { mode, ...(customerPhone === demo && { demoVersion: 1 }) },
    appRide: { email: null, distanceMeters: 10000, billableMeters: 2000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
  });
  const pay = (action, requestId, orderNumber, amountCzk = 420, early = true) => call('reservation-payment', {
    action, requestId, phone, orderNumber, amountCzk, early,
  });
  const list = async () => (await (await call('customer-reservations', { phone })).json()).reservations;
  const due = async () => (await (await call('due', { driver: 'driver1' })).json()).bookings;
  const slots = async () => (await (await call('availability', { ...timing, phone, date: localDay(pickupAt), time: '14:36' })).json()).slots;

  assert.equal((await make('demo-overlap', 'cash', pickupAt, demo)).status, 201);
  assert.deepEqual(await slots(), [pickupAt]);
  assert.equal((await make('card-hold', 'card-now')).status, 201);
  assert.equal((await list())[0].payment.holdUntil, addMinutes(now, 15));
  assert.equal((await pay('prepare-card', 'card-hold', '101')).status, 200);
  assert.equal((await pay('settle-card', 'card-hold', '101', 421)).status, 409);
  assert.deepEqual(await slots(), []);
  assert.ok(!(await due()).some(({ requestId }) => requestId === 'card-hold'));
  now = addMinutes(now, 15);
  assert.deepEqual(await slots(), [pickupAt]);
  assert.equal((await make('same-time-cash', 'cash', pickupAt, '420777222333')).status, 201);
  assert.equal((await pay('settle-card', 'card-hold', '101')).status, 200);
  assert.equal((await list())[0].payment.state, 'late-paid');
  assert.ok(!(await due()).some(({ requestId }) => requestId === 'card-hold'));

  const later = addMinutes(pickupAt, 135);
  const departure = addMinutes(later, -110);
  now = addMinutes(later, -121);
  assert.equal((await make('card-confirmed', 'card-now', later, phone, 110)).status, 201);
  assert.equal((await list()).find(({ requestId }) => requestId === 'card-confirmed').payment.holdUntil, departure);
  assert.equal((await pay('prepare-card', 'card-confirmed', '102')).status, 200);
  assert.equal((await pay('settle-card', 'card-confirmed', '102')).status, 200);
  now = addMinutes(later, -10);
  assert.equal((await pay('settle-card', 'card-confirmed', '102')).status, 200);
  assert.equal((await due()).find(({ requestId }) => requestId === 'card-confirmed').payment.amountCzk, 420);
});

test('saved owner priority persists and assigns the first driver who can cover the entire reservation', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-priority-'));
  const filename = join(directory, 'dispatch.sqlite');
  const options = { integrationKey: 'test-secret' };
  const team = new Map([...accounts, ...[3, 4].map((n) => [
    `driver${n}`, { role: 'driver', name: `Driver ${n}`, code: `test-driver-${n}` },
  ])]);
  const first = await listen(t, filename, null, options, team);
  let reopened;
  try {
    const owner = await first.login('owner');
    const worker = await first.login('driver1');
    const path = '/api/driver-priority';
    const usernames = ['driver3', 'driver2', 'driver4', 'driver1'];
    const save = (cookie, order = usernames) => first.request(path, { method: 'PUT', cookie, body: { usernames: order } });
    assert.equal((await first.request(path)).status, 401);
    assert.equal((await save(worker)).status, 403);
    assert.equal((await save(owner, ['driver3', 'driver3'])).status, 400);
    assert.equal((await save(owner, ['driver3'])).status, 409);
    assert.equal((await first.request(path, { cookie: owner }).then((res) => res.json())).configured, false);
    assert.equal((await save(owner)).status, 200);
    await first.close();
    reopened = await listen(t, filename, null, options, team);
    const { request, login, schedule } = reopened;
    const currentOwner = await login('owner');
    const stored = await request(path, { cookie: currentOwner }).then((res) => res.json());
    assert.equal(stored.configured, true);
    assert.deepEqual(stored.drivers.map(({ username }) => username), usernames);
    const [pickupAt] = pragueInstants(`${tomorrow()}T14:00`);
    const startAt = addMinutes(pickupAt, -10);
    const endAt = addMinutes(pickupAt, 25);
    for (const username of usernames) {
      const shift = { startAt, endAt: username === 'driver4' ? addMinutes(endAt, -1) : endAt };
      assert.equal((await schedule({ method: 'POST', cookie: await login(username), body: shift })).status, 201);
    }
    const timing = { approachMinutes: 10, rideMinutes: 20, returnMinutes: 5, drivers: [...usernames].reverse() };
    const submit = (action, body) => request(`/api/integration/${action}`, {
      method: 'POST', authorization: 'Bearer test-secret', body,
    });
    const availability = () => submit('availability', { ...timing, phone: '999000000001', date: localDay(pickupAt), time: '14:00' }).then((res) => res.json());
    const payload = {
      ...booking(pickupAt), ...timing, phone: '999000000001', priceCzk: 420,
      appRide: { email: null, distanceMeters: 1000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
    };
    assert.deepEqual((await availability()).slots, [pickupAt]);
    for (const n of [1, 2, 3]) {
      assert.equal((await submit('bookings', { ...payload, requestId: `priority-${n}` })).status, 201);
    }
    assert.deepEqual((await availability()).slots, []);
    assert.equal((await submit('bookings', { ...payload, requestId: 'priority-full' })).status, 409);
    const bookings = await request('/api/bookings', { cookie: currentOwner }).then((res) => res.json());
    assert.deepEqual(bookings.map(({ driver }) => driver), ['driver3', 'driver2', 'driver1']);
    assert.ok(bookings.every((row) => row.source === 'app-demo' && row.busyFrom === startAt && row.endAt === endAt));
  } finally {
    await reopened?.close();
    await first.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('only the owner can move a reservation before departure without changing its terms', async (t) => {
  let now = new Date().toISOString();
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret', clock: () => now });
  const [owner, first, second] = await Promise.all(['owner', 'driver1', 'driver2'].map(login));
  const [pickupAt] = pragueInstants(`${tomorrow()}T14:36`);
  const startAt = addMinutes(pickupAt, -10);
  const endAt = addMinutes(pickupAt, 25);
  const shift = (cookie, start, end) => schedule({
    method: 'POST', cookie, body: { startAt: start, endAt: end },
  });
  assert.equal((await shift(first, startAt, endAt)).status, 201);
  const integrated = (action, body) => request(`/api/integration/${action}`, {
    method: 'POST', authorization: 'Bearer test-secret', body,
  });
  const created = await integrated('bookings', {
    ...booking(pickupAt), phone: '999000000001', requestId: 'move-demo', priceCzk: 420,
    approachMinutes: 10, rideMinutes: 20, returnMinutes: 5, drivers: ['driver1', 'driver2'],
    appRide: { email: null, distanceMeters: 1000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const move = (cookie, driver = 'driver2', expectedDriver = 'driver1') =>
    request('/api/booking-driver', { method: 'PUT', cookie, body: { id, driver, expectedDriver } });
  const list = () => request('/api/bookings', { cookie: owner }).then((res) => res.json());
  const [before] = await list();
  assert.equal((await move(first)).status, 403);
  assert.equal((await move(owner, 'unknown')).status, 400);
  assert.equal((await move(owner)).status, 409);
  assert.equal((await shift(second, startAt, addMinutes(endAt, 60))).status, 201);
  const blockerStart = addMinutes(endAt, -1);
  assert.equal((await request('/api/phone-bookings', {
    method: 'POST', cookie: second, body: {
      ...booking(blockerStart), startAt: blockerStart, endAt,
    },
  })).status, 201);
  assert.equal((await move(owner)).status, 409);
  assert.deepEqual((await list()).find((row) => row.id === id), before);

  // Move the phone booking onto a later shift that meets the boundary exactly.
  assert.equal((await shift(first, endAt, addMinutes(endAt, 60))).status, 201);
  const laterPickup = addMinutes(endAt, 10);
  const laterEnd = addMinutes(endAt, 30);
  const phone = await request('/api/phone-bookings', {
    method: 'POST', cookie: second, body: {
      ...booking(laterPickup), startAt: endAt, endAt: laterEnd, note: 'Taxametr',
    },
  });
  assert.equal(phone.status, 201);
  const phoneId = (await phone.json()).id;
  assert.equal((await request('/api/booking-driver', {
    method: 'PUT', cookie: owner, body: { id: phoneId, driver: 'driver1', expectedDriver: 'driver2' },
  })).status, 200);
  const movedPhone = (await list()).find((row) => row.id === phoneId);
  assert.equal(movedPhone.source, 'phone');
  assert.equal(movedPhone.note, 'Taxametr');
  const date = localDay(pickupAt);
  const overviewPath = `/api/owner-calendar-overview?from=${shiftDay(date, -1)}&to=${shiftDay(date)}`;
  assert.deepEqual((await (await request(overviewPath, { cookie: owner })).json()).bookingDays, { [date]: 3 });

  // The earlier one-minute overlap remains; verify a different available driver by moving that blocker first.
  const blocker = (await list()).find((row) => row.pickupAt === blockerStart);
  // Driver 1 is occupied until endAt, so use a newly created driver with a covering shift.
  const added = await request('/api/drivers', { method: 'POST', cookie: owner, body: { username: 'driver3', name: 'Driver 3' } });
  const newDriver = await added.json();
  const loginResponse = await request('/api/login', {
    method: 'POST', body: { username: newDriver.username, code: newDriver.code },
  });
  const third = loginResponse.headers.get('set-cookie').split(';')[0];
  assert.equal((await shift(third, startAt, endAt)).status, 201);
  assert.equal((await request('/api/booking-driver', {
    method: 'PUT', cookie: owner, body: { id: blocker.id, driver: 'driver3', expectedDriver: 'driver2' },
  })).status, 200);
  assert.equal((await move(owner)).status, 200);
  assert.deepEqual((await list()).find((row) => row.id === id), { ...before, driver: 'driver2', driverName: 'Driver 2' });
  assert.equal((await move(owner, 'driver1', 'driver3')).status, 409);
  const calendar = async (cookie) => request(`/api/driver-calendar?date=${tomorrow()}`, { cookie }).then((res) => res.json());
  assert.ok(!(await calendar(first)).bookings.some((row) => row.id === id));
  assert.ok((await calendar(second)).bookings.some((row) => row.id === id));
  now = startAt;
  assert.equal((await move(owner, 'driver1', 'driver2')).status, 409);
  const due = async (driver) => (await (await integrated('due', { driver })).json()).bookings;
  assert.deepEqual(await due('driver1'), []);
  assert.deepEqual((await due('driver2')).map(({ requestId }) => requestId), ['move-demo']);
});

test('drivers and the owner can edit future phone reservations without exceeding driver capacity', async (t) => {
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey: 'test-secret' });
  const [owner, driver, other] = await Promise.all(['owner', 'driver1', 'driver2'].map(login));
  const [pickupAt] = pragueInstants(`${tomorrow()}T14:36`);
  const startAt = addMinutes(pickupAt, -10);
  const endAt = addMinutes(pickupAt, 20);
  assert.equal((await schedule({
    method: 'POST', cookie: driver,
    body: { startAt: addMinutes(pickupAt, -30), endAt: addMinutes(pickupAt, 180) },
  })).status, 201);
  const created = await request('/api/phone-bookings', {
    method: 'POST', cookie: driver,
    body: {
      ...booking(pickupAt), startAt, endAt, customer: 'Jan Novák',
      phone: '+420777111222', pickup: 'Třebechovice', destination: 'Hradec Králové', note: 'Taxametr',
    },
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const edit = (cookie, body) => request('/api/booking-details', {
    method: 'PUT', cookie, body: { id, ...body },
  });
  const changedAt = addMinutes(pickupAt, 40);
  const changedStart = addMinutes(pickupAt, 30);
  const changedEnd = addMinutes(pickupAt, 60);
  const driverUpdate = {
    customer: 'Jana Nováková', phone: '+420777333444', pickup: 'Pohoří u Dobrušky',
    destination: 'Náchod', pickupAt: changedAt, startAt: changedStart, endAt: changedEnd, note: 'Upraveno',
  };
  assert.equal((await edit(other, driverUpdate)).status, 403);
  const driverResponse = await edit(driver, driverUpdate);
  assert.equal(driverResponse.status, 200);
  const driverBooking = await driverResponse.json();
  assert.equal(driverBooking.customer, driverUpdate.customer);
  assert.equal(driverBooking.pickupAt, changedAt);
  assert.equal(driverBooking.busyFrom, changedStart);
  assert.equal(driverBooking.endAt, changedEnd);
  assert.equal(driverBooking.dropoffAt, null);
  assert.equal(driverBooking.note, 'Upraveno');

  const blockedStart = addMinutes(pickupAt, 90);
  const blockedEnd = addMinutes(pickupAt, 120);
  assert.equal((await request('/api/phone-bookings', {
    method: 'POST', cookie: driver,
    body: { ...booking(addMinutes(pickupAt, 100)), startAt: blockedStart, endAt: blockedEnd },
  })).status, 201);
  const conflict = await edit(owner, {
    ...driverUpdate, startAt: addMinutes(pickupAt, 80),
    pickupAt: addMinutes(pickupAt, 95), endAt: addMinutes(pickupAt, 105),
  });
  assert.equal(conflict.status, 409);

  const ownerUpdate = { ...driverUpdate, customer: 'Upravil majitel' };
  const ownerResponse = await edit(owner, ownerUpdate);
  assert.equal(ownerResponse.status, 200);
  assert.equal((await ownerResponse.json()).customer, 'Upravil majitel');

  const appPickup = addMinutes(pickupAt, 150);
  const integrated = await request('/api/integration/bookings', {
    method: 'POST', authorization: 'Bearer test-secret',
    body: {
      ...booking(appPickup), phone: '999000000001', requestId: 'edit-demo',
      priceCzk: 420, approachMinutes: 10, rideMinutes: 20, returnMinutes: 5, drivers: ['driver1'],
      appRide: { email: null, distanceMeters: 1000, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] },
    },
  });
  assert.equal(integrated.status, 201);
  const appId = (await integrated.json()).id;
  const appUpdate = (body) => request('/api/booking-details', {
    method: 'PUT', cookie: owner, body: { id: appId, ...body },
  });
  assert.equal((await appUpdate({ customer: 'Změněné jméno', phone: '+420777333444' })).status, 200);
  const appBooking = (await request('/api/bookings', { cookie: owner }).then((response) => response.json()))
    .find(({ id: bookingId }) => bookingId === appId);
  assert.equal(appBooking.customer, 'Změněné jméno');
  assert.equal(appBooking.priceCzk, 420);
  assert.equal(appBooking.pickupAt, appPickup);
  assert.equal((await appUpdate({
    customer: 'Změněné jméno', phone: '+420777333444', pickup: 'Nová adresa',
  })).status, 400);
});

test('integrated reservations block the driver from departure through return to base', async (t) => {
  const integrationKey = 'test-secret';
  let now = new Date().toISOString();
  const { request, login, schedule } = await listen(t, ':memory:', null, { integrationKey, clock: () => now });
  const cookie = await login('driver1');
  const pickupAt = timeTomorrow('10');
  const date = localDay(pickupAt);
  const startAt = addMinutes(pickupAt, -15);
  const endAt = addMinutes(pickupAt, 115);
  const drivers = ['driver1'];
  const times = { approachMinutes: 15, rideMinutes: 65, returnMinutes: 20, drivers, phone: '420777111222' };
  const integrated = (action, body, authorization = `Bearer ${integrationKey}`) =>
    request(`/api/integration/${action}`, { method: 'POST', body, authorization });
  assert.equal((await integrated('availability', { date, ...times }, 'Bearer wrong')).status, 403);
  assert.equal((await integrated('availability', { date, ...times, returnMinutes: -1 })).status, 400);
  assert.equal((await request('/api/bookings', { method: 'POST', body: booking(pickupAt) })).status, 403);
  const shift = await schedule({ method: 'POST', cookie, body: { startAt, endAt } });
  assert.equal(shift.status, 201);
  const readSlots = async () => (await (await integrated('availability', { date, ...times })).json()).slots;
  assert.deepEqual(await readSlots(), [pickupAt, addMinutes(pickupAt, 30)]);
  const appRide = { email: null, distanceMeters: 1000, billableMeters: 0, pickupCoordinates: [15, 50], destinationCoordinates: [16, 50] };
  const payload = { ...booking(pickupAt), ...times, appRide, requestId: 'test-quote', priceCzk: 420, payment: { mode: 'cash' } };
  assert.equal((await integrated('bookings', { ...payload, payment: undefined })).status, 400);
  const booked = await integrated('bookings', payload);
  assert.equal(booked.status, 201);
  const retry = await integrated('bookings', payload);
  assert.equal(retry.status, 200);
  const savedBooking = await booked.json();
  assert.deepEqual(await retry.json(), savedBooking);
  const customerList = () => integrated('customer-reservations', { phone: payload.phone });
  assert.equal((await integrated('customer-reservations', { phone: payload.phone }, 'Bearer wrong')).status, 403);
  assert.deepEqual(await (await integrated('customer-reservations', { phone: '420777222333' })).json(), { reservations: [] });
  const customerRows = (await (await customerList()).json()).reservations;
  assert.equal(customerRows[0].requestId, payload.requestId);
  assert.equal(customerRows[0].priceCzk, 420);
  assert.equal(customerRows[0].payment.state, 'cash');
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
  const visual = await request(`/api/owner-calendar-overview?from=${date}&to=${shiftDay(date)}`, { cookie: owner });
  assert.deepEqual((await visual.json()).bookingDays, { [date]: 2 });
  const overview = await (await request(`/api/owner-calendar?date=${date}`, { cookie: owner })).json();
  const assigned = overview.drivers.find(({ username }) => username === 'driver1');
  assert.equal(assigned.bookings.length, 2);
  assert.equal(assigned.bookings[0].source, 'app');
  assert.equal(assigned.bookings[0].phone, payload.phone);
  assert.deepEqual(assigned.free, [{ startAt: addMinutes(pickupAt, 100), endAt }]);
  assert.deepEqual(overview.drivers.find(({ username }) => username === 'driver2').shifts, []);
  const due = async (driver) => (await (await integrated('due', { driver })).json()).bookings;
  now = addMinutes(pickupAt, -121);
  assert.deepEqual(await due('driver1'), []);
  now = startAt;
  assert.deepEqual((await due('driver1')).map(({ requestId, phone, email }) => ({ requestId, phone, email })),
    [{ requestId: 'test-quote', phone: payload.phone, email: null }, { requestId: 'after-return', phone: payload.phone, email: null }]);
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
  const { request, login, schedule } = await listen(t);
  const owner = await login('owner');
  const driver = await login('driver1');
  const day = shiftDay(localDay(Date.now()), 366);
  const next = shiftDay(day);
  const startAt = slotsOn(day).at(-1);
  const midnight = slotsOn(next)[0];
  const endAt = addMinutes(midnight, 60);
  const saved = await schedule({ method: 'POST', cookie: driver, body: { startAt, endAt } });
  assert.equal(saved.status, 201);
  const savedShift = await saved.json();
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
    assert.deepEqual(entry.shifts.map(({ vehicleId, ...shift }) => shift), [savedShift]);
    assert.deepEqual(entry.free, [{ startAt: from, endAt: to }]);
    assert.deepEqual(entry.bookings, []);
  }
});

test('drivers submit only their own requests and overlapping approved shifts are rejected', async (t) => {
  const { request, login, approveEntry } = await listen(t);
  const first = await login('driver1');
  const second = await login('driver2');
  const owner = await login('owner');
  const times = [future(1), future(2), future(3), future(4)];
  const add = (cookie, startAt, endAt) => request('/api/shifts', { method: 'POST', cookie, body: { startAt, endAt } });
  assert.equal((await add(owner, times[0], times[2])).status, 403);
  assert.equal((await add(first, times[2], times[0])).status, 400);
  const created = await add(first, times[0], times[2]);
  assert.equal(created.status, 201);
  const initial = await created.json();
  const overlap = await (await add(first, times[1], times[3])).json();
  assert.deepEqual(await (await request('/api/shifts', { cookie: second })).json(), []);
  assert.equal((await approveEntry(initial)).status, 200);
  assert.equal((await approveEntry(overlap)).status, 409);
  const adjacent = await (await add(first, times[2], times[3])).json();
  assert.equal((await approveEntry(adjacent)).status, 200);
  const other = await (await add(second, times[0], times[2])).json();
  assert.equal((await approveEntry(other)).status, 200);
  const [shift] = await (await request('/api/shifts', { cookie: first })).json();
  const remove = (cookie) => request(`/api/shifts/${shift.id}`, { method: 'DELETE', cookie });
  assert.equal((await remove(second)).status, 404);
  const removal = await remove(first);
  assert.equal(removal.status, 202);
  assert.equal((await approveEntry(await removal.json())).status, 200);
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
    assert.equal((await first.schedule({ method: 'POST', cookie, body: {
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
