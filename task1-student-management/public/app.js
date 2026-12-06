const content = $('#content');
let me = null;

function showLogin() {
  content.innerHTML = authPage('Welcome to EduManage', 'Attendance, marks and fees in one place.', `
    <h2>Login</h2>
    <form id="loginForm">
      <input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" placeholder="Password" required>
      <button>Login</button>
    </form>
    <p class="muted">Demo: admin@school.com / admin123<br>
    teacher@school.com / teacher123<br>arun@school.com / student123</p>`);
  onSubmit('#loginForm', async (data) => {
    await api('/api/login', 'POST', data);
    location.reload();
  });
}

async function studentsTab() {
  const students = await api('/api/students');
  const isAdmin = me.role === 'admin';
  content.innerHTML = `
    ${isAdmin ? `<div class="card"><h3>Add student</h3>
      <form id="addForm">
        <input name="name" placeholder="Name" required>
        <input name="roll_no" placeholder="Roll no" required>
        <input name="class_name" placeholder="Class" required>
        <input name="email" type="email" placeholder="Email" required>
        <input name="password" type="password" placeholder="Password" minlength="6" required>
        <button>Add</button>
      </form></div>` : ''}
    <div class="card"><h3>Students (${students.length})</h3>
      ${table(['Roll no', 'Name', 'Class', 'Email', 'Actions'], students.map((s) => [
        esc(s.roll_no), esc(s.name), esc(s.class_name), esc(s.email),
        `<button data-view="${s.id}">Record</button> ${isAdmin ? `<button class="danger" data-delete="${s.id}">Delete</button>` : ''}`,
      ]))}
    </div>
    <div id="record"></div>`;

  if (isAdmin) {
    onSubmit('#addForm', async (data) => {
      await api('/api/students', 'POST', data);
      await studentsTab();
    }, 'Student added');
  }
  content.querySelectorAll('[data-view]').forEach((b) => {
    b.onclick = () => run(() => showRecord(b.dataset.view, $('#record')));
  });
  content.querySelectorAll('[data-delete]').forEach((b) => {
    b.onclick = () => {
      if (!confirm('Delete this student and all their records?')) return;
      run(async () => {
        await api('/api/users/' + b.dataset.delete, 'DELETE');
        await studentsTab();
      }, 'Student deleted');
    };
  });
}

async function showRecord(id, target) {
  const r = await api('/api/record/' + id);
  const present = r.attendance.filter((a) => a.status === 'Present').length;
  const percent = r.attendance.length ? Math.round((present / r.attendance.length) * 100) + '%' : '-';
  target.innerHTML = `
    <div class="card">
      <h3>${esc(r.student.name)} (${esc(r.student.roll_no)}, ${esc(r.student.class_name)})</h3>
      <p>Attendance: <b>${percent}</b></p>
      ${table(['Date', 'Status'], r.attendance.map((a) => [esc(a.date), a.status]))}
    </div>
    <div class="card"><h3>Exam marks</h3>
      ${table(['Exam', 'Subject', 'Score'], r.marks.map((m) => [esc(m.exam), esc(m.subject), m.score]))}
    </div>
    ${me.role === 'teacher' ? '' : `<div class="card"><h3>Fees</h3>
      ${table(['Title', 'Amount', 'Status'], r.fees.map((f) => [esc(f.title), '₹' + f.amount, f.paid ? 'Paid' : 'Pending']))}
    </div>`}`;
}

async function attendanceTab() {
  const students = await api('/api/students');
  content.innerHTML = `
    <div class="card"><h3>Mark attendance</h3>
      <form id="attendanceForm">
        <select name="student_id">${options(students, (s) => `${s.roll_no} - ${s.name}`)}</select>
        <input name="date" type="date" required>
        <select name="status"><option>Present</option><option>Absent</option></select>
        <button>Save</button>
      </form></div>`;
  onSubmit('#attendanceForm', (data) => api('/api/attendance', 'POST', data), 'Attendance saved');
}

async function marksTab() {
  const students = await api('/api/students');
  content.innerHTML = `
    <div class="card"><h3>Enter exam marks</h3>
      <form id="marksForm">
        <select name="student_id">${options(students, (s) => `${s.roll_no} - ${s.name}`)}</select>
        <input name="exam" placeholder="Exam (e.g. Internal 1)" required>
        <input name="subject" placeholder="Subject" required>
        <input name="score" type="number" min="0" max="100" placeholder="Score" required>
        <button>Save</button>
      </form></div>`;
  onSubmit('#marksForm', (data) => api('/api/marks', 'POST', data), 'Marks saved');
}

async function teachersTab() {
  const teachers = await api('/api/teachers');
  content.innerHTML = `
    <div class="card"><h3>Add teacher</h3>
      <form id="teacherForm">
        <input name="name" placeholder="Name" required>
        <input name="email" type="email" placeholder="Email" required>
        <input name="password" type="password" placeholder="Password" minlength="6" required>
        <button>Add</button>
      </form></div>
    <div class="card"><h3>Teachers</h3>
      ${table(['Name', 'Email', 'Actions'], teachers.map((t) => [
        esc(t.name), esc(t.email), `<button class="danger" data-delete="${t.id}">Delete</button>`,
      ]))}
    </div>`;
  onSubmit('#teacherForm', async (data) => {
    await api('/api/teachers', 'POST', data);
    await teachersTab();
  }, 'Teacher added');
  content.querySelectorAll('[data-delete]').forEach((b) => {
    b.onclick = () => {
      if (!confirm('Delete this teacher?')) return;
      run(async () => {
        await api('/api/users/' + b.dataset.delete, 'DELETE');
        await teachersTab();
      }, 'Teacher deleted');
    };
  });
}

async function feesTab() {
  const [students, fees] = await Promise.all([api('/api/students'), api('/api/fees')]);
  content.innerHTML = `
    <div class="card"><h3>Add fee</h3>
      <form id="feeForm">
        <select name="student_id">${options(students, (s) => `${s.roll_no} - ${s.name}`)}</select>
        <input name="title" placeholder="Title (e.g. Semester 3 fee)" required>
        <input name="amount" type="number" min="1" placeholder="Amount" required>
        <button>Add</button>
      </form></div>
    <div class="card"><h3>All fees</h3>
      ${table(['Student', 'Title', 'Amount', 'Status'], fees.map((f) => [
        esc(f.name), esc(f.title), '₹' + f.amount,
        f.paid ? 'Paid' : `<button data-pay="${f.id}">Mark paid</button>`,
      ]))}
    </div>`;
  onSubmit('#feeForm', async (data) => {
    await api('/api/fees', 'POST', data);
    await feesTab();
  }, 'Fee added');
  content.querySelectorAll('[data-pay]').forEach((b) => {
    b.onclick = () => run(async () => {
      await api(`/api/fees/${b.dataset.pay}/paid`, 'POST');
      await feesTab();
    }, 'Marked as paid');
  });
}

async function start() {
  me = (await api('/api/me')).user;
  showUser(me);
  if (!me) return showLogin();
  showBanner(`Hello, ${me.name}!`, 'Have a great day of learning.');

  if (me.role === 'student') {
    showTabs({ 'My record': () => showRecord(me.id, content) });
  } else if (me.role === 'teacher') {
    showTabs({ Students: studentsTab, Attendance: attendanceTab, Marks: marksTab });
  } else {
    showTabs({ Students: studentsTab, Teachers: teachersTab, Attendance: attendanceTab, Marks: marksTab, Fees: feesTab });
  }
}

run(start);
