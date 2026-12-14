import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createApp } from '../src/server.js';

const now = '2027-01-01T10:00:00.000Z';
const startAt = '2027-01-05T07:00:00.000Z';
const endAt = '2027-01-05T15:00:00.000Z';
const accounts = new Map([
  ['owner', { role: 'owner', name: 'Owner', code: 'owner-code' }],
  ['driver1', { role: 'driver', name: 'Driver 1', code: 'driver-code' }],
  ['driver2', { role: 'driver', name: 'Driver 2', code: 'driver-code' }],
]);

async function setup(t, managed = true, filename = ':memory:', clock = () => now) {
  const messages = [];
  const claims = new Map();
  const drivers = [
    { id: 'employee-1', username: 'driver1', name: 'Driver 1', version: 1 },
    { id: 'employee-2', username: 'driver2', name: 'Driver 2', version: 1 },
  ];
  const vehicles = [
    { id: 'car-1', name: 'Auto 1', plate: '1A1', employees: [{ id: 'employee-1' }, { id: 'employee-2' }] },
    { id: 'car-2', name: 'Auto 2', plate: '2A2', employees: [{ id: 'employee-2' }] },
  ];
  const staff = {
    matches: (method, path) => (method === 'PUT' && /^\/api\/driver\/employees\/employee-[12]$/.test(path))
      || (method === 'DELETE' && /^\/api\/driver\/vehicles\/car-[12]$/.test(path)),
    request: async (method, path, body) => {
      if (path === '/api/dispatch-staff/directory') return Response.json({ drivers });
      if (path === '/api/dispatch-staff/vehicle-claims' && method === 'GET') {
        return Response.json({ claims: [...claims].map(([driverId, vehicleId]) => ({ driverId, vehicleId })) });
      }
      if (path === '/api/dispatch-staff/vehicle-claims' && method === 'PUT') {
        if (body.vehicleId && [...claims].some(([id, vehicle]) => id !== body.driverId && vehicle === body.vehicleId)) {
          return Response.json({ error: 'Vozidlo právě používá jiný řidič.' }, { status: 409 });
        }
        claims.set(body.driverId, body.vehicleId);
        return Response.json({ status: body.vehicleId ? 'claimed' : 'released' });
      }
      if (path === '/api/dispatch-staff/vehicle-assignments' && method === 'PUT') {
        for (const { id, expected, vehicleIds } of body.assignments) {
          const current = vehicles.filter(({ employees }) => employees.some((employee) => employee.id === id)).map((vehicle) => vehicle.id);
          if (current.length !== expected.length || current.some((vehicle) => !expected.includes(vehicle)) ||
              (claims.get(id) && !vehicleIds.includes(claims.get(id)))) {
            return Response.json({ error: 'Přiřazení se změnilo.' }, { status: 409 });
          }
        }
        for (const { id, vehicleIds } of body.assignments) {
          for (const vehicle of vehicles) {
            vehicle.employees = vehicle.employees.filter((employee) => employee.id !== id);
            if (vehicleIds.includes(vehicle.id)) vehicle.employees.push({ id });
          }
        }
        return Response.json({ saved: true });
      }
      if (path === '/api/driver/vehicles' && method === 'GET') return Response.json({ vehicles });
      if (path === '/api/dispatch-staff/login') return Response.json(drivers.find(({ username }) => username === body.username));
      if (method === 'PUT' && path.startsWith('/api/driver/employees/')) {
        const id = path.split('/').at(-1);
        for (const vehicle of vehicles) {
          vehicle.employees = vehicle.employees.filter((employee) => employee.id !== id);
          if (body.vehicleIds.includes(vehicle.id)) vehicle.employees.push({ id });
        }
        return Response.json({ ok: true });
      }
      if (method === 'DELETE' && path.startsWith('/api/driver/vehicles/')) return Response.json({ ok: true });
      throw new Error(`Unexpected ${method} ${path}`);
    },
  };
  const smsSender = { configured: true, send: async (to, text) => { messages.push({ to, text }); } };
  const server = createApp(filename, accounts, null, {
    staff: managed ? staff : null, smsSender, clock, integrationKey: 'integration-key',
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const close = async () => {
    if (server.listening) await new Promise((resolve) => server.close(resolve));
  };
  t.after(close);
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (path, method = 'GET', body, cookie) => fetch(`${base}/api/${path}`, {
    method,
    headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const login = async (username) => {
    const response = await request('login', 'POST', { username, code: accounts.get(username).code });
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  };
  const [owner, driver1, driver2] = await Promise.all(['owner', 'driver1', 'driver2'].map(login));
  const submit = (driver) => request('shifts', 'POST', { startAt, endAt }, driver);
  const decision = (id, approved, vehicleId, cookie = owner) =>
    request('owner-shift-requests/decision', 'POST', { id, approved, ...(vehicleId ? { vehicleId } : {}) }, cookie);
  const claim = (driver, vehicleId) => fetch(`${base}/api/integration/vehicle-claim`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer integration-key' },
    body: JSON.stringify({ driver, vehicleId }),
  });
  return { request, owner, driver1, driver2, submit, decision, claim, messages, vehicles, close, base, staff };
}

test('requests do not create shifts until the owner approves an assigned free vehicle', async (t) => {
  const { request, owner, driver1, driver2, submit, decision, messages } = await setup(t);
  const first = await submit(driver1);
  assert.equal(first.status, 201);
  const one = await first.json();
  assert.equal(one.status, 'pending');
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, '+420777182346');
  assert.match(messages[0].text, /Driver 1 odeslal žádost/);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), []);
  assert.equal((await request('owner-shift-requests', 'GET', undefined, driver1)).status, 403);
  assert.equal((await decision(one.id, true, 'car-1', driver1)).status, 403);
  assert.equal((await decision(one.id, true, 'car-2')).status, 409);
  assert.equal((await decision(one.id, true, 'car-1')).status, 200);
  assert.equal((await (await request('shifts', 'GET', undefined, driver1)).json()).length, 1);
  assert.equal((await decision(one.id, true, 'car-1')).status, 404);

  const two = await (await submit(driver2)).json();
  assert.equal((await decision(two.id, true, 'car-1')).status, 409);
  assert.equal((await decision(two.id, true, 'car-2')).status, 200);
  const calendar = await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json();
  assert.deepEqual(calendar.drivers.flatMap(({ shifts }) => shifts.map(({ vehicleId }) => vehicleId)).sort(), ['car-1', 'car-2']);
});

