import { calendarPeriod, dayRange, hasFullDayShift, localDay, localMinute, pragueInstants, shiftDay } from './calendar.js';

const utcDate = (day) => new Date(`${day}T00:00:00Z`);
const formatter = (options) => new Intl.DateTimeFormat('cs-CZ', { ...options, timeZone: 'UTC' });
const monthFormat = formatter({ month: 'long', year: 'numeric' });
const dayFormat = formatter({ dateStyle: 'full' });
const shortFormat = formatter({ day: 'numeric', month: 'numeric' });
const weekdays = ['Po', 'Út', 'St', 'Čt', 'Pá', 'So', 'Ne'];

function element(tag, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function button(text, label = text) {
  const node = element('button', text, 'secondary');
  node.type = 'button';
  node.setAttribute('aria-label', label);
  return node;
}

function bindPeriodDrag(grid, move) {
  const intentDistance = 12;
  const swipeDistance = 48;
  let drag;
  let suppressClick = false;

  function updateDirection(event) {
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.axis && Math.max(Math.abs(dx), Math.abs(dy)) >= intentDistance) {
      drag.axis = Math.abs(dx) > Math.abs(dy) * 1.3 ? 'horizontal' : 'other';
    }
    return dx;
  }

  grid.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    suppressClick = false;
    drag = { id: event.pointerId, x: event.clientX, y: event.clientY };
  });
  grid.addEventListener('pointermove', (event) => {
    if (drag?.id !== event.pointerId) return;
    updateDirection(event);
    if (drag.axis === 'horizontal' && !grid.hasPointerCapture(event.pointerId)) {
      grid.setPointerCapture(event.pointerId);
    }
  });
  grid.addEventListener('pointerup', (event) => {
    if (drag?.id !== event.pointerId) return;
    const dx = updateDirection(event);
    const navigate = drag.axis === 'horizontal' && Math.abs(dx) >= swipeDistance;
    suppressClick = Boolean(drag.axis);
    drag = null;
    if (navigate) move(dx < 0 ? 1 : -1);
  });
  for (const type of ['pointercancel', 'pointerleave', 'lostpointercapture']) {
    grid.addEventListener(type, (event) => {
      if (type === 'lostpointercapture' && event.target !== grid) return;
      if (drag?.id === event.pointerId) drag = null;
    });
  }
  grid.addEventListener('click', (event) => {
    if (!suppressClick || !event.detail) return;
    event.preventDefault();
    event.stopPropagation();
  }, { capture: true });
}

