const amount = (value) => Number.isSafeInteger(value) && value >= 0 ? value : null;
const text = (value) => value === null || value === undefined || value === '' ? 'Nedostupné' : value;

export function voucherRedemptions(voucher) {
  return Array.isArray(voucher.redemptions) && voucher.redemptions.every((row) => row && typeof row === 'object' && !Array.isArray(row))
    ? voucher.redemptions : null;
}

export function voucherOverviewRows(vouchers) {
  const dateFormat = new Intl.DateTimeFormat('cs-CZ', {
    timeZone: 'Europe/Prague', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
  return vouchers.map((voucher) => {
    const redemptions = voucherRedemptions(voucher);
    const credited = redemptions?.some((entry) => typeof entry.transactionId === 'string' && entry.transactionId.trim());
    const knownEmpty = redemptions?.length === 0 && !voucher.redeemedAt
      && ['pending', 'active', 'expired', 'cancelled', 'refunded'].includes(voucher.state);
    const issued = typeof voucher.issuedAt === 'string' && Number.isFinite(Date.parse(voucher.issuedAt))
      ? dateFormat.format(new Date(voucher.issuedAt)) : voucher.state === 'pending' ? 'Nevydáno' : 'Nedostupné';
    return {
      code: voucher.code,
      issued,
      redeemedAsCredit: credited ? 'Ano' : knownEmpty ? 'Ne' : 'Nedostupné',
    };
  });
}

export function voucherType(voucher) {
  if (voucher.metadata?.source === 'promotional') return 'voucher_free';
  if (voucher.paymentId) return 'voucher_paid';
  return null;
}

export function voucherStateLabel(voucher) {
  if (voucher.state === 'active' && Number.isSafeInteger(voucher.remainingCzk)
    && Number.isSafeInteger(voucher.valueCzk) && voucher.remainingCzk < voucher.valueCzk) return 'Částečně využitý';
  return ({ expired: 'Expirovaný', pending: 'Čeká na platbu', active: 'Aktivní',
    redeemed: 'Uplatněný', cancelled: 'Zrušený', refunded: 'Vrácený' })[voucher.state] ?? voucher.state ?? 'Nedostupné';
}

export async function loadLinkedVouchers(api) {
  try {
    const result = await api('dispatch-staff/financial/vouchers');
    if (!Array.isArray(result.vouchers) || result.vouchers.some((v) => !v || typeof v !== 'object' || Array.isArray(v))) {
      throw new Error('Neplatný seznam poukazů.');
    }
    return { vouchers: result.vouchers, warning: null };
  } catch {
    return { vouchers: null, warning: 'Propojené poukazy se nepodařilo načíst. Jejich údaje jsou nedostupné; přehled peněženek zůstává funkční.' };
  }
}

export function exactWalletTransactions(transactions, phone) {
  const normalize = (value) => {
    if (typeof value !== 'string' || !/^\+?[\d\s()-]+$/.test(value.trim())) return null;
    const digits = value.replace(/\D/g, '');
    return digits.length >= 9 && digits.length <= 15 ? digits : null;
  };
  const identity = normalize(phone);
  if (!identity || !Array.isArray(transactions)
    || transactions.some((row) => !row || !normalize(row.customerPhone))) return null;
  return transactions.filter((row) => normalize(row.customerPhone) === identity);
}

export function summarizeVouchers(rows) {
  const states = ['active', 'redeemed', 'expired', 'cancelled', 'refunded', 'pending'];
  const known = rows.every((v) => states.includes(v.state));
  const issued = rows.filter((v) => v.state !== 'pending');
  const sum = (values) => {
    if (values.some((v) => amount(v) === null)) return null;
    const result = values.reduce((a, b) => a + b, 0);
    return Number.isSafeInteger(result) ? result : null;
  };
  const allRedemptions = issued.every((v) => voucherRedemptions(v) !== null);
  const history = issued.flatMap((v) => voucherRedemptions(v) || []);
  const stateTotal = (state) => known ? sum(issued.filter((v) => v.state === state).map((v) => v.valueCzk)) : null;
  const knownType = issued.every((v) => voucherType(v) !== null);
  const paymentIds = issued.filter((v) => voucherType(v) !== 'voucher_free').map((v) => v.paymentId);
  const uniquePayments = paymentIds.every((id) => id != null && id !== '') && new Set(paymentIds).size === paymentIds.length;
  return {
    issued: known ? issued.length : null,
    sold: known && knownType && issued.every((v) => voucherType(v) === 'voucher_free' || v.paymentVerified === true)
      ? issued.filter((v) => voucherType(v) === 'voucher_paid' && v.paymentVerified === true).length : null,
    free: known && knownType ? issued.filter((v) => voucherType(v) === 'voucher_free').length : null,
    nominal: known ? sum(issued.map((v) => v.valueCzk)) : null,
    received: known && uniquePayments ? sum(issued.map((v) => voucherType(v) === 'voucher_free' ? 0
      : v.paymentVerified === true ? v.paidCzk : null)) : null,
    redeemed: known && allRedemptions ? issued.filter((v) => voucherRedemptions(v).length > 0).length : null,
    unredeemed: known && allRedemptions ? issued.filter((v) => voucherRedemptions(v).length === 0).length : null,
    redeemedValue: known && allRedemptions ? sum(history.map((r) => r.amountCzk)) : null,
    outstanding: known ? sum(issued.filter((v) => v.state === 'active').map((v) => v.remainingCzk)) : null,
    expired: known ? issued.filter((v) => v.state === 'expired').length : null,
    expiredValue: stateTotal('expired'),
    cancelled: known ? issued.filter((v) => v.state === 'cancelled').length : null,
    cancelledValue: stateTotal('cancelled'),
    bonuses: known && allRedemptions ? sum(history.map((r) => r.bonusCzk)) : null,
  };
}

export function filterVouchers(vouchers, filters) {
  const search = (filters.customer || '').trim().toLocaleLowerCase('cs-CZ');
  const inRange = (value, from, to) => {
    if (!from && !to) return true;
    if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return false;
    const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit',
    }).format(new Date(value));
    return (!from || date >= from) && (!to || date <= to);
  };
  return vouchers.filter((voucher) => {
    const redemptions = voucherRedemptions(voucher);
    const searchable = [voucher.code, voucher.purchaserName, voucher.purchaserPhone, voucher.purchaserEmail, voucher.recipientName, voucher.metadata?.recipientEmail,
      voucher.metadata?.recipient_email, ...(redemptions || []).flatMap((r) => [r.customerName, r.customerPhone, r.customerEmail])];
    return (!search || searchable.some((value) => String(value ?? '').toLocaleLowerCase('cs-CZ').includes(search)))
      && (!filters.type || voucherType(voucher) === filters.type)
      && (!filters.status || voucher.state === filters.status)
      && inRange(voucher.issuedAt ?? voucher.purchasedAt ?? voucher.createdAt, filters.from, filters.to)
      && (!(filters.redeemedFrom || filters.redeemedTo)
        || (redemptions || []).some((r) => inRange(r.redeemedAt, filters.redeemedFrom, filters.redeemedTo)));
  });
}

