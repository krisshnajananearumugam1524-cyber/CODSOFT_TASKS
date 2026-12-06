// Task 1: Student Management System
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createApp, addAuthRoutes, addUser, check } = require('./lib');

const db = new DatabaseSync(process.env.DB_FILE || path.join(__dirname, 'data.db'));
db.exec(`
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
    password TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('admin', 'teacher', 'student'))
  );
  CREATE TABLE IF NOT EXISTS students (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    roll_no TEXT NOT NULL UNIQUE, class_name TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS attendance (
    student_id INTEGER NOT NULL REFERENCES students(user_id) ON DELETE CASCADE,
    date TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('Present', 'Absent')),
    UNIQUE (student_id, date)
  );
  CREATE TABLE IF NOT EXISTS marks (
    student_id INTEGER NOT NULL REFERENCES students(user_id) ON DELETE CASCADE,
    exam TEXT NOT NULL, subject TEXT NOT NULL,
    score REAL NOT NULL CHECK (score BETWEEN 0 AND 100),
    UNIQUE (student_id, exam, subject)
  );
  CREATE TABLE IF NOT EXISTS fees (
    id INTEGER PRIMARY KEY, student_id INTEGER NOT NULL REFERENCES students(user_id) ON DELETE CASCADE,
    title TEXT NOT NULL, amount REAL NOT NULL CHECK (amount > 0), paid INTEGER NOT NULL DEFAULT 0
  );
`);

function addStudent({ name, email, password, roll_no, class_name }) {
  check(roll_no && class_name, 'Roll number and class are required');
  db.exec('BEGIN');
  try {
    const id = addUser(db, name, email, password, 'student');
    db.prepare('INSERT INTO students VALUES (?, ?, ?)').run(id, String(roll_no), String(class_name));
    db.exec('COMMIT');
    return { id };
  } catch (err) {
    db.exec('ROLLBACK'); // do not keep a login without student details
    throw err;
  }
}

// Demo data, added only the first time
if (!db.prepare('SELECT 1 FROM users').get()) {
  addUser(db, 'Admin', 'admin@school.com', 'admin123', 'admin');
  addUser(db, 'Meena Teacher', 'teacher@school.com', 'teacher123', 'teacher');
  addStudent({ name: 'Arun Kumar', email: 'arun@school.com', password: 'student123', roll_no: 'CS001', class_name: 'CSE-A' });
  addStudent({ name: 'Divya S', email: 'divya@school.com', password: 'student123', roll_no: 'CS002', class_name: 'CSE-A' });
}

const { route, server } = createApp(path.join(__dirname, 'public'));
addAuthRoutes(route, db);

const STAFF = ['admin', 'teacher'];
const ADMIN = ['admin'];

route('GET', '/api/students', STAFF, () =>
  db.prepare(`SELECT u.id, u.name, u.email, s.roll_no, s.class_name
              FROM users u JOIN students s ON s.user_id = u.id ORDER BY s.roll_no`).all()
);
route('POST', '/api/students', ADMIN, ({ body }) => addStudent(body));

route('GET', '/api/teachers', ADMIN, () =>
  db.prepare("SELECT id, name, email FROM users WHERE role = 'teacher' ORDER BY name").all()
);
route('POST', '/api/teachers', ADMIN, ({ body }) => ({
  id: addUser(db, body.name, body.email, body.password, 'teacher'),
}));

route('DELETE', '/api/users/:id', ADMIN, ({ params }) => {
  const result = db.prepare("DELETE FROM users WHERE id = ? AND role != 'admin'").run(params.id);
  check(result.changes, 'User not found', 404);
});

route('POST', '/api/attendance', STAFF, ({ body }) => {
  check(/^\d{4}-\d{2}-\d{2}$/.test(body.date), 'Pick a date');
  // marking the same day again updates the old value
  db.prepare(`INSERT INTO attendance VALUES (?, ?, ?)
              ON CONFLICT (student_id, date) DO UPDATE SET status = excluded.status`)
    .run(Number(body.student_id), body.date, String(body.status));
});

route('POST', '/api/marks', STAFF, ({ body }) => {
  check(body.exam && body.subject && body.score !== '', 'Fill all fields');
  db.prepare(`INSERT INTO marks VALUES (?, ?, ?, ?)
              ON CONFLICT (student_id, exam, subject) DO UPDATE SET score = excluded.score`)
    .run(Number(body.student_id), String(body.exam), String(body.subject), Number(body.score));
});

route('GET', '/api/fees', ADMIN, () =>
  db.prepare(`SELECT f.*, u.name FROM fees f JOIN users u ON u.id = f.student_id ORDER BY f.paid, f.id DESC`).all()
);
route('POST', '/api/fees', ADMIN, ({ body }) => {
  check(body.title, 'Fee title is required');
  db.prepare('INSERT INTO fees (student_id, title, amount) VALUES (?, ?, ?)')
    .run(Number(body.student_id), String(body.title), Number(body.amount));
});
route('POST', '/api/fees/:id/paid', ADMIN, ({ params }) => {
  check(db.prepare('UPDATE fees SET paid = 1 WHERE id = ?').run(params.id).changes, 'Fee not found', 404);
});

// Full record of one student. A student can only see their own record.
route('GET', '/api/record/:id', ['admin', 'teacher', 'student'], ({ params, user }) => {
  const id = Number(params.id);
  check(user.role !== 'student' || user.id === id, 'You can only see your own record', 403);
  const student = db.prepare(`SELECT u.name, s.roll_no, s.class_name
                              FROM users u JOIN students s ON s.user_id = u.id WHERE u.id = ?`).get(id);
  check(student, 'Student not found', 404);
  return {
    student,
    attendance: db.prepare('SELECT date, status FROM attendance WHERE student_id = ? ORDER BY date DESC').all(id),
    marks: db.prepare('SELECT exam, subject, score FROM marks WHERE student_id = ? ORDER BY exam, subject').all(id),
    // teachers do not need to see fee details
    fees: user.role === 'teacher' ? [] : db.prepare('SELECT title, amount, paid FROM fees WHERE student_id = ?').all(id),
  };
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => console.log(`Student Management System: http://localhost:${PORT}`));
