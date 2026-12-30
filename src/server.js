import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { addMinutes, availabilityFromShifts, bookingDays, localDay, maxShiftCopyDays, maxShiftRequestItems, pragueInstants, shiftDay, slotsOn } from '../public/calendar.js';
import { openStore } from './store.js';
import { createStaffClient } from './staff.js';
import { dispatchBases } from './dispatch-bases.js';
import { createSmsBranaSender } from './sms.js';
import { createReservationSmsNotifications } from './sms-notifications.js';
import { startDatabaseBackupScheduler } from '../databaseBackup.mjs';

const isAutomatedTest = process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);

const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']],
  ['/wallets.js', ['wallets.js', 'text/javascript']],
  ['/finance-vouchers.js', ['finance-vouchers.js', 'text/javascript']],
  ['/driver-revenues.js', ['driver-revenues.js', 'text/javascript']],
  ['/voucher-image.js', ['voucher-image.js', 'text/javascript']],
  ['/calendar.js', ['calendar.js', 'text/javascript']],
  ['/shift-calendar.js', ['shift-calendar.js', 'text/javascript']],
  ['/address-autocomplete.js', ['address-autocomplete.js', 'text/javascript']],
  ['/dispatch-bases.js', ['dispatch-bases.js', 'text/javascript']],
  ['/styles.css', ['styles.css', 'text/css']],
  ['/dispatch.webmanifest', ['dispatch.webmanifest', 'application/manifest+json']],
  ['/vop-predchozi.pdf', ['vop-predchozi.pdf', 'application/pdf']],
  ...[48, 192, 512].map((size) => [`/dispatch-icon-${size}.png`, [`dispatch-icon-${size}.png`, 'image/png']]),
].map(([path, [file, type]]) => [path, {
  type: type.startsWith('image/') || type === 'application/pdf' ? type : `${type}; charset=utf-8`,
  data: readFileSync(new URL(`../public/${file}`, import.meta.url)),
}]));

for (const name of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  assets.set(`/vendor/pdfjs/${name}`, {
    type: 'text/javascript; charset=utf-8',
    data: readFileSync(new URL(`../node_modules/pdfjs-dist/build/${name}`, import.meta.url)),
  });
}

const dispatchHead = assets.get('/').data.toString('utf8').match(/^  (?:<title>|<meta name="theme-color"|<link rel="(?:icon|apple-touch-icon|manifest)").+$/gm).join('\n');

function brandStaffPage(html) {
  return html
    .replace(/<title>[^<]*<\/title>|<link\b[^>]*\brel=["'](?:icon|apple-touch-icon|manifest)["'][^>]*>|<meta\b[^>]*\bname=["']theme-color["'][^>]*>/gi, '')
    .replace(/<\/head>/i, `${dispatchHead}\n</head>`);
}

const sessionSeconds = 8 * 60 * 60;
const loopback = '127.0.0.1';
const demoPhone = '999000000001';

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function send(res, status, value, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', ...headers });
  res.end(status === 204 ? undefined : JSON.stringify(value));
}

async function readJson(req, limit = 4096) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new HttpError(415, 'Požadavek musí být ve formátu JSON.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > limit) {
      req.resume();
      throw new HttpError(413, 'Požadavek je příliš velký.');
    }
    chunks.push(chunk);
  }
  let data;
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new HttpError(400, 'Neplatný JSON.');
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new HttpError(400, 'Neplatný formát údajů.');
  }
  return data;
}

function text(value, label, max) {
  if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > max) {
    throw new HttpError(400, `${label}: vyplňte nejvýše ${max} znaků.`);
  }
  return value.trim();
}

function timestamp(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value)) {
    throw new HttpError(400, `${label}: zadejte platné datum a čas.`);
  }
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) {
    throw new HttpError(400, `${label}: zadejte platné datum a čas.`);
  }
  return value;
}

function baseId(value) {
  if (!dispatchBases.some(({ id }) => id === value)) throw new HttpError(400, 'Vyberte platnou základnu.');
  return value;
}

function routePlans(body) {
  if (body.routePlans === undefined && body.areaId === undefined) return null;
  const area = baseId(body.areaId);
  if (!Array.isArray(body.routePlans) || body.routePlans.length !== dispatchBases.length
      || new Set(body.routePlans.map((plan) => plan?.baseId)).size !== dispatchBases.length) {
    throw new HttpError(400, 'Chybí výpočet trasy pro obě základny.');
  }
  const plans = body.routePlans.map((plan) => ({
    baseId: baseId(plan.baseId),
    approachMinutes: routeMinutes(plan.approachMinutes, 0),
    rideMinutes: routeMinutes(plan.rideMinutes, 1),
    returnMinutes: routeMinutes(plan.returnMinutes, 0),
  }));
  return { area, at: (at) => plans.map((plan) => ({
    baseId: plan.baseId, start: addMinutes(at, -plan.approachMinutes),
    dropoff: addMinutes(at, plan.rideMinutes), end: addMinutes(at, plan.rideMinutes + plan.returnMinutes),
  })) };
}

function dateOnly(value) {
  if (typeof value !== 'string' || !/^[1-9]\d{3}-\d\d-\d\d$/.test(value)) {
    throw new HttpError(400, 'Vyberte platný den.');
  }
  timestamp(`${value}T00:00:00.000Z`, 'Den');
  return value;
}

function bookingDay(value, now) {
  const day = dateOnly(value);
  const today = localDay(now);
  if (day < today || day > shiftDay(today, bookingDays)) {
    throw new HttpError(400, `Jízdy lze objednat nejvýše ${bookingDays} dní dopředu.`);
  }
  return day;
}

function requireRole(user, role) {
  if (!user) throw new HttpError(401, 'Nejprve se přihlaste.');
  if (user.role !== role) throw new HttpError(403, 'K této části nemáte přístup.');
}

function sessionCookie(token, age, secure) {
  return `taxi_session=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${secure ? '; Secure' : ''}`;
}

const codeHash = (code) => createHash('sha256').update(code).digest();

function routeMinutes(value, minimum) {
  if (!Number.isInteger(value) || value < minimum || value > 1440) {
    throw new HttpError(400, 'Neplatná délka přistavení, jízdy nebo návratu.');
  }
  return value;
}

function driverList(value) {
  if (!Array.isArray(value) || !value.length || value.length > 100 ||
      value.some((name) => typeof name !== 'string' || !/^[a-z0-9][a-z0-9._-]{2,47}$/.test(name))) {
    throw new HttpError(400, 'Neplatný seznam propojených řidičů.');
  }
  return JSON.stringify(value);
}

function appRidePayload(value, demo) {
  const point = (coordinates) => Array.isArray(coordinates) && coordinates.length === 2 &&
    coordinates.every(Number.isFinite) && Math.abs(coordinates[0]) <= 180 && Math.abs(coordinates[1]) <= 90;
  if (!value || (value.email !== null && (demo || typeof value.email !== 'string'
      || value.email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email))) ||
      !Number.isSafeInteger(value.distanceMeters) || value.distanceMeters < 0 ||
      !point(value.pickupCoordinates) || !point(value.destinationCoordinates)) {
    throw new HttpError(400, 'Neplatné údaje pro převod online rezervace.');
  }
  return JSON.stringify({
    email: value.email, distanceMeters: value.distanceMeters,
    pickupCoordinates: value.pickupCoordinates, destinationCoordinates: value.destinationCoordinates,
    ...(Number.isSafeInteger(value.billableMeters) && value.billableMeters >= 0 && { billableMeters: value.billableMeters }),
  });
}

function coordinatePair(value, label) {
  if (!Array.isArray(value) || value.length !== 2 ||
      !Number.isFinite(value[0]) || !Number.isFinite(value[1]) ||
      Math.abs(value[0]) > 180 || Math.abs(value[1]) > 90) {
    throw new HttpError(400, `${label}: neplatné souřadnice.`);
  }
  return value;
}

function dayBounds(value) {
  const day = dateOnly(value);
  const start = pragueInstants(`${day}T00:00`)[0];
  const end = pragueInstants(`${shiftDay(day)}T00:00`)[0];
  if (!start || !end) throw new HttpError(400, 'Vyberte platný den.');
  return { day, start, end };
}

function calendarBounds(query) {
  return dayBounds(new URLSearchParams(query).get('date'));
}

function periodBounds(query) {
  const params = new URLSearchParams(query);
  const from = dateOnly(params.get('from'));
  const to = dateOnly(params.get('to'));
  if (to <= from || Date.parse(to) - Date.parse(from) > 31 * 86400000) {
    throw new HttpError(400, 'Přehled může zobrazit nejvýše 31 dní.');
  }
  return { from, to };
}

function dayAvailability({ day, start, end }, mode, ranges) {
  if (!['available', 'all-day', 'unavailable', 'off'].includes(mode) ||
      !Array.isArray(ranges) || ranges.length > 48 || (['all-day', 'off'].includes(mode) && ranges.length)) {
    throw new HttpError(400, 'Vyberte režim dostupnosti a zadejte nejvýše 48 časových úseků.');
  }
  if (mode === 'all-day') return [{ startAt: start, endAt: end }];
  if (mode === 'off') return [];
  const toInstant = (time, isEnd) => {
    if (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      throw new HttpError(400, 'U každého úseku vyplňte platný čas od a do.');
    }
    if (isEnd && time === '00:00') return end;
    const instants = pragueInstants(`${day}T${time}`);
    if (instants.length !== 1) {
      throw new HttpError(400, `Čas ${time} je kvůli změně času nejednoznačný nebo neexistuje. Zvolte jinou hranici úseku.`);
    }
    return instants[0];
  };
  const intervals = ranges.map((range) => {
    const startAt = toInstant(range?.from, false);
    const endAt = toInstant(range?.to, true);
    if (endAt <= startAt) throw new HttpError(400, 'Konec úseku musí být po jeho začátku. Pro konec dne zadejte 00:00.');
    return { startAt, endAt };
  }).sort((a, b) => a.startAt.localeCompare(b.startAt));
  for (let i = 1; i < intervals.length; i++) {
    if (intervals[i - 1].endAt > intervals[i].startAt) {
      throw new HttpError(400, 'Časové úseky se nesmí překrývat.');
    }
  }
  if (mode === 'available') return intervals;
  const available = [];
  let cursor = start;
  for (const { startAt, endAt } of intervals) {
    if (cursor < startAt) available.push({ startAt: cursor, endAt: startAt });
    cursor = endAt;
  }
  if (cursor < end) available.push({ startAt: cursor, endAt: end });
  return available;
}

function freeIntervals(shifts, bookings, start, end) {
  const busy = bookings.filter(({ endAt }) => endAt)
    .sort((a, b) => a.busyFrom.localeCompare(b.busyFrom));
  const free = [];
  for (const shift of shifts) {
    let cursor = shift.startAt > start ? shift.startAt : start;
    const limit = shift.endAt < end ? shift.endAt : end;
    for (const { busyFrom, endAt } of busy) {
      if (endAt <= cursor) continue;
      if (busyFrom >= limit) break;
      if (busyFrom > cursor) free.push({ startAt: cursor, endAt: busyFrom });
      cursor = endAt;
      if (cursor >= limit) break;
    }
    if (cursor < limit) free.push({ startAt: cursor, endAt: limit });
  }
  return free;
}

function vehicleSchedules(vehicles, shifts, username, names, claims, start, end, now) {
  const from = now > start ? now : start;
  return vehicles.map(({ id, name, plate, unavailable, drivers: permittedDrivers }) => {
    const permitted = permittedDrivers.some((driver) => driver.username === username);
    const busy = shifts.filter((shift) => shift.driver === username || shift.vehicleId === id || shift.vehicleId === null)
      .map(({ startAt, endAt }) => ({ busyFrom: startAt, endAt }));
    const selected = [...claims].find(([, vehicleId]) => vehicleId === id);
    return {
      id, name, plate, unavailable, permitted,
      selectedBy: selected ? { name: names.get(selected[0]) ?? selected[0], own: selected[0] === username } : null,
      shifts: shifts.filter((shift) => shift.vehicleId === id)
        .map(({ driver, startAt, endAt }) => ({ name: names.get(driver) ?? driver, own: driver === username, startAt, endAt })),
      free: permitted && !unavailable && from < end
        ? freeIntervals([{ startAt: from, endAt: end }], busy, from, end) : [],
    };
  });
}

function pendingShiftEntries(requests, names, start, end) {
  return requests
    .filter((request) => request.status === 'pending' && request.kind === 'add')
    .flatMap((request) => {
      const intervals = Array.isArray(request.payload.shifts) ? request.payload.shifts : [request];
      return intervals
        .filter(({ startAt, endAt }) => startAt < end && endAt > start)
        .map(({ startAt, endAt }) => ({
          requestId: request.id,
          driver: request.driver,
          name: names.get(request.driver) ?? request.driver,
          startAt,
          endAt,
        }));
    });
}

