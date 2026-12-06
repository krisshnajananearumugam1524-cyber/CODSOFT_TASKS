const content = $('#content');
let me = null;

async function jobsTab() {
  content.innerHTML = `
    <div class="card">
      <form id="searchForm">
        <input name="search" placeholder="Search title, company or city">
        <button>Search</button>
      </form>
    </div>
    <div id="jobs"></div>`;

  const load = async (search = '') => {
    const jobs = await api('/api/jobs?search=' + encodeURIComponent(search));
    $('#jobs').innerHTML = jobs.length === 0 ? '<p class="muted">No jobs found.</p>' : jobs.map((j) => `
      <div class="card">
        <span class="emoji">💼</span>
        <h3>${esc(j.title)}</h3>
        <p class="muted">${esc(j.company)} - ${esc(j.location)}</p>
        <p>${esc(j.description)}</p>
        ${me?.role === 'recruiter' ? '' : `<button data-apply="${j.id}">Apply</button>`}
      </div>`).join('');
    document.querySelectorAll('[data-apply]').forEach((b) => {
      b.onclick = () => {
        if (!me) return showMessage('Please log in to apply', true);
        run(() => api(`/api/jobs/${b.dataset.apply}/apply`, 'POST'), 'Application sent');
      };
    });
  };

  onSubmit('#searchForm', (data) => load(data.search));
  await load();
}

// ---------- Candidate pages ----------
function readAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

async function profileTab() {
  const p = await api('/api/profile');
  content.innerHTML = `
    <div class="card"><h3>My profile</h3>
      <p>${esc(p.name)} - ${esc(p.email)}</p>
      <form id="skillForm">
        <textarea name="skills" placeholder="Your skills">${esc(p.skills)}</textarea>
        <button>Save skills</button>
      </form>
    </div>
    <div class="card"><h3>Resume (PDF, max 2 MB)</h3>
      <p>${p.resume ? `Uploaded: ${esc(p.resume)} - <a href="/api/resume/${me.id}">Download</a>` : 'No resume yet.'}</p>
      <form id="resumeForm">
        <input id="file" type="file" accept="application/pdf" required>
        <button>Upload</button>
      </form>
    </div>`;
  onSubmit('#skillForm', (data) => api('/api/profile', 'POST', data), 'Profile saved');
  onSubmit('#resumeForm', async () => {
    const file = $('#file').files[0];
    if (file.size > 2 * 1024 * 1024) throw new Error('Resume must be smaller than 2 MB');
    await api('/api/resume', 'POST', { fileName: file.name, data: await readAsBase64(file) });
    await profileTab();
  }, 'Resume uploaded');
}

async function myApplicationsTab() {
  const list = await api('/api/my-applications');
  content.innerHTML = `<div class="card"><h3>My applications</h3>
    ${table(['Job', 'Company', 'Applied on', 'Status'], list.map((a) => [
      esc(a.title), esc(a.company), a.applied_on, `<b>${a.status}</b>`,
    ]))}</div>`;
}

// ---------- Recruiter pages ----------
async function myJobsTab() {
  const jobs = await api('/api/my-jobs');
  content.innerHTML = `
    <div class="card"><h3>Post a job</h3>
      <form id="jobForm">
        <input name="title" placeholder="Job title" required>
        <input name="company" placeholder="Company" required>
        <input name="location" placeholder="Location" required>
        <textarea name="description" placeholder="Description" required></textarea>
        <button>Publish</button>
      </form></div>
    <div class="card"><h3>My jobs</h3>
      ${table(['Title', 'Company', 'Applicants', 'Status'], jobs.map((j) => [
        esc(j.title), esc(j.company), j.applicants,
        `${j.open ? 'Open' : 'Closed'} <button data-toggle="${j.id}">${j.open ? 'Close' : 'Reopen'}</button>`,
      ]))}
    </div>`;
  onSubmit('#jobForm', async (data) => {
    await api('/api/jobs', 'POST', data);
    await myJobsTab();
  }, 'Job published');
  content.querySelectorAll('[data-toggle]').forEach((b) => {
    b.onclick = () => run(async () => {
      await api(`/api/jobs/${b.dataset.toggle}/toggle`, 'POST');
      await myJobsTab();
    });
  });
}

async function pipelineTab() {
  const { statuses, applicants } = await api('/api/applicants');
  const counts = statuses.map((s) => `
    <div class="card">
      <div class="big">${applicants.filter((a) => a.status === s).length}</div>${s}
    </div>`).join('');

  content.innerHTML = `
    <div class="grid">${counts}</div>
    <div class="card"><h3>Candidates</h3>
      ${table(['Name', 'Email', 'Job', 'Skills', 'Resume', 'Status'], applicants.map((a) => [
        esc(a.name), esc(a.email), esc(a.title), esc(a.skills),
        `<a href="/api/resume/${a.candidate_id}">Download</a>`,
        `<select data-id="${a.id}">${statuses.map((s) => `<option ${s === a.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`,
      ]))}
    </div>`;
  content.querySelectorAll('[data-id]').forEach((select) => {
    select.onchange = () => run(async () => {
      await api(`/api/applications/${select.dataset.id}/status`, 'POST', { status: select.value });
      await pipelineTab();
    }, 'Status updated');
  });
}

function loginTab() {
  content.innerHTML = authPage('Welcome to CareerHub', 'Find your next job or your next team member.', `
    <h2>Login</h2>
    <form id="loginForm">
      <input name="email" type="email" placeholder="Email" required>
      <input name="password" type="password" placeholder="Password" required>
      <button>Login</button>
    </form>
    <p class="muted">Demo: sneha@careerhub.com / candidate123<br>hr@careerhub.com / recruiter123</p>
    <details>
      <summary>New here? Create an account</summary>
      <form id="registerForm">
        <input name="name" placeholder="Name" required>
        <input name="email" type="email" placeholder="Email" required>
        <input name="password" type="password" placeholder="Password" minlength="6" required>
        <select name="role">
          <option value="candidate">I am looking for a job</option>
          <option value="recruiter">I am a recruiter</option>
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
  if (!me) return showTabs({ 'Login / Register': loginTab, Jobs: jobsTab });
  showBanner(`Hello, ${me.name}!`, 'Your next opportunity starts here.');
  if (me.role === 'candidate') return showTabs({ Jobs: jobsTab, 'My applications': myApplicationsTab, Profile: profileTab });
  showTabs({ Pipeline: pipelineTab, 'My jobs': myJobsTab });
}

run(start);