test('drivers can send multiple free intervals on several days in one approval request', async (t) => {
  const { request, owner, driver1, decision, messages } = await setup(t);
  const overlap = await request('shifts', 'POST', {
    shifts: [
      { startAt: '2027-01-05T09:00:00.000Z', endAt: '2027-01-05T12:00:00.000Z', freeVehicleId: 'car-1' },
      { startAt: '2027-01-05T11:00:00.000Z', endAt: '2027-01-05T14:00:00.000Z', freeVehicleId: 'car-1' },
    ],
  }, driver1);
  assert.equal(overlap.status, 400);
  const response = await request('shifts', 'POST', {
    shifts: [
      { startAt: '2027-01-05T09:00:00.000Z', endAt: '2027-01-05T12:00:00.000Z', freeVehicleId: 'car-1' },
      { startAt: '2027-01-05T14:00:00.000Z', endAt: '2027-01-05T17:00:00.000Z', freeVehicleId: 'car-1' },
      { startAt: '2027-01-07T09:00:00.000Z', endAt: '2027-01-07T12:00:00.000Z', freeVehicleId: 'car-1' },
    ],
  }, driver1);
  assert.equal(response.status, 201);
  const batch = await response.json();
  assert.equal(batch.status, 'pending');
  assert.equal(batch.payload.shifts.length, 3);
  assert.equal(messages.length, 1);
  assert.match(messages[0].text, /žádost o 3 směny/);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), []);
  const pending = await (await request('owner-shift-requests', 'GET', undefined, owner)).json();
  assert.equal(pending.length, 1);
  const overview = await (await request('owner-calendar-overview?from=2027-01-05&to=2027-01-08', 'GET', undefined, owner)).json();
  assert.deepEqual(overview.pendingShifts.map(({ requestId, driver, name, startAt, endAt }) =>
    ({ requestId, driver, name, startAt, endAt })), batch.payload.shifts.map(({ startAt, endAt }) => ({
    requestId: batch.id, driver: 'driver1', name: 'Driver 1', startAt, endAt,
  })));
  const ownerDay = await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json();
  assert.deepEqual(ownerDay.pendingShifts.map(({ startAt, endAt }) => ({ startAt, endAt })),
    batch.payload.shifts.slice(0, 2).map(({ startAt, endAt }) => ({ startAt, endAt })));
  const firstDay = await (await request('driver-calendar?date=2027-01-05', 'GET', undefined, driver1)).json();
  assert.equal(firstDay.requests.length, 1);
  const emptyDay = await (await request('driver-calendar?date=2027-01-06', 'GET', undefined, driver1)).json();
  assert.equal(emptyDay.requests.length, 0);
  assert.equal((await decision(batch.id, true)).status, 200);
  const approved = await (await request('shifts', 'GET', undefined, driver1)).json();
  assert.deepEqual(approved.map(({ startAt, endAt }) => ({ startAt, endAt })), batch.payload.shifts);
  const completedRequest = (await (await request('shift-requests', 'GET', undefined, driver1)).json())
    .find(({ id }) => id === batch.id);
  assert.deepEqual(completedRequest.payload.driverNotifications[0], {
    id: `${batch.id}-1`, kind: 'approved', shifts: batch.payload.shifts, createdAt: now,
  });
  assert.equal((await (await request('owner-shift-requests', 'GET', undefined, owner)).json()).length, 0);
  assert.deepEqual((await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json()).pendingShifts, []);
});

test('copying a day can use pending individual shifts without copying other days or drivers', async (t) => {
  const { request, driver1, driver2 } = await setup(t);
  const send = (driver, shifts) => request('shifts', 'POST', { shifts }, driver);
  const first = await send(driver1, [
    { startAt: '2027-01-05T09:00:00.000Z', endAt: '2027-01-05T12:00:00.000Z', freeVehicleId: 'car-1' },
    { startAt: '2027-01-07T08:00:00.000Z', endAt: '2027-01-07T10:00:00.000Z', freeVehicleId: 'car-1' },
  ]);
  assert.equal(first.status, 201);
  assert.equal((await send(driver1, [
    { startAt: '2027-01-05T11:00:00.000Z', endAt: '2027-01-05T14:00:00.000Z', freeVehicleId: 'car-1' },
  ])).status, 201);
  assert.equal((await send(driver2, [
    { startAt: '2027-01-05T16:00:00.000Z', endAt: '2027-01-05T17:00:00.000Z', freeVehicleId: 'car-2' },
  ])).status, 201);

  const response = await request('driver-calendar/copy', 'POST', {
    sourceDate: '2027-01-05', dates: ['2027-01-06', '2027-01-08'],
  }, driver1);
  assert.equal(response.status, 200);
  assert.deepEqual((await response.json()).copied, ['2027-01-06', '2027-01-08']);
  const target = await (await request('driver-calendar?date=2027-01-06', 'GET', undefined, driver1)).json();
  assert.deepEqual(target.shifts, []);
  const copied = target.requests.find(({ kind, status }) => kind === 'day' && status === 'pending');
  assert.deepEqual(copied.payload.ranges, [{ from: '10:00', to: '15:00' }]);
  assert.deepEqual(copied.payload.intervals, [
    { startAt: '2027-01-06T09:00:00.000Z', endAt: '2027-01-06T14:00:00.000Z' },
  ]);
});

test('owner can edit, approve and reject shifts individually in a grouped request', async (t) => {
  const { request, owner, driver1 } = await setup(t);
  const response = await request('shifts', 'POST', {
    shifts: [
      { startAt: '2027-01-05T09:00:00.000Z', endAt: '2027-01-05T12:00:00.000Z', freeVehicleId: 'car-1' },
      { startAt: '2027-01-05T14:00:00.000Z', endAt: '2027-01-05T17:00:00.000Z', freeVehicleId: 'car-1' },
      { startAt: '2027-01-07T09:00:00.000Z', endAt: '2027-01-07T12:00:00.000Z', freeVehicleId: 'car-1' },
    ],
  }, driver1);
  assert.equal(response.status, 201);
  const batch = await response.json();
  const decideItem = (index, action, shift, replacement = {}) => request('owner-shift-requests/item', 'POST', {
    id: batch.id, index, action, expectedStartAt: shift.startAt, expectedEndAt: shift.endAt, ...replacement,
  }, owner);

  const overlap = await decideItem(1, 'edit', batch.payload.shifts[1], {
    startAt: '2027-01-05T10:00:00.000Z', endAt: '2027-01-05T11:00:00.000Z',
  });
  assert.equal(overlap.status, 409);

  const changedShift = {
    startAt: '2027-01-05T17:00:00.000Z',
    endAt: '2027-01-05T20:00:00.000Z',
  };
  const edited = await decideItem(1, 'edit', batch.payload.shifts[1], changedShift);
  assert.equal(edited.status, 200);
  assert.deepEqual(await edited.json(), { status: 'edited', remaining: 3 });

  const approved = await decideItem(0, 'approve', batch.payload.shifts[0]);
  assert.equal(approved.status, 200);
  assert.deepEqual(await approved.json(), { status: 'approved', remaining: 2 });
  let driverRequest = (await (await request('shift-requests', 'GET', undefined, driver1)).json())
    .find(({ id }) => id === batch.id);
  assert.deepEqual(driverRequest.payload.driverNotifications, [{
    id: `${batch.id}-1`, kind: 'partial-approved', shifts: [batch.payload.shifts[0]], createdAt: now,
  }]);
  let pending = await (await request('owner-shift-requests', 'GET', undefined, owner)).json();
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0].payload.shifts, [
    { ...batch.payload.shifts[1], ...changedShift },
    batch.payload.shifts[2],
  ]);
  assert.deepEqual((await (await request('shifts', 'GET', undefined, driver1)).json())
    .map(({ startAt, endAt }) => ({ startAt, endAt })), [batch.payload.shifts[0]]);

  const rejected = await decideItem(0, 'reject', { ...batch.payload.shifts[1], ...changedShift });
  assert.equal(rejected.status, 200);
  assert.deepEqual(await rejected.json(), { status: 'rejected', remaining: 1 });
  const stale = await decideItem(0, 'approve', { ...batch.payload.shifts[1], ...changedShift });
  assert.equal(stale.status, 409);

  const finalShift = batch.payload.shifts[2];
  const approvedLast = await decideItem(0, 'approve', finalShift);
  assert.equal(approvedLast.status, 200);
  assert.deepEqual(await approvedLast.json(), { status: 'approved', remaining: 0 });
  driverRequest = (await (await request('shift-requests', 'GET', undefined, driver1)).json())
    .find(({ id }) => id === batch.id);
  assert.deepEqual(driverRequest.payload.driverNotifications, [
    { id: `${batch.id}-1`, kind: 'partial-approved', shifts: [batch.payload.shifts[0]], createdAt: now },
    { id: `${batch.id}-2`, kind: 'approved', shifts: [finalShift], createdAt: now },
  ]);
  pending = await (await request('owner-shift-requests', 'GET', undefined, owner)).json();
  assert.deepEqual(pending, []);
  assert.equal((await (await request('shifts', 'GET', undefined, driver1)).json()).length, 2);
});

