const selectedCoordinates = new WeakMap();
export const addressCoordinates = (input) => selectedCoordinates.get(input);

export function placeAddresses(items) {
  const seen = new Set();
  return items.flatMap((item) => {
    if (typeof item?.name !== 'string' || !item.name.trim()) return [];
    const name = item.name.trim();
    const label = typeof item.label === 'string' ? item.label.trim() : '';
    const title = item.type === 'poi' && label ? `${label} · ${name}` : name;
    const location = typeof item.location === 'string' ? item.location.split(',').map((part) => part.trim()).filter(Boolean) : [];
    const address = [...new Set([title, ...location])].join(', ');
    if (address.length > 200 || seen.has(address)) return [];
    seen.add(address);
    return [address];
  });
}

export function bindAddressAutocomplete(input) {
  const container = document.createElement('span');
  container.className = 'dispatch-address';
  input.before(container);
  container.append(input);
  const list = document.createElement('div');
  list.id = `${input.form.id}-${input.name}-suggestions`;
  list.className = 'dispatch-address-options';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Návrhy adres a míst z Mapy.com');
  list.hidden = true;
  const status = document.createElement('small');
  status.setAttribute('role', 'status');
  status.textContent = 'Adresa nebo místo, např. nádraží Hradec · Mapy.com';
  status.id = `${list.id}-status`;
  container.append(list, status);
  input.autocomplete = 'off';
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-describedby', status.id);
  input.setAttribute('aria-expanded', 'false');
  let timer;
  let controller;
  let version = 0;
  let active = -1;
  let addresses = [];
  let coordinates = new Map();

  function close() {
    clearTimeout(timer);
    controller?.abort();
    version++;
    addresses = [];
    active = -1;
    list.replaceChildren();
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }

  function highlight(index) {
    active = index;
    [...list.children].forEach((option, i) => option.setAttribute('aria-selected', String(i === active)));
    const option = list.children[active];
    input.setAttribute('aria-activedescendant', option.id);
    option.scrollIntoView({ block: 'nearest' });
  }

  function select(address) {
    input.value = address;
    selectedCoordinates.set(input, coordinates.get(address));
    close();
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new CustomEvent('address-selected', { bubbles: true }));
    status.textContent = 'Vybráno z Mapy.com.';
    input.focus();
  }

  input.addEventListener('input', () => {
    selectedCoordinates.delete(input);
    close();
    const query = input.value.trim();
    if (query.length < 3) {
      status.textContent = 'Pro návrhy z Mapy.com napište alespoň 3 znaky.';
      return;
    }
    if (query.length > 150) {
      status.textContent = 'Našeptávání podporuje nejvýše 150 znaků. Adresu můžete dokončit ručně.';
      return;
    }
    const request = version;
    status.textContent = 'Hledám v Mapy.com…';
    timer = setTimeout(async () => {
      const current = new AbortController();
      controller = current;
      try {
        const response = await fetch(`/api/places/suggest?${new URLSearchParams({ query })}`, {
          signal: AbortSignal.any([current.signal, AbortSignal.timeout(12000)]),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error ?? 'Vyhledávání přes Mapy.com není dostupné.');
        if (!Array.isArray(result?.items)) throw new Error('Mapy.com vrátily neplatné výsledky.');
        if (request !== version) return;
        addresses = placeAddresses(result.items);
        coordinates = new Map(result.items.flatMap((item) => {
          const [address] = placeAddresses([item]);
          const { lat, lon } = item?.position ?? {};
          return address && Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180
            ? [[address, { lat, lon }]] : [];
        }));
        status.textContent = addresses.length ? 'Vyberte návrh · Mapy.com' : 'Mapy.com nenašly shodu. Upřesněte místo nebo napište adresu ručně.';
        list.replaceChildren(...addresses.map((address, i) => {
          const option = document.createElement('button');
          option.type = 'button';
          option.id = `${list.id}-${i}`;
          option.setAttribute('role', 'option');
          option.setAttribute('aria-selected', 'false');
          option.textContent = address;
          option.addEventListener('click', () => select(address));
          return option;
        }));
        list.hidden = !addresses.length;
        input.setAttribute('aria-expanded', String(Boolean(addresses.length)));
      } catch (error) {
        if (current.signal.aborted || request !== version) return;
        status.textContent = `${error.message} Adresu lze zadat ručně.`;
      }
    }, 250);
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      close();
      status.textContent = 'Návrhy zavřeny. Adresu můžete zadat ručně.';
    } else if (addresses.length && ['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      highlight((active + (event.key === 'ArrowDown' ? 1 : active < 0 ? 0 : -1) + addresses.length) % addresses.length);
    } else if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      select(addresses[active]);
    }
  });
  container.addEventListener('focusout', (event) => {
    if (!container.contains(event.relatedTarget)) {
      close();
      status.textContent = 'Návrhy adres a míst · Mapy.com';
    }
  });
  input.form.addEventListener('reset', () => {
    selectedCoordinates.delete(input);
    close();
    status.textContent = 'Adresa nebo místo, např. nádraží Hradec · Mapy.com';
  });
}
