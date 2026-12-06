const content = $('#content');
let me = null;
let timer = null; // auto refresh timer

// Runs draw() now and again every 5 seconds, until another tab is opened
async function live(draw) {
  clearInterval(timer);
  await draw();
  timer = setInterval(() => run(draw), 5000);
}

// ---------- Customer tracking ----------
function trackTab() {
  content.innerHTML = `
    <div class="card"><h3>Track your shipment</h3>
      <form id="trackForm">
        <input name="code" placeholder="Tracking code (e.g. FF1A2B3C4D)" required>
        <button>Track</button>
      </form>
    </div>
    <div id="result"></div>`;
  onSubmit('#trackForm', async ({ code }) => {
    await live(async () => {
      const s = await api('/api/track?code=' + encodeURIComponent(code));
      if (!$('#result')) return;
      $('#result').innerHTML = `
        <div class="card">
          <h3>${esc(s.code)}: ${s.status}</h3>
          <p>${esc(s.from)} 🚚 ${esc(s.destination)}</p>
          ${table(['Time', 'Status', 'Location'], s.history.map((h) => [h.time, h.status, esc(h.location)]))}
        </div>`;
    });
  });
}

// ---------- Admin ----------
async function shipmentsTab() {
  const [shipments, warehouses, drivers, vehicles] = await Promise.all(
    ['/api/shipments', '/api/warehouses', '/api/drivers', '/api/vehicles'].map((url) => api(url))
  );
  content.innerHTML = `
    <div class="card"><h3>New shipment</h3>
      <form id="shipmentForm">
        <input name="customer" placeholder="Customer name" required>
        <input name="destination" placeholder="Destination" required>
        <input name="weight" type="number" min="1" placeholder="Weight (kg)" required>
        <select name="warehouse_id">${options(warehouses, (w) => `${w.name} - ${w.city}`)}</select>
        <button>Create</button>
      </form></div>
    <div class="card"><h3>Shipments</h3>
      <button id="refresh">Refresh</button>
      ${table(['Code', 'Customer', 'Route', 'Weight', 'Status', 'Last location', 'Driver / Vehicle'], shipments.map((s) => [
        s.code, esc(s.customer), `${esc(s.city)} → ${esc(s.destination)}`, s.weight + ' kg', `<b>${s.status}</b>`, esc(s.location),
        s.status === 'Created'
          ? `<select id="driver${s.id}">${options(drivers, (d) => d.name)}</select>
             <select id="vehicle${s.id}">${options(vehicles, (v) => `${v.number} (${v.capacity} kg)`)}</select>
             <button data-assign="${s.id}">Assign</button>`
          : `${esc(s.driver)}<br>${esc(s.vehicle)}`,
      ]))}
    </div>`;
  $('#refresh').onclick = () => run(shipmentsTab);
  onSubmit('#shipmentForm', async (data) => {
    const result = await api('/api/shipments', 'POST', data);
    await shipmentsTab();
    showMessage('Created. Tracking code: ' + result.code);
  });
  content.querySelectorAll('[data-assign]').forEach((b) => {
    b.onclick = () => run(async () => {
      const id = b.dataset.assign;
      await api(`/api/shipments/${id}/assign`, 'POST', { driver_id: $('#driver' + id).value, vehicle_id: $('#vehicle' + id).value });
      await shipmentsTab();
    }, 'Assigned');
  });
}

// Drivers, vehicles and warehouses are all "add form + list"
async function listPage({ title, url, fields, headings, row }) {
  const items = await api(url);
  content.innerHTML = `
    <div class="card"><h3>Add ${title}</h3>
      <form id="addForm">
        ${fields.map(([name, label, type = 'text']) => `<input name="${name}" type="${type}" placeholder="${label}" required>`).join('')}
        <button>Add</button>
      </form></div>
    <div class="card">${table(headings, items.map(row))}</div>`;
  onSubmit('#addForm', async (data) => {
    await api(url, 'POST', data);
    await listPage({ title, url, fields, headings, row });
  }, 'Added');
}

