const content = $('#content');
const cart = {}; // product id -> { name, price, quantity }
const compare = new Map(); // product id -> product
const ICONS = { Electronics: '🎧', Home: '🛋️', Kitchen: '🍶' };
let me = null;

const money = (n) => '₹' + Number(n.toFixed(2));
const finalPrice = (p) => Math.round(p.price * (100 - p.discount)) / 100;

// ---------- Shop ----------
async function shopTab() {
  const canBuy = !me || me.role === 'customer';
  content.innerHTML = `
    <div class="card">
      <form id="searchForm">
        <input name="search" placeholder="Search product, category or seller">
        <button>Search</button>
      </form>
    </div>
    <div id="compare"></div>
    <div class="grid" id="products"></div>
    ${canBuy ? '<div class="card" id="cart"></div>' : ''}`;

  const load = async (search = '') => {
    const products = await api('/api/products?search=' + encodeURIComponent(search));
    $('#products').innerHTML = products.length === 0 ? '<p class="muted">No products found.</p>' : products.map((p) => `
      <div class="card">
        <span class="emoji">${ICONS[p.category] || '🛍️'}</span>
        <h3>${esc(p.name)}</h3>
        <p class="muted">${esc(p.category)} - sold by ${esc(p.seller)}</p>
        <p class="big">${money(finalPrice(p))}</p>
        <p class="muted">${p.discount ? `<s>${money(p.price)}</s> ${p.discount}% off` : ''}</p>
        <p>${p.stock > 0 ? p.stock + ' in stock' : 'Out of stock'}</p>
        ${canBuy && p.stock > 0 ? `<button data-add="${p.id}">Add to cart</button>` : ''}
        <button data-compare="${p.id}">Compare</button>
      </div>`).join('');

    const find = (id) => products.find((p) => p.id === Number(id));
    document.querySelectorAll('[data-add]').forEach((b) => {
      b.onclick = () => {
        const p = find(b.dataset.add);
        cart[p.id] ??= { name: p.name, price: finalPrice(p), quantity: 0 };
        if (cart[p.id].quantity >= p.stock) return showMessage('No more stock', true);
        cart[p.id].quantity++;
        drawCart();
        showMessage('Added to cart');
      };
    });
    document.querySelectorAll('[data-compare]').forEach((b) => {
      b.onclick = () => {
        const p = find(b.dataset.compare);
        if (!compare.has(p.id) && compare.size === 3) return showMessage('Compare up to 3 products', true);
        compare.set(p.id, p);
        drawCompare();
      };
    });
  };

  onSubmit('#searchForm', (data) => load(data.search));
  await load();
  drawCompare();
  if (canBuy) drawCart();
}

function drawCompare() {
  const list = [...compare.values()];
  $('#compare').innerHTML = list.length === 0 ? '' : `
    <div class="card"><h3>Compare products</h3>
      ${table(['Product', 'Seller', 'Category', 'Price', 'Discount', 'Stock'], list.map((p) => [
        esc(p.name), esc(p.seller), esc(p.category), money(finalPrice(p)), p.discount + '%', p.stock,
      ]))}
      <button id="clearCompare">Clear</button>
    </div>`;
  if (list.length) {
    $('#clearCompare').onclick = () => {
      compare.clear();
      drawCompare();
    };
  }
}

function drawCart() {
  const lines = Object.entries(cart);
  const total = lines.reduce((sum, [, l]) => sum + l.price * l.quantity, 0);
  $('#cart').innerHTML = `
    <h3>Your cart</h3>
    ${table(['Item', 'Qty', 'Price', ''], lines.map(([id, l]) => [
      esc(l.name), l.quantity, money(l.price * l.quantity), `<button class="danger" data-remove="${id}">Remove</button>`,
    ]))}
    ${lines.length === 0 ? '' : `<p><b>Total: ${money(total)}</b></p>
      <form id="checkoutForm">
        <input name="address" placeholder="Delivery address" required>
        <select name="payment"><option>Cash on delivery</option><option>UPI (demo)</option><option>Card (demo)</option></select>
        <button>Place order</button>
      </form>`}`;

  document.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = () => {
      delete cart[b.dataset.remove];
      drawCart();
    };
  });
  if (lines.length === 0) return;

  onSubmit('#checkoutForm', async (data) => {
    if (!me) throw new Error('Please log in to place an order');
    const items = Object.entries(cart).map(([id, l]) => ({ id: Number(id), quantity: l.quantity }));
    await api('/api/checkout', 'POST', { ...data, items });
    Object.keys(cart).forEach((id) => delete cart[id]);
    await shopTab();
    showMessage('Order placed! Track it in My orders');
  });
}

// ---------- Orders (used by all roles) ----------
function actionButton(order) {
  if (me.role === 'vendor' && order.status === 'Placed') return ['pack', 'Mark packed'];
  if (me.role === 'delivery' && order.status === 'Packed') return ['pickup', 'Pick up'];
  if (me.role === 'delivery' && order.status === 'Out for delivery') return ['deliver', 'Mark delivered'];
  return null;
}

