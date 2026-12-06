// Functions used by the page script (app.js)
const $ = (selector) => document.querySelector(selector);

// Always escape text that came from users before putting it in HTML
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

async function api(url, method = 'GET', data) {
  const options = { method };
  if (data) {
    options.headers = { 'Content-Type': 'application/json' };
    options.body = JSON.stringify(data);
  }
  const res = await fetch(url, options);
  const result = await res.json();
  if (!res.ok) throw new Error(result.error);
  return result;
}

function showMessage(text, isError = false) {
  const box = $('#message');
  box.textContent = text;
  box.className = isError ? 'error' : 'success';
  clearTimeout(box.timer);
  box.timer = setTimeout(() => (box.className = ''), 3500);
}

// Runs an action and shows the error message if it fails
async function run(action, successText) {
  try {
    await action();
    if (successText) showMessage(successText);
  } catch (err) {
    showMessage(err.message, true);
  }
}

function formData(form) {
  return Object.fromEntries(new FormData(form));
}

function onSubmit(selector, handler, successText) {
  $(selector).addEventListener('submit', (e) => {
    e.preventDefault();
    run(() => handler(formData(e.target), e.target), successText);
  });
}

function table(headings, rows) {
  if (rows.length === 0) return '<p class="muted">Nothing to show yet.</p>';
  const head = headings.map((h) => `<th>${h}</th>`).join('');
  const body = rows.map((cells) => `<tr>${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`).join('');
  return `<div class="scroll"><table><tr>${head}</tr>${body}</table></div>`;
}

function options(list, label) {
  return list.map((item) => `<option value="${item.id}">${esc(label(item))}</option>`).join('');
}

// Draws the tab buttons. tabs = { 'Tab name': functionThatDrawsIt }
function showTabs(tabs) {
  const nav = $('#tabs');
  nav.innerHTML = Object.keys(tabs).map((name) => `<button>${name}</button>`).join('');
  const buttons = [...nav.children];
  buttons.forEach((button) => {
    button.onclick = () => {
      buttons.forEach((b) => b.classList.toggle('active', b === button));
      run(tabs[button.textContent]);
    };
  });
  buttons[0].click();
}

function showUser(user) {
  $('#user').innerHTML = user ? `${esc(user.name)} (${user.role}) <button id="logout">Logout</button>` : '';
  if (user) {
    $('#logout').onclick = async () => {
      await api('/api/logout', 'POST');
      location.reload();
    };
  }
}

// Welcome banner shown on the inside pages
function showBanner(title, text) {
  $('#banner').innerHTML = `
    <div class="banner">
      <div><h2>${esc(title)}</h2><p>${esc(text)}</p></div>
      <img src="art.svg" alt="">
    </div>`;
}

// Login page: animated picture on one side, forms on the other
function authPage(title, text, forms) {
  return `
    <div class="auth">
      <div class="auth-art"><img src="art.svg" alt=""><h2>${title}</h2><p>${text}</p></div>
      <div class="auth-forms">${forms}</div>
    </div>`;
}
