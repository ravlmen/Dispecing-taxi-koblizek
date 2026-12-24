export function revenuePeriodPreset(preset, now = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  const localDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  const start = new Date(now);
  if (preset === 'day') return { from: `${localDay(start)}T00:00`, to: `${localDay(start)}T23:59` };
  if (preset === 'week') {
    const day = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - day);
    const end = new Date(start);
    end.setDate(end.getDate() + 6);
    return { from: `${localDay(start)}T00:00`, to: `${localDay(end)}T23:59` };
  }
  if (preset === 'month') {
    const from = new Date(start.getFullYear(), start.getMonth(), 1);
    const end = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    return { from: `${localDay(from)}T00:00`, to: `${localDay(end)}T23:59` };
  }
  return { from: '', to: '' };
}

export function driverRevenueCsv(report) {
  const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const summary = report?.summary;
  const rows = [
    ['Typ', 'ID / číslo', 'Datum', 'Řidič', 'Trasa', 'Celková cena', 'Hotově', 'GP webpay', 'Kredit', 'Kombinovaná', 'Storno / refundace', 'Oprava'],
    ['Souhrn', '', '', '', '', summary?.revenueCzk ?? '', summary?.cashCzk ?? '',
      summary?.onlineCzk ?? '', summary?.walletCzk ?? '', summary?.combinedCzk ?? '',
      summary?.refundCzk ?? '', summary?.correctionCzk ?? ''],
    ...(report?.rides ?? []).map((ride) => ['Jízda', ride.number || ride.id, ride.completedAt,
      ride.driverId || 'K prověření', `${ride.pickup || ''} → ${ride.destination || ''}`,
      ride.revenueCzk, ride.cashCzk, ride.onlineCzk, ride.walletCzk,
      ride.combined ? 'Ano' : 'Ne', ride.refundCzk || ride.cancelledAt ? ride.refundCzk || 'Storno' : '',
      ride.correctionCzk]),
  ];
  return '\uFEFF' + rows.map((row) => row.map(escape).join(',')).join('\r\n');
}
