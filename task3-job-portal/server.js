// Task 3: Job Portal
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, addAuthRoutes, addUser, login, check } = require('./lib');

const UPLOADS = process.env.UPLOAD_DIR || path.join(__dirname, 'uploads');
fs.mkdirSync(UPLOADS, { recursive: true });

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'data.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('candidate', 'recruiter')),
    skills TEXT NOT NULL DEFAULT '', resume TEXT
  );
  CREATE TABLE IF NOT EXISTS jobs (
    id INTEGER PRIMARY KEY, recruiter_id INTEGER NOT NULL REFERENCES users(id),
    title TEXT NOT NULL, company TEXT NOT NULL, location TEXT NOT NULL,
    description TEXT NOT NULL, open INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY, job_id INTEGER NOT NULL REFERENCES jobs(id),
    candidate_id INTEGER NOT NULL REFERENCES users(id),
    status TEXT NOT NULL DEFAULT 'Applied', applied_on TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    UNIQUE (job_id, candidate_id)
  );
`);

const STATUSES = ['Applied', 'Shortlisted', 'Interview', 'Hired', 'Rejected'];

// Demo data, added only the first time
if (!db.prepare('SELECT 1 FROM users').get()) {
  const recruiter = addUser(db, 'Karthik HR', 'hr@careerhub.com', 'recruiter123', 'recruiter');
  addUser(db, 'Sneha R', 'sneha@careerhub.com', 'candidate123', 'candidate');
  const insert = db.prepare('INSERT INTO jobs (recruiter_id, title, company, location, description) VALUES (?, ?, ?, ?, ?)');
  insert.run(recruiter, 'Frontend Developer Intern', 'Demo Softwares', 'Chennai', 'Work with HTML, CSS and JavaScript.');
  insert.run(recruiter, 'Backend Developer', 'Sample Tech', 'Bengaluru', 'Build APIs using Node.js and SQL.');
}

const { route, server } = createApp(path.join(__dirname, 'public'));
addAuthRoutes(route, db);

const CANDIDATE = ['candidate'];
const RECRUITER = ['recruiter'];
const resumePath = (userId) => path.join(UPLOADS, `resume-${Number(userId)}.pdf`);

route('POST', '/api/register', null, ({ req, res, body }) => {
  check(['candidate', 'recruiter'].includes(body.role), 'Choose a role');
  const id = addUser(db, body.name, body.email, body.password, body.role);
  return login(req, res, db.prepare('SELECT * FROM users WHERE id = ?').get(id));
});

// ---------- Jobs ----------
route('GET', '/api/jobs', null, ({ query }) => {
  const search = `%${query.search || ''}%`;
  return db.prepare(`SELECT id, title, company, location, description FROM jobs
                     WHERE open = 1 AND (title LIKE ? OR company LIKE ? OR location LIKE ?)
                     ORDER BY id DESC`).all(search, search, search);
});

route('POST', '/api/jobs', RECRUITER, ({ user, body }) => {
  const fields = ['title', 'company', 'location', 'description'].map((f) => String(body[f] || '').trim());
  check(fields.every(Boolean), 'Fill all fields');
  db.prepare('INSERT INTO jobs (recruiter_id, title, company, location, description) VALUES (?, ?, ?, ?, ?)')
    .run(user.id, ...fields);
});

route('GET', '/api/my-jobs', RECRUITER, ({ user }) =>
  db.prepare(`SELECT j.*, COUNT(a.id) AS applicants FROM jobs j
              LEFT JOIN applications a ON a.job_id = j.id
              WHERE j.recruiter_id = ? GROUP BY j.id ORDER BY j.id DESC`).all(user.id)
);

route('POST', '/api/jobs/:id/toggle', RECRUITER, ({ params, user }) => {
  const result = db.prepare('UPDATE jobs SET open = 1 - open WHERE id = ? AND recruiter_id = ?').run(params.id, user.id);
  check(result.changes, 'Job not found', 404);
});

// ---------- Candidate profile and resume ----------
route('GET', '/api/profile', CANDIDATE, ({ user }) =>
  db.prepare('SELECT name, email, skills, resume FROM users WHERE id = ?').get(user.id)
);

route('POST', '/api/profile', CANDIDATE, ({ user, body }) => {
  db.prepare('UPDATE users SET skills = ? WHERE id = ?').run(String(body.skills || '').slice(0, 500), user.id);
});

// The browser sends the PDF as base64 text
route('POST', '/api/resume', CANDIDATE, ({ user, body }) => {
  const file = Buffer.from(String(body.data || ''), 'base64');
  check(file.subarray(0, 5).toString() === '%PDF-', 'Only PDF files are allowed');
  // a complete PDF also has an end marker near the end of the file
  check(file.subarray(-1024).includes('%%EOF'), 'This PDF looks incomplete or damaged');
  check(file.length <= 2 * 1024 * 1024, 'Resume must be smaller than 2 MB');
  fs.writeFileSync(resumePath(user.id), file); // file name is chosen by the server
  db.prepare('UPDATE users SET resume = ? WHERE id = ?').run(String(body.fileName || 'resume.pdf').slice(0, 100), user.id);
});

// Only the owner, or a recruiter who received an application, can download a resume
route('GET', '/api/resume/:id', ['candidate', 'recruiter'], ({ params, user, res }) => {
  const id = Number(params.id);
  const allowed = user.id === id || (user.role === 'recruiter' && db.prepare(
    `SELECT 1 FROM applications a JOIN jobs j ON j.id = a.job_id
     WHERE a.candidate_id = ? AND j.recruiter_id = ?`).get(id, user.id));
  check(allowed, 'You are not allowed to see this resume', 403);
  check(fs.existsSync(resumePath(id)), 'No resume uploaded', 404);
  res.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="resume-${id}.pdf"` });
  res.end(fs.readFileSync(resumePath(id)));
});

