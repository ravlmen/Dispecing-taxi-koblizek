const id = '[A-Za-z0-9_-]{1,80}';
const staffRoutes = new RegExp(
  `^(?:(?:GET|POST) /api/driver/(?:employees|vehicles)|GET /api/driver/(?:employees/archive|shifts)|(?:GET|PUT) /api/driver/service-areas|`
  + `(?:PUT|DELETE) /api/driver/(?:employees|vehicles)/${id}|`
  + `POST /api/driver/employees/${id}/(?:map-privacy|customer-safety|sms|logout))$`,
);
const staticRoutes = /^(?:\/sprava-tymu|\/assets\/[A-Za-z0-9_-]+\.(?:js|css))$/;
const mapTiles = /^\/api\/maps\/tiles\/\d{1,2}\/\d{1,6}\/\d{1,6}$/;
const internalRoutes = new Set([
  'GET /api/dispatch-staff/sms-recipients',
  'GET /api/dispatch-staff/vehicle-claims',
  'PUT /api/dispatch-staff/vehicle-claims',
  'PUT /api/dispatch-staff/vehicle-assignments',
]);

export function createStaffClient(base, key) {
  const url = new URL(base);
  if (!key || !/^[A-Za-z0-9_-]{32,128}$/.test(key) ||
      url.href !== `${url.origin}/` || !(url.protocol === 'https:' ||
      (url.protocol === 'http:' && url.hostname === '127.0.0.1'))) {
    throw new Error('Zkontrolujte TAXI_STAFF_KEY a TAXI_STAFF_URL.');
  }
  const matches = (method, path) => staffRoutes.test(`${method} ${path}`)
    || (method === 'GET' && (staticRoutes.test(path) || mapTiles.test(path)));
  const request = (method, path, body, query) => {
    if (!matches(method, path) && !internalRoutes.has(`${method} ${path}`)
        && !['GET /api/dispatch-staff/directory', 'POST /api/dispatch-staff/login',
          'GET /api/places/suggest', 'POST /api/dispatch-staff/route-plan'].includes(`${method} ${path}`)) {
      throw new Error('Nepovolená akce správy týmu.');
    }
    const target = new URL(path, url);
    if (path === '/api/driver/shifts' || path === '/api/places/suggest') target.search = query ?? '';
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
