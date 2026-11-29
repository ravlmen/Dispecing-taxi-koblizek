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
export const stepMinutes = 30;
export const bookingDays = 90;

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

export function pragueInstants(value) {
  return [120, 60].map((offset) => addMinutes(`${value}:00.000Z`, -offset))
    .filter((at) => localMinute(at) === value);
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
