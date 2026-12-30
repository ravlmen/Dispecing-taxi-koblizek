import { addMinutes, availabilityFromShifts, bookingDays, dateFormat, dayRange, filterOwnerBookings, formatRange, hoursOn, layoutDayBookings, layoutDayShifts, localDay, localMinute, maxShiftCopyDays, maxShiftRequestItems, pragueInstants, shiftDay, shiftWithinFreeInterval } from './calendar.js';
import { createShiftCalendar } from './shift-calendar.js';
import { addressCoordinates, bindAddressAutocomplete } from './address-autocomplete.js';
import { dispatchBases } from './dispatch-bases.js';
import { filterWalletsByStatus, summarizeWallets, walletDisplayValue, walletStatusLabel } from './wallets.js';
import { cancelPaidVoucher, correctFreeVoucherRecipient, csvText, customerVouchers, customerVoucherSummary, exactWalletTransactions, filterVouchers, freeVoucherDeliveryTarget, loadLinkedVouchers, resendFreeVoucher, sendFreeVoucher, summarizeVouchers, voucherCsvColumns, voucherDetails, voucherExportRows, voucherOverviewRows, voucherRedemptions, voucherStateLabel } from './finance-vouchers.js';
import { downloadVoucherJpeg } from './voucher-image.js';
import { driverRevenueCsv, revenuePeriodPreset } from './driver-revenues.js';

const byId = (id) => document.getElementById(id);
for (const input of document.querySelectorAll('input[name="pickup"], input[name="destination"]')) {
  bindAddressAutocomplete(input);
}
const ownerPendingDialog = byId('owner-pending-shifts-dialog');
const ownerPendingList = byId('owner-pending-shifts-list');
const ownerPendingCount = byId('owner-pending-shifts-count');
const ownerPendingClose = byId('owner-pending-shifts-close');
const ownerPendingOpen = byId('owner-pending-shifts-open');
const ownerPendingDismiss = byId('owner-pending-shifts-dismiss');
const driverShiftApprovalDialog = byId('driver-shift-approval-dialog');
const driverShiftApprovalList = byId('driver-shift-approval-list');
const driverShiftApprovalClose = byId('driver-shift-approval-close');
const driverShiftApprovalOpen = byId('driver-shift-approval-open');
let user = null;
let sessionReady = false;
let accountVersion = 0;
let ownerFinancialView = 'wallets';
let ownerFinancialRows = [];
let ownerFinancialRequest = 0;
let ownerFinancialSelection = null;
let ownerEetRequest = 0;
let ownerEetPollTimer = null;
let ownerEetPollInFlight = false;
let ownerPendingPollTimer = null;
let ownerPendingPollToken = 0;
let ownerPendingPollInFlight = false;
let ownerPendingPollErrorShown = false;
const ownerPendingSeenIds = new Set();
let driverShiftApprovalPollTimer = null;
let driverShiftApprovalPollToken = 0;
let driverShiftApprovalPollInFlight = false;
let driverShiftApprovalPollErrorShown = false;
let driverShiftApprovalUsername = '';
const driverShiftApprovalSeenIds = new Set();
let driverShiftApprovalQueue = [];
let availabilityVersion = 0;
let calendarVersion = 0;
let ownerShiftCalendarVersion = 0;
let ownerBookingsCalendarVersion = 0;
let ownerShiftDayData = null;
let ownerBookingsDayData = null;
let ownerShiftRequests = [];
let ownerShiftDeleteTarget = null;
let ownerShiftDeleteInFlight = false;
const bookingDay = byId('booking-day');
const bookingSlot = byId('booking-slot');
const bookingButton = byId('booking').querySelector('button[type="submit"]');
const driverDay = byId('driver-day');
let driverWorkspace = 'rides';
const driverDayReservations = byId('driver-day-reservations');
const driverDayReservationsTitle = driverDayReservations.querySelector('summary');
const driverDayReservationsContent = driverDayReservations.querySelector('.day-reservations-content');
const dayAvailabilityForm = byId('day-availability');
const dayAvailabilityDialog = byId('day-availability-dialog');
const dialogCapacitySection = byId('dialog-capacity-section');
const closeDayAvailability = byId('close-day-availability');
let availabilityEditorVersion = 0;
const dayAvailabilityMode = byId('day-availability-mode');
const dayAvailabilityRows = byId('day-availability-rows');
const quickShift = byId('quick-shift');
const quickShiftRows = byId('quick-shift-rows');
const quickShiftLegend = byId('quick-shift-legend');
const quickShiftSelectionText = byId('quick-shift-selection');
const quickShiftHelp = byId('quick-shift-help');
const quickShiftSubmit = quickShift.querySelector('[type="submit"]');
const removeDraftShift = byId('remove-draft-shift');
let quickShiftSelections = [];
const quickShiftSelectionsByDay = new Map();
let quickShiftDay = '';
let quickShiftSelectionVersion = 0;
const shiftDraftSection = byId('shift-draft');
const shiftDraftList = byId('shift-draft-list');
const shiftDraftSubmit = byId('submit-shift-draft');
let shiftDraftSelections = [];
let shiftDraftSending = false;
let editingShiftDraftIndex = null;
let driverShiftRequests = [];
const showCopyShifts = byId('show-copy-shifts');
const copyShiftsForm = byId('copy-shifts');
const copyFrom = copyShiftsForm.elements.namedItem('from');
const copyTo = copyShiftsForm.elements.namedItem('to');
const copyDateFormat = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'full', timeZone: 'Europe/Prague' });
const copyDateLabel = (day) => copyDateFormat.format(new Date(`${day}T12:00:00Z`));
const ownerShiftDay = byId('owner-shift-day');
const ownerBookingsDay = byId('owner-booking-day');
const ownerShiftDriverFilter = byId('owner-shift-driver-filter');
const ownerBookingDriver = byId('owner-booking-driver');
const ownerSource = byId('owner-source');
const ownerShiftDriver = byId('owner-shift-driver');
const ownerShiftVehicle = byId('owner-shift-vehicle');
const ownerShiftForm = byId('owner-shift');
const ownerShiftSubmit = byId('owner-shift-submit');
const ownerShiftCancel = byId('owner-shift-cancel');
const ownerShiftDeleteDialog = byId('owner-shift-delete-dialog');
const ownerShiftDeleteSummary = byId('owner-shift-delete-summary');
const ownerShiftDeleteConfirm = byId('owner-shift-delete-confirm');
const ownerShiftDeleteCancel = byId('owner-shift-delete-cancel');
const ownerDayReservations = byId('owner-day-reservations');
const ownerDayReservationsTitle = byId('owner-day-reservations-title');
const ownerDayReservationsContent = byId('owner-day-reservations-content');
const ownerShiftDayDetails = byId('owner-shift-day-details');
const ownerShiftDayTitle = byId('owner-shift-day-title');
const today = localDay(Date.now());
bookingDay.min = today;
bookingDay.max = shiftDay(today, bookingDays);
bookingDay.value = today;
driverDay.value = today;
ownerShiftDay.value = today;
ownerBookingsDay.value = today;
let overviewDrivers = [];
let fleetVehicles = [];
let localFleet = false;
let fleetVersion = 0;
let assignmentsVersion = '';
let assignmentsRequest = 0;
const overview = (role, from, to) => api(`${role}-calendar-overview?${new URLSearchParams({ from, to })}`);
const driverMonthSummary = createShiftCalendar(byId('driver-month-summary'), {
  input: driverDay,
  load: (from, to) => overview('driver', from, to),
  views: ['month'],
  compactMonth: true,
  compactMonthLabel: 'Schválená směna',
  compactShiftMarker: () => ({ text: '✓', title: 'Mám schválenou směnu', className: 'shift-calendar-shift-approved' }),
  showBookings: () => false,
  onSelectDay: (day) => {
    void driverShiftOverview.refresh().then(() => {
      if (driverDay.value !== day || driverWorkspace !== 'shifts') return;
      const cell = byId('driver-shift-overview').querySelector(`[data-day="${day}"]`);
      (cell ?? byId('driver-shift-overview')).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  },
  onError: (error) => { if (error.status === 401) accountError('shift-status', error, accountVersion); },
});
const driverShiftOverview = createShiftCalendar(byId('driver-shift-overview'), {
  input: driverDay,
  load: async (from, to) => {
    const shifts = driverWorkspace === 'shifts';
    const [calendar, fleet] = await Promise.all([
      overview('driver', from, to),
      shifts ? api(`driver-fleet-calendar?${new URLSearchParams({ from, to })}`) : Promise.resolve(null),
    ]);
    return fleet ? { ...calendar, vehicleDays: fleet.days } : calendar;
  },
  dayDetails: driverDayReservations,
  showBookings: () => driverWorkspace === 'rides',
  showFleet: () => driverWorkspace === 'shifts',
  compactMonth: true,
  compactMonthLabel: 'Moje směna',
  compactShiftMarker: () => ({ text: '✓', title: 'Mám schválenou směnu', className: 'shift-calendar-shift-approved' }),
  dayMarkers: (day) => {
    const start = pragueInstants(`${day}T00:00`)[0];
    const end = pragueInstants(`${shiftDay(day)}T00:00`)[0];
    const staged = [
      ...shiftDraftSelections.flatMap((shift, index) => index === editingShiftDraftIndex ? [] : [{
        ...shift, onClick: () => editShiftDraft(index),
      }]),
      ...quickShiftSelections,
      ...[...quickShiftSelectionsByDay.values()].flat()]
      .filter((shift) => shift.preview !== false && shift.startAt < end && shift.endAt > start)
      .map((shift) => ({ ...shift, kind: 'request-draft', label: 'Rozpracovaná žádost' }));
    const pending = driverShiftRequests.filter(({ status }) => status === 'pending')
      .flatMap((request) => {
        const intervals = request.kind === 'add' && Array.isArray(request.payload.shifts)
          ? request.payload.shifts
          : request.kind === 'remove' ? [request.payload.shift]
            : request.kind === 'add' ? [request] : [];
        return intervals.filter((shift) => shift && shift.startAt < end && shift.endAt > start)
          .map((shift) => ({
            ...shift,
            kind: 'request-pending',
            label: request.kind === 'remove' ? 'Čeká na schválení zrušení' : 'Čeká na schválení',
          }));
      });
    return [...staged, ...pending];
  },
  onEditDay: (day) => void openDayAvailability(day),
  onSelectFree: (day, interval) => void openDayAvailability(day, interval),
  onError: (error) => { if (error.status === 401) accountError('shift-status', error, accountVersion); },
});
const ownerShiftOverview = createShiftCalendar(byId('owner-shift-overview'), {
  input: ownerShiftDay, load: (from, to) => overview('owner', from, to),
  selectedDriver: () => ownerShiftDriverFilter.value,
  compactMonth: true,
  compactMonthLabel: 'Řidiči ve směně · červená = žádost · * = celý den',
  compactShiftMarker: ({ drivers, pendingDrivers }) => ({
    lines: [...drivers, ...pendingDrivers],
    title: [
      drivers.length && `Ve směně: ${drivers.map(({ name, fullDay }) => `${name}${fullDay ? ' (celý den)' : ''}`).join(', ')}`,
      pendingDrivers.length && `Čeká na schválení: ${pendingDrivers.map(({ name }) => name).join(', ')}`,
    ].filter(Boolean).join('. '),
  }),
  showBookings: () => false,
  showShifts: () => true,
  onSelectDay: () => {
    ownerShiftDayDetails.open = true;
    ownerShiftDayTitle.focus();
  },
  onDrivers(drivers) {
    overviewDrivers = drivers;
    syncOwnerDriverOptions();
  },
  onError: (error) => { if (error.status === 401) accountError('owner-shift-calendar-status', error, accountVersion); },
});
const ownerBookingsOverview = createShiftCalendar(byId('owner-booking-overview'), {
  input: ownerBookingsDay, load: (from, to) => overview('owner', from, to),
  dayDetails: ownerDayReservations,
  selectedDriver: () => ownerBookingDriver.value,
  bookingItems: (bookings) => filterOwnerBookings(bookings, ownerBookingDriver.value, ownerSource.value),
  showShifts: () => false,
  onPeriod: renderOwnerPeriodTimelines,
  onDrivers(drivers) {
    overviewDrivers = drivers;
    syncOwnerDriverOptions();
  },
  onError: (error) => { if (error.status === 401) accountError('owner-booking-calendar-status', error, accountVersion); },
});

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const formatAt = (at) => dateFormat.format(new Date(at));
const hasTimeRanges = (mode) => mode === 'available' || mode === 'unavailable';

function availabilityDescription(availability, shifts) {
  if (!availability) return shifts.length ? 'Směny bez uloženého pravidla dne' : 'Dostupnost zatím nezadaná';
  const { mode, ranges } = availability;
  const times = ranges.map(({ from, to }) => `${from}–${to === '00:00' ? '23:59' : to}`).join(', ');
  if (mode === 'all-day') return 'Můžu celý den';
  if (mode === 'off') return 'Celý den nemůžu';
  return mode === 'available' ? `Můžu: ${times}` : `Můžu celý den kromě: ${times}`;
}

function bookingSourceBadge(source) {
  const badge = document.createElement('span');
  badge.className = 'booking-source';
  badge.dataset.source = source;
  badge.textContent = source === 'app-demo' ? 'Aplikace · DEMO – nevyjíždět'
    : source === 'app' ? 'Aplikace'
      : source === 'web' ? 'Web · taxametr / dohoda'
        : source === 'phone' ? 'Telefon · taxametr' : 'Rezervační kalendář';
  return badge;
}

function bookingNavigationLinks(address, coordinates, label) {
  const links = document.createElement('div');
  links.className = 'booking-navigation-links';
  const mapy = Array.isArray(coordinates) && coordinates.length === 2 &&
    coordinates.every(Number.isFinite) && Math.abs(coordinates[0]) <= 180 && Math.abs(coordinates[1]) <= 90
    ? `https://mapy.com/fnc/v1/route?${new URLSearchParams({
      end: coordinates.join(','), routeType: 'car_fast', navigate: 'true',
    })}`
    : `https://mapy.com/fnc/v1/search?${new URLSearchParams({ query: address })}`;
  const google = `https://www.google.com/maps/dir/?${new URLSearchParams({
    api: '1', destination: address, travelmode: 'driving',
  })}`;
  for (const [service, url] of [['Mapy.com', mapy], ['Google Maps', google]]) {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.textContent = service;
    link.setAttribute('aria-label', `Navigovat ${label} přes ${service}`);
    links.append(link);
  }
  return links;
}

function bookingDeliveryControls(booking, owner) {
  const section = document.createElement('section');
  section.className = 'booking-delivery';
  const label = document.createElement('label');
  label.className = 'booking-delivery-checkbox';
  const checkbox = document.createElement('input');
  checkbox.type = 'checkbox';
  checkbox.checked = Boolean(booking.deliveredAt);
  checkbox.disabled = Boolean(booking.deliveredAt || booking.cancelledAt) || Date.parse(booking.pickupAt) > Date.now();
  label.append(checkbox, ' Odvezl/a jsem zákazníka');
  const status = document.createElement('p');
  status.className = 'booking-delivery-status';
  status.setAttribute('role', 'status');
  const updateStatus = () => {
    status.textContent = booking.deliveredAt
      ? `Zákazníka odvezl/a ${booking.deliveredByName || booking.deliveredBy} · ${formatAt(booking.deliveredAt)}.`
      : 'Po označení se uloží, kdo a kdy zákazníka odvezl/a.';
  };
  updateStatus();
  if (!booking.deliveredAt && Date.parse(booking.pickupAt) > Date.now()) {
    status.textContent = 'Označit lze nejdříve v čase vyzvednutí.';
  }
  section.append(label, status);
  checkbox.addEventListener('change', async () => {
    if (!checkbox.checked) return;
    const version = accountVersion;
    checkbox.disabled = true;
    status.classList.remove('error');
    status.textContent = 'Ukládám záznam…';
    try {
      const result = await api('booking-delivered', 'POST', { id: booking.id });
      if (version !== accountVersion) return;
      Object.assign(booking, result);
      updateStatus();
      if (owner) await loadBookings();
    } catch (error) {
      if (version !== accountVersion) return;
      checkbox.checked = false;
      checkbox.disabled = Date.parse(booking.pickupAt) > Date.now();
      status.classList.add('error');
      status.textContent = error.message;
    }
  });
  return section;
}

function originalBookingPrice({ priceCzk, source }) {
  if (source === 'web') return 'Dle taxametru / telefonické dohody';
  return priceCzk === null ? 'Nevypočítána' : `${priceCzk.toLocaleString('cs-CZ')} Kč`;
}

function bookingPaymentDescription({ source, paymentMode, paymentState, paymentAmountCzk, paymentOrderNumber, latePayment }) {
  if (!paymentMode) return '—';
  const mode = { 'card-now': 'Kartou hned', 'card-later': 'Kartou později', cash: 'Hotově' }[paymentMode];
  const state = { paid: source === 'app-demo' ? 'Zaplaceno (DEMO)' : 'Zaplaceno', unpaid: 'Nezaplaceno', cash: 'Platba při jízdě',
    held: 'Termín podržen – čeká na platbu', expired: 'Termín uvolněn – bez platby', 'late-paid': 'Pozdní platba',
    'cash-agreed': 'Domluvena hotovost', 'no-answer': 'Zrušeno – zákazník nezvedl telefon' }[paymentState];
  return `${mode} · ${state}${paymentAmountCzk == null ? '' : ` · ${paymentAmountCzk.toLocaleString('cs-CZ')} Kč`}`
    + (latePayment ? ` · Pozdní platbu ověřte v GP webpay (č. ${paymentOrderNumber})` : '');
}

function bookingItem(booking) {
  const item = document.createElement('li');
  item.className = 'owner-booking-card';
  const header = document.createElement('div');
  header.className = 'owner-booking-card-header';
  const title = document.createElement('h3');
  title.textContent = `Rezervace č. ${booking.id} · ${formatAt(booking.pickupAt)}`;
  header.append(bookingSourceBadge(booking.source), title);
  const details = document.createElement('dl');
  details.className = 'owner-booking-details';
  const addLine = (label, content) => {
    const row = document.createElement('div');
    row.className = 'day-booking-info-row';
    const term = document.createElement('dt');
    term.textContent = label;
    const value = document.createElement('dd');
    if (typeof content === 'string') value.textContent = content;
    else value.append(content);
    row.append(term, value);
    details.append(row);
  };
  if (booking.driverName) addLine('Řidič', booking.driverName);
  addLine('Zákazník', booking.customer);
  addLine('Telefon', booking.phone);
  const pickup = document.createElement('div');
  pickup.className = 'owner-booking-address';
  const pickupAddress = document.createElement('span');
  pickupAddress.textContent = booking.pickup;
  pickup.append(pickupAddress, bookingNavigationLinks(booking.pickup, booking.pickupCoordinates, 'k vyzvednutí'));
  addLine('Odkud', pickup);
  addLine('Kam', booking.destination);
  addLine('Původní kalkulace', originalBookingPrice(booking));
  addLine('Platba', bookingPaymentDescription(booking));
  if (booking.endAt) {
    const occupancy = booking.dropoffAt
      ? `Odhad vysazení ${formatAt(booking.dropoffAt)} · návrat ${formatAt(booking.endAt)}`
      : formatRange({ startAt: booking.busyFrom, endAt: booking.endAt });
    addLine(booking.dropoffAt ? 'Odhad jízdy' : 'Obsazení řidiče', occupancy);
  }
  if (booking.note) addLine('Poznámka', booking.note);
  if (booking.deliveredAt) {
    addLine('Odvezl/a', `${booking.deliveredByName || booking.deliveredBy} · ${formatAt(booking.deliveredAt)}`);
  }
  if (booking.cancelledAt) {
    addLine('Stav', booking.cancelledByOwner ? 'Zrušeno majitelem' : 'Zrušeno');
  }
  item.append(header, details);
  return item;
}

function calendarList(section, title, items, empty) {
  const heading = document.createElement('h4');
  heading.textContent = title;
  const list = document.createElement('ul');
  list.append(...(items.length ? items : [empty]).map((item) => typeof item === 'string' ? listItem(item) : item));
  section.append(heading, list);
}

const ownerDayFormat = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'long', timeZone: 'Europe/Prague' });
const calendarShortDate = new Intl.DateTimeFormat('cs-CZ', { day: 'numeric', month: 'numeric', timeZone: 'Europe/Prague' });

function calendarTime(at, day) {
  const local = localMinute(at);
  const time = local.slice(-5);
  const instants = pragueInstants(local);
  const zone = instants.length > 1 ? (Math.floor(Date.parse(at) / 60000) * 60000 === Date.parse(instants[0]) ? ' (letní)' : ' (zimní)') : '';
  return `${local.slice(0, 10) === day ? '' : `${calendarShortDate.format(new Date(at))} `}${time}${zone}`;
}

function countLabel(count, singular, few, plural) {
  const lastTwo = count % 100;
  const last = count % 10;
  const noun = count === 1 ? singular
    : last >= 2 && last <= 4 && !(lastTwo >= 12 && lastTwo <= 14) ? few : plural;
  return `${count} ${noun}`;
}

function renderOwnerDayReservations(calendar) {
  const names = new Map(calendar.drivers.map(({ username, name }) => [username, name]));
  const bookings = filterOwnerBookings([
    ...calendar.drivers.flatMap((driver) => driver.bookings), ...calendar.unassigned,
  ], ownerBookingDriver.value, ownerSource.value);
  const entries = bookings.map((booking) => ({ booking, driver: names.get(booking.driver) ?? 'Nepřiděleno' }));
  const timeline = document.createElement('details');
  timeline.className = 'owner-day-timeline';
  const summary = document.createElement('summary');
  summary.textContent = 'Hodinová osa dne';
  const content = document.createElement('div');
  timeline.append(summary, content);
  renderDayReservations(calendar.date, entries, [], summary, content, true);
  summary.textContent = 'Hodinová osa dne';
  ownerDayReservationsTitle.textContent = `Rezervace na ${ownerDayFormat.format(new Date(`${calendar.date}T12:00:00Z`))} · ${entries.length}`;
  ownerDayReservationsContent.replaceChildren(timeline);
}

function renderOwnerPeriodTimelines(period) {
  const root = byId('owner-period-timelines');
  root.replaceChildren();
  if (!period || period.view === 'month') return;
  const names = new Map(period.drivers.map(({ username, name }) => [username, name]));
  const bookings = filterOwnerBookings(period.bookings, ownerBookingDriver.value, ownerSource.value);
  const entries = bookings.map((booking) => ({
    booking, driver: booking.driver ? names.get(booking.driver) ?? booking.driver : 'Nepřiděleno',
  }));
  root.className = period.view === 'week' ? 'owner-period-timelines owner-period-week' : 'owner-period-timelines';
  for (let day = period.start; day < period.end; day = shiftDay(day)) {
    const section = document.createElement('section');
    const heading = document.createElement('h3');
    const content = document.createElement('div');
    renderDayReservations(day, entries, [], heading, content, true, true);
    section.append(heading, content);
    root.append(section);
  }
}

const phonePickup = byId('phone-booking').elements.namedItem('pickupAt');
const phoneForm = phonePickup.form;
let routeRequest = 0;
let routeTimer;
let manualPhoneTimes = false;
let phoneRoute;
let routeController;
function invalidatePhoneRoute() {
  routeRequest++;
  routeController?.abort();
  clearTimeout(routeTimer);
  phoneRoute = null;
  byId('apply-phone-route').hidden = true;
}
function applyPhoneRoute() {
  if (!phoneRoute) return;
  const start = localMinute(phoneRoute.busyFrom);
  const end = localMinute(phoneRoute.endAt);
  if (pragueInstants(start).length !== 1 || pragueInstants(end).length !== 1) {
    message('phone-route-status', 'Výjezd nebo návrat je při změně času nejednoznačný. Vyplňte časy ručně.', true);
    return;
  }
  phoneForm.elements.namedItem('startAt').value = start;
  phoneForm.elements.namedItem('endAt').value = end;
  manualPhoneTimes = false;
  byId('apply-phone-route').hidden = true;
}
async function calculatePhoneRoute() {
  invalidatePhoneRoute();
  const version = routeRequest;
  const pickupCoords = addressCoordinates(phoneForm.elements.namedItem('pickup'));
  const destinationCoords = addressCoordinates(phoneForm.elements.namedItem('destination'));
  if (!pickupCoords || !destinationCoords || !phonePickup.value ||
      (user?.role === 'owner' && !byId('phone-driver').value)) {
    message('phone-route-status', 'Pro automatický návrh vyberte obě adresy z Mapy.com, řidiče a čas vyzvednutí. Časy můžete zadat i ručně.');
    return;
  }
  const reserve = phoneForm.elements.namedItem('reserveMinutes');
  if (!reserve.reportValidity()) return;
  const instants = pragueInstants(phonePickup.value);
  if (instants.length !== 1) {
    message('phone-route-status', 'Čas vyzvednutí není při změně času jednoznačný nebo neexistuje.', true);
    return;
  }
  message('phone-route-status', 'Počítám trasu přes základnu řidiče…');
  const controller = new AbortController();
  routeController = controller;
  try {
    const response = await fetch('/api/phone-route-plan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(65000)]),
      body: JSON.stringify({ pickupCoords, destinationCoords, pickupAt: instants[0],
        driver: user?.role === 'owner' ? byId('phone-driver').value : user?.username,
        reserveMinutes: Number(reserve.value) }),
    });
    const result = await response.json();
    if (!response.ok) throw new ApiError(response.status, result.error ?? 'Výpočet trasy není dostupný.');
    if (version !== routeRequest) return;
    phoneRoute = result;
    const base = dispatchBases.find(({ id }) => id === result.baseId)?.name;
    message('phone-route-status', `${base} · výjezd ${formatAt(result.busyFrom)} · vyzvednutí ${formatAt(result.pickupAt)} · příjezd do cíle ${formatAt(result.dropoffAt)} · návrat ${formatAt(result.endAt)}. ${result.estimateNotice ?? ''}`
      + (manualPhoneTimes ? ' Ručně upravené časy zůstaly zachovány. Návrh můžete použít tlačítkem.' : ''));
    if (manualPhoneTimes) byId('apply-phone-route').hidden = false;
    else applyPhoneRoute();
  } catch (error) {
    if (controller.signal.aborted || version !== routeRequest) return;
    accountError('phone-route-status', error, accountVersion);
  }
}
function schedulePhoneRoute() {
  invalidatePhoneRoute();
  message('phone-route-status', 'Údaje se změnily. Přepočítávám návrh; ruční časy se nepřepíšou.');
  routeTimer = setTimeout(() => void calculatePhoneRoute(), 400);
}
for (const name of ['pickup', 'destination']) {
  phoneForm.elements.namedItem(name).addEventListener('input', () => {
    invalidatePhoneRoute();
    message('phone-route-status', 'Adresa se změnila. Pro nový návrh ji vyberte z Mapy.com nebo upravte časy ručně.');
  });
  phoneForm.elements.namedItem(name).addEventListener('address-selected', schedulePhoneRoute);
}
for (const name of ['startAt', 'endAt']) {
  phoneForm.elements.namedItem(name).addEventListener('input', () => { manualPhoneTimes = true; });
}
for (const name of ['pickupAt', 'driver', 'reserveMinutes']) {
  phoneForm.elements.namedItem(name).addEventListener('change', schedulePhoneRoute);
}
phoneForm.addEventListener('reset', () => {
  invalidatePhoneRoute();
  manualPhoneTimes = false;
  message('phone-route-status');
});
byId('calculate-phone-route').addEventListener('click', () => void calculatePhoneRoute());
byId('apply-phone-route').addEventListener('click', applyPhoneRoute);
phonePickup.addEventListener('change', () => {
  if (!phonePickup.value) return;
  const [pickup, repeated] = pragueInstants(phonePickup.value);
  if (!pickup || repeated) return;
  const start = phonePickup.form.elements.namedItem('startAt');
  const end = phonePickup.form.elements.namedItem('endAt');
  if (!start.value || start.value > phonePickup.value) start.value = phonePickup.value;
  const suggestedEnd = localMinute(addMinutes(pickup, 60));
  if ((!end.value || end.value <= phonePickup.value) && pragueInstants(suggestedEnd).length === 1) end.value = suggestedEnd;
});

function calendarAction(text, action) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = text;
  button.addEventListener('click', action);
  return button;
}

const dayBookingDialog = byId('day-booking-dialog');

function resetOwnerShiftEditor() {
  ownerShiftForm.reset();
  delete ownerShiftForm.dataset.shiftId;
  ownerShiftSubmit.textContent = 'Zadat směnu';
  ownerShiftCancel.hidden = true;
}

function editOwnerShift(shift) {
  if (Date.parse(shift.startAt) <= Date.now()) return;
  ownerShiftForm.dataset.shiftId = String(shift.id);
  ownerShiftDriver.value = shift.driver;
  updateOwnerVehicles(shift.vehicleId);
  ownerShiftForm.elements.namedItem('startAt').value = localMinute(shift.startAt);
  ownerShiftForm.elements.namedItem('endAt').value = localMinute(shift.endAt);
  ownerShiftSubmit.textContent = 'Uložit změnu směny';
  ownerShiftCancel.hidden = false;
  message('owner-shift-status', `Upravujete směnu zaměstnance ${shift.name}. Uložením změníte stávající směnu, nevytvoříte další.`);
  setOwnerWorkspace('shifts');
  const editorDetails = ownerShiftForm.closest('details');
  if (editorDetails) editorDetails.open = true;
  ownerShiftForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
  ownerShiftForm.elements.namedItem('startAt').focus();
}

