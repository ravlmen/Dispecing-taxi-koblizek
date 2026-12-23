export const walletStatusLabels = Object.freeze({
  active: 'Aktivní',
  expiring: 'Brzy expiruje',
  expired: 'Expirovaná',
  no_topup: 'Bez dobití',
  review_required: 'Vyžaduje kontrolu po vratce',
});

const has = (row, key) => Object.prototype.hasOwnProperty.call(row, key);

export function walletStatusLabel(status) {
  return walletStatusLabels[status] ?? 'Nedostupné';
}

export function walletDisplayValue(wallet, key) {
  if (!has(wallet, key) || wallet[key] === null || wallet[key] === undefined || wallet[key] === '') {
    if (key === 'lastTopupAt' && wallet.walletStatus === 'no_topup') return 'Bez dobití';
    if (key === 'expiresAt' && has(wallet, key) && wallet.walletStatus === 'no_topup') return 'Bez dobití';
    return 'Nedostupné';
  }
  if (['paidCzk', 'bonusCzk', 'voucherCzk', 'balanceCzk', 'expiredPaidCzk', 'reservedCzk', 'availableCzk',
    'voucherRedemptionCount', 'voucherPaidCreditedCzk', 'voucherBonusCreditedCzk',
    'voucherFreeCreditedCzk', 'voucherUnknownCreditedCzk', 'voucherTrackedConsumptionCzk',
    'voucherTrackedRemainingCzk', 'voucherUnattributedBalanceCzk', 'voucherPaidRemainingCzk',
    'voucherFreeRemainingCzk', 'voucherBonusRemainingCzk', 'voucherUnknownRemainingCzk',
    'totalPaidTopupCzk', 'rideCreditConsumedCzk', 'voucherRideConsumedCzk', 'voucherUnattributedConsumptionCzk'].includes(key)
      && (!Number.isSafeInteger(wallet[key]) || wallet[key] < 0)) return 'Nedostupné';
  if (key === 'positive' && typeof wallet[key] !== 'boolean') return 'Nedostupné';
  if (['expiresAt', 'lastTopupAt'].includes(key)) {
    const date = new Date(wallet[key]);
    return Number.isFinite(date.getTime()) ? wallet[key] : 'Nedostupné';
  }
  return wallet[key];
}

function sumAvailable(rows, key) {
  if (rows.length === 0) return 0;
  if (!rows.every((row) => Number.isSafeInteger(row[key]) && row[key] >= 0)) return null;
  const total = rows.reduce((sum, row) => sum + row[key], 0);
  return Number.isSafeInteger(total) ? total : null;
}

export function summarizeWallets(rows) {
  const statesKnown = rows.every((row) => Object.hasOwn(row, 'walletStatus')
    && Object.hasOwn(walletStatusLabels, row.walletStatus));
  const countByStatus = Object.fromEntries(Object.keys(walletStatusLabels).map((status) => [
    status,
    statesKnown ? rows.filter((row) => row.walletStatus === status).length : null,
  ]));
  const expiringCount = countByStatus.expiring;
  const expiredPaidCzk = sumAvailable(rows, 'expiredPaidCzk');
  const warnings = [];
  if (expiringCount > 0) warnings.push(`Peněženky s blížící se expirací: ${expiringCount}.`);
  if (countByStatus.expired > 0) warnings.push(`Expirované peněženky: ${countByStatus.expired}.`);
  if (countByStatus.review_required > 0) warnings.push(`Peněženky k prověření po vratce: ${countByStatus.review_required}.`);
  if (expiredPaidCzk > 0) warnings.push(`Expirovaný zaplacený kredit: ${expiredPaidCzk.toLocaleString('cs-CZ')} Kč.`);
  if (rows.some((row) => !has(row, 'expiresAt')
      || (row.walletStatus !== 'no_topup' && row.expiresAt == null))) {
    warnings.push('U části peněženek nejsou údaje o platnosti dostupné.');
  }
  if (!statesKnown) warnings.push('Stav peněženky není v datech API dostupný.');
  return {
    count: rows.length,
    countByStatus,
    paidCzk: sumAvailable(rows, 'paidCzk'),
    bonusCzk: sumAvailable(rows, 'bonusCzk'),
    balanceCzk: sumAvailable(rows, 'balanceCzk'),
    expiredPaidCzk,
    warnings,
  };
}

export function filterWalletsByStatus(rows, status) {
  return status ? rows.filter((row) => row.walletStatus === status) : rows;
}
