import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignFleet } from '../src/fleet-capacity.js';

const vehicle = (id, drivers, unavailable = false) => ({
  id, unavailable, drivers: drivers.map((username) => ({ username })),
});
const shift = (id, driver, startAt, endAt, vehicleId = null) => ({
  id, driver, startAt, endAt, vehicleId,
});

test('a flexible allocation moves one driver to another car when required', () => {
  const shifts = [
    shift(1, 'alice', '09:00', '17:00', 'one'),
    shift(2, 'bob', '09:00', '17:00'),
  ];
  const cars = [vehicle('one', ['alice', 'bob']), vehicle('two', ['alice'])];
  assert.deepEqual(assignFleet(shifts, cars), new Map([[2, 'one'], [1, 'two']]));
  assert.equal(assignFleet(shifts, cars, new Map([[1, 'one']])), null);
});

test('overlapping shifts require enough permitted operational cars', () => {
  const shifts = [shift(1, 'alice', '09:00', '17:00'), shift(2, 'bob', '10:00', '16:00')];
  assert.equal(assignFleet(shifts, [vehicle('one', ['alice', 'bob'])]), null);
  assert.equal(assignFleet(shifts, [vehicle('one', ['alice', 'bob']), vehicle('two', ['bob'], true)]), null);
});

test('adjacent shifts may use the same car', () => {
  const shifts = [shift(1, 'alice', '09:00', '12:00'), shift(2, 'bob', '12:00', '17:00')];
  assert.deepEqual(assignFleet(shifts, [vehicle('one', ['alice', 'bob'])]), new Map([[1, 'one'], [2, 'one']]));
});

test('overlapping shifts of one driver require only one car', () => {
  const shifts = [
    shift(1, 'alice', '09:00', '17:00', 'one'),
    shift(2, 'alice', '12:00', '20:00', 'one'),
  ];
  assert.deepEqual(assignFleet(shifts, [vehicle('two', ['alice'])]), new Map([[1, 'two'], [2, 'two']]));
  assert.equal(assignFleet(shifts, [vehicle('one', ['alice']), vehicle('two', ['alice'])],
    new Map([[1, 'one'], [2, 'two']])), null);
});