function confirmOwnerShiftRemoval(shift) {
  if (Date.parse(shift.startAt) <= Date.now()) return;
  ownerShiftDeleteTarget = shift;
  const day = ownerShiftDayData?.date ?? localDay(Date.now());
  ownerShiftDeleteSummary.textContent = `${shift.name} · ${calendarTime(shift.startAt, day)}–${calendarTime(shift.endAt, day)}. Směna bude trvale odebrána.`;
  message('owner-shift-delete-status');
  ownerShiftDeleteDialog.showModal();
}

ownerShiftDeleteCancel.addEventListener('click', () => ownerShiftDeleteDialog.close());
ownerShiftDeleteDialog.addEventListener('cancel', (event) => {
  if (ownerShiftDeleteInFlight) event.preventDefault();
});
ownerShiftDeleteDialog.addEventListener('close', () => {
  ownerShiftDeleteTarget = null;
  message('owner-shift-delete-status');
});
ownerShiftDeleteConfirm.addEventListener('click', async () => {
  const shift = ownerShiftDeleteTarget;
  if (!shift || ownerShiftDeleteInFlight) return;
  const version = accountVersion;
  ownerShiftDeleteInFlight = true;
  ownerShiftDeleteConfirm.disabled = true;
  ownerShiftDeleteCancel.disabled = true;
  message('owner-shift-delete-status', 'Ruším směnu…');
  try {
    await api(`owner-shifts/${shift.id}`, 'DELETE');
    if (version !== accountVersion) return;
    ownerShiftDeleteDialog.close();
    await loadOwnerShiftCalendar();
    if (version === accountVersion && ownerShiftDayData) {
      message('owner-shift-calendar-status', `Směna zaměstnance ${shift.name} byla zrušena.`);
    }
  } catch (error) {
    accountError('owner-shift-delete-status', error, version);
  } finally {
    ownerShiftDeleteInFlight = false;
    ownerShiftDeleteConfirm.disabled = false;
    ownerShiftDeleteCancel.disabled = false;
  }
});

function openOwnerShift(shift, day, carry) {
  byId('day-booking-title').textContent = `Směna · ${shift.name}`;
  const details = byId('day-booking-details');
  details.replaceChildren();
  const range = document.createElement('p');
  range.className = 'day-booking-range';
  range.textContent = `${calendarTime(shift.startAt, day)}–${calendarTime(shift.endAt, day)}`;
  details.append(range);
  if (carry) {
    const continuation = document.createElement('p');
    continuation.textContent = carry;
    details.append(continuation);
  }
  if (Date.parse(shift.startAt) > Date.now()) {
    const edit = calendarAction('Upravit směnu', () => {
      dayBookingDialog.close();
      editOwnerShift(shift);
    });
    details.append(edit);
  }
  dayBookingDialog.showModal();
}

function openDayBooking({ booking, driver }, day, owner, carry) {
  byId('day-booking-title').textContent = `Rezervace č. ${booking.id}`;
  const details = byId('day-booking-details');
  const info = document.createElement('dl');
  info.className = 'day-booking-info';
  details.replaceChildren(bookingSourceBadge(booking.source), info);
  const addLine = (label, text, range = false) => {
    const row = document.createElement('div');
    row.className = 'day-booking-info-row';
    const term = document.createElement('dt');
    term.textContent = label;
    const value = document.createElement('dd');
    if (typeof text === 'string') value.textContent = text;
    else value.append(text);
    if (range) value.className = 'day-booking-range';
    row.append(term, value);
    info.append(row);
  };
  addLine('Vyzvednutí', calendarTime(booking.pickupAt, day));
  if (owner) addLine('Řidič', driver);
  addLine('Odkud', booking.pickup);
  addLine('Navigace k vyzvednutí', bookingNavigationLinks(booking.pickup, booking.pickupCoordinates, 'k vyzvednutí'));
  addLine('Kam', booking.destination);
  if (!owner) addLine('Navigace do cíle', bookingNavigationLinks(booking.destination, booking.destinationCoordinates, 'do cíle'));
  addLine('Zákazník', booking.customer);
  addLine('Telefon', booking.phone);
  if (booking.note) addLine('Poznámka', booking.note);
  if (booking.dropoffAt) {
    addLine('Odhad jízdy', `${calendarTime(booking.pickupAt, day)}–${calendarTime(booking.dropoffAt, day)}`, true);
  }
  if (booking.endAt) {
    addLine(booking.source === 'app-demo' ? 'Testovací blok' : 'Obsazení řidiče',
      `${calendarTime(booking.busyFrom, day)}–${calendarTime(booking.endAt, day)}`, true);
  }
  if (carry) addLine('Časový přesah', carry);
  details.append(bookingDeliveryControls(booking, owner));
  const edit = editBookingButton(booking);
  if (owner) {
    const actions = document.createElement('div');
    actions.className = 'day-booking-actions';
    for (const action of [edit, moveBookingButton(booking), cancelBookingButton(booking)]) {
      if (!action) continue;
      action.addEventListener('click', () => dayBookingDialog.close(), { capture: true });
      actions.append(action);
    }
    if (actions.childElementCount) details.append(actions);
  } else if (edit) {
    edit.addEventListener('click', () => dayBookingDialog.close(), { capture: true });
    const actions = document.createElement('div');
    actions.className = 'day-booking-actions';
    actions.append(edit);
    details.append(actions);
  }
  dayBookingDialog.showModal();
}

function dayTimelineRange(startAt, endAt, day, dayStart, dayEnd) {
  const startsEarlier = startAt < dayStart;
  const endsLater = endAt > dayEnd;
  const carry = [startsEarlier && 'Pokračuje z předchozího dne', endsLater && 'Přesahuje do dalšího dne'].filter(Boolean).join(' · ');
  const range = `${startsEarlier ? '↑ 00:00' : calendarTime(startAt, day)}–${endAt >= dayEnd ? '23:59' : calendarTime(endAt, day)}${endsLater ? ' ↓' : ''}`;
  return { range, carry };
}

function positionDayBlock(block, column, top, height) {
  block.style.gridColumn = `${column} / ${column + 1}`;
  block.style.insetBlockStart = `${top * 100}%`;
  block.style.blockSize = `${height * 100}%`;
}

function renderDayReservations(day, entries, shifts, title, content, owner = false, period = false) {
  const date = ownerDayFormat.format(new Date(`${day}T12:00:00Z`));
  const count = entries.filter(({ booking }) => localDay(booking.pickupAt) === day).length;
  title.textContent = `Rezervace na ${date} · ${count}`;
  const note = document.createElement('p');
  note.textContent = shifts.length
    ? 'Kliknutím na rezervaci nebo zelený pruh směny otevřete podrobnosti. Zelená označuje směnu, ne volný termín.'
    : 'Kliknutím na rezervaci otevřete podrobnosti.';
  const dayInput = owner ? ownerBookingsDay : driverDay;
  const navigation = document.createElement('div');
  navigation.className = 'day-hours-navigation';
  for (const [label, offset] of [['← Předchozí den', -1], ['Další den →', 1]]) {
    navigation.append(calendarAction(label, () => {
      dayInput.value = shiftDay(day, offset);
      dayInput.dispatchEvent(new Event('change'));
      title.focus();
    }));
  }
  content.replaceChildren(...(period ? [] : [note, navigation]));
  const viewport = document.createElement('div');
  viewport.className = 'day-hours';
  viewport.setAttribute('role', 'region');
  viewport.setAttribute('aria-label', 'Hodinový přehled rezervací');
  viewport.tabIndex = 0;
  const timeline = document.createElement('div');
  timeline.className = 'day-timeline';
  const hours = hoursOn(day);
  const dayStart = hours[0].start;
  const dayEnd = hours.at(-1).end;
  const { blocks, laneCount } = layoutDayBookings(entries, hours);
  const shiftLayout = layoutDayShifts(shifts, hours);
  timeline.style.setProperty('--hour-count', hours.length);
  timeline.style.setProperty('--lane-count', laneCount);
  timeline.style.setProperty('--shift-lane-count', shiftLayout.laneCount);
  for (const { label } of hours) {
    const row = document.createElement('div');
    row.className = 'day-hour';
    const controls = document.createElement('div');
    controls.className = 'day-hour-controls';
    const time = document.createElement('strong');
    time.textContent = label;
    controls.append(time);
    row.append(controls);
    timeline.append(row);
  }
  if (!blocks.length) {
    const empty = document.createElement('p');
    empty.textContent = 'V tento den nejsou žádné rezervace.';
    content.append(empty);
  }
  for (const { entry, lane, point, top, height } of blocks) {
    const { booking, driver } = entry;
    const { range, carry } = point
      ? { range: `Vyzvednutí ${calendarTime(booking.pickupAt, day)}`, carry: '' }
      : dayTimelineRange(booking.busyFrom, booking.endAt, day, dayStart, dayEnd);
    const description = `${booking.source === 'app-demo' ? 'DEMO · ' : ''}${booking.pickup} → ${booking.destination}${owner ? ` · ${driver}` : ''}`;
    const block = calendarAction('', () => openDayBooking(entry, day, owner, carry));
    block.className = 'day-booking-block';
    block.classList.toggle('day-booking-point', point);
    block.dataset.source = booking.source;
    positionDayBlock(block, lane + 2, top, height);
    block.setAttribute('aria-haspopup', 'dialog');
    block.title = `Rezervace č. ${booking.id} · ${range} · ${description}${carry ? ` · ${carry}` : ''}`;
    block.setAttribute('aria-label', block.title);
    const interval = document.createElement('strong');
    interval.textContent = range;
    const route = document.createElement('span');
    route.textContent = description;
    block.append(interval, route);
    timeline.append(block);
  }
  for (const { entry, lane, top, height } of shiftLayout.blocks) {
    const { startAt, endAt, name } = entry;
    const { carry } = dayTimelineRange(startAt, endAt, day, dayStart, dayEnd);
    const range = `${calendarTime(startAt, day)}–${calendarTime(endAt, day)}`;
    const label = `${owner ? `${name} · ` : ''}Ve směně ${range}`;
    const block = calendarAction('', () => {
      if (owner) {
        openOwnerShift(entry, day, carry);
        return;
      }
      byId('day-booking-title').textContent = 'Směna';
      const times = document.createElement('p');
      times.className = 'day-booking-range';
      times.textContent = range;
      const details = byId('day-booking-details');
      details.replaceChildren(times);
      if (carry) {
        const continuation = document.createElement('p');
        continuation.textContent = carry;
        details.append(continuation);
      }
      dayBookingDialog.showModal();
    });
    block.className = 'day-shift-block';
    block.title = `${label}${carry ? ` · ${carry}` : ''}`;
    block.setAttribute('aria-label', block.title);
    block.setAttribute('aria-haspopup', 'dialog');
    positionDayBlock(block, laneCount + lane + 2, top, height);
    timeline.append(block);
  }
  viewport.append(timeline);
  content.append(viewport);
}

function renderOwnerShiftDay(calendar) {
  const selected = ownerShiftDriverFilter.value;
  const day = calendar.date;
  const dayStart = pragueInstants(`${day}T00:00`)[0];
  const dayEnd = pragueInstants(`${shiftDay(day)}T00:00`)[0];
  const entries = calendar.drivers
    .filter(({ username }) => !selected || username === selected)
    .flatMap((driver) => driver.shifts
      .filter((shift) => shift.startAt < dayEnd && shift.endAt > dayStart)
      .map((shift) => ({ ...shift, driver: driver.username, name: driver.name, pending: false })))
    .concat((calendar.pendingShifts ?? []).filter(({ driver, startAt, endAt }) =>
      (!selected || driver === selected) && startAt < dayEnd && endAt > dayStart)
      .map((shift) => ({ ...shift, pending: true })))
    .sort((a, b) => a.startAt.localeCompare(b.startAt)
      || a.endAt.localeCompare(b.endAt) || a.name.localeCompare(b.name, 'cs'));
  const total = entries.length;
  const employeeCount = new Set(entries.map(({ driver }) => driver)).size;
  const date = ownerDayFormat.format(new Date(`${day}T12:00:00Z`));
  ownerShiftDayTitle.textContent = `Směny na ${date} · ${countLabel(total, 'směna', 'směny', 'směn')} · ${countLabel(employeeCount, 'zaměstnanec', 'zaměstnanci', 'zaměstnanců')}`;
  const root = byId('owner-shift-day-list');
  root.className = 'owner-shift-day-list';
  root.replaceChildren();
  if (!total) {
    const empty = document.createElement('p');
    empty.className = 'owner-shift-empty';
    empty.textContent = 'Na tento den nejsou naplánované ani čekající směny.';
    root.append(empty);
    return;
  }
  for (const shift of entries) {
    const vehicle = fleetVehicles.find(({ id }) => id === shift.vehicleId);
    const vehicleLabel = vehicle ? `${vehicle.name} (${vehicle.plate})${vehicle.unavailable ? ' · mimo provoz' : ''}`
      : shift.vehicleId ? `Vozidlo ${shift.vehicleId}` : 'Vozidlo neurčeno';
    const item = document.createElement('div');
    item.className = `owner-shift-entry${shift.pending ? ' owner-shift-entry-pending' : ''}`;
    const time = document.createElement('strong');
    time.className = 'owner-shift-entry-time';
    time.textContent = `${shift.name} · ${calendarTime(shift.startAt, day)}–${calendarTime(shift.endAt, day)}`;
    const vehicleLine = document.createElement('span');
    vehicleLine.className = 'owner-shift-entry-vehicle';
    vehicleLine.textContent = shift.pending ? 'Žádost čeká na schválení' : vehicleLabel;
    item.append(time, vehicleLine);
    if (Date.parse(shift.startAt) > Date.now()) {
      const actions = document.createElement('div');
      actions.className = 'owner-shift-entry-actions';
      if (shift.pending) {
        const request = ownerShiftRequests.find(({ id, status, kind }) =>
          id === shift.requestId && status === 'pending' && kind === 'add');
        const index = request
          ? ownerRequestIntervals(request).findIndex((interval) =>
            interval.startAt === shift.startAt && interval.endAt === shift.endAt)
          : -1;
        if (request && index >= 0) {
          const decide = (action) => (event) => {
            const button = event.currentTarget;
            void withButton(button, () => decideOwnerRequestItem(request, index, shift, action, {}, accountVersion));
          };
          actions.append(
            calendarAction('Upravit žádost', () => focusOwnerPendingShift(request, index)),
            calendarAction('Schválit', decide('approve')),
            calendarAction('Zamítnout', decide('reject')),
          );
        }
      } else {
        actions.append(
          calendarAction('Upravit směnu', () => editOwnerShift(shift)),
          calendarAction('Zrušit směnu', () => confirmOwnerShiftRemoval(shift)),
        );
      }
      if (actions.childElementCount) item.append(actions);
    }
    root.append(item);
  }
}

function renderOwnerBookingDayList() {
  if (!ownerBookingsDayData) return;
  const root = byId('owner-calendar');
  root.replaceChildren();
  const selected = ownerBookingDriver.value;
  const drivers = ownerBookingsDayData.drivers.filter(({ username }) => !selected || username === selected);
  for (const driver of drivers) {
    const bookings = filterOwnerBookings(driver.bookings, selected, ownerSource.value);
    if (!bookings.length) continue;
    const section = document.createElement('section');
    section.className = 'calendar-driver';
    const heading = document.createElement('h3');
    heading.textContent = driver.name;
    section.append(heading);
    calendarList(section, `Rezervace · ${bookings.length}`, bookings.map(ownerBookingItem), '');
    root.append(section);
  }
  const unassigned = filterOwnerBookings(ownerBookingsDayData.unassigned, selected, ownerSource.value);
  if (unassigned.length) calendarList(root, `Nepřiřazené rezervace · ${unassigned.length}`, unassigned.map(ownerBookingItem), '');
  const total = drivers.reduce((count, driver) => count + filterOwnerBookings(driver.bookings, selected, ownerSource.value).length, 0)
    + unassigned.length;
  message('owner-booking-calendar-status', `${total} rezervací${selected ? '' : ` · ${unassigned.length} nepřiřazených`}`);
}

function syncOwnerDriverOptions() {
  const selections = new Map([
    [ownerShiftDriverFilter, ownerShiftDriverFilter.value],
    [ownerBookingDriver, ownerBookingDriver.value],
    [ownerShiftDriver, ownerShiftDriver.value],
  ]);
  const drivers = new Map([
    ...overviewDrivers,
    ...(ownerShiftDayData?.drivers ?? []),
    ...(ownerBookingsDayData?.drivers ?? []),
  ].map(({ username, name }) => [username, name]));
  for (const [select, selected] of selections) {
    const prompt = select === ownerShiftDriver ? 'Vyberte řidiče' : 'Všichni řidiči';
    select.replaceChildren(new Option(prompt, ''), ...[...drivers].map(
      ([username, name]) => new Option(name, username)
    ));
    if (drivers.has(selected)) select.value = selected;
  }
  updateOwnerVehicles();
}

function updateOwnerVehicles(selected = ownerShiftVehicle.value) {
  const vehicles = fleetVehicles.filter((vehicle) => !vehicle.unavailable
    && vehicle.drivers.some(({ username }) => username === ownerShiftDriver.value));
  ownerShiftVehicle.replaceChildren(new Option('Vyberte vozidlo', ''),
    ...vehicles.map((vehicle) => new Option(`${vehicle.name} · ${vehicle.plate}`, vehicle.id)));
  if (vehicles.some(({ id }) => id === selected)) ownerShiftVehicle.value = selected;
}
ownerShiftDriver.addEventListener('change', () => updateOwnerVehicles(''));

function requestDescription(request) {
  if (request.kind === 'remove') return `Zrušení směny ${formatRange(request)}`;
  if (request.kind === 'add' && Array.isArray(request.payload.shifts)) {
    const count = request.payload.shifts.length;
    return `Nová žádost o ${count} ${count === 1 ? 'směnu' : count < 5 ? 'směny' : 'směn'}`;
  }
  if (request.kind === 'add') return `Nová směna ${formatRange(request)}`;
  const intervals = request.payload.intervals.map(formatRange).join('; ');
  return `Změna dne ${copyDateLabel(request.payload.day)}: ${intervals || 'volno'}`;
}

function ownerRequestIntervals(request) {
  if (request.kind === 'add') {
    return Array.isArray(request.payload.shifts) ? request.payload.shifts : [request];
  }
  if (request.kind === 'remove') return request.payload.shift ? [request.payload.shift] : [];
  return Array.isArray(request.payload.intervals) ? request.payload.intervals : [];
}

function renderOwnerPendingDialog(requests) {
  ownerPendingCount.textContent = countLabel(requests.length,
    'čekající žádost', 'čekající žádosti', 'čekajících žádostí');
  ownerPendingList.replaceChildren();
  for (const request of requests) {
    const item = document.createElement('li');
    item.className = 'owner-pending-request';
    const heading = document.createElement('h3');
    heading.textContent = `${request.name} · ${requestDescription(request)}`;
    const shifts = document.createElement('ul');
    for (const interval of ownerRequestIntervals(request)) shifts.append(listItem(formatRange(interval)));
    item.append(heading);
    if (shifts.childElementCount) item.append(shifts);
    ownerPendingList.append(item);
  }
}

function receiveOwnerPendingRequests(requests) {
  ownerShiftRequests = requests;
  if (ownerShiftDayData) renderOwnerShiftDay(ownerShiftDayData);
  const pending = requests.filter(({ status }) => status === 'pending');
  const unseen = pending.filter(({ id }) => !ownerPendingSeenIds.has(id));
  pending.forEach(({ id }) => ownerPendingSeenIds.add(id));
  renderOwnerPendingDialog(pending);
  if (!pending.length) {
    if (ownerPendingDialog.open) ownerPendingDialog.close();
    return;
  }
  if (unseen.length && !ownerPendingDialog.open) ownerPendingDialog.showModal();
}

function driverShiftApprovalStorageKey(username) {
  return `taxi-dispecink:approved-shifts:${username}`;
}

function readDriverShiftApprovalSeen(username) {
  try {
    return new Set((localStorage.getItem(driverShiftApprovalStorageKey(username)) ?? '').split('\n').filter(Boolean));
  } catch (error) {
    console.warn('Oznámení o schválených směnách nelze uložit v tomto prohlížeči.', error);
    return new Set();
  }
}

function saveDriverShiftApprovalSeen() {
  if (!driverShiftApprovalUsername) return;
  try {
    localStorage.setItem(driverShiftApprovalStorageKey(driverShiftApprovalUsername),
      [...driverShiftApprovalSeenIds].slice(-200).join('\n'));
  } catch (error) {
    console.warn('Oznámení o schválených směnách nelze uložit v tomto prohlížeči.', error);
  }
}

function renderDriverShiftApprovalDialog() {
  driverShiftApprovalList.replaceChildren();
  for (const notification of driverShiftApprovalQueue) {
    const item = document.createElement('li');
    item.className = 'driver-shift-approval-item';
    const heading = document.createElement('h3');
    heading.textContent = notification.kind === 'cancelled' ? 'Majitel zrušil směnu'
      : notification.kind === 'partial-approved' ? 'Část žádosti byla schválena' : 'Žádost o směnu byla schválena';
    item.append(heading);
    if (notification.kind === 'partial-approved') {
      const partial = document.createElement('p');
      partial.textContent = 'Ostatní úseky žádosti ještě čekají na rozhodnutí.';
      item.append(partial);
    } else if (notification.kind === 'cancelled') {
      const cancelled = document.createElement('p');
      cancelled.textContent = 'Tato směna již neplatí.';
      item.append(cancelled);
    }
    const shifts = document.createElement('ul');
    for (const shift of notification.shifts) shifts.append(listItem(formatRange(shift)));
    item.append(shifts);
    driverShiftApprovalList.append(item);
  }
}

function receiveDriverShiftApprovals(requests, cancellations) {
  const activeIds = new Set(driverShiftApprovalQueue.map(({ notificationId }) => notificationId));
  const approvals = requests.flatMap((request) => {
    const notifications = request.payload?.driverNotifications;
    return Array.isArray(notifications) ? notifications
      .filter(({ id, kind }) => id && ['approved', 'partial-approved'].includes(kind))
      .map((notification) => ({
        ...notification, notificationId: `${request.id}:${notification.id}:${notification.createdAt}`,
      })) : [];
  });
  const cancelled = cancellations.map(({ id, shift, createdAt }) => ({
    kind: 'cancelled', shifts: [shift], notificationId: `cancelled:${id}:${createdAt}`,
  }));
  const unseen = [...approvals, ...cancelled].filter(({ notificationId }) =>
    !driverShiftApprovalSeenIds.has(notificationId) && !activeIds.has(notificationId));
  if (!unseen.length) return;
  driverShiftApprovalQueue.push(...unseen);
  renderDriverShiftApprovalDialog();
  if (!driverShiftApprovalDialog.open) driverShiftApprovalDialog.showModal();
}

function acknowledgeDriverShiftApprovals() {
  driverShiftApprovalQueue.forEach(({ notificationId }) => driverShiftApprovalSeenIds.add(notificationId));
  driverShiftApprovalQueue = [];
  saveDriverShiftApprovalSeen();
}

driverShiftApprovalDialog.addEventListener('cancel', (event) => {
  event.preventDefault();
  acknowledgeDriverShiftApprovals();
  driverShiftApprovalDialog.close();
});

async function checkDriverShiftApprovals() {
  if (user?.role !== 'driver' || driverShiftApprovalPollInFlight) return;
  const token = driverShiftApprovalPollToken;
  const version = accountVersion;
  driverShiftApprovalPollInFlight = true;
  try {
    const [requests, cancellations] = await Promise.all([
      api('shift-requests'), api('driver-shift-notifications'),
    ]);
    if (token !== driverShiftApprovalPollToken || version !== accountVersion || user?.role !== 'driver') return;
    receiveDriverShiftApprovals(requests, cancellations);
    driverShiftApprovalPollErrorShown = false;
  } catch (error) {
    if (token === driverShiftApprovalPollToken && version === accountVersion
        && !driverShiftApprovalPollErrorShown) {
      driverShiftApprovalPollErrorShown = true;
      if (error instanceof ApiError && error.status === 401) accountError('shift-status', error, version);
      else console.error('Nepodařilo se ověřit schválení směn:', error);
    }
  } finally {
    if (token === driverShiftApprovalPollToken) driverShiftApprovalPollInFlight = false;
  }
}

function stopDriverShiftApprovalPolling() {
  driverShiftApprovalPollToken += 1;
  if (driverShiftApprovalPollTimer !== null) clearInterval(driverShiftApprovalPollTimer);
  driverShiftApprovalPollTimer = null;
  driverShiftApprovalPollInFlight = false;
  driverShiftApprovalPollErrorShown = false;
  driverShiftApprovalQueue = [];
  driverShiftApprovalUsername = '';
  driverShiftApprovalSeenIds.clear();
  if (driverShiftApprovalDialog.open) driverShiftApprovalDialog.close();
}

function startDriverShiftApprovalPolling(username) {
  driverShiftApprovalUsername = username;
  driverShiftApprovalSeenIds.clear();
  for (const id of readDriverShiftApprovalSeen(username)) driverShiftApprovalSeenIds.add(id);
  void checkDriverShiftApprovals();
  driverShiftApprovalPollTimer = setInterval(() => void checkDriverShiftApprovals(), 30000);
}

driverShiftApprovalClose.addEventListener('click', () => {
  acknowledgeDriverShiftApprovals();
  driverShiftApprovalDialog.close();
});
driverShiftApprovalOpen.addEventListener('click', () => {
  acknowledgeDriverShiftApprovals();
  driverShiftApprovalDialog.close();
  if (location.hash !== '#ridici') location.hash = '#ridici';
  setDriverWorkspace('shifts');
  void loadShifts();
  setTimeout(() => byId('shift-list').scrollIntoView({ behavior: 'smooth', block: 'center' }), 0);
});

async function checkOwnerPendingRequests() {
  if (user?.role !== 'owner' || ownerPendingPollInFlight) return;
  const token = ownerPendingPollToken;
  const version = accountVersion;
  ownerPendingPollInFlight = true;
  try {
    const requests = await api('owner-shift-requests');
    if (token !== ownerPendingPollToken || version !== accountVersion || user?.role !== 'owner') return;
    receiveOwnerPendingRequests(requests);
    if (ownerPendingPollErrorShown) message('owner-shift-requests-status');
    ownerPendingPollErrorShown = false;
  } catch (error) {
    if (token === ownerPendingPollToken && version === accountVersion && !ownerPendingPollErrorShown) {
      ownerPendingPollErrorShown = true;
      accountError('owner-shift-requests-status', error, version);
    }
  } finally {
    if (token === ownerPendingPollToken) ownerPendingPollInFlight = false;
  }
}

function stopOwnerPendingPolling() {
  ownerPendingPollToken += 1;
  if (ownerPendingPollTimer !== null) clearInterval(ownerPendingPollTimer);
  ownerPendingPollTimer = null;
  ownerPendingPollInFlight = false;
  ownerPendingPollErrorShown = false;
  ownerPendingSeenIds.clear();
  if (ownerPendingDialog.open) ownerPendingDialog.close();
}

function startOwnerPendingPolling() {
  ownerPendingSeenIds.clear();
  void checkOwnerPendingRequests();
  ownerPendingPollTimer = setInterval(() => void checkOwnerPendingRequests(), 30000);
}

ownerPendingClose.addEventListener('click', () => ownerPendingDialog.close());
ownerPendingDismiss.addEventListener('click', () => ownerPendingDialog.close());
ownerPendingOpen.addEventListener('click', () => {
  ownerPendingDialog.close();
  if (location.hash !== '#majitel') location.hash = '#majitel';
  setOwnerWorkspace('shifts');
  void loadOwnerShiftCalendar();
  setTimeout(() => {
    const heading = byId('shift-requests-title');
    heading.scrollIntoView({ behavior: 'smooth', block: 'center' });
    heading.focus({ preventScroll: true });
  }, 0);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    void checkOwnerPendingRequests();
    void checkDriverShiftApprovals();
  }
});

function renderShiftDraft() {
  shiftDraftList.replaceChildren();
  shiftDraftSection.hidden = !shiftDraftSelections.length;
  shiftDraftSubmit.disabled = shiftDraftSending || !shiftDraftSelections.length;
  byId('clear-shift-draft').disabled = shiftDraftSending || !shiftDraftSelections.length;
  shiftDraftSubmit.textContent = 'Odeslat žádost o dostupnost';
  for (const [index, selection] of shiftDraftSelections.entries()) {
    const item = document.createElement('li');
    item.className = 'account';
    const text = document.createElement('span');
    const day = localDay(selection.startAt);
    text.textContent = `${copyDateLabel(day)} · ${selection.vehicleName} · ${dayRange(day, selection)}`;
    const remove = calendarAction('Odebrat', () => {
      shiftDraftSelections.splice(index, 1);
      renderShiftDraft();
    });
    remove.disabled = shiftDraftSending;
    remove.setAttribute('aria-label', `Odebrat směnu ${copyDateLabel(day)} ${dayRange(day, selection)}`);
    item.append(text, remove);
    shiftDraftList.append(item);
  }
  driverShiftOverview.render();
}