test('individual approval keeps a request pending when the required vehicle is unavailable', async (t) => {
  const { request, owner, driver1 } = await setup(t);
  const requestedShifts = [
    { startAt, endAt, freeVehicleId: 'car-1' },
    { startAt: '2027-01-06T09:00:00.000Z', endAt: '2027-01-06T12:00:00.000Z', freeVehicleId: 'car-1' },
  ];
  const requestResponse = await request('shifts', 'POST', { shifts: requestedShifts }, driver1);
  assert.equal(requestResponse.status, 201);
  const batch = await requestResponse.json();
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, owner)).status, 200);

  const approval = await request('owner-shift-requests/item', 'POST', {
    id: batch.id, index: 0, action: 'approve',
    expectedStartAt: startAt, expectedEndAt: endAt,
  }, owner);
  assert.equal(approval.status, 409);
  const pending = await (await request('owner-shift-requests', 'GET', undefined, owner)).json();
  assert.equal(pending.length, 1);
  assert.deepEqual(pending[0].payload.shifts, batch.payload.shifts);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), []);
});

test('owner can remove an expired shift while another shift in its request is still pending', async (t) => {
  let time = now;
  const { request, owner, driver1 } = await setup(t, true, ':memory:', () => time);
  const response = await request('shifts', 'POST', {
    shifts: [
      { startAt: '2027-01-05T09:00:00.000Z', endAt: '2027-01-05T12:00:00.000Z', freeVehicleId: 'car-1' },
      { startAt: '2027-01-07T09:00:00.000Z', endAt: '2027-01-07T12:00:00.000Z', freeVehicleId: 'car-1' },
    ],
  }, driver1);
  assert.equal(response.status, 201);
  const batch = await response.json();
  time = '2027-01-05T13:00:00.000Z';

  const removal = await request('owner-shift-requests/item', 'POST', {
    id: batch.id, index: 0, action: 'reject',
    expectedStartAt: batch.payload.shifts[0].startAt,
    expectedEndAt: batch.payload.shifts[0].endAt,
  }, owner);
  assert.equal(removal.status, 200);
  assert.deepEqual(await removal.json(), { status: 'rejected', remaining: 1 });
  const pending = await (await request('owner-shift-requests', 'GET', undefined, owner)).json();
  assert.deepEqual(pending[0].payload.shifts, [batch.payload.shifts[1]]);
});

test('a stale free interval rejects a multi-day request without creating a partial request', async (t) => {
  const { request, owner, driver1, driver2, submit, decision } = await setup(t);
  const other = await (await submit(driver2)).json();
  assert.equal((await decision(other.id, true, 'car-1')).status, 200);
  const response = await request('shifts', 'POST', {
    shifts: [
      { startAt: startAt, endAt: endAt, freeVehicleId: 'car-1' },
      { startAt: '2027-01-06T09:00:00.000Z', endAt: '2027-01-06T12:00:00.000Z', freeVehicleId: 'car-1' },
    ],
  }, driver1);
  assert.equal(response.status, 409);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), []);
  assert.deepEqual(await (await request('owner-shift-requests', 'GET', undefined, owner)).json(), []);
});

test('approving a grouped request is atomic when one selected shift is no longer coverable', async (t) => {
  const { request, owner, driver1, driver2, submit, decision, vehicles } = await setup(t);
  vehicles[1].employees = [];
  const batchResponse = await request('shifts', 'POST', {
    shifts: [
      { startAt: '2027-01-05T12:00:00.000Z', endAt: '2027-01-05T14:00:00.000Z', freeVehicleId: 'car-1' },
      { startAt: '2027-01-05T16:00:00.000Z', endAt: '2027-01-05T18:00:00.000Z', freeVehicleId: 'car-1' },
    ],
  }, driver1);
  const batch = await batchResponse.json();
  assert.equal(batchResponse.status, 201);
  const other = await (await submit(driver2)).json();
  assert.equal((await decision(other.id, true, 'car-1')).status, 200);
  assert.equal((await decision(batch.id, true)).status, 409);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), []);
  assert.equal((await (await request('owner-shift-requests', 'GET', undefined, owner)).json()).length, 1);
});

test('approval without a fixed car reallocates flexible future shifts without overbooking', async (t) => {
  const { request, owner, driver1, driver2, submit, decision } = await setup(t);
  const first = await (await submit(driver2)).json();
  assert.equal((await decision(first.id, true, 'car-1')).status, 200);
  const second = await (await submit(driver1)).json();
  assert.equal((await decision(second.id, true)).status, 200);
  const calendar = await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json();
  const shifts = calendar.drivers.flatMap(({ username, shifts }) => shifts.map((item) => ({ username, ...item })));
  assert.equal(shifts.find(({ username }) => username === 'driver1').vehicleId, 'car-1');
  assert.equal(shifts.find(({ username }) => username === 'driver2').vehicleId, 'car-2');
});

test('owner-created shifts reallocate other future shifts without exceeding vehicle capacity', async (t) => {
  const { request, owner, driver2, submit, decision } = await setup(t);
  const first = await (await submit(driver2)).json();
  assert.equal((await decision(first.id, true, 'car-1')).status, 200);
  const created = await request('owner-shifts', 'POST', { driver: 'driver1', vehicleId: 'car-1', startAt, endAt }, owner);
  assert.equal(created.status, 201);
  const calendar = await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json();
  assert.equal(calendar.drivers.find(({ username }) => username === 'driver2').shifts[0].vehicleId, 'car-2');
});

test('only the owner can remove future shifts and bookings protect an assigned shift', async (t) => {
  const { request, owner, driver1 } = await setup(t);
  const created = await request('owner-shifts', 'POST', { driver: 'driver1', vehicleId: 'car-1', startAt, endAt }, owner);
  assert.equal(created.status, 201);
  const shift = await created.json();
  const path = `owner-shifts/${shift.id}`;

  assert.equal((await request('driver-shift-notifications', 'GET', undefined, owner)).status, 403);
  assert.deepEqual(await (await request('driver-shift-notifications', 'GET', undefined, driver1)).json(), []);
  assert.equal((await request(path, 'DELETE')).status, 401);
  assert.equal((await request(path, 'DELETE', undefined, driver1)).status, 403);
  const booking = await request('phone-bookings', 'POST', {
    customer: 'Test', phone: '+420777123456', pickup: 'A', destination: 'B',
    pickupAt: '2027-01-05T13:00:00.000Z',
    startAt: '2027-01-05T12:45:00.000Z', endAt: '2027-01-05T13:45:00.000Z',
  }, driver1);
  assert.equal(booking.status, 201);
  assert.equal((await request(path, 'DELETE', undefined, owner)).status, 409);

  const protectedCalendar = await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json();
  assert.equal(protectedCalendar.drivers.find(({ username }) => username === 'driver1').shifts.length, 1);

  const nextStart = '2027-01-06T07:00:00.000Z';
  const nextEnd = '2027-01-06T15:00:00.000Z';
  const removable = await request('owner-shifts', 'POST', {
    driver: 'driver1', vehicleId: 'car-1', startAt: nextStart, endAt: nextEnd,
  }, owner);
  assert.equal(removable.status, 201);
  const nextShift = await removable.json();
  assert.equal((await request(`owner-shifts/${nextShift.id}`, 'DELETE', undefined, owner)).status, 204);
  const notifications = await (await request('driver-shift-notifications', 'GET', undefined, driver1)).json();
  assert.equal(notifications.length, 1);
  assert.deepEqual(notifications[0], {
    id: 1, kind: 'cancelled',
    shift: { id: nextShift.id, driver: 'driver1', startAt: nextStart, endAt: nextEnd, vehicleId: 'car-1' },
    createdAt: now,
  });
  const removedCalendar = await (await request('owner-calendar?date=2027-01-06', 'GET', undefined, owner)).json();
  assert.equal(removedCalendar.drivers.find(({ username }) => username === 'driver1').shifts.length, 0);
});

