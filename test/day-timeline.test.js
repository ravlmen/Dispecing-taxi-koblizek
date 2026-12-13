import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dayRange, filterOwnerBookings, formatRange, hasFullDayShift, hoursOn, layoutDayBookings, layoutDayShifts, pragueInstants, shiftDay, shiftWithinFreeInterval } from '../public/calendar.js';

const booking = (id, from, to) => ({
  booking: { id, busyFrom: pragueInstants(from)[0], endAt: pragueInstants(to)[0] },
});

test('calendar shift ranges show only the selected day while marking overnight continuation', () => {
  const overnight = { startAt: pragueInstants('2026-12-17T22:00')[0], endAt: pragueInstants('2026-12-18T02:00')[0] };
  assert.equal(dayRange('2026-12-17', overnight), '22:00–23:59 →');
  assert.equal(dayRange('2026-12-18', overnight), '← 00:00–02:00');
  assert.equal(dayRange('2026-12-15', {
    startAt: pragueInstants('2026-12-14T22:00')[0], endAt: pragueInstants('2026-12-16T03:00')[0],
  }), '← 00:00–23:59 →');
  const repeatedHour = pragueInstants('2027-10-31T02:15');
  assert.equal(dayRange('2027-10-31', {
    startAt: repeatedHour[0], endAt: pragueInstants('2027-10-31T02:45')[0],
  }), '02:15 (letní)–02:45 (letní)');
  assert.equal(dayRange('2027-10-31', {
    startAt: repeatedHour[1], endAt: pragueInstants('2027-10-31T02:45')[1],
  }), '02:15 (zimní)–02:45 (zimní)');
});

test('a full-day shift displays its end on the same calendar date', () => {
  const shift = {
    startAt: pragueInstants('2026-12-14T00:00')[0],
    endAt: pragueInstants('2026-12-15T00:00')[0],
  };
  const range = formatRange(shift);
  assert.equal(range.split('14. 12. 2026').length - 1, 2);
  assert.match(range, /23:59/);
  assert.equal(dayRange('2026-12-14', shift), '00:00–23:59');
});

test('full-day shift detection recognizes continuous day coverage across clock changes', () => {
  const bounds = (day) => [pragueInstants(`${day}T00:00`)[0], pragueInstants(`${shiftDay(day)}T00:00`)[0]];
  const interval = (from, to) => ({ startAt: pragueInstants(from)[0], endAt: pragueInstants(to)[0] });
  const [start, end] = bounds('2026-12-17');
  assert.equal(hasFullDayShift([interval('2026-12-17T00:00', '2026-12-17T12:00'),
    interval('2026-12-17T12:00', '2026-12-18T00:00')], start, end), true);
  assert.equal(hasFullDayShift([interval('2026-12-17T00:00', '2026-12-17T11:00'),
    interval('2026-12-17T12:00', '2026-12-18T00:00')], start, end), false);
  const [springStart, springEnd] = bounds('2027-03-28');
  assert.equal(hasFullDayShift([interval('2027-03-28T00:00', '2027-03-29T00:00')], springStart, springEnd), true);
  const [autumnStart, autumnEnd] = bounds('2027-10-31');
  assert.equal(hasFullDayShift([interval('2027-10-31T00:00', '2027-11-01T00:00')], autumnStart, autumnEnd), true);
});

test('a suggested shift stays inside the selected car’s free time, including midnight', () => {
  const day = '2027-01-05';
  const free = { startAt: pragueInstants(`${day}T15:00`)[0], endAt: pragueInstants('2027-01-06T00:00')[0] };
  assert.deepEqual(shiftWithinFreeInterval(day, '15:00', '00:00', free), free);
  assert.deepEqual(shiftWithinFreeInterval(day, '16:00', '20:00', free), {
    startAt: pragueInstants(`${day}T16:00`)[0], endAt: pragueInstants(`${day}T20:00`)[0],
  });
  assert.throws(() => shiftWithinFreeInterval(day, '14:59', '20:00', free), /volném čase/);
  assert.throws(() => shiftWithinFreeInterval(day, '16:00', '15:00', free), /volném čase/);
  assert.throws(() => shiftWithinFreeInterval(day, '25:00', '20:00', free), /Zadejte/);
});

test('suggested shifts reject ambiguous or nonexistent Prague clock-change times', () => {
  const autumn = { startAt: pragueInstants('2027-10-31T00:00')[0], endAt: pragueInstants('2027-11-01T00:00')[0] };
  const spring = { startAt: pragueInstants('2027-03-28T00:00')[0], endAt: pragueInstants('2027-03-29T00:00')[0] };
  assert.throws(() => shiftWithinFreeInterval('2027-10-31', '02:30', '05:00', autumn), /jednoznačný/);
  assert.throws(() => shiftWithinFreeInterval('2027-03-28', '02:30', '05:00', spring), /neexistuje/);
});