function sortAndValidateShiftDraft(selections) {
  if (selections.length > maxShiftRequestItems) {
    throw new Error(`V jedné žádosti lze vybrat nejvýše ${maxShiftRequestItems} směn.`);
  }
  const next = [...selections].sort((a, b) => a.startAt.localeCompare(b.startAt));
  let latestEnd = '';
  for (const entry of next) {
    if (latestEnd && entry.startAt < latestEnd) {
      throw new Error('Tento čas se překrývá s jinou směnou ve vašem výběru.');
    }
    if (entry.endAt > latestEnd) latestEnd = entry.endAt;
  }
  return next;
}

function addShiftsToDraft(selections) {
  shiftDraftSelections = sortAndValidateShiftDraft([...shiftDraftSelections, ...selections]);
  renderShiftDraft();
}

function renderDriverRequests(requests, version) {
  const root = byId('shift-request-list');
  root.replaceChildren();
  if (!requests.length) {
    root.append(listItem('V tento den nemáte žádné žádosti.'));
    return;
  }
  const labels = { pending: 'Čeká na schválení', approved: 'Schváleno', rejected: 'Zamítnuto', withdrawn: 'Staženo' };
  for (const request of requests) {
    const item = listItem(`${requestDescription(request)} · ${labels[request.status]}`);
    item.classList.add(request.status === 'pending' ? 'capacity-request-pending'
      : request.status === 'approved' ? 'capacity-own' : 'shift-empty');
    if (request.kind === 'add' && Array.isArray(request.payload.shifts)) {
      const details = document.createElement('ul');
      for (const shift of request.payload.shifts) details.append(listItem(formatRange(shift)));
      item.append(details);
    }
    if (request.status === 'pending') {
      const button = calendarAction('Stáhnout žádost', () => withButton(button, async () => {
        try {
          await api(`shift-requests/${request.id}`, 'DELETE');
          await loadShifts();
          if (version === accountVersion) message('shift-status', 'Žádost byla stažena.');
        } catch (error) {
          accountError('shift-status', error, version);
        }
      }));
      item.append(button);
    }
    root.append(item);
  }
}

async function decideOwnerRequestItem(request, index, shift, action, replacement, version) {
  try {
    await api('owner-shift-requests/item', 'POST', {
      id: request.id, index, action,
      expectedStartAt: shift.startAt, expectedEndAt: shift.endAt,
      ...replacement,
    });
    if (version !== accountVersion) return;
    await loadOwnerShiftCalendar();
    if (version === accountVersion) {
      const status = action === 'approve' ? 'Jednotlivá směna byla schválena.'
        : action === 'reject' ? 'Jednotlivá směna byla zamítnuta.' : 'Čas směny byl upraven.';
      message('owner-shift-requests-status', status);
    }
  } catch (error) {
    accountError('owner-shift-requests-status', error, version);
  }
}

function focusOwnerPendingShift(request, index) {
  setOwnerWorkspace('shifts');
  const section = [...byId('owner-shift-requests').querySelectorAll('[data-request-id]')]
    .find((item) => item.dataset.requestId === String(request.id));
  const form = section?.querySelectorAll('.owner-request-shift-form')[index];
  if (!form) {
    message('owner-shift-requests-status', 'Žádost se mezitím změnila. Obnovte kalendář a zkuste to znovu.', true);
    return;
  }
  form.scrollIntoView({ behavior: 'smooth', block: 'center' });
  form.elements.namedItem('startAt').focus();
}

function renderOwnerRequests(requests, version) {
  const root = byId('owner-shift-requests');
  root.replaceChildren();
  if (!requests.length) {
    root.textContent = 'Žádné žádosti nečekají na schválení.';
    return;
  }
  for (const request of requests) {
    const section = document.createElement('section');
    section.className = 'calendar-driver';
    section.dataset.requestId = String(request.id);
    const heading = document.createElement('h4');
    heading.textContent = `${request.name} · ${requestDescription(request)}`;
    section.append(heading);
    if (request.kind === 'add') {
      const details = document.createElement('ul');
      details.className = 'owner-request-shifts';
      for (const [index, shift] of ownerRequestIntervals(request).entries()) {
        const item = document.createElement('li');
        item.className = 'owner-request-shift';
        const form = document.createElement('form');
        form.className = 'owner-request-shift-form';
        const fields = document.createElement('div');
        fields.className = 'owner-request-shift-fields';
        for (const [field, labelText, at] of [
          ['startAt', 'Od', shift.startAt], ['endAt', 'Do', shift.endAt],
        ]) {
          const label = document.createElement('label');
          label.textContent = labelText;
          const input = document.createElement('input');
          input.type = 'datetime-local';
          input.name = field;
          input.required = true;
          input.value = localMinute(at);
          label.append(input);
          fields.append(label);
        }
        const actions = document.createElement('div');
        actions.className = 'actions';
        const decideItem = (action, replacement = {}) =>
          decideOwnerRequestItem(request, index, shift, action, replacement, version);
        const save = document.createElement('button');
        save.type = 'submit';
        save.textContent = 'Uložit čas';
        const approveItem = calendarAction('Schválit', () => withButton(approveItem, () => decideItem('approve')));
        const rejectItem = calendarAction('Zamítnout', () => withButton(rejectItem, () => decideItem('reject')));
        form.addEventListener('submit', (event) => {
          event.preventDefault();
          void withButton(save, async () => {
            try {
              const values = formValues(form, ['startAt', 'endAt']);
              await decideItem('edit', values);
            } catch (error) {
              accountError('owner-shift-requests-status', error, version);
            }
          });
        });
        actions.append(save, approveItem, rejectItem);
        form.append(fields, actions);
        item.append(form);
        details.append(item);
      }
      section.append(details);
    }
    const decide = async (approved) => {
      try {
        await api('owner-shift-requests/decision', 'POST', {
          id: request.id, approved,
        });
        if (version !== accountVersion) return;
        await loadOwnerShiftCalendar();
        if (version === accountVersion) message('owner-shift-requests-status',
          approved ? 'Žádost byla schválena.' : 'Žádost byla zamítnuta.');
      } catch (error) {
        accountError('owner-shift-requests-status', error, version);
      }
    };
    const approve = calendarAction('Schválit', () => withButton(approve, () => decide(true)));
    const reject = calendarAction('Zamítnout', () => withButton(reject, () => decide(false)));
    section.append(approve, reject);
    root.append(section);
  }
}

function renderFleet(shifts, version) {
  const root = byId('fleet-status');
  root.replaceChildren();
  const unknown = shifts.filter(({ vehicleId }) => !vehicleId);
  if (unknown.length) {
    const note = document.createElement('p');
    note.textContent = `${unknown.length} budoucích směn nemá zaznamenané auto. Přiřaďte jim vozidlo úpravou směny; do té doby blokují schválení souběžných směn.`;
    root.append(note);
  }
  if (!fleetVehicles.length) root.append(listItem('Ve vozovém parku nejsou žádná vozidla.'));
  for (const vehicle of fleetVehicles) {
    const section = document.createElement('section');
    section.className = 'calendar-driver';
    const affected = shifts.filter(({ vehicleId }) => vehicleId === vehicle.id);
    const info = document.createElement('p');
    info.textContent = `${vehicle.name} · ${vehicle.plate} · ${vehicle.unavailable ? 'Mimo provoz' : 'Provozuschopné'} · budoucí směny: ${affected.length}`;
    section.append(info);
    for (const shift of affected) {
      const detail = document.createElement('p');
      detail.textContent = `${shift.driver} · ${formatRange(shift)}`;
      section.append(detail);
      for (const booking of shift.bookings) {
        const reservation = document.createElement('p');
        reservation.textContent = `Rezervace č. ${booking.id} · ${formatAt(booking.pickupAt)} · ${booking.customer}`;
        section.append(reservation);
      }
    }
    const button = calendarAction(vehicle.unavailable ? 'Označit provozuschopné' : 'Odstavit z provozu',
      () => withButton(button, async () => {
        try {
          const result = await api('fleet-status', 'PUT', { vehicleId: vehicle.id, unavailable: !vehicle.unavailable });
          if (version !== accountVersion) return;
          await loadOwnerShiftCalendar();
          if (version === accountVersion) message('fleet-status-message',
            `Stav vozidla byl změněn. Dotčené směny: ${result.affected.length}; přidělené rezervace zůstaly zachované.`);
        } catch (error) {
          accountError('fleet-status-message', error, version);
        }
      }));
    section.append(button);
    if (localFleet) {
      const edit = calendarAction('Upravit vozidlo', () => {
        const form = byId('local-fleet-form');
        form.dataset.vehicleId = vehicle.id;
        form.elements.namedItem('name').value = vehicle.name;
        form.elements.namedItem('plate').value = vehicle.plate;
        const assigned = new Set(vehicle.drivers.map(({ username }) => username));
        for (const option of byId('local-fleet-drivers').options) option.selected = assigned.has(option.value);
        byId('local-fleet-cancel').hidden = false;
        form.elements.namedItem('name').focus();
      });
      const remove = calendarAction('Odebrat vozidlo', () => withButton(remove, async () => {
        if (!window.confirm(`Odebrat vozidlo ${vehicle.name} (${vehicle.plate})?`)) return;
        try {
          await api('local-fleet/remove', 'POST', { id: vehicle.id });
          if (version !== accountVersion) return;
          await loadOwnerShiftCalendar();
          message('fleet-status-message', 'Vozidlo bylo odebráno.');
        } catch (error) {
          accountError('fleet-status-message', error, version);
        }
      }));
      section.append(edit, remove);
    }
    root.append(section);
  }
}

function resetLocalFleetForm() {
  const form = byId('local-fleet-form');
  form.reset();
  delete form.dataset.vehicleId;
  byId('local-fleet-cancel').hidden = true;
}
byId('local-fleet-cancel').addEventListener('click', resetLocalFleetForm);
byId('local-fleet-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  void withButton(button, async () => {
    const version = accountVersion;
    const data = new FormData(form);
    try {
      await api('local-fleet', 'PUT', {
        ...(form.dataset.vehicleId ? { id: form.dataset.vehicleId } : {}),
        name: data.get('name'), plate: data.get('plate'), drivers: data.getAll('drivers'),
      });
      if (version !== accountVersion) return;
      resetLocalFleetForm();
      await loadOwnerShiftCalendar();
      message('fleet-status-message', 'Vozidlo bylo uloženo.');
    } catch (error) {
      accountError('fleet-status-message', error, version);
    }
  });
});

async function loadFleetAndRequests() {
  const version = accountVersion;
  const request = ++fleetVersion;
  const [fleetResult, requestResult] = await Promise.allSettled([api('fleet-status'), api('owner-shift-requests')]);
  if (version !== accountVersion || request !== fleetVersion || user?.role !== 'owner') return;
  if (fleetResult.status === 'fulfilled') {
    fleetVehicles = fleetResult.value.vehicles;
    localFleet = fleetResult.value.local;
    const select = byId('local-fleet-drivers');
    const selected = new Set([...select.selectedOptions].map((option) => option.value));
    select.replaceChildren(...fleetResult.value.drivers.map(({ username, name }) => new Option(name, username)));
    for (const option of select.options) option.selected = selected.has(option.value);
    byId('local-fleet-form').hidden = !localFleet;
    renderFleet(fleetResult.value.shifts, version);
    if (ownerShiftDayData) renderOwnerShiftDay(ownerShiftDayData);
    message('fleet-status-message');
  } else {
    fleetVehicles = [];
    byId('local-fleet-form').hidden = true;
    byId('fleet-status').replaceChildren();
    accountError('fleet-status-message', fleetResult.reason, version);
  }
  updateOwnerVehicles();
  if (requestResult.status === 'fulfilled') {
    ownerShiftRequests = requestResult.value;
    renderOwnerRequests(requestResult.value, version);
    receiveOwnerPendingRequests(requestResult.value);
    if (ownerPendingPollErrorShown) message('owner-shift-requests-status');
    ownerPendingPollErrorShown = false;
  }
  else accountError('owner-shift-requests-status', requestResult.reason, version);
}

async function loadOwnerShiftCalendar() {
  const version = accountVersion;
  const request = ++ownerShiftCalendarVersion;
  const fleetLoad = loadFleetAndRequests();
  void ownerShiftOverview.refresh();
  ownerShiftDayData = null;
  byId('owner-shift-day-list').replaceChildren();
  const day = ownerShiftDay.value;
  if (!day) {
    message('owner-shift-calendar-status', 'Vyberte den přehledu.');
    return;
  }
  message('owner-shift-calendar-status', 'Načítám směny…');
  try {
    const calendar = await api(`owner-calendar?date=${encodeURIComponent(day)}`);
    if (version !== accountVersion || request !== ownerShiftCalendarVersion) return;
    ownerShiftDayData = calendar;
    syncOwnerDriverOptions();
    renderOwnerShiftDay(calendar);
    message('owner-shift-calendar-status');
    await fleetLoad;
  } catch (error) {
    if (version === accountVersion && request === ownerShiftCalendarVersion) {
      byId('owner-shift-day-list').textContent = 'Směny se nepodařilo načíst. Zkuste obnovit kalendář.';
      accountError('owner-shift-calendar-status', error, version);
    }
  }
}

async function loadOwnerBookingsCalendar() {
  const version = accountVersion;
  const request = ++ownerBookingsCalendarVersion;
  void ownerBookingsOverview.refresh();
  ownerBookingsDayData = null;
  byId('owner-calendar').replaceChildren();
  ownerDayReservationsTitle.textContent = 'Rezervace vybraného dne';
  const day = ownerBookingsDay.value;
  if (!day) {
    ownerDayReservationsContent.textContent = 'Vyberte den v kalendáři.';
    message('owner-booking-calendar-status', 'Vyberte den přehledu.');
    return;
  }
  ownerDayReservationsContent.textContent = 'Načítám rezervace…';
  message('owner-booking-calendar-status', 'Načítám rezervace…');
  try {
    const calendar = await api(`owner-calendar?date=${encodeURIComponent(day)}`);
    if (version !== accountVersion || request !== ownerBookingsCalendarVersion) return;
    ownerBookingsDayData = calendar;
    syncOwnerDriverOptions();
    renderOwnerDayReservations(calendar);
    renderOwnerBookingDayList();
    ownerBookingsOverview.render();
  } catch (error) {
    if (version === accountVersion && request === ownerBookingsCalendarVersion) {
      ownerDayReservationsContent.textContent = 'Rezervace dne se nepodařilo načíst. Zkuste obnovit kalendář.';
      accountError('owner-booking-calendar-status', error, version);
    }
  }
}

async function loadOwnerCalendar() {
  await Promise.all([loadOwnerShiftCalendar(), loadOwnerBookingsCalendar()]);
}