export function customerVouchers(wallet, vouchers) {
  const present = (value) => value !== null && value !== undefined && String(value).trim() !== '';
  if ((!present(wallet.customerId) && !present(wallet.customerPhone)) || !Array.isArray(vouchers)
    || vouchers.some((v) => voucherRedemptions(v) === null
      || voucherRedemptions(v).some((r) => !(present(wallet.customerId) && present(r.customerId))
        && !(present(wallet.customerPhone) && present(r.customerPhone))))) return null;
  return vouchers.flatMap((voucher) => {
    const matches = voucherRedemptions(voucher).filter((r) => present(wallet.customerId) && present(r.customerId)
      ? String(r.customerId) === String(wallet.customerId)
      : String(r.customerPhone).trim() === String(wallet.customerPhone).trim());
    return matches.map((redemption) => ({ voucher, redemption }));
  });
}

export function customerVoucherSummary(wallet, vouchers) {
  const entries = customerVouchers(wallet, vouchers);
  if (entries === null) return null;
  const unique = [...new Set(entries.map((entry) => entry.voucher))];
  const sum = (values) => {
    if (values.some((v) => amount(v) === null)) return null;
    const total = values.reduce((a, b) => a + b, 0);
    return Number.isSafeInteger(total) ? total : null;
  };
  return {
    count: unique.length,
    nominalCzk: sum(unique.map((v) => v.valueCzk)),
    creditedCzk: sum(entries.map(({ redemption }) => redemption.amountCzk)),
    bonusCzk: sum(entries.map(({ redemption }) => redemption.bonusCzk)),
    consumptionCzk: sum(entries.map(({ redemption }) => redemption.consumptionCzk)),
    remainingCreditCzk: sum(entries.map(({ redemption }) => redemption.remainingCreditCzk)),
    reservedCreditCzk: sum(entries.map(({ redemption }) => redemption.reservedCreditCzk)),
  };
}

