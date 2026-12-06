const content = $('#content');
const cart = {}; // menu id -> { name, price, quantity }
let me = null;
const ICONS = { Breakfast: '🥞', 'Main course': '🍛', Drinks: '☕', Dessert: '🍨' };

async function menuTab() {
  const menu = await api('/api/menu');
  const isAdmin = me?.role === 'admin';
  const visible = isAdmin ? menu : menu.filter((m) => m.available);

  content.innerHTML = `
    ${isAdmin ? `<div class="card"><h3>Add menu item</h3>
      <form id="itemForm">
        <input name="name" placeholder="Dish name" required>
        <input name="category" placeholder="Category" required>
        <input name="price" type="number" min="1" placeholder="Price" required>
        <button>Add</button>
      </form></div>` : ''}
    <div class="grid">
      ${visible.map((m) => `
        <div class="card">
          <span class="emoji">${ICONS[m.category] || '🍽️'}</span>
          <h3>${esc(m.name)}</h3>
          <p class="muted">${esc(m.category)}</p>
          <p class="big">₹${m.price}</p>
          ${isAdmin
            ? `<button data-toggle="${m.id}" class="${m.available ? 'danger' : ''}">${m.available ? 'Mark sold out' : 'Mark available'}</button>`
            : `<button data-add="${m.id}">Add to cart</button>`}
        </div>`).join('')}
    </div>
    ${isAdmin ? '' : '<div class="card" id="cart"></div>'}`;

  if (isAdmin) {
    onSubmit('#itemForm', async (data) => {
      await api('/api/menu', 'POST', data);
      await menuTab();
    }, 'Item added');
    content.querySelectorAll('[data-toggle]').forEach((b) => {
      b.onclick = () => run(async () => {
        await api(`/api/menu/${b.dataset.toggle}/toggle`, 'POST');
        await menuTab();
      });
    });
    return;
  }

  content.querySelectorAll('[data-add]').forEach((b) => {
    b.onclick = () => {
      const item = menu.find((m) => m.id === Number(b.dataset.add));
      cart[item.id] ??= { name: item.name, price: item.price, quantity: 0 };
      if (cart[item.id].quantity < 20) cart[item.id].quantity++;
      drawCart();
    };
  });
  drawCart();
}

function drawCart() {
  const lines = Object.entries(cart);
  const total = lines.reduce((sum, [, l]) => sum + l.price * l.quantity, 0);
  $('#cart').innerHTML = `
    <h3>Your cart</h3>
    ${table(['Item', 'Qty', 'Price', ''], lines.map(([id, l]) => [
      esc(l.name), l.quantity, '₹' + l.price * l.quantity, `<button class="danger" data-remove="${id}">Remove</button>`,
    ]))}
    ${lines.length === 0 ? '' : `<p><b>Total: ₹${total}</b></p>
      <select id="payment"><option>Cash</option><option>UPI (demo)</option><option>Card (demo)</option></select>
      <button id="order">Place order</button>`}`;

  document.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = () => {
      delete cart[b.dataset.remove];
      drawCart();
    };
  });
  if (lines.length === 0) return;

  $('#order').onclick = () => {
    if (!me) return showMessage('Please log in to place an order', true);
    run(async () => {
      const items = Object.entries(cart).map(([id, l]) => ({ id: Number(id), quantity: l.quantity }));
      await api('/api/orders', 'POST', { items, payment: $('#payment').value });
      Object.keys(cart).forEach((id) => delete cart[id]);
      drawCart();
    }, 'Order placed! Track it in My orders');
  };
}

// Used for "My orders" (customer) and the kitchen dashboard (staff)
async function ordersTab() {
  const orders = await api('/api/orders');
  const isStaff = me.role !== 'customer';
  content.innerHTML = `
    <div class="card">
      <h3>${isStaff ? 'Kitchen dashboard' : 'My orders'}</h3>
      <button id="refresh">Refresh</button>
      ${table(['Order', 'Customer', 'Items', 'Total', 'Payment', 'Status'], orders.map((o) => [
        '#' + o.id, esc(o.customer),
        o.items.map((i) => `${i.quantity} x ${esc(i.name)}`).join('<br>'),
        '₹' + o.total, esc(o.payment),
        `<b>${o.status}</b> ${isStaff && o.status !== 'Completed' ? `<button data-next="${o.id}">Next step</button>` : ''}`,
      ]))}
    </div>`;
  $('#refresh').onclick = () => run(ordersTab);
  content.querySelectorAll('[data-next]').forEach((b) => {
    b.onclick = () => run(async () => {
      await api(`/api/orders/${b.dataset.next}/next`, 'POST');
      await ordersTab();
    }, 'Status updated');
  });
}

async function reservationsTab() {
  const [list, slots] = await Promise.all([api('/api/reservations'), api('/api/slots')]);
  content.innerHTML = `
    ${me.role === 'customer' ? `<div class="card"><h3>Reserve a table</h3>
      <form id="bookForm">
        <input name="date" type="date" required>
        <select name="time">${slots.map((s) => `<option>${s}</option>`).join('')}</select>
        <input name="guests" type="number" min="1" max="8" placeholder="Guests" required>
        <button>Book</button>
      </form></div>` : ''}
    <div class="card"><h3>Reservations</h3>
      ${table(['Date', 'Time', 'Table', 'Guests', 'Name', ''], list.map((r) => [
        esc(r.date), esc(r.time), r.table_no, r.guests, esc(r.customer),
        me.role === 'kitchen' ? '' : `<button class="danger" data-cancel="${r.id}">Cancel</button>`,
      ]))}
    </div>`;
  if (me.role === 'customer') {
    onSubmit('#bookForm', async (data) => {
      const result = await api('/api/reservations', 'POST', data);
      await reservationsTab();
      showMessage('Booked table ' + result.table_no);
    });
  }
  content.querySelectorAll('[data-cancel]').forEach((b) => {
    b.onclick = () => run(async () => {
      await api('/api/reservations/' + b.dataset.cancel, 'DELETE');
      await reservationsTab();
    }, 'Reservation cancelled');
  });
}

function loginTab() {
  content.innerHTML = authPage('Welcome to DineDesk', 'Hot food, quick orders and easy table booking.', `
    <h2>Login</h2>
    <form id="loginForm">
      <input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" placeholder="Password" required>
      <button>Login</button>
    </form>
    <p class="muted">Demo: priya@dine.com / customer123<br>
    kitchen@dine.com / kitchen123<br>admin@dine.com / admin123</p>
    <details>
      <summary>New customer? Create an account</summary>
      <form id="registerForm">
        <input name="name" placeholder="Name" required>
        <input name="email" type="email" placeholder="Email" required>
        <input name="password" type="password" placeholder="Password" minlength="6" required>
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
  if (!me) return showTabs({ 'Login / Register': loginTab, Menu: menuTab });
  showBanner(`Hello, ${me.name}!`, 'Fresh food is just a few clicks away.');
  if (me.role === 'customer') return showTabs({ Menu: menuTab, 'My orders': ordersTab, 'Book a table': reservationsTab });
  if (me.role === 'kitchen') return showTabs({ Kitchen: ordersTab, Reservations: reservationsTab });
  showTabs({ Orders: ordersTab, Menu: menuTab, Reservations: reservationsTab });
}

run(start);
