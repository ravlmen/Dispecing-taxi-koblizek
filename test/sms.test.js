import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { createSmsBranaSender } from '../src/sms.js';

test('test mode refuses a non-simulated SMS transport', async () => {
  const sender = createSmsBranaSender({ login: 'test', password: 'test' });
  await assert.rejects(sender.send('+420777123456', 'test'), /simulovaný SMS transport/);
});

test('SMS Connect sends Czech Unicode text over HTTPS with a signed Prague-time request', async () => {
  const requests = [];
  const sender = createSmsBranaSender({
    login: ' production-login ', password: 'production-secret', senderId: '123',
    fetchImpl: async (input, options) => {
      requests.push({ url: new URL(input), options });
      return new Response('<?xml version="1.0" encoding="utf-8"?><result><err>0</err><sms_id>1234</sms_id><sms_count>1</sms_count></result>');
    },
  });
  assert.equal(sender.configured, true);
  assert.deepEqual(await sender.send('+420777123456', 'Taxi Koblížek: nová rezervace'), { id: '1234' });
  const { url, options } = requests[0];
  assert.equal(url.origin + url.pathname, 'https://smsbrana.invalid/smsconnect/');
  const parameters = url.searchParams;
  assert.equal(parameters.get('login'), 'test-login');
  assert.equal(parameters.get('number'), '+420777123456');
  assert.equal(parameters.get('message'), 'Taxi Koblížek: nová rezervace');
  assert.equal(parameters.get('action'), 'send_sms');
  assert.equal(parameters.get('data_code'), 'ucs2');
  assert.equal(parameters.get('sender_id'), '123');
  assert.equal(parameters.has('password'), false);
  assert.match(parameters.get('time'), /^\d{8}T\d{6}$/);
  const localHour = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Prague', hour: '2-digit', hourCycle: 'h23',
  }).format(new Date());
  assert.equal(parameters.get('time').slice(9, 11), localHour);
  assert.equal(parameters.get('auth'), createHash('md5')
    .update(`test-password${parameters.get('time')}${parameters.get('salt')}`).digest('hex'));
  assert.notEqual(parameters.get('auth'), createHash('md5')
    .update(`production-secret${parameters.get('time')}${parameters.get('salt')}`).digest('hex'));
  assert.equal(options.redirect, 'error');
  await sender.send('+420777123456', 'Druhá SMS');
  assert.notEqual(requests[1].url.searchParams.get('salt'), parameters.get('salt'));
  assert.notEqual(requests[1].url.searchParams.get('user_id'), parameters.get('user_id'));
});

test('SMS Connect validates configuration and message inputs and rejects API errors', async () => {
  for (const config of [{}, { login: '', password: 'test' }, { login: 'test', password: '' }]) {
    const sender = createSmsBranaSender(config);
    assert.equal(sender.configured, false);
    await assert.rejects(sender.send('+420777123456', 'text'), /není nakonfigurovaná/);
  }
  const sender = createSmsBranaSender({
    login: 'test', password: 'test',
    fetchImpl: async () => new Response('<result><err>10</err></result>'),
  });
  await assert.rejects(sender.send('123', 'text'), /E\.164/);
  await assert.rejects(sender.send('+420777123456', ''), /prázdný/);
  await assert.rejects(sender.send('+420777123456', 'text'), /err=10.*příjemce/);
});

test('SMS Connect reports transport failures without leaking credentials or message contents', async () => {
  const sender = createSmsBranaSender({
    login: 'test-login', password: 'test-secret',
    fetchImpl: async (url) => { throw new Error(`Request failed: ${url}`); },
  });
  await assert.rejects(sender.send('+420777123456', 'Soukromá rezervace'), (error) => {
    assert.match(error.message, /Spojení/);
    assert.doesNotMatch(error.message, /test-login|test-secret|Soukromá|auth=/);
    return true;
  });
});
