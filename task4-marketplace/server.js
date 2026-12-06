// Task 4: Multi-Vendor E-Commerce Marketplace
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, addAuthRoutes, addUser, login, check } = require('./lib');

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'data.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'vendor', 'customer', 'delivery'))
  );
  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY, vendor_id INTEGER NOT NULL REFERENCES users(id),
    name TEXT NOT NULL, category TEXT NOT NULL,
    price REAL NOT NULL CHECK (price > 0),
    stock INTEGER NOT NULL CHECK (stock >= 0),
    discount INTEGER NOT NULL DEFAULT 0 CHECK (discount BETWEEN 0 AND 90)
  );
  CREATE TABLE IF NOT EXISTS orders (
    id INTEGER PRIMARY KEY, customer_id INTEGER NOT NULL REFERENCES users(id),
    vendor_id INTEGER NOT NULL REFERENCES users(id), partner_id INTEGER REFERENCES users(id),
    address TEXT NOT NULL, total REAL NOT NULL, commission REAL NOT NULL,
    payment TEXT NOT NULL CHECK (payment IN ('Cash on delivery', 'UPI (demo)', 'Card (demo)')),
    status TEXT NOT NULL DEFAULT 'Placed', created_on TEXT NOT NULL DEFAULT (date('now', 'localtime'))
  );
  CREATE TABLE IF NOT EXISTS order_items (
    order_id INTEGER NOT NULL REFERENCES orders(id), name TEXT NOT NULL,
    price REAL NOT NULL, quantity INTEGER NOT NULL
  );