test('drivers safely exchange permitted cars during approved shifts', async (t) => {
  let time = now;
  const { request, owner, driver1, driver2, submit, decision, claim, vehicles } = await setup(t, true, ':memory:', () => time);
  vehicles[1].employees.push({ id: 'employee-1' });
  const first = await (await submit(driver1)).json();
  const second = await (await submit(driver2)).json();
  assert.equal((await decision(first.id, true, 'car-1')).status, 200);
  assert.equal((await decision(second.id, true, 'car-2')).status, 200);
  const booking = await request('phone-bookings', 'POST', {
    customer: 'Test', phone: '+420777123456', pickup: 'A', destination: 'B',
    pickupAt: '2027-01-05T13:00:00.000Z',
    startAt: '2027-01-05T12:45:00.000Z', endAt: '2027-01-05T13:45:00.000Z',
  }, driver1);
  assert.equal(booking.status, 201);
  time = '2027-01-05T10:00:00.000Z';
  assert.equal((await claim('driver1', 'car-1')).status, 200);
  assert.equal((await claim('driver2', 'car-2')).status, 200);
  assert.equal((await claim('driver1', 'car-2')).status, 409);
  assert.equal((await claim('driver1', null)).status, 200);
  assert.equal((await claim('driver2', 'car-1')).status, 200);
  assert.equal((await claim('driver1', 'car-2')).status, 200);
  const calendar = await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json();
  const shifts = calendar.drivers.flatMap(({ username, shifts }) => shifts.map((item) => ({ username, ...item })));
  assert.equal(shifts.find(({ username }) => username === 'driver1').vehicleId, 'car-2');
  assert.equal(shifts.find(({ username }) => username === 'driver2').vehicleId, 'car-1');
  assert.equal((await (await request('driver-calendar?date=2027-01-05', 'GET', undefined, driver1)).json()).bookings.length, 1);
});

test('a broken car can be released even when no replacement can cover its shift', async (t) => {
  let time = now;
  const { request, owner, driver1, submit, decision, claim } = await setup(t, true, ':memory:', () => time);
  const shift = await (await submit(driver1)).json();
  assert.equal((await decision(shift.id, true, 'car-1')).status, 200);
  time = '2027-01-05T08:00:00.000Z';
  assert.equal((await claim('driver1', 'car-1')).status, 200);
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, owner)).status, 200);
  assert.equal((await claim('driver1', null)).status, 200);
  assert.equal((await claim('driver1', 'car-1')).status, 409);
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: false }, owner)).status, 200);
  assert.equal((await claim('driver1', 'car-1')).status, 200);
});

test('a lost claim response is reconciled before another driver can take the vehicle', async (t) => {
  const { staff, claim } = await setup(t);
  const request = staff.request;
  let loseResponse = true;
  staff.request = async (method, path, body) => {
    const result = await request(method, path, body);
    if (loseResponse && method === 'PUT' && path === '/api/dispatch-staff/vehicle-claims') {
      loseResponse = false;
      throw new Error('Simulated lost response');
    }
    return result;
  };
  assert.equal((await claim('driver1', 'car-1')).status, 500);
  assert.equal((await claim('driver2', 'car-1')).status, 409);
  assert.equal((await claim('driver1', null)).status, 200);
  assert.equal((await claim('driver2', 'car-1')).status, 200);
});

test('day changes and cancellation stay pending, preserve booked rides, and can be rejected or withdrawn', async (t) => {
  const { request, driver1, submit, decision } = await setup(t);
  const initial = await (await submit(driver1)).json();
  assert.equal((await decision(initial.id, true, 'car-1')).status, 200);
  const saved = await (await request('shifts', 'GET', undefined, driver1)).json();
  const pickupAt = '2027-01-05T10:00:00.000Z';
  const booking = await request('phone-bookings', 'POST', {
    customer: 'Test', phone: '+420777123456', pickup: 'A', destination: 'B', pickupAt,
    startAt: '2027-01-05T09:45:00.000Z', endAt: '2027-01-05T10:45:00.000Z',
  }, driver1);
  assert.equal(booking.status, 201);
  assert.equal((await request('driver-calendar', 'PUT', {
    date: '2027-01-05', mode: 'off', ranges: [],
  }, driver1)).status, 204);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), saved);
  const requests = await (await request('shift-requests', 'GET', undefined, driver1)).json();
  const day = requests.find(({ kind, status }) => kind === 'day' && status === 'pending');
  assert.equal((await decision(day.id, true)).status, 409);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), saved);
  assert.equal((await decision(day.id, false)).status, 200);

  const removal = await request(`shifts/${saved[0].id}`, 'DELETE', undefined, driver1);
  assert.equal(removal.status, 202);
  const removalRequest = await removal.json();
  assert.equal((await decision(removalRequest.id, true)).status, 409);
  assert.equal((await request(`shift-requests/${removalRequest.id}`, 'DELETE', undefined, driver1)).status, 204);
  assert.deepEqual(await (await request('shifts', 'GET', undefined, driver1)).json(), saved);
});

test('out-of-service vehicles cannot be approved and stop new bookings without deleting shifts', async (t) => {
  const { request, owner, driver1, submit, decision } = await setup(t);
  const first = await (await submit(driver1)).json();
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, owner)).status, 200);
  assert.equal((await decision(first.id, true, 'car-1')).status, 409);
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: false }, owner)).status, 200);
  assert.equal((await decision(first.id, true, 'car-1')).status, 200);
  const existing = await request('phone-bookings', 'POST', {
    customer: 'Test', phone: '+420777123456', pickup: 'A', destination: 'B',
    pickupAt: '2027-01-05T10:00:00.000Z', startAt: '2027-01-05T09:45:00.000Z', endAt: '2027-01-05T10:45:00.000Z',
  }, driver1);
  assert.equal(existing.status, 201);
  const { id } = await existing.json();
  assert.equal((await request('fleet-status', 'GET', undefined, driver1)).status, 403);
  const unavailable = await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, owner);
  assert.equal(unavailable.status, 200);
  assert.deepEqual((await unavailable.json()).affected[0].bookings.map((item) => item.id), [id]);
  const booking = await request('phone-bookings', 'POST', {
    customer: 'Test', phone: '+420777123456', pickup: 'A', destination: 'B',
    pickupAt: '2027-01-05T12:00:00.000Z', startAt: '2027-01-05T11:45:00.000Z', endAt: '2027-01-05T12:45:00.000Z',
  }, driver1);
  assert.equal(booking.status, 409);
  assert.equal((await (await request('shifts', 'GET', undefined, driver1)).json()).length, 1);
  assert.equal((await (await request('driver-calendar?date=2027-01-05', 'GET', undefined, driver1)).json()).bookings[0].id, id);
});