export function voucherDetails(voucher) {
  return [
    ['Kód', voucher.code], ['Nominální hodnota', voucher.valueCzk], ['Vystaveno', voucher.createdAt],
    ['Platnost do', voucher.expiresAt], ['Typ', voucherType(voucher) === 'voucher_free' ? 'Bezplatný'
      : voucherType(voucher) === 'voucher_paid' ? 'Prodaný' : null],
    ['Zaplaceno Kč', voucher.metadata?.source === 'promotional' ? 0 : voucher.paymentVerified === true ? voucher.paidCzk : null],
    ['Kupující', voucher.purchaserName], ['E-mail kupujícího', voucher.purchaserEmail], ['Bonus Kč', voucher.bonusCzk],
    ['Příjemce', voucher.recipientName], ['E-mail příjemce', voucher.metadata?.recipientEmail ?? voucher.metadata?.recipient_email],
    ['Stav', voucher.state], ['E-mail', voucher.deliveryStatus], ['Stažení PDF', voucher.pdfDownloadedAt],
    ['ID platby', voucher.paymentId], ['Čerpání kreditu na jízdy (Kč)', voucher.consumptionCzk],
    ['Zbývající kredit v peněžence (Kč)', voucher.remainingCreditCzk],
    ['Z toho rezervováno (Kč)', voucher.reservedCreditCzk],
  ].map(([label, value]) => [label, text(value)]);
}

export function voucherExportRows(vouchers) {
  return vouchers.flatMap((voucher) => {
    const redemptions = voucherRedemptions(voucher);
    return [
      { ...voucher, recordType: 'voucher', redemptionHistory: redemptions === null ? 'Nedostupné' : 'Dostupné',
        confirmedPaidCzk: voucher.metadata?.source === 'promotional' ? 0
          : voucher.paymentVerified === true ? amount(voucher.paidCzk) : null,
        cancellationReason: voucher.metadata?.cancellation?.reason,
        cancelledAt: voucher.metadata?.cancellation?.cancelledAt,
        refundStatus: voucher.metadata?.cancellation?.refundStatus,
        refundAmountCzk: voucher.metadata?.cancellation?.refundAmountCzk,
        refundNote: voucher.metadata?.cancellation?.refundNote,
        amountCzk: null, redemptionBonusCzk: null, allocationAmountCzk: null },
      ...(redemptions || []).flatMap((r) => [
        { recordType: 'redemption', voucherCode: voucher.code, redemptionBonusCzk: r.bonusCzk,
          redeemedAt: r.redeemedAt, customerName: r.customerName, customerPhone: r.customerPhone,
          amountCzk: r.amountCzk, transactionId: r.transactionId,
          consumptionCzk: r.consumptionCzk, remainingCreditCzk: r.remainingCreditCzk, reservedCreditCzk: r.reservedCreditCzk,
          allocationHistory: Array.isArray(r.allocations) ? 'Dostupné' : 'Nedostupné' },
        ...(Array.isArray(r.allocations) ? r.allocations.filter((a) => a && typeof a === 'object' && !Array.isArray(a)) : [])
          .map((a) => ({ recordType: 'allocation', voucherCode: voucher.code, allocationVoucherId: a.voucherId,
            reservationId: a.reservationId, rideId: a.rideId, allocationStatus: a.status,
            allocationAmountCzk: a.amountCzk, allocationCreatedAt: a.createdAt, allocationSettledAt: a.settledAt })),
      ]),
    ];
  });
}

