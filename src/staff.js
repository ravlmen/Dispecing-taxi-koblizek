const id = '[A-Za-z0-9_-]{1,80}';
const staffRoutes = new RegExp(
  `^(?:(?:GET|POST) /api/driver/(?:employees|vehicles)|GET /api/driver/(?:employees/archive|shifts)|(?:GET|PUT) /api/driver/service-areas|`
  + `(?:PUT|DELETE) /api/driver/(?:employees|vehicles)/${id}|`
  + `POST /api/driver/employees/${id}/(?:map-privacy|customer-safety|sms|logout))$`,
);
const staticRoutes = /^(?:\/sprava-tymu|\/assets\/[A-Za-z0-9_-]+\.(?:js|css))$/;
const mapTiles = /^\/api\/maps\/tiles\/\d{1,2}\/\d{1,6}\/\d{1,6}$/;
const internalRoutes = new Set([
  'GET /api/dispatch-staff/financial/summary',
  'GET /api/dispatch-staff/financial/settings',
  'PUT /api/dispatch-staff/financial/settings',
  'GET /api/dispatch-staff/financial/wallets',
  'GET /api/dispatch-staff/financial/vouchers',
  'GET /api/dispatch-staff/financial/payments',
  'GET /api/dispatch-staff/financial/transactions',
  'GET /api/dispatch-staff/financial/driver-revenues',
  'GET /api/dispatch-staff/financial/driver-revenues/pdf',
  'POST /api/dispatch-staff/financial/driver-revenues/cash-handover',
  'PUT /api/dispatch-staff/financial/driver-revenues/:id/settings',
  'GET /api/dispatch-staff/financial/topups/:id/receipt/pdf',
  'POST /api/dispatch-staff/financial/wallet-refunds',
  'POST /api/dispatch-staff/financial/wallet-refunds/complete',
  'POST /api/dispatch-staff/financial/wallet-refunds/cancel',
  'POST /api/dispatch-staff/financial/ride-refunds',
  'GET /api/dispatch-staff/sms-recipients',
  'GET /api/dispatch-staff/vehicle-claims',
  'PUT /api/dispatch-staff/vehicle-claims',
  'PUT /api/dispatch-staff/vehicle-assignments',
  'GET /api/dispatch-staff/discount-codes',
  'POST /api/dispatch-staff/discount-codes',
  'PUT /api/dispatch-staff/discount-codes/:id',
  'PUT /api/dispatch-staff/discount-codes/:id/active',
  'POST /api/dispatch-staff/financial/vouchers/promotional',
  'POST /api/dispatch-staff/financial/vouchers/:id/deactivate',
  'GET /api/dispatch-staff/financial/vouchers/:id/pdf',
  'GET /api/dispatch-staff/financial/vouchers/:id/receipt/pdf',
  'GET /api/dispatch-staff/financial/vouchers/series/:series/zip',
]);
const financialRoutes = new Set([...internalRoutes].filter((route) => route.includes('/financial/')));
const discountOrVoucherRoute = (method, path) =>
  (method === 'GET' && /^\/api\/dispatch-staff\/discount-codes(?:\/[^/]+\/usage)?$/.test(path))
  || (method === 'POST' && /^\/api\/dispatch-staff\/discount-codes$/.test(path))
  || (method === 'PUT' && /^\/api\/dispatch-staff\/discount-codes\/[^/]+(?:\/active)?$/.test(path))
  || (method === 'POST' && /^\/api\/dispatch-staff\/financial\/vouchers\/promotional$/.test(path))
  || (method === 'POST' && /^\/api\/dispatch-staff\/financial\/vouchers\/promotional\/preview\/pdf$/.test(path))
  || (method === 'POST' && /^\/api\/dispatch-staff\/financial\/vouchers\/[^/]+\/deactivate$/.test(path))
  || (method === 'GET' && /^\/api\/dispatch-staff\/financial\/vouchers\/[^/]+\/(?:receipt\/)?pdf$/.test(path))
  || (method === 'GET' && /^\/api\/dispatch-staff\/financial\/vouchers\/series\/[^/]+\/zip$/.test(path))
  || (method === 'GET' && /^\/api\/dispatch-staff\/financial\/topups\/[^/]+\/receipt\/pdf$/.test(path));
const financialPaymentRoute = (method, path) =>
  method === 'POST' && /^\/api\/dispatch-staff\/financial\/payments\/\d{1,15}\/reconcile$/.test(path);
const financialDriverRevenueRoute = (method, path) =>
  (method === 'GET' && /^\/api\/dispatch-staff\/financial\/driver-revenues(?:\/pdf)?$/.test(path))
  || (method === 'POST' && path === '/api/dispatch-staff/financial/driver-revenues/cash-handover')
  || (method === 'PUT' && /^\/api\/dispatch-staff\/financial\/driver-revenues\/[^/]+\/settings$/.test(path));
const financialVoucherDeliveryRoute = (method, path) =>
  (method === 'PUT' && /^\/api\/dispatch-staff\/financial\/vouchers\/[^/]+\/(?:email|delivery-recipient)$/.test(path))
  || (method === 'POST' && /^\/api\/dispatch-staff\/financial\/vouchers\/[^/]+\/(?:resend|send|cancel)$/.test(path));
const eetRoute = (method, path) =>
  (method === 'GET' && ['/api/dispatch-staff/eet/status', '/api/dispatch-staff/eet/events'].includes(path))
  || (method === 'POST' && /^\/api\/dispatch-staff\/eet\/events\/[a-f0-9-]{36}\/(?:retry|corrections)$/.test(path));

export function createStaffClient(base, key) {
  const url = new URL(base);
  if (!key || !/^[A-Za-z0-9_-]{32,128}$/.test(key) ||
      url.href !== `${url.origin}/` || !(url.protocol === 'https:' ||
      (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('Zkontrolujte TAXI_STAFF_KEY a TAXI_STAFF_URL.');
  }
  const matches = (method, path) => staffRoutes.test(`${method} ${path}`)
    || discountOrVoucherRoute(method, path)
    || financialPaymentRoute(method, path)
    || financialDriverRevenueRoute(method, path)
    || financialVoucherDeliveryRoute(method, path)
    || eetRoute(method, path)
    || financialRoutes.has(`${method} ${path}`)
    || (method === 'GET' && (staticRoutes.test(path) || mapTiles.test(path)));
  const request = (method, path, body, query) => {
    if (!matches(method, path) && !internalRoutes.has(`${method} ${path}`)
        && !['GET /api/dispatch-staff/directory', 'POST /api/dispatch-staff/login',
          'GET /api/places/suggest', 'POST /api/dispatch-staff/route-plan'].includes(`${method} ${path}`)) {
      throw new Error('Nepovolená akce správy týmu.');
    }
    const target = new URL(path, url);
    if (path === '/api/driver/shifts' || path === '/api/places/suggest'
        || path.startsWith('/api/dispatch-staff/financial/') || path.startsWith('/api/dispatch-staff/eet/')) {
      target.search = query ?? '';
    }
    return fetch(target, {
      method, redirect: 'error', signal: AbortSignal.timeout(path === '/api/dispatch-staff/route-plan' ? 60000 : 10000),
      headers: {
        'X-Taxi-Staff-Authorization': `Bearer ${key}`,
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  };
  return { matches, request };
}