test('competing approvals atomically reserve a shared car', async (t) => {
  const { driver1, driver2, submit, decision } = await setup(t);
  const [first, second] = await Promise.all([submit(driver1), submit(driver2)]);
  const [one, two] = await Promise.all([first.json(), second.json()]);
  const results = await Promise.all([decision(one.id, true, 'car-1'), decision(two.id, true, 'car-1')]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
});

test('local fleet supports assigned vehicles and protects future shifts from removal', async (t) => {
  const { request, owner, driver1, submit, decision } = await setup(t, false);
  const pending = await (await submit(driver1)).json();
  assert.equal((await decision(pending.id, true, 'missing')).status, 409);
  const added = await request('local-fleet', 'PUT', {
    name: 'Local car', plate: '1A1 1234', drivers: ['driver1'],
  }, owner);
  assert.equal(added.status, 200);
  const { id } = await added.json();
  assert.equal((await decision(pending.id, true, id)).status, 200);
  assert.equal((await request('local-fleet', 'PUT', {
    id, name: 'Local car', plate: '1A1 1234', drivers: [],
  }, owner)).status, 409);
  assert.equal((await request('local-fleet/remove', 'POST', { id }, owner)).status, 409);
  assert.equal((await request('local-fleet', 'PUT', {
    id, name: 'Local car', plate: '1A1 1234', drivers: ['driver1'],
  }, driver1)).status, 403);
});

test('adjacent approved days merge and a changed schedule invalidates a pending request', async (t) => {
  const { request, owner, driver1, decision } = await setup(t);
  const save = (date, mode) => request('driver-calendar', 'PUT', { date, mode, ranges: [] }, driver1);
  const pending = async (date) => (await (await request('shift-requests', 'GET', undefined, driver1)).json())
    .find((entry) => entry.kind === 'day' && entry.payload.day === date && entry.status === 'pending');
  assert.equal((await save('2027-01-05', 'all-day')).status, 204);
  assert.equal((await decision((await pending('2027-01-05')).id, true, 'car-1')).status, 200);
  assert.equal((await save('2027-01-06', 'all-day')).status, 204);
  assert.equal((await decision((await pending('2027-01-06')).id, true, 'car-1')).status, 200);
  const shifts = await (await request('shifts', 'GET', undefined, driver1)).json();
  assert.equal(shifts.length, 1);
  assert.equal(shifts[0].startAt, '2027-01-04T23:00:00.000Z');
  assert.equal(shifts[0].endAt, '2027-01-06T23:00:00.000Z');
  assert.equal((await save('2027-01-05', 'off')).status, 204);
  const requestId = (await pending('2027-01-05')).id;
  assert.equal((await request('owner-shifts', 'PUT', {
    id: shifts[0].id, driver: 'driver1', vehicleId: 'car-1',
    startAt: '2027-01-05T00:00:00.000Z', endAt: shifts[0].endAt,
  }, owner)).status, 200);
  assert.equal((await decision(requestId, true)).status, 409);
});

test('legacy overlapping shifts can be assigned distinct cars without losing them', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-legacy-fleet-'));
  const filename = join(directory, 'taxi.sqlite');
  const db = new DatabaseSync(filename);
  db.exec(`CREATE TABLE shifts (id INTEGER PRIMARY KEY, driver TEXT NOT NULL, start_at TEXT NOT NULL, end_at TEXT NOT NULL);
    INSERT INTO shifts VALUES (1, 'driver1', '${startAt}', '${endAt}'), (2, 'driver2', '${startAt}', '${endAt}')`);
  db.close();
  const { request, owner } = await setup(t, true, filename);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const edit = (id, driver, vehicleId) => request('owner-shifts', 'PUT', {
    id, driver, vehicleId, startAt, endAt,
  }, owner);
  assert.equal((await edit(1, 'driver1', 'car-1')).status, 200);
  assert.equal((await edit(2, 'driver2', 'car-1')).status, 409);
  assert.equal((await edit(2, 'driver2', 'car-2')).status, 200);
  const fleet = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.deepEqual(fleet.shifts.map(({ vehicleId }) => vehicleId).sort(), ['car-1', 'car-2']);
});

test('fleet locking prevents conflicting approvals across two server instances', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-fleet-lock-'));
  const filename = join(directory, 'taxi.sqlite');
  const first = await setup(t, true, filename);
  const second = await setup(t, true, filename);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const one = await (await first.submit(first.driver1)).json();
  const two = await (await second.submit(second.driver2)).json();
  const results = await Promise.all([
    first.decision(one.id, true, 'car-1'), second.decision(two.id, true, 'car-1'),
  ]);
  assert.deepEqual(results.map(({ status }) => status).sort(), [200, 409]);
});

test('managed employee reassignment and vehicle removal cannot invalidate approved shifts', async (t) => {
  const { request, owner, driver1, driver2, submit, decision } = await setup(t);
  const one = await (await submit(driver1)).json();
  assert.equal((await decision(one.id, true, 'car-1')).status, 200);
  assert.equal((await request('driver/employees/employee-1', 'PUT', { vehicleIds: [] }, owner)).status, 409);
  assert.equal((await request('driver/vehicles/car-1', 'DELETE', undefined, owner)).status, 409);
  assert.equal((await request('driver/employees/employee-1', 'PUT', { vehicleIds: ['car-1'] }, owner)).status, 200);
  const two = await (await submit(driver2)).json();
  assert.equal((await request('driver/employees/employee-2', 'PUT', { vehicleIds: ['car-2'] }, owner)).status, 200);
  assert.equal((await decision(two.id, true, 'car-1')).status, 409);
  assert.equal((await decision(two.id, true, 'car-2')).status, 200);
});

test('changing permitted cars replans future shifts without moving an occupied car', async (t) => {
  const { request, owner, driver2, submit, decision, claim } = await setup(t);
  const shift = await (await submit(driver2)).json();
  assert.equal((await decision(shift.id, true, 'car-1')).status, 200);
  assert.equal((await request('driver/employees/employee-2', 'PUT', { vehicleIds: ['car-2'] }, owner)).status, 200);
  const calendar = await (await request('owner-calendar?date=2027-01-05', 'GET', undefined, owner)).json();
  assert.equal(calendar.drivers.find(({ username }) => username === 'driver2').shifts[0].vehicleId, 'car-2');
  assert.equal((await claim('driver2', 'car-2')).status, 200);
  assert.equal((await request('driver/employees/employee-2', 'PUT', { vehicleIds: ['car-1'] }, owner)).status, 409);
});

for (const method of ['employee', 'batch']) {
  test(`${method} permits one available car to cover the same driver's overlapping shifts`, async (t) => {
    let time = now;
    const directory = await mkdtemp(join(tmpdir(), 'taxi-fleet-one-driver-'));
    const filename = join(directory, 'taxi.sqlite');
    const { request, owner, driver1, submit, decision, vehicles, staff, close } =
      await setup(t, true, filename, () => time);
    t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
    vehicles[1].employees.push({ id: 'employee-1' });
    const first = await (await submit(driver1)).json();
    assert.equal((await decision(first.id, true, 'car-1')).status, 200);
    const database = new DatabaseSync(filename);
    try {
      database.prepare('INSERT INTO shifts (driver, start_at, end_at, vehicle_id) VALUES (?, ?, ?, ?)')
        .run('driver1', '2027-01-05T12:00:00.000Z', '2027-01-05T20:00:00.000Z', 'car-1');
    } finally { database.close(); }
    const original = staff.request;
    staff.request = async (verb, path, body) => {
      if (verb === 'GET' && path === '/api/dispatch-staff/vehicle-claims') {
        return Response.json({ claims: [
          { driverId: 'employee-1', vehicleId: null },
          { driverId: 'employee-2', vehicleId: null },
        ] });
      }
      return original(verb, path, body);
    };
    time = '2027-01-05T08:00:00.000Z';
    const fleet = await (await request('fleet-status', 'GET', undefined, owner)).json();
    const response = method === 'employee'
      ? await request('driver/employees/employee-1', 'PUT', { vehicleIds: ['car-2'] }, owner)
      : await request('fleet-assignments', 'PUT', {
        version: fleet.assignmentVersion,
        assignments: [
          { driver: 'driver1', vehicleIds: ['car-2'] },
          { driver: 'driver2', vehicleIds: ['car-1', 'car-2'] },
        ],
      }, owner);
    assert.equal(response.status, 200, await response.clone().text());
    const result = await (await request('fleet-status', 'GET', undefined, owner)).json();
    assert.deepEqual(result.shifts.filter(({ driver }) => driver === 'driver1').map(({ vehicleId }) => vehicleId),
      ['car-2', 'car-2']);
  });
}