export async function sendFreeVoucher({ voucher, prompt, confirm, api }) {
  const email = prompt('E-mail příjemce bezplatného poukazu:', '')?.trim();
  if (!email) return false;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Zadejte platnou e-mailovou adresu.');
  if (!confirm(`Odeslat poukaz ${voucher.code ?? ''} na adresu ${email}?`)) return false;
  await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/send`, 'POST', { email });
  return true;
}

export function freeVoucherDeliveryTarget(voucher) {
  const target = voucher.deliveryPendingRecipientEmail ?? voucher.pendingRecipientEmail ?? voucher.deliveryRecipientEmail;
  return typeof target === 'string' && target.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(target) ? target : null;
}

export async function resendFreeVoucher({ voucher, confirm, api }) {
  const target = freeVoucherDeliveryTarget(voucher);
  if (!target) throw new Error('Nedostupné: není doložena doručovací adresa poukazu.');
  if (!confirm(`Znovu odeslat původní poukaz ${voucher.code ?? ''} na ${target}? Předchozí stav doručení nepotvrzuje odeslání na novou adresu.`)) return false;
  await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/resend`, 'POST', {});
  return { message: 'Požadavek na znovuodeslání přijat; stav ověřte v historii. Doručení není potvrzeno.' };
}

export async function correctFreeVoucherRecipient({ voucher, prompt, confirm, api }) {
  const email = prompt('Nová doručovací adresa bezplatného poukazu:', voucher.deliveryPendingRecipientEmail
    ?? voucher.pendingRecipientEmail ?? voucher.deliveryRecipientEmail ?? voucher.recipientEmail
    ?? voucher.metadata?.recipientEmail ?? voucher.metadata?.recipient_email ?? '')?.trim();
  if (!email) return false;
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('Zadejte platnou e-mailovou adresu.');
  const verificationNote = prompt('Jak byla ověřena žádost o opravu adresy? Zadejte alespoň 10 znaků:', '')?.trim();
  if (!verificationNote) return false;
  if (verificationNote.length < 10) throw new Error('Poznámka k ověření musí mít alespoň 10 znaků.');
  if (!confirm(`Opravit doručovací adresu poukazu ${voucher.code ?? ''} na ${email}? Změna se zaznamená do historie.`)) return false;
  const result = await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/delivery-recipient`,
    'PUT', { email, verificationNote });
  if (result.changed !== true) return { message: 'Doručovací adresa se nezměnila; poukaz nebyl znovu odeslán.' };
  const needsResend = result.deliveryNeedsResend ?? result.needsResend;
  if (needsResend === true && confirm('Adresa byla uložena. Odeslat nyní původní poukaz znovu na opravenou adresu?')) {
    try {
      await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/resend`, 'POST', {});
    } catch (error) {
      throw new Error(`Adresa byla uložena, ale opětovné odeslání selhalo: ${error.message}`);
    }
    return { message: 'Adresa byla opravena a požadavek na odeslání přijat. Doručení není potvrzeno.' };
  }
  return { message: needsResend === true
    ? 'Nová doručovací adresa byla uložena. Poukaz nebyl znovu odeslán; předchozí stav doručení patří původní adrese.'
    : 'Doručovací adresa byla opravena. Poukaz nebyl znovu odeslán.' };
}