`);

const COMMISSION = 0.1; // the marketplace keeps 10% of every order
const roundMoney = (n) => Math.round(n * 100) / 100;

function addProduct(vendorId, { name, category, price, stock }) {
  check(name && category, 'Name and category are required');
  check(Number.isInteger(Number(stock)), 'Stock must be a whole number');
  db.prepare('INSERT INTO products (vendor_id, name, category, price, stock) VALUES (?, ?, ?, ?, ?)')
    .run(vendorId, String(name), String(category), Number(price), Number(stock));
}

// Demo data, added only the first time
if (!db.prepare('SELECT 1 FROM users').get()) {
  addUser(db, 'Admin', 'admin@market.com', 'admin123', 'admin');
  const gadgets = addUser(db, 'Gadget World', 'gadgets@market.com', 'vendor123', 'vendor');
  const home = addUser(db, 'Home Needs', 'home@market.com', 'vendor123', 'vendor');
  addUser(db, 'Anitha', 'anitha@market.com', 'customer123', 'customer');
  addUser(db, 'Suresh Delivery', 'delivery@market.com', 'delivery123', 'delivery');
  [
    [gadgets, 'Wireless Mouse', 'Electronics', 499, 25], [gadgets, 'Bluetooth Speaker', 'Electronics', 1299, 10],
    [gadgets, 'Table Lamp', 'Home', 799, 8], [home, 'LED Study Lamp', 'Home', 699, 15],
    [home, 'Water Bottle', 'Kitchen', 249, 40], [home, 'Cotton Bedsheet', 'Home', 899, 12],
  ].forEach(([vendor, name, category, price, stock]) => addProduct(vendor, { name, category, price, stock }));
}

const { route, server } = createApp(path.join(__dirname, 'public'));
addAuthRoutes(route, db);

const CUSTOMER = ['customer'];
const VENDOR = ['vendor'];
const ADMIN = ['admin'];
const DELIVERY = ['delivery'];

// Admin and delivery accounts cannot be created from the website
route('POST', '/api/register', null, ({ req, res, body }) => {
  check(['customer', 'vendor'].includes(body.role), 'Choose a role');
  const id = addUser(db, body.name, body.email, body.password, body.role);
  return login(req, res, db.prepare('SELECT * FROM users WHERE id = ?').get(id));
});

// ---------- Products ----------
route('GET', '/api/products', null, ({ query }) => {
  const search = `%${query.search || ''}%`;
  return db.prepare(`SELECT p.*, u.name AS seller FROM products p JOIN users u ON u.id = p.vendor_id
                     WHERE p.name LIKE ? OR p.category LIKE ? OR u.name LIKE ?
                     ORDER BY p.category, p.name`).all(search, search, search);
});

route('GET', '/api/my-products', VENDOR, ({ user }) =>
  db.prepare('SELECT * FROM products WHERE vendor_id = ? ORDER BY name').all(user.id)
);
route('POST', '/api/products', VENDOR, ({ user, body }) => addProduct(user.id, body));

// Update stock and discount (promotion). A vendor can only change their own products.
route('POST', '/api/products/:id', VENDOR, ({ user, params, body }) => {
  const stock = Number(body.stock);
  const discount = Number(body.discount);
  check(Number.isInteger(stock) && Number.isInteger(discount), 'Use whole numbers');
  const result = db.prepare('UPDATE products SET stock = ?, discount = ? WHERE id = ? AND vendor_id = ?')
    .run(stock, discount, params.id, user.id);
  check(result.changes, 'Product not found', 404);
});

// ---------- Checkout ----------
// One cart can have items from many sellers, so we make one order per seller
route('POST', '/api/checkout', CUSTOMER, ({ user, body }) => {
  const address = String(body.address || '').trim();
  check(address, 'Enter a delivery address');
  check(Array.isArray(body.items) && body.items.length > 0, 'Your cart is empty');

  db.exec('BEGIN');
  try {
    const bySeller = new Map();
    for (const line of body.items) {
      const product = db.prepare('SELECT * FROM products WHERE id = ?').get(Number(line?.id));
      const quantity = Number(line?.quantity);
      check(product, 'Product not found');
      check(Number.isInteger(quantity) && quantity >= 1, 'Invalid quantity');

      // reduce stock only if enough is left
      const updated = db.prepare('UPDATE products SET stock = stock - ? WHERE id = ? AND stock >= ?')
        .run(quantity, product.id, quantity);
      check(updated.changes, `Not enough stock for ${product.name}`);

      const price = roundMoney(product.price * (1 - product.discount / 100));
      if (!bySeller.has(product.vendor_id)) bySeller.set(product.vendor_id, []);
      bySeller.get(product.vendor_id).push({ name: product.name, price, quantity });
    }

    for (const [vendorId, lines] of bySeller) {
      const total = roundMoney(lines.reduce((sum, l) => sum + l.price * l.quantity, 0));
      const order = db.prepare(`INSERT INTO orders (customer_id, vendor_id, address, total, commission, payment)
                                VALUES (?, ?, ?, ?, ?, ?)`)
        .run(user.id, vendorId, address, total, roundMoney(total * COMMISSION), String(body.payment));
      lines.forEach((l) => db.prepare('INSERT INTO order_items VALUES (?, ?, ?, ?)')
        .run(order.lastInsertRowid, l.name, l.price, l.quantity));
    }
    db.exec('COMMIT');
    return { orders: bySeller.size };
  } catch (err) {
    db.exec('ROLLBACK'); // stock goes back if anything fails
    throw err;
  }
});

// ---------- Orders and delivery ----------
// Each role sees only the orders that belong to them
route('GET', '/api/orders', ['admin', 'vendor', 'customer', 'delivery'], ({ user }) => {
  const filters = {
    admin: ['1 = 1', []],
    vendor: ['o.vendor_id = ?', [user.id]],
    customer: ['o.customer_id = ?', [user.id]],
    delivery: ["(o.partner_id = ? OR (o.partner_id IS NULL AND o.status = 'Packed'))", [user.id]],
  };
  const [where, values] = filters[user.role];
  const orders = db.prepare(`SELECT o.*, c.name AS customer, v.name AS seller FROM orders o
                             JOIN users c ON c.id = o.customer_id JOIN users v ON v.id = o.vendor_id
                             WHERE ${where} ORDER BY o.id DESC`).all(...values);
  const items = db.prepare('SELECT name, quantity FROM order_items WHERE order_id = ?');
  return orders.map((o) => ({ ...o, items: items.all(o.id) }));
});

// Order flow: Placed -> Packed (vendor) -> Out for delivery -> Delivered (delivery partner)
route('POST', '/api/orders/:id/pack', VENDOR, ({ user, params }) => {
  const result = db.prepare("UPDATE orders SET status = 'Packed' WHERE id = ? AND vendor_id = ? AND status = 'Placed'")
    .run(params.id, user.id);
  check(result.changes, 'This order cannot be packed');
});

route('POST', '/api/orders/:id/pickup', DELIVERY, ({ user, params }) => {
  const result = db.prepare(`UPDATE orders SET status = 'Out for delivery', partner_id = ?
                             WHERE id = ? AND status = 'Packed' AND partner_id IS NULL`).run(user.id, params.id);
  check(result.changes, 'This order is not available');
});

route('POST', '/api/orders/:id/deliver', DELIVERY, ({ user, params }) => {
  const result = db.prepare(`UPDATE orders SET status = 'Delivered'
                             WHERE id = ? AND partner_id = ? AND status = 'Out for delivery'`).run(params.id, user.id);
  check(result.changes, 'This order cannot be delivered');
});

// ---------- Reports ----------
route('GET', '/api/revenue', VENDOR, ({ user }) =>
  db.prepare(`SELECT COUNT(*) AS orders, COALESCE(SUM(total), 0) AS sales,
              COALESCE(SUM(commission), 0) AS commission FROM orders WHERE vendor_id = ?`).get(user.id)
);

route('GET', '/api/report', ADMIN, () =>
  db.prepare(`SELECT u.name AS seller, COUNT(o.id) AS orders, COALESCE(SUM(o.total), 0) AS sales,
              COALESCE(SUM(o.commission), 0) AS commission
              FROM users u LEFT JOIN orders o ON o.vendor_id = u.id
              WHERE u.role = 'vendor' GROUP BY u.id ORDER BY sales DESC`).all()
);

const PORT = process.env.PORT || 3004;
server.listen(PORT, () => console.log(`Multi-Vendor Marketplace: http://localhost:${PORT}`));
