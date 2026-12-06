// Task 2: Restaurant Ordering Platform
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, addAuthRoutes, addUser, login, check } = require('./lib');

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'data.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'kitchen', 'customer'))
  );
  CREATE TABLE IF NOT EXISTS menu (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, category TEXT NOT NULL,
    price REAL NOT NULL CHECK (price > 0), available INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
    total REAL NOT NULL, payment TEXT NOT NULL CHECK (payment IN ('Cash', 'UPI (demo)', 'Card (demo)')),
    status TEXT NOT NULL DEFAULT 'Placed', created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS order_items (
    order_id INTEGER NOT NULL REFERENCES orders(id), name TEXT NOT NULL,
    price REAL NOT NULL, quantity INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS reservations (
    id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id),
    date TEXT NOT NULL, time TEXT NOT NULL, guests INTEGER NOT NULL, table_no INTEGER NOT NULL,
    UNIQUE (date, time, table_no)
  );
`);

// table number -> number of seats
const TABLES = { 1: 2, 2: 2, 3: 4, 4: 4, 5: 6, 6: 8 };
const SLOTS = ['12:00', '13:00', '14:00', '19:00', '20:00', '21:00'];
const STATUSES = ['Placed', 'Preparing', 'Ready', 'Completed'];

// Demo data, added only the first time
if (!db.prepare('SELECT 1 FROM users').get()) {
  addUser(db, 'Admin', 'admin@dine.com', 'admin123', 'admin');
  addUser(db, 'Chef Ravi', 'kitchen@dine.com', 'kitchen123', 'kitchen');
  addUser(db, 'Priya', 'priya@dine.com', 'customer123', 'customer');
  const insert = db.prepare('INSERT INTO menu (name, category, price) VALUES (?, ?, ?)');
  [
    ['Masala Dosa', 'Breakfast', 70], ['Idli (3 pcs)', 'Breakfast', 45],
    ['Veg Biryani', 'Main course', 140], ['Chicken Biryani', 'Main course', 190],
    ['Paneer Butter Masala', 'Main course', 170], ['Butter Naan', 'Main course', 40],
    ['Filter Coffee', 'Drinks', 30], ['Gulab Jamun', 'Dessert', 60],
  ].forEach((item) => insert.run(...item));
}

const { route, server } = createApp(path.join(__dirname, 'public'));
addAuthRoutes(route, db);

const ALL = ['admin', 'kitchen', 'customer'];
const CUSTOMER = ['customer'];

route('POST', '/api/register', null, ({ req, res, body }) => {
  const id = addUser(db, body.name, body.email, body.password, 'customer');
  return login(req, res, db.prepare('SELECT * FROM users WHERE id = ?').get(id));
});

// ---------- Menu ----------
route('GET', '/api/menu', null, () => db.prepare('SELECT * FROM menu ORDER BY category, name').all());

route('POST', '/api/menu', ['admin'], ({ body }) => {
  check(body.name && body.category, 'Name and category are required');
  db.prepare('INSERT INTO menu (name, category, price) VALUES (?, ?, ?)')
    .run(String(body.name), String(body.category), Number(body.price));
});

route('POST', '/api/menu/:id/toggle', ['admin'], ({ params }) => {
  check(db.prepare('UPDATE menu SET available = 1 - available WHERE id = ?').run(params.id).changes, 'Item not found', 404);
});

// ---------- Orders ----------
route('POST', '/api/orders', CUSTOMER, ({ user, body }) => {
  check(Array.isArray(body.items) && body.items.length > 0, 'Your cart is empty');

  // Prices are always read from the database, never trusted from the browser
  const lines = body.items.map((line) => {
    const item = db.prepare('SELECT * FROM menu WHERE id = ? AND available = 1').get(Number(line?.id));
    check(item, 'An item in your cart is not available');
    const quantity = Number(line.quantity);
    check(Number.isInteger(quantity) && quantity >= 1 && quantity <= 20, 'Quantity must be 1 to 20');
    return { name: item.name, price: item.price, quantity };
  });
  const total = lines.reduce((sum, l) => sum + l.price * l.quantity, 0);

  db.exec('BEGIN');
  try {
    const order = db.prepare('INSERT INTO orders (user_id, total, payment) VALUES (?, ?, ?)')
      .run(user.id, total, String(body.payment));
    const insert = db.prepare('INSERT INTO order_items VALUES (?, ?, ?, ?)');
    lines.forEach((l) => insert.run(order.lastInsertRowid, l.name, l.price, l.quantity));
    db.exec('COMMIT');
    return { id: Number(order.lastInsertRowid), total };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

// Customers see their own orders, staff see every order
route('GET', '/api/orders', ALL, ({ user }) => {
  const sql = 'SELECT o.*, u.name AS customer FROM orders o JOIN users u ON u.id = o.user_id';
  const orders = user.role === 'customer'
    ? db.prepare(sql + ' WHERE o.user_id = ? ORDER BY o.id DESC').all(user.id)
    : db.prepare(sql + ' ORDER BY o.id DESC').all();
  const items = db.prepare('SELECT name, quantity FROM order_items WHERE order_id = ?');
  return orders.map((o) => ({ ...o, items: items.all(o.id) }));
});

// Moves an order to the next step: Placed -> Preparing -> Ready -> Completed
route('POST', '/api/orders/:id/next', ['admin', 'kitchen'], ({ params }) => {
  const order = db.prepare('SELECT status FROM orders WHERE id = ?').get(params.id);
  check(order, 'Order not found', 404);
  const next = STATUSES[STATUSES.indexOf(order.status) + 1];
  check(next, 'Order is already completed');
  db.prepare('UPDATE orders SET status = ? WHERE id = ?').run(next, params.id);
  return { status: next };
});

// ---------- Table reservations ----------
route('GET', '/api/slots', null, () => SLOTS);

route('POST', '/api/reservations', CUSTOMER, ({ user, body }) => {
  const date = String(body.date);
  const time = String(body.time);
  const guests = Number(body.guests);
  check(/^\d{4}-\d{2}-\d{2}$/.test(date), 'Pick a date');
  check(SLOTS.includes(time), 'Pick a valid time');
  check(new Date(`${date}T${time}`) > new Date(), 'Pick a future date and time');
  check(Number.isInteger(guests) && guests >= 1 && guests <= 8, 'Guests must be 1 to 8');

  // give the smallest free table that fits everyone
  const taken = db.prepare('SELECT table_no FROM reservations WHERE date = ? AND time = ?').all(date, time).map((r) => r.table_no);
  const free = Object.keys(TABLES).map(Number).find((t) => TABLES[t] >= guests && !taken.includes(t));
  check(free, 'No table is free for that time');

  db.prepare('INSERT INTO reservations (user_id, date, time, guests, table_no) VALUES (?, ?, ?, ?, ?)')
    .run(user.id, date, time, guests, free);
  return { table_no: free };
});

route('GET', '/api/reservations', ALL, ({ user }) => {
  const sql = 'SELECT r.*, u.name AS customer FROM reservations r JOIN users u ON u.id = r.user_id';
  return user.role === 'customer'
    ? db.prepare(sql + ' WHERE r.user_id = ? ORDER BY date, time').all(user.id)
    : db.prepare(sql + ' ORDER BY date, time').all();
});

route('DELETE', '/api/reservations/:id', ['admin', 'customer'], ({ params, user }) => {
  const row = db.prepare('SELECT user_id FROM reservations WHERE id = ?').get(params.id);
  check(row && (user.role === 'admin' || row.user_id === user.id), 'Reservation not found', 404);
  db.prepare('DELETE FROM reservations WHERE id = ?').run(params.id);
});

const PORT = process.env.PORT || 3002;
server.listen(PORT, () => console.log(`Restaurant Ordering Platform: http://localhost:${PORT}`));