async function api(path, method = 'GET', body) {
  let response;
  try {
    response = await fetch(`/api/${path}`, {
      method,
      ...(body === undefined ? {} : {
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
    });
  } catch (error) {
    throw new Error('Nepodařilo se připojit k dispečinku.', { cause: error });
  }
  if (response.status === 204) return response.headers.has('X-Shift-Sms-Warning')
    ? { smsWarning: 'Žádost je uložená, ale SMS majiteli se nepodařilo odeslat.' } : undefined;
  const data = await response.json();
  if (!response.ok) throw new ApiError(response.status, data.error);
  return data;
}

function message(id, text = '', failed = false) {
  const element = byId(id);
  element.textContent = text;
  element.classList.toggle('error', failed);
}

function showError(id, error) {
  message(id, error.message, true);
}

function voucherJpegButton(voucher, statusId) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = 'Stáhnout JPG';
  button.title = 'Obrázek obsahuje celý kód poukazu; zveřejněním umožníte jeho uplatnění.';
  button.addEventListener('click', () => void withButton(button, async () => {
    message(statusId, 'Připravuji JPG poukazu…');
    try {
      await downloadVoucherJpeg(voucher);
      message(statusId, 'JPG je připraven. Pozor: zveřejněním kódu umožníte komukoli poukaz uplatnit.');
    } catch (error) {
      console.error('JPG poukazu se nepodařilo vytvořit:', error);
      message(statusId, `JPG poukazu se nepodařilo vytvořit: ${error.message}`, true);
    }
  }));
  return button;
}

let priorityDrivers = [];
let prioritySaving = false;
let priorityDirty = false;
const prioritySaveButton = byId('save-driver-priority');

function renderPriority(focus) {
  const nodes = priorityDrivers.map(({ username, name }, index) => {
    const item = listItem(`${name} `);
    const controls = document.createElement('span');
    controls.className = 'priority-controls';
    for (const [direction, label] of [[-1, 'Nahoru'], [1, 'Dolů']]) {
      const button = document.createElement('button');
      const target = index + direction;
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = label;
      button.setAttribute('aria-label', `${name}: posunout ${label.toLowerCase()}`);
      button.disabled = prioritySaving || target < 0 || target >= priorityDrivers.length;
      button.addEventListener('click', () => {
        [priorityDrivers[index], priorityDrivers[target]] = [priorityDrivers[target], priorityDrivers[index]];
        priorityDirty = true;
        message('driver-priority-status', 'Změny ještě nejsou uložené.');
        renderPriority({ username, direction });
      });
      controls.append(button);
    }
    item.append(controls);
    return item;
  });
  byId('driver-priority-list').replaceChildren(...nodes);
  prioritySaveButton.disabled = prioritySaving || !priorityDirty || !nodes.length;
  if (focus) {
    const buttons = nodes[priorityDrivers.findIndex(({ username }) => username === focus.username)]?.querySelectorAll('button');
    const index = focus.direction === -1 ? 0 : 1;
    const next = buttons?.[index]?.disabled ? buttons?.[1 - index] : buttons?.[index];
    (next ?? prioritySaveButton).focus();
  }
}

function setPriority({ drivers, configured }) {
  priorityDrivers = drivers;
  priorityDirty = !configured && drivers.length > 0;
  message('driver-priority-mode', !drivers.length ? 'Nejsou k dispozici žádní řidiči.'
    : configured ? '' : 'Dokud pořadí neuložíte, řidiči se přidělují jako dosud.');
  renderPriority();
}

prioritySaveButton.addEventListener('click', async () => {
  if (prioritySaving || !priorityDirty) return;
  const version = accountVersion;
  prioritySaving = true;
  renderPriority();
  message('driver-priority-status');
  try {
    const result = await api('driver-priority', 'PUT', { usernames: priorityDrivers.map(({ username }) => username) });
    if (version !== accountVersion) return;
    setPriority(result);
    message('driver-priority-status', 'Pořadí bylo uloženo pro nové rezervace.');
  } catch (error) {
    accountError('driver-priority-status', error, version);
  } finally {
    if (version === accountVersion) {
      prioritySaving = false;
      renderPriority();
    }
  }
});

function setDriverWorkspace(workspace) {
  driverWorkspace = workspace;
  const rides = workspace === 'rides';
  const shifts = workspace === 'shifts';
  const revenues = workspace === 'revenues';
  byId('driver-rides-tab').setAttribute('aria-pressed', String(rides));
  byId('driver-shifts-tab').setAttribute('aria-pressed', String(shifts));
  byId('driver-revenues-tab').setAttribute('aria-pressed', String(revenues));
  byId('driver-rides-panel').hidden = !rides;
  byId('driver-shifts-panel').hidden = !shifts;
  byId('driver-revenues-panel').hidden = !revenues;
  byId('driver-month-summary').hidden = !rides;
  byId('driver-calendar-heading').textContent = rides ? 'Přehled jízd v kalendáři'
    : shifts ? 'Zadávání směn' : 'Moje tržby';
  if (user?.role === 'driver') {
    void driverShiftOverview.refresh();
    if (shifts) void driverMonthSummary.refresh();
    if (revenues) void loadDriverRevenues();
  }
  else driverShiftOverview.render();
}

function setOwnerWorkspace(workspace) {
  const bookings = workspace === 'bookings';
  const shifts = workspace === 'shifts';
  const assignments = workspace === 'assignments';
  const financial = workspace === 'financial';
  const revenues = workspace === 'revenues';
  const discounts = workspace === 'discounts';
  const vouchers = workspace === 'vouchers';
  const eet = workspace === 'eet';
  byId('owner-shifts-tab').setAttribute('aria-pressed', String(shifts));
  byId('owner-calendar-tab').setAttribute('aria-pressed', String(bookings));
  byId('owner-assignments-tab').setAttribute('aria-pressed', String(assignments));
  byId('owner-financial-tab').setAttribute('aria-pressed', String(financial));
  byId('owner-revenues-tab').setAttribute('aria-pressed', String(revenues));
  byId('owner-discounts-tab').setAttribute('aria-pressed', String(discounts));
  byId('owner-vouchers-tab').setAttribute('aria-pressed', String(vouchers));
  byId('owner-eet-tab').setAttribute('aria-pressed', String(eet));
  byId('owner-shifts-panel').hidden = !shifts;
  byId('owner-calendar-panel').hidden = !bookings;
  byId('owner-assignments-panel').hidden = !assignments;
  byId('owner-financial-panel').hidden = !financial;
  byId('owner-revenues-panel').hidden = !revenues;
  byId('owner-discounts-panel').hidden = !discounts;
  byId('owner-vouchers-panel').hidden = !vouchers;
  byId('owner-eet-panel').hidden = !eet;
}

const eetEventLabels = {
  queued: 'Čeká na odeslání',
  sending: 'Odesílá se',
  accepted: 'Úspěšně zaevidováno',
  failed: 'Neúspěšné',
  rejected: 'Odmítnuté',
}
const eetDateTime = (value) => {
  if (!value || !Number.isFinite(Date.parse(value))) return '—'
  return new Date(value).toLocaleString('cs-CZ', { timeZone: 'Europe/Prague' })
}

function eetInfoCard(root, label, value, detail = '') {
  const card = document.createElement('article')
  card.className = 'financial-summary-card'
  const heading = document.createElement('span')
  const content = document.createElement('strong')
  heading.textContent = label
  content.textContent = value
  card.append(heading, content)
  if (detail) {
    const note = document.createElement('span')
    note.textContent = detail
    card.append(note)
  }
  root.append(card)
}

function renderOwnerEetOverview(status) {
  const root = byId('owner-eet-overview')
  root.replaceChildren()
  const certificate = status.certificate ?? {}
  eetInfoCard(root, 'Prostředí', status.environment === 'production' ? 'Produkce' : 'Playground')
  eetInfoCard(root, 'Odesílání', status.sendingEnabled ? 'Zapnuto' : 'Vypnuto',
    status.enabled ? 'Konfigurace aktivní' : 'EET_ENABLED je vypnuto')
  eetInfoCard(root, 'Odesílání do produkce', status.productionEnabled ? 'Povoleno' : 'Zakázáno')
  eetInfoCard(root, 'Zachycení online plateb', status.captureOnlinePayments ? 'Zapnuto' : 'Vypnuto')
  eetInfoCard(root, 'Zachycení hotovosti', status.captureCashPayments ? 'Zapnuto' : 'Vypnuto')
  eetInfoCard(root, 'Evidenční jednotka', status.unitId || 'Není nastavena',
    `Pokladna: ${status.registerId || 'nenastavena'}`)
  eetInfoCard(root, 'Certifikát', certificate.ready ? 'Připraven' : 'Není připraven',
    certificate.expiresAt ? `Platnost do ${eetDateTime(certificate.expiresAt)}` : certificate.error || 'Stav certifikátu není dostupný')
  for (const [key, label] of [
    ['queued', 'Čeká'], ['sending', 'Odesílá se'], ['accepted', 'Zaevidováno'],
    ['failed', 'Neúspěšné'], ['rejected', 'Odmítnuté'],
  ]) eetInfoCard(root, label, status.counts ? String(status.counts[key] ?? 0) : 'Nedostupné')
  const warnings = [
    ...(Array.isArray(status.configurationErrors) ? status.configurationErrors : []),
    ...(!certificate.ready && certificate.error ? [certificate.error] : []),
  ]
  for (const error of [...(status.alerts?.captureErrors ?? []), ...(status.alerts?.volatileCaptureErrors ?? [])]) {
    warnings.push(`Nezařazená platba ${error.sourceId}, ${error.amountCzk} Kč: ${error.error}`)
  }
  if (status.alerts?.overdue) {
    warnings.push(`U ${status.alerts.overdue} EET událostí uplynula lhůta 48 hodin. Zkontrolujte jejich stav a opakování.`)
  }
  if (status.alerts?.notification?.status === 'failed') {
    warnings.push(`Upozornění majitele se nepodařilo odeslat: ${status.alerts.notification.error}`)
  }
  if ((status.alerts?.captureErrorCount ?? 0) > (status.alerts?.captureErrors?.length ?? 0)) {
    warnings.push(`Dalších nezařazených plateb: ${status.alerts.captureErrorCount - status.alerts.captureErrors.length}.`)
  }
  if (certificate.daysRemaining !== null && certificate.daysRemaining <= 0) {
    warnings.push('Certifikát je po platnosti.')
  } else if (certificate.warningDays && certificate.daysRemaining !== null) {
    warnings.push(`Certifikát expiruje za ${certificate.daysRemaining} dní. Zařiďte výměnu včas.`)
  }
  if (!status.sendingEnabled) warnings.push(status.environment === 'production' && !status.productionEnabled
    ? 'Produkční odesílání je bezpečně vypnuté.'
    : 'Odesílání EET není aktivní.')
  message('owner-eet-status', [...new Set(warnings)].join(' '))
  byId('owner-eet-status').classList.toggle('error', warnings.length > 0)
}

async function checkOwnerEetAlert() {
  if (user?.role !== 'owner' || ownerEetPollInFlight) return;
  const version = accountVersion;
  ownerEetPollInFlight = true;
  try {
    const status = await api('dispatch-staff/eet/status');
    if (version !== accountVersion || user?.role !== 'owner') return;
    const errors = (status.alerts?.sendErrors ?? 0) + (status.alerts?.captureErrorCount ?? 0)
      + (status.alerts?.overdue ?? 0)
      + (status.alerts?.volatileCaptureErrors?.length ?? 0);
    const configurationIssue = (status.captureCashPayments || status.captureOnlinePayments)
      && (status.environment !== 'production' || status.configurationErrors?.length || !status.sendingEnabled);
    const alert = byId('owner-eet-alert');
    alert.hidden = status.storageReady && errors === 0 && !configurationIssue;
    alert.textContent = !status.storageReady
      ? 'Úložiště EET není dostupné. Zkontrolujte evidenci EET a protokoly serveru.'
      : errors ? `EET: ${errors} chyb evidence nebo odesílání. Podrobnosti najdete v Evidence EET.`
        : configurationIssue ? 'Zachycení plateb EET je zapnuté, ale odesílání nebo prostředí není připravené. Zkontrolujte Evidence EET.' : '';
  } catch (error) {
    if (version !== accountVersion || user?.role !== 'owner') return;
    const alert = byId('owner-eet-alert');
    alert.hidden = false;
    alert.textContent = `Stav EET nelze ověřit: ${error.message}`;
  } finally {
    if (version === accountVersion) ownerEetPollInFlight = false;
  }
}

function renderOwnerEetEvents(events) {
  const root = byId('owner-eet-events')
  root.replaceChildren()
  if (!events.length) {
    root.textContent = 'Pro vybraný stav nejsou žádné EET události.'
    return
  }
  const table = document.createElement('table')
  const head = document.createElement('thead')
  const headerRow = document.createElement('tr')
  for (const label of ['Stav', 'Částka', 'Druh / zdroj', 'Vytvořeno / přijato', 'Identifikátory a chyby', 'Akce']) {
    const cell = document.createElement('th')
    cell.scope = 'col'
    cell.textContent = label
    headerRow.append(cell)
  }
  head.append(headerRow)
  table.append(head)
  const body = document.createElement('tbody')
  for (const event of events) {
    const row = document.createElement('tr')
    const status = document.createElement('td')
    status.textContent = eetEventLabels[event.status] ?? event.status
    const amount = document.createElement('td')
    amount.textContent = `${Number(event.amountCzk ?? 0).toLocaleString('cs-CZ')} Kč`
    const source = document.createElement('td')
    source.textContent = `${event.eventType || '—'} · ${event.sourceType || '—'} ${event.sourceId || ''}`
    const timestamps = document.createElement('td')
    timestamps.textContent = `Tržba: ${eetDateTime(event.transactionAt)} · Založeno: ${eetDateTime(event.createdAt)} · Přijato: ${eetDateTime(event.acceptedAt)}`
    const identifiers = document.createElement('td')
    const idList = document.createElement('ul')
    for (const [label, value] of [
      ['Událost', event.id],
      ['POK', event.pok],
      ['Globální ID', event.globalTransactionId],
      ['Zpráva', event.lastMessageUuid],
      ['Pořadí', event.sequence],
      ['Chyba', event.lastError],
      ['Lhůta 48 hodin překročena', event.overdueAt ? eetDateTime(event.overdueAt) : null],
      ['Reference opravy', event.correction?.reference],
      ['Důvod opravy', event.correction?.reason],
      ['Původní tržba', event.parentEventKey],
    ]) {
      if (!value) continue
      const item = document.createElement('li')
      item.textContent = `${label}: ${value}`
      idList.append(item)
    }
    const attempts = document.createElement('details')
    const attemptsSummary = document.createElement('summary')
    attemptsSummary.textContent = `Pokusy o odeslání (${event.attempts?.length ?? 0})`
    attempts.append(attemptsSummary)
    const attemptList = document.createElement('ul')
    for (const attempt of event.attempts ?? []) {
      const item = document.createElement('li')
      item.textContent = [
        `#${attempt.attempt}: ${attempt.outcome || '—'}`,
        eetDateTime(attempt.sentAt || attempt.preparedAt),
        attempt.responseCode ? `kód ${attempt.responseCode}` : '',
        attempt.error || '',
      ].filter(Boolean).join(' · ')
      attemptList.append(item)
    }
    attempts.append(attemptList)
    const attemptsItem = document.createElement('li')
    attemptsItem.append(attempts)
    idList.append(attemptsItem)
    identifiers.append(idList)
    const actions = document.createElement('td')
    if (['failed', 'rejected'].includes(event.status)) {
      const retry = document.createElement('button')
      retry.type = 'button'
      retry.className = 'secondary'
      retry.textContent = 'Bezpečně opakovat'
      retry.addEventListener('click', async () => {
        if (!window.confirm('Zařadit tuto neúspěšnou událost k bezpečnému opakování? Úspěšně přijaté události opakovat nelze.')) return
        retry.disabled = true
        try {
          await api(`dispatch-staff/eet/events/${encodeURIComponent(event.id)}/retry`, 'POST', {})
          message('owner-eet-status', 'Událost byla zařazena k opakování.')
          void loadOwnerEet()
        } catch (error) {
          message('owner-eet-status', error.message, true)
          retry.disabled = false
        }
      })
      actions.append(retry)
    }
    if (event.amountCzk > 0 && !event.parentEventKey
        && ['ride-cash-payment', 'ride-online-payment', 'scheduled-ride-online-payment'].includes(event.eventType)) {
      const correction = document.createElement('button')
      correction.type = 'button'
      correction.className = 'secondary'
      correction.textContent = 'Potvrdit opravu EET'
      correction.addEventListener('click', async () => {
        const version = accountVersion
        const value = window.prompt('Zadejte částku opravy v celých Kč. Vrácení peněz je záporné; kladná oprava smí pouze vrátit dřívější snížení.')
        if (value === null) return
        const amountCzk = Number(value.trim())
        if (!value.trim() || !Number.isSafeInteger(amountCzk) || amountCzk === 0) {
          message('owner-eet-status', 'Zadejte nenulovou celočíselnou částku opravy.', true)
          return
        }
        const reference = window.prompt('Zadejte jednoznačnou referenci skutečné události. Pro opakované zadání použijte stejnou referenci.')
        if (reference === null) return
        const reason = window.prompt('Zadejte důvod opravy.')
        if (reason === null) return
        const date = window.prompt('Zadejte místní datum a čas skutečné události (RRRR-MM-DDTHH:MM).', localDateTimeValue(new Date().toISOString()))
        if (date === null) return
        const occurred = new Date(date)
        if (!Number.isFinite(occurred.getTime())) {
          message('owner-eet-status', 'Datum opravy není platné.', true)
          return
        }
        if (!window.confirm(`Potvrzujete, že událost ${reference.trim()} skutečně nastala a chcete zapsat opravu ${amountCzk} Kč? Tato evidence žádné peníze nevrací ani nepřesouvá.`)) return
        correction.disabled = true
        try {
          const result = await api(`dispatch-staff/eet/events/${encodeURIComponent(event.id)}/corrections`, 'POST', {
            reference: reference.trim(), reason: reason.trim(), amountCzk, confirmedAt: occurred.toISOString(), confirmed: true,
          })
          await loadOwnerEet()
          if (version === accountVersion && user?.role === 'owner') {
            message('owner-eet-status', result.message, !result.queued)
          }
        } catch (error) {
          message('owner-eet-status', error.message, true)
          correction.disabled = false
        }
      })
      actions.append(correction)
    }
    if (!actions.childNodes.length) actions.textContent = '—'
    row.append(status, amount, source, timestamps, identifiers, actions)
    body.append(row)
  }
  table.append(body)
  root.append(table)
}

async function loadOwnerEet() {
  const request = ++ownerEetRequest
  const version = accountVersion
  message('owner-eet-status', 'Načítám stav evidence EET…')
  byId('owner-eet-overview').replaceChildren()
  byId('owner-eet-events').textContent = 'Načítám události…'
  const statusFilter = byId('owner-eet-filter').value
  const query = statusFilter ? `?${new URLSearchParams({ status: statusFilter, limit: '100' })}` : '?limit=100'
  try {
    const [status, result] = await Promise.allSettled([
      api('dispatch-staff/eet/status'),
      api(`dispatch-staff/eet/events${query}`),
    ])
    if (request !== ownerEetRequest || version !== accountVersion || user?.role !== 'owner') return
    if (status.status === 'fulfilled') renderOwnerEetOverview(status.value)
    else {
      byId('owner-eet-overview').replaceChildren()
      message('owner-eet-status', `Stav EET nelze načíst: ${status.reason.message}`, true)
    }
    if (result.status === 'fulfilled') renderOwnerEetEvents(result.value.events)
    else byId('owner-eet-events').textContent = `Události EET nelze načíst: ${result.reason.message}`
  } catch (error) {
    if (request !== ownerEetRequest || version !== accountVersion || user?.role !== 'owner') return
    byId('owner-eet-overview').replaceChildren()
    byId('owner-eet-events').textContent = 'Přehled EET se nepodařilo načíst.'
    message('owner-eet-status', error.message, true)
  }
}

function localDateTimeValue(value) {
  if (!value) return '';
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '';
  const offset = date.getTimezoneOffset();
  return new Date(date.getTime() - offset * 60000).toISOString().slice(0, 16);
}

function localDateTimeIso(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function applyRevenuePreset(form, preset, now = new Date()) {
  if (preset === 'custom') return;
  const values = revenuePeriodPreset(preset, now);
  form.elements.from.value = values.from;
  form.elements.to.value = values.to;
}

function revenueQuery(form) {
  const data = new FormData(form);
  const query = new URLSearchParams();
  for (const key of ['driver']) {
    const value = String(data.get(key) ?? '').trim();
    if (value) query.set(key, value);
  }
  const preset = String(data.get('preset') ?? 'month');
  const from = preset === 'custom' ? String(data.get('from') ?? '').trim() : String(data.get('from') ?? '').trim();
  const to = preset === 'custom' ? String(data.get('to') ?? '').trim() : String(data.get('to') ?? '').trim();
  if (from) query.set('from', new Date(from).toISOString());
  if (to) query.set('to', new Date(to).toISOString());
  return query.toString();
}

function downloadRevenueCsv(report, suffix) {
  const blob = new Blob([driverRevenueCsv(report)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `trzby-ridicu-${suffix}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function revenueSummaryCards(root, summary) {
  root.replaceChildren();
  const cards = [
    ['Dokončené jízdy', summary.completedRides, false],
    ['Celková tržba', summary.revenueCzk, true],
    ['Hotově', summary.cashCzk, true],
    ['Online GP webpay', summary.onlineCzk, true],
    ['Kredit', summary.walletCzk, true],
    ['Kombinované platby', summary.combinedCzk, true],
    ['Storna', summary.cancelledRides, false],
    ['Refundace', summary.refundCzk, true],
    ['Opravy', summary.correctionCzk, true],
    ['Hotovost k odevzdání', summary.cashDueCzk, true],
    ['Již odevzdáno', summary.handedCzk, true],
    ['Zbývá vyúčtovat', summary.remainingCashCzk, true],
  ];
  for (const [label, value, money] of cards) {
    const card = document.createElement('article');
    card.className = 'financial-summary-card';
    const name = document.createElement('span');
    const amount = document.createElement('strong');
    name.textContent = label;
    amount.textContent = `${Number(value || 0).toLocaleString('cs-CZ')}${money ? ' Kč' : ''}`;
    card.append(name, amount);
    root.append(card);
  }
}

let ownerRevenueReport = null;
let driverRevenueReport = null;

async function loadDriverRevenues() {
  const version = accountVersion;
  const form = byId('driver-revenues-filters');
  if (!form.elements.from.value) applyRevenuePreset(form, form.elements.preset.value);
  const root = byId('driver-revenues-summary');
  message('driver-revenues-status', 'Načítám moje tržby…');
  try {
    const query = revenueQuery(form);
    const report = await api(`driver-revenues${query ? `?${query}` : ''}`);
    if (version !== accountVersion || user?.role !== 'driver') return;
    driverRevenueReport = report;
    revenueSummaryCards(root, report.summary);
    appendFinancialTable(byId('driver-revenues-rides'), 'Moje dokončené jízdy', report.rides, [
      ['completedAt', 'Dokončeno'], ['number', 'Číslo objednávky'], ['pickup', 'Odkud'], ['destination', 'Kam'],
      ['revenueCzk', 'Cena'], ['cashCzk', 'Hotově'], ['onlineCzk', 'GP webpay'], ['walletCzk', 'Kredit'],
      ['combined', 'Kombinovaná'], ['refundCzk', 'Refundace'], ['correctionCzk', 'Oprava'],
    ], 'V tomto období nemáte dokončené jízdy.');
    message('driver-revenues-status');
  } catch (error) {
    if (version === accountVersion) accountError('driver-revenues-status', error, version);
  }
}

async function loadOwnerRevenues() {
  const version = accountVersion;
  const form = byId('owner-revenues-filters');
  if (!form.elements.from.value) applyRevenuePreset(form, form.elements.preset.value);
  message('owner-revenues-status', 'Načítám tržby řidičů…');
  try {
    const query = revenueQuery(form);
    const report = await api(`dispatch-staff/financial/driver-revenues${query ? `?${query}` : ''}`);
    if (version !== accountVersion || user?.role !== 'owner') return;
    ownerRevenueReport = report;
    revenueSummaryCards(byId('owner-revenues-summary'), report.summary);
    const byDriver = new Map();
    for (const ride of report.rides) {
      const id = ride.driverId || 'unassigned';
      const row = byDriver.get(id) || { driverId: id,
        driverName: report.drivers.find((driver) => driver.id === id)?.name ?? (id === 'unassigned' ? 'K přiřazení' : 'Neznámý řidič'),
        rides: 0, revenueCzk: 0, cashCzk: 0, onlineCzk: 0, walletCzk: 0,
        combinedCzk: 0, refundCzk: 0, correctionCzk: 0 };
      row.rides += 1;
      row.revenueCzk += ride.revenueCzk;
      row.cashCzk += ride.cashCzk;
      row.onlineCzk += ride.onlineCzk;
      row.walletCzk += ride.walletCzk;
      if (ride.combined) row.combinedCzk += ride.revenueCzk;
      row.refundCzk += ride.refundCzk;
      row.correctionCzk += ride.correctionCzk;
      byDriver.set(id, row);
    }
    const handovers = new Map();
    for (const handover of report.handovers) {
      handovers.set(handover.driverId, (handovers.get(handover.driverId) || 0) + handover.amountCzk);
    }
    const driverRows = [...byDriver.values()].map((row) => ({
      ...row,
      handedCzk: handovers.get(row.driverId) || 0,
      remainingCzk: Math.max(0, row.cashCzk - (handovers.get(row.driverId) || 0)),
    }));
    appendFinancialTable(byId('owner-revenues-drivers'), 'Souhrn podle řidiče', driverRows, [
      ['driverName', 'Řidič'], ['rides', 'Dokončené jízdy'], ['revenueCzk', 'Celková tržba'],
      ['cashCzk', 'Hotově'], ['onlineCzk', 'GP webpay'], ['walletCzk', 'Kredit'],
      ['combinedCzk', 'Kombinované platby'], ['refundCzk', 'Refundace'], ['correctionCzk', 'Opravy'],
      ['handedCzk', 'Již odevzdáno'], ['remainingCzk', 'Zbývá k vyúčtování'],
    ], 'V tomto období nebyly dokončené jízdy.');
    appendFinancialTable(byId('owner-revenues-rides'), 'Detail dokončených jízd', report.rides, [
      ['completedAt', 'Dokončeno'], ['number', 'Číslo objednávky'], ['driverId', 'ID řidiče'], ['pickup', 'Odkud'], ['destination', 'Kam'],
      ['revenueCzk', 'Cena'], ['cashCzk', 'Hotově'], ['onlineCzk', 'GP webpay'], ['walletCzk', 'Kredit'],
      ['combined', 'Kombinovaná'], ['refundCzk', 'Refundace'], ['correctionCzk', 'Oprava'], ['requiresReview', 'Prověřit'],
    ], 'V tomto období nebyly dokončené jízdy.');

    const filter = byId('owner-revenues-filters').elements.driver;
    const handoverDriver = byId('owner-revenue-handover-form').elements.driver;
    const rewardDriver = byId('owner-revenue-reward-form').elements.driver;
    for (const select of [filter, handoverDriver, rewardDriver]) {
      const selected = select.value;
      for (const option of [...select.options]) if (option.dataset.dynamic === 'true') option.remove();
      for (const driver of report.drivers) {
        const option = document.createElement('option');
        option.dataset.dynamic = 'true';
        option.value = driver.id;
        option.textContent = driver.name;
        select.append(option);
      }
      if ([...select.options].some((option) => option.value === selected)) select.value = selected;
    }
    renderHandoverPending(report);
    message('owner-revenues-status');
  } catch (error) {
    if (version === accountVersion) accountError('owner-revenues-status', error, version);
  }
}

function renderHandoverPending(report) {
  const root = byId('owner-revenue-handover-rides');
  root.replaceChildren();
  const selectedDriver = byId('owner-revenue-handover-form').elements.driver.value;
  const pending = (report.handoverPending || []).filter((ride) => !selectedDriver || ride.driverId === selectedDriver);
  if (!pending.length) {
    const empty = document.createElement('p');
    empty.textContent = 'Žádné neodevzdané hotovostní jízdy pro zvoleného řidiče.';
    root.append(empty);
    return;
  }
  for (const ride of pending) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.name = 'ride';
    checkbox.value = ride.id;
    checkbox.dataset.amount = String(ride.amountCzk);
    checkbox.checked = true;
    label.append(checkbox, document.createTextNode(` ${ride.id} · ${ride.amountCzk.toLocaleString('cs-CZ')} Kč · ${ride.pickup} → ${ride.destination}`));
    root.append(label);
  }
}

async function loadOwnerDiscounts() {
  const version = accountVersion;
  const root = byId('owner-discounts-list');
  root.textContent = 'Načítám slevové akce…';
  try {
    const { codes } = await api('dispatch-staff/discount-codes');
    if (version !== accountVersion || user?.role !== 'owner') return;
    root.replaceChildren();
    if (!codes.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Zatím nejsou vytvořené žádné slevové akce.';
      root.append(empty);
      return;
    }
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>Název a kód</th><th>Sleva</th><th>Platnost</th><th>Limity</th><th>Stav a použití</th><th>Akce</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const code of codes) {
      const row = document.createElement('tr');
      const name = String(code.metadata?.name ?? code.code);
      const discount = code.kind === 'percent' ? `${code.valueCzk} %` : `${code.valueCzk} Kč`;
      const validity = `${code.startsAt ? new Date(code.startsAt).toLocaleString('cs-CZ') : 'ihned'} – ${code.endsAt ? new Date(code.endsAt).toLocaleString('cs-CZ') : 'bez konce'}`;
      const limits = `Celkem: ${code.totalLimit ?? 'neomezeno'} · / zákazník: ${code.perCustomerLimit ?? 'neomezeno'}`;
      const state = `${code.active ? 'Aktivní' : 'Neaktivní'} · použití ${code.usageCount ?? 0} · úspora ${code.totalDiscountCzk ?? 0} Kč`;
      const cells = [name + '\n' + code.code, discount, validity, limits, state];
      for (const text of cells) {
        const cell = document.createElement('td');
        cell.style.whiteSpace = 'pre-line';
        cell.textContent = text;
        row.append(cell);
      }
      const actions = document.createElement('td');
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'secondary';
      edit.textContent = 'Upravit';
      edit.addEventListener('click', () => {
        const form = byId('owner-discount-form');
        form.elements.id.value = code.id;
        form.elements.name.value = code.metadata?.name ?? '';
        form.elements.code.value = code.code;
        form.elements.kind.value = code.kind;
        form.elements.valueCzk.value = code.valueCzk;
        form.elements.startsAt.value = localDateTimeValue(code.startsAt);
        form.elements.endsAt.value = localDateTimeValue(code.endsAt);
        form.elements.totalLimit.value = code.totalLimit ?? '';
        form.elements.perCustomerLimit.value = code.perCustomerLimit ?? '';
        form.elements.active.checked = code.active;
        form.elements.stackable.checked = code.stackable;
        byId('owner-discount-cancel').hidden = false;
        form.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
      const toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.textContent = code.active ? 'Deaktivovat' : 'Aktivovat';
      toggle.addEventListener('click', () => withButton(toggle, async () => {
        await api(`dispatch-staff/discount-codes/${encodeURIComponent(code.id)}/active`, 'PUT', { active: !code.active });
        await loadOwnerDiscounts();
        message('owner-discounts-status', 'Stav slevové akce byl uložen.');
      }));
      actions.append(edit, toggle);
      row.append(actions);
      body.append(row);
    }
    table.append(body);
    root.append(table);
    message('owner-discounts-status');
  } catch (error) {
    accountError('owner-discounts-status', error, version);
  }
}

async function loadOwnerPromotionalVouchers() {
  const version = accountVersion;
  const root = byId('owner-vouchers-list');
  const overview = byId('owner-voucher-overview');
  root.textContent = 'Načítám poukazy…';
  overview.textContent = 'Načítám poukazy…';
  try {
    const { vouchers } = await api('dispatch-staff/financial/vouchers');
    if (version !== accountVersion || user?.role !== 'owner') return;
    if (!Array.isArray(vouchers) || vouchers.some((voucher) => !voucher || typeof voucher !== 'object' || Array.isArray(voucher))) {
      throw new Error('Seznam poukazů má neplatný formát.');
    }
    overview.replaceChildren();
    appendFinancialTable(overview, null, voucherOverviewRows(vouchers), [
      ['code', 'Číslo poukazu'], ['issued', 'Vydáno'], ['redeemedAsCredit', 'Uplatněno jako kredit'],
    ], 'Zatím nejsou evidovány žádné poukazy.');
    const promotional = vouchers.filter((voucher) => voucher.metadata?.source === 'promotional');
    root.replaceChildren();
    if (!promotional.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Zatím nejsou vytvořené žádné propagační poukazy.';
      root.append(empty);
      message('owner-vouchers-status');
      return;
    }
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th>Série</th><th>Kód</th><th>Hodnota</th><th>Vytvořeno</th><th>Platnost</th><th>Stav</th><th>Uplatnění</th><th>Akce</th></tr></thead>';
    const body = document.createElement('tbody');
    for (const voucher of promotional) {
      const row = document.createElement('tr');
      for (const text of [
        voucher.metadata?.series ?? '—',
        voucher.code ?? '—',
        `${voucher.valueCzk} Kč`,
        voucher.createdAt ? new Date(voucher.createdAt).toLocaleString('cs-CZ') : '—',
        voucher.expiresAt ? new Date(voucher.expiresAt).toLocaleString('cs-CZ') : '—',
        voucher.state,
        voucherRedemptions(voucher) === null ? 'Nedostupné'
          : voucher.redemptions.map((entry) => `${entry.customerName || entry.customerPhone || 'Nedostupné'} · ${entry.redeemedAt ? new Date(entry.redeemedAt).toLocaleString('cs-CZ') : 'Nedostupné'} · ${entry.amountCzk ?? 'Nedostupné'} Kč`).join('\n') || 'Žádné',
      ]) {
        const cell = document.createElement('td');
        cell.style.whiteSpace = 'pre-line';
        cell.textContent = text;
        row.append(cell);
      }
      const actions = document.createElement('td');
      const pdf = document.createElement('a');
      pdf.textContent = 'Náhled PDF';
      pdf.href = `/api/dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/pdf`;
      pdf.target = '_blank';
      pdf.rel = 'noopener';
      const download = document.createElement('a');
      download.textContent = 'Stáhnout PDF';
      download.href = pdf.href;
      download.download = `poukaz-${voucher.code ?? voucher.id}.pdf`;
      const documentLink = document.createElement('a');
      documentLink.textContent = 'Evidenční doklad';
      documentLink.href = `/api/dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/receipt/pdf`;
      documentLink.target = '_blank';
      documentLink.rel = 'noopener';
      actions.append(pdf, document.createTextNode(' · '), download, document.createTextNode(' · '),
        voucherJpegButton(voucher, 'owner-vouchers-status'), document.createTextNode(' · '), documentLink,
        voucherActionButtons(voucher, 'owner-vouchers-status', loadOwnerPromotionalVouchers));
      if (voucher.state === 'active') {
        const deactivate = document.createElement('button');
        deactivate.type = 'button';
        deactivate.className = 'secondary';
        deactivate.textContent = 'Deaktivovat';
        deactivate.addEventListener('click', () => withButton(deactivate, async () => {
          const reason = window.prompt('Uveďte důvod storna poukazu (alespoň 3 znaky):');
          if (reason === null) return;
          await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/deactivate`, 'POST', { reason });
          await loadOwnerPromotionalVouchers();
          message('owner-vouchers-status', 'Poukaz byl deaktivován.');
        }));
        actions.append(deactivate);
      }
      row.append(actions);
      body.append(row);
    }
    table.append(body);
    root.append(table);
    const series = [...new Set(promotional.map((voucher) => voucher.metadata?.series).filter(Boolean))];
    for (const name of series) {
      const zip = document.createElement('a');
      zip.className = 'secondary';
      zip.textContent = `Stáhnout sérii ZIP: ${name}`;
      zip.href = `/api/dispatch-staff/financial/vouchers/series/${encodeURIComponent(name)}/zip`;
      zip.style.marginRight = '8px';
      root.append(zip);
    }
    message('owner-vouchers-status');
  } catch (error) {
    if (version === accountVersion && user?.role === 'owner') {
      overview.textContent = 'Přehled poukazů se nepodařilo načíst.';
      root.textContent = 'Propagační poukazy se nepodařilo načíst.';
    }
    accountError('owner-vouchers-status', error, version);
  }
}

async function loadOwnerFinancialSummary() {
  const version = accountVersion;
  const root = byId('owner-financial-summary');
  root.replaceChildren();
  message('owner-financial-status', 'Načítám finanční souhrn z hlavní aplikace…');
  try {
    const [summary, voucherSettings] = await Promise.all([
      api('financial-summary'),
      api('dispatch-staff/financial/settings'),
    ]);
    if (version !== accountVersion || user?.role !== 'owner') return;
    if (!Array.isArray(voucherSettings.voucherPresetAmountsCzk)) {
      throw new Error('Nastavení předvolených hodnot poukazů má neplatný formát.');
    }
    byId('owner-voucher-settings-form').elements.voucherPresetAmountsCzk.value =
      voucherSettings.voucherPresetAmountsCzk.join(', ');
    const money = (amount) => Number.isSafeInteger(amount) ? `${amount.toLocaleString('cs-CZ')} Kč` : 'Nedostupné';
    const groups = [
      ['Dokončené jízdy', [
        ['Počet jízd', summary.rides.count],
        ['Tržby jízd celkem', money(summary.rides.revenueCzk)],
        ['Hotovostní doplatky', money(summary.rides.cashCzk)],
        ['Platby kartou', money(summary.rides.cardCzk)],
        ['Kredit použitý na jízdy', money(summary.rides.walletCzk)],
        ['Skutečně utracený kredit', money(summary.rideCredit.amountCzk)],
      ]],
      ['Kreditní peněženky', [
        ['Počet peněženek', summary.wallets.accounts],
        ['Zákazníci s kladným zůstatkem', summary.wallets.positiveAccounts],
        ['Celkový zůstatek', money(summary.wallets.balanceCzk)],
        ['Zaplacený kredit', money(summary.wallets.balances.paid)],
        ['Bonusový kredit', money(summary.wallets.balances.bonus)],
        ['Poukazový kredit', money(summary.wallets.balances.voucher)],
        ['Rezervovaný kredit', money(summary.wallets.reservedCzk)],
        ['Rezervace na jízdách', money(summary.wallets.rideReservedCzk)],
        ['Rezervováno na vrácení', money(summary.wallets.refundReservedCzk)],
        ['Dostupný kredit', money(summary.wallets.availableCzk)],
        ['Celkem dobití', money(summary.topups.paidCzk)],
        ['Bonusy k dobití', money(summary.topups.bonusCzk)],
        ['Čekající dobití', summary.topups.pendingCount],
        ['Neúspěšná dobití', summary.topups.failedCount],
        ['Čistě přijatá dobití', money(summary.topups.netReceivedCzk)],
      ]],
      ['Dárkové poukazy', [
        ['Počet vydaných', summary.vouchers.issuedCount ?? 'Nedostupné'],
        ['Počet prodaných', summary.vouchers.soldCount],
        ['Počet bezplatných', summary.vouchers.promotionalCount ?? 'Nedostupné'],
        ['Nominální hodnota všech vydaných', money(summary.vouchers.issuedValueCzk)],
        ['Přijaté platby', money(summary.vouchers.paidCzk)],
        ['Připsané bonusy', money(summary.vouchers.bonusCzk)],
        ['Vystavená hodnota', money(summary.vouchers.valueCzk)],
        ['Nevyužitá hodnota poukazů', money(summary.vouchers.outstandingCzk)],
        ['Aktivní poukazy', summary.vouchers.outstandingCount],
        ['Uplatněné poukazy', summary.vouchers.redeemedCount],
        ['Hodnota uplatněná do peněženek', money(summary.vouchers.redeemedValueCzk)],
        ['Neplatné poukazy', summary.vouchers.invalidCount],
        ['Nevyužitá hodnota po expiraci', money(summary.vouchers.expiredValueCzk)],
        ['Končí do 30 dnů', summary.vouchers.expiringCount ?? 'Nedostupné'],
        ['Stornované poukazy', summary.vouchers.cancelledCount],
        ['Hodnota stornovaných poukazů', money(summary.vouchers.cancelledValueCzk)],
        ['Čekající nákupy', summary.vouchers.pendingCount],
      ]],
      ['Slevy a vrácení', [
        ['Použité slevové kódy', summary.discounts.count],
        ['Hodnota promo slev', money(summary.discounts.amountCzk)],
        ['Vrácený kredit', money(summary.refunds.amountCzk)],
        ['Počet vrácení', summary.refunds.count],
        ['Čekající ruční vrácení', money(summary.refunds.pendingCzk)],
        ['Čistě přijatá dobití', money(summary.topups.netReceivedCzk)],
      ]],
    ];
    for (const [title, rows] of groups) {
      const section = document.createElement('section');
      section.className = 'financial-summary-group';
      const heading = document.createElement('h3');
      heading.textContent = title;
      const cards = document.createElement('div');
      cards.className = 'financial-summary-cards';
      for (const [label, value] of rows) {
        const card = document.createElement('article');
        card.className = 'financial-summary-card';
        const name = document.createElement('span');
        name.textContent = label;
        const amount = document.createElement('strong');
        amount.textContent = value;
        card.append(name, amount);
        cards.append(card);
      }
      section.append(heading, cards);
      root.append(section);
    }
    const updated = document.createElement('p');
    updated.className = 'financial-summary-updated';
    updated.textContent = `Aktualizováno ${new Date(summary.generatedAt).toLocaleString('cs-CZ')}. Souhrn není účetní závěrka.`;
    root.append(updated);
    message('owner-financial-status');
  } catch (error) {
    if (version === accountVersion) accountError('owner-financial-status', error, version);
  }
}

function financialQuery() {
  const query = new URLSearchParams();
  for (const [key, value] of new FormData(byId('owner-financial-filters'))) {
    if (!['walletStatus', 'redeemedFrom', 'redeemedTo'].includes(key) && typeof value === 'string' && value.trim()) query.set(key, value.trim());
  }
  return query.toString();
}

function financialCell(value, key) {
  if (value === null || value === undefined || value === '') return 'Nedostupné';
  if (typeof value === 'number' && /(?:Czk|amount|balance|reserved|received|refunded|value|discount)/i.test(key)) {
    return `${value.toLocaleString('cs-CZ')} Kč`;
  }
  if (typeof value === 'number' && Number.isFinite(value)) return value.toLocaleString('cs-CZ');
  if (typeof value === 'boolean') return value ? 'Ano' : 'Ne';
  if (typeof value === 'string' && /^\d{4}-\d\d-\d\d(?:T|$)/.test(value)) {
    return new Date(value).toLocaleString('cs-CZ');
  }
  return String(value);
}

function openFinancialSelection(view, id, key = 'id') {
  byId('owner-financial-filters').reset();
  ownerFinancialView = view;
  ownerFinancialSelection = { view, id: String(id), key };
  for (const candidate of document.querySelectorAll('[data-financial-view]')) {
    candidate.setAttribute('aria-pressed', String(candidate.dataset.financialView === view));
  }
  byId('owner-wallet-status-filter-label').hidden = view !== 'wallets';
  void loadOwnerFinancialDetail();
}

function financialLink(label, view, id, key) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary';
  button.textContent = label;
  button.addEventListener('click', () => openFinancialSelection(view, id, key));
  return button;
}

function financialDetails(label, pairs) {
  const details = document.createElement('details');
  const summary = document.createElement('summary');
  summary.textContent = label;
  const list = document.createElement('dl');
  for (const [name, value] of pairs) {
    const term = document.createElement('dt');
    const data = document.createElement('dd');
    term.textContent = name;
    data.textContent = value === null || value === undefined || value === '' ? 'Nedostupné' : String(value);
    list.append(term, data);
  }
  details.append(summary, list);
  return details;
}

