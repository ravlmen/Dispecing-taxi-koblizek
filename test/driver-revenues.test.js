import test from 'node:test';
import assert from 'node:assert/strict';
import { driverRevenueCsv, revenuePeriodPreset } from '../public/driver-revenues.js';

test('revenue presets use calendar day, week and month boundaries', () => {
  const now = new Date(2026, 10, 18, 12);
  assert.deepEqual(revenuePeriodPreset('day', now), {
    from: '2026-11-18T00:00', to: '2026-11-18T23:59',
  });
  assert.deepEqual(revenuePeriodPreset('week', now), {
    from: '2026-11-16T00:00', to: '2026-11-22T23:59',
  });
  assert.deepEqual(revenuePeriodPreset('month', now), {
    from: '2026-11-01T00:00', to: '2026-11-30T23:59',
  });
});

test('CSV exports a summary and one row per ride without topups or voucher purchases', () => {
  const csv = driverRevenueCsv({
    summary: {
      revenueCzk: 500, cashCzk: 200, onlineCzk: 200, walletCzk: 300,
      combinedCzk: 500, refundCzk: 0, correctionCzk: 0,
    },
    rides: [{
      number: 'TK-1', completedAt: '2026-11-18T10:00:00Z',
      driverId: 'driver-a', pickup: 'A', destination: 'B',
      revenueCzk: 500, cashCzk: 0, onlineCzk: 200, walletCzk: 300,
      combined: true, refundCzk: 0, correctionCzk: 0,
    }],
  });
  assert.match(csv, /"Souhrn"/);
  assert.match(csv, /"Jízda"/);
  assert.match(csv, /"TK-1"/);
  assert.equal(csv.includes('voucher_purchase'), false);
  assert.equal(csv.includes('wallet_topup'), false);
});