async function ordersTab() {
  const orders = await api('/api/orders');
  content.innerHTML = `
    <div class="card"><h3>Orders</h3>
      <button id="refresh">Refresh</button>
      ${table(['Order', 'Seller', 'Customer', 'Address', 'Items', 'Total', 'Status'], orders.map((o) => {
        const action = actionButton(o);
        return [
          '#' + o.id, esc(o.seller), esc(o.customer), esc(o.address),
          o.items.map((i) => `${i.quantity} x ${esc(i.name)}`).join('<br>'),
          `${money(o.total)}<br><span class="muted">${esc(o.payment)}</span>`,
          `<b>${o.status}</b> ${action ? `<button data-id="${o.id}" data-action="${action[0]}">${action[1]}</button>` : ''}`,
        ];
      }))}
    </div>`;
  $('#refresh').onclick = () => run(ordersTab);
  content.querySelectorAll('[data-action]').forEach((b) => {
    b.onclick = () => run(async () => {
      await api(`/api/orders/${b.dataset.id}/${b.dataset.action}`, 'POST');
      await ordersTab();
    }, 'Order updated');
  });
}

// ---------- Vendor ----------
async function dashboardTab() {
  const [r, products] = await Promise.all([api('/api/revenue'), api('/api/my-products')]);
  content.innerHTML = `
    <div class="grid">
      <div class="card"><div class="big">${r.orders}</div>Orders</div>
      <div class="card"><div class="big">${money(r.sales)}</div>Sales</div>
      <div class="card"><div class="big">${money(r.sales - r.commission)}</div>Earnings after 10% commission</div>
    </div>
    <div class="card"><h3>Add product</h3>
      <form id="productForm">
        <input name="name" placeholder="Product name" required>
        <input name="category" placeholder="Category" required>
        <input name="price" type="number" min="1" placeholder="Price" required>
        <input name="stock" type="number" min="0" placeholder="Stock" required>
        <button>Add</button>
      </form></div>
    <div class="card"><h3>Inventory and promotions</h3>
      ${table(['Product', 'Price', 'Stock', 'Discount %', ''], products.map((p) => [
        esc(p.name), money(p.price),
        `<input type="number" min="0" id="stock${p.id}" value="${p.stock}">`,
        `<input type="number" min="0" max="90" id="discount${p.id}" value="${p.discount}">`,
        `<button data-save="${p.id}">Save</button>`,
      ]))}
    </div>`;
  onSubmit('#productForm', async (data) => {
    await api('/api/products', 'POST', data);
    await dashboardTab();
  }, 'Product added');
  content.querySelectorAll('[data-save]').forEach((b) => {
    b.onclick = () => run(async () => {
      const id = b.dataset.save;
      await api('/api/products/' + id, 'POST', { stock: $('#stock' + id).value, discount: $('#discount' + id).value });
      await dashboardTab();
    }, 'Saved');
  });
}

// ---------- Admin ----------
async function reportTab() {
  const rows = await api('/api/report');
  content.innerHTML = `
    <div class="card"><h3>Seller report</h3>
      ${table(['Seller', 'Orders', 'Sales', 'Marketplace commission'], rows.map((r) => [
        esc(r.seller), r.orders, money(r.sales), money(r.commission),
      ]))}
    </div>`;
}

// ---------- Login ----------
function loginTab() {
  content.innerHTML = authPage('Welcome to MarketHub', 'Many sellers, one happy shopping place.', `
    <h2>Login</h2>
    <form id="loginForm">
      <input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" placeholder="Password" required>
      <button>Login</button>
    </form>
    <p class="muted">Demo: anitha@market.com / customer123<br>gadgets@market.com / vendor123<br>
    delivery@market.com / delivery123<br>admin@market.com / admin123</p>
    <details>
      <summary>New here? Create an account</summary>
      <form id="registerForm">
        <input name="name" placeholder="Name or shop name" required>
        <input name="email" type="email" placeholder="Email" required>
        <input name="password" type="password" placeholder="Password" minlength="6" required>
        <select name="role">
          <option value="customer">I want to shop</option>
          <option value="vendor">I want to sell</option>
        </select>
        <button>Register</button>
      </form>
    </details>`);
  const submit = (url) => async (data) => {
    await api(url, 'POST', data);
    location.reload();
  };
  onSubmit('#loginForm', submit('/api/login'));
  onSubmit('#registerForm', submit('/api/register'));
}

async function start() {
  me = (await api('/api/me')).user;
  showUser(me);
  if (!me) return showTabs({ 'Login / Register': loginTab, Shop: shopTab });
  showBanner(`Hello, ${me.name}!`, 'Everything you need from many sellers.');
  if (me.role === 'customer') return showTabs({ Shop: shopTab, 'My orders': ordersTab });
  if (me.role === 'vendor') return showTabs({ Dashboard: dashboardTab, Orders: ordersTab });
  if (me.role === 'delivery') return showTabs({ Deliveries: ordersTab });
  showTabs({ Report: reportTab, Orders: ordersTab, Products: shopTab });
}

run(start);
