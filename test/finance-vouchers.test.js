import test from 'node:test';
import assert from 'node:assert/strict';
import { cancelPaidVoucher, correctFreeVoucherRecipient, csvText, customerVouchers, customerVoucherSummary,
  exactWalletTransactions, filterVouchers, freeVoucherDeliveryTarget, loadLinkedVouchers, resendFreeVoucher, sendFreeVoucher,
  summarizeVouchers, voucherCsvColumns, voucherDetails, voucherExportRows, voucherOverviewRows, voucherRedemptions, voucherStateLabel } from '../public/finance-vouchers.js';
import { walletDisplayValue } from '../public/wallets.js';

const vouchers = [
  { id: 'v1', code: 'ABC', state: 'redeemed', createdAt: '2026-01-01T23:30:00Z', paymentId: 'p1',
    paymentVerified: true, paidCzk: 900, valueCzk: 1000, remainingCzk: 0,
    consumptionCzk: 300, remainingCreditCzk: 700, reservedCreditCzk: 100,
    redemptions: [{ customerId: 'c1', customerName: 'Jana', customerPhone: '777', customerEmail: 'j@example.cz',
      redeemedAt: '2026-02-01T12:00:00Z', amountCzk: 1000, bonusCzk: 0, transactionId: 't1',
      consumptionCzk: 300, remainingCreditCzk: 700, reservedCreditCzk: 100,
      allocations: [{ voucherId: 'v1', reservationId: 'res', rideId: 'ride', status: 'released',
        amountCzk: 100, createdAt: '2026-02-02T00:00:00Z', settledAt: null }] }] },
  { id: 'v2', code: 'FREE', state: 'active', createdAt: '2026-01-05T10:00:00Z',
    metadata: { source: 'promotional' }, valueCzk: 500, remainingCzk: 500, redemptions: [] },
];

test('simple overview keeps one row per voucher and distinguishes credited from unknown history', () => {
  const rows = voucherOverviewRows([
    { ...vouchers[0], issuedAt: '2026-01-01T23:30:00Z' },
    { ...vouchers[1], issuedAt: '2026-01-05T10:00:00Z' },
    { code: 'PENDING', state: 'pending', issuedAt: null, redemptions: [] },
    { code: 'LEGACY', state: 'redeemed', issuedAt: null, redemptions: [] },
    { code: 'MISSING', state: 'active', issuedAt: 'invalid', redemptions: null },
    { code: 'INCOMPLETE', state: 'active', redemptions: [{}] },
    { code: 'CONFLICT', state: 'active', redeemedAt: '2026-02-01T00:00:00Z', redemptions: [] },
  ]);
  assert.equal(rows.length, 7);
  assert.deepEqual(rows[0], { code: 'ABC', issued: '2. 1. 2026 00:30', redeemedAsCredit: 'Ano' });
  assert.equal(rows[1].redeemedAsCredit, 'Ne');
  assert.deepEqual(rows[2], { code: 'PENDING', issued: 'Nevydáno', redeemedAsCredit: 'Ne' });
  for (const row of rows.slice(3)) {
    assert.equal(row.redeemedAsCredit, 'Nedostupné');
    assert.equal(row.issued, 'Nedostupné');
  }
});

test('voucher summary distinguishes real payments, free issues and redemption', () => {
  const summary = summarizeVouchers(vouchers);
  assert.deepEqual(summary, { issued: 2, sold: 1, free: 1, nominal: 1500, received: 900,
    redeemed: 1, unredeemed: 1, redeemedValue: 1000, outstanding: 500,
    expired: 0, expiredValue: 0, cancelled: 0, cancelledValue: 0, bonuses: 0 });
  assert.equal(summarizeVouchers([vouchers[0], { ...vouchers[0], id: 'v3' }]).received, null);
  const unknown = summarizeVouchers([{ ...vouchers[0], redemptions: undefined }]);
  assert.equal(unknown.redeemed, null);
  assert.equal(unknown.redeemedValue, null);
  assert.equal(unknown.bonuses, null);
  assert.equal(summarizeVouchers([{ ...vouchers[0], paymentVerified: false }]).sold, null);
  assert.equal(summarizeVouchers([{ ...vouchers[0], paymentVerified: undefined }]).sold, null);
  assert.equal(voucherStateLabel({ state: 'redeemed', remainingCreditCzk: 700 }), 'Uplatněný');
});

