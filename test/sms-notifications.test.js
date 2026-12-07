import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createReservationSmsNotifications } from '../src/sms-notifications.js';

const digestTime = '2026-12-06T14:00:00.000Z';
const beforeCutoff = '2026-12-06T13:59:00.000Z';
const nextDay = '2026-12-07T08:00:00.000Z';

function booking(overrides = {}) {
  return {
    id: 1, source: 'web', customer: 'Jan Novák', phone: '+420777111222',
    pickup: 'Třebechovice', destination: 'Hradec Králové', pickupAt: nextDay,
    createdAt: beforeCutoff, driver: 'driver1', cancelledAt: null,
    ...overrides,
  };
}

function recipients(drivers) {
  return {
    request: async (method, path) => {
      assert.equal(method, 'GET');
      assert.equal(path, '/api/dispatch-staff/sms-recipients');
      return Response.json({ drivers });
    },
  };
}

test('daily SMS contains only each enabled employee’s real next-day reservations and runs once', async () => {
  const sent = [];
  let claimedDay = null;
  const store = {
    bookings: () => [
      booking(),
      booking({ id: 2, driver: 'driver2', customer: 'Other Driver' }),
      booking({ id: 3, source: 'app-demo', customer: 'DEMO' }),
      booking({ id: 4, cancelledAt: '2026-12-06T10:00:00.000Z', customer: 'Cancelled' }),
      booking({ id: 5, driver: null, customer: 'Unassigned' }),
      booking({ id: 6, createdAt: '2026-12-06T14:01:00.000Z', customer: 'Late booking' }),
    ],
    claimSmsDigest: (day) => {
      if (claimedDay) return false;
      claimedDay = day;
      return true;
    },
  };
  const service = createReservationSmsNotifications({
    store,
    staff: recipients([
      { username: 'driver1', smsNotificationsEnabled: true, phones: ['+420777123456', '+420777654321'] },
      { username: 'driver2', smsNotificationsEnabled: false, phones: ['+420777222222'] },
    ]),
    smsSender: { configured: true, send: async (to, message) => { sent.push({ to, message }); } },
    clock: () => digestTime,
    logger: { error: assert.fail },
  });

  assert.deepEqual(await service.sendDailyDigest(), { status: 'sent', attempted: 2, failed: 0 });
  assert.equal(claimedDay, '2026-12-06');
  assert.deepEqual(sent.map(({ to }) => to), ['+420777123456', '+420777654321']);
  for (const { message } of sent) {
    assert.match(message, /07\. 12\. 2026/);
    assert.match(message, /Třebechovice → Hradec Králové/);
    assert.match(message, /Jan Novák, tel\. \+420777111222/);
    assert.doesNotMatch(message, /Other Driver|DEMO|Cancelled|Unassigned|Late booking/);
  }
  assert.deepEqual(await service.sendDailyDigest(), { status: 'already-sent' });
  assert.equal(sent.length, 2);
});

