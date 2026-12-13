import { DatabaseSync } from 'node:sqlite';
import { localDay } from '../public/calendar.js';
import { assignFleet } from './fleet-capacity.js';

export function openStore(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS bookings (
      id INTEGER PRIMARY KEY,
      customer TEXT NOT NULL,
      phone TEXT NOT NULL,
      pickup TEXT NOT NULL,
      destination TEXT NOT NULL,
      pickup_at TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE IF NOT EXISTS shifts (
      id INTEGER PRIMARY KEY,
      driver TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL CHECK (end_at > start_at)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS shifts_driver_start ON shifts (driver, start_at);
    CREATE TABLE IF NOT EXISTS shift_requests (
      id INTEGER PRIMARY KEY,
      driver TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('add', 'day', 'remove')),
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      payload TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected', 'withdrawn')),
      created_at TEXT NOT NULL,
      decided_at TEXT
    ) STRICT;
    CREATE INDEX IF NOT EXISTS shift_requests_driver ON shift_requests (driver, start_at, status);
    CREATE TABLE IF NOT EXISTS driver_shift_notifications (
      id INTEGER PRIMARY KEY,
      driver TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind = 'cancelled'),
      payload TEXT NOT NULL,
      created_at TEXT NOT NULL
    ) STRICT;
    CREATE INDEX IF NOT EXISTS driver_shift_notifications_driver_time
      ON driver_shift_notifications (driver, created_at);
    CREATE TABLE IF NOT EXISTS unavailable_vehicles (
      vehicle_id TEXT PRIMARY KEY
    ) STRICT;
    CREATE TABLE IF NOT EXISTS fleet_lock (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      token TEXT NOT NULL,
      expires_at INTEGER NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS fleet_sync (
      id INTEGER PRIMARY KEY CHECK (id = 1)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS local_vehicles (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      plate TEXT NOT NULL UNIQUE
    ) STRICT;
    CREATE TABLE IF NOT EXISTS local_vehicle_drivers (
      vehicle_id TEXT NOT NULL,
      driver TEXT NOT NULL,
      PRIMARY KEY (vehicle_id, driver)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS day_availability (
      driver TEXT NOT NULL,
      day TEXT NOT NULL,
      start_at TEXT NOT NULL,
      end_at TEXT NOT NULL,
      mode TEXT NOT NULL,
      ranges TEXT NOT NULL,
      PRIMARY KEY (day, driver)
    ) STRICT;
    CREATE INDEX IF NOT EXISTS bookings_pickup ON bookings (pickup_at, id);

    CREATE TABLE IF NOT EXISTS drivers (
      username TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      digest TEXT NOT NULL
    ) STRICT;
    CREATE TABLE IF NOT EXISTS driver_priority (
      username TEXT PRIMARY KEY,
      position INTEGER NOT NULL UNIQUE CHECK (position > 0)
    ) STRICT;
    CREATE TABLE IF NOT EXISTS driver_planning (
      driver TEXT PRIMARY KEY,
      base_id TEXT CHECK (base_id IN ('trebechovice', 'pohori')),
      areas TEXT NOT NULL DEFAULT '[]'
    ) STRICT;
    CREATE TABLE IF NOT EXISTS sms_digest_runs (
      day TEXT PRIMARY KEY,
      started_at TEXT NOT NULL
    ) STRICT;
  `);
  db.exec('BEGIN IMMEDIATE');
  try {
    const columns = db.prepare('PRAGMA table_info(bookings)').all();
    const shiftColumns = db.prepare('PRAGMA table_info(shifts)').all();
    const syncColumns = db.prepare('PRAGMA table_info(fleet_sync)').all();
    if (!syncColumns.some(({ name }) => name === 'ignored_shifts')) db.exec('ALTER TABLE fleet_sync ADD COLUMN ignored_shifts TEXT');
    if (!shiftColumns.some(({ name }) => name === 'vehicle_id')) db.exec('ALTER TABLE shifts ADD COLUMN vehicle_id TEXT');
    db.exec('CREATE INDEX IF NOT EXISTS shifts_vehicle_time ON shifts (vehicle_id, start_at, end_at)');
    if (!columns.some(({ name }) => name === 'driver')) db.exec('ALTER TABLE bookings ADD COLUMN driver TEXT');
    if (!columns.some(({ name }) => name === 'end_at')) db.exec('ALTER TABLE bookings ADD COLUMN end_at TEXT');
    if (!columns.some(({ name }) => name === 'dropoff_at')) db.exec('ALTER TABLE bookings ADD COLUMN dropoff_at TEXT');
    if (!columns.some(({ name }) => name === 'busy_from')) db.exec('ALTER TABLE bookings ADD COLUMN busy_from TEXT');
    if (!columns.some(({ name }) => name === 'price_czk')) db.exec('ALTER TABLE bookings ADD COLUMN price_czk INTEGER');
    if (!columns.some(({ name }) => name === 'request_id')) db.exec('ALTER TABLE bookings ADD COLUMN request_id TEXT');
    if (!columns.some(({ name }) => name === 'source')) db.exec("ALTER TABLE bookings ADD COLUMN source TEXT NOT NULL DEFAULT 'calendar'");
    if (!columns.some(({ name }) => name === 'note')) db.exec("ALTER TABLE bookings ADD COLUMN note TEXT NOT NULL DEFAULT ''");
    if (!columns.some(({ name }) => name === 'app_payload')) db.exec('ALTER TABLE bookings ADD COLUMN app_payload TEXT');
    if (!columns.some(({ name }) => name === 'payment')) db.exec('ALTER TABLE bookings ADD COLUMN payment TEXT');
    if (!columns.some(({ name }) => name === 'cancelled_at')) db.exec('ALTER TABLE bookings ADD COLUMN cancelled_at TEXT');
    if (!columns.some(({ name }) => name === 'cancelled_by_owner')) db.exec('ALTER TABLE bookings ADD COLUMN cancelled_by_owner INTEGER NOT NULL DEFAULT 0');
    if (!columns.some(({ name }) => name === 'driver_confirmed_at')) db.exec('ALTER TABLE bookings ADD COLUMN driver_confirmed_at TEXT');
    if (!columns.some(({ name }) => name === 'base_id')) db.exec('ALTER TABLE bookings ADD COLUMN base_id TEXT');
    if (!columns.some(({ name }) => name === 'base_plans')) db.exec('ALTER TABLE bookings ADD COLUMN base_plans TEXT');
    if (!columns.some(({ name }) => name === 'pickup_coordinates')) db.exec('ALTER TABLE bookings ADD COLUMN pickup_coordinates TEXT');
    if (!columns.some(({ name }) => name === 'destination_coordinates')) db.exec('ALTER TABLE bookings ADD COLUMN destination_coordinates TEXT');
    if (!columns.some(({ name }) => name === 'delivered_at')) db.exec('ALTER TABLE bookings ADD COLUMN delivered_at TEXT');
    if (!columns.some(({ name }) => name === 'delivered_by')) db.exec('ALTER TABLE bookings ADD COLUMN delivered_by TEXT');
    if (!columns.some(({ name }) => name === 'delivered_by_name')) db.exec('ALTER TABLE bookings ADD COLUMN delivered_by_name TEXT');
    db.exec('CREATE UNIQUE INDEX IF NOT EXISTS bookings_request_id ON bookings (request_id)');
    db.exec('CREATE INDEX IF NOT EXISTS bookings_driver_time ON bookings (driver, pickup_at, end_at)');
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    db.close();
    throw error;
  }

  const noOverlap = (driver, start, end, source) => `NOT EXISTS (
    SELECT 1 FROM bookings AS b
    WHERE b.driver = ${driver} AND b.cancelled_at IS NULL AND (b.source <> 'app-demo' OR ${source} = 'app-demo')
      AND COALESCE(b.busy_from, b.pickup_at) < ${end} AND b.end_at > ${start}
  )`;
  const eligible = `
    SELECT s.driver FROM shifts AS s
    LEFT JOIN driver_priority AS priority ON priority.username = s.driver
    WHERE s.start_at <= :start AND s.end_at >= :end
      AND NOT EXISTS (SELECT 1 FROM unavailable_vehicles AS v WHERE v.vehicle_id = s.vehicle_id)
      AND (:allowed IS NULL OR s.driver IN (SELECT value FROM json_each(:allowed)))
      AND (:allowed IS NOT NULL OR s.driver IN (SELECT value FROM json_each(:legacy))
           OR EXISTS (SELECT 1 FROM drivers AS d WHERE d.username = s.driver))
      AND ${noOverlap('s.driver', ':start', ':end', ':source')}
    ORDER BY priority.position IS NULL, priority.position,
      CASE WHEN NOT EXISTS (SELECT 1 FROM driver_priority)
           THEN (SELECT MAX(b.id) FROM bookings AS b WHERE b.driver = s.driver) END,
      s.driver
    LIMIT 1
  `;
  const available = db.prepare(`SELECT EXISTS (${eligible}) AS free`);
  const book = db.prepare(`
    INSERT INTO bookings (customer, phone, pickup, destination, pickup_at, created_at, driver, end_at, busy_from, price_czk, request_id, dropoff_at, source, note, app_payload, payment, base_id, base_plans, pickup_coordinates, destination_coordinates)
    SELECT :customer, :phone, :pickup, :destination, :pickupAt, :now, driver, :end, :start,
           :price, :requestId, :dropoffAt, :source, :note, :appPayload, :payment, :base, :plans,
           :pickupCoordinates, :destinationCoordinates
    FROM (${eligible}) WHERE true ON CONFLICT(request_id) DO NOTHING RETURNING id
  `);
  const plannedEligible = `
    SELECT DISTINCT s.driver, p.base_id AS baseId,
      json_extract(plan.value, '$.start') AS busyFrom,
      json_extract(plan.value, '$.end') AS endAt,
      json_extract(plan.value, '$.dropoff') AS dropoffAt
    FROM driver_planning AS p
    JOIN json_each(:plans) AS plan ON json_extract(plan.value, '$.baseId') = p.base_id
    JOIN shifts AS s ON s.driver = p.driver
    LEFT JOIN driver_priority AS priority ON priority.username = s.driver
    WHERE s.driver IN (SELECT value FROM json_each(:allowed))
      AND EXISTS (SELECT 1 FROM json_each(p.areas) WHERE value = :area)
      AND json_extract(plan.value, '$.start') > :now
      AND s.start_at <= json_extract(plan.value, '$.start')
      AND s.end_at >= json_extract(plan.value, '$.end')
      AND NOT EXISTS (SELECT 1 FROM unavailable_vehicles AS v WHERE v.vehicle_id = s.vehicle_id)
      AND ${noOverlap('s.driver', "json_extract(plan.value, '$.start')", "json_extract(plan.value, '$.end')", ':source')}
    ORDER BY priority.position IS NULL, priority.position,
      CASE WHEN NOT EXISTS (SELECT 1 FROM driver_priority)
           THEN (SELECT MAX(b.id) FROM bookings AS b WHERE b.driver = s.driver) END, s.driver
    LIMIT 1
  `;
  const availablePlanned = db.prepare(`SELECT EXISTS (${plannedEligible}) AS free`);
  const bookPlanned = db.prepare(`
    INSERT INTO bookings (customer, phone, pickup, destination, pickup_at, created_at, driver,
      end_at, busy_from, dropoff_at, price_czk, request_id, source, app_payload, payment, base_id, base_plans, note)
    SELECT :customer, :phone, :pickup, :destination, :pickupAt, :now, driver,
      endAt, busyFrom, dropoffAt, :price, :requestId, :source, :appPayload,
      CASE WHEN json_extract(:payment, '$.state') = 'held'
        THEN json_set(:payment, '$.holdUntil', MIN(json_extract(:payment, '$.holdUntil'), busyFrom))
        ELSE :payment END, baseId, :plans, :note
    FROM (${plannedEligible}) WHERE true
    ON CONFLICT(request_id) DO NOTHING
    RETURNING id, busy_from AS busyFrom, end_at AS endAt, dropoff_at AS dropoffAt, base_id AS baseId
  `);
  const previous = db.prepare(`SELECT id, phone, pickup_at AS pickupAt, busy_from AS busyFrom, end_at AS endAt,
    dropoff_at AS dropoffAt, base_id AS baseId, json_extract(payment, '$.mode') AS paymentMode FROM bookings WHERE request_id = ?`);
  const activeHold = db.prepare(`SELECT 1 FROM bookings WHERE phone = ? AND cancelled_at IS NULL
    AND json_extract(payment, '$.state') = 'held' LIMIT 1`);
  const bookingProjection = `
    SELECT id, customer, phone, pickup, destination, pickup_at AS pickupAt,
           created_at AS createdAt, driver, end_at AS endAt, dropoff_at AS dropoffAt,
           COALESCE(busy_from, pickup_at) AS busyFrom, price_czk AS priceCzk, source, note,
           json_extract(payment, '$.mode') AS paymentMode, json_extract(payment, '$.state') AS paymentState,
           json_extract(payment, '$.amountCzk') AS paymentAmountCzk,
           json_extract(payment, '$.orderNumber') AS paymentOrderNumber, json_extract(payment, '$.latePayment') AS latePayment,
           cancelled_at AS cancelledAt, cancelled_by_owner AS cancelledByOwner,
           delivered_at AS deliveredAt, delivered_by AS deliveredBy, delivered_by_name AS deliveredByName,
           COALESCE(json_extract(pickup_coordinates, '$[0]'), json_extract(app_payload, '$.pickupCoordinates[0]')) AS pickupLongitude,
           COALESCE(json_extract(pickup_coordinates, '$[1]'), json_extract(app_payload, '$.pickupCoordinates[1]')) AS pickupLatitude,
           COALESCE(json_extract(destination_coordinates, '$[0]'), json_extract(app_payload, '$.destinationCoordinates[0]')) AS destinationLongitude,
           COALESCE(json_extract(destination_coordinates, '$[1]'), json_extract(app_payload, '$.destinationCoordinates[1]')) AS destinationLatitude
    FROM bookings
  `;
  const bookings = db.prepare(`${bookingProjection} ORDER BY pickup_at, id`);
  const bookingById = db.prepare(`${bookingProjection} WHERE id = ?`);
  const claimSmsDigest = db.prepare('INSERT OR IGNORE INTO sms_digest_runs (day, started_at) VALUES (?, ?)');
  const bookingPlans = db.prepare('SELECT base_plans AS plans FROM bookings WHERE id = ?');
  const cancelBooking = db.prepare(`UPDATE bookings SET cancelled_at = :now, cancelled_by_owner = 1
    WHERE id = :id AND cancelled_at IS NULL AND COALESCE(busy_from, pickup_at) > :now`);
  const deliverBooking = db.prepare(`UPDATE bookings
    SET delivered_at = :now, delivered_by = :username, delivered_by_name = :name
    WHERE id = :id AND delivered_at IS NULL AND cancelled_at IS NULL
      AND pickup_at <= :now AND (:role = 'owner' OR driver = :username)`);
  const moveBooking = db.prepare(`
    UPDATE bookings AS target SET driver = :driver, driver_confirmed_at = NULL,
      busy_from = COALESCE(:start, busy_from), end_at = COALESCE(:end, end_at),
      dropoff_at = COALESCE(:dropoff, dropoff_at), base_id = COALESCE(:base, base_id),
      payment = CASE WHEN json_extract(payment, '$.state') = 'held' AND :start IS NOT NULL
        THEN json_set(payment, '$.holdUntil', MIN(json_extract(payment, '$.holdUntil'), :start))
        ELSE payment END
    WHERE id = :id AND driver IS :expectedDriver AND driver IS NOT :driver
      AND cancelled_at IS NULL AND end_at IS NOT NULL AND COALESCE(busy_from, pickup_at) > :now
      AND COALESCE(:start, busy_from, pickup_at) > :now
      AND EXISTS (
        SELECT 1 FROM shifts AS s WHERE s.driver = :driver
          AND s.start_at <= COALESCE(:start, target.busy_from, target.pickup_at)
          AND s.end_at >= COALESCE(:end, target.end_at)
          AND NOT EXISTS (SELECT 1 FROM unavailable_vehicles AS v WHERE v.vehicle_id = s.vehicle_id)
      )
      AND ${noOverlap(':driver', 'COALESCE(:start, target.busy_from, target.pickup_at)', 'COALESCE(:end, target.end_at)', 'target.source')}
    RETURNING id, driver
  `);
  const editBookingContacts = db.prepare(`
    UPDATE bookings SET customer = :customer, phone = :phone
    WHERE id = :id AND cancelled_at IS NULL AND delivered_at IS NULL
      AND COALESCE(busy_from, pickup_at) > :now AND (:role = 'owner' OR driver = :username)
    RETURNING id
  `);
  const editPhoneBooking = db.prepare(`
    UPDATE bookings AS target SET customer = :customer, phone = :phone, pickup = :pickup,
      destination = :destination, pickup_at = :pickupAt, busy_from = :busyFrom, end_at = :endAt,
      dropoff_at = NULL, base_id = NULL, base_plans = NULL, note = :note,
      pickup_coordinates = CASE WHEN target.pickup <> :pickup THEN NULL ELSE target.pickup_coordinates END,
      destination_coordinates = CASE WHEN target.destination <> :destination THEN NULL ELSE target.destination_coordinates END
    WHERE target.id = :id AND target.source = 'phone' AND target.cancelled_at IS NULL
      AND target.delivered_at IS NULL AND target.busy_from > :now
      AND (:role = 'owner' OR target.driver = :username)
      AND EXISTS (
        SELECT 1 FROM shifts AS s WHERE s.driver = target.driver
          AND s.start_at <= :busyFrom AND s.end_at >= :endAt
          AND NOT EXISTS (SELECT 1 FROM unavailable_vehicles AS v WHERE v.vehicle_id = s.vehicle_id)
      )
      AND NOT EXISTS (
        SELECT 1 FROM bookings AS b WHERE b.id <> target.id AND b.driver = target.driver
          AND b.cancelled_at IS NULL AND (b.source <> 'app-demo' OR target.source = 'app-demo')
          AND COALESCE(b.busy_from, b.pickup_at) < :endAt AND b.end_at > :busyFrom
      )
    RETURNING id
  `);
  const driverBookings = db.prepare(`${bookingProjection} WHERE driver = ? AND cancelled_at IS NULL AND COALESCE(busy_from, pickup_at) < ? AND end_at > ? ORDER BY pickup_at, id`);
  const paymentColumns = `payment, app_payload AS payload, busy_from AS busyFrom, end_at AS endAt,
    cancelled_at AS cancelledAt, cancelled_by_owner AS cancelledByOwner, driver_confirmed_at AS driverConfirmedAt`;
  const visibleToDriver = `driver = :driver AND source IN ('app', 'app-demo') AND app_payload IS NOT NULL
    AND cancelled_at IS NULL AND COALESCE(json_extract(payment, '$.state'), '') <> 'held'
    AND CASE WHEN payment IS NULL THEN busy_from
      ELSE min(busy_from, strftime('%Y-%m-%dT%H:%M:%fZ', pickup_at, '-2 hours')) END <= :now
    AND end_at > :now`;
  const dueBookings = db.prepare(`
    SELECT id, request_id AS requestId, customer, phone, pickup, destination,
           pickup_at AS pickupAt, price_czk AS priceCzk, ${paymentColumns}
    FROM bookings WHERE ${visibleToDriver} ORDER BY busy_from, id
  `);
  const confirmBooking = db.prepare(`
    UPDATE bookings SET driver_confirmed_at = COALESCE(driver_confirmed_at, :now)
    WHERE request_id = :requestId AND phone = :phone AND ${visibleToDriver}
      AND (source = 'app' OR json_extract(payment, '$.demoVersion') IS :demoVersion)
    RETURNING driver_confirmed_at AS driverConfirmedAt
  `);
  const customerReservations = db.prepare(`
    SELECT id, request_id AS requestId, pickup, destination, pickup_at AS pickupAt, price_czk AS priceCzk, ${paymentColumns}
    FROM bookings WHERE phone = ? AND source IN ('app', 'app-demo') AND request_id IS NOT NULL
      AND (source = 'app' OR payment IS NULL OR json_extract(payment, '$.demoVersion') = ?)
      AND (source = 'app' OR end_at > ? OR cancelled_at IS NOT NULL)
    ORDER BY pickup_at, id
  `);
  const paymentBooking = db.prepare(`SELECT driver, source, price_czk AS priceCzk, pickup_at AS pickupAt, ${paymentColumns}
    FROM bookings WHERE request_id = ? AND source IN ('app', 'app-demo') AND phone = ?`);
  const updatePayment = db.prepare('UPDATE bookings SET payment = ?, cancelled_at = ? WHERE request_id = ?');
  const expireHolds = db.prepare(`UPDATE bookings SET cancelled_at = json_extract(payment, '$.holdUntil'),
    payment = json_set(payment, '$.state', 'expired', '$.cancelledAt', json_extract(payment, '$.holdUntil'))
    WHERE cancelled_at IS NULL AND json_extract(payment, '$.state') = 'held' AND json_extract(payment, '$.holdUntil') <= ?`);
  const demoBlock = db.prepare(`SELECT 1 FROM bookings WHERE phone = ? AND source = 'app-demo' AND cancelled_at IS NOT NULL
    AND cancelled_by_owner = 0
    AND json_extract(payment, '$.demoVersion') = ? LIMIT 1`);
  const unpack = ({ payload, payment, ...booking }) => ({
    ...booking, ...JSON.parse(payload), ...(payment && { payment: JSON.parse(payment) }),
  });
  const bookingWithCoordinates = ({ pickupLongitude, pickupLatitude, destinationLongitude, destinationLatitude, ...booking }) => ({
    ...booking,
    ...(Number.isFinite(pickupLongitude) && Number.isFinite(pickupLatitude)
      && { pickupCoordinates: [pickupLongitude, pickupLatitude] }),
    ...(Number.isFinite(destinationLongitude) && Number.isFinite(destinationLatitude)
      && { destinationCoordinates: [destinationLongitude, destinationLatitude] }),
  });
  const calendarBookings = db.prepare(`${bookingProjection}
    WHERE cancelled_at IS NULL AND COALESCE(busy_from, pickup_at) < ?
      AND (end_at > ? OR (end_at IS NULL AND pickup_at >= ?))
    ORDER BY pickup_at, id`);
  const overviewBookingPickups = db.prepare(`
    SELECT pickup_at AS pickupAt FROM bookings
    WHERE cancelled_at IS NULL AND pickup_at >= ? AND pickup_at < ?`);
  const overviewDriverBookingPickups = db.prepare(`
    SELECT pickup_at AS pickupAt FROM bookings
    WHERE driver = ? AND cancelled_at IS NULL AND pickup_at >= ? AND pickup_at < ?`);
  const shifts = db.prepare(`
    SELECT id, start_at AS startAt, end_at AS endAt
    FROM shifts WHERE driver = ? ORDER BY start_at, id
  `);
  const dayShifts = db.prepare(`
    SELECT id, start_at AS startAt, end_at AS endAt
    FROM shifts WHERE driver = ? AND start_at < ? AND end_at > ? ORDER BY start_at, id
  `);
  const calendarShifts = db.prepare(`
    SELECT id, driver, start_at AS startAt, end_at AS endAt, vehicle_id AS vehicleId
    FROM shifts WHERE start_at < ? AND end_at > ? ORDER BY start_at, id
  `);
  const ownerShift = db.prepare('SELECT id, driver, start_at AS startAt, end_at AS endAt, vehicle_id AS vehicleId FROM shifts WHERE id = ?');
  const updateOwnerShift = db.prepare(`
    UPDATE shifts SET driver = ?, start_at = ?, end_at = ?, vehicle_id = ?
    WHERE id = ? AND start_at > ?
    RETURNING id, driver, start_at AS startAt, end_at AS endAt, vehicle_id AS vehicleId
  `);
  const shiftBookingWithoutCoverage = db.prepare(`
    SELECT b.id FROM bookings AS b
    WHERE b.driver = ? AND b.source <> 'app-demo' AND b.cancelled_at IS NULL
      AND COALESCE(b.busy_from, b.pickup_at) >= ? AND b.end_at <= ?
      AND NOT EXISTS (
        SELECT 1 FROM shifts AS s WHERE s.driver = b.driver
          AND s.start_at <= COALESCE(b.busy_from, b.pickup_at) AND s.end_at >= b.end_at
      )
    LIMIT 1
  `);
  const deleteShift = db.prepare('DELETE FROM shifts WHERE id = ?');
  const insertVehicleShift = db.prepare(`INSERT INTO shifts (driver, start_at, end_at, vehicle_id)
    VALUES (?, ?, ?, ?) RETURNING id, start_at AS startAt, end_at AS endAt, vehicle_id AS vehicleId`);
  const fleetConflict = db.prepare(`
    SELECT 1 FROM shifts WHERE id <> ? AND driver <> ? AND start_at < ? AND end_at > ?
      AND (vehicle_id IS NULL OR vehicle_id = ?) LIMIT 1
  `);
  const knownFleetConflict = db.prepare(`
    SELECT 1 FROM shifts WHERE id <> ? AND driver <> ? AND start_at < ? AND end_at > ?
      AND vehicle_id = ? LIMIT 1
  `);
  const driverConflict = db.prepare(`SELECT 1 FROM shifts WHERE driver = ? AND id <> ?
    AND start_at < ? AND end_at > ? LIMIT 1`);
  const unavailableVehicle = db.prepare('SELECT 1 FROM unavailable_vehicles WHERE vehicle_id = ?');
  const futureVehicleShifts = db.prepare(`SELECT id, driver, start_at AS startAt, end_at AS endAt, vehicle_id AS vehicleId
    FROM shifts WHERE end_at > ? ORDER BY start_at, id`);
  const assignShiftVehicle = db.prepare('UPDATE shifts SET vehicle_id = ? WHERE id = ?');
  const requestSelect = `SELECT id, driver, kind, start_at AS startAt, end_at AS endAt, payload,
    status, created_at AS createdAt, decided_at AS decidedAt FROM shift_requests`;
  const getRequest = db.prepare(`${requestSelect} WHERE id = ?`);
  const requests = db.prepare(`${requestSelect} WHERE (? IS NULL OR driver = ?) AND end_at > ?
    ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, start_at, id`);
  const insertRequest = db.prepare(`INSERT INTO shift_requests (driver, kind, start_at, end_at, payload, created_at)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING id`);
  const updateRequest = db.prepare(`UPDATE shift_requests SET status = ?, decided_at = ? WHERE id = ? AND status = 'pending'`);
  const updateRequestDecision = db.prepare(`UPDATE shift_requests SET status = ?, decided_at = ?, payload = ?
    WHERE id = ? AND status = 'pending'`);
  const updatePendingRequest = db.prepare(`UPDATE shift_requests SET start_at = ?, end_at = ?, payload = ?
    WHERE id = ? AND status = 'pending'`);
  const insertDriverShiftNotification = db.prepare(`INSERT INTO driver_shift_notifications
    (driver, kind, payload, created_at) VALUES (?, 'cancelled', ?, ?) RETURNING id`);
  const driverShiftNotifications = db.prepare(`SELECT id, kind, payload, created_at AS createdAt
    FROM driver_shift_notifications WHERE driver = ? AND created_at >= ? ORDER BY id DESC LIMIT 200`);
  const removeOldDriverShiftNotifications = db.prepare('DELETE FROM driver_shift_notifications WHERE created_at < ?');
  const supersedeDayRequest = db.prepare(`UPDATE shift_requests SET status = 'withdrawn', decided_at = ?
    WHERE driver = ? AND kind = 'day' AND start_at = ? AND status = 'pending'`);
  const daySnapshot = db.prepare(`SELECT id, driver, start_at AS startAt, end_at AS endAt, vehicle_id AS vehicleId
    FROM shifts WHERE driver = ? AND start_at < ? AND end_at > ? ORDER BY start_at, id`);
  const touchingSnapshot = db.prepare(`SELECT id, driver, start_at AS startAt, end_at AS endAt, vehicle_id AS vehicleId
    FROM shifts WHERE driver = ? AND start_at <= ? AND end_at >= ? ORDER BY start_at, id`);
  const addUnavailableVehicle = db.prepare('INSERT OR IGNORE INTO unavailable_vehicles (vehicle_id) VALUES (?)');
  const removeUnavailableVehicle = db.prepare('DELETE FROM unavailable_vehicles WHERE vehicle_id = ?');
  const acquireFleetLock = db.prepare(`INSERT INTO fleet_lock (id, token, expires_at) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
    WHERE fleet_lock.expires_at <= ? RETURNING token`);
  const releaseFleetLock = db.prepare('DELETE FROM fleet_lock WHERE id = 1 AND token = ?');
  const localVehicles = db.prepare('SELECT id, name, plate FROM local_vehicles ORDER BY name, id');
  const localVehicle = db.prepare('SELECT id, name, plate FROM local_vehicles WHERE id = ?');
  const localVehiclePlate = db.prepare('SELECT id FROM local_vehicles WHERE plate = ?');
  const localDrivers = db.prepare('SELECT driver FROM local_vehicle_drivers WHERE vehicle_id = ? ORDER BY driver');
  const upsertLocalVehicle = db.prepare(`INSERT INTO local_vehicles (id, name, plate) VALUES (?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET name = excluded.name, plate = excluded.plate`);
  const clearLocalDrivers = db.prepare('DELETE FROM local_vehicle_drivers WHERE vehicle_id = ?');
  const clearLocalDriver = db.prepare('DELETE FROM local_vehicle_drivers WHERE driver = ?');
  const insertLocalDriver = db.prepare('INSERT INTO local_vehicle_drivers (vehicle_id, driver) VALUES (?, ?)');
  const deleteLocalVehicle = db.prepare('DELETE FROM local_vehicles WHERE id = ?');
  const savedAvailability = db.prepare('SELECT driver, mode, ranges FROM day_availability WHERE day = ?');
  const overviewShifts = db.prepare(`
    SELECT driver, start_at AS startAt, end_at AS endAt FROM shifts
    WHERE start_at < ? AND end_at > ? AND (? IS NULL OR driver = ?)
    ORDER BY start_at, driver, id
  `);
  const overviewDaysOff = db.prepare(`
    SELECT driver, day FROM day_availability
    WHERE day >= ? AND day < ? AND mode = 'off' AND (? IS NULL OR driver = ?)
    ORDER BY day, driver
  `);
  const saveAvailability = db.prepare(`
    INSERT INTO day_availability (driver, day, start_at, end_at, mode, ranges) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(day, driver) DO UPDATE SET mode = excluded.mode, ranges = excluded.ranges
  `);
  const clearAvailability = db.prepare('DELETE FROM day_availability WHERE driver = ? AND start_at < ? AND end_at > ?');
  const uncoveredBooking = db.prepare(`
    SELECT b.id FROM bookings AS b
    WHERE b.driver = ? AND b.source <> 'app-demo' AND b.cancelled_at IS NULL AND COALESCE(b.busy_from, b.pickup_at) < ? AND b.end_at > ?
      AND NOT EXISTS (
        SELECT 1 FROM shifts AS s WHERE s.driver = b.driver
          AND s.start_at <= COALESCE(b.busy_from, b.pickup_at) AND s.end_at >= b.end_at
      )
    LIMIT 1
  `);
  const removeShift = db.prepare(`
    DELETE FROM shifts WHERE id = ? AND driver = ? AND start_at > ?
      AND NOT EXISTS (
        SELECT 1 FROM bookings AS b
        WHERE b.driver = shifts.driver AND b.source <> 'app-demo' AND b.cancelled_at IS NULL AND COALESCE(b.busy_from, b.pickup_at) < shifts.end_at AND b.end_at > shifts.start_at
      )
    RETURNING start_at AS startAt, end_at AS endAt
  `);
  const driver = db.prepare('SELECT username, name, digest FROM drivers WHERE username = ?');
  const drivers = db.prepare('SELECT username, name FROM drivers ORDER BY name, username');
  const addDriver = db.prepare('INSERT INTO drivers VALUES (?, ?, ?) ON CONFLICT DO NOTHING RETURNING username, name');
  const priorityOrder = db.prepare('SELECT username FROM driver_priority ORDER BY position');
  const driverPlanning = db.prepare('SELECT driver, base_id AS baseId, areas FROM driver_planning');
  const setDriverPlanning = db.prepare(`
    INSERT INTO driver_planning (driver, base_id, areas) VALUES (?, ?, ?)
    ON CONFLICT(driver) DO UPDATE SET base_id = excluded.base_id, areas = excluded.areas
  `);
  const setDriverBase = db.prepare(`
    INSERT INTO driver_planning (driver, base_id, areas) VALUES (?, ?, '[]')
    ON CONFLICT(driver) DO UPDATE SET base_id = excluded.base_id
  `);
  const setDriverAreas = db.prepare(`
    INSERT INTO driver_planning (driver, areas) VALUES (?, ?)
    ON CONFLICT(driver) DO UPDATE SET areas = excluded.areas
  `);
  const insertPriority = db.prepare('INSERT INTO driver_priority (username, position) VALUES (?, ?)');

  function write(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec(result === false || result?.rollback ? 'ROLLBACK' : 'COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const requestRecord = (row) => row && { ...row, payload: JSON.parse(row.payload) };
  const addDriverShiftNotification = (id, payload, kind, shifts, createdAt) => {
    const notifications = Array.isArray(payload.driverNotifications) ? payload.driverNotifications : [];
    return {
      ...payload,
      driverNotifications: [...notifications, {
        id: `${id}-${notifications.length + 1}`, kind, shifts, createdAt,
      }],
    };
  };
  const requestSnapshot = (driver, start, end) => daySnapshot.all(driver, end, start);
  function planFleetParts(vehicles, claims, now, extraPins = new Map()) {
    const shifts = futureVehicleShifts.all(now);
    const pins = new Map(extraPins);
    const activeDrivers = new Set();
    const unknown = new Set();
    for (const shift of shifts) {
      if (shift.startAt <= now && shift.endAt > now) {
        activeDrivers.add(shift.driver);
        const selected = claims.has(shift.driver) ? claims.get(shift.driver) : shift.vehicleId;
        if (!selected && !claims.has(shift.driver)) unknown.add(shift.id);
        if (selected) pins.set(shift.id, selected);
      }
    }
    let syntheticId = -1;
    for (const [driver, vehicleId] of claims) {
      if (!vehicleId || activeDrivers.has(driver)) continue;
      const id = syntheticId--;
      shifts.push({ id, driver, startAt: now, endAt: new Date(Date.parse(now) + 1).toISOString(), vehicleId });
      pins.set(id, vehicleId);
    }
    shifts.sort((a, b) => a.startAt.localeCompare(b.startAt));
    const groups = [];
    for (const shift of shifts) {
      const last = groups.at(-1);
      if (!last || shift.startAt >= last.endAt) groups.push({ shifts: [shift], endAt: shift.endAt });
      else {
        last.shifts.push(shift);
        if (shift.endAt > last.endAt) last.endAt = shift.endAt;
      }
    }
    const plan = new Map();
    const unresolved = [];
    for (const group of groups) {
      const allocation = group.shifts.some(({ id }) => unknown.has(id)) ? null : assignFleet(group.shifts, vehicles, pins);
      if (!allocation) {
        unresolved.push(...group.shifts.map(({ id, driver }) => id > 0 ? `shift:${id}` : `claim:${driver}`));
      } else {
        for (const [id, vehicle] of allocation) plan.set(id, vehicle);
      }
    }
    return { plan, unresolved };
  }
  function planFleet(vehicles, claims, now, extraPins = new Map()) {
    const { plan, unresolved } = planFleetParts(vehicles, claims, now, extraPins);
    return unresolved.length ? null : plan;
  }
  function applyFleetPlan(plan) {
    for (const [id, vehicle] of plan) {
      if (id > 0) assignShiftVehicle.run(vehicle, id);
    }
  }
  function vehicleProblem(driver, start, end, vehicleId, excludeId = 0, allowUnknown = false) {
    if (!vehicleId || unavailableVehicle.get(vehicleId)) return 'vehicle-unavailable';
    if (driverConflict.get(driver, excludeId, end, start)) return 'overlap';
    const conflicts = allowUnknown ? knownFleetConflict : fleetConflict;
    if (conflicts.get(excludeId, driver, end, start, vehicleId)) return 'vehicle-conflict';
    return null;
  }

  return {
    expireHolds: (now) => expireHolds.run(now),
    planning: () => driverPlanning.all().map((row) => ({ ...row, areas: JSON.parse(row.areas) })),
    setPlanning: (driver, baseId, areas) => setDriverPlanning.run(driver, baseId, JSON.stringify(areas)),
    setBase: (driver, baseId) => setDriverBase.run(driver, baseId),
    setAreas: (driver, areas) => setDriverAreas.run(driver, JSON.stringify(areas)),
    availablePlanned: (plans, area, allowed, now, source) =>
      availablePlanned.get({ plans: JSON.stringify(plans), area, allowed, now, source }).free === 1,
    bookPlanned: (data, plans, area, allowed, now, price, requestId, appPayload, payment, source, note = '') => write(() => {
      expireHolds.run(now);
      if (payment?.state === 'held' && activeHold.get(data.phone)) return null;
      if (source === 'app-demo' && payment && demoBlock.get(data.phone, payment.demoVersion)) return null;
      return bookPlanned.get({ ...data, plans: JSON.stringify(plans), area, allowed, now, price, requestId,
        appPayload, payment: payment ? JSON.stringify(payment) : null, source, note });
    }),
    available: (start, end, legacy, allowed = null, source = 'app') => available.get({ start, end, legacy, allowed, source }).free === 1,
    book: ({ customer, phone, pickup, destination, pickupAt }, start, end, now, legacy, price = null, requestId = null, dropoffAt = null,
      { allowed = null, source = 'calendar', note = '', appPayload = null, payment = null, baseId = null, plans = null,
        pickupCoordinates = null, destinationCoordinates = null } = {}) => write(() => {
      expireHolds.run(now);
      if (payment?.state === 'held' && activeHold.get(phone)) return null;
      if (source === 'app-demo' && payment && demoBlock.get(phone, payment.demoVersion)) return null;
      return book.get({ customer, phone, pickup, destination, pickupAt, start, end, now, legacy, price, requestId, dropoffAt, allowed, source, note, appPayload,
        payment: payment ? JSON.stringify(payment) : null, base: baseId, plans: plans ? JSON.stringify(plans) : null,
        pickupCoordinates: pickupCoordinates ? JSON.stringify(pickupCoordinates) : null,
        destinationCoordinates: destinationCoordinates ? JSON.stringify(destinationCoordinates) : null });
    }),
    dueBookings: (driver, now) => dueBookings.all({ driver, now }).map(unpack),
    confirmBooking: (booking) => confirmBooking.get(booking),
    customerReservations: (phone, now, version) => customerReservations.all(phone, version ?? null, now)
      .map((row) => row.payment ? unpack(row) : {
        id: row.id, requestId: row.requestId, pickup: row.pickup, destination: row.destination, pickupAt: row.pickupAt, priceCzk: row.priceCzk,
      }),
    demoBlock: (phone, version) => Boolean(demoBlock.get(phone, version)),
    changePayment: (requestId, phone, transition) => write(() => {
      const current = paymentBooking.get(requestId, phone);
      if (!current?.payment) return null;
      const payment = transition(unpack(current));
      if (!payment) return null;
      updatePayment.run(JSON.stringify(payment), payment.cancelledAt ?? null, requestId);
      return payment;
    }),
    previous: (requestId) => previous.get(requestId),
    bookings: () => bookings.all().map(bookingWithCoordinates),
    booking: (id) => {
      const current = bookingById.get(id);
      return current ? bookingWithCoordinates(current) : current;
    },
    claimSmsDigest: (day, startedAt) => write(() => claimSmsDigest.run(day, startedAt).changes === 1),
    cancelBooking: (id, clock) => write(() => {
      const current = bookingById.get(id);
      if (!current) return 'missing';
      if (current.cancelledByOwner) return 'already-cancelled';
      return cancelBooking.run({ id, now: clock() }).changes ? 'cancelled' : 'closed';
    }),
    markDelivered: (id, user, clock) => write(() => {
      const current = bookingById.get(id);
      if (!current) return { status: 'missing' };
      if (user.role === 'driver' && current.driver !== user.username) return { status: 'forbidden' };
      if (current.cancelledAt) return { status: 'cancelled' };
      if (current.deliveredAt) return { booking: bookingWithCoordinates(current) };
      const now = clock();
      if (current.pickupAt > now) return { status: 'not-started' };
      deliverBooking.run({ id, now, username: user.username, name: user.name, role: user.role });
      return { booking: bookingWithCoordinates(bookingById.get(id)) };
    }),
    moveBooking: (id, driver, expectedDriver, clock) => write(() => {
      const current = bookingById.get(id);
      if (!current) return { status: 'missing' };
      const now = clock();
      if (current.cancelledAt || !current.endAt || current.busyFrom <= now) return { status: 'closed' };
      if (current.driver !== expectedDriver) return { status: 'changed' };
      if (current.driver === driver) return { status: 'same' };
      const savedPlans = bookingPlans.get(id)?.plans;
      const base = savedPlans && driverPlanning.all().find((entry) => entry.driver === driver)?.baseId;
      const plan = savedPlans && JSON.parse(savedPlans).find((entry) => entry.baseId === base);
      if (savedPlans && !plan) return { status: 'unavailable' };
      const booking = moveBooking.get({ id, driver, expectedDriver, now,
        start: plan?.start ?? null, end: plan?.end ?? null, dropoff: plan?.dropoff ?? null, base: plan?.baseId ?? null });
      return booking ? { booking } : { status: 'unavailable' };
    }),
    editBooking: (id, data, user, clock) => write(() => {
      const current = bookingById.get(id);
      if (!current) return { status: 'missing' };
      if (user.role === 'driver' && current.driver !== user.username) return { status: 'forbidden' };
      const now = clock();
      if (current.cancelledAt || current.deliveredAt || current.busyFrom <= now) return { status: 'closed' };
      const values = { id, ...data, now, role: user.role, username: user.username };
      const updated = current.source === 'phone'
        ? editPhoneBooking.get(values)
        : editBookingContacts.get(values);
      if (!updated) return { status: current.source === 'phone' ? 'unavailable' : 'closed' };
      return { booking: bookingWithCoordinates(bookingById.get(id)) };
    }),
    driverBookings: (username, start, end) => driverBookings.all(username, end, start).map(bookingWithCoordinates),
    calendarBookings: (start, end) => calendarBookings.all(end, start, start).map(bookingWithCoordinates),
    calendarShifts: (start, end) => calendarShifts.all(end, start),
    calendarOverview(from, to, start, end, driver) {
      const overview = {
        shifts: overviewShifts.all(end, start, driver, driver),
        daysOff: overviewDaysOff.all(from, to, driver, driver),
      };
      overview.bookingDays = {};
      const pickups = driver === null ? overviewBookingPickups.iterate(start, end)
        : overviewDriverBookingPickups.iterate(driver, start, end);
      for (const { pickupAt } of pickups) {
        const day = localDay(pickupAt);
        overview.bookingDays[day] = (overview.bookingDays[day] ?? 0) + 1;
      }
      return overview;
    },
    driver: (username) => driver.get(username),
    drivers: () => drivers.all(),
    priorityOrder: () => priorityOrder.all().map(({ username }) => username),
    setPriorityOrder: (usernames) => write(() => {
      db.exec('DELETE FROM driver_priority');
      usernames.forEach((username, index) => insertPriority.run(username, index + 1));
    }),
    addDriver: (username, name, digest) => addDriver.get(username, name, digest),
    shifts: (driver) => shifts.all(driver),
    shiftById: (id) => ownerShift.get(id),
    dayShifts: (driver, start, end) => dayShifts.all(driver, end, start),
    shiftRequests: (driver, now) => requests.all(driver, driver, now).map(requestRecord),
    shiftRequest: (id) => requestRecord(getRequest.get(id)),
    driverShiftNotifications: (driver, now) => {
      const cutoff = new Date(Date.parse(now) - 90 * 24 * 60 * 60 * 1000).toISOString();
      return driverShiftNotifications.all(driver, cutoff).reverse().map(({ payload, ...notification }) =>
        ({ ...notification, ...JSON.parse(payload) }));
    },
    acquireFleetLock: (token, now, expiresAt) => Boolean(acquireFleetLock.get(token, expiresAt, now)),
    releaseFleetLock: (token) => releaseFleetLock.run(token).changes === 1,
    vehicleShifts: (now) => futureVehicleShifts.all(now),
    vehicleUnavailable: (id) => Boolean(unavailableVehicle.get(id)),
    localVehicles: () => localVehicles.all().map((vehicle) => ({
      ...vehicle, usernames: localDrivers.all(vehicle.id).map(({ driver }) => driver),
    })),
    saveLocalFleetAssignments: (assignments, plan) => write(() => {
      for (const { driver } of assignments) clearLocalDriver.run(driver);
      for (const { driver, vehicleIds } of assignments) {
        for (const id of vehicleIds) insertLocalDriver.run(id, driver);
      }
      applyFleetPlan(plan);
    }),
    saveLocalVehicle: (id, name, plate, usernames, now) => write(() => {
      const current = localVehicle.get(id);
      const duplicate = localVehiclePlate.get(plate);
      if (duplicate && duplicate.id !== id) return { status: 'duplicate' };
      const removed = current ? localDrivers.all(id).map(({ driver }) => driver).filter((driver) => !usernames.includes(driver)) : [];
      if (futureVehicleShifts.all(now).some((shift) =>
        (shift.vehicleId === id && !usernames.includes(shift.driver))
        || (!shift.vehicleId && removed.includes(shift.driver)))) return { status: 'assigned' };
      upsertLocalVehicle.run(id, name, plate);
      clearLocalDrivers.run(id);
      for (const username of usernames) insertLocalDriver.run(id, username);
      return { status: 'saved' };
    }),
    removeLocalVehicle: (id, now) => write(() => {
      if (!localVehicle.get(id)) return { status: 'missing' };
      if (futureVehicleShifts.all(now).some((shift) => shift.vehicleId === id
        || (!shift.vehicleId && localDrivers.all(id).some(({ driver }) => driver === shift.driver)))) {
        return { status: 'assigned' };
      }
      clearLocalDrivers.run(id);
      deleteLocalVehicle.run(id);
      removeUnavailableVehicle.run(id);
      return { status: 'removed' };
    }),
    setVehicleUnavailable: (id, unavailable) => write(() => {
      if (unavailable) addUnavailableVehicle.run(id);
      else removeUnavailableVehicle.run(id);
    }),
    createShiftRequest: (driver, kind, start, end, payload, now) => write(() => {
      if (kind === 'day') {
        payload = { ...payload, snapshot: requestSnapshot(driver, start, end) };
        supersedeDayRequest.run(now, driver, start);
      }
      if (kind === 'remove') {
        const shift = ownerShift.get(payload.id);
        if (!shift || shift.driver !== driver || shift.startAt <= now) return null;
        payload = { shift };
      }
      const { id } = insertRequest.get(driver, kind, start, end, JSON.stringify(payload), now);
      return requestRecord(getRequest.get(id));
    }),
    withdrawShiftRequest: (id, driver, now) => write(() => {
      const request = getRequest.get(id);
      if (!request || request.driver !== driver || request.status !== 'pending') return false;
      updateRequest.run('withdrawn', now, id);
      return true;
    }),
    decideShiftRequest: (id, approved, vehicleId, now, vehicles, claims = new Map()) => write(() => {
      const request = requestRecord(getRequest.get(id));
      if (!request || request.status !== 'pending') return { status: 'missing' };
      if (!approved) {
        updateRequest.run('rejected', now, id);
        return { status: 'rejected' };
      }
      const { driver, kind, startAt: start, endAt: end, payload } = request;
      if (end <= now) return { status: 'expired' };
      const force = new Map();
      if (kind === 'add') {
        const requestedShifts = Array.isArray(payload.shifts) ? payload.shifts : [{ startAt: start, endAt: end }];
        if (requestedShifts.some((shift) => shift.startAt <= now)) return { status: 'expired' };
        const ordered = [...requestedShifts].sort((a, b) => a.startAt.localeCompare(b.startAt));
        if (ordered.some((shift, index) => index > 0 && shift.startAt < ordered[index - 1].endAt)) {
          return { status: 'overlap' };
        }
        if (requestedShifts.some((shift) => driverConflict.get(driver, 0, shift.endAt, shift.startAt))) {
          return { status: 'overlap' };
        }
        for (const shift of requestedShifts) {
          const inserted = insertVehicleShift.get(driver, shift.startAt, shift.endAt, vehicleId ?? null);
          if (vehicleId) force.set(inserted.id, vehicleId);
          clearAvailability.run(driver, shift.endAt, shift.startAt);
        }
      } else if (kind === 'remove') {
        const current = ownerShift.get(payload.shift.id);
        if (!current || JSON.stringify(current) !== JSON.stringify(payload.shift) || current.startAt <= now) {
          return { status: 'changed' };
        }
        if (!removeShift.get(current.id, driver, now)) return { status: 'booked' };
        clearAvailability.run(driver, current.endAt, current.startAt);
      } else {
        if (JSON.stringify(requestSnapshot(driver, start, end)) !== JSON.stringify(payload.snapshot)) return { status: 'changed' };
        const existing = touchingSnapshot.all(driver, end, start);
        const editableFrom = start < now ? new Date(Math.ceil(Date.parse(now) / 60000) * 60000).toISOString() : start;
        if (editableFrom >= end) return { status: 'expired' };
        const intervals = payload.intervals.filter((item) => item.endAt > editableFrom)
          .map((item) => ({ ...item, startAt: item.startAt < editableFrom ? editableFrom : item.startAt, vehicleId }));
        const next = [...intervals];
        for (const shift of existing) {
          if (shift.startAt < editableFrom) next.push({ startAt: shift.startAt,
            endAt: shift.endAt < editableFrom ? shift.endAt : editableFrom, vehicleId: shift.vehicleId });
          if (shift.endAt > end) next.push({ startAt: end, endAt: shift.endAt, vehicleId: shift.vehicleId });
        }
        next.sort((a, b) => a.startAt.localeCompare(b.startAt));
        const merged = [];
        for (const interval of next) {
          const previous = merged.at(-1);
          if (previous && previous.endAt === interval.startAt && previous.vehicleId === interval.vehicleId) {
            previous.endAt = interval.endAt;
          } else merged.push({ ...interval });
        }
        const sameShift = (a, b) => a.startAt === b.startAt && a.endAt === b.endAt && a.vehicleId === b.vehicleId;
        for (const shift of existing) {
          if (!merged.some((interval) => sameShift(shift, interval))) deleteShift.run(shift.id);
        }
        for (const interval of merged) {
          if (!existing.some((shift) => sameShift(shift, interval))) {
            const inserted = insertVehicleShift.get(driver, interval.startAt, interval.endAt, interval.vehicleId ?? null);
            if (vehicleId && interval.startAt >= editableFrom && interval.endAt <= end) force.set(inserted.id, vehicleId);
          }
        }
        if (uncoveredBooking.get(driver, end, editableFrom)) return false;
        saveAvailability.run(driver, payload.day, start, end, payload.mode, JSON.stringify(payload.ranges));
      }
      if (kind !== 'remove' && (kind !== 'day' || payload.intervals.length)) {
        const allocation = planFleet(vehicles, claims, now, force);
        if (!allocation) return { status: 'vehicle-conflict', rollback: true };
        applyFleetPlan(allocation);
      }
      const finalPayload = kind === 'add'
        ? addDriverShiftNotification(id, payload, 'approved',
          Array.isArray(payload.shifts) ? payload.shifts : [{ startAt: start, endAt: end }], now)
        : payload;
      updateRequestDecision.run('approved', now, JSON.stringify(finalPayload), id);
      return { status: 'approved' };
    }),
    decideShiftRequestItem: (id, index, action, expected, replacement, now, vehicles, claims = new Map()) => write(() => {
      const request = requestRecord(getRequest.get(id));
      if (!request || request.status !== 'pending' || request.kind !== 'add') return { status: 'missing' };
      const shifts = Array.isArray(request.payload.shifts)
        ? [...request.payload.shifts] : [{ startAt: request.startAt, endAt: request.endAt }];
      const shift = shifts[index];
      if (!shift) return { status: 'missing' };
      if (shift.startAt !== expected.startAt || shift.endAt !== expected.endAt) return { status: 'item-changed' };

      if (action === 'edit') {
        if (replacement.startAt <= now || replacement.endAt <= now) return { status: 'expired' };
        if (replacement.endAt <= replacement.startAt) return { status: 'invalid' };
        if (shifts.some((other, otherIndex) => otherIndex !== index
            && replacement.startAt < other.endAt && replacement.endAt > other.startAt)
            || driverConflict.get(request.driver, 0, replacement.endAt, replacement.startAt)) {
          return { status: 'overlap' };
        }
        shifts[index] = { ...shift, ...replacement };
      } else {
        if (action === 'approve') {
          if (shift.startAt <= now || shift.endAt <= now) return { status: 'expired' };
          if (driverConflict.get(request.driver, 0, shift.endAt, shift.startAt)) return { status: 'overlap' };
          insertVehicleShift.run(request.driver, shift.startAt, shift.endAt, null);
          const allocation = planFleet(vehicles, claims, now);
          if (!allocation) return { status: 'vehicle-conflict', rollback: true };
          applyFleetPlan(allocation);
          clearAvailability.run(request.driver, shift.endAt, shift.startAt);
          shifts.splice(index, 1);
          if (!shifts.length) {
            const payload = addDriverShiftNotification(id, { ...request.payload, shifts }, 'approved', [shift], now);
            updateRequestDecision.run('approved', now, JSON.stringify(payload), id);
            return { status: 'approved', remaining: 0 };
          }
        } else {
          shifts.splice(index, 1);
        }
      }

      if (!shifts.length) {
        updateRequest.run('rejected', now, id);
        return { status: 'rejected', remaining: 0 };
      }
      const start = shifts.reduce((earliest, item) => item.startAt < earliest ? item.startAt : earliest, shifts[0].startAt);
      const end = shifts.reduce((latest, item) => item.endAt > latest ? item.endAt : latest, shifts[0].endAt);
      const payload = action === 'approve'
        ? addDriverShiftNotification(id, { ...request.payload, shifts }, 'partial-approved', [shift], now)
        : { ...request.payload, shifts };
      updatePendingRequest.run(start, end, JSON.stringify(payload), id);
      return { status: action === 'edit' ? 'edited' : action === 'approve' ? 'approved' : 'rejected', remaining: shifts.length };
    }),
    addVehicleShift: (driver, start, end, vehicleId, vehicles, claims, now) => write(() => {
      if (!vehicleId || unavailableVehicle.get(vehicleId)) return { status: 'vehicle-unavailable' };
      if (driverConflict.get(driver, 0, end, start)) return { status: 'overlap' };
      const shift = insertVehicleShift.get(driver, start, end, vehicleId);
      const allocation = planFleet(vehicles, claims, now, new Map([[shift.id, vehicleId]]));
      if (!allocation) return { status: 'vehicle-conflict', rollback: true };
      applyFleetPlan(allocation);
      clearAvailability.run(driver, end, start);
      return { shift };
    }),
    planFleet,
    planFleetParts,
    beginFleetSync: (ignored = null) => db.prepare('INSERT OR IGNORE INTO fleet_sync (id, ignored_shifts) VALUES (1, ?)').run(
      ignored === null ? null : JSON.stringify(ignored)),
    fleetSyncPending: () => Boolean(db.prepare('SELECT 1 FROM fleet_sync WHERE id = 1').get()),
    fleetSyncIgnored: () => {
      const value = db.prepare('SELECT ignored_shifts FROM fleet_sync WHERE id = 1').get()?.ignored_shifts;
      return value === null || value === undefined ? null : JSON.parse(value);
    },
    finishFleetSync: (plan) => write(() => {
      applyFleetPlan(plan);
      db.prepare('DELETE FROM fleet_sync WHERE id = 1').run();
    }),
    dayAvailability: (day) => new Map(savedAvailability.all(day).map(({ driver, mode, ranges }) =>
      [driver, { mode, ranges: JSON.parse(ranges) }])),
    replaceOwnerShift: (id, driver, start, end, now, vehicleId, vehicles, claims) => write(() => {
      const current = ownerShift.get(id);
      if (!current || current.startAt <= now) return { status: 'missing' };
      const migration = current.vehicleId === null && current.driver === driver
        && current.startAt === start && current.endAt === end;
      const problem = migration ? vehicleProblem(driver, start, end, vehicleId, id, true)
        : !vehicleId || unavailableVehicle.get(vehicleId) ? 'vehicle-unavailable'
          : driverConflict.get(driver, id, end, start) ? 'overlap' : null;
      if (problem) return { status: problem };
      const shift = updateOwnerShift.get(driver, start, end, vehicleId, id, now);
      if (!shift) return { status: 'missing' };
      if (!migration) {
        const allocation = planFleet(vehicles, claims, now, new Map([[id, vehicleId]]));
        if (!allocation) return { status: 'vehicle-conflict', rollback: true };
        applyFleetPlan(allocation);
      }
      if (shiftBookingWithoutCoverage.get(current.driver, current.startAt, current.endAt)) {
        return false;
      }
      clearAvailability.run(current.driver, current.endAt, current.startAt);
      clearAvailability.run(driver, end, start);
      return { shift };
    }),
    removeOwnerShift: (id, now) => write(() => {
      const current = ownerShift.get(id);
      if (!current || current.startAt <= now) return { status: 'missing' };
      const shift = removeShift.get(id, current.driver, now);
      if (!shift) return { status: 'booked' };
      clearAvailability.run(current.driver, current.endAt, current.startAt);
      removeOldDriverShiftNotifications.run(new Date(Date.parse(now) - 90 * 24 * 60 * 60 * 1000).toISOString());
      insertDriverShiftNotification.run(current.driver, JSON.stringify({ shift: current }), now);
      return { shift };
    }),
    close: () => db.close(),
  };
}