test('owner filters reservations by driver and source without losing unassigned or DEMO bookings', () => {
  const rows = [
    { id: 1, driver: 'driver1', source: 'app' },
    { id: 2, driver: 'driver1', source: 'app-demo' },
    { id: 3, driver: 'driver2', source: 'phone' },
    { id: 4, driver: null, source: 'web' },
  ];
  const ids = (driver, source) => filterOwnerBookings(rows, driver, source).map(({ id }) => id);
  assert.deepEqual(ids('', ''), [1, 2, 3, 4]);
  assert.deepEqual(ids('driver1', 'app'), [1, 2]);
  assert.deepEqual(ids('', 'app-demo'), [2]);
  assert.deepEqual(ids('', 'web'), [4]);
  assert.deepEqual(ids('driver2', 'app'), []);
});

test('one continuous booking block starts and ends at the exact minutes across hours', () => {
  const day = '2026-11-29';
  const entry = booking(1, `${day}T13:40`, `${day}T15:20`);
  assert.deepEqual(layoutDayBookings([entry], hoursOn(day)), {
    blocks: [{ entry, lane: 0, point: false, top: (13 * 60 + 40) / 1440, height: 100 / 1440 }],
    laneCount: 1,
  });
});

test('overlapping bookings use separate lanes, but touching bookings can reuse a lane', () => {
  const day = '2026-11-29';
  const first = booking(1, `${day}T13:40`, `${day}T15:20`);
  const overlap = booking(2, `${day}T14:00`, `${day}T16:30`);
  const next = booking(3, `${day}T15:20`, `${day}T16:45`);
  const { blocks, laneCount } = layoutDayBookings([next, overlap, first], hoursOn(day));
  assert.equal(laneCount, 2);
  assert.deepEqual(blocks.map(({ entry, lane }) => [entry.booking.id, lane]), [[1, 0], [2, 1], [3, 0]]);
});

test('overnight bookings are clipped at midnight and booking markers do not invent duration', () => {
  const entry = booking(1, '2026-11-29T23:15', '2026-11-30T00:45');
  const firstDay = layoutDayBookings([entry], hoursOn('2026-11-29')).blocks;
  assert.deepEqual(firstDay.map(({ top, height }) => [top, height]), [[1395 / 1440, 45 / 1440]]);
  const pickupAt = pragueInstants('2026-11-30T10:15')[0];
  const point = { booking: { id: 2, pickupAt } };
  const secondDay = layoutDayBookings([entry, point], hoursOn('2026-11-30')).blocks;
  assert.deepEqual(secondDay.map(({ top, height, point }) => [top, height, point]), [[0, 45 / 1440, false], [615 / 1440, 0, true]]);
});

test('a booking crossing both occurrences of an autumn hour has its actual elapsed duration', () => {
  const day = '2026-10-25';
  const [busyFrom, endAt] = pragueInstants(`${day}T02:20`);
  const { blocks } = layoutDayBookings([{ booking: { id: 1, busyFrom, endAt } }], hoursOn(day));
  assert.deepEqual(blocks.map(({ top, height }) => [top, height]), [[140 / 1500, 60 / 1500]]);
});

test('shifts span exact minutes in separate lanes and continue at midnight', () => {
  const day = '2026-11-29';
  const shift = (name, from, to) => ({ name, startAt: pragueInstants(from)[0], endAt: pragueInstants(to)[0] });
  const first = shift('First driver', `${day}T22:20`, '2026-11-30T01:10');
  const second = shift('Second driver', `${day}T23:00`, `${day}T23:40`);
  const next = shift('Third driver', `${day}T23:40`, '2026-11-30T00:00');
  const shifts = [next, second, first];
  assert.deepEqual(layoutDayShifts(shifts, hoursOn(day)), {
    blocks: [
      { entry: first, lane: 0, point: false, top: 1340 / 1440, height: 100 / 1440 },
      { entry: second, lane: 1, point: false, top: 1380 / 1440, height: 40 / 1440 },
      { entry: next, lane: 1, point: false, top: 1420 / 1440, height: 20 / 1440 },
    ],
    laneCount: 2,
  });
  assert.deepEqual(layoutDayShifts(shifts, hoursOn('2026-11-30')), {
    blocks: [{ entry: first, lane: 0, point: false, top: 0, height: 70 / 1440 }],
    laneCount: 1,
  });
});