test('two overlapping shifts can move between three permitted cars', async (t) => {
  const { request, owner, driver1, driver2, submit, decision, vehicles } = await setup(t);
  vehicles[0].employees = [{ id: 'employee-1' }];
  vehicles[1].employees.push({ id: 'employee-1' });
  vehicles.push({ id: 'car-3', name: 'Auto 3', plate: '3A3', employees: [{ id: 'employee-2' }] });
  const one = await (await submit(driver1)).json();
  const two = await (await submit(driver2)).json();
  assert.equal((await decision(one.id, true, 'car-1')).status, 200);
  assert.equal((await decision(two.id, true, 'car-2')).status, 200);
  assert.equal((await request('driver/employees/employee-1', 'PUT', { vehicleIds: ['car-2'] }, owner)).status, 200);
  const fleet = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.equal(fleet.shifts.find(({ driver }) => driver === 'driver1').vehicleId, 'car-2');
  assert.equal(fleet.shifts.find(({ driver }) => driver === 'driver2').vehicleId, 'car-3');
});

test('owner can atomically exchange permitted cars for two overlapping shifts', async (t) => {
  const { request, owner, driver1, driver2, submit, decision } = await setup(t);
  const one = await (await submit(driver1)).json();
  const two = await (await submit(driver2)).json();
  assert.equal((await decision(one.id, true, 'car-1')).status, 200);
  assert.equal((await decision(two.id, true, 'car-2')).status, 200);
  const initial = await (await request('fleet-status', 'GET', undefined, owner)).json();
  const assignments = [
    { driver: 'driver1', vehicleIds: ['car-2'] },
    { driver: 'driver2', vehicleIds: ['car-1'] },
  ];
  assert.equal((await request('fleet-assignments', 'PUT', { version: initial.assignmentVersion, assignments }, driver1)).status, 403);
  assert.equal((await request('fleet-assignments', 'PUT', { version: initial.assignmentVersion, assignments }, owner)).status, 200);
  const after = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.equal(after.shifts.find(({ driver }) => driver === 'driver1').vehicleId, 'car-2');
  assert.equal(after.shifts.find(({ driver }) => driver === 'driver2').vehicleId, 'car-1');
  assert.equal((await request('fleet-assignments', 'PUT', { version: initial.assignmentVersion, assignments }, owner)).status, 409);

  const impossible = [
    { driver: 'driver1', vehicleIds: [] },
    { driver: 'driver2', vehicleIds: ['car-1', 'car-2'] },
  ];
  const denied = await request('fleet-assignments', 'PUT', { version: after.assignmentVersion, assignments: impossible }, owner);
  assert.equal(denied.status, 409);
  assert.match((await denied.json()).error, /Driver 1.*05\.01\.27.*8:00/);
  const unchanged = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.equal(unchanged.assignmentVersion, after.assignmentVersion);
  assert.deepEqual(unchanged.shifts.map(({ driver, vehicleId }) => ({ driver, vehicleId })),
    after.shifts.map(({ driver, vehicleId }) => ({ driver, vehicleId })));
});

test('local fleet assignments are saved and replanned together', async (t) => {
  const { request, owner, driver1, driver2, submit, decision } = await setup(t, false);
  const car1 = await (await request('local-fleet', 'PUT', {
    name: 'Auto 1', plate: '1A1', drivers: ['driver1'],
  }, owner)).json();
  const car2 = await (await request('local-fleet', 'PUT', {
    name: 'Auto 2', plate: '2A2', drivers: ['driver2'],
  }, owner)).json();
  const one = await (await submit(driver1)).json();
  const two = await (await submit(driver2)).json();
  assert.equal((await decision(one.id, true, car1.id)).status, 200);
  assert.equal((await decision(two.id, true, car2.id)).status, 200);
  const before = await (await request('fleet-status', 'GET', undefined, owner)).json();
  const response = await request('fleet-assignments', 'PUT', {
    version: before.assignmentVersion,
    assignments: [
      { driver: 'driver1', vehicleIds: [car2.id] },
      { driver: 'driver2', vehicleIds: [car1.id] },
    ],
  }, owner);
  assert.equal(response.status, 200);
  const after = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.equal(after.shifts.find(({ driver }) => driver === 'driver1').vehicleId, car2.id);
  assert.equal(after.shifts.find(({ driver }) => driver === 'driver2').vehicleId, car1.id);
});

test('lost batch assignment response is reconciled without a partial swap', async (t) => {
  const { request, owner, staff } = await setup(t);
  const original = staff.request;
  staff.request = async (method, path, body) => {
    const response = await original(method, path, body);
    if (method === 'PUT' && path === '/api/dispatch-staff/vehicle-assignments') {
      throw new Error('Simulated lost batch response');
    }
    return response;
  };
  const before = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.equal((await request('fleet-assignments', 'PUT', {
    version: before.assignmentVersion,
    assignments: [
      { driver: 'driver1', vehicleIds: ['car-2'] },
      { driver: 'driver2', vehicleIds: ['car-1'] },
    ],
  }, owner)).status, 500);
  const after = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.deepEqual(after.vehicles.map(({ id, drivers }) => [id, drivers.map(({ username }) => username)]), [
    ['car-1', ['driver2']], ['car-2', ['driver1']],
  ]);
});

test('a rejected batch does not leave pre-existing uncovered shifts locked', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-fleet-batch-rejected-'));
  const filename = join(directory, 'taxi.sqlite');
  const { request, owner, vehicles, staff, close } = await setup(t, true, filename);
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  for (const vehicle of vehicles) vehicle.employees = [];
  const database = new DatabaseSync(filename);
  try {
    const insert = database.prepare('INSERT INTO shifts (driver, start_at, end_at) VALUES (?, ?, ?)');
    insert.run('driver1', startAt, endAt);
    insert.run('driver2', startAt, endAt);
  } finally { database.close(); }
  const original = staff.request;
  let reject = true;
  staff.request = async (method, path, body) => {
    if (reject && method === 'PUT' && path === '/api/dispatch-staff/vehicle-assignments') {
      reject = false;
      return Response.json({ error: 'Přiřazení se mezitím změnilo.' }, { status: 409 });
    }
    return original(method, path, body);
  };
  const before = await (await request('fleet-status', 'GET', undefined, owner)).json();
  const changes = {
    version: before.assignmentVersion,
    assignments: [
      { driver: 'driver1', vehicleIds: ['car-1'] },
      { driver: 'driver2', vehicleIds: ['car-2'] },
    ],
  };
  assert.equal((await request('fleet-assignments', 'PUT', changes, owner)).status, 409);
  assert.equal((await request('fleet-status', 'GET', undefined, owner)).status, 200);
  assert.equal((await request('fleet-assignments', 'PUT', changes, owner)).status, 200);
  const after = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.deepEqual(after.shifts.map(({ driver, vehicleId }) => ({ driver, vehicleId })), [
    { driver: 'driver1', vehicleId: 'car-1' }, { driver: 'driver2', vehicleId: 'car-2' },
  ]);
});

test('batch assignment cannot revoke a car actually selected by a driver', async (t) => {
  const { request, owner, claim } = await setup(t);
  assert.equal((await claim('driver1', 'car-1')).status, 200);
  const fleet = await (await request('fleet-status', 'GET', undefined, owner)).json();
  const response = await request('fleet-assignments', 'PUT', {
    version: fleet.assignmentVersion,
    assignments: [
      { driver: 'driver1', vehicleIds: [] },
      { driver: 'driver2', vehicleIds: ['car-1', 'car-2'] },
    ],
  }, owner);
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /Driver 1.*uvolnit/);
});

test('adding a permitted car remains possible while another shift has no operational car', async (t) => {
  const { request, owner, driver1, submit, decision } = await setup(t);
  assert.equal((await request('driver/employees/employee-2', 'PUT', { vehicleIds: ['car-2'] }, owner)).status, 200);
  const shift = await (await submit(driver1)).json();
  assert.equal((await decision(shift.id, true, 'car-1')).status, 200);
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, owner)).status, 200);
  assert.equal((await request('driver/employees/employee-2', 'PUT', { vehicleIds: ['car-1', 'car-2'] }, owner)).status, 200);
  assert.equal((await request('driver/employees/employee-1', 'PUT', { vehicleIds: ['car-1'] }, owner)).status, 200);
});