export function createShiftCalendar(root, {
  input, load, selectedDriver = () => '', onDrivers, onError, onSelectDay, dayDetails,
  showBookings = () => Boolean(dayDetails), onEditDay, compactMonth = false,
  bookingItems, showShifts = () => true, onPeriod, showFleet = () => false, onSelectFree,
  compactMonthLabel = 'Počet řidičů ve službě',
  compactShiftMarker = ({ count, names: driverNames, filtered }) => ({
    text: filtered ? '✓' : `${count}×`,
    title: filtered ? `Ve směně: ${driverNames[0]}` : `Ve směně: ${driverNames.join(', ')}`,
  }),
  dayMarkers = () => [],
  views: allowedViews = ['month', 'week', 'day'],
}) {
  let view = 'month';
  let version = 0;
  let result;
  const toolbar = element('div', '', 'shift-calendar-toolbar');
  const views = element('div', '', 'shift-calendar-controls');
  const navigation = element('div', '', 'shift-calendar-controls');
  const title = element('p', '', 'shift-calendar-title');
  const status = element('p', '', 'message');
  status.setAttribute('role', 'status');
  const grid = element('div', '', 'shift-calendar-grid');
  const legend = element('div', '', 'shift-calendar-legend');
  const shiftLegendItems = [];
  let compactShiftLegend;
  if (compactMonth) {
    compactShiftLegend = element('span', compactMonthLabel, 'shift-calendar-shift-marker');
    shiftLegendItems.push(compactShiftLegend);
  } else {
    shiftLegendItems.push(element('span', 'Směna', 'shift-chip'), element('span', 'Celý den nemůže', 'shift-chip shift-off'),
      element('span', 'Bez směny', 'shift-chip shift-empty'));
  }
  for (const item of shiftLegendItems) {
    item.hidden = !showShifts();
    legend.append(item);
  }
  const bookingLegend = element('span', 'Rezervace · počet vyzvednutí', 'shift-calendar-bookings');
  legend.append(bookingLegend);
  bookingLegend.hidden = !showBookings();
  const fleetLegend = element('span', '', 'driver-fleet-legend');
  fleetLegend.append(element('span', 'Moje směna', 'capacity-own'), element('span', 'Směna kolegy', 'capacity-other'),
    element('span', 'Čeká na schválení', 'capacity-request-pending'),
    element('span', 'Rozpracovaná žádost', 'capacity-request-draft'),
    element('span', 'Volno pro mě', 'capacity-free'), element('span', 'Mimo provoz', 'capacity-unavailable'));
  legend.append(fleetLegend);
  fleetLegend.hidden = true;
  const viewButtons = new Map([
    ['month', button('Měsíc')], ['week', button('Týden')], ['day', button('Den')],
  ].filter(([value]) => allowedViews.includes(value)));
  for (const [value, control] of viewButtons) {
    control.addEventListener('click', () => {
      view = value;
      refresh();
    });
    views.append(control);
  }

  function choose(day) {
    if (day === input.value) return;
    input.value = day;
    input.dispatchEvent(new Event('change'));
  }

  function move(direction) {
    const day = input.value || localDay(Date.now());
    if (view === 'month') {
      const { start, end } = calendarPeriod(day, view);
      choose(direction > 0 ? end : shiftDay(start, -1).slice(0, 7) + '-01');
    } else {
      choose(shiftDay(day, direction * (view === 'week' ? 7 : 1)));
    }
  }

  const previous = button('←', 'Předchozí období');
  const next = button('→', 'Další období');
  const todayButton = button('Dnes');
  previous.addEventListener('click', () => move(-1));
  next.addEventListener('click', () => move(1));
  todayButton.addEventListener('click', () => choose(localDay(Date.now())));
  bindPeriodDrag(grid, move);
  navigation.append(previous, todayButton, next);
  if (allowedViews.length > 1) toolbar.append(views);
  toolbar.append(navigation);
  root.append(toolbar, title, legend, status, grid);

  function render() {
    const withBookings = showBookings();
    const withShifts = showShifts();
    const withFleet = showFleet() && !withBookings && Boolean(result?.vehicleDays);
    bookingLegend.hidden = !withBookings;
    fleetLegend.hidden = !withFleet;
    for (const item of shiftLegendItems) item.hidden = !withShifts || withFleet;
    if (compactShiftLegend) compactShiftLegend.textContent = view === 'month' ? compactMonthLabel : 'Směna';
    if (!result) return;
    const { start, end, shifts, daysOff, drivers, bookingDays } = result;
    const driver = selectedDriver();
    const names = new Map(drivers.map(({ username, name }) => [username, name]));
    const periodBookings = withBookings && bookingItems ? bookingItems(result.bookings ?? []) : null;
    const label = (username, text) => onDrivers && !driver ? `${names.get(username)} · ${text}` : text;
    const today = localDay(Date.now());
    const hasFocus = grid.contains(document.activeElement);
    grid.className = `shift-calendar-grid shift-calendar-${view}`;
    if (withFleet) grid.classList.add('driver-fleet-calendar');
    grid.replaceChildren();
    if (view === 'month') {
      grid.append(...weekdays.map((name) => element('span', name, 'shift-calendar-weekday')));
      const offset = (utcDate(start).getUTCDay() + 6) % 7;
      for (let i = 0; i < offset; i++) grid.append(element('span', '', 'shift-calendar-blank'));
    }
    let activeButton;
    for (let day = start; day < end; day = shiftDay(day)) {
      const cell = element('div', '', 'shift-calendar-cell');
      cell.dataset.day = day;
      const selected = day === input.value;
      const pickupBookings = periodBookings?.filter(({ pickupAt }) => localDay(pickupAt) === day);
      const bookings = pickupBookings ? pickupBookings.length : withBookings ? bookingDays?.[day] ?? 0 : 0;
      const dayLabel = dayFormat.format(utcDate(day));
      const dayButton = button(view === 'month' ? String(utcDate(day).getUTCDate()) : dayFormat.format(utcDate(day)),
        bookings ? `${dayLabel} · Rezervace: ${bookings}` : dayLabel);
      dayButton.classList.add('shift-calendar-date');
      if (withFleet && view === 'month') {
        dayButton.replaceChildren(element('span', String(utcDate(day).getUTCDate()), 'driver-fleet-short-date'),
          element('span', dayLabel, 'driver-fleet-long-date'));
      }
      dayButton.setAttribute('aria-pressed', String(selected));
      if (day === today) dayButton.setAttribute('aria-current', 'date');
      if (withBookings && dayDetails) dayButton.setAttribute('aria-controls', dayDetails.id);
      const editable = !withBookings && onEditDay && day >= today;
      if (editable) dayButton.setAttribute('aria-haspopup', 'dialog');
      dayButton.addEventListener('click', () => {
        choose(day);
        onSelectDay?.(day);
        if (withBookings && dayDetails) {
          dayDetails.open = true;
          dayDetails.querySelector('summary').focus();
        }
        if (editable) onEditDay(day);
      });
      if (selected) {
        activeButton = dayButton;
        cell.classList.add('shift-calendar-selected');
      }
      const dayStart = pragueInstants(`${day}T00:00`)[0];
      const dayEnd = pragueInstants(`${shiftDay(day)}T00:00`)[0];
      const dayShifts = withShifts ? shifts.filter((shift) => (!driver || shift.driver === driver) &&
        shift.startAt < dayEnd && shift.endAt > dayStart) : [];
      const dayPendingShifts = withShifts ? (result.pendingShifts ?? []).filter((shift) =>
        (!driver || shift.driver === driver) && shift.startAt < dayEnd && shift.endAt > dayStart) : [];
      const compact = compactMonth && view === 'month';
      let entries;
      if (compact) {
        entries = [];
      } else if (compactMonth) {
        const byDriver = new Map();
        for (const shift of dayShifts) {
          const shifts = byDriver.get(shift.driver) ?? [];
          shifts.push(shift);
          byDriver.set(shift.driver, shifts);
        }
        entries = [...byDriver].map(([username, shifts]) => element('li',
          label(username, shifts.map((shift) => dayRange(day, shift)).join(' · ')), 'shift-chip'));
      } else {
        entries = dayShifts.map(({ driver, startAt, endAt }) => {
          const from = startAt <= dayStart ? '00:00' : localMinute(startAt).slice(-5);
          const to = endAt >= dayEnd ? '23:59' : localMinute(endAt).slice(-5);
          return element('li', label(driver, `${from}–${to}`), 'shift-chip');
        });
      }
      const dayOffs = withShifts ? daysOff.filter((off) => off.day === day && (!driver || off.driver === driver)) : [];
      if (!compact && withShifts) {
        for (const off of dayOffs) {
          entries.push(element('li', label(off.driver, 'Celý den nemůže'), 'shift-chip shift-off'));
        }
        for (const shift of dayPendingShifts) {
          entries.push(element('li', label(shift.driver, `${dayRange(day, shift)} · čeká na schválení`),
            'shift-chip shift-calendar-shift-pending'));
        }
      }
      if (!compact && withShifts && !entries.length) entries.push(element('li', 'Bez směny', 'shift-chip shift-empty'));
      const list = element('ul', '', 'shift-calendar-entries');
      if (withFleet) {
        const { vehicles } = result.vehicleDays[day];
        list.classList.add('driver-fleet-entries');
        if (!vehicles.length) list.append(element('li', 'Žádné povolené auto', 'capacity-warning'));
        for (const vehicle of vehicles) {
          const item = element('li', '', 'driver-fleet-vehicle');
          const heading = element('strong', `${vehicle.name} · ${vehicle.plate}`);
          let detailsContent = item;
          if (!vehicle.permitted) {
            const details = element('details', '', 'driver-fleet-unassigned');
            const summary = element('summary', '', 'driver-fleet-unassigned-summary');
            summary.append(heading, element('span', 'Nepřidělené auto', 'driver-fleet-notice'));
            detailsContent = element('div', '', 'driver-fleet-unassigned-content');
            details.append(summary, detailsContent);
            item.append(details);
            const ownShift = vehicle.shifts.some(({ own }) => own);
            const notice = ownShift ? 'Tato směna je na autě, které nyní nemáte povolené.'
              : 'Kolegovo auto · není vám přidělené.';
            detailsContent.append(element('span', notice, 'driver-fleet-notice'));
          } else {
            item.append(heading);
          }
          if (vehicle.unavailable) detailsContent.append(element('span', 'Mimo provoz', 'driver-fleet-entry capacity-unavailable'));
          const times = [
            ...vehicle.shifts.map((shift) => ({ ...shift, kind: shift.own ? 'own' : 'other' })),
            ...vehicle.free.map((interval) => ({ ...interval, kind: 'free' })),
          ].sort((a, b) => a.startAt.localeCompare(b.startAt));
          for (const entry of times) {
            const range = dayRange(day, entry);
            const text = entry.kind === 'free' ? `Volno ${range}` : entry.kind === 'own'
              ? `Moje ${range}` : `${entry.name} ${range}`;
            if (entry.kind === 'free' && editable && onSelectFree) {
              const control = button(text, `${dayLabel}, ${vehicle.name}, volno ${range}`);
              control.className = 'driver-fleet-entry driver-fleet-select capacity-free';
              control.addEventListener('click', () => {
                choose(day);
                onSelectFree(day, { vehicleId: vehicle.id, startAt: entry.startAt, endAt: entry.endAt });
              });
              detailsContent.append(control);
            } else {
              detailsContent.append(element('span', text, `driver-fleet-entry capacity-${entry.kind}`));
            }
          }
          if (!times.length && !vehicle.unavailable) {
            detailsContent.append(element('span', day < today ? 'Minulý den' : 'Žádný volný čas', 'driver-fleet-notice'));
          }
          list.append(item);
        }
        for (const markerInfo of dayMarkers(day)) {
          const text = `${markerInfo.label} · ${dayRange(day, markerInfo)}`;
          if (markerInfo.onClick) {
            const item = element('li');
            const marker = button(text, `${text}. Kliknutím upravíte nebo odeberete úsek.`);
            marker.className = `driver-fleet-entry capacity-${markerInfo.kind} driver-fleet-marker-action`;
            marker.title = text;
            marker.addEventListener('click', markerInfo.onClick);
            item.append(marker);
            list.append(item);
          } else {
            list.append(element('li', text, `driver-fleet-entry capacity-${markerInfo.kind}`));
          }
        }
      } else if (compact) {
        list.classList.add('shift-calendar-entries-compact');
        const driversOnShift = [...new Set(dayShifts.map(({ driver }) => driver))].map((username) => {
          const driverShifts = dayShifts.filter((shift) => shift.driver === username);
          return {
            name: names.get(username) ?? username,
            fullDay: hasFullDayShift(driverShifts, dayStart, dayEnd),
          };
        });
        const pendingDrivers = [...new Set(dayPendingShifts.map(({ driver: username }) => username))].map((username) => {
          const driverShifts = dayPendingShifts.filter((shift) => shift.driver === username);
          return {
            name: names.get(username) ?? username,
            fullDay: hasFullDayShift(driverShifts, dayStart, dayEnd),
            pending: true,
          };
        });
        if (driversOnShift.length || pendingDrivers.length) {
          const namesOnShift = driversOnShift.map(({ name }) => name);
          const markerInfo = compactShiftMarker({
            count: driversOnShift.length, names: namesOnShift, filtered: Boolean(driver),
            drivers: driversOnShift, pendingDrivers,
          });
          const marker = element('li', '', 'shift-calendar-shift-marker');
          if (markerInfo.lines) {
            for (const { name, fullDay, pending } of markerInfo.lines) {
              const className = pending ? 'shift-calendar-owner-shift-name shift-calendar-pending-name'
                : 'shift-calendar-owner-shift-name';
              const line = element('span', name, className);
              if (fullDay) line.append(element('sup', '*', 'shift-calendar-full-day-star'));
              marker.append(line);
            }
          } else {
            marker.textContent = markerInfo.text;
          }
          if (markerInfo.className) marker.classList.add(markerInfo.className);
          marker.title = markerInfo.title;
          marker.setAttribute('aria-label', marker.title);
          list.append(marker);
        } else if (driver && dayOffs.length) {
          list.append(element('li', 'Volno', 'shift-calendar-day-off-marker'));
        }
      } else {
        const limit = view === 'month' ? 3 : entries.length;
        list.append(...entries.slice(0, limit));
        if (entries.length > limit) {
          list.append(element('li', `+ další ${entries.length - limit}`, 'shift-calendar-more'));
        }
      }
      if (pickupBookings?.length) {
        const container = element('li', '', 'shift-calendar-reservation-container');
        const reservations = element('ul', '', 'shift-calendar-reservations');
        for (const [index, booking] of pickupBookings.slice(0, 3).entries()) {
          const name = booking.driver ? names.get(booking.driver) ?? booking.driver : 'Nepřiděleno';
          const text = `${localMinute(booking.pickupAt).slice(-5)} · ${name} · ${booking.pickup} → ${booking.destination}`
            + (booking.source === 'app-demo' ? ' · DEMO' : '');
          const item = element('li', text, `shift-calendar-reservation shift-calendar-reservation-${index + 1}`);
          item.title = text;
          reservations.append(item);
        }
        if (pickupBookings.length > 3) reservations.append(element('li', `+ další ${pickupBookings.length - 3}`, 'shift-calendar-more shift-calendar-more-desktop'));
        if (pickupBookings.length > 1) reservations.append(element('li', `+ další ${pickupBookings.length - 1}`, 'shift-calendar-more shift-calendar-more-mobile'));
        container.append(reservations);
        list.append(container);
      }
      list.id = `${root.id}-entries-${day}`;
      dayButton.setAttribute('aria-describedby', list.id);
      cell.append(dayButton);
      if (bookings) {
        cell.classList.add('shift-calendar-has-bookings');
        const badge = element('span', String(bookings), 'shift-calendar-bookings shift-calendar-bookings-count');
        badge.setAttribute('aria-hidden', 'true');
        cell.append(badge);
      }
      cell.append(list);
      grid.append(cell);
    }
    if (hasFocus) activeButton?.focus();
    onPeriod?.({ view, start, end, bookings: periodBookings ?? [], shifts, drivers });
  }

  async function refresh() {
    const request = ++version;
    for (const [value, control] of viewButtons) control.setAttribute('aria-pressed', String(value === view));
    if (!input.value) {
      title.textContent = '';
      status.textContent = 'Vyberte den.';
      grid.replaceChildren();
      result = null;
      onPeriod?.(null);
      return;
    }
    const { start, end } = calendarPeriod(input.value, view);
    title.textContent = view === 'month' ? monthFormat.format(utcDate(start))
      : view === 'week' ? `${shortFormat.format(utcDate(start))} – ${shortFormat.format(utcDate(shiftDay(end, -1)))} ${utcDate(shiftDay(end, -1)).getUTCFullYear()}`
      : dayFormat.format(utcDate(start));
    status.classList.remove('error');
    status.textContent = showBookings() && showShifts() ? 'Načítám směny a rezervace…'
      : showBookings() ? 'Načítám rezervace…' : 'Načítám směny…';
    const samePeriod = result?.start === start && result?.end === end && result?.view === view;
    if (samePeriod) render();
    else {
      result = null;
      grid.replaceChildren();
      onPeriod?.(null);
    }
    try {
      const data = await load(start, end);
      if (request !== version) return;
      result = { ...data, start, end, view };
      onDrivers?.(data.drivers);
      render();
      status.textContent = '';
    } catch (error) {
      if (request !== version) return;
      result = null;
      grid.replaceChildren();
      onPeriod?.(null);
      status.textContent = error.message;
      status.classList.add('error');
      onError(error);
    }
  }

  return {
    refresh, render,
    reset() {
      version++;
      result = null;
      title.textContent = status.textContent = '';
      grid.replaceChildren();
      onPeriod?.(null);
    },
  };
}