export function createApp(filename, accounts, publicUrl = null, {
  duration = 60, aliases = [], integrationKey = '', clock = () => new Date().toISOString(), staff = null, smsSender = null,
} = {}) {
  const store = openStore(filename);
  const reservationSms = createReservationSmsNotifications({ store, staff, smsSender, clock });
  const sessions = new Map();
  const builtInDrivers = [...accounts].filter(([, account]) => account.role === 'driver')
    .map(([username, { name }]) => ({ username, name }));
  const legacyDrivers = JSON.stringify(builtInDrivers.map(({ username }) => username));
  const allDrivers = () => [...builtInDrivers, ...store.drivers()];
  async function activeDrivers() {
    if (!staff) return allDrivers();
    const upstream = await staff.request('GET', '/api/dispatch-staff/directory');
    if (!upstream.ok) throw new HttpError(502, 'Seznam zaměstnanců z hlavní aplikace není dostupný.');
    return (await upstream.json()).drivers;
  }
  let fleetLock = Promise.resolve();
  async function withFleetLock(action, allowPending = false) {
    let release;
    const previous = fleetLock;
    fleetLock = new Promise((resolve) => { release = resolve; });
    await previous;
    const token = randomBytes(24).toString('hex');
    let locked = false;
    try {
      const deadline = Date.now() + 30000;
      while (!locked && Date.now() < deadline) {
        const now = Date.now();
        locked = store.acquireFleetLock(token, now, now + 90000);
        if (!locked) await new Promise((resolve) => setTimeout(resolve, 100));
      }
      if (!locked) throw new HttpError(503, 'Správa vozidel se právě mění. Zkuste akci znovu.');
      if (store.fleetSyncPending() && !allowPending) await reconcileFleet();
      return await action();
    } finally {
      try {
        if (locked && !store.releaseFleetLock(token)) console.error('Zámek vozového parku vypršel před dokončením operace.');
      } finally {
        release();
      }
    }
  }
  async function fleet() {
    if (!staff) {
      const drivers = await activeDrivers();
      return store.localVehicles().map(({ usernames, ...vehicle }) => ({
        ...vehicle, drivers: drivers.filter(({ username }) => usernames.includes(username)),
        unavailable: store.vehicleUnavailable(vehicle.id),
      }));
    }
    const [response, drivers] = await Promise.all([
      staff.request('GET', '/api/driver/vehicles'), activeDrivers(),
    ]);
    if (!response.ok) throw new HttpError(502, 'Seznam vozidel z hlavní aplikace není dostupný.');
    const data = await response.json();
    if (!data || !Array.isArray(data.vehicles) || data.vehicles.some((vehicle) =>
      typeof vehicle.id !== 'string' || typeof vehicle.name !== 'string' || typeof vehicle.plate !== 'string'
      || !Array.isArray(vehicle.employees) || vehicle.employees.some((employee) => typeof employee.id !== 'string'))) {
      throw new HttpError(502, 'Seznam vozidel z hlavní aplikace má neplatný formát.');
    }
    return data.vehicles.map((vehicle) => ({
      id: vehicle.id, name: vehicle.name, plate: vehicle.plate,
      drivers: drivers.filter((driver) => vehicle.employees.some((employee) => employee.id === driver.id))
        .map(({ username, name }) => ({ username, name })),
      unavailable: store.vehicleUnavailable(vehicle.id),
    }));
  }
  async function assignedVehicle(driver, vehicleId) {
    if (typeof vehicleId !== 'string' || !vehicleId) throw new HttpError(400, 'Vyberte přiřazené vozidlo.');
    const vehicle = (await fleet()).find(({ id }) => id === vehicleId);
    if (!vehicle || !vehicle.drivers.some(({ username }) => username === driver)) {
      throw new HttpError(409, 'Vozidlo není řidiči přiřazeno nebo již neexistuje.');
    }
    if (vehicle.unavailable) throw new HttpError(409, 'Vozidlo je mimo provoz.');
  }
  async function fleetClaims() {
    if (!staff) return new Map();
    const [response, drivers] = await Promise.all([
      staff.request('GET', '/api/dispatch-staff/vehicle-claims'), activeDrivers(),
    ]);
    if (!response.ok) throw new HttpError(502, 'Obsazenost vozidel není dostupná.');
    const data = await response.json();
    if (!Array.isArray(data.claims) || data.claims.some((claim) => !claim ||
      typeof claim.driverId !== 'string' || (claim.vehicleId !== null && typeof claim.vehicleId !== 'string'))) {
      throw new HttpError(502, 'Obsazenost vozidel má neplatný formát.');
    }
    const names = new Map(drivers.map(({ id, username }) => [id, username]));
    const claims = new Map();
    for (const { driverId, vehicleId } of data.claims) {
      const username = names.get(driverId);
      if (!username && vehicleId) throw new HttpError(409, 'Obsazené vozidlo má neznámého řidiče. Zkontrolujte jeho účet.');
      if (username) claims.set(username, vehicleId);
    }
    return claims;
  }
  function fleetAssignmentVersion(vehicles, drivers) {
    const snapshot = {
      drivers: drivers.map(({ id, username }) => [id ?? username, username]).sort((a, b) => a[1].localeCompare(b[1])),
      vehicles: vehicles.map(({ id, unavailable, drivers: permitted }) => ({
        id, unavailable, drivers: permitted.map(({ username }) => username).sort(),
      })).sort((a, b) => a.id.localeCompare(b.id)),
    };
    return createHash('sha256').update(JSON.stringify(snapshot)).digest('hex');
  }
  async function reconcileFleet() {
    const [vehicles, claims] = await Promise.all([fleet(), fleetClaims()]);
    const ignored = store.fleetSyncIgnored();
    const { plan, unresolved } = store.planFleetParts(vehicles, claims, clock());
    if (unresolved.some((id) => !ignored?.includes(id))) {
      throw new HttpError(503, 'Obsazenost vozidel vyžaduje kontrolu majitele.');
    }
    store.finishFleetSync(plan);
  }
  function fleetShifts() {
    return store.vehicleShifts(clock()).map((shift) => ({
      ...shift,
      bookings: store.calendarBookings(shift.startAt, shift.endAt)
        .filter((booking) => booking.driver === shift.driver)
        .map(({ id, pickupAt, customer }) => ({ id, pickupAt, customer })),
    }));
  }
  function shiftProblem(status) {
    const messages = {
      missing: 'Žádost nebo budoucí směna nebyla nalezena. Obnovte přehled.',
      overlap: 'Řidič má v tomto čase jinou směnu.',
      'vehicle-unavailable': 'Vyberte provozuschopné vozidlo.',
      'vehicle-conflict': 'Auto je obsazené nebo má jiná směna dosud neurčené vozidlo.',
      changed: 'Původní směny se mezitím změnily. Je nutné odeslat novou žádost.',
      'item-changed': 'Žádost mezitím změnil jiný uživatel. Obnovte přehled.',
      invalid: 'Konec směny musí být později než její začátek.',
      expired: 'Začátek směny již uplynul nebo skončil požadovaný den.',
      booked: 'Směnu nelze zrušit kvůli přidělené rezervaci.',
    };
    throw new HttpError(status === 'missing' ? 404 : 409, messages[status] ?? 'Směnu nelze schválit.');
  }
  async function guardStaffMutation(method, path, body) {
    const shifts = store.vehicleShifts(clock());
    const employeeMatch = path.match(/^\/api\/driver\/employees\/([A-Za-z0-9_-]+)$/);
    const vehicleMatch = path.match(/^\/api\/driver\/vehicles\/([A-Za-z0-9_-]+)$/);
    if (method === 'DELETE' && vehicleMatch) {
      const [vehicles, claims] = await Promise.all([fleet(), fleetClaims()]);
      if ([...claims.values()].includes(vehicleMatch[1])) {
        throw new HttpError(409, 'Vozidlo používá řidič. Nejprve ho musí uvolnit.');
      }
      if (!store.planFleet(vehicles.filter(({ id }) => id !== vehicleMatch[1]), claims, clock())) {
        throw new HttpError(409, 'Bez vozidla by nebyly pokryté schválené směny.');
      }
      return true;
    }
    if (!employeeMatch || !['PUT', 'DELETE'].includes(method)) return false;
    const driver = (await activeDrivers()).find(({ id }) => id === employeeMatch[1]);
    if (!driver) return false;
    const assigned = shifts.filter((shift) => shift.driver === driver.username);
    if (method === 'DELETE' && assigned.length) {
      throw new HttpError(409, 'Zaměstnanec má budoucí směny. Nejprve je vyřešte v kalendáři.');
    }
    const ids = body?.vehicleIds ?? (typeof body?.vehicleId === 'string' ? [body.vehicleId].filter(Boolean) : undefined);
    if (method !== 'DELETE' && ids === undefined) return false;
    const vehicles = await fleet();
    if (method !== 'DELETE') {
      if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string' || !vehicles.some((vehicle) => vehicle.id === id))) {
        throw new HttpError(400, 'Vyberte platná vozidla.');
      }
      const removed = vehicles.filter(({ drivers }) => drivers.some(({ username }) => username === driver.username))
        .some(({ id }) => !ids.includes(id));
      if (!removed) return false;
    }
    const claims = await fleetClaims();
    const current = claims.get(driver.username);
    if (current && (method === 'DELETE' || !Array.isArray(ids) || !ids.includes(current))) {
      throw new HttpError(409, 'Řidič musí nejprve uvolnit své aktuální vozidlo.');
    }
    if (method === 'DELETE') return false;
    if (assigned.every(({ vehicleId }) => vehicleId && ids.includes(vehicleId))) return false;
    const next = vehicles.map((vehicle) => ({
      ...vehicle,
      drivers: [
        ...vehicle.drivers.filter(({ username }) => username !== driver.username),
        ...(ids.includes(vehicle.id) ? [{ username: driver.username, name: driver.name }] : []),
      ],
    }));
    const before = store.planFleetParts(vehicles, claims, clock());
    const after = store.planFleetParts(next, claims, clock());
    const assignedKeys = new Set(assigned.map(({ id }) => `shift:${id}`));
    if (after.unresolved.some((key) => !before.unresolved.includes(key) || assignedKeys.has(key) || key === `claim:${driver.username}`)) {
      throw new HttpError(409, 'Změnou by nebyly pokryté schválené směny. Zkontrolujte povolená a provozuschopná auta všech řidičů se souběžnou směnou.');
    }
    return { ignored: before.unresolved };
  }
  async function notifyBooking(id) {
    if (!smsSender) return {};
    const { warning } = await reservationSms.notifyNewBooking(store.booking(id));
    return warning ? { smsWarning: warning } : {};
  }
  async function notifyShift(name, description) {
    const { warning } = await reservationSms.notifyShiftChange(name, description);
    return warning ? { smsWarning: warning } : {};
  }
  function driverPriority(drivers, order) {
    const positions = new Map(order.map((username, index) => [username, index]));
    return {
      configured: order.length > 0,
      drivers: drivers.map(({ username, name }) => ({ username, name })).sort((a, b) =>
        (positions.get(a.username) ?? order.length) - (positions.get(b.username) ?? order.length)
        || (a.username < b.username ? -1 : a.username > b.username ? 1 : 0)),
    };
  }
  const integrationDigest = integrationKey ? codeHash(`Bearer ${integrationKey}`) : null;
  const allowedHosts = new Map((publicUrl ? [publicUrl, ...aliases] : []).map((url) => [url.host, url.origin]));
  const stopSmsScheduler = reservationSms.start();
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; frame-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      const [path, query] = req.url.split('?', 2);
      if (path === '/sprava-tymu') {
        res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://api.mapy.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
      }
      // Render can use a different Host header for internal probes.
      if (req.method === 'GET' && path === '/healthz') return send(res, 200, { ok: true });

      const localHost = `${loopback}:${server.address().port}`;
      const origin = publicUrl ? allowedHosts.get(req.headers.host)
        : req.headers.host === localHost ? `http://${localHost}` : null;
      if (!origin || (req.headers.origin && req.headers.origin !== origin)) {
        throw new HttpError(403, 'Použijte oficiální adresu dispečinku.');
      }

      const asset = assets.get(path);
      if (req.method === 'GET' && asset) {
        res.writeHead(200, { 'Content-Type': asset.type });
        return res.end(asset.data);
      }

      const token = req.headers.cookie?.match(/(?:^|;\s*)taxi_session=([a-f0-9]+)(?:;|$)/)?.[1];
      const current = sessions.get(token);
      let user = current?.expires > Date.now() ? current.user : null;
      if (staff && user?.role === 'driver' && path !== '/api/logout' && path !== '/api/login' &&
          !path.startsWith('/api/integration/')) {
        const account = (await activeDrivers()).find(({ username }) => username === user.username);
        if (!account || account.version !== current.staffVersion) {
          sessions.delete(token);
          user = null;
        }
      }
      const now = new Date().toISOString();
      const route = `${req.method} ${path}`;
      if (store.fleetSyncPending() && [
        'POST /api/integration/availability', 'POST /api/integration/bookings',
        'POST /api/integration/web-bookings', 'POST /api/bookings', 'POST /api/phone-bookings',
        'PUT /api/booking-driver', 'PUT /api/booking-details',
      ].includes(route)) await withFleetLock(async () => {});
      if (user && !path.startsWith('/api/integration/')) store.expireHolds(clock());
      if (staff?.matches(req.method, path)) {
        requireRole(user, 'owner');
        const hasBody = Boolean(req.headers['content-type'] || Number(req.headers['content-length']) || req.headers['transfer-encoding']);
        const body = hasBody && ['POST', 'PUT'].includes(req.method) ? await readJson(req) : undefined;
        const upstream = path.startsWith('/api/maps/tiles/') || (req.method === 'POST' && path.endsWith('/logout'))
          ? await staff.request(req.method, path, body, query) : await withFleetLock(async () => {
          const needsSync = await guardStaffMutation(req.method, path, body);
          if (!needsSync) return staff.request(req.method, path, body, query);
          store.beginFleetSync(needsSync.ignored ?? null);
          try {
            const result = await staff.request(req.method, path, body, query);
            await reconcileFleet();
            return result;
          } catch (error) {
            try { await reconcileFleet(); } catch (recoveryError) {
              console.error('Obnovení evidence vozidel selhalo:', recoveryError);
            }
            throw error;
          }
        });
        const type = upstream.headers.get('content-type')?.split(';')[0];
        const types = path.startsWith('/api/maps/tiles/') ? ['image/png', 'image/jpeg', 'image/webp']
          : path === '/sprava-tymu' ? ['text/html']
          : path.endsWith('.js') ? ['text/javascript', 'application/javascript']
          : path.endsWith('.css') ? ['text/css']
          : path.endsWith('/pdf') ? ['application/pdf']
          : path.endsWith('/zip') ? ['application/zip'] : ['application/json'];
        if (!types.includes(type) && !(!upstream.ok && type === 'application/json')
            && upstream.status !== 204) throw new HttpError(502, 'Hlavní aplikace nevrátila očekávanou odpověď.');
        const content = path === '/sprava-tymu' && upstream.ok
          ? brandStaffPage(await upstream.text()) : Buffer.from(await upstream.arrayBuffer());
        const disposition = upstream.headers.get('content-disposition');
        const headers = { 'Content-Type': type?.startsWith('image/') || type === 'application/pdf' || type === 'application/zip'
          ? type : `${type ?? 'application/json'}; charset=utf-8` };
        if (path.startsWith('/api/dispatch-staff/financial/') || path.startsWith('/api/dispatch-staff/eet/')) {
          headers['Cache-Control'] = 'private, no-store';
        }
        if (upstream.ok && disposition && /^(inline|attachment); filename="[A-Za-z0-9_.-]+"$/.test(disposition)) {
          headers['Content-Disposition'] = disposition;
        }
        res.writeHead(upstream.status, headers);
        return res.end(content);
      }

      switch (route) {
        case 'GET /api/financial-summary': {
          requireRole(user, 'owner');
          if (!staff) throw new HttpError(503, 'Finanční přehled není propojen s hlavní aplikací.');
          let upstream;
          try {
            upstream = await staff.request('GET', '/api/dispatch-staff/financial/summary');
          } catch (error) {
            console.error('Načtení finančního souhrnu z hlavní aplikace selhalo:', error);
            throw new HttpError(502, 'Finanční přehled z hlavní aplikace není dostupný.');
          }
          let summary;
          try { summary = await upstream.json(); } catch (error) {
            console.error('Finanční souhrn z hlavní aplikace není platný JSON:', error);
            throw new HttpError(502, 'Finanční přehled z hlavní aplikace má neplatný formát.');
          }
          if (!upstream.ok) throw new HttpError(upstream.status >= 500 ? 502 : upstream.status,
            typeof summary?.error === 'string' ? summary.error : 'Finanční přehled se nepodařilo načíst.');
          const amounts = [
            summary?.rides?.count, summary?.rides?.revenueCzk, summary?.rides?.cashCzk,
            summary?.rides?.cardCzk, summary?.rides?.walletCzk,
            summary?.wallets?.accounts, summary?.wallets?.positiveAccounts,
            summary?.wallets?.balanceCzk, summary?.wallets?.reservedCzk,
            summary?.wallets?.rideReservedCzk, summary?.wallets?.refundReservedCzk,
            summary?.wallets?.availableCzk, summary?.topups?.count, summary?.topups?.paidCzk,
            summary?.topups?.pendingCount, summary?.topups?.failedCount, summary?.topups?.bonusCzk,
            summary?.topups?.refundedCzk, summary?.topups?.netReceivedCzk,
            summary?.vouchers?.soldCount, summary?.vouchers?.paidCzk,
            summary?.vouchers?.bonusCzk, summary?.vouchers?.valueCzk, summary?.vouchers?.outstandingCount,
            summary?.vouchers?.outstandingCzk, summary?.vouchers?.redeemedCount, summary?.vouchers?.invalidCount,
            summary?.vouchers?.cancelledCount, summary?.vouchers?.refundedCount, summary?.vouchers?.pendingCount,
            summary?.discounts?.count, summary?.discounts?.amountCzk,
            summary?.rideCredit?.amountCzk, summary?.refunds?.count, summary?.refunds?.amountCzk,
            summary?.refunds?.pendingCount, summary?.refunds?.pendingCzk,
          ];
          if (!amounts.every(Number.isSafeInteger) || typeof summary.generatedAt !== 'string'
              || !Number.isFinite(Date.parse(summary.generatedAt)) || !summary.wallets.balances
              || typeof summary.wallets.balances !== 'object'
              || !Object.values(summary.wallets.balances).every(Number.isSafeInteger)) {
            throw new HttpError(502, 'Finanční přehled z hlavní aplikace má neplatný formát.');
          }
          return send(res, 200, summary);
        }
        case 'GET /api/driver-planning': {
          if (!user || !['owner', 'driver'].includes(user.role)) throw new HttpError(401, 'Nejprve se přihlaste.');
          const settings = new Map(store.planning().map((entry) => [entry.driver, entry]));
          const drivers = user.role === 'owner' ? await activeDrivers() : [{ username: user.username, name: user.name }];
          return send(res, 200, { bases: dispatchBases, drivers: drivers.map(({ id, username, name }) => ({
            ...(user.role === 'owner' && id ? { employeeId: id } : {}),
            username, name, baseId: settings.get(username)?.baseId ?? null, areas: settings.get(username)?.areas ?? [],
          })) });
        }
        case 'PUT /api/driver-planning': {
          if (!user || !['owner', 'driver'].includes(user.role)) throw new HttpError(401, 'Nejprve se přihlaste.');
          const body = await readJson(req);
          const driver = user.role === 'owner' ? text(body.driver, 'Řidič', 48) : user.username;
          if (user.role === 'driver' && (body.areas !== undefined || (body.driver !== undefined && body.driver !== driver))) {
            throw new HttpError(403, 'Oblasti přiděluje pouze majitel.');
          }
          if (!(await activeDrivers()).some(({ username }) => username === driver)) throw new HttpError(400, 'Vyberte platného řidiče.');
          const base = baseId(body.baseId);
          if (user.role === 'owner' && body.areas !== undefined) {
            if (!Array.isArray(body.areas) || body.areas.length > dispatchBases.length
                || new Set(body.areas).size !== body.areas.length) throw new HttpError(400, 'Vyberte povolené oblasti.');
            store.setPlanning(driver, base, body.areas.map(baseId));
          } else store.setBase(driver, base);
          return send(res, 204);
        }
        case 'PUT /api/driver-areas': {
          requireRole(user, 'owner');
          if (!staff) throw new HttpError(503, 'Správa zaměstnanců není propojena s hlavní aplikací.');
          const body = await readJson(req);
          const employeeId = text(body.employeeId, 'Zaměstnanec', 80);
          const driver = (await activeDrivers()).find(({ id }) => id === employeeId);
          if (!driver) throw new HttpError(400, 'Vyberte platného zaměstnance.');
          if (!Array.isArray(body.areas) || body.areas.length > dispatchBases.length
              || new Set(body.areas).size !== body.areas.length) throw new HttpError(400, 'Vyberte povolené oblasti.');
          store.setAreas(driver.username, body.areas.map(baseId));
          return send(res, 204);
        }
        case 'POST /api/phone-route-plan': {
          if (!user || !['owner', 'driver'].includes(user.role)) throw new HttpError(401, 'Nejprve se přihlaste.');
          if (!staff) throw new HttpError(503, 'Výpočet trasy vyžaduje propojení s hlavní aplikací.');
          const body = await readJson(req);
          const driver = user.role === 'owner' ? text(body.driver, 'Řidič', 48) : user.username;
          if (user.role === 'driver' && body.driver !== undefined && body.driver !== driver) throw new HttpError(403, 'Můžete plánovat jen vlastní jízdu.');
          if (!(await activeDrivers()).some(({ username }) => username === driver)) throw new HttpError(400, 'Vyberte platného řidiče.');
          const profile = store.planning().find((entry) => entry.driver === driver);
          if (!profile?.baseId) throw new HttpError(409, 'Nejprve řidiči nastavte jeho výchozí základnu.');
          const pickupAt = timestamp(body.pickupAt, 'Vyzvednutí');
          if (pickupAt <= clock()) throw new HttpError(400, 'Vyzvednutí musí být v budoucnosti.');
          const coords = (value) => value && Number.isFinite(value.lat) && Number.isFinite(value.lon)
            && Math.abs(value.lat) <= 90 && Math.abs(value.lon) <= 180;
          if (!coords(body.pickupCoords) || !coords(body.destinationCoords)) throw new HttpError(400, 'Vyberte obě adresy z nabídky Mapy.com.');
          if (!Number.isSafeInteger(body.reserveMinutes) || body.reserveMinutes < 0 || body.reserveMinutes > 180) {
            throw new HttpError(400, 'Rezerva musí být 0 až 180 celých minut.');
          }
          const upstream = await staff.request('POST', '/api/dispatch-staff/route-plan', {
            pickupCoords: body.pickupCoords, destinationCoords: body.destinationCoords,
            pickupAt, baseId: profile.baseId, reserveMinutes: body.reserveMinutes,
          });
          const result = await upstream.json();
          if (!upstream.ok) throw new HttpError(upstream.status >= 500 ? 502 : upstream.status,
            typeof result?.error === 'string' ? result.error : 'Výpočet trasy není dostupný.');
          timestamp(result.busyFrom, 'Výjezd');
          timestamp(result.endAt, 'Návrat');
          if (user.role === 'driver' && !profile.areas.includes(result.areaId)) {
            throw new HttpError(403, 'Tato trasa je mimo vaše povolené oblasti. Obraťte se na majitele.');
          }
          return send(res, 200, result);
        }
        case 'GET /api/places/suggest': {
          const search = new URLSearchParams(query).get('query')?.trim() ?? '';
          if (search.length < 3 || search.length > 150) {
            throw new HttpError(400, 'Zadejte 3 až 150 znaků adresy nebo názvu místa.');
          }
          if (!staff) throw new HttpError(503, 'Našeptávání Mapy.com vyžaduje propojení s hlavní aplikací.');
          const upstream = await staff.request('GET', path, undefined, new URLSearchParams({ query: search }).toString());
          if (!upstream.ok) throw new HttpError(502, 'Vyhledávání přes Mapy.com teď není dostupné. Adresu můžete zadat ručně.');
          const result = await upstream.json();
          if (!Array.isArray(result?.items)) throw new HttpError(502, 'Vyhledávání přes Mapy.com vrátilo neplatné výsledky.');
          return send(res, 200, { items: result.items });
        }
        case 'GET /api/session':
          return send(res, 200, { user, managedStaff: Boolean(staff) });
        case 'GET /api/driver-revenues': {
          requireRole(user, 'driver');
          if (!staff) throw new HttpError(503, 'Řidičský přehled tržeb vyžaduje propojení s hlavní aplikací.');
          const params = new URLSearchParams(query);
          params.set('driver', user.username);
          const upstream = await staff.request('GET', '/api/dispatch-staff/financial/driver-revenues', undefined, params.toString());
          if (!upstream.ok) {
            const body = await upstream.json();
            throw new HttpError(upstream.status >= 500 ? 502 : upstream.status, body.error || 'Přehled tržeb se nepodařilo načíst.');
          }
          return send(res, 200, await upstream.json());
        }
        case 'GET /api/driver-revenues/pdf': {
          requireRole(user, 'driver');
          if (!staff) throw new HttpError(503, 'PDF tržeb vyžaduje propojení s hlavní aplikací.');
          const params = new URLSearchParams(query);
          params.set('driver', user.username);
          const upstream = await staff.request('GET', '/api/dispatch-staff/financial/driver-revenues/pdf', undefined, params.toString());
          if (!upstream.ok) throw new HttpError(upstream.status >= 500 ? 502 : upstream.status, 'PDF tržeb se nepodařilo vytvořit.');
          res.writeHead(upstream.status, {
            'Content-Type': 'application/pdf',
            'Cache-Control': 'private, no-store',
            'Content-Disposition': upstream.headers.get('content-disposition') || 'attachment; filename="trzby-ridice.pdf"',
          });
          return res.end(Buffer.from(await upstream.arrayBuffer()));
        }
        case 'POST /api/login': {
          const { username, code } = await readJson(req);
          const legacyAccount = accounts.get(username);
          const driver = !staff && typeof username === 'string' && !legacyAccount ? store.driver(username) : null;
          let account = legacyAccount ?? (driver && { ...driver, role: 'driver' });
          const digest = legacyAccount ? codeHash(legacyAccount.code) : driver && Buffer.from(driver.digest, 'hex');
          let identity = username;
          let staffVersion;
          if (staff && account?.role !== 'owner') {
            const upstream = await staff.request('POST', '/api/dispatch-staff/login', { username, password: code });
            if (!upstream.ok) {
              const { error } = await upstream.json();
              throw new HttpError([401, 403, 429].includes(upstream.status) ? upstream.status : 502, error);
            }
            const authenticated = await upstream.json();
            identity = authenticated.username;
            staffVersion = authenticated.version;
            account = { name: authenticated.name, role: 'driver' };
          } else if (!account || typeof code !== 'string' || !timingSafeEqual(digest, codeHash(code))) {
            throw new HttpError(401, 'Nesprávné uživatelské jméno nebo kód.');
          }
          for (const [key, session] of sessions) {
            if (session.expires <= Date.now() || key === token) sessions.delete(key);
          }
          const id = randomBytes(32).toString('hex');
          const user = { username: identity, name: account.name, role: account.role };
          sessions.set(id, { user, staffVersion, expires: Date.now() + sessionSeconds * 1000 });
          return send(res, 200, { user, managedStaff: Boolean(staff) }, { 'Set-Cookie': sessionCookie(id, sessionSeconds, publicUrl !== null) });
        }
        case 'POST /api/logout':
          await readJson(req);
          sessions.delete(token);
          return send(res, 204, null, { 'Set-Cookie': sessionCookie('', 0, publicUrl !== null) });
        case 'GET /api/availability': {
          if (publicUrl || integrationDigest) return send(res, 200, { slots: [], appOnly: true });
          const day = bookingDay(new URLSearchParams(query).get('date'), now);
          const slots = slotsOn(day).filter((at) => at > now && store.available(at, addMinutes(at, duration), legacyDrivers));
          return send(res, 200, { date: day, slots });
        }
        case 'POST /api/integration/due':
        case 'POST /api/integration/confirm-reservation':
        case 'POST /api/integration/reservation-payment':
        case 'POST /api/integration/customer-reservations':
        case 'POST /api/integration/driver-areas':
        case 'POST /api/integration/vehicle-claim':
        case 'POST /api/integration/vehicle-status':
        case 'POST /api/integration/availability':
        case 'POST /api/integration/web-bookings':
        case 'POST /api/integration/bookings': {
          if (!integrationDigest || !timingSafeEqual(integrationDigest, codeHash(req.headers.authorization ?? ''))) {
            throw new HttpError(403, 'Propojení s rezervační aplikací není povolené.');
          }
          const body = await readJson(req);
          const currentTime = clock();
          store.expireHolds(currentTime);
          if (path.endsWith('/vehicle-status')) {
            if (!Array.isArray(body.vehicleIds) || body.vehicleIds.length > 100 ||
                body.vehicleIds.some((id) => typeof id !== 'string' || id.length < 1 || id.length > 80)) {
              throw new HttpError(400, 'Neplatný seznam vozidel.');
            }
            return send(res, 200, { unavailable: body.vehicleIds.filter((id) => store.vehicleUnavailable(id)) });
          }
          if (path.endsWith('/driver-areas')) {
            const allowed = JSON.parse(driverList(body.drivers));
            return send(res, 200, { drivers: store.planning().filter(({ driver }) => allowed.includes(driver))
              .map(({ driver, areas }) => ({ driver, areas })) });
          }
          if (path.endsWith('/vehicle-claim')) {
            if (!staff) throw new HttpError(503, 'Společná evidence vozidel není dostupná.');
            const username = text(body.driver, 'Řidič', 48);
            if (body.vehicleId !== null && (typeof body.vehicleId !== 'string' || !body.vehicleId)) {
              throw new HttpError(400, 'Vyberte platné vozidlo.');
            }
            if (body.releaseIfSignedOut !== undefined && (body.releaseIfSignedOut !== true || body.vehicleId !== null)) {
              throw new HttpError(400, 'Neplatný požadavek na uvolnění vozidla.');
            }
            return await withFleetLock(async () => {
              const [drivers, vehicles, claims] = await Promise.all([activeDrivers(), fleet(), fleetClaims()]);
              const driver = drivers.find(({ username: name }) => name === username);
              if (!driver?.id) throw new HttpError(403, 'Řidič není propojen s dispečinkem.');
              if (body.vehicleId !== null) {
                const vehicle = vehicles.find(({ id }) => id === body.vehicleId);
                if (!vehicle || vehicle.unavailable || !vehicle.drivers.some(({ username: name }) => name === username)) {
                  throw new HttpError(409, 'Vozidlo není provozuschopné nebo vám není povoleno.');
                }
                if ([...claims].some(([name, id]) => name !== username && id === body.vehicleId)) {
                  throw new HttpError(409, 'Vozidlo právě používá jiný řidič.');
                }
              }
              claims.set(username, body.vehicleId);
              const plan = store.planFleet(vehicles, claims, clock());
              if (!plan && body.vehicleId !== null) throw new HttpError(409, 'Vozidlo nelze změnit, protože by nebyly pokryté schválené směny.');
              store.beginFleetSync();
              try {
                const result = await staff.request('PUT', '/api/dispatch-staff/vehicle-claims', {
                  driverId: driver.id, vehicleId: body.vehicleId,
                  ...(body.releaseIfSignedOut && { releaseIfSignedOut: true }),
                });
                const data = await result.json();
                if (!result.ok) throw new HttpError(result.status === 409 ? 409 : 502,
                  result.status === 409 && typeof data.error === 'string' ? data.error : 'Výběr vozidla se nepodařilo uložit.');
                store.finishFleetSync(plan ?? new Map());
                return send(res, 200, { status: data.status });
              } catch (error) {
                try { await reconcileFleet(); } catch (recoveryError) {
                  console.error('Obnovení evidence vozidel selhalo:', recoveryError);
                }
                throw error;
              }
            });
          }
          const phone = body.phone;
          const demo = phone === demoPhone;
          const checkPhone = () => {
            if (typeof phone !== 'string' || !/^\d{7,15}$/.test(phone)) throw new HttpError(400, 'Neplatný telefon.');
          };
          if (path.endsWith('/confirm-reservation')) {
            checkPhone();
            const result = store.confirmBooking({
              phone, driver: text(body.driver, 'Řidič', 48), now: currentTime,
              requestId: text(body.requestId, 'Identifikátor rezervace', 64),
              demoVersion: Number.isSafeInteger(body.demoVersion) ? body.demoVersion : null,
            });
            if (!result) throw new HttpError(409, 'Tato plánovaná rezervace už není dostupná.');
            return send(res, 200, result);
          }
          if (path.endsWith('/customer-reservations')) {
            checkPhone();
            return send(res, 200, {
              reservations: store.customerReservations(phone, currentTime, body.demoVersion),
              ...(demo && body.demoVersion !== undefined && { blocked: store.demoBlock(phone, body.demoVersion) }),
            });
          }
          if (path.endsWith('/reservation-payment')) {
            checkPhone();
            const requestId = text(body.requestId, 'Identifikátor rezervace', 64);
            const result = store.changePayment(requestId, phone, ({ payment, busyFrom, driver, endAt, cancelledAt, cancelledByOwner, priceCzk, pickupAt }) => {
              const now = currentTime;
              const amountValid = Number.isSafeInteger(body.amountCzk) && body.amountCzk >= 0;
              const orderValid = typeof body.orderNumber === 'string' && /^\d{1,15}$/.test(body.orderNumber);
              if (!demo && body.action === 'prepare-card' && orderValid && amountValid && body.amountCzk > 0
                  && !cancelledAt && now < busyFrom && ['held', 'unpaid'].includes(payment.state)) {
                if (payment.orderNumber) return payment.orderNumber === body.orderNumber ? payment : null;
                const early = payment.mode === 'card-now' || now < addMinutes(pickupAt, -120);
                if (early !== body.early || (early && body.amountCzk !== priceCzk)) return null;
                return { ...payment, orderNumber: body.orderNumber, checkoutAmountCzk: body.amountCzk, early };
              }
              if (!demo && body.action === 'settle-card' && orderValid && payment.orderNumber === body.orderNumber
                  && body.amountCzk === payment.checkoutAmountCzk) {
                if (['paid', 'late-paid'].includes(payment.state)) return payment;
                if (!cancelledAt && now < busyFrom && ['held', 'unpaid'].includes(payment.state)) {
                  return { ...payment, state: 'paid', amountCzk: body.amountCzk };
                }
                return { ...payment, state: cancelledByOwner || payment.state === 'expired' ? 'late-paid' : payment.state,
                  latePayment: true, ...(cancelledAt && { cancelledAt }) };
              }
              if (cancelledAt || now >= endAt || payment.demoVersion !== body.demoVersion) return null;
              if (body.action === 'lock-cash' && driver === body.driver && now >= busyFrom && payment.state === 'cash'
                  && Number.isSafeInteger(body.amountCzk) && body.amountCzk >= 0) {
                return payment.amountCzk === undefined ? { ...payment, amountCzk: body.amountCzk } : payment;
              }
              if (payment.state !== 'unpaid') return null;
              if (demo && body.action === 'pay' && now < busyFrom && payment.demoVersion === body.demoVersion
                  && Number.isSafeInteger(body.amountCzk) && body.amountCzk >= 0) {
                return { ...payment, state: 'paid', amountCzk: body.amountCzk, early: Boolean(body.early) };
              }
              if (driver === body.driver && payment.demoVersion === body.demoVersion
                  && now >= busyFrom && payment.mode === 'card-later') {
                if (body.action === 'cash-agreed' && Number.isSafeInteger(body.amountCzk) && body.amountCzk >= 0) {
                  return { ...payment, state: 'cash-agreed', amountCzk: body.amountCzk };
                }
                if (body.action === 'no-answer') return { ...payment, state: 'no-answer', cancelledAt: now };
              }
              return null;
            });
            if (!result) throw new HttpError(409, 'Platbu nebo rezervaci už nelze změnit. Obnovte přehled.');
            return send(res, 200, { payment: result });
          }
          if (path.endsWith('/due')) {
            return send(res, 200, { bookings: store.dueBookings(text(body.driver, 'Řidič', 48), clock()) });
          }
          const allowed = driverList(body.drivers);
          const planning = routePlans(body);
          if (path.endsWith('/web-bookings')) {
            checkPhone();
            if (demo || !planning) throw new HttpError(400, 'Neplatný výpočet webové rezervace.');
            const requestId = text(body.requestId, 'Identifikátor rezervace', 64);
            const pickupAt = timestamp(body.pickupAt, 'Vyzvednutí');
            const previous = store.previous(requestId);
            if (previous) {
              if (previous.phone !== phone || previous.pickupAt !== pickupAt) {
                throw new HttpError(409, 'Pro tento požadavek už existuje jiná rezervace.');
              }
              return send(res, 200, { id: previous.id, pickupAt });
            }
            bookingDay(localDay(pickupAt), currentTime);
            if (!pickupAt.endsWith(':00.000Z') || pickupAt < addMinutes(currentTime, 120)) {
              throw new HttpError(400, 'Rezervujte alespoň 120 minut předem, na celé minuty.');
            }
            const email = text(body.email, 'E-mail', 254);
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new HttpError(400, 'Zadejte platný e-mail.');
            const data = { pickupAt, phone, customer: text(body.customer, 'Jméno', 100),
              pickup: text(body.pickup, 'Místo vyzvednutí', 200), destination: text(body.destination, 'Cíl', 200) };
            const result = store.bookPlanned(data, planning.at(pickupAt), planning.area, allowed, currentTime,
              null, requestId, null, null, 'web',
              `E-mail: ${email} · Cena podle taxametru, případně individuálně dohodnutá telefonicky.`);
            if (!result) throw new HttpError(409, 'Na tento čas už není volný řidič.');
            return send(res, 201, { id: result.id, pickupAt, ...await notifyBooking(result.id) });
          }
          const approach = routeMinutes(body.approachMinutes, 0);
          const ride = routeMinutes(body.rideMinutes, 1);
          const returnMinutes = routeMinutes(body.returnMinutes, 0);
          const start = (at) => addMinutes(at, -approach);
          const end = (at) => addMinutes(at, ride + returnMinutes);
          const earliestPickup = addMinutes(currentTime, 120);
          if (path.endsWith('/availability')) {
            const date = bookingDay(body.date, currentTime);
            const { time } = body;
            if (time !== undefined && (typeof time !== 'string' || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))) {
              throw new HttpError(400, 'Zadejte platný čas vyzvednutí ve formátu HH:MM.');
            }
            const candidates = time === undefined ? slotsOn(date) : pragueInstants(`${date}T${time}`);
            if (!candidates.length) throw new HttpError(422, 'Tento čas kvůli změně času v daný den neexistuje.');
            const eligibleTimes = candidates.filter((at) => at >= earliestPickup);
            return send(res, 200, { time, slots: eligibleTimes.filter((at) =>
              planning
                ? store.availablePlanned(planning.at(at), planning.area, allowed, currentTime, demo ? 'app-demo' : 'app')
                : start(at) > currentTime && store.available(start(at), end(at), legacyDrivers, allowed, demo ? 'app-demo' : 'app')),
              ...(!eligibleTimes.length && { tooSoon: true }),
            });
          }
          checkPhone();
          const requestId = text(body.requestId, 'Identifikátor rezervace', 64);
          const pickupAt = timestamp(body.pickupAt, 'Vyzvednutí');
          if (!pickupAt.endsWith(':00.000Z')) throw new HttpError(400, 'Zadejte čas vyzvednutí na celé minuty.');
          const existingResult = () => {
            const previous = store.previous(requestId);
            if (!previous) return null;
            if (previous.pickupAt !== pickupAt || previous.phone !== phone
                || previous.paymentMode !== (body.payment?.mode ?? null)) throw new HttpError(409, 'Pro tuto nabídku už byla vytvořena jiná rezervace.');
            return { id: previous.id, ...(previous.baseId && {
              baseId: previous.baseId, busyFrom: previous.busyFrom, endAt: previous.endAt, dropoffAt: previous.dropoffAt,
            }) };
          };
          const existing = existingResult();
          if (existing) return send(res, 200, existing);
          bookingDay(localDay(pickupAt), currentTime);
          if (pickupAt < earliestPickup) return send(res, 409, {
            code: 'PICKUP_TOO_SOON', error: 'Plánovanou jízdu lze objednat nejdříve za 120 minut. Pro dřívější čas použijte běžnou objednávku.',
          });
          if (!planning && start(pickupAt) <= currentTime) {
            throw new HttpError(409, 'Termín už není dostupný.');
          }
          if (!Number.isSafeInteger(body.priceCzk) || body.priceCzk < 0) throw new HttpError(400, 'Neplatná cena.');
          let payment = null;
          if (body.payment !== undefined || !demo) {
            const { mode, demoVersion } = body.payment ?? {};
            if (!['card-now', 'card-later', 'cash'].includes(mode) || (demo ? !Number.isSafeInteger(demoVersion) : demoVersion !== undefined)
                || !Number.isSafeInteger(body.appRide?.billableMeters) || body.appRide.billableMeters < 0) {
              throw new HttpError(400, 'Neplatné údaje plánované platby.');
            }
            if (demo && store.demoBlock(phone, demoVersion)) throw new HttpError(409, 'Testovací účet je zablokován.');
            payment = { mode, demoVersion, state: mode === 'card-now' ? (demo ? 'paid' : 'held') : mode === 'cash' ? 'cash' : 'unpaid',
              ...(mode === 'card-now' && (demo ? { amountCzk: body.priceCzk, early: true } :
                { holdUntil: planning ? addMinutes(currentTime, 15) : [addMinutes(currentTime, 15), start(pickupAt)].sort()[0] })) };
          }
          const data = {
            pickupAt, customer: text(body.customer, 'Jméno', 100), phone,
            pickup: text(body.pickup, 'Místo vyzvednutí', 200), destination: text(body.destination, 'Cíl', 200),
          };
          const result = planning
            ? store.bookPlanned(data, planning.at(pickupAt), planning.area, allowed, currentTime, body.priceCzk,
              requestId, appRidePayload(body.appRide, demo), payment, demo ? 'app-demo' : 'app')
            : store.book(data, start(pickupAt), end(pickupAt), currentTime, legacyDrivers,
            body.priceCzk, requestId, addMinutes(pickupAt, ride),
            { allowed, source: demo ? 'app-demo' : 'app', appPayload: appRidePayload(body.appRide, demo), payment });
          if (result) return send(res, 201, { ...result, ...await notifyBooking(result.id) });
          const retry = existingResult();
          if (retry) return send(res, 200, retry);
          throw new HttpError(409, 'Na tento čas už není volný řidič.');
        }
        case 'POST /api/bookings': {
          if (publicUrl || integrationDigest) throw new HttpError(403, 'Veřejné rezervace zatím nejsou dostupné.');
          const body = await readJson(req);
          const data = {
            customer: text(body.customer, 'Jméno', 100),
            phone: text(body.phone, 'Telefon', 25),
            pickup: text(body.pickup, 'Místo vyzvednutí', 200),
            destination: text(body.destination, 'Cíl', 200),
            pickupAt: timestamp(body.pickupAt, 'Čas vyzvednutí'),
          };
          if (!/^\+?[\d ()-]+$/.test(data.phone) || !/^\d{7,15}$/.test(data.phone.replace(/\D/g, ''))) {
            throw new HttpError(400, 'Zadejte platné telefonní číslo (7 až 15 číslic).');
          }
          const submittedAt = new Date().toISOString();
          if (data.pickupAt <= submittedAt) {
            throw new HttpError(400, 'Čas vyzvednutí musí být v budoucnosti.');
          }
          const day = bookingDay(localDay(data.pickupAt), submittedAt);
          if (!slotsOn(day).includes(data.pickupAt)) {
            throw new HttpError(400, 'Vyberte čas z rezervačního kalendáře.');
          }
          const reservation = store.book(data, data.pickupAt, addMinutes(data.pickupAt, duration), submittedAt, legacyDrivers);
          if (!reservation) throw new HttpError(409, 'Na tento čas už není volný řidič. Vyberte jiný termín.');
          return send(res, 201, { ...reservation, ...await notifyBooking(reservation.id) });
        }
        case 'GET /api/bookings': {
          requireRole(user, 'owner');
          const names = new Map([...allDrivers(), ...await activeDrivers()].map(({ username, name }) => [username, name]));
          return send(res, 200, store.bookings().map((booking) => ({
            ...booking,
            driverName: names.get(booking.driver) ?? booking.driver,
          })));
        }
        case 'POST /api/cancel-booking': {
          requireRole(user, 'owner');
          const { id } = await readJson(req);
          if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Vyberte platnou rezervaci.');
          const before = store.booking(id);
          const status = store.cancelBooking(id, clock);
          if (status === 'missing') throw new HttpError(404, 'Rezervace nebyla nalezena.');
          if (status === 'closed') throw new HttpError(409, 'Odebrat lze jen nezrušenou rezervaci před začátkem obsazení.');
          const { warning } = status === 'cancelled' && smsSender
            ? await reservationSms.notifyBookingChange(before, null) : { warning: null };
          return send(res, 200, { cancelled: true, ...(warning && { smsWarning: warning }) });
        }
        case 'PUT /api/booking-details': {
          if (!user || !['owner', 'driver'].includes(user.role)) throw new HttpError(401, 'Nejprve se přihlaste.');
          const body = await readJson(req);
          if (!Number.isSafeInteger(body.id) || body.id < 1) throw new HttpError(400, 'Vyberte platnou rezervaci.');
          const before = store.booking(body.id);
          if (!before) throw new HttpError(404, 'Rezervace nebyla nalezena.');
          if (user.role === 'driver' && before.driver !== user.username) {
            throw new HttpError(403, 'Můžete upravit jen vlastní přidělenou rezervaci.');
          }
          const customer = text(body.customer, 'Jméno', 100);
          const phone = text(body.phone, 'Telefon', 25);
          if (!/^\+?[\d ()-]+$/.test(phone) || !/^\d{7,15}$/.test(phone.replace(/\D/g, ''))) {
            throw new HttpError(400, 'Zadejte platné telefonní číslo (7 až 15 číslic).');
          }
          let data = { customer, phone };
          if (before.source === 'phone') {
            const pickupAt = timestamp(body.pickupAt, 'Vyzvednutí');
            const busyFrom = timestamp(body.startAt, 'Začátek obsazení');
            const endAt = timestamp(body.endAt, 'Konec obsazení');
            const now = new Date().toISOString();
            if (busyFrom <= now || busyFrom > pickupAt || pickupAt >= endAt) {
              throw new HttpError(400, 'Začátek musí být v budoucnosti a nejpozději při vyzvednutí. Konec musí být po vyzvednutí.');
            }
            data = {
              ...data, pickup: text(body.pickup, 'Místo vyzvednutí', 200),
              destination: text(body.destination, 'Cíl', 200), pickupAt, busyFrom, endAt,
              note: body.note === '' ? '' : text(body.note, 'Poznámka', 400),
            };
          } else if (['pickup', 'destination', 'pickupAt', 'startAt', 'endAt', 'note'].some((key) => body[key] !== undefined)) {
            throw new HttpError(400, 'U této rezervace lze upravit jen jméno a telefon.');
          }
          const result = store.editBooking(body.id, data, user, clock);
          if (result.booking) return send(res, 200, result.booking);
          const errors = {
            missing: [404, 'Rezervace nebyla nalezena.'],
            forbidden: [403, 'Můžete upravit jen vlastní přidělenou rezervaci.'],
            closed: [409, 'Upravit lze jen aktivní rezervaci před začátkem obsazení.'],
            unavailable: [409, 'Upravená rezervace se nevejde do směny řidiče nebo koliduje s jinou rezervací.'],
          };
          const [status, error] = errors[result.status];
          throw new HttpError(status, error);
        }
        case 'POST /api/booking-delivered': {
          if (!user) throw new HttpError(401, 'Nejprve se přihlaste.');
          if (!['owner', 'driver'].includes(user.role)) throw new HttpError(403, 'K této části nemáte přístup.');
          const { id } = await readJson(req);
          if (!Number.isSafeInteger(id) || id < 1) throw new HttpError(400, 'Vyberte platnou rezervaci.');
          const result = store.markDelivered(id, user, clock);
          if (result.booking) {
            const { deliveredAt, deliveredBy, deliveredByName } = result.booking;
            return send(res, 200, { deliveredAt, deliveredBy, deliveredByName });
          }
          const errors = {
            missing: [404, 'Rezervace nebyla nalezena.'],
            forbidden: [403, 'Můžete označit jen vlastní přidělenou rezervaci.'],
            cancelled: [409, 'Zrušenou rezervaci nelze označit jako odvezenou.'],
            'not-started': [409, 'Rezervaci lze označit jako odvezenou až od času vyzvednutí.'],
          };
          const [status, error] = errors[result.status];
          throw new HttpError(status, error);
        }
        case 'PUT /api/booking-driver': {
          requireRole(user, 'owner');
          const { id, driver, expectedDriver } = await readJson(req);
          if (!Number.isSafeInteger(id) || id < 1 || typeof driver !== 'string'
              || (expectedDriver !== null && typeof expectedDriver !== 'string')) {
            throw new HttpError(400, 'Vyberte platnou rezervaci a řidiče.');
          }
          if (!(await activeDrivers()).some(({ username }) => username === driver)) {
            throw new HttpError(400, 'Vyberte platného řidiče.');
          }
          const before = store.booking(id);
          const { booking, status } = store.moveBooking(id, driver, expectedDriver, clock);
          if (booking) {
            const { warning } = smsSender
              ? await reservationSms.notifyBookingChange(before, booking) : { warning: null };
            return send(res, 200, { ...booking, ...(warning && { smsWarning: warning }) });
          }
          if (status === 'missing') throw new HttpError(404, 'Rezervace nebyla nalezena.');
          const errors = {
            closed: 'Rezervaci lze přesunout jen před začátkem obsazení a s určeným koncem.',
            changed: 'Přidělení se mezitím změnilo. Obnovte seznam rezervací.',
            same: 'Vyberte jiného řidiče.',
            unavailable: 'Vybraný řidič nemá směnu na celou dobu nebo už má jinou rezervaci.',
          };
          throw new HttpError(409, errors[status]);
        }
        case 'POST /api/phone-bookings': {
          if (!user || !['owner', 'driver'].includes(user.role)) throw new HttpError(401, 'Nejprve se přihlaste.');
          const body = await readJson(req);
          const driver = user.role === 'driver' ? user.username : text(body.driver, 'Řidič', 48);
          if (user.role === 'driver' && body.driver !== undefined && body.driver !== driver) {
            throw new HttpError(403, 'Rezervaci můžete zadat jen do vlastního kalendáře.');
          }
          if (!(await activeDrivers()).some(({ username }) => username === driver)) throw new HttpError(400, 'Vyberte platného řidiče.');
          const pickupAt = timestamp(body.pickupAt, 'Vyzvednutí');
          const start = timestamp(body.startAt, 'Začátek obsazení');
          const end = timestamp(body.endAt, 'Konec obsazení');
          const now = new Date().toISOString();
          if (start <= now || start > pickupAt || pickupAt >= end) {
            throw new HttpError(400, 'Začátek musí být v budoucnosti, nejpozději při vyzvednutí. Konec musí být po vyzvednutí.');
          }
          const data = {
            pickupAt, customer: text(body.customer, 'Jméno', 100),
            phone: text(body.phone, 'Telefon', 25), pickup: text(body.pickup, 'Místo vyzvednutí', 200),
            destination: text(body.destination, 'Cíl', 200),
          };
          const note = body.note === undefined || body.note === '' ? '' : text(body.note, 'Poznámka', 400);
          const pickupCoordinates = body.pickupCoordinates === undefined
            ? null : coordinatePair(body.pickupCoordinates, 'Místo vyzvednutí');
          const destinationCoordinates = body.destinationCoordinates === undefined
            ? null : coordinatePair(body.destinationCoordinates, 'Cíl');
          const planning = routePlans(body);
          const plans = planning?.at(pickupAt);
          const profile = planning && store.planning().find((entry) => entry.driver === driver);
          const homeBase = profile?.baseId;
          if (planning && user.role === 'driver' && !profile?.areas.includes(planning.area)) {
            throw new HttpError(403, 'Tato trasa je mimo vaše povolené oblasti. Obraťte se na majitele.');
          }
          const plan = plans?.find((entry) => entry.baseId === homeBase);
          if (planning && (!plan || plan.start !== start || plan.end !== end)) {
            throw new HttpError(409, 'Základna nebo výpočet se změnil. Obnovte návrh, případně zadejte blok ručně.');
          }
          const result = store.book(data, start, end, now, legacyDrivers, null, null, plan?.dropoff ?? null,
            { allowed: JSON.stringify([driver]), source: 'phone', note, baseId: homeBase || null, plans,
              pickupCoordinates, destinationCoordinates });
          if (!result) throw new HttpError(409, 'Řidič nemá směnu na celý zadaný čas nebo už má jinou rezervaci.');
          return send(res, 201, { ...result, ...await notifyBooking(result.id) });
        }
        case 'GET /api/drivers':
          requireRole(user, 'owner');
          return send(res, 200, (await activeDrivers()).map(({ username, name }) => ({ username, name })));
        case 'GET /api/driver-priority':
          requireRole(user, 'owner');
          return send(res, 200, driverPriority(await activeDrivers(), store.priorityOrder()));
        case 'PUT /api/driver-priority': {
          requireRole(user, 'owner');
          const { usernames } = await readJson(req);
          if (!Array.isArray(usernames) || !usernames.every((username) => typeof username === 'string')
              || new Set(usernames).size !== usernames.length) {
            throw new HttpError(400, 'Pořadí musí obsahovat každého řidiče právě jednou.');
          }
          const drivers = await activeDrivers();
          const submitted = new Set(usernames);
          if (drivers.length !== submitted.size || !drivers.every(({ username }) => submitted.has(username))) {
            throw new HttpError(409, 'Seznam řidičů se změnil. Obnovte stránku a nastavte pořadí znovu.');
          }
          store.setPriorityOrder(usernames);
          return send(res, 200, driverPriority(drivers, usernames));
        }
        case 'GET /api/driver-calendar-overview':
        case 'GET /api/owner-calendar-overview': {
          const owner = path === '/api/owner-calendar-overview';
          requireRole(user, owner ? 'owner' : 'driver');
          const { from, to } = periodBounds(query);
          const periodStart = dayBounds(from).start;
          const periodEnd = dayBounds(to).start;
          const overview = store.calendarOverview(from, to, periodStart, periodEnd, owner ? null : user.username);
          if (owner) overview.bookings = store.calendarBookings(periodStart, periodEnd);
          const drivers = owner ? await activeDrivers() : [{ username: user.username, name: user.name }];
          const names = new Map(drivers.map(({ username, name }) => [username, name]));
          for (const { driver } of [...overview.shifts, ...overview.daysOff, ...(overview.bookings ?? [])]) {
            if (driver && !names.has(driver)) names.set(driver, driver);
          }
          const pendingShifts = owner
            ? pendingShiftEntries(store.shiftRequests(null, clock()), names, periodStart, periodEnd) : undefined;
          return send(res, 200, {
            ...overview, drivers: [...names].map(([username, name]) => ({ username, name })),
            ...(owner ? { pendingShifts } : {}),
          });
        }
        case 'GET /api/owner-calendar': {
          requireRole(user, 'owner');
          const { day, start, end } = calendarBounds(query);
          const drivers = new Map((await activeDrivers()).map(({ username, name }) =>
            [username, { username, name, shifts: [], bookings: [] }]));
          const getDriver = (username) => {
            if (!drivers.has(username)) drivers.set(username, { username, name: username, shifts: [], bookings: [] });
            return drivers.get(username);
          };
          for (const { driver, ...shift } of store.calendarShifts(start, end)) getDriver(driver).shifts.push(shift);
          for (const [username, availability] of store.dayAvailability(day)) getDriver(username).availability = availability;
          const unassigned = [];
          for (const booking of store.calendarBookings(start, end)) {
            if (booking.driver) getDriver(booking.driver).bookings.push(booking);
            else unassigned.push(booking);
          }
          const names = new Map([...drivers.values()].map(({ username, name }) => [username, name]));
          return send(res, 200, {
            date: day,
            drivers: [...drivers.values()].map((driver) => ({
              ...driver, free: freeIntervals(driver.shifts, driver.bookings.filter(({ source }) => source !== 'app-demo'), start, end),
            })),
            pendingShifts: pendingShiftEntries(store.shiftRequests(null, clock()), names, start, end),
            unassigned,
          });
        }
        case 'POST /api/drivers': {
          requireRole(user, 'owner');
          if (staff) throw new HttpError(403, 'Řidiče přidávejte v části Zaměstnanci a vozidla.');
          const body = await readJson(req);
          const username = text(body.username, 'Uživatelské jméno', 48).toLowerCase();
          const name = text(body.name, 'Jméno řidiče', 100);
          if (!/^[a-z0-9][a-z0-9._-]{2,47}$/.test(username)) {
            throw new HttpError(400, 'Použijte 3 až 48 znaků bez diakritiky: písmena, číslice, tečku, podtržítko nebo pomlčku.');
          }
          const code = randomBytes(24).toString('base64url');
          const driver = !accounts.has(username) && store.addDriver(username, name, codeHash(code).toString('hex'));
          if (!driver) throw new HttpError(409, 'Toto uživatelské jméno se už používá.');
          return send(res, 201, { ...driver, code });
        }
        case 'GET /api/driver-calendar': {
          requireRole(user, 'driver');
          const { day, start, end } = calendarBounds(query);
          return send(res, 200, {
            availability: store.dayAvailability(day).get(user.username) ?? null,
            shifts: store.dayShifts(user.username, start, end),
            bookings: store.driverBookings(user.username, start, end),
            requests: store.shiftRequests(user.username, clock()).filter((request) => request.payload?.shifts
              ? request.payload.shifts.some((shift) => shift.startAt < end && shift.endAt > start)
              : request.startAt < end && request.endAt > start),
          });
        }
        case 'GET /api/driver-fleet-calendar': {
          requireRole(user, 'driver');
          const { from, to } = periodBounds(query);
          return await withFleetLock(async () => {
            const [vehicles, drivers] = await Promise.all([fleet(), activeDrivers()]);
            const names = new Map(drivers.map(({ username, name }) => [username, name]));
            const shifts = store.calendarShifts(dayBounds(from).start, dayBounds(to).start);
            const now = new Date(Math.ceil(Date.parse(clock()) / 60000) * 60000).toISOString();
            const days = {};
            for (let day = from; day < to; day = shiftDay(day)) {
              const { start, end } = dayBounds(day);
              const dayShifts = shifts.filter((shift) => shift.startAt < end && shift.endAt > start);
              const schedule = vehicleSchedules(vehicles, dayShifts, user.username, names, new Map(), start, end, now);
              days[day] = {
                vehicles: schedule.filter((vehicle) => vehicle.permitted || vehicle.shifts.some((shift) => shift.own))
                  .map(({ selectedBy, ...vehicle }) => vehicle),
                unknownVehicles: dayShifts.some(({ vehicleId }) => !vehicleId),
              };
            }
            return send(res, 200, { days });
          });
        }
        case 'GET /api/driver-shift-capacity': {
          requireRole(user, 'driver');
          const { day, start, end } = calendarBounds(query);
          return await withFleetLock(async () => {
            const [vehicles, drivers, claims] = await Promise.all([fleet(), activeDrivers(), fleetClaims()]);
            const planning = new Map(store.planning().map((entry) => [entry.driver, entry]));
            const profile = planning.get(user.username);
            const names = new Map(drivers.map(({ username, name }) => [username, name]));
            const shifts = store.calendarShifts(start, end);
            const pending = store.shiftRequests(null, clock()).filter((request) =>
              request.driver !== user.username && request.status === 'pending' && request.kind !== 'remove');
            const now = new Date(Math.ceil(Date.parse(clock()) / 60000) * 60000).toISOString();
            const vehicleSchedule = vehicleSchedules(vehicles, shifts, user.username, names, claims, start, end, now);
            const areas = dispatchBases.filter(({ id }) => profile?.areas.includes(id)).map(({ id, name }) => ({
              id, name,
              shifts: shifts.filter(({ driver }) => driver !== user.username && planning.get(driver)?.areas.includes(id))
                .map(({ driver, startAt, endAt }) => ({ name: names.get(driver) ?? driver, startAt, endAt })),
              pending: pending.filter(({ driver }) => planning.get(driver)?.areas.includes(id))
                .flatMap((request) => (request.kind === 'day' ? request.payload.intervals
                  : Array.isArray(request.payload.shifts) ? request.payload.shifts : [request])
                  .filter((interval) => interval.startAt < end && interval.endAt > start)
                  .map(({ startAt, endAt }) => ({ name: names.get(request.driver) ?? request.driver, startAt, endAt }))),
              vehicles: vehicleSchedule.filter(({ permitted }) => permitted),
            }));
            return send(res, 200, {
              date: day, baseConfigured: Boolean(profile?.baseId), areas, vehicles: vehicleSchedule,
              unknownVehicles: shifts.some(({ vehicleId }) => !vehicleId),
            });
          });
        }
        case 'GET /api/shifts':
          requireRole(user, 'driver');
          return send(res, 200, store.shifts(user.username));
        case 'GET /api/shift-requests':
          requireRole(user, 'driver');
          return send(res, 200, store.shiftRequests(user.username, clock()));
        case 'GET /api/driver-shift-notifications':
          requireRole(user, 'driver');
          return send(res, 200, store.driverShiftNotifications(user.username, clock()));
        case 'GET /api/owner-shift-requests': {
          requireRole(user, 'owner');
          const names = new Map((await activeDrivers()).map(({ username, name }) => [username, name]));
          return send(res, 200, store.shiftRequests(null, clock()).filter(({ status }) => status === 'pending')
            .map((request) => ({ ...request, name: names.get(request.driver) ?? request.driver })));
        }
        case 'GET /api/fleet-status': {
          requireRole(user, 'owner');
          return await withFleetLock(async () => {
            const [vehicles, drivers] = await Promise.all([fleet(), activeDrivers()]);
            return send(res, 200, {
              vehicles, shifts: fleetShifts(), local: !staff, drivers,
              assignmentVersion: fleetAssignmentVersion(vehicles, drivers),
            });
          });
        }
        case 'PUT /api/fleet-assignments': {
          requireRole(user, 'owner');
          const body = await readJson(req, 65536);
          return await withFleetLock(async () => {
            const [vehicles, drivers, claims] = await Promise.all([fleet(), activeDrivers(), fleetClaims()]);
            if (body.version !== fleetAssignmentVersion(vehicles, drivers)) {
              throw new HttpError(409, 'Přiřazení nebo stav vozidel se mezitím změnil. Obnovte přehled.');
            }
            const assignments = body.assignments;
            if (!Array.isArray(assignments) || assignments.length !== drivers.length ||
                new Set(assignments.map((entry) => entry?.driver)).size !== drivers.length ||
                assignments.some((entry) => !entry || !drivers.some(({ username }) => username === entry.driver) ||
                  !Array.isArray(entry.vehicleIds) || new Set(entry.vehicleIds).size !== entry.vehicleIds.length ||
                  entry.vehicleIds.some((id) => typeof id !== 'string' || !vehicles.some((vehicle) => vehicle.id === id)))) {
              throw new HttpError(400, 'Vyberte platné zaměstnance a vozidla.');
            }
            const choices = new Map(assignments.map(({ driver, vehicleIds }) => [driver, vehicleIds]));
            for (const [driver, vehicleId] of claims) {
              if (vehicleId && !choices.get(driver)?.includes(vehicleId)) {
                const name = drivers.find(({ username }) => username === driver)?.name ?? driver;
                throw new HttpError(409, `Řidič ${name} má auto právě vybrané v aplikaci. Před odebráním ho musí uvolnit.`);
              }
            }
            const next = vehicles.map((vehicle) => ({
              ...vehicle, drivers: drivers.filter(({ username }) => choices.get(username).includes(vehicle.id)),
            }));
            const now = clock();
            const { plan, unresolved } = store.planFleetParts(next, claims, now);
            if (unresolved.length) {
              const shifts = store.vehicleShifts(now).filter(({ id }) => unresolved.includes(`shift:${id}`));
              const shift = shifts.find(({ driver }) => !next.some((vehicle) => !vehicle.unavailable &&
                vehicle.drivers.some(({ username }) => username === driver))) ?? shifts[0];
              if (shift) {
                const name = drivers.find(({ username }) => username === shift.driver)?.name ?? shift.driver;
                const format = new Intl.DateTimeFormat('cs-CZ', {
                  timeZone: 'Europe/Prague', dateStyle: 'short', timeStyle: 'short',
                });
                const legacyActive = shift.startAt <= now && !claims.has(shift.driver) && shift.vehicleId &&
                  !choices.get(shift.driver)?.includes(shift.vehicleId);
                const advice = legacyActive
                  ? 'U již běžící směny není potvrzen aktuální výběr auta; řidič jej musí v aplikaci vybrat a uvolnit.'
                  : 'Zkontrolujte povolená a provozuschopná auta.';
                throw new HttpError(409, `Směnu řidiče ${name} (${format.format(new Date(shift.startAt))} – ${format.format(new Date(shift.endAt))}) nelze při tomto nastavení pokrýt společně s ostatními směnami. ${advice}`);
              }
              throw new HttpError(409, 'Obsazená auta nelze při tomto nastavení bezpečně naplánovat.');
            }
            if (!staff) {
              store.saveLocalFleetAssignments(assignments, plan);
            } else {
              const changes = drivers.map(({ id, username }) => ({
                id, vehicleIds: choices.get(username),
                expected: vehicles.filter((vehicle) => vehicle.drivers.some((driver) => driver.username === username))
                  .map(({ id: vehicleId }) => vehicleId),
              }));
              store.beginFleetSync(store.planFleetParts(vehicles, claims, now).unresolved);
              try {
                const result = await staff.request('PUT', '/api/dispatch-staff/vehicle-assignments', { assignments: changes });
                await reconcileFleet();
                if (!result.ok) {
                  const data = await result.json();
                  throw new HttpError(result.status === 409 ? 409 : 502,
                    typeof data.error === 'string' ? data.error : 'Přiřazení vozidel se nepodařilo uložit.');
                }
              } catch (error) {
                if (store.fleetSyncPending()) {
                  try { await reconcileFleet(); } catch (recoveryError) {
                    console.error('Obnovení evidence vozidel selhalo:', recoveryError);
                  }
                }
                throw error;
              }
            }
            return send(res, 200, { saved: true });
          });
        }
        case 'PUT /api/local-fleet': {
          requireRole(user, 'owner');
          if (staff) throw new HttpError(403, 'Vozidla spravujte v propojené správě týmu.');
          const body = await readJson(req);
          const id = body.id === undefined ? `local-${randomBytes(12).toString('hex')}` : text(body.id, 'Vozidlo', 80);
          const name = text(body.name, 'Název vozidla', 40);
          const plate = text(body.plate, 'SPZ', 15).toUpperCase();
          if (!Array.isArray(body.drivers) || body.drivers.some((driver) => typeof driver !== 'string')
              || new Set(body.drivers).size !== body.drivers.length) throw new HttpError(400, 'Vyberte platné řidiče.');
          return await withFleetLock(async () => {
            const drivers = await activeDrivers();
            if (body.drivers.some((username) => !drivers.some((driver) => driver.username === username))) {
              throw new HttpError(400, 'Vyberte platné řidiče.');
            }
            if (body.id !== undefined && !store.localVehicles().some((vehicle) => vehicle.id === id)) {
              throw new HttpError(404, 'Vozidlo nebylo nalezeno.');
            }
            const result = store.saveLocalVehicle(id, name, plate, body.drivers, clock());
            if (result.status === 'duplicate') throw new HttpError(409, 'Vozidlo s touto SPZ již existuje.');
            if (result.status === 'assigned') throw new HttpError(409, 'Přiřazení používá budoucí směna. Nejprve změňte směnu.');
            return send(res, 200, { id });
          });
        }
        case 'POST /api/local-fleet/remove': {
          requireRole(user, 'owner');
          if (staff) throw new HttpError(403, 'Vozidla spravujte v propojené správě týmu.');
          const { id } = await readJson(req);
          if (typeof id !== 'string' || !id) throw new HttpError(400, 'Vyberte vozidlo.');
          return await withFleetLock(async () => {
            const result = store.removeLocalVehicle(id, clock());
            if (result.status === 'missing') throw new HttpError(404, 'Vozidlo nebylo nalezeno.');
            if (result.status === 'assigned') throw new HttpError(409, 'Vozidlo používá budoucí směna. Nejprve změňte směnu.');
            return send(res, 204);
          });
        }
        case 'PUT /api/fleet-status': {
          requireRole(user, 'owner');
          const body = await readJson(req);
          if (typeof body.vehicleId !== 'string' || typeof body.unavailable !== 'boolean') {
            throw new HttpError(400, 'Vyberte vozidlo a jeho stav.');
          }
          return await withFleetLock(async () => {
            if (!(await fleet()).some(({ id }) => id === body.vehicleId)) throw new HttpError(404, 'Vozidlo nebylo nalezeno.');
            store.setVehicleUnavailable(body.vehicleId, body.unavailable);
            if (store.fleetSyncPending()) await reconcileFleet();
            return send(res, 200, { affected: fleetShifts().filter(({ vehicleId }) => vehicleId === body.vehicleId) });
          }, !body.unavailable);
        }
        case 'POST /api/owner-shift-requests/decision': {
          requireRole(user, 'owner');
          const body = await readJson(req);
          if (!Number.isSafeInteger(body.id) || body.id < 1 || typeof body.approved !== 'boolean') {
            throw new HttpError(400, 'Vyberte žádost a rozhodnutí.');
          }
          return await withFleetLock(async () => {
            const request = store.shiftRequest(body.id);
            if (!request || request.status !== 'pending') shiftProblem('missing');
            let vehicles = [];
            let claims = new Map();
            if (body.approved && request.kind !== 'remove' &&
                (request.kind !== 'day' || request.payload.intervals.length)) {
              if (!(await activeDrivers()).some(({ username }) => username === request.driver)) {
                throw new HttpError(409, 'Zaměstnanec již není aktivní.');
              }
              if (body.vehicleId !== undefined) await assignedVehicle(request.driver, body.vehicleId);
              [vehicles, claims] = await Promise.all([fleet(), fleetClaims()]);
            }
            const result = store.decideShiftRequest(body.id, body.approved, body.vehicleId, clock(), vehicles, claims);
            if (result === false) throw new HttpError(409, 'Změna by nepokryla přidělenou rezervaci.');
            if (!['approved', 'rejected'].includes(result.status)) shiftProblem(result.status);
            return send(res, 200, result);
          });
        }
        case 'POST /api/owner-shift-requests/item': {
          requireRole(user, 'owner');
          const body = await readJson(req);
          if (!Number.isSafeInteger(body.id) || body.id < 1 || !Number.isSafeInteger(body.index) || body.index < 0
              || !['approve', 'reject', 'edit'].includes(body.action)) {
            throw new HttpError(400, 'Vyberte směnu a rozhodnutí.');
          }
          const expected = {
            startAt: timestamp(body.expectedStartAt, 'Začátek původní směny'),
            endAt: timestamp(body.expectedEndAt, 'Konec původní směny'),
          };
          let replacement = null;
          if (body.action === 'edit') {
            replacement = {
              startAt: timestamp(body.startAt, 'Začátek směny'),
              endAt: timestamp(body.endAt, 'Konec směny'),
            };
            if (replacement.endAt <= replacement.startAt) throw new HttpError(400, 'Konec směny musí být později než její začátek.');
          }
          return await withFleetLock(async () => {
            const request = store.shiftRequest(body.id);
            if (!request || request.status !== 'pending') shiftProblem('missing');
            if (request.kind !== 'add') throw new HttpError(400, 'Jednotlivě lze rozhodnout pouze o nové směně.');
            let vehicles = [];
            let claims = new Map();
            if (body.action === 'approve') {
              if (!(await activeDrivers()).some(({ username }) => username === request.driver)) {
                throw new HttpError(409, 'Zaměstnanec již není aktivní.');
              }
              [vehicles, claims] = await Promise.all([fleet(), fleetClaims()]);
            }
            const result = store.decideShiftRequestItem(
              body.id, body.index, body.action, expected, replacement, clock(), vehicles, claims,
            );
            if (!['approved', 'rejected', 'edited'].includes(result.status)) shiftProblem(result.status);
            return send(res, 200, result);
          });
        }
        case 'PUT /api/driver-calendar': {
          requireRole(user, 'driver');
          const body = await readJson(req);
          const bounds = dayBounds(body.date);
          const nextMinute = new Date(Math.ceil(Date.parse(clock()) / 60000) * 60000).toISOString();
          const editableFrom = bounds.start < nextMinute ? nextMinute : bounds.start;
          if (editableFrom >= bounds.end) throw new HttpError(400, 'Dostupnost v minulosti nelze měnit.');
          const intervals = dayAvailability(bounds, body.mode, body.ranges)
            .filter(({ endAt }) => endAt > editableFrom)
            .map(({ startAt, endAt }) => ({ startAt: startAt < editableFrom ? editableFrom : startAt, endAt }));
          const { ranges } = body;
          const mode = ranges.length ? body.mode :
            ({ available: 'off', unavailable: 'all-day' }[body.mode] ?? body.mode);
          store.createShiftRequest(user.username, 'day', bounds.start, bounds.end,
            { day: bounds.day, mode, ranges: ranges.map(({ from, to }) => ({ from, to })), intervals }, clock());
          const notice = await notifyShift(user.name, `dostupnost na ${bounds.day}`);
          return send(res, 204, undefined, notice.smsWarning ? { 'X-Shift-Sms-Warning': '1' } : {});
        }
        case 'POST /api/driver-calendar/copy': {
          requireRole(user, 'driver');
          const { sourceDate, dates } = await readJson(req);
          const source = dayBounds(sourceDate);
          if (!Array.isArray(dates) || !dates.length || dates.length > maxShiftCopyDays) {
            throw new HttpError(400, `Vyberte 1 až ${maxShiftCopyDays} cílových dnů.`);
          }
          const today = localDay(clock());
          const targets = [...new Set(dates.map(dateOnly))].sort().map(dayBounds);
          if (targets.some(({ day }) => day <= source.day || day <= today)) {
            throw new HttpError(400, 'Cílové dny musí být v budoucnosti a po zdrojovém dni.');
          }
          const driver = user.username;
          const shifts = store.dayShifts(driver, source.start, source.end);
          const requests = store.shiftRequests(driver, clock());
          const pending = requests.find((request) =>
            request.kind === 'day' && request.startAt === source.start && request.status === 'pending');
          const saved = pending?.payload ?? store.dayAvailability(source.day).get(driver);
          const requested = requests.filter(({ kind, status }) => kind === 'add' && status === 'pending')
            .flatMap((request) => Array.isArray(request.payload.shifts) ? request.payload.shifts : [request])
            .filter(({ startAt, endAt }) => startAt < source.end && endAt > source.start)
            .map(({ startAt, endAt }) => ({
              startAt: startAt < source.start ? source.start : startAt,
              endAt: endAt > source.end ? source.end : endAt,
            }))
            .sort((a, b) => a.startAt.localeCompare(b.startAt));
          const merged = [];
          for (const interval of requested) {
            const previous = merged.at(-1);
            if (previous && interval.startAt <= previous.endAt) {
              if (interval.endAt > previous.endAt) previous.endAt = interval.endAt;
            } else merged.push(interval);
          }
          if (!saved && !shifts.length && !merged.length) {
            throw new HttpError(400, 'Ve zdrojovém dni není uložená dostupnost ani směna.');
          }
          const pattern = saved ?? availabilityFromShifts(shifts.length ? shifts : merged, source.start, source.end);
          const copied = [];
          const skipped = [];
          for (const target of targets) {
            let intervals;
            try {
              intervals = dayAvailability(target, pattern.mode, pattern.ranges);
            } catch (error) {
              if (!(error instanceof HttpError) || error.status !== 400) throw error;
              skipped.push({ date: target.day, reason: error.message });
              continue;
            }
            store.createShiftRequest(driver, 'day', target.start, target.end, {
              day: target.day, mode: pattern.mode, ranges: pattern.ranges, intervals,
            }, clock());
            copied.push(target.day);
          }
          const notice = copied.length ? await notifyShift(user.name,
            `zkopírovaná dostupnost do ${copied.length} dnů (${copied[0]} až ${copied.at(-1)})`) : {};
          return send(res, 200, { copied, skipped, ...notice });
        }
        case 'POST /api/shifts': {
          requireRole(user, 'driver');
          const body = await readJson(req);
          if (Object.hasOwn(body, 'shifts')) {
            if (!Array.isArray(body.shifts) || !body.shifts.length || body.shifts.length > maxShiftRequestItems) {
              throw new HttpError(400, `Vyberte 1 až ${maxShiftRequestItems} směn.`);
            }
            const requested = body.shifts.map((item) => {
              if (!item || typeof item !== 'object' || Array.isArray(item)) {
                throw new HttpError(400, 'Každá směna musí obsahovat platný čas a auto.');
              }
              const startAt = timestamp(item.startAt, 'Začátek směny');
              const endAt = timestamp(item.endAt, 'Konec směny');
              if (startAt <= clock() || endAt <= startAt) {
                throw new HttpError(400, 'Každá směna musí začít v budoucnosti a skončit až po začátku.');
              }
              const vehicleId = text(item.freeVehicleId, 'Vozidlo', 80);
              const day = localDay(startAt);
              if (endAt > dayBounds(day).end) {
                throw new HttpError(400, 'Vybraný volný čas nesmí přesahovat konec dne.');
              }
              return { startAt, endAt, vehicleId, day };
            }).sort((a, b) => a.startAt.localeCompare(b.startAt));
            for (let index = 1; index < requested.length; index += 1) {
              if (requested[index].startAt < requested[index - 1].endAt) {
                throw new HttpError(400, 'Vybrané směny se nesmí časově překrývat.');
              }
            }
            const days = [...new Set(requested.map(({ day }) => day))];
            const dayCount = (Date.parse(`${days.at(-1)}T00:00:00.000Z`) -
              Date.parse(`${days[0]}T00:00:00.000Z`)) / 86_400_000 + 1;
            if (dayCount > maxShiftCopyDays) {
              throw new HttpError(400, `Vybrané dny mohou pokrývat nejvýše ${maxShiftCopyDays} dnů.`);
            }
            const request = await withFleetLock(async () => {
              const now = clock();
              if (requested.some(({ startAt }) => startAt <= now)) {
                throw new HttpError(400, 'Začátek každé směny musí být v budoucnosti.');
              }
              const vehicles = await fleet();
              for (const day of days) {
                const bounds = dayBounds(day);
                const shifts = store.calendarShifts(bounds.start, bounds.end);
                const schedule = vehicleSchedules(vehicles, shifts, user.username, new Map(), new Map(),
                  bounds.start, bounds.end, now);
                for (const item of requested.filter((entry) => entry.day === day)) {
                  const vehicle = schedule.find(({ id }) => id === item.vehicleId);
                  if (!vehicle?.free.some((interval) =>
                    interval.startAt <= item.startAt && interval.endAt >= item.endAt)) {
                    throw new HttpError(409, 'Některý vybraný volný čas se změnil. Obnovte kalendář a zkontrolujte výběr.');
                  }
                }
              }
              return store.createShiftRequest(user.username, 'add', requested[0].startAt,
                requested.at(-1).endAt, { shifts: requested.map(({ startAt, endAt }) => ({ startAt, endAt })) }, now);
            });
            const count = requested.length;
            const countLabel = count === 1 ? 'směnu' : count < 5 ? 'směny' : 'směn';
            return send(res, 201, {
              ...request,
              ...await notifyShift(user.name, `žádost o ${count} ${countLabel}`),
            });
          }
          const start = timestamp(body.startAt, 'Začátek směny');
          const end = timestamp(body.endAt, 'Konec směny');
          if (start <= clock() || end <= start) {
            throw new HttpError(400, 'Směna musí začít v budoucnosti a skončit až po začátku.');
          }
          let shift;
          if (Object.hasOwn(body, 'freeVehicleId')) {
            const vehicleId = text(body.freeVehicleId, 'Vozidlo', 80);
            const { start: dayStart, end: dayEnd } = dayBounds(localDay(start));
            if (end > dayEnd) throw new HttpError(400, 'Vybraný volný čas nesmí přesahovat konec dne.');
            shift = await withFleetLock(async () => {
              const now = clock();
              if (start <= now) throw new HttpError(400, 'Začátek směny musí být v budoucnosti.');
              const vehicles = await fleet();
              const shifts = store.calendarShifts(dayStart, dayEnd);
              const schedule = vehicleSchedules(vehicles, shifts, user.username, new Map(), new Map(), dayStart, dayEnd, now);
              const vehicle = schedule.find(({ id }) => id === vehicleId);
              if (!vehicle?.free.some((interval) => interval.startAt <= start && interval.endAt >= end)) {
                throw new HttpError(409, 'Volný čas se mezitím změnil. Obnovte kalendář a vyberte jiný úsek.');
              }
              return store.createShiftRequest(user.username, 'add', start, end, {}, now);
            });
          } else {
            shift = store.createShiftRequest(user.username, 'add', start, end, {}, clock());
          }
          const format = new Intl.DateTimeFormat('cs-CZ', {
            timeZone: 'Europe/Prague', dateStyle: 'short', timeStyle: 'short',
          });
          return send(res, 201, { ...shift, ...await notifyShift(user.name, `${format.format(new Date(start))}–${format.format(new Date(end))}`) });
        }
        case 'POST /api/owner-shifts': {
          requireRole(user, 'owner');
          const body = await readJson(req);
          const driver = text(body.driver, 'Řidič', 48);
          if (!(await activeDrivers()).some(({ username }) => username === driver)) {
            throw new HttpError(400, 'Vyberte platného řidiče.');
          }
          const start = timestamp(body.startAt, 'Začátek směny');
          const end = timestamp(body.endAt, 'Konec směny');
          if (start <= clock() || end <= start) {
            throw new HttpError(400, 'Směna musí začít v budoucnosti a skončit až po začátku.');
          }
          return await withFleetLock(async () => {
            await assignedVehicle(driver, body.vehicleId);
            const [vehicles, claims] = await Promise.all([fleet(), fleetClaims()]);
            const result = store.addVehicleShift(driver, start, end, body.vehicleId, vehicles, claims, clock());
            if (!result.shift) shiftProblem(result.status);
            return send(res, 201, result.shift);
          });
        }
        case 'PUT /api/owner-shifts': {
          requireRole(user, 'owner');
          const body = await readJson(req);
          if (!Number.isSafeInteger(body.id) || body.id < 1) throw new HttpError(400, 'Vyberte platnou směnu.');
          const driver = text(body.driver, 'Řidič', 48);
          if (!(await activeDrivers()).some(({ username }) => username === driver)) {
            throw new HttpError(400, 'Vyberte platného řidiče.');
          }
          const start = timestamp(body.startAt, 'Začátek směny');
          const end = timestamp(body.endAt, 'Konec směny');
          if (start <= clock() || end <= start) {
            throw new HttpError(400, 'Směna musí začít v budoucnosti a skončit až po začátku.');
          }
          return await withFleetLock(async () => {
            await assignedVehicle(driver, body.vehicleId);
            const [vehicles, claims] = await Promise.all([fleet(), fleetClaims()]);
            const result = store.replaceOwnerShift(body.id, driver, start, end, clock(), body.vehicleId, vehicles, claims);
            if (result.shift) return send(res, 200, result.shift);
            if (result === false) {
              throw new HttpError(409, 'Směnu nelze zkrátit ani převést: zaměstnanec by přišel o pokrytí přidělené rezervace.');
            }
            shiftProblem(result.status);
          });
        }
        default: {
          const ownerShiftMatch = route.match(/^DELETE \/api\/owner-shifts\/([1-9]\d*)$/);
          if (ownerShiftMatch) {
            requireRole(user, 'owner');
            const id = Number(ownerShiftMatch[1]);
            if (!Number.isSafeInteger(id)) shiftProblem('missing');
            return await withFleetLock(async () => {
              const result = store.removeOwnerShift(id, clock());
              if (!result.shift) shiftProblem(result.status);
              return send(res, 204);
            });
          }
          const match = route.match(/^DELETE \/api\/shifts\/([1-9]\d*)$/);
          if (match) {
            requireRole(user, 'driver');
            const id = Number(match[1]);
            const shift = Number.isSafeInteger(id) && store.shiftById(id);
            if (!shift || shift.driver !== user.username || shift.startAt <= clock()) shiftProblem('missing');
            const request = store.createShiftRequest(user.username, 'remove', shift.startAt, shift.endAt, { id }, clock());
            if (!request) shiftProblem('missing');
            return send(res, 202, { ...request, ...await notifyShift(user.name, 'žádost o zrušení směny') });
          }
          const requestMatch = route.match(/^DELETE \/api\/shift-requests\/([1-9]\d*)$/);
          if (requestMatch) {
            requireRole(user, 'driver');
            const id = Number(requestMatch[1]);
            if (!Number.isSafeInteger(id) || !store.withdrawShiftRequest(id, user.username, clock())) shiftProblem('missing');
            return send(res, 204);
          }
          throw new HttpError(404, 'Stránka nebo akce nebyla nalezena.');
        }
      }
    } catch (error) {
      if (error instanceof HttpError) return send(res, error.status, { error: error.message });
      console.error(error);
      if (!res.destroyed) send(res, 500, { error: 'Došlo k chybě serveru.' });
    }
  });
  server.once('close', () => {
    stopSmsScheduler();
    store.close();
  });
  return server;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  let publicUrl = null;
  const aliases = [];
  if (process.env.RENDER === 'true') {
    if (!process.env.RENDER_EXTERNAL_URL) throw new Error('Na Renderu chybí RENDER_EXTERNAL_URL.');
    publicUrl = new URL(process.env.RENDER_EXTERNAL_URL);
    if (publicUrl.protocol !== 'https:' || publicUrl.href !== `${publicUrl.origin}/`) {
      throw new Error('RENDER_EXTERNAL_URL musí být veřejná HTTPS adresa bez cesty.');
    }
    if (process.env.TAXI_PUBLIC_URL) {
      const url = new URL(process.env.TAXI_PUBLIC_URL);
      if (url.protocol !== 'https:' || url.href !== `${url.origin}/`) {
        throw new Error('TAXI_PUBLIC_URL musí být veřejná HTTPS adresa bez cesty.');
      }
      aliases.push(url);
    }
  }
  const accounts = new Map([
    ['ridic1', { name: 'Řidič 1', role: 'driver', codeEnv: 'TAXI_DRIVER1_CODE' }],
    ['ridic2', { name: 'Řidič 2', role: 'driver', codeEnv: 'TAXI_DRIVER2_CODE' }],
    ['majitel', { name: 'Majitel', role: 'owner', codeEnv: 'TAXI_OWNER_CODE' }],
  ]);
  for (const account of accounts.values()) {
    account.code = publicUrl ? process.env[account.codeEnv] : randomBytes(12).toString('base64url');
    if (publicUrl && (!account.code || !/^[A-Za-z0-9_-]{32,128}$/.test(account.code))) {
      throw new Error(`${account.codeEnv} musí obsahovat 32 až 128 znaků ve formátu base64url.`);
    }
  }
  if (new Set(Array.from(accounts.values(), ({ code }) => code)).size !== accounts.size) {
    throw new Error('Každý účet musí mít jiný přístupový kód.');
  }

  const port = Number(process.env.PORT ?? 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT musí být 1 až 65535.');
  const duration = Number(process.env.TAXI_RIDE_MINUTES ?? 60);
  if (!Number.isInteger(duration) || duration < 15 || duration > 720) {
    throw new Error('TAXI_RIDE_MINUTES musí být celé číslo od 15 do 720.');
  }
  const data = process.env.TAXI_DATA_DIR ?? fileURLToPath(new URL('../data/', import.meta.url));
  mkdirSync(data, { recursive: true });
  const integrationKey = process.env.TAXI_BOOKING_KEY ?? '';
  if (integrationKey && !/^[A-Za-z0-9_-]{32,128}$/.test(integrationKey)) {
    throw new Error('TAXI_BOOKING_KEY musí mít 32 až 128 znaků ve formátu base64url.');
  }
  const staff = process.env.TAXI_STAFF_URL || process.env.TAXI_STAFF_KEY
    ? createStaffClient(process.env.TAXI_STAFF_URL, process.env.TAXI_STAFF_KEY) : null;
  const smsSender = createSmsBranaSender({
    login: process.env.SMSBRANA_LOGIN,
    password: process.env.SMSBRANA_PASSWORD,
    senderId: process.env.SMSBRANA_SENDER_ID,
  });
  if (publicUrl && !smsSender.configured) {
    console.warn('SMS notifikace nejsou aktivní: nastavte SMSBRANA_LOGIN a SMSBRANA_PASSWORD.');
  } else if (publicUrl && !staff) {
    console.warn('Denní SMS zaměstnancům nejsou aktivní: nastavte TAXI_STAFF_URL a TAXI_STAFF_KEY.');
  }
  const server = createApp(join(data, 'taxi.sqlite'), accounts, publicUrl, {
    duration, aliases, integrationKey, staff, smsSender,
  });
  if (!isAutomatedTest) {
    startDatabaseBackupScheduler({ sourcePath: join(data, 'taxi.sqlite'), serviceName: 'dispecink' });
  }
  server.listen(port, publicUrl ? '0.0.0.0' : loopback, () => {
    console.log(`Taxi dispečink: ${publicUrl?.origin ?? `http://${loopback}:${port}`}`);
    if (!publicUrl) {
      console.log('Místní zkušební účty (kódy platí do restartu):');
      for (const [username, { code }] of accounts) console.log(`  ${username}: ${code}`);
    }
  });
}
