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