function voucherActionButtons(voucher, statusId, refresh) {
  const fragment = document.createDocumentFragment();
  if (voucher.id == null || voucher.id === '') return fragment;
  const actions = [];
  if (voucher.metadata?.source === 'promotional' && voucher.state === 'active') {
    actions.push(['Odeslat bezplatný poukaz', sendFreeVoucher, 'Požadavek na odeslání přijat; stav ověřte v historii. Doručení není potvrzeno.']);
    actions.push(['Opravit doručovací adresu', correctFreeVoucherRecipient, 'Doručovací adresa byla opravena.']);
    const target = freeVoucherDeliveryTarget(voucher);
    if (target) actions.push([`Znovu odeslat původní poukaz na ${target}`, resendFreeVoucher, 'Požadavek na znovuodeslání přijat.']);
    if (voucher.deliveryNeedsResend === true || voucher.deliveryPendingRecipientEmail) {
      const warning = document.createElement('p');
      warning.textContent = 'Nová adresa vyžaduje výslovné odeslání; automatické opakování je pozastaveno. Případný stav sent a doručení patří pouze poslednímu pokusu na původní adresu.';
      fragment.append(warning);
    }
  }
  const history = voucherRedemptions(voucher);
  if (voucher.metadata?.source !== 'promotional' && voucher.paymentVerified === true
      && voucher.state === 'active' && history !== null && history.length === 0) {
    actions.push(['Stornovat placený poukaz', cancelPaidVoucher,
      'Poukaz byl stornován. Peníze nebyly vráceny; refundaci je nutné provést samostatně.']);
  }
  for (const [label, action, success] of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.textContent = label;
    if ([correctFreeVoucherRecipient, resendFreeVoucher].includes(action) && voucher.deliveryStatus === 'sending') {
      button.disabled = true;
      button.title = 'Během odesílání nelze adresu měnit.';
    }
    button.addEventListener('click', () => void withButton(button, async () => {
      const version = accountVersion;
      try {
        const done = await action({
          voucher, prompt: (text, value) => window.prompt(text, value),
          confirm: (text) => window.confirm(text), api,
        });
        if (!done) return;
        await refresh();
        if (version === accountVersion) message(statusId, done.message ?? success);
      } catch (error) {
        accountError(statusId, error, version);
      }
    }));
    fragment.append(button);
  }
  return fragment;
}

function appendFinancialTable(root, title, rows, columns, emptyMessage = null) {
  if (title) {
    const heading = document.createElement('h3');
    heading.textContent = title;
    root.append(heading);
  }
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.textContent = emptyMessage || 'Pro zvolené filtry nebyly nalezeny žádné záznamy.';
    root.append(empty);
    return;
  }
  const table = document.createElement('table');
  const head = document.createElement('thead');
  const headerRow = document.createElement('tr');
  for (const [, label] of columns) {
    const cell = document.createElement('th');
    cell.scope = 'col';
    cell.textContent = label;
    headerRow.append(cell);
  }
  head.append(headerRow);
  const body = document.createElement('tbody');
  for (const row of rows) {
    const tableRow = document.createElement('tr');
    for (const [key] of columns) {
      const cell = document.createElement('td');
      let value = row[key];
      if (key === 'redemptions' && Array.isArray(value)) value = value.length;
      if (key === 'voucherDetails') {
        const details = financialDetails('Otevřít detail', voucherDetails(row));
        const redemptions = voucherRedemptions(row);
        const history = document.createElement('p');
        history.textContent = redemptions === null ? 'Historie uplatnění: Nedostupné'
          : redemptions.length ? 'Uplatnění:' : 'Uplatnění: žádné';
        details.append(history);
        for (const redemption of redemptions || []) {
          details.append(financialDetails('Uplatnění', [
            ['Datum', redemption.redeemedAt], ['Zákazník', redemption.customerName],
            ['Telefon', redemption.customerPhone], ['E-mail', redemption.customerEmail],
            ['ID zákazníka', redemption.customerId], ['Připsáno Kč', redemption.amountCzk],
            ['Bonus Kč', redemption.bonusCzk], ['Čerpání Kč', redemption.consumptionCzk],
            ['Zbývá včetně rezervací Kč', redemption.remainingCreditCzk],
            ['Z toho rezervováno Kč', redemption.reservedCreditCzk],
            ['ID transakce', redemption.transactionId],
          ]));
          if (redemption.customerId != null && redemption.customerId !== '') {
            details.append(financialLink('Otevřít zákazníka', 'wallets', redemption.customerId, 'customerId'));
          } else if (redemption.customerPhone) {
            details.append(financialLink('Otevřít zákazníka podle telefonu', 'wallets', redemption.customerPhone, 'customerPhone'));
          }
          const allocationHeading = document.createElement('p');
          allocationHeading.textContent = Array.isArray(redemption.allocations)
            ? `Rezervace a jízdy: ${redemption.allocations.length}` : 'Rezervace a jízdy: Nedostupné';
          details.append(allocationHeading);
          for (const allocation of Array.isArray(redemption.allocations) ? redemption.allocations : []) {
            if (!allocation || typeof allocation !== 'object') continue;
            details.append(financialDetails('Pohyb rezervace / jízdy', [
              ['Poukaz ID', allocation.voucherId], ['Rezervace ID', allocation.reservationId],
              ['Jízda ID', allocation.rideId], ['Stav', allocation.status], ['Částka Kč', allocation.amountCzk],
              ['Vytvořeno', allocation.createdAt], ['Vyúčtováno', allocation.settledAt],
            ]));
          }
        }
        cell.append(details);
      } else if (key === 'customerVouchers') {
        const entries = row.customerVouchers;
        if (entries === null) cell.textContent = 'Nedostupné';
        else {
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = `Poukazy (${entries.length})`;
          details.append(summary);
          for (const { voucher, redemption } of entries) {
            details.append(financialDetails(voucher.code || 'Poukaz', [
              ['Původní hodnota Kč', voucher.valueCzk], ['Uplatněno', redemption.redeemedAt],
              ['Připsáno Kč', redemption.amountCzk], ['Bonus Kč', redemption.bonusCzk],
              ['Čerpáno Kč', redemption.consumptionCzk], ['Zbývá včetně rezervací Kč', redemption.remainingCreditCzk],
              ['Z toho rezervováno Kč', redemption.reservedCreditCzk], ['ID transakce', redemption.transactionId],
            ]));
            if (voucher.id != null && voucher.id !== '') details.append(financialLink('Otevřít poukaz', 'vouchers', voucher.id));
          }
          cell.append(details);
        }
      } else if (key === 'topupReceipt') {
        if (row.recordType === 'wallet_topup' && row.paidAt && row.paymentId) {
          const link = document.createElement('a');
          link.textContent = 'Stáhnout potvrzení';
          link.href = `/api/dispatch-staff/financial/topups/${encodeURIComponent(row.paymentId)}/receipt/pdf`;
          link.download = '';
          cell.append(link);
        } else {
          cell.textContent = '—';
        }
      } else if (key === 'paymentCheck') {
        if (row.orderNumber && row.status === 'pending'
          && ['wallet_topup', 'voucher_purchase'].includes(row.recordType)) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'secondary';
          button.textContent = 'Ověřit GP';
          button.addEventListener('click', () => void withButton(button, async () => {
            const result = await api(
              `dispatch-staff/financial/payments/${encodeURIComponent(row.orderNumber)}/reconcile`,
              'POST',
              {},
            );
            await loadOwnerFinancialDetail();
            const state = result.state === 'paid' ? 'zaplaceno a zaúčtováno'
              : result.state === 'failed' ? 'nezaplaceno'
                : result.state === 'pending' ? 'stále čeká na potvrzení' : result.state;
            const providerStatus = result.providerStatus ? ` (${result.providerStatus})` : '';
            message('owner-financial-status', `GP webpay: ${state}${providerStatus}.`);
          }));
          cell.append(button);
        } else {
          cell.textContent = '—';
        }
      } else if (key === 'documents') {
        if (value && row.id != null && row.id !== '') {
          const preview = document.createElement('a');
          preview.textContent = 'Zobrazit PDF';
          preview.href = `/api/dispatch-staff/financial/vouchers/${encodeURIComponent(row.id)}/pdf`;
          preview.target = '_blank';
          preview.rel = 'noopener';
          const voucherLink = document.createElement('a');
          voucherLink.textContent = 'Stáhnout poukaz';
          voucherLink.href = preview.href;
          voucherLink.download = '';
          const link = document.createElement('a');
          link.textContent = 'Stáhnout doklad';
          link.href = `/api/dispatch-staff/financial/vouchers/${encodeURIComponent(row.id)}/receipt/pdf`;
          link.download = '';
          cell.append(preview, document.createTextNode(' · '), voucherLink, document.createTextNode(' · '),
            voucherJpegButton(row, 'owner-financial-status'), document.createTextNode(' · '), link);
        } else {
          cell.textContent = '—';
        }
      } else if (key === 'voucherDeliveryActions') {
        if (row.recordType !== 'redemption' && row.isVoucherPaid && row.paymentId) {
          const changeEmail = document.createElement('button');
          changeEmail.type = 'button';
          changeEmail.className = 'secondary';
          changeEmail.textContent = 'Opravit e-mail';
          changeEmail.addEventListener('click', () => void withButton(changeEmail, async () => {
            const email = window.prompt('E-mail kupujícího (aktuálně: ' + (row.purchaserEmail || 'neuveden') + '):', row.purchaserEmail || '');
            if (email === null || !email.trim()) return;
            const verificationNote = window.prompt('Zapište, jak jste ověřili totožnost kupujícího a jeho žádost o změnu e-mailu (min. 10 znaků):');
            if (verificationNote === null || !verificationNote.trim()) return;
            await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(row.id)}/email`, 'PUT', {
              email: email.trim(),
              verificationNote: verificationNote.trim(),
            });
            await loadOwnerFinancialDetail();
            message('owner-financial-status', 'E-mail kupujícího byl změněn a zaznamenán do historie.');
            if (row.state === 'active' && window.confirm('Odeslat nyní původní PDF poukazu a potvrzení na novou adresu?')) {
              await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(row.id)}/resend`, 'POST', {});
              await loadOwnerFinancialDetail();
              message('owner-financial-status', 'Poukaz a potvrzení byly předány e-mailové službě k odeslání.');
            }
          }));
          cell.append(changeEmail);
          if (row.state === 'active') {
            const resend = document.createElement('button');
            resend.type = 'button';
            resend.className = 'secondary';
            resend.textContent = 'Znovu odeslat';
            resend.style.marginLeft = '6px';
            resend.addEventListener('click', () => void withButton(resend, async () => {
              await api(`dispatch-staff/financial/vouchers/${encodeURIComponent(row.id)}/resend`, 'POST', {});
              await loadOwnerFinancialDetail();
              message('owner-financial-status', 'Poukaz a potvrzení byly předány e-mailové službě k odeslání.');
            }));
            cell.append(resend);
          }
        }
        cell.append(voucherActionButtons(row, 'owner-financial-status', async () => {
          await Promise.all([loadOwnerFinancialDetail(), loadOwnerFinancialSummary()]);
        }));
        if (!cell.hasChildNodes()) cell.textContent = '—';
      } else if (key === 'walletHistory') {
        if (!row.customerPhone) {
          cell.textContent = 'Nedostupné';
          tableRow.append(cell);
          continue;
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = 'Historie transakcí';
        button.addEventListener('click', () => {
          openFinancialSelection('transactions', row.customerPhone, 'customerPhone');
        });
        cell.append(button);
      } else if (key === 'notificationHistory') {
        if (!Array.isArray(value)) {
          cell.textContent = 'Nedostupné';
        } else if (value.length === 0) {
          cell.textContent = 'Zatím žádná';
        } else {
          const details = document.createElement('details');
          const summary = document.createElement('summary');
          summary.textContent = `Upozornění (${value.length})`;
          const list = document.createElement('ul');
          const labels = { claimed: 'Stav odeslání nejistý', sent: 'Předáno e-mailové službě',
            failed: 'Chyba odeslání', cancelled: 'Zrušeno po změně platnosti' };
          for (const notification of value) {
            const item = document.createElement('li');
            item.textContent = `${notification.daysBefore} dní před ${financialCell(notification.expiresAt, 'expiresAt')}: `
              + `${labels[notification.state] || notification.state}`
              + (notification.providerStatus ? ` · stav doručení: ${notification.providerStatus}` : '')
              + (notification.error ? ` · ${notification.error}` : '');
            list.append(item);
          }
          details.append(summary, list);
          cell.append(details);
        }
      } else if (key === 'refundCancellation') {
        if (row.type === 'wallet_refund' && row.state === 'pending' && row.id?.startsWith('refund-')) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'secondary';
          button.textContent = 'Zrušit žádost';
          button.addEventListener('click', () => void withButton(button, async () => {
            if (!window.confirm('Opravdu peníze dosud nebyly vráceny? Zrušení uvolní rezervovaný kredit.')) return;
            const reason = window.prompt('Uveďte důvod zrušení žádosti (nejméně 3 znaky):');
            if (reason === null) return;
            await api('dispatch-staff/financial/wallet-refunds/cancel', 'POST', {
              refundId: row.id.slice('refund-'.length), reason, paymentNotRefunded: true,
            });
            await loadOwnerFinancialDetail();
            message('owner-financial-status', 'Žádost o vrácení byla zrušena.');
          }));
          cell.append(button);
        } else cell.textContent = '—';
      } else {
        if (key === 'deliverySummary') cell.style.whiteSpace = 'pre-wrap';
        cell.textContent = financialCell(value, key);
      }
      tableRow.append(cell);
    }
    body.append(tableRow);
  }
  table.append(head, body);
  root.append(table);
}

async function loadOwnerFinancialDetail() {
  const version = accountVersion;
  const request = ++ownerFinancialRequest;
  const root = byId('owner-financial-detail');
  root.replaceChildren();
  ownerFinancialRows = [];
  message('owner-financial-status', 'Načítám finanční evidenci…');
  const query = financialQuery();
  const suffix = query ? `?${query}` : '';
  const endpoints = {
    wallets: `dispatch-staff/financial/wallets${suffix}`,
    vouchers: 'dispatch-staff/financial/vouchers',
    payments: `dispatch-staff/financial/payments${suffix}`,
    transactions: `dispatch-staff/financial/transactions${suffix}`,
  };
  try {
    const data = await api(ownerFinancialView === 'wallets' && ownerFinancialSelection?.view === 'wallets'
      ? 'dispatch-staff/financial/wallets' : endpoints[ownerFinancialView]);
    if (version !== accountVersion || request !== ownerFinancialRequest || user?.role !== 'owner') return;
    if (ownerFinancialView === 'wallets') {
      if (!Array.isArray(data.wallets)
          || data.wallets.some((wallet) => !wallet || typeof wallet !== 'object' || Array.isArray(wallet))) {
        throw new Error('Seznam peněženek má neplatný formát.');
      }
      const allWallets = ownerFinancialSelection?.view === 'wallets'
        ? data.wallets.filter((wallet) => wallet[ownerFinancialSelection.key] != null
          && String(wallet[ownerFinancialSelection.key]).trim() === ownerFinancialSelection.id.trim())
        : data.wallets;
      if (ownerFinancialSelection?.view === 'wallets' && allWallets.length > 1) {
        throw new Error('Zákaznický identifikátor není jednoznačný; propojení nelze bezpečně otevřít.');
      }
      const { vouchers: linkedVouchers, warning: linkedVouchersWarning } = await loadLinkedVouchers(api);
      if (version !== accountVersion || request !== ownerFinancialRequest || user?.role !== 'owner') return;
      if (linkedVouchersWarning) {
        const warning = document.createElement('p');
        warning.setAttribute('role', 'alert');
        warning.textContent = linkedVouchersWarning;
        root.append(warning);
      }
      const summaryData = query ? await api('dispatch-staff/financial/wallets') : data;
      if (version !== accountVersion || request !== ownerFinancialRequest || user?.role !== 'owner') return;
      if (!Array.isArray(summaryData.wallets)
          || summaryData.wallets.some((wallet) => !wallet || typeof wallet !== 'object' || Array.isArray(wallet))) {
        throw new Error('Souhrn peněženek má neplatný formát.');
      }
      const summary = summarizeWallets(summaryData.wallets);
      const money = (amount) => amount === null ? 'Nedostupné' : `${amount.toLocaleString('cs-CZ')} Kč`;
      const walletCount = (count) => count === null ? 'Nedostupné' : count.toLocaleString('cs-CZ');
      const summaryRows = [
        ['Počet peněženek', walletCount(summary.count)],
        ['Aktivní', walletCount(summary.countByStatus.active)],
        ['Brzy expiruje', walletCount(summary.countByStatus.expiring)],
        ['Expirované', walletCount(summary.countByStatus.expired)],
        ['Bez dobití', walletCount(summary.countByStatus.no_topup)],
        ['Zaplacený kredit', money(summary.paidCzk)],
        ['Bonusový kredit', money(summary.bonusCzk)],
        ['Zůstatek celkem', money(summary.balanceCzk)],
        ['Expirovaný zaplacený kredit', money(summary.expiredPaidCzk)],
      ];
      const summarySection = document.createElement('section');
      summarySection.className = 'wallet-summary';
      const summaryHeading = document.createElement('h3');
      summaryHeading.textContent = 'Souhrn peněženek';
      const summaryCards = document.createElement('div');
      summaryCards.className = 'financial-summary-cards';
      for (const [label, value] of summaryRows) {
        const card = document.createElement('article');
        card.className = 'financial-summary-card';
        const name = document.createElement('span');
        name.textContent = label;
        const amount = document.createElement('strong');
        amount.textContent = value;
        card.append(name, amount);
        summaryCards.append(card);
      }
      summarySection.append(summaryHeading, summaryCards);
      root.append(summarySection);
      if (summary.warnings.length) {
        const warnings = document.createElement('ul');
        warnings.className = 'wallet-alerts';
        warnings.setAttribute('aria-label', 'Upozornění k peněženkám');
        for (const warning of summary.warnings) {
          const item = document.createElement('li');
          item.textContent = warning;
          warnings.append(item);
        }
        root.append(warnings);
      }
      const identityCounts = { customerId: new Map(), customerPhone: new Map() };
      for (const candidate of data.wallets) {
        for (const [key, counts] of Object.entries(identityCounts)) {
          const value = candidate[key] == null ? '' : String(candidate[key]).trim();
          if (value) counts.set(value, (counts.get(value) || 0) + 1);
        }
      }
      const wallets = filterWalletsByStatus(allWallets, byId('owner-financial-filters').elements.walletStatus.value)
        .map((wallet) => {
          const identities = Object.entries(identityCounts).map(([key, counts]) => {
            const value = wallet[key] == null ? '' : String(wallet[key]).trim();
            return value ? counts.get(value) === 1 : null;
          });
          const unique = identities.includes(true) && !identities.includes(false);
          const safeVouchers = unique ? linkedVouchers : null;
          return ({
          ...wallet,
          paidCzk: walletDisplayValue(wallet, 'paidCzk'),
          bonusCzk: walletDisplayValue(wallet, 'bonusCzk'),
          voucherCzk: walletDisplayValue(wallet, 'voucherCzk'),
          voucherRedemptionCount: walletDisplayValue(wallet, 'voucherRedemptionCount'),
          voucherPaidCreditedCzk: walletDisplayValue(wallet, 'voucherPaidCreditedCzk'),
          voucherBonusCreditedCzk: walletDisplayValue(wallet, 'voucherBonusCreditedCzk'),
          voucherFreeCreditedCzk: walletDisplayValue(wallet, 'voucherFreeCreditedCzk'),
          voucherUnknownCreditedCzk: walletDisplayValue(wallet, 'voucherUnknownCreditedCzk'),
          balanceCzk: walletDisplayValue(wallet, 'balanceCzk'),
          lastTopupAt: walletDisplayValue(wallet, 'lastTopupAt'),
          expiresAt: walletDisplayValue(wallet, 'expiresAt'),
          walletStatusLabel: walletStatusLabel(wallet.walletStatus),
          expiredPaidCzk: walletDisplayValue(wallet, 'expiredPaidCzk'),
          reservedCzk: walletDisplayValue(wallet, 'reservedCzk'),
          availableCzk: walletDisplayValue(wallet, 'availableCzk'),
          positive: walletDisplayValue(wallet, 'positive'),
          ...Object.fromEntries(['voucherTrackedConsumptionCzk', 'voucherTrackedRemainingCzk',
            'voucherUnattributedBalanceCzk', 'voucherPaidRemainingCzk', 'voucherFreeRemainingCzk',
            'voucherBonusRemainingCzk', 'voucherUnknownRemainingCzk', 'totalPaidTopupCzk', 'rideCreditConsumedCzk',
            'voucherRideConsumedCzk', 'voucherUnattributedConsumptionCzk']
            .map((key) => [key, walletDisplayValue(wallet, key)])),
          customerVouchers: customerVouchers(wallet, safeVouchers),
          customerVoucherSummary: customerVoucherSummary(wallet, safeVouchers),
          });
        });
      for (const wallet of wallets) {
        for (const key of ['count', 'nominalCzk', 'creditedCzk', 'consumptionCzk', 'remainingCreditCzk', 'bonusCzk']) {
          wallet[`customerVoucher_${key}`] = wallet.customerVoucherSummary?.[key] ?? 'Nedostupné';
        }
      }
      ownerFinancialRows = wallets;
      appendFinancialTable(root, 'Peněženky zákazníků', wallets, [
        ['customerName', 'Zákazník'], ['customerPhone', 'Telefon'], ['customerEmail', 'E-mail'],
        ['totalPaidTopupCzk', 'Prokazatelně připsaná peněžní dobití před vratkami'], ['rideCreditConsumedCzk', 'Úhrady jízd ze všech složek kreditu'],
        ['voucherRideConsumedCzk', 'Úhrady jízd z poukazové složky'], ['voucherUnattributedConsumptionCzk', 'Z toho bez doloženého poukazu'],
        ['paidCzk', 'Zaplacený kredit'], ['bonusCzk', 'Bonusový kredit'], ['voucherCzk', 'Poukazový kredit'],
        ['voucherRedemptionCount', 'Počet uplatněných poukazů'],
        ['voucherPaidCreditedCzk', 'Ze zaplacených poukazů připsáno'],
        ['voucherBonusCreditedCzk', 'Bonus z poukazů připsán'],
        ['voucherFreeCreditedCzk', 'Z bezplatných poukazů připsáno'],
        ['voucherUnknownCreditedCzk', 'Z poukazů s neověřeným původem připsáno'],
        ['customerVoucher_count', 'Počet propojených poukazů'], ['customerVoucher_nominalCzk', 'Nominální hodnota poukazů'],
        ['customerVoucher_creditedCzk', 'Z poukazů připsáno včetně bonusů'], ['customerVoucher_consumptionCzk', 'Z poukazů čerpáno'],
        ['customerVoucher_remainingCreditCzk', 'Z poukazů zbývá včetně rezervací'], ['customerVoucher_bonusCzk', 'Bonusy z poukazů'],
        ['voucherTrackedConsumptionCzk', 'Čerpáno ze sledovaných poukazů'],
        ['voucherTrackedRemainingCzk', 'Zbývá ze sledovaných poukazů včetně rezervací'],
        ['voucherUnattributedBalanceCzk', 'Historický nepřiřazený zůstatek'],
        ['voucherPaidRemainingCzk', 'Zbývá z placených poukazů'], ['voucherFreeRemainingCzk', 'Zbývá z bezplatných poukazů'],
        ['voucherBonusRemainingCzk', 'Zbývá bonus z poukazů'], ['voucherUnknownRemainingCzk', 'Zbývá z neověřeného zdroje'],
        ['balanceCzk', 'Zůstatek celkem'], ['lastTopupAt', 'Poslední dobití'], ['expiresAt', 'Platnost do'],
        ['walletStatusLabel', 'Stav'], ['expiredPaidCzk', 'Expirovaný zaplacený kredit'],
        ['reservedCzk', 'Rezervováno'], ['availableCzk', 'Dostupné'], ['positive', 'Kladný zůstatek'],
        ['customerVouchers', 'Detail zákazníka a poukazy'], ['walletHistory', 'Historie transakcí'], ['notificationHistory', 'Historie upozornění'],
      ], 'Peněženky pro zvolený stav nebyly nalezeny.');
      byId('owner-wallet-status-filter-label').hidden = false;
    } else if (ownerFinancialView === 'vouchers') {
      if (!Array.isArray(data.vouchers) || data.vouchers.some((v) => !v || typeof v !== 'object' || Array.isArray(v))) {
        throw new Error('Seznam poukazů má neplatný formát.');
      }
      const filters = Object.fromEntries(new FormData(byId('owner-financial-filters')));
      const selected = ownerFinancialSelection?.view === 'vouchers'
        ? data.vouchers.filter((voucher) => voucher.id != null && String(voucher.id) === ownerFinancialSelection.id)
        : filterVouchers(data.vouchers, filters);
      if (data.vouchers.some((voucher) => voucherRedemptions(voucher) === null)) {
        const warning = document.createElement('p');
        warning.textContent = 'U části poukazů není historie uplatnění dostupná. Vyhledání podle uplatnění nebo zákazníka může být neúplné.';
        root.append(warning);
      }
      const metrics = summarizeVouchers(selected);
      const summarySection = document.createElement('section');
      const summaryHeading = document.createElement('h3');
      summaryHeading.textContent = 'Souhrn vybraných poukazů';
      const cards = document.createElement('div');
      cards.className = 'financial-summary-cards';
      for (const [label, value, money] of [
        ['Vydáno', metrics.issued], ['Prodané', metrics.sold], ['Bezplatné', metrics.free],
        ['Nominální hodnota', metrics.nominal, true], ['Přijaté platby', metrics.received, true],
        ['Uplatněné', metrics.redeemed], ['Neuplatněné', metrics.unredeemed],
        ['Uplatněná hodnota', metrics.redeemedValue, true], ['Nevyužitá hodnota aktivních poukazů', metrics.outstanding, true],
        ['Expirované', metrics.expired], ['Nominální hodnota expirovaných', metrics.expiredValue, true],
        ['Stornované', metrics.cancelled], ['Nominální hodnota stornovaných', metrics.cancelledValue, true],
        ['Přiznané bonusy při uplatnění', metrics.bonuses, true],
      ]) {
        const card = document.createElement('article');
        card.className = 'financial-summary-card';
        const name = document.createElement('span');
        const amount = document.createElement('strong');
        name.textContent = label;
        amount.textContent = value === null ? 'Nedostupné' : `${value.toLocaleString('cs-CZ')}${money ? ' Kč' : ''}`;
        card.append(name, amount);
        cards.append(card);
      }
      summarySection.append(summaryHeading, cards);
      root.append(summarySection);
      const isVoucherPaid = (voucher) => voucher.paymentVerified === true;
      const paymentStatusLabel = (voucher) => {
        if (voucher.metadata?.source === 'promotional') return 'Propagační';
        if (isVoucherPaid(voucher)) return 'Zaplaceno';
        if (voucher.paymentStatus === 'paid') return 'Nesoulad – ověřte platbu';
        if (voucher.paymentStatus === 'pending' || voucher.state === 'pending') return 'Čeká';
        if (voucher.paymentStatus === 'cancelled' || voucher.state === 'cancelled') return 'Zrušeno';
        if (voucher.paymentStatus === 'refunded' || voucher.state === 'refunded') return 'Vráceno';
        if (voucher.paymentStatus === 'failed') return 'Nezaplaceno';
        return '—';
      };
      const deliveryStatusLabels = {
        not_started: 'Neodesláno',
        pending: 'Čeká na odeslání',
        sending: 'Odesílá se',
        sent: 'Předáno e-mailové službě',
        failed: 'Chyba odeslání',
      };
      const providerStatusLabels = {
        delivered: 'Doručeno',
        opened: 'Otevřeno',
        hard_bounce: 'Nedoručeno',
        soft_bounce: 'Dočasně nedoručeno',
        blocked: 'Blokováno',
        spam: 'Označeno jako spam',
        deferred: 'Dočasně odloženo',
        invalid: 'Neplatná adresa',
      };
      const vouchers = selected.map((voucher) => ({
        ...voucher,
        isVoucherPaid: isVoucherPaid(voucher),
        confirmedPaidCzk: isVoucherPaid(voucher) ? voucher.paidCzk
          : voucher.metadata?.source === 'promotional' ? 0 : null,
        sourceLabel: voucher.metadata?.source === 'promotional' ? 'Propagační'
          : voucher.paymentId ? 'Zakoupený'
          : voucher.state === 'pending' ? 'Nákup – čeká na platbu' : 'Neznámý',
        voucherStateLabel: voucherStateLabel(voucher),
        paymentStatusLabel: paymentStatusLabel(voucher),
        deliveryStatusLabel: deliveryStatusLabels[voucher.deliveryStatus] ?? voucher.deliveryStatus ?? '—',
        providerDeliveryStatusLabel: providerStatusLabels[voucher.providerDeliveryStatus]
          ?? voucher.providerDeliveryStatus ?? '—',
        recipientEmail: voucher.recipientEmail ?? voucher.metadata?.recipientEmail ?? voucher.metadata?.recipient_email ?? null,
        documents: voucher.metadata?.source === 'promotional' || isVoucherPaid(voucher),
        deliverySummary: [
          `E-mail kupujícího: ${voucher.purchaserEmail || 'Nedostupné'}`,
          `E-mail příjemce: ${voucher.metadata?.recipientEmail ?? voucher.metadata?.recipient_email ?? 'Nedostupné'}`,
          `Odeslání: ${deliveryStatusLabels[voucher.deliveryStatus] ?? voucher.deliveryStatus ?? 'neznámý'}; pokusů: ${voucher.deliveryAttempts ?? 'Nedostupné'}`,
          `Potvrzení služby: ${providerStatusLabels[voucher.providerDeliveryStatus] ?? voucher.providerDeliveryStatus ?? 'zatím není k dispozici'}`,
          ...(Array.isArray(voucher.deliveryHistory) ? voucher.deliveryHistory : []).map((event) => {
            const date = event.createdAt ? new Date(event.createdAt).toLocaleString('cs-CZ') : 'bez data';
            const recipient = event.recipientEmail ? ` → ${event.recipientEmail}` : '';
            const note = event.note ? `; poznámka: ${event.note}` : '';
            const error = event.error ? `; detail: ${event.error}` : '';
            return `${date}: ${event.eventType}${recipient}${note}${error}`;
          }),
        ].join('\n'),
      }));
      const redemptions = vouchers.flatMap((voucher) => (voucherRedemptions(voucher) || []).map((redemption) => ({
        ...redemption, recordType: 'redemption', voucherCode: voucher.code, redemptionBonusCzk: redemption.bonusCzk,
      })));
      ownerFinancialRows = voucherExportRows(vouchers);
      appendFinancialTable(root, 'Poukazy a uplatnění', vouchers, [
        ['createdAt', 'Vytvořeno'], ['purchasedAt', 'Zakoupeno'], ['sourceLabel', 'Původ'], ['code', 'Kód'], ['confirmedPaidCzk', 'Potvrzeno Kč'],
        ['bonusCzk', 'Bonus'], ['valueCzk', 'Původní hodnota'], ['remainingCzk', 'Nevyužitá hodnota poukazu'],
        ['consumptionCzk', 'Čerpáno z kreditu'], ['remainingCreditCzk', 'Kredit zbývá včetně rezervací'], ['reservedCreditCzk', 'Z toho rezervováno'],
        ['expiresAt', 'Platnost do'], ['voucherStateLabel', 'Stav poukazu'],
        ['paymentStatusLabel', 'Stav platby'], ['purchaserEmail', 'E-mail kupujícího'],
        ['recipientEmail', 'E-mail příjemce (pokud zadán)'], ['recipientName', 'Obdarovaný'], ['recipientMessage', 'Věnování'],
        ['deliveryStatusLabel', 'Stav odeslání'], ['providerDeliveryStatusLabel', 'Doručení'],
        ['deliveryRecipientEmail', 'Adresa posledního pokusu (stav sent patří této adrese)'],
        ['deliveryPendingRecipientEmail', 'Nová adresa čekající na odeslání'],
        ['deliveryNeedsResend', 'Nutné výslovné znovuodeslání na novou adresu'],
        ['deliverySummary', 'Historie e-mailů'], ['redemptions', 'Počet uplatnění'],
        ['voucherDetails', 'Detail'], ['documents', 'Doklad'], ['voucherDeliveryActions', 'Akce doručení'],
      ]);
      appendFinancialTable(root, 'Historie uplatnění', redemptions, [
        ['redeemedAt', 'Datum uplatnění'], ['voucherCode', 'Kód poukazu'],
        ['customerName', 'Zákazník'], ['customerPhone', 'Telefon'], ['amountCzk', 'Uplatněná hodnota'],
        ['bonusCzk', 'Bonus'], ['consumptionCzk', 'Čerpáno'], ['remainingCreditCzk', 'Zbývá včetně rezervací'],
        ['reservedCreditCzk', 'Z toho rezervováno'], ['transactionId', 'ID transakce'],
      ]);
    } else if (ownerFinancialView === 'payments') {
      ownerFinancialRows = [...data.payments, ...data.discrepancies.map((row) => ({
        ...row, recordType: 'discrepancy', description: row.description, receivedCzk: null, refundedCzk: null,
      }))];
      appendFinancialTable(root, 'Platby a refundace', data.payments, [
        ['eventDate', 'Datum'], ['customerName', 'Zákazník'], ['customerPhone', 'Telefon'],
        ['orderNumber', 'Číslo platby'],
        ['recordType', 'Typ záznamu'], ['paymentMethod', 'Způsob'], ['amountCzk', 'Částka'],
        ['receivedCzk', 'Přijato'], ['refundedCzk', 'Vráceno'], ['status', 'Stav'],
        ['providerStatus', 'Stav GP'], ['failureCode', 'Kód chyby'],
        ['refundStatus', 'Stav refundace'], ['refundReference', 'Reference'],
        ['topupReceipt', 'Potvrzení dobití'], ['paymentCheck', 'Ověření stavu'],
      ]);
      appendFinancialTable(root, 'Nesrovnalosti', data.discrepancies, [
        ['createdAt', 'Datum'], ['customerName', 'Zákazník'], ['code', 'Typ'],
        ['description', 'Popis'], ['amountCzk', 'Částka'], ['status', 'Stav'],
      ]);
    } else {
      const transactions = ownerFinancialSelection?.view === 'transactions'
        ? exactWalletTransactions(data.transactions, ownerFinancialSelection.id) : data.transactions;
      if (transactions === null) throw new Error('Nedostupné: historii nelze jednoznačně přiřadit podle telefonu.');
      ownerFinancialRows = transactions;
      appendFinancialTable(root, 'Historie peněženek', transactions, [
        ['createdAt', 'Datum'], ['customerName', 'Zákazník'], ['customerPhone', 'Telefon'],
        ['direction', 'Pohyb'], ['component', 'Složka'], ['amountCzk', 'Částka'],
        ['state', 'Stav'], ['type', 'Typ'], ['reason', 'Důvod'], ['externalReference', 'Reference'],
        ['cancelledAt', 'Zrušeno'], ['cancelledBy', 'Zrušil'], ['cancellationReason', 'Důvod zrušení'],
        ['refundCancellation', 'Zrušení žádosti'],
      ], 'Zatím nejsou žádné zaúčtované pohyby. Čekající platby najdete v záložce Platby a do historie peněženek se připíšou až po ověření.');
    }
    message('owner-financial-status');
  } catch (error) {
    if (version === accountVersion && request === ownerFinancialRequest) accountError('owner-financial-status', error, version);
  }
}