test('filter uses issue and redemption dates, type, status and customer identity', () => {
  assert.deepEqual(filterVouchers(vouchers, { from: '2026-01-02', to: '2026-01-02',
    redeemedFrom: '2026-02-01', redeemedTo: '2026-02-01', customer: 'J@EXAMPLE', type: 'voucher_paid', status: 'redeemed' }), [vouchers[0]]);
  assert.deepEqual(filterVouchers(vouchers, { customer: 'free', type: 'voucher_free' }), [vouchers[1]]);
  assert.deepEqual(filterVouchers([ { code: 'OLD' } ], { redeemedFrom: '2026-01-01' }), []);
  const issued = { ...vouchers[0], issuedAt: '2026-03-01T12:00:00Z', purchasedAt: '2026-02-01T12:00:00Z' };
  assert.deepEqual(filterVouchers([issued], { from: '2026-03-01', to: '2026-03-01' }), [issued]);
  assert.deepEqual(filterVouchers([issued], { to: '2026-02-28' }), []);
  const purchased = { ...issued, issuedAt: undefined };
  assert.deepEqual(filterVouchers([purchased], { from: '2026-02-01', to: '2026-02-01' }), [purchased]);
});

test('linked voucher failures return explicit warning without blocking wallets', async () => {
  for (const api of [async () => { throw new Error('offline'); }, async () => ({ vouchers: null })]) {
    const result = await loadLinkedVouchers(api);
    assert.equal(result.vouchers, null);
    assert.match(result.warning, /nepodařilo načíst/);
    assert.match(result.warning, /peněženek zůstává funkční/);
  }
  assert.deepEqual(await loadLinkedVouchers(async () => ({ vouchers })), { vouchers, warning: null });
});

test('wallet history filters exact normalized identity, never phone substrings or names', () => {
  const own = { customerPhone: '+420 777 123 456', amountCzk: 100 };
  const other = { customerPhone: '+1420777123456', amountCzk: 200 };
  assert.deepEqual(exactWalletTransactions([own, other], '+420777123456'), [own]);
  assert.equal(exactWalletTransactions([own, { customerName: 'Jana' }], '+420777123456'), null);
  assert.equal(exactWalletTransactions([own], ''), null);
  assert.equal(exactWalletTransactions([own], '777'), null);
});

test('customer attribution uses exact canonical phone or IDs and requires complete history', () => {
  assert.equal(customerVouchers({ customerId: 'c1' }, vouchers).length, 1);
  assert.deepEqual(customerVoucherSummary({ customerId: 'c1' }, vouchers), { count: 1, nominalCzk: 1000,
    creditedCzk: 1000, bonusCzk: 0, consumptionCzk: 300, remainingCreditCzk: 700, reservedCreditCzk: 100 });
  assert.equal(customerVouchers({ customerPhone: '777' }, vouchers).length, 1);
  assert.equal(customerVouchers({ customerPhone: '778' }, vouchers).length, 0);
  assert.equal(customerVouchers({ customerId: 'c1' }, [vouchers[0], { code: 'legacy' }]), null);
  assert.equal(customerVouchers({ customerId: 'c1' }, [{ redemptions: [{}] }]), null);
  const legacy = { ...vouchers[0], redemptions: [{ customerId: 'c1', amountCzk: 1000, bonusCzk: 0 }] };
  assert.equal(customerVoucherSummary({ customerId: 'c1' }, [legacy]).remainingCreditCzk, null);
  assert.equal(walletDisplayValue({ voucherTrackedRemainingCzk: null }, 'voucherTrackedRemainingCzk'), 'Nedostupné');
  assert.equal(walletDisplayValue({ voucherUnattributedBalanceCzk: 250 }, 'voucherUnattributedBalanceCzk'), 250);
});

