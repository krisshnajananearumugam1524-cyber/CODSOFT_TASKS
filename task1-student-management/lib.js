// Small helper file: web server, routing, login sessions and password hashing.
// Uses only modules that come with Node.js, so there is nothing to install.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const sessions = new Map(); // token -> user (cleared when the server restarts)
const MAX_BODY = 3 * 1024 * 1024; // 3 MB

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function check(condition, message, status = 400) {
  if (!condition) throw new HttpError(status, message);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 32).toString('hex');
  return salt + ':' + hash;
}

function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(password, salt, 32);
  return crypto.timingSafeEqual(test, Buffer.from(hash, 'hex'));
}

function getToken(req) {
  const pattern = new RegExp(`sid_${req.socket.localPort}=([a-f0-9]+)`);
  const found = pattern.exec(req.headers.cookie || '');
  return found ? found[1] : null;
}

function login(req, res, user) {
  const token = crypto.randomBytes(24).toString('hex');
  sessions.set(token, { id: user.id, name: user.name, email: user.email, role: user.role });
  // the port is part of the cookie name so the three projects do not log each other out
  res.setHeader('Set-Cookie', `sid_${req.socket.localPort}=${token}; HttpOnly; SameSite=Strict; Path=/`);
  return sessions.get(token);
}

function logout(req) {
  sessions.delete(getToken(req));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size <= MAX_BODY) chunks.push(chunk);
    });
    req.on('end', () => {
      if (size > MAX_BODY) return reject(new HttpError(413, 'Request is too large'));
      if (size === 0) return resolve({});
      if (!(req.headers['content-type'] || '').startsWith('application/json')) {
        return reject(new HttpError(415, 'Send data as JSON'));
      }
      try {
        const data = JSON.parse(Buffer.concat(chunks).toString());
        resolve(data && typeof data === 'object' ? data : {});
      } catch {
        reject(new HttpError(400, 'Invalid JSON'));
      }
    });
  });
}

const TYPES = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml' };

function sendFile(res, publicDir, urlPath) {
  const file = path.join(publicDir, urlPath === '/' ? 'index.html' : urlPath);
  if (!file.startsWith(publicDir + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404);
    return res.end('Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream' });
  res.end(fs.readFileSync(file));
}

function createApp(publicDir) {
  const routes = [];

  // roles: null = anyone can call it, otherwise a list such as ['admin']
  function route(method, url, roles, handler) {
    const pattern = new RegExp('^' + url.replace(/:(\w+)/g, '(?<$1>\\d+)') + '$');
    routes.push({ method, pattern, roles, handler });
  }

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (!url.pathname.startsWith('/api/')) return sendFile(res, publicDir, url.pathname);

      const found = routes.find((r) => r.method === req.method && r.pattern.test(url.pathname));
      check(found, 'Not found', 404);

      const user = sessions.get(getToken(req)) || null;
      if (found.roles) {
        check(user, 'Please log in', 401);
        check(found.roles.includes(user.role), 'You are not allowed to do this', 403);
      }

      const result = await found.handler({
        req,
        res,
        user,
        params: found.pattern.exec(url.pathname).groups || {},
        query: Object.fromEntries(url.searchParams),
        body: req.method === 'GET' ? {} : await readBody(req),
      });

      if (!res.writableEnded) {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(result ?? { ok: true }));
      }
    } catch (err) {
      let status = err.status || 500;
      let message = err.message;
      if (/constraint failed/i.test(message)) {
        status = 400;
        message = /UNIQUE/.test(message) ? 'This record already exists' : 'Invalid or missing data';
      } else if (status === 500) {
        console.error(err);
        message = 'Something went wrong';
      }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: message }));
    }
  });

  return { route, server };
}

// Stops password guessing: after 5 wrong tries, that email is blocked for 5 minutes
const failed = new Map(); // email + address -> { count, until }
const MAX_TRIES = 5;
const WAIT_MS = 5 * 60 * 1000;

// Login, logout and "who am I" routes are the same in every project.
function addAuthRoutes(route, db) {
  route('POST', '/api/login', null, ({ req, res, body }) => {
    const email = String(body.email || '').trim().toLowerCase();
    const key = email + '|' + req.socket.remoteAddress;
    let tries = failed.get(key);
    if (!tries || tries.until < Date.now()) tries = { count: 0, until: Date.now() + WAIT_MS };
    check(tries.count < MAX_TRIES, 'Too many wrong tries. Wait 5 minutes and try again', 429);

    const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!user || !checkPassword(String(body.password || ''), user.password)) {
      tries.count++;
      failed.set(key, tries);
      check(false, 'Wrong email or password', 401);
    }
    failed.delete(key);
    return login(req, res, user);
  });
  route('POST', '/api/logout', null, ({ req }) => logout(req));
  route('GET', '/api/me', null, ({ user }) => ({ user }));
}

// Adds a user and returns the new id.
function addUser(db, name, email, password, role) {
  name = String(name || '').trim();
  email = String(email || '').trim().toLowerCase();
  check(name, 'Name is required');
  check(/^\S+@\S+\.\S+$/.test(email), 'Enter a valid email');
  check(String(password || '').length >= 6, 'Password must be at least 6 characters');
  const result = db
    .prepare('INSERT INTO users (name, email, password, role) VALUES (?, ?, ?, ?)')
    .run(name, email, hashPassword(String(password)), role);
  return Number(result.lastInsertRowid);
}

module.exports = { createApp, addAuthRoutes, addUser, login, check };
