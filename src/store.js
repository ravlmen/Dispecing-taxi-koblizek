import { DatabaseSync } from 'node:sqlite';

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
    CREATE INDEX IF NOT EXISTS bookings_pickup ON bookings (pickup_at, id);
  `);

  const book = db.prepare(`
    INSERT INTO bookings (customer, phone, pickup, destination, pickup_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?) RETURNING id
  `);
  const bookings = db.prepare(`
    SELECT id, customer, phone, pickup, destination, pickup_at AS pickupAt,
           created_at AS createdAt
    FROM bookings ORDER BY pickup_at, id
  `);
  const shifts = db.prepare(`
    SELECT id, start_at AS startAt, end_at AS endAt
    FROM shifts WHERE driver = ? ORDER BY start_at, id
  `);
  const addShift = db.prepare(`
    INSERT INTO shifts (driver, start_at, end_at)
    SELECT ?, ?, ?
    WHERE NOT EXISTS (
      SELECT 1 FROM shifts WHERE driver = ? AND start_at < ? AND end_at > ?
    )
    RETURNING id, start_at AS startAt, end_at AS endAt
  `);
  const removeShift = db.prepare('DELETE FROM shifts WHERE id = ? AND driver = ? AND start_at > ?');

  return {
    book: (data, now) => book.get(data.customer, data.phone, data.pickup, data.destination, data.pickupAt, now),
    bookings: () => bookings.all(),
    shifts: (driver) => shifts.all(driver),
    addShift: (driver, start, end) => addShift.get(driver, start, end, driver, end, start),
    removeShift: (id, driver, now) => removeShift.run(id, driver, now).changes === 1,
    close: () => db.close(),
  };
}