test('registered redeemer is searchable without a ride and preserves ledger identity and verified bonus', () => {
  const redemption = {
    customerId: '+420777123456', customerPhone: '+420777123456', customerName: 'Registrovaná Jana',
    customerEmail: 'jana@example.cz', transactionId: 'ledger-123', bonusCzk: 100,
    amountCzk: 1100, consumptionCzk: null, remainingCreditCzk: null, reservedCreditCzk: null,
    allocations: [],
  };
  const voucher = { ...vouchers[0], redemptions: [redemption] };
  assert.deepEqual(filterVouchers([voucher], { customer: 'registrovaná jana' }), [voucher]);
  assert.deepEqual(filterVouchers([voucher], { customer: 'JANA@EXAMPLE.CZ' }), [voucher]);
  assert.equal(customerVouchers({ customerPhone: '+420777123456' }, [voucher])[0].redemption, redemption);
  assert.equal(customerVouchers({ customerId: '+420777123456', customerPhone: '+420777123456' },
    [voucher])[0].redemption, redemption);
  const summary = customerVoucherSummary({ customerPhone: '+420777123456' }, [voucher]);
  assert.equal(summary.creditedCzk, 1100);
  assert.equal(summary.bonusCzk, 100);
  assert.equal(summary.remainingCreditCzk, null);
  assert.equal(voucherExportRows([voucher])[1].transactionId, 'ledger-123');
  assert.equal(customerVoucherSummary({ customerPhone: '+420777123456' },
    [{ ...voucher, redemptions: [{ ...redemption, bonusCzk: null }] }]).bonusCzk, null);
});

test('recipient correction is audited, explicitly confirmed and resends only when requested', async () => {
  const voucher = { id: 'promo', code: 'PROMO', deliveryPendingRecipientEmail: 'pending@example.cz',
    recipientEmail: 'old@example.cz', deliveryRecipientEmail: 'old@example.cz' };
  const run = async (result, confirmations, failure = null) => {
    const calls = [];
    const answers = ['new@example.cz', 'Ověřeno osobně'];
    const response = await correctFreeVoucherRecipient({
      voucher,
      prompt: (label, initial) => {
        if (answers.length === 2) assert.equal(initial, 'pending@example.cz');
        return answers.shift();
      },
      confirm: () => confirmations.shift(),
      api: async (...args) => {
        calls.push(args);
        if (args[1] === 'POST' && failure) throw failure;
        return result;
      },
    });
    return { calls, response };
  };
  assert.equal((await run({ changed: true, needsResend: true }, [false])).calls.length, 0);
  assert.equal((await run({ changed: false, needsResend: true }, [true])).calls.length, 1);
  assert.equal((await run({ changed: true, needsResend: true }, [true, false])).calls.length, 1);
  assert.equal((await run({ changed: true, needsResend: false }, [true])).calls.length, 1);
  const sent = await run({ changed: true, deliveryNeedsResend: true }, [true, true]);
  assert.deepEqual(sent.calls, [
    ['dispatch-staff/financial/vouchers/promo/delivery-recipient', 'PUT',
      { email: 'new@example.cz', verificationNote: 'Ověřeno osobně' }],
    ['dispatch-staff/financial/vouchers/promo/resend', 'POST', {}],
  ]);
  assert.match(sent.response.message, /Doručení není potvrzeno/);
  await assert.rejects(() => run({ changed: true, needsResend: true }, [true, true], new Error('502')),
    /Adresa byla uložena.*odeslání selhalo/);
});

test('explicit promo resend works after deferred correction or no-op and confirms actual target', async () => {
  const calls = [];
  const voucher = { id: 'promo', code: 'PROMO', deliveryPendingRecipientEmail: 'pending@example.cz',
    deliveryRecipientEmail: 'old@example.cz', metadata: { recipientEmail: 'unverified@example.cz' } };
  assert.equal(freeVoucherDeliveryTarget(voucher), 'pending@example.cz');
  assert.equal(freeVoucherDeliveryTarget({ ...voucher, deliveryPendingRecipientEmail: null }), 'old@example.cz');
  assert.equal(freeVoucherDeliveryTarget({ metadata: voucher.metadata }), null);
  const api = async (...args) => { calls.push(args); };
  assert.equal(await resendFreeVoucher({ voucher, confirm: () => false, api }), false);
  assert.equal(calls.length, 0);
  await resendFreeVoucher({ voucher, confirm: (question) => {
    assert.match(question, /pending@example.cz/);
    assert.doesNotMatch(question, /unverified@example.cz/);
    return true;
  }, api });
  assert.deepEqual(calls, [['dispatch-staff/financial/vouchers/promo/resend', 'POST', {}]]);
  await assert.rejects(() => resendFreeVoucher({ voucher: { id: 'unknown' }, confirm: () => true, api }), /Nedostupné/);
});