// ---------- Applications ----------
route('POST', '/api/jobs/:id/apply', CANDIDATE, ({ params, user }) => {
  check(db.prepare('SELECT 1 FROM jobs WHERE id = ? AND open = 1').get(params.id), 'This job is closed', 404);
  check(db.prepare('SELECT resume FROM users WHERE id = ?').get(user.id).resume, 'Upload your resume first');
  check(!db.prepare('SELECT 1 FROM applications WHERE job_id = ? AND candidate_id = ?').get(params.id, user.id),
    'You have already applied');
  db.prepare('INSERT INTO applications (job_id, candidate_id) VALUES (?, ?)').run(params.id, user.id);
});

route('GET', '/api/my-applications', CANDIDATE, ({ user }) =>
  db.prepare(`SELECT j.title, j.company, a.status, a.applied_on FROM applications a
              JOIN jobs j ON j.id = a.job_id WHERE a.candidate_id = ? ORDER BY a.id DESC`).all(user.id)
);

route('GET', '/api/applicants', RECRUITER, ({ user }) => ({
  statuses: STATUSES,
  applicants: db.prepare(`SELECT a.id, a.status, a.applied_on, j.title, u.id AS candidate_id, u.name, u.email, u.skills
                          FROM applications a JOIN jobs j ON j.id = a.job_id JOIN users u ON u.id = a.candidate_id
                          WHERE j.recruiter_id = ? ORDER BY a.id DESC`).all(user.id),
}));

route('POST', '/api/applications/:id/status', RECRUITER, ({ params, user, body }) => {
  check(STATUSES.includes(body.status), 'Invalid status');
  const result = db.prepare(`UPDATE applications SET status = ?
                             WHERE id = ? AND job_id IN (SELECT id FROM jobs WHERE recruiter_id = ?)`)
    .run(body.status, params.id, user.id);
  check(result.changes, 'Application not found', 404);
});

const PORT = process.env.PORT || 3003;
server.listen(PORT, () => console.log(`Job Portal: http://localhost:${PORT}`));
