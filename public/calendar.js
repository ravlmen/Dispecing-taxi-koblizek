const zone = 'Europe/Prague';
const local = new Intl.DateTimeFormat('sv-SE', {
  timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export const dateFormat = new Intl.DateTimeFormat('cs-CZ', {
  timeZone: zone, dateStyle: 'medium', timeStyle: 'short',
});
export const localMinute = (value) => local.format(new Date(value)).replace(' ', 'T');
export const localDay = (value) => localMinute(value).slice(0, 10);
export const addMinutes = (at, minutes) => new Date(Date.parse(at) + minutes * 60000).toISOString();
export function formatRange({ startAt, endAt }) {
  const displayEndAt = localMinute(endAt).endsWith('T00:00') ? addMinutes(endAt, -1) : endAt;
  return `${dateFormat.format(new Date(startAt))} – ${dateFormat.format(new Date(displayEndAt))}`;
}
export const stepMinutes = 30;
export const bookingDays = 90;
export const maxShiftCopyDays = 31;
export const maxShiftRequestItems = 48;

export function filterOwnerBookings(bookings, driver, source) {
  return bookings.filter((booking) => (!driver || booking.driver === driver)
    && (!source || booking.source === source || (source === 'app' && booking.source === 'app-demo')));
}

export function availabilityFromShifts(shifts, start, end) {
  if (shifts.some(({ startAt, endAt }) => startAt <= start && endAt >= end)) {
    return { mode: 'all-day', ranges: [] };
  }
  return {
    mode: 'available',
    ranges: shifts.map(({ startAt, endAt }) => ({
      from: startAt <= start ? '00:00' : localMinute(startAt).slice(-5),
      to: endAt >= end ? '00:00' : localMinute(endAt).slice(-5),
    })),
  };
}

export function hasFullDayShift(shifts, start, end) {
  const dayStart = Date.parse(start);
  const dayEnd = Date.parse(end);
  const intervals = shifts
    .map(({ startAt, endAt }) => ({ start: Date.parse(startAt), end: Date.parse(endAt) }))
    .filter(({ start, end: intervalEnd }) => start < dayEnd && intervalEnd > dayStart)
    .sort((a, b) => a.start - b.start);
  let coveredUntil = dayStart;
  for (const interval of intervals) {
    if (interval.start > coveredUntil) return false;
    coveredUntil = Math.max(coveredUntil, interval.end);
    if (coveredUntil >= dayEnd) return true;
  }
  return false;
}

export function shiftDay(day, offset = 1) {
  return addMinutes(`${day}T00:00:00.000Z`, offset * 1440).slice(0, 10);
}

export function calendarPeriod(day, view) {
  if (view === 'month') {
    const start = `${day.slice(0, 7)}-01`;
    const date = new Date(`${start}T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + 1);
    return { start, end: date.toISOString().slice(0, 10) };
  }
  if (view === 'week') {
    const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
    const start = shiftDay(day, -((weekday + 6) % 7));
    return { start, end: shiftDay(start, 7) };
  }
  return { start: day, end: shiftDay(day) };
}

export function dayRange(day, { startAt, endAt }) {
  const dayStart = pragueInstants(`${day}T00:00`)[0];
  const dayEnd = pragueInstants(`${shiftDay(day)}T00:00`)[0];
  const formatTime = (instant) => {
    const local = localMinute(instant);
    const choices = pragueInstants(local);
    const suffix = choices.length > 1 ? (instant === choices[0] ? ' (letní)' : ' (zimní)') : '';
    return `${local.slice(-5)}${suffix}`;
  };
  const from = startAt < dayStart ? '00:00' : formatTime(startAt);
  const to = endAt >= dayEnd ? '23:59' : formatTime(endAt);
  return `${startAt < dayStart ? '← ' : ''}${from}–${to}${endAt > dayEnd ? ' →' : ''}`;
}

export function pragueInstants(value) {
  return [120, 60].map((offset) => addMinutes(`${value}:00.000Z`, -offset))
    .filter((at) => localMinute(at) === value);
}

export function shiftWithinFreeInterval(day, from, to, interval) {
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(from) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(to)) {
    throw new Error('Zadejte začátek i konec směny.');
  }
  const starts = pragueInstants(`${day}T${from}`);
  const ends = pragueInstants(`${to === '00:00' ? shiftDay(day) : day}T${to}`);
  if (starts.length !== 1 || ends.length !== 1) {
    throw new Error('Tento čas není při změně času jednoznačný nebo neexistuje. Zvolte jiný.');
  }
  const [startAt] = starts, [endAt] = ends;
  if (startAt < interval.startAt || endAt > interval.endAt || startAt >= endAt) {
    throw new Error('Směna musí ležet celá ve vybraném volném čase.');
  }
  return { startAt, endAt };
}

export function slotsOn(day) {
  const start = pragueInstants(`${day}T00:00`)[0];
  const end = pragueInstants(`${shiftDay(day)}T00:00`)[0];
  const slots = [];
  for (let at = start; at < end; at = addMinutes(at, stepMinutes)) slots.push(at);
  return slots;
}

export function hoursOn(day) {
  const start = pragueInstants(`${day}T00:00`)[0];
  const end = pragueInstants(`${shiftDay(day)}T00:00`)[0];
  const hours = [];
  for (let at = start; at < end; at = addMinutes(at, 60)) {
    const time = localMinute(at);
    const occurrences = pragueInstants(time);
    hours.push({
      start: at, end: addMinutes(at, 60),
      label: time.slice(-5) + (occurrences.length > 1 ? (at === occurrences[0] ? ' (letní)' : ' (zimní)') : ''),
    });
  }
  return hours;
}

export function layoutDayBookings(entries, hours) {
  return layoutDayIntervals(entries, hours, ({ booking }) => ({
    startAt: booking.endAt ? booking.busyFrom : booking.pickupAt,
    endAt: booking.endAt,
  }));
}

export function layoutDayShifts(shifts, hours) {
  return layoutDayIntervals(shifts, hours, (shift) => shift);
}

function layoutDayIntervals(entries, hours, intervalOf) {
  const dayStart = Date.parse(hours[0].start);
  const dayEnd = Date.parse(hours.at(-1).end);
  const length = dayEnd - dayStart;
  const intervals = entries.flatMap((entry) => {
    const { startAt, endAt } = intervalOf(entry);
    const start = Date.parse(startAt);
    const point = !endAt;
    const end = point ? start + 1 : Date.parse(endAt);
    if (start >= dayEnd || end <= dayStart) return [];
    return [{ entry, point, from: Math.max(start, dayStart), to: Math.min(end, dayEnd) }];
  }).sort((a, b) => a.from - b.from || b.to - a.to);

  const laneEnds = [];
  const blocks = intervals.map(({ entry, point, from, to }) => {
    const available = laneEnds.findIndex((end) => end <= from);
    const lane = available === -1 ? laneEnds.length : available;
    laneEnds[lane] = to;
    return { entry, lane, point, top: (from - dayStart) / length, height: point ? 0 : (to - from) / length };
  });
  return { blocks, laneCount: Math.max(1, laneEnds.length) };
}
