import { createHash, randomBytes, randomUUID } from 'node:crypto';

const smsErrors = {
  '-1': 'Duplicitní identifikátor zprávy',
  1: 'Chyba systému SMSbrána',
  2: 'Neplatný SMS Connect login',
  3: 'Neplatné heslo nebo podpis',
  4: 'Nesouhlasí čas serveru a SMSbrány',
  5: 'IP adresa serveru není povolena v SMS Connect',
  6: 'Neplatná API akce',
  7: 'Duplicitní podpis požadavku',
  8: 'Chyba databáze SMSbrány',
  9: 'Nedostatečný kredit nebo překročený SMS limit',
  10: 'Neplatné číslo příjemce',
  11: 'Prázdný text SMS',
  12: 'Příliš dlouhý text SMS',
  13: 'Neautorizované číslo odesílatele',
};

export function createSmsBranaSender({ login, password, senderId, fetchImpl } = {}) {
  const testMode = process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT)
    || /(?:^|[\\/])[^\\/]+\.test\.[cm]?js$/.test(process.argv[1] ?? '');
  const configured = typeof login === 'string' && login.trim().length > 0
    && typeof password === 'string' && password.length > 0;
  return {
    configured,
    async send(to, body) {
      if (!configured) throw new Error('SMSbrána není nakonfigurovaná. Nastavte SMSBRANA_LOGIN a SMSBRANA_PASSWORD.');
      if (!/^\+[1-9]\d{7,14}$/.test(to)) throw new Error('Telefonní číslo SMS příjemce nemá platný formát E.164.');
      if (typeof body !== 'string' || !body.trim() || body.length > 1600) {
        throw new Error('Text SMS je prázdný nebo příliš dlouhý.');
      }
      if (testMode && typeof fetchImpl !== 'function') {
        throw new Error('Automatický test vyžaduje simulovaný SMS transport.');
      }
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
      }).formatToParts(new Date());
      const part = (type) => parts.find((item) => item.type === type).value;
      const time = `${part('year')}${part('month')}${part('day')}T${part('hour')}${part('minute')}${part('second')}`;
      const salt = randomBytes(16).toString('hex');
      const requestLogin = testMode ? 'test-login' : login.trim();
      const requestPassword = testMode ? 'test-password' : password;
      const auth = createHash('md5').update(requestPassword + time + salt).digest('hex');
      const url = new URL(testMode ? 'https://smsbrana.invalid/smsconnect/' : 'https://api.smsbrana.cz/smsconnect/');
      url.search = new URLSearchParams({
        login: requestLogin, time, salt, auth, action: 'send_sms', number: to,
        message: body, data_code: 'ucs2', delivery_report: '1', user_id: randomUUID(),
        ...(senderId?.trim() ? { sender_id: senderId.trim() } : {}),
      }).toString();
      let response;
      try {
        response = await (fetchImpl ?? fetch)(url.href, { signal: AbortSignal.timeout(10000), redirect: 'error' });
      } catch {
        throw new Error('Spojení se SMSbrána.cz selhalo nebo vypršel čas. Přijetí SMS není potvrzené.');
      }
      if (!response.ok) throw new Error(`SMSbrána odmítla požadavek (HTTP ${response.status}).`);
      const xml = await response.text();
      const result = /^\s*(?:<\?xml[^>]*\?>\s*)?<result>([\s\S]*)<\/result>\s*$/.exec(xml);
      const error = result && /<err>\s*(-?\d+)\s*<\/err>/.exec(result[1]);
      if (!error) throw new Error('SMSbrána vrátila neplatné potvrzení přijetí SMS.');
      if (error[1] !== '0') throw new Error(`SMSbrána odmítla SMS (err=${error[1]}): ${smsErrors[error[1]] ?? 'Neznámá chyba poskytovatele'}.`);
      const id = /<sms_id>\s*(\d+)\s*<\/sms_id>/.exec(result[1])?.[1];
      if (!id) throw new Error('SMSbrána nepotvrdila přijetí SMS identifikátorem zprávy.');
      return { id };
    },
  };
}
