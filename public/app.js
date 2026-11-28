const byId = (id) => document.getElementById(id);
let user = null;
let sessionReady = false;
let accountVersion = 0;
const dateFormat = new Intl.DateTimeFormat('cs-CZ', { dateStyle: 'medium', timeStyle: 'short' });

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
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
  if (response.status === 204) return;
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

function setUser(nextUser) {
  accountVersion += 1;
  user = nextUser;
  sessionReady = true;
  byId('signin').hidden = Boolean(user);
  byId('account').hidden = !user;
  byId('account-name').textContent = user ? user.name : '';
  byId('driver').hidden = user?.role !== 'driver';
  byId('owner').hidden = user?.role !== 'owner';
  byId('shift-list').replaceChildren();
  byId('booking-list').replaceChildren();
  byId('shift').reset();
  message('shift-status');
  message('owner-status');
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

async function loadShifts() {
  const version = accountVersion;
  const shifts = await api('shifts');
  if (version !== accountVersion) return;
  byId('shift-list').replaceChildren(...shifts.map((shift) => {
    const item = document.createElement('li');
    item.className = 'account';
    const range = document.createElement('span');
    range.textContent = `${dateFormat.format(new Date(shift.startAt))} – ${dateFormat.format(new Date(shift.endAt))}`;
    item.append(range);
    if (new Date(shift.startAt) > new Date()) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'secondary';
      button.textContent = 'Zrušit směnu';
      button.setAttribute('aria-label', `Zrušit směnu ${range.textContent}`);
      button.addEventListener('click', () => withButton(button, async () => {
        try {
          await api(`shifts/${shift.id}`, 'DELETE');
          if (version !== accountVersion) return;
          await loadShifts();
          if (version === accountVersion) message('shift-status', 'Směna byla zrušena.');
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
    item.textContent = 'Zatím nemáte žádné směny.';
    byId('shift-list').append(item);
  }
}

async function loadBookings() {
  const version = accountVersion;
  try {
    const bookings = await api('bookings');
    if (version !== accountVersion) return;
    byId('booking-list').replaceChildren(...bookings.map((booking) => {
      const row = document.createElement('tr');
      for (const value of [
        booking.id, dateFormat.format(new Date(booking.pickupAt)), booking.customer,
        booking.phone, booking.pickup, booking.destination,
      ]) {
        const cell = row.insertCell();
        cell.textContent = value;
      }
      return row;
    }));
    message('owner-status', bookings.length ? `Počet rezervací: ${bookings.length}` : 'Zatím nejsou žádné rezervace.');
  } catch (error) {
    accountError('owner-status', error, version);
  }
}

function formValues(form, dates = []) {
  const data = Object.fromEntries(new FormData(form));
  for (const field of dates) {
    const date = new Date(data[field]);
    if (!Number.isFinite(date.getTime())) throw new Error('Zadejte platné datum a čas.');
    data[field] = date.toISOString();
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

bindForm('booking', async (form) => {
  message('booking-status');
  try {
    const { id } = await api('bookings', 'POST', formValues(form, ['pickupAt']));
    form.reset();
    message('booking-status', `Objednávka č. ${id} byla přijata. Jízda zatím není potvrzena.`);
  } catch (error) {
    showError('booking-status', error);
  }
});

bindForm('login', async (form) => {
  message('account-status');
  try {
    const { user } = await api('login', 'POST', formValues(form));
    form.reset();
    setUser(user);
    await loadAccount();
  } catch (error) {
    showError('account-status', error);
  }
});

bindForm('shift', async (form) => {
  const version = accountVersion;
  message('shift-status');
  try {
    await api('shifts', 'POST', formValues(form, ['startAt', 'endAt']));
  } catch (error) {
    return accountError('shift-status', error, version);
  }
  if (version !== accountVersion) return;
  form.reset();
  try {
    await loadShifts();
    if (version === accountVersion) message('shift-status', 'Směna byla přidána.');
  } catch (error) {
    accountError('shift-status', error, version);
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

async function loadAccount() {
  const version = accountVersion;
  if (user?.role === 'driver') {
    try {
      await loadShifts();
    } catch (error) {
      accountError('shift-status', error, version);
    }
  } else if (user?.role === 'owner') {
    await loadBookings();
  }
}

async function navigate() {
  const staff = location.hash === '#dispecink';
  byId('objednavka').hidden = staff;
  byId('dispecink').hidden = !staff;
  for (const link of document.querySelectorAll('nav a')) {
    if (link.hash === (staff ? '#dispecink' : '#objednavka')) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  if (!staff) return;
  if (!sessionReady) {
    try {
      const { user } = await api('session');
      if (!sessionReady) {
        setUser(user);
        message('account-status');
      }
    } catch (error) {
      if (!sessionReady) {
        showError('account-status', error);
        return;
      }
    }
  }
  await loadAccount();
}

window.addEventListener('hashchange', navigate);
await navigate();