const driversTab = () => listPage({
  title: 'driver', url: '/api/drivers',
  fields: [['name', 'Name'], ['email', 'Email', 'email'], ['password', 'Password (6+ letters)', 'password']],
  headings: ['Name', 'Email'], row: (d) => [esc(d.name), esc(d.email)],
});

const vehiclesTab = () => listPage({
  title: 'vehicle', url: '/api/vehicles',
  fields: [['number', 'Vehicle number'], ['type', 'Type'], ['capacity', 'Capacity (kg)', 'number']],
  headings: ['Number', 'Type', 'Capacity'], row: (v) => [esc(v.number), esc(v.type), v.capacity + ' kg'],
});

const warehousesTab = () => listPage({
  title: 'warehouse', url: '/api/warehouses',
  fields: [['name', 'Warehouse name'], ['city', 'City']],
  headings: ['Name', 'City', 'Shipments waiting'], row: (w) => [esc(w.name), esc(w.city), w.waiting],
});

async function analyticsTab() {
  const a = await api('/api/analytics');
  const count = (status) => a.byStatus.find((s) => s.status === status)?.count || 0;
  content.innerHTML = `
    <div class="grid">
      ${['Created', 'Assigned', 'Picked up', 'In transit', 'Delivered'].map((s) => `
        <div class="card"><div class="big">${count(s)}</div>${s}</div>`).join('')}
    </div>
    <div class="card"><h3>Driver performance</h3>
      ${table(['Driver', 'Assigned shipments', 'Delivered'], a.drivers.map((d) => [esc(d.name), d.total, d.delivered]))}
    </div>`;
}

// ---------- Driver (works well on a phone) ----------
async function myTripsTab() {
  const shipments = await api('/api/shipments');
  const buttonText = { Assigned: 'Picked up', 'Picked up': 'Start trip', 'In transit': 'Delivered' };
  content.innerHTML = shipments.length === 0 ? '<div class="card">No deliveries assigned yet.</div>' : shipments.map((s) => `
    <div class="card">
      <h3>${s.code} - ${s.status}</h3>
      <p>${esc(s.city)} → <b>${esc(s.destination)}</b></p>
      <p class="muted">${esc(s.customer)}, ${s.weight} kg, vehicle ${esc(s.vehicle)}</p>
      <p>Last location: ${esc(s.location)}</p>
      ${s.status === 'Delivered' ? '' : `
        <input id="location${s.id}" placeholder="Current location">
        <button data-id="${s.id}">Update location</button>
        <button data-id="${s.id}" data-next="1">${buttonText[s.status]}</button>`}
    </div>`).join('');
  content.querySelectorAll('[data-id]').forEach((b) => {
    b.onclick = () => run(async () => {
      const id = b.dataset.id;
      await api(`/api/shipments/${id}/update`, 'POST', { location: $('#location' + id).value, next: Boolean(b.dataset.next) });
      await myTripsTab();
    }, 'Updated');
  });
}

// ---------- Login ----------
function loginTab() {
  content.innerHTML = authPage('Welcome to FleetFlow', 'Every shipment, driver and vehicle in one view.', `
    <h2>Staff login</h2>
    <form id="loginForm">
      <input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" placeholder="Password" required>
      <button>Login</button>
    </form>
    <p class="muted">Demo: admin@fleet.com / admin123<br>mani@fleet.com / driver123</p>
    <p class="muted">Customers do not need to log in. Use the Track shipment tab.</p>`);
  onSubmit('#loginForm', async (data) => {
    await api('/api/login', 'POST', data);
    location.reload();
  });
}

// stop the auto refresh when the user changes tabs
$('#tabs').addEventListener('click', () => clearInterval(timer), true);

async function start() {
  me = (await api('/api/me')).user;
  showUser(me);
  if (!me) return showTabs({ Login: loginTab, 'Track shipment': trackTab });
  showBanner(`Hello, ${me.name}!`, 'Drive safe and deliver on time.');
  if (me.role === 'driver') return showTabs({ 'My deliveries': myTripsTab });
  showTabs({
    Shipments: shipmentsTab, Drivers: driversTab, Vehicles: vehiclesTab,
    Warehouses: warehousesTab, Analytics: analyticsTab,
  });
}

run(start);