function exportOwnerFinancialCsv() {
  const columns = ownerFinancialView === 'wallets'
    ? [['customerName', 'Zákazník'], ['customerPhone', 'Telefon'], ['customerEmail', 'E-mail'],
      ['totalPaidTopupCzk', 'Prokazatelně připsaná peněžní dobití před vratkami Kč'], ['rideCreditConsumedCzk', 'Úhrady jízd ze všech složek Kč'],
      ['voucherRideConsumedCzk', 'Úhrady jízd z poukazové složky Kč'], ['voucherUnattributedConsumptionCzk', 'Z toho bez doloženého poukazu Kč'],
      ['paidCzk', 'Zaplacený kredit Kč'], ['bonusCzk', 'Bonusový kredit Kč'], ['voucherCzk', 'Poukazový kredit Kč'],
      ['voucherRedemptionCount', 'Počet uplatněných poukazů'],
      ['voucherPaidCreditedCzk', 'Ze zaplacených poukazů připsáno Kč'],
      ['voucherBonusCreditedCzk', 'Bonus z poukazů připsán Kč'],
      ['voucherFreeCreditedCzk', 'Z bezplatných poukazů připsáno Kč'],
      ['voucherUnknownCreditedCzk', 'Z poukazů s neověřeným původem připsáno Kč'],
      ['customerVoucher_count', 'Počet propojených poukazů'], ['customerVoucher_nominalCzk', 'Nominální hodnota Kč'],
      ['customerVoucher_creditedCzk', 'Připsáno z poukazů včetně bonusů Kč'], ['customerVoucher_consumptionCzk', 'Čerpáno z poukazů Kč'],
      ['customerVoucher_remainingCreditCzk', 'Zbývá z poukazů včetně rezervací Kč'], ['customerVoucher_bonusCzk', 'Bonusy z poukazů Kč'],
      ['voucherTrackedConsumptionCzk', 'Čerpáno ze sledovaných poukazů Kč'], ['voucherTrackedRemainingCzk', 'Zbývá ze sledovaných včetně rezervací Kč'],
      ['voucherUnattributedBalanceCzk', 'Historický nepřiřazený zůstatek Kč'],
      ['voucherPaidRemainingCzk', 'Zbývá z placených Kč'], ['voucherFreeRemainingCzk', 'Zbývá z bezplatných Kč'],
      ['voucherBonusRemainingCzk', 'Zbývá bonus Kč'], ['voucherUnknownRemainingCzk', 'Zbývá neověřený původ Kč'],
      ['balanceCzk', 'Zůstatek Kč'], ['lastTopupAt', 'Poslední dobití'], ['expiresAt', 'Platnost do'],
      ['walletStatusLabel', 'Stav'], ['expiredPaidCzk', 'Expirovaný zaplacený kredit Kč'],
      ['reservedCzk', 'Rezervováno Kč'], ['availableCzk', 'Dostupné Kč'], ['positive', 'Kladný zůstatek']]
    : ownerFinancialView === 'vouchers'
      ? voucherCsvColumns
      : ownerFinancialView === 'payments'
        ? [['eventDate', 'Datum'], ['customerName', 'Zákazník'], ['customerPhone', 'Telefon'],
          ['orderNumber', 'Číslo platby'], ['recordType', 'Typ'], ['paymentMethod', 'Způsob'], ['amountCzk', 'Částka Kč'],
          ['receivedCzk', 'Přijato Kč'], ['refundedCzk', 'Vráceno Kč'], ['status', 'Stav'],
          ['providerStatus', 'Stav GP'], ['failureCode', 'Kód chyby'],
          ['description', 'Popis nesrovnalosti']]
        : [['createdAt', 'Datum'], ['customerName', 'Zákazník'], ['customerPhone', 'Telefon'],
          ['direction', 'Pohyb'], ['component', 'Složka'], ['amountCzk', 'Částka Kč'],
          ['state', 'Stav'], ['type', 'Typ'], ['reason', 'Důvod'], ['externalReference', 'Reference']];
  const csv = csvText(columns, ownerFinancialRows);
  const blob = new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `finance-${ownerFinancialView}-${new Date().toISOString().slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

async function submitOwnerFinancialAction(form, endpoint, amountField = null) {
  const button = form.querySelector('[type="submit"]');
  button.disabled = true;
  message('owner-financial-action-status', 'Zpracovávám finanční akci…');
  try {
    const body = Object.fromEntries(new FormData(form));
    if (amountField) body[amountField] = Number(body[amountField]);
    if (form.id === 'owner-ride-refund-form' && body.occurredAt) body.occurredAt = new Date(body.occurredAt).toISOString();
    const result = await api(endpoint, 'POST', body);
    form.reset();
    message('owner-financial-action-status', result.message ?? 'Finanční akce byla zaevidována.');
    await Promise.all([loadOwnerFinancialSummary(), loadOwnerFinancialDetail()]);
  } catch (error) {
    message('owner-financial-action-status', error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function loadFleetAssignments() {
  const version = accountVersion;
  const request = ++assignmentsRequest;
  const root = byId('owner-assignments-list');
  const save = byId('owner-assignments-save');
  save.disabled = true;
  assignmentsVersion = '';
  root.replaceChildren();
  message('owner-assignments-status', 'Načítám zaměstnance a vozidla…');
  try {
    const result = await api('fleet-status');
    if (version !== accountVersion || request !== assignmentsRequest || user?.role !== 'owner') return;
    assignmentsVersion = result.assignmentVersion;
    if (!result.drivers.length || !result.vehicles.length) {
      root.textContent = !result.drivers.length ? 'Nejsou žádní zaměstnanci.' : 'Ve vozovém parku nejsou žádná vozidla.';
    }
    const grid = document.createElement('div');
    grid.className = 'assignment-grid';
    for (const driver of result.drivers) {
      const group = document.createElement('fieldset');
      group.dataset.driver = driver.username;
      const legend = document.createElement('legend');
      legend.textContent = driver.name;
      group.append(legend);
      for (const vehicle of result.vehicles) {
        const label = document.createElement('label');
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.value = vehicle.id;
        checkbox.checked = vehicle.drivers.some(({ username }) => username === driver.username);
        const description = document.createElement('span');
        description.textContent = `${vehicle.name} · ${vehicle.plate}${vehicle.unavailable ? ' · mimo provoz' : ''}`;
        label.append(checkbox, description);
        group.append(label);
      }
      grid.append(group);
    }
    root.append(grid);
    save.disabled = !result.drivers.length;
    message('owner-assignments-status');
    return true;
  } catch (error) {
    if (version === accountVersion && request === assignmentsRequest) accountError('owner-assignments-status', error, version);
  }
  return false;
}

byId('owner-assignments-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const version = accountVersion;
  const save = byId('owner-assignments-save');
  const assignments = [...byId('owner-assignments-list').querySelectorAll('fieldset')].map((group) => ({
    driver: group.dataset.driver,
    vehicleIds: [...group.querySelectorAll('input:checked')].map((input) => input.value),
  }));
  void (async () => {
    await withButton(save, async () => {
      try {
        await api('fleet-assignments', 'PUT', { version: assignmentsVersion, assignments });
        if (version !== accountVersion) return;
        if (await loadFleetAssignments() && version === accountVersion) {
          message('owner-assignments-status', 'Přiřazení aut bylo ověřeno a uloženo.');
        }
      } catch (error) {
        accountError('owner-assignments-status', error, version);
      }
    });
    if (!assignmentsVersion) save.disabled = true;
  })();
});
byId('owner-assignments-reload').addEventListener('click', () => void loadFleetAssignments());
byId('owner-assignments-list').addEventListener('change', () => message('owner-assignments-status'));
byId('driver-rides-tab').addEventListener('click', () => setDriverWorkspace('rides'));
byId('driver-shifts-tab').addEventListener('click', () => setDriverWorkspace('shifts'));
byId('owner-shifts-tab').addEventListener('click', () => {
  setOwnerWorkspace('shifts');
  void loadOwnerShiftCalendar();
});
byId('owner-calendar-tab').addEventListener('click', () => {
  setOwnerWorkspace('bookings');
  void loadOwnerBookingsCalendar();
});
byId('owner-assignments-tab').addEventListener('click', () => {
  setOwnerWorkspace('assignments');
  void loadFleetAssignments();
});
byId('owner-financial-tab').addEventListener('click', () => {
  setOwnerWorkspace('financial');
  void Promise.all([loadOwnerFinancialSummary(), loadOwnerFinancialDetail()]);
});
byId('owner-discounts-tab').addEventListener('click', () => {
  setOwnerWorkspace('discounts');
  void loadOwnerDiscounts();
});
byId('owner-vouchers-tab').addEventListener('click', () => {
  setOwnerWorkspace('vouchers');
  void loadOwnerPromotionalVouchers();
});
byId('owner-eet-tab').addEventListener('click', () => {
  setOwnerWorkspace('eet');
  void loadOwnerEet();
});
byId('owner-revenues-tab').addEventListener('click', () => {
  setOwnerWorkspace('revenues');
  void loadOwnerRevenues();
});
byId('refresh-owner-eet').addEventListener('click', () => void loadOwnerEet());
byId('owner-eet-filter').addEventListener('change', () => void loadOwnerEet());
byId('driver-revenues-tab').addEventListener('click', () => setDriverWorkspace('revenues'));
byId('refresh-owner-discounts').addEventListener('click', () => void loadOwnerDiscounts());
byId('refresh-owner-vouchers').addEventListener('click', () => void loadOwnerPromotionalVouchers());
byId('refresh-owner-revenues').addEventListener('click', () => void loadOwnerRevenues());
byId('refresh-driver-revenues').addEventListener('click', () => void loadDriverRevenues());
for (const id of ['owner-revenues-filters', 'driver-revenues-filters']) {
  const form = byId(id);
  form.elements.preset.addEventListener('change', () => {
    if (form.elements.preset.value !== 'custom') applyRevenuePreset(form, form.elements.preset.value);
  });
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    void (id === 'owner-revenues-filters' ? loadOwnerRevenues() : loadDriverRevenues());
  });
}
byId('owner-revenues-csv').addEventListener('click', () => {
  if (!ownerRevenueReport) return;
  downloadRevenueCsv(ownerRevenueReport, 'ridicu');
});
byId('driver-revenues-csv').addEventListener('click', () => {
  if (!driverRevenueReport) return;
  downloadRevenueCsv(driverRevenueReport, 'ridice');
});
byId('owner-revenues-pdf').addEventListener('click', () => {
  const query = revenueQuery(byId('owner-revenues-filters'));
  window.open(`/api/dispatch-staff/financial/driver-revenues/pdf${query ? `?${query}` : ''}`, '_blank', 'noopener');
});
byId('driver-revenues-pdf').addEventListener('click', () => {
  const query = revenueQuery(byId('driver-revenues-filters'));
  window.open(`/api/driver-revenues/pdf${query ? `?${query}` : ''}`, '_blank', 'noopener');
});
byId('owner-revenue-handover-form').elements.driver.addEventListener('change', () => {
  if (ownerRevenueReport) renderHandoverPending(ownerRevenueReport);
});
byId('owner-revenue-reward-form').elements.driver.addEventListener('change', () => {
  if (!ownerRevenueReport) return;
  const driver = ownerRevenueReport.drivers.find((item) =>
    item.id === byId('owner-revenue-reward-form').elements.driver.value);
  if (!driver) return;
  byId('owner-revenue-reward-form').elements.kind.value = driver.setting?.kind ?? 'none';
  byId('owner-revenue-reward-form').elements.value.value = driver.setting?.value ?? 0;
});
byId('owner-revenue-handover-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void withButton(event.submitter, async () => {
    const form = byId('owner-revenue-handover-form');
    const checked = [...form.querySelectorAll('input[name="ride"]:checked')];
    if (!checked.length) throw new Error('Vyberte alespoň jednu hotovostní jízdu.');
    const rides = checked.map((input) => ({ id: input.value, amountCzk: Number(input.dataset.amount) }));
    await api('dispatch-staff/financial/driver-revenues/cash-handover', 'POST', {
      driverId: form.elements.driver.value,
      recipient: form.elements.recipient.value,
      rides,
    });
    message('owner-revenue-handover-status', 'Předání hotovosti bylo zaznamenáno.');
    await loadOwnerRevenues();
  });
});
byId('owner-revenue-reward-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void withButton(event.submitter, async () => {
    const form = byId('owner-revenue-reward-form');
    const result = await api(
      `dispatch-staff/financial/driver-revenues/${encodeURIComponent(form.elements.driver.value)}/settings`,
      'PUT',
      { kind: form.elements.kind.value, value: Number(form.elements.value.value) },
    );
    message('owner-revenue-reward-status',
      result.setting.kind === 'none' ? 'Automatická odměna je vypnutá.'
        : `Nastavení odměny bylo uložené; výplata se neprovádí automaticky.`);
    await loadOwnerRevenues();
  });
});
byId('owner-discount-cancel').addEventListener('click', () => {
  const form = byId('owner-discount-form');
  form.reset();
  form.elements.active.checked = true;
  byId('owner-discount-cancel').hidden = true;
});
byId('owner-discount-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const id = String(data.get('id') ?? '');
  const body = {
    code: String(data.get('code') ?? '').trim(),
    kind: String(data.get('kind') ?? 'percent'),
    valueCzk: Number(data.get('valueCzk')),
    startsAt: localDateTimeIso(data.get('startsAt')),
    endsAt: localDateTimeIso(data.get('endsAt')),
    totalLimit: data.get('totalLimit') ? Number(data.get('totalLimit')) : null,
    perCustomerLimit: data.get('perCustomerLimit') ? Number(data.get('perCustomerLimit')) : null,
    active: form.elements.active.checked,
    stackable: form.elements.stackable.checked,
    metadata: { name: String(data.get('name') ?? '').trim() },
  };
  void withButton(form.querySelector('[type="submit"]'), async () => {
    try {
      if (id) await api(`dispatch-staff/discount-codes/${encodeURIComponent(id)}`, 'PUT', body);
      else await api('dispatch-staff/discount-codes', 'POST', body);
      form.reset();
      form.elements.active.checked = true;
      byId('owner-discount-cancel').hidden = true;
      await loadOwnerDiscounts();
      message('owner-discounts-status', 'Slevová akce byla uložena.');
    } catch (error) {
      accountError('owner-discounts-status', error, accountVersion);
    }
  });
});
const promotionalForm = byId('owner-promo-vouchers-form');
const voucherPreview = byId('owner-voucher-preview');
const voucherPreviewLink = byId('owner-voucher-preview-link');
const voucherPreviewStatus = byId('owner-voucher-preview-status');
let voucherPreviewTimer;
let voucherPreviewRequest;
let voucherPreviewUrl;
let voucherPreviewVersion = 0;
function setDefaultPromotionalExpiry() {
  const now = new Date();
  const day = Math.min(now.getDate(), new Date(now.getFullYear() + 1, now.getMonth() + 1, 0).getDate());
  const expiry = new Date(now.getFullYear() + 1, now.getMonth(), day, now.getHours(), now.getMinutes());
  const pad = (value) => String(value).padStart(2, '0');
  promotionalForm.elements.expiresAt.value = `${expiry.getFullYear()}-${pad(expiry.getMonth() + 1)}-${pad(expiry.getDate())}T${pad(expiry.getHours())}:${pad(expiry.getMinutes())}`;
}
setDefaultPromotionalExpiry();
function updatePromotionalPreview() {
  const version = ++voucherPreviewVersion;
  clearTimeout(voucherPreviewTimer);
  voucherPreviewRequest?.abort();
  if (voucherPreviewUrl) URL.revokeObjectURL(voucherPreviewUrl);
  voucherPreviewUrl = null;
  voucherPreview.hidden = true;
  voucherPreview.removeAttribute('src');
  voucherPreviewLink.hidden = true;
  voucherPreviewLink.removeAttribute('href');
  const data = new FormData(promotionalForm);
  const valueCzk = Number(data.get('valueCzk'));
  const expiresAt = localDateTimeIso(data.get('expiresAt'));
  if (!Number.isSafeInteger(valueCzk) || valueCzk < 1 || valueCzk > 50000
      || !expiresAt || Date.parse(expiresAt) <= Date.now()) {
    voucherPreviewStatus.textContent = 'Pro náhled zadejte hodnotu a budoucí platnost poukazu.';
    return;
  }
  voucherPreviewStatus.textContent = 'Připravuji náhled s neplatným ukázkovým kódem…';
  voucherPreviewTimer = setTimeout(async () => {
    voucherPreviewRequest = new AbortController();
    try {
      const response = await fetch('/api/dispatch-staff/financial/vouchers/promotional/preview/pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          valueCzk, expiresAt,
          recipientName: String(data.get('recipientName') ?? ''),
          recipientMessage: String(data.get('recipientMessage') ?? ''),
        }),
        signal: voucherPreviewRequest.signal,
      });
      if (!response.ok) {
        const detail = await response.json();
        throw new Error(detail.error || 'Náhled se nepodařilo načíst.');
      }
      const blob = await response.blob();
      if (version !== voucherPreviewVersion) return;
      voucherPreviewUrl = URL.createObjectURL(blob);
      voucherPreview.src = `${voucherPreviewUrl}#toolbar=0&navpanes=0&view=Fit`;
      voucherPreviewLink.href = voucherPreviewUrl;
      voucherPreviewLink.hidden = false;
      voucherPreview.hidden = false;
      voucherPreviewStatus.textContent = 'Náhled obsahuje neplatný ukázkový kód.';
    } catch (error) {
      if (error.name !== 'AbortError' && version === voucherPreviewVersion) {
        voucherPreviewStatus.textContent = error.message || 'Náhled se nepodařilo načíst.';
      }
    }
  }, 400);
}
promotionalForm.addEventListener('input', updatePromotionalPreview);
promotionalForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const data = new FormData(form);
  const expiresAt = localDateTimeIso(data.get('expiresAt'));
  const body = {
    valueCzk: Number(data.get('valueCzk')),
    count: Number(data.get('count')),
    expiresAt,
    series: String(data.get('series') ?? '').trim(),
    purpose: String(data.get('purpose') ?? '').trim(),
    recipientName: String(data.get('recipientName') ?? '').trim(),
    recipientMessage: String(data.get('recipientMessage') ?? '').trim(),
  };
  void withButton(form.querySelector('[type="submit"]'), async () => {
    try {
      const result = await api('dispatch-staff/financial/vouchers/promotional', 'POST', body);
      form.reset();
      setDefaultPromotionalExpiry();
      updatePromotionalPreview();
      const downloads = byId('owner-created-vouchers');
      downloads.replaceChildren();
      for (const voucher of result.vouchers) {
        const link = document.createElement('a');
        link.textContent = `Stáhnout poukázku PDF – ${voucher.code}`;
        link.href = `/api/dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/pdf`;
        link.download = `poukaz-${voucher.code}.pdf`;
        const paragraph = document.createElement('p');
        paragraph.append(link, document.createTextNode(' · '), voucherJpegButton(voucher, 'owner-vouchers-status'));
        downloads.append(paragraph);
      }
      await loadOwnerPromotionalVouchers();
      message('owner-vouchers-status', `Vytvořeno ${result.vouchers.length} poukazů ze série „${result.series}“.`);
    } catch (error) {
      accountError('owner-vouchers-status', error, accountVersion);
    }
  });
});
byId('refresh-owner-financial').addEventListener('click', () => withButton(byId('refresh-owner-financial'), async () => {
  await Promise.all([loadOwnerFinancialSummary(), loadOwnerFinancialDetail()]);
}));
byId('owner-financial-filters').addEventListener('submit', (event) => {
  event.preventDefault();
  ownerFinancialSelection = null;
  void loadOwnerFinancialDetail();
});
for (const tab of document.querySelectorAll('[data-financial-view]')) {
  tab.addEventListener('click', () => {
    ownerFinancialView = tab.dataset.financialView;
    ownerFinancialSelection = null;
    for (const candidate of document.querySelectorAll('[data-financial-view]')) {
      candidate.setAttribute('aria-pressed', String(candidate === tab));
    }
    byId('owner-wallet-status-filter-label').hidden = ownerFinancialView !== 'wallets';
    void loadOwnerFinancialDetail();
  });
}
byId('owner-financial-export').addEventListener('click', exportOwnerFinancialCsv);
byId('owner-voucher-settings-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('[type="submit"]');
  const field = form.elements.voucherPresetAmountsCzk;
  const amounts = field.value.split(',').map((value) => value.trim()).map(Number);
  if (amounts.some((amount) => !Number.isSafeInteger(amount) || amount < 100 || amount > 50000)
      || new Set(amounts).size !== amounts.length || amounts.length < 1 || amounts.length > 12) {
    message('owner-voucher-settings-status', 'Zadejte 1 až 12 jedinečných celočíselných částek od 100 do 50 000 Kč.', true);
    return;
  }
  void withButton(button, async () => {
    try {
      const result = await api('dispatch-staff/financial/settings', 'PUT', {
        voucherPresetAmountsCzk: amounts,
      });
      field.value = result.voucherPresetAmountsCzk.join(', ');
      message('owner-voucher-settings-status', 'Předvolené hodnoty byly uloženy.');
    } catch (error) {
      showError('owner-voucher-settings-status', error);
    }
  });
});
byId('owner-wallet-refund-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void submitOwnerFinancialAction(event.currentTarget, 'dispatch-staff/financial/wallet-refunds', 'amountCzk');
});
byId('owner-wallet-refund-complete-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void submitOwnerFinancialAction(event.currentTarget, 'dispatch-staff/financial/wallet-refunds/complete');
});
byId('owner-ride-refund-form').addEventListener('submit', (event) => {
  event.preventDefault();
  void submitOwnerFinancialAction(event.currentTarget, 'dispatch-staff/financial/ride-refunds', 'amountCzk');
});
byId('edit-driver-day').addEventListener('click', () => {
  if (driverDay.value && driverDay.value >= localDay(Date.now())) void openDayAvailability(driverDay.value);
});