export async function cancelPaidVoucher({ voucher, prompt, confirm, api }) {
  const reason = prompt('Uveďte důvod storna placeného poukazu (alespoň 3 znaky):', '')?.trim();
  if (!reason) return false;
  if (reason.length < 3) throw new Error('Důvod storna musí mít alespoň 3 znaky.');
  if (!confirm(`Stornovat poukaz ${voucher.code ?? ''}? Žádné peníze se nevrátí automaticky. `
    + 'Refundaci je nutné provést samostatně. Potvrzuji, že refundace dosud neproběhla.')) return false;
  await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/cancel`, 'POST',
    { reason, confirmNoRefundIssued: true });
  return true;
}

export function csvText(columns, rows) {
  const escape = (value) => {
    let result = value === null || value === undefined ? '' : String(value);
    if (/^\s*[=+\-@]/.test(result)) result = `'${result}`;
    return `"${result.replace(/"/g, '""')}"`;
  };
  return [columns.map(([, label]) => escape(label)).join(','),
    ...rows.map((row) => columns.map(([key]) => escape(row[key])).join(','))].join('\r\n');
}

export const voucherCsvColumns = [
  ['recordType', 'Typ záznamu'], ['createdAt', 'Vytvořeno'], ['issuedAt', 'Vystaveno'], ['purchasedAt', 'Zakoupeno'],
  ['sourceLabel', 'Původ'], ['code', 'Kód'], ['paymentId', 'ID platby'],
  ['confirmedPaidCzk', 'Potvrzená přijatá platba Kč (pouze voucher)'], ['bonusCzk', 'Bonus poukazu Kč (pouze voucher)'],
  ['valueCzk', 'Nominální hodnota Kč'], ['remainingCzk', 'Nevyužitá hodnota poukazu Kč'],
  ['consumptionCzk', 'Čerpání kreditu Kč (souhrn voucher nebo detail redemption; nesčítat typy)'],
  ['remainingCreditCzk', 'Zbývající kredit včetně rezervací Kč (nesčítat typy)'], ['reservedCreditCzk', 'Z toho rezervováno Kč (nesčítat typy)'],
  ['expiresAt', 'Platnost do'], ['voucherStateLabel', 'Stav poukazu'], ['state', 'Stav poukazu API'],
  ['cancellationReason', 'Důvod storna'], ['cancelledAt', 'Stornováno'],
  ['refundStatus', 'Stav refundace (manual_required není vrácení peněz)'],
  ['refundAmountCzk', 'Částka k refundaci Kč (nikoli již vráceno)'], ['refundNote', 'Poznámka k refundaci'],
  ['paymentStatusLabel', 'Stav platby'], ['purchaserEmail', 'E-mail kupujícího'],
  ['recipientEmail', 'E-mail příjemce (pokud zadán)'], ['recipientName', 'Obdarovaný'], ['recipientMessage', 'Věnování'],
  ['deliveryStatusLabel', 'Stav posledního pokusu odeslání'], ['providerDeliveryStatusLabel', 'Potvrzení doručení posledního pokusu'],
  ['deliveryRecipientEmail', 'Adresa posledního pokusu'], ['deliveryPendingRecipientEmail', 'Nová adresa čekající na odeslání'],
  ['deliveryNeedsResend', 'Vyžaduje výslovné znovuodeslání'],
  ['deliveryAttempts', 'Počet pokusů'], ['deliveryError', 'Chyba odeslání'], ['redemptionHistory', 'Historie uplatnění'],
  ['redeemedAt', 'Uplatněno'], ['voucherCode', 'Kód poukazu'], ['customerName', 'Zákazník'],
  ['customerPhone', 'Telefon'], ['amountCzk', 'Uplatněná hodnota Kč'], ['redemptionBonusCzk', 'Bonus při uplatnění Kč'],
  ['transactionId', 'ID transakce'], ['allocationHistory', 'Historie rezervací'],
  ['allocationVoucherId', 'ID poukazu rezervace'], ['reservationId', 'ID rezervace'], ['rideId', 'ID jízdy'],
  ['allocationStatus', 'Stav rezervace'], ['allocationAmountCzk', 'Částka rezervace Kč (detail, nikoli další čerpání)'],
  ['allocationCreatedAt', 'Rezervace vytvořena'], ['allocationSettledAt', 'Rezervace vyúčtována'],
];
