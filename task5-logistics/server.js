// Task 5: Logistics and Fleet Management Platform
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { createApp, addAuthRoutes, addUser, check } = require('./lib');

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'data.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'driver'))
  );
  CREATE TABLE IF NOT EXISTS warehouses (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, city TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS vehicles (
    id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, type TEXT NOT NULL,
    capacity REAL NOT NULL CHECK (capacity > 0)
  );
  CREATE TABLE IF NOT EXISTS shipments (
    id INTEGER PRIMARY KEY, code TEXT NOT NULL UNIQUE, customer TEXT NOT NULL,
    destination TEXT NOT NULL, weight REAL NOT NULL CHECK (weight > 0),
    warehouse_id INTEGER NOT NULL REFERENCES warehouses(id),
    driver_id INTEGER REFERENCES users(id), vehicle_id INTEGER REFERENCES vehicles(id),
    status TEXT NOT NULL DEFAULT 'Created'
  );
  CREATE TABLE IF NOT EXISTS updates (
    id INTEGER PRIMARY KEY, shipment_id INTEGER NOT NULL REFERENCES shipments(id),
    status TEXT NOT NULL, location TEXT NOT NULL,
    time TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
`);

// What can come after each status
const NEXT = { Assigned: 'Picked up', 'Picked up': 'In transit', 'In transit': 'Delivered' };

function addUpdate(shipmentId, status, location) {
  db.prepare('INSERT INTO updates (shipment_id, status, location) VALUES (?, ?, ?)').run(shipmentId, status, location);
}

function createShipment({ customer, destination, weight, warehouse_id }) {
  check(customer && destination, 'Customer and destination are required');
  const warehouse = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(Number(warehouse_id));
  check(warehouse, 'Choose a warehouse');
  // random tracking code, so other people cannot guess it
  const code = 'FF' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const result = db.prepare('INSERT INTO shipments (code, customer, destination, weight, warehouse_id) VALUES (?, ?, ?, ?, ?)')
    .run(code, String(customer), String(destination), Number(weight), warehouse.id);
  addUpdate(result.lastInsertRowid, 'Created', `${warehouse.name}, ${warehouse.city}`);
  return { code };
}

// Demo data, added only the first time
if (!db.prepare('SELECT 1 FROM users').get()) {
  addUser(db, 'Admin', 'admin@fleet.com', 'admin123', 'admin');
  addUser(db, 'Mani Driver', 'mani@fleet.com', 'driver123', 'driver');
  addUser(db, 'Ramesh Driver', 'ramesh@fleet.com', 'driver123', 'driver');
  db.exec(`
    INSERT INTO warehouses (name, city) VALUES ('North Hub', 'Chennai'), ('West Hub', 'Coimbatore');
    INSERT INTO vehicles (number, type, capacity) VALUES ('DEMO-VAN-1', 'Van', 500), ('DEMO-TRUCK-1', 'Truck', 3000);
  `);
  createShipment({ customer: 'Demo Stores', destination: 'Madurai', weight: 120, warehouse_id: 1 });
  createShipment({ customer: 'Sample Traders', destination: 'Salem', weight: 800, warehouse_id: 2 });
}

const { route, server } = createApp(path.join(__dirname, 'public'));
addAuthRoutes(route, db);

const ADMIN = ['admin'];
const DRIVER = ['driver'];

const SHIPMENTS = `
  SELECT s.*, w.name AS warehouse, w.city, u.name AS driver, v.number AS vehicle,
    (SELECT location FROM updates WHERE shipment_id = s.id ORDER BY id DESC LIMIT 1) AS location
  FROM shipments s JOIN warehouses w ON w.id = s.warehouse_id
  LEFT JOIN users u ON u.id = s.driver_id LEFT JOIN vehicles v ON v.id = s.vehicle_id`;

// ---------- Customer tracking (no login needed) ----------
route('GET', '/api/track', null, ({ query }) => {
  const shipment = db.prepare(SHIPMENTS + ' WHERE s.code = ?').get(String(query.code || '').trim().toUpperCase());
  check(shipment, 'No shipment found with this tracking code', 404);
  return {
    code: shipment.code,
    status: shipment.status,
    from: shipment.city,
    destination: shipment.destination,
    history: db.prepare('SELECT status, location, time FROM updates WHERE shipment_id = ? ORDER BY id').all(shipment.id),
  };
});

// ---------- Admin ----------
route('GET', '/api/shipments', ['admin', 'driver'], ({ user }) =>
  user.role === 'driver'
    ? db.prepare(SHIPMENTS + ' WHERE s.driver_id = ? ORDER BY s.id DESC').all(user.id)
    : db.prepare(SHIPMENTS + ' ORDER BY s.id DESC').all()
);
route('POST', '/api/shipments', ADMIN, ({ body }) => createShipment(body));

route('GET', '/api/drivers', ADMIN, () => db.prepare("SELECT id, name, email FROM users WHERE role = 'driver'").all());
route('POST', '/api/drivers', ADMIN, ({ body }) => ({ id: addUser(db, body.name, body.email, body.password, 'driver') }));

route('GET', '/api/vehicles', ADMIN, () => db.prepare('SELECT * FROM vehicles ORDER BY number').all());
route('POST', '/api/vehicles', ADMIN, ({ body }) => {
  check(body.number && body.type, 'Number and type are required');
  db.prepare('INSERT INTO vehicles (number, type, capacity) VALUES (?, ?, ?)')
    .run(String(body.number), String(body.type), Number(body.capacity));
});

route('GET', '/api/warehouses', ADMIN, () =>
  db.prepare(`SELECT w.*, COUNT(s.id) AS waiting FROM warehouses w
              LEFT JOIN shipments s ON s.warehouse_id = w.id AND s.status IN ('Created', 'Assigned')
              GROUP BY w.id ORDER BY w.name`).all()
);
route('POST', '/api/warehouses', ADMIN, ({ body }) => {
  check(body.name && body.city, 'Name and city are required');
  db.prepare('INSERT INTO warehouses (name, city) VALUES (?, ?)').run(String(body.name), String(body.city));
});

route('POST', '/api/shipments/:id/assign', ADMIN, ({ params, body }) => {
  const shipment = db.prepare('SELECT * FROM shipments WHERE id = ?').get(params.id);
  check(shipment, 'Shipment not found', 404);
  check(shipment.status === 'Created', 'Shipment is already assigned');

  const driver = db.prepare("SELECT id, name FROM users WHERE id = ? AND role = 'driver'").get(Number(body.driver_id));
  const vehicle = db.prepare('SELECT * FROM vehicles WHERE id = ?').get(Number(body.vehicle_id));
  check(driver && vehicle, 'Choose a driver and a vehicle');

  // a driver uses one vehicle at a time, and a vehicle has one driver at a time
  const clash = db.prepare(`SELECT 1 FROM shipments WHERE status NOT IN ('Created', 'Delivered')
                            AND ((driver_id = ? AND vehicle_id != ?) OR (vehicle_id = ? AND driver_id != ?))`)
    .get(driver.id, vehicle.id, vehicle.id, driver.id);
  check(!clash, 'That driver or vehicle is busy with another trip');

  const load = db.prepare(`SELECT COALESCE(SUM(weight), 0) AS total FROM shipments
                           WHERE vehicle_id = ? AND status != 'Delivered'`).get(vehicle.id).total;
  check(load + shipment.weight <= vehicle.capacity, 'Too heavy for this vehicle');

  db.prepare("UPDATE shipments SET driver_id = ?, vehicle_id = ?, status = 'Assigned' WHERE id = ?")
    .run(driver.id, vehicle.id, shipment.id);
  addUpdate(shipment.id, 'Assigned', 'Waiting at warehouse');
});

route('GET', '/api/analytics', ADMIN, () => ({
  byStatus: db.prepare('SELECT status, COUNT(*) AS count FROM shipments GROUP BY status').all(),
  drivers: db.prepare(`SELECT u.name, COUNT(s.id) AS total,
                       COALESCE(SUM(s.status = 'Delivered'), 0) AS delivered
                       FROM users u LEFT JOIN shipments s ON s.driver_id = u.id
                       WHERE u.role = 'driver' GROUP BY u.id ORDER BY delivered DESC`).all(),
}));

// ---------- Driver ----------
// "next" moves the status forward, otherwise only the location is updated
route('POST', '/api/shipments/:id/update', DRIVER, ({ user, params, body }) => {
  const shipment = db.prepare('SELECT * FROM shipments WHERE id = ? AND driver_id = ?').get(params.id, user.id);
  check(shipment, 'Shipment not found', 404);
  check(shipment.status !== 'Delivered', 'This shipment is already delivered');
  const location = String(body.location || '').trim().slice(0, 100);
  check(location, 'Enter your current location');

  const status = body.next ? NEXT[shipment.status] : shipment.status;
  db.prepare('UPDATE shipments SET status = ? WHERE id = ?').run(status, shipment.id);
  addUpdate(shipment.id, status, location);
  return { status };
});

const PORT = process.env.PORT || 3005;
server.listen(PORT, () => console.log(`Logistics and Fleet Platform: http://localhost:${PORT}`));