function setUser(nextUser, managedStaff = !byId('managed-staff').hidden) {
  stopOwnerPendingPolling();
  stopDriverShiftApprovalPolling();
  if (ownerEetPollTimer !== null) clearInterval(ownerEetPollTimer);
  ownerEetPollTimer = null;
  ownerEetPollInFlight = false;
  byId('owner-eet-alert').hidden = true;
  accountVersion += 1;
  user = nextUser;
  sessionReady = true;
  byId('signin').hidden = Boolean(user);
  byId('account').hidden = !user;
  byId('account-name').textContent = user ? user.name : '';
  byId('driver').hidden = user?.role !== 'driver';
  byId('owner').hidden = user?.role !== 'owner';
  byId('managed-staff').hidden = !managedStaff;
  byId('local-staff').hidden = managedStaff;
  byId('shift-list').replaceChildren();
  byId('shift-request-list').replaceChildren();
  shiftDraftSelections = [];
  shiftDraftSending = false;
  editingShiftDraftIndex = null;
  driverShiftRequests = [];
  quickShiftSelections = [];
  quickShiftSelectionsByDay.clear();
  quickShiftDay = '';
  quickShiftRows.replaceChildren();
  quickShift.hidden = true;
  renderShiftDraft();
  message('shift-draft-status');
  byId('owner-shift-requests').replaceChildren();
  byId('owner-discounts-list').replaceChildren();
  byId('owner-vouchers-list').replaceChildren();
  byId('owner-voucher-overview').replaceChildren();
  byId('owner-discount-form').reset();
  byId('owner-promo-vouchers-form').reset();
  setDefaultPromotionalExpiry();
  updatePromotionalPreview();
  byId('owner-created-vouchers').replaceChildren();
  byId('owner-discount-cancel').hidden = true;
  message('owner-discounts-status');
  message('owner-vouchers-status');
  ownerShiftRequests = [];
  if (ownerShiftDeleteDialog.open) ownerShiftDeleteDialog.close();
  byId('fleet-status').replaceChildren();
  byId('owner-assignments-list').replaceChildren();
  byId('owner-assignments-save').disabled = true;
  assignmentsVersion = '';
  assignmentsRequest += 1;
  message('owner-assignments-status');
  byId('driver-capacity').replaceChildren();
  byId('dialog-capacity').replaceChildren();
  message('driver-capacity-status');
  message('dialog-capacity-status');
  fleetVehicles = [];
  localFleet = false;
  byId('local-fleet-form').hidden = true;
  resetLocalFleetForm();
  updateOwnerVehicles();
  driverDayReservations.open = false;
  driverDayReservationsTitle.textContent = 'Rezervace vybraného dne';
  driverDayReservationsContent.replaceChildren();
  byId('booking-list').replaceChildren();
  byId('driver-list').replaceChildren();
  byId('owner-planning-settings').replaceChildren();
  byId('driver-planning-settings').replaceChildren();
  message('owner-planning-status');
  message('driver-planning-status');
  prioritySaving = false;
  setPriority({ drivers: [], configured: false });
  message('driver-priority-status');
  ownerShiftDayData = null;
  ownerBookingsDayData = null;
  overviewDrivers = [];
  driverShiftOverview.reset();
  driverMonthSummary.reset();
  setDriverWorkspace('rides');
  ownerShiftOverview.reset();
  ownerBookingsOverview.reset();
  ownerShiftDayDetails.open = false;
  ownerDayReservations.open = false;
  ownerDayReservationsTitle.textContent = 'Rezervace vybraného dne';
  ownerDayReservationsContent.replaceChildren();
  byId('owner-calendar').replaceChildren();
  ownerShiftDriverFilter.replaceChildren(new Option('Všichni řidiči', ''));
  ownerBookingDriver.replaceChildren(new Option('Všichni řidiči', ''));
  ownerShiftDriver.replaceChildren(new Option('Vyberte řidiče', ''));
  resetOwnerShiftEditor();
  byId('shift').reset();
  resetOwnerShiftEditor();
  setOwnerWorkspace('bookings');
  availabilityEditorVersion++;
  if (dayAvailabilityDialog.open) dayAvailabilityDialog.close();
  if (dayBookingDialog.open) dayBookingDialog.close();
  if (moveBookingDialog.open) moveBookingDialog.close();
  if (cancelBookingDialog.open) cancelBookingDialog.close();
  message('cancel-booking-result');
  dayAvailabilityForm.hidden = true;
  dayAvailabilityRows.replaceChildren();
  message('saved-day-availability');
  byId('create-driver').reset();
  byId('phone-booking').reset();
  const phoneSection = byId('phone-section');
  byId('owner-phone').open = byId('driver-phone').open = false;
  phoneSection.hidden = !user;
  if (user) byId(user.role === 'owner' ? 'owner-phone' : 'driver-phone').append(phoneSection);
  byId('phone-driver-label').hidden = user?.role !== 'owner';
  byId('phone-driver').disabled = user?.role !== 'owner';
  byId('phone-driver').replaceChildren(new Option('Vyberte řidiče', ''));
  message('shift-status');
  message('owner-status');
  message('move-booking-result');
  message('drivers-status');
  message('owner-shift-calendar-status');
  message('owner-booking-calendar-status');
  message('phone-status');
  if (user?.role === 'owner') {
    startOwnerPendingPolling();
    void checkOwnerEetAlert();
    ownerEetPollTimer = setInterval(() => void checkOwnerEetAlert(), 30000);
  }
  if (user?.role === 'driver') startDriverShiftApprovalPolling(user.username);
}

function accountError(id, error, version) {
  if (version !== accountVersion) return;
  if (error instanceof ApiError && error.status === 401) {
    setUser(null);
    message('account-status', 'Přihlášení vypršelo. Přihlaste se znovu.', true);
  } else {
    showError(id, error);
  }
}

async function loadDriverCapacity(day, version, request) {
  const root = byId('driver-capacity');
  const copyToDialog = () => {
    const dialogCapacity = byId('dialog-capacity');
    dialogCapacity.replaceChildren(...Array.from(root.children, (node) => node.cloneNode(true)));
    dialogCapacity.dataset.day = day;
    for (const row of dialogCapacity.querySelectorAll('[data-free-start]')) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary capacity-select';
      button.textContent = 'Vybrat tento čas';
      button.setAttribute('aria-label', `Vybrat ${row.dataset.vehicle}: ${row.textContent}`);
      row.append(' ', button);
    }
    byId('dialog-capacity-status').textContent = byId('driver-capacity-status').textContent;
    byId('dialog-capacity-status').className = byId('driver-capacity-status').className;
  };
  root.replaceChildren();
  message('driver-capacity-status', 'Načítám přehled oblastí…');
  copyToDialog();
  try {
    const result = await api(`driver-shift-capacity?date=${encodeURIComponent(day)}`);
    if (version !== accountVersion || request !== calendarVersion) return;
    const note = document.createElement('p');
    note.textContent = 'Rozpis směn u všech aut je orientační plán, nikoli rezervace konkrétního auta. Při schválení nebo výměně se může změnit. Aktuální výběr auta v aplikaci je uveden zvlášť jako „Právě vybráno“. Volné časy u vašich povolených aut jsou časy pro vaši další směnu; vaše vlastní směny je také omezují. Čekající žádosti auta neblokují.';
    root.append(note);
    if (result.unknownVehicles) {
      const warning = document.createElement('p');
      warning.textContent = 'Některá směna nemá určené auto. Volné časy mohou být omezené; kontaktujte majitele.';
      warning.className = 'capacity-warning';
      root.append(warning);
    }
    if (!result.vehicles.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Ve vozovém parku nejsou žádná vozidla. Obraťte se na majitele.';
      root.append(empty);
    }
    const visibleVehicles = result.vehicles.filter((vehicle) => vehicle.permitted || vehicle.shifts.length);
    if (result.vehicles.length && !visibleVehicles.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Nemáte povolené žádné auto. Obraťte se na majitele.';
      root.append(empty);
    }
    for (const vehicle of visibleVehicles) {
      const section = document.createElement('section');
      section.className = 'capacity-vehicle';
      const heading = document.createElement('h4');
      heading.textContent = `${vehicle.name} · ${vehicle.plate}`;
      section.append(heading);
      if (!vehicle.permitted) {
        const status = document.createElement('p');
        status.textContent = vehicle.shifts.some(({ own }) => own)
          ? 'Tato směna je na autě, které nyní nemáte povolené.'
          : 'Kolegovo auto · není vám přidělené.';
        section.append(status);
      }
      if (vehicle.unavailable) {
        const status = document.createElement('p');
        status.className = 'capacity-entry capacity-unavailable';
        status.textContent = 'Mimo provoz';
        section.append(status);
      }
      if (vehicle.selectedBy) {
        const current = document.createElement('p');
        current.className = 'capacity-current';
        current.textContent = `Právě vybráno: ${vehicle.selectedBy.own ? 'vy' : vehicle.selectedBy.name}`;
        section.append(current);
      }
      const entries = [
        ...vehicle.shifts.map((shift) => ({ ...shift, kind: shift.own ? 'own' : 'other' })),
        ...vehicle.free.map((interval) => ({ ...interval, kind: 'free' })),
      ].sort((a, b) => a.startAt.localeCompare(b.startAt));
      if (!entries.length) {
        const empty = document.createElement('p');
        empty.textContent = vehicle.permitted ? 'Ve vybraný den není znám žádný volný čas ani plánovaná směna.'
          : 'Ve vybraný den není plánovaná žádná směna.';
        section.append(empty);
      }
      for (const entry of entries) {
        const row = document.createElement('p');
        row.className = `capacity-entry capacity-${entry.kind}`;
        const label = entry.kind === 'free' ? 'Volné pro mou směnu'
          : entry.kind === 'own' ? 'Moje směna · plán' : `Směna: ${entry.name} · plán`;
        row.textContent = `${label} · ${dayRange(day, entry)}`;
        if (entry.kind === 'free') {
          row.dataset.freeStart = entry.startAt;
          row.dataset.freeEnd = entry.endAt;
          row.dataset.vehicle = `${vehicle.name} · ${vehicle.plate}`;
          row.dataset.vehicleId = vehicle.id;
        }
        section.append(row);
      }
      root.append(section);
    }
    if (!result.areas.length) {
      const empty = document.createElement('p');
      empty.textContent = 'Nemáte povolenou žádnou oblast. Obraťte se na majitele.';
      root.append(empty);
    }
    for (const area of result.areas) {
      const section = document.createElement('section');
      section.className = 'calendar-driver';
      const heading = document.createElement('h4');
      heading.textContent = area.name;
      section.append(heading);
      const colleagues = document.createElement('p');
      colleagues.textContent = 'Schválené směny kolegů';
      section.append(colleagues);
      if (area.shifts.length) {
        const list = document.createElement('ul');
        list.className = 'capacity-schedule-list';
        for (const shift of area.shifts) {
          const item = document.createElement('li');
          item.className = 'capacity-schedule-item capacity-other';
          const name = document.createElement('strong');
          name.textContent = shift.name;
          const time = document.createElement('span');
          time.textContent = dayRange(day, shift);
          item.append(name, time);
          list.append(item);
        }
        section.append(list);
      } else {
        const empty = document.createElement('p');
        empty.textContent = 'Žádný kolega tu tento den nemá schválenou směnu.';
        section.append(empty);
      }
      if (area.pending.length) {
        const pendingHeading = document.createElement('p');
        pendingHeading.textContent = 'Čekající žádosti kolegů (auto zatím nezabírají)';
        const list = document.createElement('ul');
        list.className = 'capacity-schedule-list';
        for (const shift of area.pending) {
          const item = document.createElement('li');
          item.className = 'capacity-schedule-item capacity-pending';
          const name = document.createElement('strong');
          name.textContent = shift.name;
          const time = document.createElement('span');
          time.textContent = dayRange(day, shift);
          item.append(name, time);
          list.append(item);
        }
        section.append(pendingHeading, list);
      }
      root.append(section);
    }
    message('driver-capacity-status', result.baseConfigured ? ''
      : 'Nemáte nastavenou výchozí základnu; bez ní nelze přijímat automatické rezervace.');
  } catch (error) {
    if (version === accountVersion && request === calendarVersion) accountError('driver-capacity-status', error, version);
  } finally {
    if (version === accountVersion && request === calendarVersion) copyToDialog();
  }
}

async function loadShifts() {
  const version = accountVersion;
  const request = ++calendarVersion;
  const day = driverDay.value;
  byId('driver-capacity').replaceChildren();
  message('driver-capacity-status');
  byId('edit-driver-day').disabled = !day || day < localDay(Date.now());
  void driverShiftOverview.refresh();
  if (driverWorkspace === 'shifts') void driverMonthSummary.refresh();
  message('saved-day-availability');
  byId('shift-list').replaceChildren();
  driverDayReservationsTitle.textContent = 'Rezervace vybraného dne';
  driverDayReservationsContent.textContent = day ? 'Načítám rezervace…' : 'Vyberte den v kalendáři.';
  if (!day) {
    message('shift-status', 'Vyberte den v kalendáři.');
    return;
  }
  void loadDriverCapacity(day, version, request);
  let calendar;
  let allRequests;
  let cancellations;
  try {
    [calendar, allRequests, cancellations] = await Promise.all([
      api(`driver-calendar?date=${encodeURIComponent(day)}`),
      api('shift-requests'),
      api('driver-shift-notifications'),
    ]);
  } catch (error) {
    if (version !== accountVersion || request !== calendarVersion) return;
    driverDayReservationsContent.textContent = 'Rezervace dne se nepodařilo načíst. Zkuste obnovit kalendář.';
    throw error;
  }
  if (version !== accountVersion || request !== calendarVersion) return;
  receiveDriverShiftApprovals(allRequests, cancellations);
  const { shifts, bookings, availability, requests } = calendar;
  driverShiftRequests = allRequests;
  driverShiftOverview.render();
  message('saved-day-availability', `Zadaná dostupnost: ${availabilityDescription(availability, shifts)}`);
  byId('shift-list').replaceChildren(...shifts.map((shift) => {
    const item = document.createElement('li');
    item.className = 'account';
    const range = document.createElement('span');
    range.textContent = formatRange(shift);
    item.append(range);
    if (new Date(shift.startAt) > new Date()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = 'Zrušit směnu';
      button.setAttribute('aria-label', `Zrušit směnu ${range.textContent}`);
      button.addEventListener('click', () => withButton(button, async () => {
        try {
          const result = await api(`shifts/${shift.id}`, 'DELETE');
          if (version !== accountVersion) return;
          await loadShifts();
          if (version === accountVersion) message('shift-status',
            `Žádost o zrušení čeká na schválení.${result.smsWarning ? ` ${result.smsWarning}` : ''}`, Boolean(result.smsWarning));
        } catch (error) {
          accountError('shift-status', error, version);
        }
      }));
      item.append(button);
    }
    return item;
  }));
  if (!shifts.length) {
    const item = document.createElement('li');
    item.textContent = 'V tento den nemáte žádnou směnu.';
    byId('shift-list').append(item);
  }
  renderDriverRequests(requests, version);
  renderDayReservations(day, bookings.map((booking) => ({ booking })), shifts, driverDayReservationsTitle, driverDayReservationsContent);
}

function updateDayAvailability() {
  const mode = dayAvailabilityMode.value;
  const ranges = byId('day-availability-ranges');
  ranges.hidden = ranges.disabled = !hasTimeRanges(mode);
  byId('day-availability-legend').textContent = mode === 'unavailable' ? 'Kdy nemůžu jezdit' : 'Kdy můžu jezdit';
  const count = dayAvailabilityRows.children.length;
  byId('add-availability-range').disabled = count >= 48;
  const empty = byId('day-availability-empty');
  empty.hidden = count > 0;
  empty.textContent = mode === 'unavailable' ? 'Bez zadaného úseku jste dostupní celý den.' : 'Bez zadaného úseku nejste dostupní.';
}

function appendAvailabilityRange(from = '', to = '') {
  const row = document.createElement('div');
  row.className = 'availability-row';
  for (const [name, title, value] of [['from', 'Od', from], ['to', 'Do', to]]) {
    const label = document.createElement('label');
    label.textContent = title;
    const input = document.createElement('input');
    input.type = 'time';
    input.name = name;
    input.value = value;
    input.required = true;
    label.append(input);
    row.append(label);
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'secondary';
  remove.textContent = 'Odebrat úsek';
  remove.addEventListener('click', () => {
    row.remove();
    updateDayAvailability();
    byId('add-availability-range').focus();
  });
  row.append(remove);
  dayAvailabilityRows.append(row);
  return row;
}

function loadDayAvailability(day, shifts, availability, pendingShifts = []) {
  dayAvailabilityRows.replaceChildren();
  const dayStart = pragueInstants(`${day}T00:00`)[0];
  const dayEnd = pragueInstants(`${shiftDay(day)}T00:00`)[0];
  const { mode, ranges } = availability ?? availabilityFromShifts(shifts, dayStart, dayEnd);
  dayAvailabilityMode.value = mode;
  for (const { from, to } of ranges) appendAvailabilityRange(from, to);
  showCopyShifts.hidden = !availability && !shifts.length && !pendingShifts.length;
  updateDayAvailability();
  dayAvailabilityForm.hidden = false;
}

function finishShiftDraftEdit() {
  if (editingShiftDraftIndex === null) return;
  const day = quickShiftDay;
  editingShiftDraftIndex = null;
  quickShiftSelections = quickShiftSelectionsByDay.get(day) ?? [];
  quickShiftSelectionsByDay.delete(day);
  renderQuickShiftSelections();
  driverShiftOverview.render();
}

function editShiftDraft(index) {
  if (shiftDraftSending) return;
  const selection = shiftDraftSelections[index];
  if (!selection) return;
  if (quickShiftDay && quickShiftSelections.length) {
    quickShiftSelectionsByDay.set(quickShiftDay, quickShiftSelections);
  }
  const day = localDay(selection.startAt);
  availabilityEditorVersion += 1;
  quickShiftSelectionVersion += 1;
  editingShiftDraftIndex = index;
  quickShiftDay = day;
  quickShiftSelections = [{
    ...selection,
    freeStartAt: selection.freeStartAt ?? selection.startAt,
    freeEndAt: selection.freeEndAt ?? selection.endAt,
    from: localMinute(selection.startAt).slice(-5),
    to: localMinute(selection.endAt).slice(-5),
    preview: true,
  }];
  dayAvailabilityDialog.dataset.day = day;
  byId('day-availability-title').textContent = `Upravit žádost · ${day.split('-').reverse().join('. ')}`;
  dialogCapacitySection.hidden = true;
  dayAvailabilityForm.hidden = true;
  showCopyShifts.hidden = true;
  copyShiftsForm.hidden = true;
  message('day-availability-status');
  renderQuickShiftSelections();
  message('quick-shift-status');
  if (!dayAvailabilityDialog.open) dayAvailabilityDialog.showModal();
  quickShiftRows.querySelector('.quick-shift-row input')?.focus();
  driverShiftOverview.render();
}

async function openDayAvailability(day, selection) {
  const request = ++availabilityEditorVersion;
  const selectionVersion = ++quickShiftSelectionVersion;
  const version = accountVersion;
  if (quickShiftDay && quickShiftSelections.length) {
    quickShiftSelectionsByDay.set(quickShiftDay, quickShiftSelections);
  }
  quickShiftSelections = quickShiftSelectionsByDay.get(day) ?? [];
  quickShiftSelectionsByDay.delete(day);
  quickShiftDay = day;
  dialogCapacitySection.hidden = false;
  renderQuickShiftSelections();
  dayAvailabilityDialog.dataset.day = day;
  message('quick-shift-status', quickShiftSelections.length
    ? 'Nedokončený výběr pro tento den můžete upravit a přidat do žádosti.' : '');
  showCopyShifts.hidden = true;
  showCopyShifts.setAttribute('aria-expanded', 'false');
  copyShiftsForm.hidden = true;
  message('copy-shift-status');
  byId('day-availability-title').textContent = `Směny · ${day.split('-').reverse().join('. ')}`;
  dayAvailabilityForm.hidden = true;
  message('day-availability-status', 'Načítám dostupnost…');
  if (!dayAvailabilityDialog.open) dayAvailabilityDialog.showModal();
  try {
    const { shifts, availability, requests } = await api(`driver-calendar?date=${encodeURIComponent(day)}`);
    if (request !== availabilityEditorVersion || selectionVersion !== quickShiftSelectionVersion || !dayAvailabilityDialog.open) return;
    const pending = requests.find((entry) => entry.kind === 'day' && entry.status === 'pending'
      && localDay(entry.startAt) === day);
    const pendingShifts = requests.filter((entry) => entry.kind === 'add' && entry.status === 'pending');
    loadDayAvailability(day, shifts, pending?.payload ?? availability, pendingShifts);
    message('day-availability-status');
    if (selection) {
      const capacity = await api(`driver-shift-capacity?date=${encodeURIComponent(day)}`);
      if (request !== availabilityEditorVersion || !dayAvailabilityDialog.open) return;
      const vehicle = capacity.vehicles.find(({ id, permitted, unavailable }) =>
        id === selection.vehicleId && permitted && !unavailable);
      const latestStart = new Date(Math.ceil((Date.now() + 60000) / 60000) * 60000).toISOString();
      const free = vehicle?.free.find((interval) => interval.endAt >= selection.endAt &&
        (interval.startAt <= selection.startAt || (selection.startAt < latestStart && interval.startAt <= latestStart)));
      if (!free) {
        message('day-availability-status', 'Volný čas se mezitím změnil. Vyberte prosím některý z aktuálních volných časů níže.', true);
        void loadDriverCapacity(day, version, calendarVersion);
        return;
      }
      selectQuickShift({ startAt: free.startAt > selection.startAt ? free.startAt : selection.startAt,
        endAt: selection.endAt, vehicleId: vehicle.id }, `${vehicle.name} · ${vehicle.plate}`);
    }
  } catch (error) {
    if (request === availabilityEditorVersion && dayAvailabilityDialog.open) {
      accountError('day-availability-status', error, version);
    }
  }
}

function renderQuickShiftSelections() {
  quickShiftRows.replaceChildren();
  const editing = editingShiftDraftIndex !== null;
  quickShiftLegend.textContent = editing ? 'Upravit rozpracovaný úsek' : 'Přidat směnu z vybraného volného času';
  quickShiftSelectionText.textContent = editing
    ? 'Upravte čas tohoto úseku, nebo ho odeberte z rozpracované žádosti.'
    : 'Vyberte jeden nebo více volných časů. Každý úsek můžete upravit nebo odebrat.';
  quickShiftHelp.textContent = editing
    ? 'Změny se projeví v návrhu a ještě neodešlou majiteli. Čas zůstane uvnitř původně vybraného volného okna.'
    : 'Konec dne je 00:00. Přidání úseků do žádosti je zatím neodesílá. Kliknutím na fialový úsek v kalendáři ho můžete upravit nebo odebrat. Auto je orientační; dostupnost se znovu ověří při odeslání a schválení majitelem.';
  quickShiftSubmit.textContent = editingShiftDraftIndex === null
    ? 'Přidat vybrané úseky do žádosti' : 'Uložit změny';
  removeDraftShift.hidden = editingShiftDraftIndex === null;
  quickShiftSelections.forEach((selection, index) => {
    const row = document.createElement('div');
    row.className = 'availability-row quick-shift-row';
    const vehicle = document.createElement('strong');
    vehicle.textContent = selection.vehicleName;
    row.append(vehicle);
    const inputs = {};
    for (const [field, title, value] of [['from', 'Od', selection.from], ['to', 'Do', selection.to]]) {
      const label = document.createElement('label');
      label.textContent = title;
      const input = document.createElement('input');
      input.type = 'time';
      input.value = value;
      input.required = true;
      input.setAttribute('aria-label', `${title} směny ${index + 1}`);
      input.addEventListener('input', () => {
        selection.from = inputs.from.value;
        selection.to = inputs.to.value;
        try {
          Object.assign(selection, shiftWithinFreeInterval(quickShiftDay, selection.from, selection.to, {
            startAt: selection.freeStartAt, endAt: selection.freeEndAt,
          }));
          selection.preview = true;
        } catch {
          selection.preview = false;
        }
        driverShiftOverview.render();
      });
      inputs[field] = input;
      label.append(input);
      row.append(label);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'secondary';
    remove.textContent = 'Odebrat';
    remove.hidden = editingShiftDraftIndex !== null;
    remove.setAttribute('aria-label', `Odebrat vybraný úsek ${index + 1}`);
    remove.addEventListener('click', () => {
      quickShiftSelections.splice(index, 1);
      renderQuickShiftSelections();
      driverShiftOverview.render();
    });
    row.append(remove);
    quickShiftRows.append(row);
  });
  quickShift.hidden = !quickShiftSelections.length;
}

function selectQuickShift(interval, vehicle) {
  const stagedCount = quickShiftSelections.length
    + [...quickShiftSelectionsByDay.values()].reduce((count, selections) => count + selections.length, 0);
  if (shiftDraftSelections.length + stagedCount >= maxShiftRequestItems) {
    message('quick-shift-status', `V jedné žádosti lze vybrat nejvýše ${maxShiftRequestItems} směn.`, true);
    return;
  }
  const start = Math.max(Date.parse(interval.startAt), Math.ceil((Date.now() + 60000) / 60000) * 60000);
  if (start >= Date.parse(interval.endAt)) {
    message('quick-shift-status', 'Tento volný čas už uplynul. Obnovte kalendář.', true);
    return;
  }
  quickShiftSelections.push({
    freeStartAt: interval.startAt,
    freeEndAt: interval.endAt,
    startAt: new Date(start).toISOString(),
    endAt: interval.endAt,
    vehicleId: interval.vehicleId,
    vehicleName: vehicle,
    from: localMinute(start).slice(-5),
    to: localMinute(interval.endAt).slice(-5),
    preview: true,
  });
  renderQuickShiftSelections();
  message('quick-shift-status');
  message('day-availability-status');
  quickShiftRows.querySelector('.quick-shift-row input')?.focus();
  driverShiftOverview.render();
}

byId('dialog-capacity').addEventListener('click', (event) => {
  const button = event.target.closest('.capacity-select');
  if (!button || byId('dialog-capacity').dataset.day !== dayAvailabilityDialog.dataset.day) return;
  quickShiftSelectionVersion += 1;
  const row = button.parentElement;
  selectQuickShift({ startAt: row.dataset.freeStart, endAt: row.dataset.freeEnd, vehicleId: row.dataset.vehicleId }, row.dataset.vehicle);
});

closeDayAvailability.addEventListener('click', () => dayAvailabilityDialog.close());
removeDraftShift.addEventListener('click', () => {
  if (editingShiftDraftIndex === null || shiftDraftSending) return;
  shiftDraftSelections.splice(editingShiftDraftIndex, 1);
  finishShiftDraftEdit();
  renderShiftDraft();
  message('shift-draft-status', 'Úsek byl odebrán z rozpracované žádosti.');
  dayAvailabilityDialog.close();
});
dayAvailabilityDialog.addEventListener('close', finishShiftDraftEdit);
dayAvailabilityDialog.addEventListener('cancel', (event) => {
  if (closeDayAvailability.disabled) event.preventDefault();
});

function updateCopyDates() {
  const list = byId('copy-shift-dates');
  const previous = new Map([...list.querySelectorAll('input')].map(({ value, checked }) => [value, checked]));
  list.replaceChildren();
  copyTo.min = copyFrom.value || copyFrom.min;
  copyTo.max = copyFrom.validity.valid && copyFrom.value ? shiftDay(copyFrom.value, maxShiftCopyDays - 1) : '';
  message('copy-shift-status');
  if (!copyFrom.validity.valid || !copyTo.validity.valid) return;
  for (let day = copyFrom.value; day <= copyTo.value; day = shiftDay(day)) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = 'dates';
    input.value = day;
    input.checked = previous.get(day) ?? true;
    label.append(input, copyDateLabel(day));
    list.append(label);
  }
}

for (const input of [copyFrom, copyTo]) input.addEventListener('change', updateCopyDates);
showCopyShifts.addEventListener('click', () => {
  copyShiftsForm.hidden = !copyShiftsForm.hidden;
  showCopyShifts.setAttribute('aria-expanded', String(!copyShiftsForm.hidden));
  if (copyShiftsForm.hidden) return;
  copyFrom.min = shiftDay(dayAvailabilityDialog.dataset.day);
  copyFrom.value = copyFrom.min;
  copyTo.value = shiftDay(copyFrom.value, 6);
  byId('copy-shift-dates').replaceChildren();
  updateCopyDates();
  copyFrom.focus();
});

function listItem(text) {
  const item = document.createElement('li');
  item.textContent = text;
  return item;
}

async function loadDrivers() {
  const version = accountVersion;
  try {
    const priority = await api('driver-priority');
    if (version !== accountVersion) return;
    if (!prioritySaving) {
      setPriority(priority);
      message('driver-priority-status');
    }
    const { drivers } = priority;
    byId('driver-list').replaceChildren(...drivers.map(({ name }) => listItem(name)));
    const select = byId('phone-driver');
    const selected = select.value;
    select.replaceChildren(new Option('Vyberte řidiče', ''), ...drivers.map(({ name, username }) => new Option(name, username)));
    if (drivers.some(({ username }) => username === selected)) select.value = selected;
  } catch (error) {
    accountError('drivers-status', error, version);
    accountError('driver-priority-status', error, version);
  }
}

async function loadBookings() {
  const version = accountVersion;
  try {
    const bookings = await api('bookings');
    if (version !== accountVersion) return;
    byId('booking-list').replaceChildren(...bookings.map(ownerBookingItem));
    message('owner-status', bookings.length ? `Počet rezervací: ${bookings.length}` : 'Zatím nejsou žádné rezervace.');
  } catch (error) {
    accountError('owner-status', error, version);
  }
}

function formValues(form, dates = []) {
  const data = Object.fromEntries(new FormData(form));
  for (const field of dates) {
    const value = data[field];
    if (!/^[1-9]\d{3}-\d\d-\d\dT\d\d:\d\d$/.test(value) || !Number.isFinite(Date.parse(`${value}Z`))) {
      throw new Error('Zadejte platné datum a čas.');
    }
    const instants = pragueInstants(value);
    if (instants.length !== 1) throw new Error('Tento čas není při změně času jednoznačný nebo neexistuje. Zvolte jiný.');
    data[field] = instants[0];
  }
  return data;
}

async function withButton(button, action) {
  if (button.disabled) return;
  button.disabled = true;
  try {
    await action();
  } finally {
    button.disabled = false;
  }
}

function bindForm(id, action) {
  const form = byId(id);
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    return withButton(form.querySelector('button[type="submit"]'), () => action(form));
  });
}