test('changing a car can replan overlapping shifts despite an unrelated unplanned shift', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-fleet-unrelated-'));
  const filename = join(directory, 'taxi.sqlite');
  const { request, owner, driver1, driver2, submit, decision, vehicles, close } = await setup(t, true, filename);
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  vehicles.push({ id: 'car-3', name: 'Auto 3', plate: '3A3', employees: [{ id: 'employee-1' }] });
  const one = await (await submit(driver1)).json();
  const two = await (await submit(driver2)).json();
  assert.equal((await decision(one.id, true, 'car-1')).status, 200);
  assert.equal((await decision(two.id, true, 'car-2')).status, 200);
  const database = new DatabaseSync(filename);
  try {
    database.prepare('INSERT INTO shifts (driver, start_at, end_at) VALUES (?, ?, ?)')
      .run('former-driver', '2027-01-08T07:00:00.000Z', '2027-01-08T15:00:00.000Z');
  } finally { database.close(); }
  const response = await request('driver/employees/employee-1', 'PUT', { vehicleIds: ['car-3'] }, owner);
  assert.equal(response.status, 200);
  const fleet = await (await request('fleet-status', 'GET', undefined, owner)).json();
  assert.equal(fleet.shifts.find(({ driver }) => driver === 'driver1').vehicleId, 'car-3');
  assert.equal(fleet.shifts.find(({ driver }) => driver === 'driver2').vehicleId, 'car-2');
  assert.equal(fleet.shifts.find(({ driver }) => driver === 'former-driver').vehicleId, null);
});