test('export separates issue, redemption and allocation without repeating amounts', () => {
  const rows = voucherExportRows(vouchers);
  assert.deepEqual(rows.map((row) => row.recordType), ['voucher', 'redemption', 'allocation', 'voucher']);
  assert.equal(rows[0].amountCzk, null);
  assert.equal(rows[1].amountCzk, 1000);
  assert.equal(rows[1].consumptionCzk, 300);
  assert.equal(rows[2].allocationAmountCzk, 100);
  assert.equal(rows[2].allocationStatus, 'released');
  assert.equal(rows[2].amountCzk, undefined);
  assert.equal(voucherExportRows([{ code: 'old' }])[0].redemptionHistory, 'Nedostupné');
  assert.equal(voucherRedemptions({}), null);
  assert.equal(voucherDetails({}).find(([key]) => key.startsWith('Čerpání'))[1], 'Nedostupné');
  assert.equal(csvText([['x', 'Hodnota']], [{ x: '=1+1' }, { x: '"a"' }]), '"Hodnota"\r\n"\'=1+1"\r\n"""a"""');
});

test('actual voucher CSV has issue-only payment and cancellation fields plus redemption credit detail', () => {
  const cancelled = { ...vouchers[0], state: 'cancelled', bonusCzk: 100,
    metadata: { cancellation: { reason: 'Chybné vydání', cancelledAt: '2026-03-01T12:00:00Z',
      refundStatus: 'manual_required', refundAmountCzk: 900, refundNote: 'Provést samostatně' } } };
  const csv = csvText(voucherCsvColumns, voucherExportRows([cancelled]));
  const matrix = csv.split('\r\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"(?:,|$)/g)]
    .map((match) => match[1].replace(/""/g, '"')));
  const keys = voucherCsvColumns.map(([key]) => key);
  const [issue, redemption, allocation] = matrix.slice(1).map((cells) =>
    Object.fromEntries(keys.map((key, index) => [key, cells[index]])));
  assert.equal(issue.confirmedPaidCzk, '900');
  assert.equal(issue.bonusCzk, '100');
  assert.equal(issue.paymentId, 'p1');
  assert.equal(issue.cancellationReason, 'Chybné vydání');
  assert.equal(issue.state, 'cancelled');
  assert.equal(issue.refundStatus, 'manual_required');
  assert.equal(issue.refundAmountCzk, '900');
  assert.equal(redemption.consumptionCzk, '300');
  assert.equal(redemption.remainingCreditCzk, '700');
  assert.equal(redemption.reservedCreditCzk, '100');
  for (const row of [redemption, allocation]) {
    for (const key of ['confirmedPaidCzk', 'bonusCzk', 'paymentId', 'cancellationReason', 'refundStatus', 'refundAmountCzk']) {
      assert.equal(row[key], '');
    }
  }
  assert.ok(!keys.includes('refundedCzk'));
  assert.equal(voucherExportRows([{ ...cancelled, paymentVerified: false }])[0].confirmedPaidCzk, null);
});

test('voucher delivery and paid cancellation require explicit confirmation', async () => {
  const calls = [];
  const api = async (...args) => { calls.push(args); };
  const voucher = { id: 'v 1', code: 'ABC' };
  let warning;
  assert.equal(await sendFreeVoucher({ voucher, prompt: () => 'recipient@example.cz',
    confirm: () => false, api }), false);
  assert.equal(await cancelPaidVoucher({ voucher, prompt: () => 'chyba',
    confirm: (text) => { warning = text; return false; }, api }), false);
  assert.match(warning, /Žádné peníze se nevrátí automaticky/);
  assert.match(warning, /refundace dosud neproběhla/i);
  assert.equal(calls.length, 0);
  await assert.rejects(() => sendFreeVoucher({ voucher, prompt: () => 'invalid', confirm: () => true, api }), /e-mailovou/);
  await assert.rejects(() => cancelPaidVoucher({ voucher, prompt: () => 'ab', confirm: () => true, api }), /alespoň 3/);
  assert.equal(await sendFreeVoucher({ voucher, prompt: () => ' recipient@example.cz ',
    confirm: () => true, api }), true);
  assert.equal(await cancelPaidVoucher({ voucher, prompt: () => '  Omyl  ', confirm: () => true, api }), true);
  assert.deepEqual(calls, [
    ['dispatch-staff/financial/vouchers/v%201/send', 'POST', { email: 'recipient@example.cz' }],
    ['dispatch-staff/financial/vouchers/v%201/cancel', 'POST', { reason: 'Omyl', confirmNoRefundIssued: true }],
  ]);
});