const moveBookingDialog = byId('move-booking-dialog');
const moveDriverSelect = byId('move-booking-driver');
const moveBookingSubmit = byId('move-booking-submit');
const moveBookingClose = byId('move-booking-close');
let moveTarget = null;
let movePending = false;

const editBookingDialog = byId('edit-booking-dialog');
const editBookingForm = byId('edit-booking-form');
const editBookingPhoneFields = byId('edit-booking-phone-fields');
let editBookingTarget = null;

function editBookingButton(booking) {
  if (booking.cancelledAt || booking.deliveredAt || Date.parse(booking.busyFrom) <= Date.now()) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary move-booking-action';
  button.textContent = 'Upravit';
  button.setAttribute('aria-label', `Upravit rezervaci č. ${booking.id}`);
  button.addEventListener('click', () => openEditBooking(booking));
  return button;
}

function openEditBooking(booking) {
  editBookingTarget = booking;
  editBookingForm.reset();
  editBookingForm.elements.namedItem('customer').value = booking.customer;
  editBookingForm.elements.namedItem('phone').value = booking.phone;
  const phoneBooking = booking.source === 'phone';
  editBookingPhoneFields.hidden = !phoneBooking;
  editBookingPhoneFields.disabled = !phoneBooking;
  byId('edit-booking-terms-note').hidden = phoneBooking;
  if (phoneBooking) {
    editBookingForm.elements.namedItem('pickup').value = booking.pickup;
    editBookingForm.elements.namedItem('destination').value = booking.destination;
    editBookingForm.elements.namedItem('startAt').value = localMinute(booking.busyFrom);
    editBookingForm.elements.namedItem('pickupAt').value = localMinute(booking.pickupAt);
    editBookingForm.elements.namedItem('endAt').value = localMinute(booking.endAt);
    editBookingForm.elements.namedItem('note').value = booking.note ?? '';
  }
  message('edit-booking-status');
  editBookingDialog.showModal();
  editBookingForm.elements.namedItem('customer').focus();
}

bindForm('edit-booking-form', async (form) => {
  const version = accountVersion;
  const target = editBookingTarget;
  if (!target) return;
  message('edit-booking-status');
  try {
    const phoneBooking = target.source === 'phone';
    const data = formValues(form, phoneBooking ? ['startAt', 'pickupAt', 'endAt'] : []);
    const body = { id: target.id, customer: data.customer, phone: data.phone };
    if (phoneBooking) {
      if (data.startAt > data.pickupAt || data.pickupAt >= data.endAt) {
        throw new Error('Začátek obsazení musí být nejpozději při vyzvednutí a konec až po vyzvednutí.');
      }
      Object.assign(body, {
        pickup: data.pickup, destination: data.destination, startAt: data.startAt,
        pickupAt: data.pickupAt, endAt: data.endAt, note: data.note,
      });
    }
    await api('booking-details', 'PUT', body);
    if (version !== accountVersion) return;
    editBookingDialog.close();
    editBookingTarget = null;
    await (user.role === 'owner'
      ? Promise.all([loadOwnerBookingsCalendar(), loadBookings()])
      : refreshCalendar());
    if (version === accountVersion) {
      message('account-status', phoneBooking
        ? 'Rezervace byla upravena. Případná cena zůstává beze změny.'
        : 'Jméno a telefon zákazníka byly upraveny; čas, trasa, cena a platba zůstaly beze změny.');
    }
  } catch (error) {
    if (version === accountVersion) message('edit-booking-status', error.message, true);
  }
});

byId('edit-booking-cancel').addEventListener('click', () => editBookingDialog.close());
editBookingDialog.addEventListener('close', () => { editBookingTarget = null; });

function moveBookingButton(booking) {
  if (booking.cancelledAt || !booking.endAt || Date.parse(booking.busyFrom) <= Date.now()) return null;
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'secondary move-booking-action';
  button.textContent = booking.driver ? 'Přesunout' : 'Přidělit';
  button.setAttribute('aria-label', `${button.textContent} rezervaci č. ${booking.id}`);
  button.addEventListener('click', () => openMoveBooking(booking));
  return button;
}

function ownerBookingItem(booking) {
  const item = bookingItem(booking);
  const actions = document.createElement('div');
  actions.className = 'owner-booking-actions';
  for (const action of [editBookingButton(booking), moveBookingButton(booking), cancelBookingButton(booking)]) {
    if (action) actions.append(action);
  }
  if (actions.childElementCount) item.append(actions);
  return item;
}

const cancelBookingDialog = byId('cancel-booking-dialog');
const cancelBookingYes = byId('cancel-booking-yes');
const cancelBookingNo = byId('cancel-booking-no');
let cancelBookingTarget;
let cancelBookingStep;
let cancelBookingPending = false;

function cancelBookingButton(booking) {
  if (booking.cancelledAt || Date.parse(booking.busyFrom) <= Date.now()) return null;
  const control = document.createElement('button');
  control.type = 'button';
  control.className = 'secondary move-booking-action';
  control.textContent = 'Odebrat rezervaci';
  control.setAttribute('aria-label', `Odebrat rezervaci č. ${booking.id}`);
  control.addEventListener('click', () => {
    cancelBookingTarget = booking;
    cancelBookingStep = 1;
    byId('cancel-booking-title').textContent = 'Opravdu chcete odebrat rezervaci?';
    byId('cancel-booking-summary').textContent = `#${booking.id} · ${formatAt(booking.pickupAt)} · ${booking.pickup} → ${booking.destination}`;
    byId('cancel-booking-payment').hidden = booking.source !== 'app' || !['card-now', 'card-later'].includes(booking.paymentMode);
    message('cancel-booking-status');
    message('cancel-booking-result');
    cancelBookingDialog.showModal();
  });
  return control;
}

cancelBookingNo.addEventListener('click', () => cancelBookingDialog.close());
cancelBookingDialog.addEventListener('cancel', (event) => {
  if (cancelBookingPending) event.preventDefault();
});
cancelBookingYes.addEventListener('click', async (event) => {
  if (cancelBookingPending || event.detail > 1) return;
  if (cancelBookingStep === 1) {
    cancelBookingStep = 2;
    byId('cancel-booking-title').textContent = 'Jste si opravdu jistý, že rezervaci chcete odstranit?';
    cancelBookingNo.focus();
    return;
  }
  const version = accountVersion;
  const { id } = cancelBookingTarget;
  cancelBookingPending = cancelBookingYes.disabled = cancelBookingNo.disabled = true;
  message('cancel-booking-status', 'Odebírám rezervaci…');
  try {
    const { smsWarning } = await api('cancel-booking', 'POST', { id });
    if (version !== accountVersion) return;
    cancelBookingDialog.close();
    ownerDayReservationsTitle.focus();
    message('cancel-booking-result', `Rezervace č. ${id} byla odebrána z kalendáře.`
      + (smsWarning ? ` ${smsWarning}` : ''), Boolean(smsWarning));
    await Promise.all([loadOwnerCalendar(), loadBookings()]);
  } catch (error) {
    accountError('cancel-booking-status', error, version);
  } finally {
    cancelBookingPending = cancelBookingYes.disabled = cancelBookingNo.disabled = false;
  }
});

async function openMoveBooking(booking) {
  const version = accountVersion;
  moveTarget = booking;
  movePending = false;
  moveBookingClose.disabled = false;
  moveDriverSelect.replaceChildren(new Option('Vyberte řidiče', ''));
  moveDriverSelect.disabled = true;
  moveBookingSubmit.disabled = true;
  byId('move-booking-summary').textContent = `Rezervace č. ${booking.id} · ${formatAt(booking.pickupAt)} · ${booking.pickup} → ${booking.destination}`;
  message('move-booking-status', 'Načítám seznam řidičů…');
  moveBookingDialog.showModal();
  try {
    const drivers = await api('drivers');
    if (version !== accountVersion || !moveBookingDialog.open || moveTarget !== booking) return;
    const alternatives = drivers.filter(({ username }) => username !== booking.driver);
    moveDriverSelect.append(...alternatives.map(({ username, name }) => new Option(name, username)));
    moveDriverSelect.disabled = !alternatives.length;
    message('move-booking-status', alternatives.length ? '' : 'Není k dispozici žádný jiný řidič.');
  } catch (error) {
    if (moveBookingDialog.open && moveTarget === booking) accountError('move-booking-status', error, version);
  }
}

moveDriverSelect.addEventListener('change', () => { moveBookingSubmit.disabled = !moveDriverSelect.value; });
moveBookingClose.addEventListener('click', () => moveBookingDialog.close());
moveBookingDialog.addEventListener('cancel', (event) => {
  if (movePending) event.preventDefault();
});
byId('move-booking-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!moveTarget || !moveDriverSelect.value || movePending) return;
  const version = accountVersion;
  const { id, driver: expectedDriver } = moveTarget;
  const driver = moveDriverSelect.value;
  movePending = true;
  moveBookingSubmit.disabled = moveDriverSelect.disabled = moveBookingClose.disabled = true;
  message('move-booking-status', 'Ukládám přidělení…');
  try {
    const { smsWarning } = await api('booking-driver', 'PUT', { id, driver, expectedDriver });
    if (version !== accountVersion) return;
    moveBookingDialog.close();
    message('move-booking-result', `Rezervace č. ${id} byla přidělena vybranému řidiči.`
      + (smsWarning ? ` ${smsWarning}` : ''), Boolean(smsWarning));
    await Promise.all([loadBookings(), loadOwnerCalendar()]);
  } catch (error) {
    accountError('move-booking-status', error, version);
  } finally {
    if (version === accountVersion && moveTarget?.id === id && movePending) {
      movePending = false;
      moveBookingSubmit.disabled = moveDriverSelect.disabled = moveBookingClose.disabled = false;
    }
  }
});

async function loadAvailability() {
  const version = ++availabilityVersion;
  const day = bookingDay.value;
  bookingSlot.replaceChildren(new Option('Vyberte čas', ''));
  bookingSlot.disabled = true;
  bookingButton.disabled = true;
  if (!day) {
    message('availability-status', 'Vyberte den vyzvednutí.');
    return;
  }
  message('availability-status', 'Načítám volné časy…');
  try {
    const { slots, appOnly } = await api(`availability?date=${encodeURIComponent(day)}`);
    if (version !== availabilityVersion) return;
    byId('booking-app-only').hidden = !appOnly;
    byId('booking-instructions').hidden = Boolean(appOnly);
    byId('booking').hidden = Boolean(appOnly);
    if (appOnly) return;
    const times = slots.map((at) => localMinute(at).slice(-5));
    const repeated = new Set(times.filter((time, index) => times.indexOf(time) !== index));
    for (const [index, at] of slots.entries()) {
      const time = times[index];
      const offset = (Date.parse(`${localMinute(at)}:00.000Z`) - Date.parse(at)) / 3600000;
      bookingSlot.add(new Option(repeated.has(time) ? `${time} (UTC+${offset})` : time, at));
    }
    bookingSlot.disabled = !slots.length;
    bookingButton.disabled = !slots.length;
    message('availability-status', slots.length ? '' : 'V tento den není žádný volný čas. Zkuste jiný den.');
  } catch (error) {
    if (version === availabilityVersion) showError('availability-status', error);
  }
}

bookingDay.addEventListener('change', loadAvailability);
byId('booking').addEventListener('submit', async (event) => {
  event.preventDefault();
  if (bookingButton.disabled || !bookingSlot.value) return;
  const form = event.currentTarget;
  const day = bookingDay.value;
  bookingButton.disabled = true;
  bookingDay.disabled = true;
  message('booking-status');
  try {
    const { id } = await api('bookings', 'POST', formValues(form));
    form.reset();
    bookingDay.value = day;
    message('booking-status', `Rezervace č. ${id} byla vytvořena a přidělena řidiči.`);
  } catch (error) {
    showError('booking-status', error);
  } finally {
    bookingDay.disabled = false;
    await loadAvailability();
  }
});

bindForm('login', async (form) => {
  message('account-status');
  try {
    const { user, managedStaff } = await api('login', 'POST', formValues(form));
    form.reset();
    setUser(user, managedStaff);
    const target = user.role === 'owner' ? '#majitel' : '#ridici';
    if (location.hash === target) await loadAccount();
    else location.hash = target;
  } catch (error) {
    showError('account-status', error);
  }
});

bindForm('shift', async (form) => {
  const version = accountVersion;
  message('shift-status');
  let shift;
  try {
    shift = await api('shifts', 'POST', formValues(form, ['startAt', 'endAt']));
  } catch (error) {
    return accountError('shift-status', error, version);
  }
  if (version !== accountVersion) return;
  form.reset();
  driverDay.value = localDay(shift.startAt);
  try {
    await loadShifts();
    if (version === accountVersion) message('shift-status',
      `Žádost o směnu čeká na schválení.${shift.smsWarning ? ` ${shift.smsWarning}` : ''}`, Boolean(shift.smsWarning));
  } catch (error) {
    accountError('shift-status', error, version);
  }
});

bindForm('owner-shift', async (form) => {
  const version = accountVersion;
  message('owner-shift-status');
  try {
    const data = formValues(form, ['startAt', 'endAt']);
    const shiftId = form.dataset.shiftId;
    const body = { driver: data.driver, vehicleId: data.vehicleId, startAt: data.startAt, endAt: data.endAt };
    const shift = await api('owner-shifts', shiftId ? 'PUT' : 'POST',
      shiftId ? { ...body, id: Number(shiftId) } : body);
    if (version !== accountVersion) return;
    resetOwnerShiftEditor();
    ownerShiftDay.value = localDay(shift.startAt);
    ownerShiftDriverFilter.value = data.driver;
    await loadOwnerShiftCalendar();
    if (version === accountVersion) message('owner-shift-status',
      shiftId ? 'Stávající směna byla upravena.' : 'Směna byla zadána zaměstnanci.');
  } catch (error) {
    accountError('owner-shift-status', error, version);
  }
});
ownerShiftCancel.addEventListener('click', () => {
  resetOwnerShiftEditor();
  message('owner-shift-status');
});

dayAvailabilityMode.addEventListener('change', () => {
  dayAvailabilityRows.replaceChildren();
  if (hasTimeRanges(dayAvailabilityMode.value)) appendAvailabilityRange();
  updateDayAvailability();
});
byId('add-availability-range').addEventListener('click', () => {
  appendAvailabilityRange().querySelector('input').focus();
  updateDayAvailability();
});
bindForm('quick-shift', async () => {
  const day = dayAvailabilityDialog.dataset.day;
  if (!quickShiftSelections.length) {
    message('quick-shift-status', 'Nejdříve vyberte volný čas u auta.', true);
    return;
  }
  const rows = [...quickShiftRows.children];
  let additions;
  try {
    additions = quickShiftSelections.map((selection, index) => {
      const inputs = rows[index].querySelectorAll('input');
      const interval = shiftWithinFreeInterval(day, inputs[0].value, inputs[1].value, {
        startAt: selection.freeStartAt, endAt: selection.freeEndAt,
      });
      if (Date.parse(interval.startAt) <= Date.now()) throw new Error('Začátek směny musí být v budoucnosti.');
      return {
        ...interval,
        vehicleId: selection.vehicleId,
        vehicleName: selection.vehicleName,
        freeStartAt: selection.freeStartAt,
        freeEndAt: selection.freeEndAt,
      };
    });
  } catch (error) {
    showError('quick-shift-status', error);
    return;
  }
  if (editingShiftDraftIndex !== null) {
    const updated = [...shiftDraftSelections];
    updated[editingShiftDraftIndex] = additions[0];
    try {
      shiftDraftSelections = sortAndValidateShiftDraft(updated);
    } catch (error) {
      showError('quick-shift-status', error);
      return;
    }
    finishShiftDraftEdit();
    renderShiftDraft();
    message('shift-draft-status', 'Úsek byl upraven v rozpracované žádosti.');
    dayAvailabilityDialog.close();
    return;
  } else {
    try {
      addShiftsToDraft(additions);
    } catch (error) {
      showError('quick-shift-status', error);
      return;
    }
  }
  quickShiftSelectionsByDay.delete(day);
  quickShiftSelections = [];
  renderQuickShiftSelections();
  driverShiftOverview.render();
  const notice = 'Vybrané úseky jsou v žádosti připravené. Můžete pokračovat dalším dnem a vše odeslat společně.';
  message('day-availability-status', notice);
  message('shift-draft-status', notice);
  dayAvailabilityDialog.close();
});

shiftDraftSubmit.addEventListener('click', async () => {
  if (!shiftDraftSelections.length || shiftDraftSending) return;
  const version = accountVersion;
  const selected = [...shiftDraftSelections];
  shiftDraftSending = true;
  renderShiftDraft();
  message('shift-draft-status', 'Ověřuji vybrané časy a odesílám žádost…');
  let request;
  try {
    request = await api('shifts', 'POST', {
      shifts: selected.map(({ startAt, endAt, vehicleId }) => ({
        startAt, endAt, freeVehicleId: vehicleId,
      })),
    });
  } catch (error) {
    if (version === accountVersion) accountError('shift-draft-status', error, version);
    return;
  } finally {
    shiftDraftSending = false;
    renderShiftDraft();
  }
  if (version !== accountVersion) return;
  shiftDraftSelections = [];
  driverDay.value = localDay(selected[0].startAt);
  renderShiftDraft();
  const count = selected.length;
  message('shift-draft-status',
    `Žádost s ${count} ${count === 1 ? 'navrženou směnou' : 'navrženými směnami'} odeslána majiteli.${request?.smsWarning ? ` ${request.smsWarning}` : ''}`,
    Boolean(request?.smsWarning));
  try {
    await loadShifts();
  } catch (error) {
    accountError('shift-status', error, version);
  }
});
byId('clear-shift-draft').addEventListener('click', () => {
  if (shiftDraftSending) return;
  shiftDraftSelections = [];
  renderShiftDraft();
  message('shift-draft-status');
});
bindForm('day-availability', async () => {
  const date = dayAvailabilityDialog.dataset.day;
  const mode = dayAvailabilityMode.value;
  const ranges = !hasTimeRanges(mode) ? [] : [...dayAvailabilityRows.children].map((row) => ({
    from: row.querySelector('[name="from"]').value,
    to: row.querySelector('[name="to"]').value,
  }));
  if (!window.confirm(`Odeslat žádost o změnu dostupnosti pro ${date.split('-').reverse().join('. ')}?`)) return;
  const version = accountVersion;
  closeDayAvailability.disabled = true;
  message('day-availability-status', 'Ukládám dostupnost…');
  showCopyShifts.disabled = true;
  quickShift.querySelector('[type="submit"]').disabled = true;
  copyShiftsForm.querySelector('button').disabled = true;
  let notice;
  try {
    notice = await api('driver-calendar', 'PUT', { date, mode, ranges });
  } catch (error) {
    accountError('day-availability-status', error, version);
    return;
  } finally {
    closeDayAvailability.disabled = false;
    showCopyShifts.disabled = false;
    quickShift.querySelector('[type="submit"]').disabled = false;
    copyShiftsForm.querySelector('button').disabled = false;
  }
  if (version !== accountVersion) return;
  dayAvailabilityDialog.close();
  try {
    await loadShifts();
    if (version === accountVersion && driverDay.value === date) message('shift-status',
      `Žádost o dostupnost čeká na schválení. Den můžete znovu otevřít a zkopírovat.${notice?.smsWarning ? ` ${notice.smsWarning}` : ''}`,
      Boolean(notice?.smsWarning));
  } catch (error) {
    accountError('shift-status', error, version);
  }
});

bindForm('copy-shifts', async (form) => {
  const sourceDate = dayAvailabilityDialog.dataset.day;
  const dates = new FormData(form).getAll('dates');
  if (!dates.length) {
    message('copy-shift-status', 'Zaškrtněte alespoň jeden cílový den.', true);
    return;
  }
  const version = accountVersion;
  const controls = [closeDayAvailability, showCopyShifts, dayAvailabilityForm.querySelector('[type="submit"]'),
    quickShift.querySelector('[type="submit"]'),
    form.querySelector('[type="submit"]'), ...form.querySelectorAll('input')];
  for (const control of controls) control.disabled = true;
  message('copy-shift-status', 'Kopíruji směny…');
  try {
    const { copied, skipped, smsWarning } = await api('driver-calendar/copy', 'POST', { sourceDate, dates });
    if (version !== accountVersion) return;
    message('copy-shift-status', [
      copied.length ? `Odesláno žádostí: ${copied.length} z ${dates.length} dnů.` : 'Žádná žádost nebyla odeslána.',
      ...skipped.map(({ date, reason }) => `${copyDateLabel(date)}: ${reason}`),
      ...(smsWarning ? [smsWarning] : []),
    ].join('\n'), !copied.length || Boolean(smsWarning));
    if (copied.length) await driverShiftOverview.refresh();
  } catch (error) {
    accountError('copy-shift-status', error, version);
  } finally {
    for (const control of controls) control.disabled = false;
  }
});

bindForm('create-driver', async (form) => {
  const version = accountVersion;
  message('drivers-status');
  try {
    const { username, code } = await api('drivers', 'POST', formValues(form));
    if (version !== accountVersion) return;
    form.reset();
    message('drivers-status', `Účet ${username} byl vytvořen. Uložte kód a předejte ho řidiči soukromě: ${code}. Kód se zobrazí jen teď.`);
    await Promise.all([loadDrivers(), loadOwnerCalendar()]);
  } catch (error) {
    accountError('drivers-status', error, version);
  }
});

bindForm('phone-booking', async (form) => {
  const version = accountVersion;
  message('phone-status');
  try {
    const data = formValues(form, ['startAt', 'pickupAt', 'endAt']);
    const pickupCoordinates = addressCoordinates(form.elements.namedItem('pickup'));
    const destinationCoordinates = addressCoordinates(form.elements.namedItem('destination'));
    if (pickupCoordinates) data.pickupCoordinates = [pickupCoordinates.lon, pickupCoordinates.lat];
    if (destinationCoordinates) data.destinationCoordinates = [destinationCoordinates.lon, destinationCoordinates.lat];
    if (phoneRoute && !manualPhoneTimes && data.startAt === phoneRoute.busyFrom && data.endAt === phoneRoute.endAt
        && data.pickupAt === phoneRoute.pickupAt) {
      data.routePlans = phoneRoute.routePlans;
      data.areaId = phoneRoute.areaId;
    }
    const { id, smsWarning } = await api('phone-bookings', 'POST', data);
    if (version !== accountVersion) return;
    form.reset();
    message('phone-status', `Telefonická rezervace č. ${id} byla zapsána do kalendáře.`
      + (smsWarning ? ` ${smsWarning}` : ''), Boolean(smsWarning));
    if (user.role === 'owner') {
      ownerBookingsDay.value = localDay(data.pickupAt);
      ownerBookingDriver.value = data.driver;
      ownerDayReservations.open = true;
      await Promise.all([loadOwnerBookingsCalendar(), loadBookings()]);
    } else {
      driverDay.value = localDay(data.pickupAt);
      driverDayReservations.open = true;
      await refreshCalendar();
    }
  } catch (error) {
    accountError('phone-status', error, version);
  }
});

byId('logout').addEventListener('click', () => withButton(byId('logout'), async () => {
  try {
    await api('logout', 'POST', {});
    setUser(null);
    message('account-status', 'Byli jste odhlášeni.');
  } catch (error) {
    showError('account-status', error);
  }
}));

byId('refresh').addEventListener('click', () => withButton(byId('refresh'), loadBookings));
ownerShiftDay.addEventListener('change', loadOwnerShiftCalendar);
ownerBookingsDay.addEventListener('change', loadOwnerBookingsCalendar);
ownerShiftDriverFilter.addEventListener('change', () => {
  if (ownerShiftDayData) renderOwnerShiftDay(ownerShiftDayData);
  ownerShiftOverview.render();
});
ownerBookingDriver.addEventListener('change', () => {
  if (ownerBookingsDayData) {
    renderOwnerDayReservations(ownerBookingsDayData);
    renderOwnerBookingDayList();
  }
  ownerBookingsOverview.render();
});
ownerSource.addEventListener('change', () => {
  if (ownerBookingsDayData) {
    renderOwnerDayReservations(ownerBookingsDayData);
    renderOwnerBookingDayList();
  }
  ownerBookingsOverview.render();
});
byId('refresh-owner-shifts').addEventListener('click', () => withButton(byId('refresh-owner-shifts'), loadOwnerShiftCalendar));
byId('refresh-owner-calendar').addEventListener('click', () => withButton(byId('refresh-owner-calendar'), loadOwnerBookingsCalendar));
const refreshCalendar = async () => {
  const version = accountVersion;
  message('shift-status');
  try {
    await loadShifts();
  } catch (error) {
    accountError('shift-status', error, version);
  }
};
driverDay.addEventListener('change', refreshCalendar);
byId('refresh-calendar').addEventListener('click', () => withButton(byId('refresh-calendar'), refreshCalendar));

async function loadAccount() {
  if (user?.role === 'driver') {
    await Promise.all([refreshCalendar(), loadPlanningSettings()]);
  } else if (user?.role === 'owner') {
    await Promise.all([loadBookings(), loadDrivers(), loadOwnerCalendar(), loadPlanningSettings()]);
  }
}

async function loadPlanningSettings() {
  const version = accountVersion;
  const role = user.role;
  const managedStaff = !byId('managed-staff').hidden;
  const status = `${role}-planning-status`;
  try {
    const { drivers, bases } = await api('driver-planning');
    if (version !== accountVersion) return;
    const forms = drivers.map(({ username, name, baseId, areas }) => {
      const form = document.createElement('form');
      form.className = 'day-availability';
      const heading = document.createElement('h3');
      heading.textContent = name;
      const label = document.createElement('label');
      label.textContent = 'Výchozí základna';
      const select = document.createElement('select');
      select.required = true;
      select.append(new Option('Vyberte základnu', ''), ...bases.map(({ id, address }) => new Option(address, id)));
      select.value = baseId ?? '';
      label.append(select);
      form.append(heading, label);
      const checkboxes = [];
      if (role === 'owner' && !managedStaff) {
        const fieldset = document.createElement('fieldset');
        const legend = document.createElement('legend');
        legend.textContent = 'Povolené oblasti automatických rezervací';
        fieldset.append(legend);
        for (const base of bases) {
          const choice = document.createElement('label');
          const input = document.createElement('input');
          input.type = 'checkbox';
          input.value = base.id;
          input.checked = areas.includes(base.id);
          checkboxes.push(input);
          choice.append(input, base.name);
          fieldset.append(choice);
        }
        form.append(fieldset);
      } else {
        const info = document.createElement('p');
        info.textContent = `Majitel povolil oblasti: ${areas.map((id) => bases.find((base) => base.id === id)?.name).join(', ') || 'žádné – automatické rezervace nejsou povoleny'}.`;
        if (role === 'owner') info.textContent += ' Oblasti lze změnit v části Zaměstnanci.';
        form.append(info);
      }
      const save = document.createElement('button');
      save.type = 'submit';
      save.textContent = 'Uložit nastavení';
      const feedback = document.createElement('p');
      feedback.setAttribute('role', 'status');
      form.append(save, feedback);
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        void withButton(save, async () => {
          const controls = [select, ...checkboxes];
          controls.forEach((control) => { control.disabled = true; });
          feedback.textContent = 'Ukládám…';
          try {
            await api('driver-planning', 'PUT', { driver: username, baseId: select.value,
              ...(role === 'owner' && !managedStaff && { areas: checkboxes.filter(({ checked }) => checked).map(({ value }) => value) }) });
            if (version !== accountVersion) return;
            feedback.textContent = 'Uloženo. Změna platí pro nové rezervace; již přidělené se nemění.';
            if (role === 'driver' || byId('phone-driver').value === username) schedulePhoneRoute();
          } catch (error) {
            if (version === accountVersion) feedback.textContent = error.message;
          } finally {
            controls.forEach((control) => { control.disabled = false; });
          }
        });
      });
      return form;
    });
    byId(`${role}-planning-settings`).replaceChildren(...forms);
    message(status, role === 'owner' && drivers.some(({ baseId, areas }) => !baseId || !areas.length)
      ? 'Někteří řidiči nemají základnu nebo povolenou oblast. Nastavte je před přijímáním nových automatických rezervací.' : '');
  } catch (error) {
    accountError(status, error, version);
  }
}

async function navigate() {
  const hash = location.hash;
  const staff = ['#ridici', '#majitel', '#dispecink'].includes(hash);
  byId('objednavka').hidden = staff;
  byId('dispecink').hidden = !staff;
  for (const link of document.querySelectorAll('header nav a')) {
    if (link.hash === (staff ? hash : '#objednavka')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!staff) {
    if (!bookingDay.disabled) await loadAvailability();
    return;
  }
  byId('signin-title').textContent = hash === '#majitel' ? 'Přihlášení majitele'
    : hash === '#ridici' ? 'Přihlášení řidiče' : 'Přihlášení do dispečinku';
  if (!sessionReady) {
    try {
      const { user, managedStaff } = await api('session');
      if (!sessionReady) {
        setUser(user, managedStaff);
        message('account-status');
      }
    } catch (error) {
      if (!sessionReady) {
        showError('account-status', error);
        return;
      }
    }
  }
  if (location.hash !== hash) return;
  if (user) {
    const target = user.role === 'owner' ? '#majitel' : '#ridici';
    if (hash !== target) {
      location.replace(target);
      return;
    }
  }
  await loadAccount();
}

window.addEventListener('hashchange', navigate);
await navigate();