test('permission change with an unrelated unplanned shift recovers after a lost response and restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-fleet-permission-recovery-'));
  const filename = join(directory, 'taxi.sqlite');
  const { request, owner, driver1, submit, decision, vehicles, staff, close } = await setup(t, true, filename);
  let restarted;
  t.after(async () => {
    await close();
    if (restarted?.listening) await new Promise((resolve) => restarted.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  vehicles[1].employees.push({ id: 'employee-1' });
  const shift = await (await submit(driver1)).json();
  assert.equal((await decision(shift.id, true, 'car-1')).status, 200);
  const database = new DatabaseSync(filename);
  try {
    database.prepare('INSERT INTO shifts (driver, start_at, end_at) VALUES (?, ?, ?)')
      .run('former-driver', '2027-01-08T07:00:00.000Z', '2027-01-08T15:00:00.000Z');
  } finally { database.close(); }
  const original = staff.request;
  let lost = false;
  let recoveryFailed = false;
  staff.request = async (method, path, body) => {
    if (lost && !recoveryFailed && path === '/api/dispatch-staff/vehicle-claims') {
      recoveryFailed = true;
      throw new Error('Simulated recovery outage');
    }
    const result = await original(method, path, body);
    if (!lost && method === 'PUT' && path === '/api/driver/employees/employee-1') {
      lost = true;
      throw new Error('Simulated lost permission response');
    }
    return result;
  };
  assert.equal((await request('driver/employees/employee-1', 'PUT', { vehicleIds: ['car-2'] }, owner)).status, 500);
  assert.equal(recoveryFailed, true);
  await close();
  restarted = createApp(filename, accounts, null, { staff, clock: () => now, integrationKey: 'integration-key' });
  restarted.listen(0, '127.0.0.1');
  await once(restarted, 'listening');
  const base = `http://127.0.0.1:${restarted.address().port}/api`;
  const login = await fetch(`${base}/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'owner', code: 'owner-code' }),
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const fleetResponse = await fetch(`${base}/fleet-status`, { headers: { Cookie: cookie } });
  assert.equal(fleetResponse.status, 200);
  const fleet = await fleetResponse.json();
  assert.equal(fleet.shifts.find(({ driver }) => driver === 'driver1').vehicleId, 'car-2');
  assert.equal(fleet.shifts.find(({ driver }) => driver === 'former-driver').vehicleId, null);
});

test('legacy shifts without cars do not prevent assigning permissions one driver at a time', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-fleet-permissions-'));
  const filename = join(directory, 'taxi.sqlite');
  const { request, owner, close } = await setup(t, true, filename);
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  for (const id of ['employee-1', 'employee-2']) {
    assert.equal((await request(`driver/employees/${id}`, 'PUT', { vehicleIds: [] }, owner)).status, 200);
  }
  const database = new DatabaseSync(filename);
  try {
    const insert = database.prepare('INSERT INTO shifts (driver, start_at, end_at) VALUES (?, ?, ?)');
    insert.run('driver1', startAt, endAt);
    insert.run('driver2', startAt, endAt);
  } finally { database.close(); }
  assert.equal((await request('driver/employees/employee-1', 'PUT', { vehicleIds: ['car-1'] }, owner)).status, 200);
  assert.equal((await request('driver/employees/employee-2', 'PUT', { vehicleIds: ['car-2'] }, owner)).status, 200);
});

test('pending requests and vehicle availability survive a server restart', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-pending-'));
  const filename = join(directory, 'taxi.sqlite');
  const first = await setup(t, true, filename);
  const pending = await (await first.submit(first.driver1)).json();
  assert.equal((await first.request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, first.owner)).status, 200);
  await first.close();
  const second = await setup(t, true, filename);
  t.after(() => rm(directory, { recursive: true, force: true }));
  const requests = await (await second.request('shift-requests', 'GET', undefined, second.driver1)).json();
  assert.equal(requests.find(({ id }) => id === pending.id).status, 'pending');
  assert.equal((await second.decision(pending.id, true, 'car-1')).status, 409);
});

test('driver sees colleagues by permitted area and free assigned cars account for every area', async (t) => {
  const { request, owner, driver1, driver2, submit, decision, base } = await setup(t);
  const capacity = (cookie = driver1) => request('driver-shift-capacity?date=2027-01-05', 'GET', undefined, cookie);
  assert.equal((await capacity()).status, 200);
  assert.deepEqual((await (await capacity()).json()).areas, []);
  assert.equal((await capacity(owner)).status, 403);
  assert.equal((await request('driver-shift-capacity?date=2027-01-05')).status, 401);
  const planning = (driver, areas) => request('driver-planning', 'PUT', {
    driver, baseId: 'trebechovice', areas,
  }, owner);
  assert.equal((await planning('driver1', ['trebechovice', 'pohori'])).status, 204);
  assert.equal((await planning('driver2', ['pohori'])).status, 204);
  const pending = await (await submit(driver2)).json();
  let data = await (await capacity()).json();
  assert.deepEqual(data.areas[1].pending, [{ name: 'Driver 2', startAt, endAt }]);
  assert.deepEqual(data.areas[0].vehicles[0].free, [
    { startAt: '2027-01-04T23:00:00.000Z', endAt: '2027-01-05T23:00:00.000Z' },
  ]);
  assert.equal((await decision(pending.id, true, 'car-1')).status, 200);
  assert.equal((await planning('driver1', ['trebechovice'])).status, 204);
  data = await (await capacity()).json();
  assert.deepEqual(data.areas[0].shifts, []);
  assert.deepEqual(data.areas[0].vehicles[0].free, [
    { startAt: '2027-01-04T23:00:00.000Z', endAt: startAt },
    { startAt: endAt, endAt: '2027-01-05T23:00:00.000Z' },
  ]);
  assert.equal((await planning('driver1', ['trebechovice', 'pohori'])).status, 204);
  data = await (await capacity()).json();
  assert.deepEqual(data.areas.map(({ id }) => id), ['trebechovice', 'pohori']);
  assert.deepEqual(data.areas[1].shifts, [{ name: 'Driver 2', startAt, endAt }]);
  assert.deepEqual(data.areas[1].pending, []);
  assert.deepEqual(data.areas[1].vehicles[0].free, data.areas[0].vehicles[0].free);
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, owner)).status, 200);
  const statusRequest = (key) => fetch(`${base}/api/integration/vehicle-status`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ vehicleIds: ['car-1', 'car-2'] }),
  });
  assert.equal((await statusRequest('wrong')).status, 403);
  assert.deepEqual(await (await statusRequest('integration-key')).json(), { unavailable: ['car-1'] });
  data = await (await capacity()).json();
  assert.equal(data.areas[0].vehicles[0].unavailable, true);
  assert.deepEqual(data.areas[0].vehicles[0].free, []);
});

test('driver sees consecutive planned users of permitted cars and the actual current user', async (t) => {
  const { request, driver1, driver2, submit, decision, claim } = await setup(t);
  const first = await (await submit(driver1)).json();
  assert.equal((await decision(first.id, true, 'car-1')).status, 200);
  const second = await (await request('shifts', 'POST', {
    startAt: endAt, endAt: '2027-01-05T22:00:00.000Z',
  }, driver2)).json();
  assert.equal((await decision(second.id, true, 'car-1')).status, 200);
  assert.equal((await claim('driver1', 'car-1')).status, 200);
  const data = await (await request('driver-shift-capacity?date=2027-01-05', 'GET', undefined, driver1)).json();
  assert.deepEqual(data.areas, []);
  assert.deepEqual(data.vehicles[0].selectedBy, { name: 'Driver 1', own: true });
  assert.deepEqual(data.vehicles[0].shifts, [
    { name: 'Driver 1', own: true, startAt, endAt },
    { name: 'Driver 2', own: false, startAt: endAt, endAt: '2027-01-05T22:00:00.000Z' },
  ]);
  assert.equal(data.vehicles[1].permitted, false);
  assert.deepEqual(data.vehicles[1].free, []);
  assert.equal(data.unknownVehicles, false);
});

test('fleet calendar shows each permitted car, colleagues and free gaps across days', async (t) => {
  const { request, owner, driver1, driver2, decision, vehicles } = await setup(t);
  const path = 'driver-fleet-calendar?from=2027-01-05&to=2027-01-07';
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, 'GET', undefined, owner)).status, 403);
  assert.equal((await request('driver-fleet-calendar?from=2027-01-01&to=2027-02-02', 'GET', undefined, driver1)).status, 400);
  assert.deepEqual((await (await request(path, 'GET', undefined, driver1)).json()).days['2027-01-05'].vehicles.map(({ id }) => id), ['car-1']);
  vehicles[1].employees.push({ id: 'employee-1' });
  for (const [startAt, endAt] of [
    ['2027-01-05T13:00:00.000Z', '2027-01-05T17:00:00.000Z'],
    ['2027-01-05T19:00:00.000Z', '2027-01-05T20:00:00.000Z'],
  ]) {
    const pending = await (await request('shifts', 'POST', { startAt, endAt }, driver2)).json();
    assert.equal((await decision(pending.id, true, 'car-1')).status, 200);
  }
  const read = async () => (await (await request(path, 'GET', undefined, driver1)).json()).days;
  let days = await read();
  const first = days['2027-01-05'].vehicles.find(({ id }) => id === 'car-1');
  assert.deepEqual(first.shifts.map(({ name, own }) => ({ name, own })), [
    { name: 'Driver 2', own: false }, { name: 'Driver 2', own: false },
  ]);
  assert.deepEqual(first.free, [
    { startAt: '2027-01-04T23:00:00.000Z', endAt: '2027-01-05T13:00:00.000Z' },
    { startAt: '2027-01-05T17:00:00.000Z', endAt: '2027-01-05T19:00:00.000Z' },
    { startAt: '2027-01-05T20:00:00.000Z', endAt: '2027-01-05T23:00:00.000Z' },
  ]);
  assert.deepEqual(days['2027-01-05'].vehicles.map(({ id }) => id), ['car-1', 'car-2']);
  assert.deepEqual(days['2027-01-05'].vehicles.find(({ id }) => id === 'car-2').free,
    [{ startAt: '2027-01-04T23:00:00.000Z', endAt: '2027-01-05T23:00:00.000Z' }]);
  assert.deepEqual(days['2027-01-06'].vehicles[0].free,
    [{ startAt: '2027-01-05T23:00:00.000Z', endAt: '2027-01-06T23:00:00.000Z' }]);
  const overlapping = {
    startAt: '2027-01-05T14:00:00.000Z', endAt: '2027-01-05T15:00:00.000Z', freeVehicleId: 'car-1',
  };
  assert.equal((await request('shifts', 'POST', overlapping, driver1)).status, 409);
  assert.equal((await (await request('shift-requests', 'GET', undefined, driver1)).json()).length, 0);
  assert.equal((await request('shifts', 'POST', { ...overlapping, freeVehicleId: 'car-2' }, driver1)).status, 201);
  const own = await (await request('shifts', 'POST', {
    startAt: '2027-01-05T17:00:00.000Z', endAt: '2027-01-05T18:00:00.000Z',
  }, driver1)).json();
  assert.equal((await decision(own.id, true, 'car-2')).status, 200);
  days = await read();
  assert.equal(days['2027-01-05'].vehicles.find(({ id }) => id === 'car-2').shifts[0].own, true);
  assert.deepEqual(days['2027-01-05'].vehicles.find(({ id }) => id === 'car-1').free[1],
    { startAt: '2027-01-05T18:00:00.000Z', endAt: '2027-01-05T19:00:00.000Z' });
  assert.equal((await request('fleet-status', 'PUT', { vehicleId: 'car-1', unavailable: true }, owner)).status, 200);
  days = await read();
  const unavailable = days['2027-01-05'].vehicles.find(({ id }) => id === 'car-1');
  assert.equal(unavailable.unavailable, true);
  assert.deepEqual(unavailable.free, []);
  assert.equal((await request('shifts', 'POST', {
    startAt: '2027-01-05T21:00:00.000Z', endAt: '2027-01-05T22:00:00.000Z', freeVehicleId: 'car-1',
  }, driver1)).status, 409);
});

test('fleet calendar conservatively blocks unknown vehicles and clips overnight shifts', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'taxi-fleet-calendar-'));
  const filename = join(directory, 'taxi.sqlite');
  const { request, driver1, vehicles, close } = await setup(t, true, filename);
  t.after(async () => { await close(); await rm(directory, { recursive: true, force: true }); });
  vehicles[1].employees.push({ id: 'employee-1' });
  const database = new DatabaseSync(filename);
  try {
    const insert = database.prepare('INSERT INTO shifts (driver, start_at, end_at, vehicle_id) VALUES (?, ?, ?, ?)');
    insert.run('driver2', '2027-01-05T21:00:00.000Z', '2027-01-06T01:00:00.000Z', null);
  } finally { database.close(); }
  const result = await (await request('driver-fleet-calendar?from=2027-01-05&to=2027-01-07', 'GET', undefined, driver1)).json();
  assert.equal(result.days['2027-01-05'].unknownVehicles, true);
  assert.equal(result.days['2027-01-06'].unknownVehicles, true);
  for (const vehicle of result.days['2027-01-05'].vehicles) {
    assert.deepEqual(vehicle.free, [{ startAt: '2027-01-04T23:00:00.000Z', endAt: '2027-01-05T21:00:00.000Z' }]);
  }
  for (const vehicle of result.days['2027-01-06'].vehicles) {
    assert.deepEqual(vehicle.free, [{ startAt: '2027-01-06T01:00:00.000Z', endAt: '2027-01-06T23:00:00.000Z' }]);
  }
});
