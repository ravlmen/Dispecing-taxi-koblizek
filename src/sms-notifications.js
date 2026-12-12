import { localDay, pragueInstants, shiftDay } from '../public/calendar.js';

const ownerPhone = '+420777182346';
const messageLimit = 1500;
const dateTimeFormat = new Intl.DateTimeFormat('cs-CZ', {
  timeZone: 'Europe/Prague', day: '2-digit', month: '2-digit', year: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const dateFormat = new Intl.DateTimeFormat('cs-CZ', {
  timeZone: 'Europe/Prague', day: '2-digit', month: '2-digit', year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('cs-CZ', {
  timeZone: 'Europe/Prague', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const clockFormat = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Europe/Prague', hour: '2-digit', hourCycle: 'h23',
});

function isAfterDigestCutoff(instant) {
  return Number(clockFormat.format(new Date(instant))) >= 15;
}

function formatBookingTime(booking) {
  return dateTimeFormat.format(new Date(booking.pickupAt));
}

function reservationLine(booking) {
  return `${timeFormat.format(new Date(booking.pickupAt))} ${booking.pickup} → ${booking.destination}; `
    + `${booking.customer}, tel. ${booking.phone}`;
}

function digestMessages(bookings, day) {
  const header = `Taxi Koblížek: rezervace na ${dateFormat.format(new Date(`${day}T12:00:00Z`))}:`;
  const messages = [];
  let current = header;
  for (const booking of bookings) {
    const line = `\n${reservationLine(booking)}`;
    if (current.length + line.length > messageLimit && current !== header) {
      messages.push(current);
      current = `${header} (pokračování):`;
    }
    current += line;
  }
  if (current !== header) messages.push(current);
  return messages;
}

export function createReservationSmsNotifications({
  store, staff, smsSender, clock = () => new Date().toISOString(), logger = console,
}) {
  async function sendSms(phone, message, context) {
    if (!smsSender?.configured) {
      logger.error(`${context}: SMSbrána není nakonfigurovaná.`);
      return false;
    }
    try {
      await smsSender.send(phone, message);
      return true;
    } catch (error) {
      logger.error(`${context}: SMS se nepodařilo odeslat.`, error);
      return false;
    }
  }

  async function recipients() {
    if (!staff) throw new Error('Pro seznam zaměstnaneckých čísel chybí TAXI_STAFF_URL a TAXI_STAFF_KEY.');
    const response = await staff.request('GET', '/api/dispatch-staff/sms-recipients');
    if (!response.ok) throw new Error(`Seznam zaměstnaneckých SMS čísel není dostupný (HTTP ${response.status}).`);
    const data = await response.json();
    if (!Array.isArray(data.drivers)) throw new Error('Seznam zaměstnaneckých SMS čísel má neplatný formát.');
    return data.drivers.filter(({ username, phones }) => typeof username === 'string' && Array.isArray(phones))
      .map(({ username, smsNotificationsEnabled, phones }) => ({
        username,
        enabled: smsNotificationsEnabled === true,
        phones: [...new Set(phones.filter((phone) => typeof phone === 'string' && /^\+[1-9]\d{7,14}$/.test(phone)))],
      }));
  }

  async function sendToEmployee(username, message, context) {
    if (!smsSender?.configured) {
      logger.error(`${context}: SMSbrána není nakonfigurovaná.`);
      return false;
    }
    let drivers;
    try {
      drivers = await recipients();
    } catch (error) {
      logger.error(`${context}: čísla zaměstnanců se nepodařilo načíst.`, error);
      return false;
    }
    const employee = drivers.find((driver) => driver.username === username);
    if (!employee) {
      logger.error(`${context}: přiřazený zaměstnanec nemá dostupný SMS kontakt.`);
      return false;
    }
    if (!employee.enabled) return true;
    if (employee.phones.length === 0) {
      logger.error(`${context}: zaměstnanec ${username} nemá platné SMS číslo.`);
      return false;
    }
    const results = await Promise.allSettled(employee.phones.map((phone) => smsSender.send(phone, message)));
    let success = true;
    for (const result of results) {
      if (result.status === 'rejected') {
        success = false;
        logger.error(`${context}: SMS zaměstnanci ${username} se nepodařilo odeslat.`, result.reason);
      }
    }
    return success;
  }

  function needsEmployeeUpdate(booking, now) {
    return booking && booking.source !== 'app-demo' && booking.driver
      && isAfterDigestCutoff(now) && localDay(booking.pickupAt) === shiftDay(localDay(now));
  }

  function bookingDetails(booking) {
    return `#${booking.id} ${formatBookingTime(booking)} · ${booking.pickup} → ${booking.destination} · `
      + `${booking.customer}, tel. ${booking.phone}`;
  }

  async function notifyNewBooking(booking) {
    if (!booking || booking.source === 'app-demo') return { warning: null };
    const now = clock();
    const details = bookingDetails(booking);
    const ownerSent = await sendSms(ownerPhone, `Taxi Koblížek: nová rezervace ${details}`, `Rezervace ${booking.id}`);
    if (!needsEmployeeUpdate(booking, now)) {
      return { warning: ownerSent ? null : 'Objednávka je zapsaná, ale SMS dispečerovi se nepodařilo odeslat.' };
    }
    const driverSent = await sendToEmployee(booking.driver,
      `Taxi Koblížek: nová rezervace na zítra ${details}`, `Rezervace ${booking.id}`);
    return {
      warning: ownerSent && driverSent ? null
        : 'Objednávka je zapsaná, ale SMS se nepodařilo odeslat všem příjemcům.',
    };
  }

  async function notifyShiftChange(name, description) {
    const sent = await sendSms(ownerPhone, `Taxi Koblížek: ${name} odeslal žádost o směnu: ${description}.`,
      `Směna zaměstnance ${name}`);
    return { warning: sent ? null : 'Žádost je uložená, ale SMS majiteli se nepodařilo odeslat.' };
  }

  async function notifyBookingChange(before, after) {
    if (!needsEmployeeUpdate(before, clock())) return { warning: null };
    const context = `Rezervace ${before.id}`;
    const details = bookingDetails(before);
    const notifications = after
      ? [
        sendToEmployee(before.driver, `Taxi Koblížek: rezervace byla předána jinému řidiči ${details}`, context),
        sendToEmployee(after.driver, `Taxi Koblížek: byla vám přidělena rezervace ${details}`, context),
      ]
      : [sendToEmployee(before.driver, `Taxi Koblížek: rezervace byla zrušena ${details}`, context)];
    const results = await Promise.all(notifications);
    return { warning: results.every(Boolean) ? null : 'Změna je uložená, ale SMS se nepodařilo odeslat všem příjemcům.' };
  }

  async function sendDailyDigest() {
    const now = clock();
    if (!isAfterDigestCutoff(now)) return { status: 'not-due' };
    const today = localDay(now);
    const tomorrow = shiftDay(today);
    const cutoff = pragueInstants(`${today}T15:00`)[0];
    const bookings = store.bookings().filter((booking) => booking.source !== 'app-demo'
      && !booking.cancelledAt && booking.driver && localDay(booking.pickupAt) === tomorrow
      && booking.createdAt < cutoff).sort((a, b) => a.pickupAt.localeCompare(b.pickupAt));
    let drivers = [];
    if (bookings.length) {
      try {
        drivers = await recipients();
      } catch (error) {
        logger.error(`SMS přehled rezervací na ${tomorrow}: čísla zaměstnanců se nepodařilo načíst.`, error);
        return { status: 'recipients-unavailable' };
      }
    }
    if (!store.claimSmsDigest(today, now)) return { status: 'already-sent' };
    let attempted = 0;
    let failed = 0;
    const byDriver = new Map();
    for (const booking of bookings) {
      const entries = byDriver.get(booking.driver) ?? [];
      entries.push(booking);
      byDriver.set(booking.driver, entries);
    }
    for (const [username, reservations] of byDriver) {
      const employee = drivers.find((driver) => driver.username === username);
      if (!employee) {
        failed++;
        logger.error(`SMS přehled rezervací na ${tomorrow}: zaměstnanec ${username} nemá aktivní SMS kontakt.`);
        continue;
      }
      if (!employee.enabled) continue;
      if (employee.phones.length === 0) {
        failed++;
        logger.error(`SMS přehled rezervací na ${tomorrow}: zaměstnanec ${username} nemá aktivní SMS kontakt.`);
        continue;
      }
      for (const message of digestMessages(reservations, tomorrow)) {
        const results = await Promise.allSettled(employee.phones.map((phone) => smsSender.send(phone, message)));
        attempted += results.length;
        for (const result of results) {
          if (result.status === 'rejected') {
            failed++;
            logger.error(`SMS přehled rezervací na ${tomorrow} pro zaměstnance ${username} selhal.`, result.reason);
          }
        }
      }
    }
    return { status: failed ? 'failed' : 'sent', attempted, failed };
  }

  function start() {
    if (!smsSender?.configured || !staff) return () => {};
    let running = false;
    let stopped = false;
    let timer;
    const schedule = (retry = false) => {
      if (stopped) return;
      const now = clock();
      const today = localDay(now);
      const todayCutoff = pragueInstants(`${today}T15:00`)[0];
      const nextCutoff = Date.parse(now) < Date.parse(todayCutoff)
        ? todayCutoff : pragueInstants(`${shiftDay(today)}T15:00`)[0];
      const delay = Math.max(0, Date.parse(nextCutoff) - Date.parse(now));
      timer = setTimeout(() => {
        timer = null;
        void run();
      }, retry ? Math.min(delay, 5 * 60 * 1000) : delay);
      timer.unref();
    };
    const run = async () => {
      if (running || stopped) return;
      running = true;
      let retry = false;
      try {
        const result = await sendDailyDigest();
        retry = result.status === 'recipients-unavailable';
      } catch (error) {
        logger.error('SMS přehled rezervací se nepodařilo zpracovat.', error);
        retry = true;
      } finally {
        running = false;
        schedule(retry);
      }
    };
    void run();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }

  return { notifyNewBooking, notifyShiftChange, notifyBookingChange, sendDailyDigest, start };
}