test('new real reservation alerts the dispatcher and, after 15:00, only its assigned employee', async () => {
  const sent = [];
  const service = createReservationSmsNotifications({
    store: { bookings: () => [], claimSmsDigest: () => true },
    staff: recipients([
      { username: 'driver1', smsNotificationsEnabled: true, phones: ['+420777123456'] },
      { username: 'driver2', smsNotificationsEnabled: true, phones: ['+420777222222'] },
    ]),
    smsSender: { configured: true, send: async (to, message) => { sent.push({ to, message }); } },
    clock: () => '2026-12-06T14:01:00.000Z',
    logger: { error: assert.fail },
  });

  const result = await service.notifyNewBooking(booking());
  assert.deepEqual(result, { warning: null });
  assert.deepEqual(sent.map(({ to }) => to), ['+420777182346', '+420777123456']);
  assert.match(sent[0].message, /nová rezervace #1/);
  assert.match(sent[0].message, /Třebechovice → Hradec Králové/);
  assert.match(sent[1].message, /nová rezervace na zítra/);
  assert.doesNotMatch(sent[1].message, /Other Driver/);
});

test('DEMO bookings never trigger SMS and real bookings before 15:00 do not get a duplicate employee alert', async () => {
  const sent = [];
  const service = createReservationSmsNotifications({
    store: { bookings: () => [], claimSmsDigest: () => true },
    staff: recipients([{ username: 'driver1', smsNotificationsEnabled: true, phones: ['+420777123456'] }]),
    smsSender: { configured: true, send: async (to, message) => { sent.push({ to, message }); } },
    clock: () => '2026-12-06T13:59:00.000Z',
    logger: { error: assert.fail },
  });

  assert.deepEqual(await service.notifyNewBooking(booking({ source: 'app-demo' })), { warning: null });
  assert.deepEqual(await service.notifyNewBooking(booking()), { warning: null });
  assert.deepEqual(sent.map(({ to }) => to), ['+420777182346']);
});

test('SMS delivery failures are logged and surfaced without undoing a saved reservation', async () => {
  const errors = [];
  const attempted = [];
  const service = createReservationSmsNotifications({
    store: { bookings: () => [], claimSmsDigest: () => true },
    staff: recipients([{ username: 'driver1', smsNotificationsEnabled: true, phones: ['+420777123456'] }]),
    smsSender: {
      configured: true,
      send: async (to) => {
        attempted.push(to);
        if (to === '+420777182346') throw new Error('provider unavailable');
      },
    },
    clock: () => '2026-12-06T14:01:00.000Z',
    logger: { error: (...args) => errors.push(args) },
  });

  assert.deepEqual(await service.notifyNewBooking(booking()), {
    warning: 'Objednávka je zapsaná, ale SMS se nepodařilo odeslat všem příjemcům.',
  });
  assert.deepEqual(attempted, ['+420777182346', '+420777123456']);
  assert.equal(errors.length, 1);
});

test('after 15:00 tomorrow’s moved or cancelled reservation informs the affected employees', async () => {
  const sent = [];
  let now = '2026-12-06T14:01:00.000Z';
  const service = createReservationSmsNotifications({
    store: {},
    staff: recipients([
      { username: 'driver1', smsNotificationsEnabled: true, phones: ['+420777123456'] },
      { username: 'driver2', smsNotificationsEnabled: true, phones: ['+420777222222'] },
    ]),
    smsSender: { configured: true, send: async (to, message) => { sent.push({ to, message }); } },
    clock: () => now,
    logger: { error: assert.fail },
  });
  const before = booking();
  assert.deepEqual(await service.notifyBookingChange(before, { ...before, driver: 'driver2' }), { warning: null });
  assert.deepEqual(sent.map(({ to }) => to), ['+420777123456', '+420777222222']);
  assert.match(sent[0].message, /předána jinému řidiči/);
  assert.match(sent[1].message, /přidělena rezervace/);
  assert.match(sent[1].message, /Třebechovice → Hradec Králové/);
  sent.length = 0;
  assert.deepEqual(await service.notifyBookingChange(before, null), { warning: null });
  assert.equal(sent.length, 1);
  assert.match(sent[0].message, /rezervace byla zrušena/);
  sent.length = 0;
  now = beforeCutoff;
  await service.notifyBookingChange(before, null);
  now = '2026-12-06T14:01:00.000Z';
  await service.notifyBookingChange(booking({ pickupAt: '2026-12-08T08:00:00.000Z' }), null);
  await service.notifyBookingChange(booking({ source: 'app-demo' }), null);
  assert.equal(sent.length, 0);
});

test('change notification reports a missing phone or an SMS provider failure', async () => {
  const errors = [];
  const service = createReservationSmsNotifications({
    store: {},
    staff: recipients([
      { username: 'driver1', smsNotificationsEnabled: true, phones: [] },
      { username: 'driver2', smsNotificationsEnabled: true, phones: ['+420777222222'] },
    ]),
    smsSender: { configured: true, send: async () => { throw new Error('unavailable'); } },
    clock: () => digestTime,
    logger: { error: (...args) => errors.push(args) },
  });
  const result = await service.notifyBookingChange(booking(), booking({ driver: 'driver2' }));
  assert.match(result.warning, /SMS se nepodařilo/);
  assert.equal(errors.length, 2);
});

test('daily digest reports unsuccessful sends instead of claiming full success', async () => {
  const errors = [];
  const service = createReservationSmsNotifications({
    store: { bookings: () => [booking()], claimSmsDigest: () => true },
    staff: recipients([{ username: 'driver1', smsNotificationsEnabled: true, phones: ['+420777123456'] }]),
    smsSender: { configured: true, send: async () => { throw new Error('unavailable'); } },
    clock: () => digestTime,
    logger: { error: (...args) => errors.push(args) },
  });
  assert.deepEqual(await service.sendDailyDigest(), { status: 'failed', attempted: 1, failed: 1 });
  assert.equal(errors.length, 1);
});
