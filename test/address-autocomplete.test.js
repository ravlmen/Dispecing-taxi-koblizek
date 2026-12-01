import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import { placeAddresses } from '../public/address-autocomplete.js';
import { createApp } from '../src/server.js';
import { createStaffClient } from '../src/staff.js';

test('Mapy.com addresses retain place names and locality, deduplicate results and reject unusable items', () => {
  const place = { type: 'poi', name: 'Hradec Králové hlavní nádraží', label: 'Vlakové nádraží', location: 'Hradec Králové, Česko' };
  assert.deepEqual(placeAddresses([place, place, null, {}, { name: ' ' }, { name: 'x'.repeat(201) },
    { type: 'regional.address', name: 'Riegrovo náměstí 914', location: 'Hradec Králové, Česko' }]), [
    'Vlakové nádraží · Hradec Králové hlavní nádraží, Hradec Králové, Česko',
    'Riegrovo náměstí 914, Hradec Králové, Česko',
  ]);
});

test('dispatch reuses the main Mapy.com search with encoded query and reports upstream failures', async (t) => {
  let status = 200;
  let items = [{ name: 'Nádraží', type: 'poi', location: 'Hradec Králové' }];
  const calls = [];
  const upstream = createServer((req, res) => {
    calls.push(new URL(req.url, 'http://127.0.0.1'));
    assert.ok(req.headers['x-taxi-staff-authorization']);
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ items }));
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const staff = createStaffClient(`http://127.0.0.1:${upstream.address().port}`, 'x'.repeat(32));
  assert.equal(staff.matches('GET', '/api/places/suggest'), false);
  const server = createApp(':memory:', new Map(), null, { staff });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const suggest = (query) => fetch(`${base}/api/places/suggest?${new URLSearchParams({ query })}`);
  assert.equal((await suggest('ab')).status, 400);
  assert.equal((await suggest('x'.repeat(151))).status, 400);
  assert.equal(calls.length, 0);
  const response = await suggest('nádraží Hradec & okolí');
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { items });
  assert.equal(calls[0].pathname, '/api/places/suggest');
  assert.equal(calls[0].searchParams.get('query'), 'nádraží Hradec & okolí');
  status = 503;
  assert.equal((await suggest('Hradec')).status, 502);
  status = 200;
  items = null;
  assert.equal((await suggest('Hradec')).status, 502);
  items = [];
  assert.deepEqual(await (await suggest('Hradec')).json(), { items: [] });
  assert.equal((await fetch(`${base}/address-autocomplete.js`)).status, 200);
});

test('unconfigured Mapy.com search returns an explicit unavailable response', async (t) => {
  const server = createApp(':memory:', new Map());
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/places/suggest?query=Hradec`);
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /propojení/);
});
