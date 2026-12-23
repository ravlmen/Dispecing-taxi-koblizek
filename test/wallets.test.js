import test from 'node:test';
import assert from 'node:assert/strict';
import {
  filterWalletsByStatus,
  summarizeWallets,
  walletDisplayValue,
  walletStatusLabel,
} from '../public/wallets.js';

test('wallet summary totals and warnings use supplied status and credit values', () => {
  const wallets = [
    { walletStatus: 'expiring', paidCzk: 500, bonusCzk: 50, balanceCzk: 550, expiredPaidCzk: 0, expiresAt: '2026-12-30T12:00:00Z' },
    { walletStatus: 'expired', paidCzk: 0, bonusCzk: 100, balanceCzk: 100, expiredPaidCzk: 400, expiresAt: '2026-12-01T12:00:00Z' },
    { walletStatus: 'no_topup', paidCzk: 0, bonusCzk: 0, balanceCzk: 0, expiredPaidCzk: 0, expiresAt: null },
  ];

  assert.deepEqual(summarizeWallets(wallets), {
    count: 3,
    countByStatus: { active: 0, expiring: 1, expired: 1, no_topup: 1, review_required: 0 },
    paidCzk: 500,
    bonusCzk: 150,
    balanceCzk: 650,
    expiredPaidCzk: 400,
    warnings: [
      'Peněženky s blížící se expirací: 1.',
      'Expirované peněženky: 1.',
      'Expirovaný zaplacený kredit: 400 Kč.',
    ],
  });
  assert.deepEqual(filterWalletsByStatus(wallets, 'expired'), [wallets[1]]);
});

test('legacy wallet rows show missing financial data as unavailable, not zero', () => {
  const legacyWallet = { customerPhone: '+420777123456' };
  const summary = summarizeWallets([legacyWallet]);

  assert.equal(walletDisplayValue(legacyWallet, 'paidCzk'), 'Nedostupné');
  assert.equal(walletDisplayValue(legacyWallet, 'expiredPaidCzk'), 'Nedostupné');
  assert.equal(walletStatusLabel(legacyWallet.walletStatus), 'Nedostupné');
  assert.equal(summary.paidCzk, null);
  assert.equal(summary.bonusCzk, null);
  assert.equal(summary.balanceCzk, null);
  assert.equal(summary.expiredPaidCzk, null);
  assert.deepEqual(summary.countByStatus, { active: null, expiring: null, expired: null, no_topup: null, review_required: null });
  assert.ok(summary.warnings.includes('Stav peněženky není v datech API dostupný.'));
  assert.ok(summary.warnings.includes('U části peněženek nejsou údaje o platnosti dostupné.'));
});

test('no top-up wallets distinguish a known lack of top-up from missing last-top-up data', () => {
  assert.equal(walletDisplayValue({ walletStatus: 'no_topup', lastTopupAt: null }, 'lastTopupAt'), 'Bez dobití');
  assert.equal(walletDisplayValue({}, 'lastTopupAt'), 'Nedostupné');
});

test('wallets requiring a refund review are clearly identified', () => {
  const rows = [{ walletStatus: 'review_required', paidCzk: 700, bonusCzk: 0,
    balanceCzk: 700, expiredPaidCzk: 0, expiresAt: null }];
  assert.equal(walletStatusLabel(rows[0].walletStatus), 'Vyžaduje kontrolu po vratce');
  assert.deepEqual(filterWalletsByStatus(rows, 'review_required'), rows);
  assert.ok(summarizeWallets(rows).warnings.includes('Peněženky k prověření po vratce: 1.'));
});
