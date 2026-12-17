(() => {
  'use strict';

  // ---------- tiny helpers ----------
  const $app = document.getElementById('app');
  const $nav = document.getElementById('nav');
  document.getElementById('year').textContent = new Date().getFullYear();

  // Ignore empty slots (null/false) so they never show up as the text "null".
  for (const el of [$app, $nav]) {
    const original = el.replaceChildren.bind(el);
    el.replaceChildren = (...kids) => original(...kids.flat().filter((k) => k != null && k !== false));
  }

  // Build DOM safely (text is never parsed as HTML).
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === false || v == null) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
      else if (k === 'value') el.value = v;
      else if (k === 'checked' || k === 'disabled' || k === 'required' || k === 'selected') el[k] = !!v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  async function api(method, url, body) {
    const res = await fetch(url, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
      credentials: 'same-origin',
    });
    let data = {};
    try { data = await res.json(); } catch { /* empty */ }
    if (!res.ok) {
      const err = new Error(data.error || 'Something went wrong.');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  let toastTimer;
  function toast(msg) {
    const t = document.getElementById('toast');
    t.textContent = msg;
    t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2600);
  }

  const fmtDate = (iso) =>
    iso ? new Date(iso).toLocaleString([], { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  const toLocalInput = (iso) => {
    if (!iso) return '';
    const d = new Date(iso);
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };

  function embedUrl(url) {
    try {
      const u = new URL(url);
      const host = u.hostname.replace(/^www\./, '');
      if (host === 'youtu.be') return `https://www.youtube-nocookie.com/embed/${u.pathname.slice(1)}`;
      if (host === 'youtube.com' || host === 'm.youtube.com') {
        const id = u.searchParams.get('v') || (u.pathname.startsWith('/embed/') ? u.pathname.split('/')[2] : null);
        if (id) return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}`;
      }
      if (host === 'vimeo.com') {
        const id = u.pathname.split('/').filter(Boolean)[0];
        if (/^\d+$/.test(id)) return `https://player.vimeo.com/video/${id}`;
      }
    } catch { /* ignore */ }
    return null;
  }

  // ---------- state ----------
  let user = null;
  let communityUrl = null;

  async function loadConfig() {
    try { communityUrl = (await api('GET', '/api/config')).community_url || null; } catch { communityUrl = null; }
  }

  async function refreshUser() {
    try { user = (await api('GET', '/api/auth/me')).user; } catch { user = null; }
    await loadConfig();
    renderNav();
  }

  function communityCard() {
    if (!user || !communityUrl) return null;
    return h('div', { class: 'community' },
      h('div', null,
        h('b', null, 'Join the Bazzix Tech Hub community'),
        h('span', null, 'Get class updates and announcements, and chat with other students.')),
      h('a', { class: 'btn accent', href: communityUrl, target: '_blank', rel: 'noopener noreferrer' }, 'Join on WhatsApp'));
  }

  function renderNav() {
    const route = location.hash || '#/';
    const link = (href, text, cls = '') =>
      h('a', { href, class: [cls, route === href ? 'active' : ''].join(' ').trim() }, text);
    $nav.replaceChildren(
      link('#/', 'Classes'),
      ...(user
        ? [
            link('#/dashboard', 'My classes'),
            user.role === 'admin' ? link('#/admin', 'Admin') : null,
            h('button', { class: 'link', onclick: logout }, `Log out (${user.name.split(' ')[0]})`),
          ]
        : [link('#/login', 'Log in'), link('#/register', 'Register free', 'cta')])
    );
  }

  async function logout() {
    await api('POST', '/api/auth/logout');
    user = null;
    communityUrl = null;
    renderNav();
    location.hash = '#/';
    toast('You have been logged out.');
  }

  // ---------- shared pieces ----------
  function loading() { $app.replaceChildren(h('p', { class: 'muted' }, 'Loading…')); }

  function showError(e) {
    $app.replaceChildren(
      h('div', { class: 'panel narrow' }, h('h2', null, 'Oops'), h('p', null, e.message || 'Something went wrong.'), h('a', { class: 'btn', href: '#/' }, 'Back to classes'))
    );
  }

  function courseCard(c) {
    return h('article', { class: 'card' },
      h('div', { class: 'tags' },
        h('span', { class: 'tag' }, c.level),
        h('span', { class: 'tag' }, `${c.lesson_count} lesson${c.lesson_count === 1 ? '' : 's'}`),
        c.enrolled ? h('span', { class: 'tag ok' }, 'Enrolled') : null,
        !c.published ? h('span', { class: 'tag draft' }, 'Draft') : null),
      h('h3', null, c.title),
      h('p', null, c.description.length > 140 ? c.description.slice(0, 140) + '…' : c.description),
      h('div', { class: 'foot' },
        h('a', { class: c.enrolled ? 'btn' : 'btn accent', href: `#/course/${c.id}` }, c.enrolled ? 'Open class' : 'View class')));
  }

  function formError() { return h('div', { class: 'error', hidden: true, role: 'alert' }); }
  function setError(box, msg) { box.textContent = msg; box.hidden = !msg; }

  // ---------- pages ----------
  async function pageHome() {
    loading();
    const { courses } = await api('GET', '/api/courses');
    $app.replaceChildren(
      h('section', { class: 'hero' },
        h('div', { class: 'hero-text' },
          h('div', { class: 'eyebrow' }, 'Bazzix Web Development Studio presents'),
          h('h1', null, 'Learn to build for the web, from people who do it every day.'),
          h('p', null, 'Create your free account, enrol in a class and join live sessions or watch recorded lessons whenever you like.'),
          h('div', { class: 'actions' },
            user
              ? h('a', { class: 'btn accent', href: '#/dashboard' }, 'Go to my classes')
              : [h('a', { class: 'btn accent', href: '#/register' }, 'Register free'), h('a', { class: 'btn ghost', href: '#/login' }, 'I already have an account')])),
        h('img', { class: 'hero-logo', src: '/logo.png', alt: 'Bazzix Web Development Studio logo', width: 250, height: 250 })),
      communityCard(),
      h('div', { class: 'perks' },
        h('div', { class: 'perk' }, h('b', null, 'Live classes'), h('span', null, 'Join sessions with your instructor and ask questions in real time.')),
        h('div', { class: 'perk' }, h('b', null, 'Recorded lessons'), h('span', null, 'Watch at your own pace and revisit anything you missed.')),
        h('div', { class: 'perk' }, h('b', null, 'Free to join'), h('span', null, 'Register once and enrol in any class you like.'))),
      h('div', { class: 'section-head' }, h('h2', null, 'Available classes')),
      courses.length
        ? h('div', { class: 'grid' }, courses.map(courseCard))
        : h('div', { class: 'empty' }, 'New classes are coming soon. Check back shortly!'));
  }

  function authForm({ mode }) {
    const isReg = mode === 'register';
    const err = formError();
    const btn = h('button', { class: 'btn accent', type: 'submit', style: 'width:100%' }, isReg ? 'Create my account' : 'Log in');
    const form = h('form', {
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        setError(err, '');
        btn.disabled = true;
        const fd = Object.fromEntries(new FormData(form));
        try {
          const r = await api('POST', isReg ? '/api/auth/register' : '/api/auth/login', fd);
          user = r.user;
          await loadConfig();
          renderNav();
          toast(isReg ? `Welcome, ${user.name.split(' ')[0]}!` : 'Welcome back!');
          const next = sessionStorage.getItem('afterLogin');
          sessionStorage.removeItem('afterLogin');
          location.hash = next || '#/dashboard';
        } catch (ex) {
          setError(err, ex.message);
        } finally {
          btn.disabled = false;
        }
      },
    },
      err,
      isReg ? h('div', { class: 'field' }, h('label', { for: 'name' }, 'Full name'), h('input', { id: 'name', name: 'name', autocomplete: 'name', required: true })) : null,
      h('div', { class: 'field' }, h('label', { for: 'email' }, 'Email'), h('input', { id: 'email', name: 'email', type: 'email', autocomplete: 'email', required: true })),
      h('div', { class: 'field' },
        h('label', { for: 'password' }, 'Password'),
        h('input', { id: 'password', name: 'password', type: 'password', autocomplete: isReg ? 'new-password' : 'current-password', required: true, minlength: 8 }),
        isReg ? h('div', { class: 'hint' }, 'At least 8 characters.') : null),
      btn);
    return form;
  }

  function pageAuth(mode) {
    if (user) { location.hash = '#/dashboard'; return; }
    const isReg = mode === 'register';
    $app.replaceChildren(
      h('div', { class: 'panel narrow' },
        h('h2', null, isReg ? 'Create your free account' : 'Welcome back'),
        h('p', { class: 'muted' }, isReg ? 'Register to enrol in classes and get access to lessons.' : 'Log in to see your classes.'),
        authForm({ mode }),
        h('p', { class: 'muted', style: 'margin-top:16px;text-align:center' },
          isReg ? 'Already registered? ' : 'New here? ',
          h('a', { href: isReg ? '#/login' : '#/register' }, isReg ? 'Log in' : 'Create an account'))));
  }

  async function pageDashboard() {
    if (!user) { sessionStorage.setItem('afterLogin', '#/dashboard'); location.hash = '#/login'; return; }
    loading();
    const { courses } = await api('GET', '/api/my-courses');
    $app.replaceChildren(
      h('div', { class: 'section-head' }, h('div', null, h('h1', { style: 'font-size:2rem;margin:0' }, `Hi ${user.name.split(' ')[0]} 👋`), h('p', { class: 'muted', style: 'margin:4px 0 0' }, 'Your enrolled classes'))),
      communityCard(),
      courses.length
        ? h('div', { class: 'grid' }, courses.map(courseCard))
        : h('div', { class: 'empty' }, h('p', null, "You haven't enrolled in any class yet."), h('a', { class: 'btn accent', href: '#/' }, 'Browse classes')));
  }

  function lessonView(l, hasAccess) {
    const live = l.type === 'live';
    const body = [];
    if (!hasAccess) {
      body.push(h('div', { class: 'locked' }, '🔒 Enrol in this class to unlock this lesson.'));
    } else {
      if (live) {
        if (l.meeting_url) body.push(h('a', { class: 'btn accent small', href: l.meeting_url, target: '_blank', rel: 'noopener noreferrer' }, 'Join live session'));
        else body.push(h('div', { class: 'locked' }, 'The meeting link will be added soon.'));
      } else if (l.video_url) {
        const emb = embedUrl(l.video_url);
        if (emb) body.push(h('div', { class: 'video' }, h('iframe', { src: emb, title: l.title, allow: 'fullscreen; picture-in-picture', allowfullscreen: true, loading: 'lazy', referrerpolicy: 'strict-origin-when-cross-origin' })));
        else body.push(h('a', { class: 'btn accent small', href: l.video_url, target: '_blank', rel: 'noopener noreferrer' }, 'Watch lesson'));
      } else {
        body.push(h('div', { class: 'locked' }, 'The video will be added soon.'));
      }
      if (l.notes) body.push(h('p', { class: 'notes' }, l.notes));
    }
    return h('li', { class: 'lesson' },
      h('header', null,
        h('h3', null, l.title),
        h('div', { class: 'tags' },
          h('span', { class: live ? 'tag live' : 'tag' }, live ? 'Live' : 'Recorded'),
          l.starts_at ? h('span', { class: 'tag' }, fmtDate(l.starts_at)) : null)),
      body);
  }

  async function pageCourse(id) {
    loading();
    const data = await api('GET', `/api/courses/${id}`);
    const { course, lessons, enrolled, has_access } = data;

    async function enroll() {
      if (!user) { sessionStorage.setItem('afterLogin', `#/course/${id}`); location.hash = '#/register'; return; }
      try { await api('POST', `/api/courses/${id}/enroll`); toast('You are enrolled! 🎉'); pageCourse(id); } catch (e) { toast(e.message); }
    }
    async function leave() {
      if (!confirm('Leave this class? You can enrol again any time.')) return;
      await api('DELETE', `/api/courses/${id}/enroll`);
      toast('You have left the class.');
      pageCourse(id);
    }

    $app.replaceChildren(
      h('a', { class: 'crumb', href: '#/' }, '← All classes'),
      h('div', { class: 'course-head' },
        h('div', { style: 'flex:1;min-width:240px' },
          h('div', { class: 'tags', style: 'margin-bottom:8px' }, h('span', { class: 'tag' }, course.level), !course.published ? h('span', { class: 'tag draft' }, 'Draft') : null, enrolled ? h('span', { class: 'tag ok' }, 'Enrolled') : null),
          h('h1', { style: 'font-size:2.2rem' }, course.title),
          h('p', { class: 'muted', style: 'white-space:pre-wrap' }, course.description)),
        enrolled
          ? h('button', { class: 'btn ghost', onclick: leave }, 'Leave class')
          : h('button', { class: 'btn accent', onclick: enroll }, user ? 'Enrol for free' : 'Register to enrol')),
      h('h2', null, 'Lessons'),
      lessons.length
        ? h('ol', { class: 'lessons' }, lessons.map((l) => lessonView(l, has_access)))
        : h('div', { class: 'empty' }, 'Lessons will be added soon.'));
  }

  // ---------- admin ----------
  async function pageAdmin(tab = 'courses') {
    if (!user) { sessionStorage.setItem('afterLogin', '#/admin'); location.hash = '#/login'; return; }
    if (user.role !== 'admin') { location.hash = '#/'; return; }
    loading();

    const tabs = h('div', { class: 'tabs' },
      ['courses', 'students'].map((t) => h('button', { class: tab === t ? 'on' : '', onclick: () => pageAdmin(t) }, t === 'courses' ? 'Classes' : 'Students')));

    if (tab === 'students') {
      const { students } = await api('GET', '/api/admin/students');
      $app.replaceChildren(
        h('h1', { style: 'font-size:2rem' }, 'Admin'), tabs,
        students.length
          ? h('div', { class: 'panel table-wrap' }, h('table', null,
              h('thead', null, h('tr', null, ['Name', 'Email', 'Joined', 'Classes'].map((x) => h('th', null, x)))),
              h('tbody', null, students.map((s) => h('tr', null, h('td', null, s.name), h('td', null, s.email), h('td', null, new Date(s.created_at.replace(' ', 'T') + 'Z').toLocaleDateString()), h('td', null, s.enrolled_count))))))
          : h('div', { class: 'empty' }, 'No students have registered yet.'));
      return;
    }

    const { courses } = await api('GET', '/api/courses');
    $app.replaceChildren(
      h('h1', { style: 'font-size:2rem' }, 'Admin'), tabs,
      h('div', { class: 'section-head' }, h('h2', null, 'Your classes'), h('a', { class: 'btn accent', href: '#/admin/course/new' }, '+ New class')),
      courses.length
        ? h('div', { class: 'grid' }, courses.map((c) =>
            h('article', { class: 'card' },
              h('div', { class: 'tags' }, h('span', { class: 'tag' }, c.level), h('span', { class: 'tag' }, `${c.lesson_count} lessons`), h('span', { class: 'tag ok' }, `${c.student_count} students`), !c.published ? h('span', { class: 'tag draft' }, 'Draft') : null),
              h('h3', null, c.title),
              h('div', { class: 'foot' }, h('a', { class: 'btn small', href: `#/admin/course/${c.id}` }, 'Manage')))))
        : h('div', { class: 'empty' }, 'No classes yet. Create your first one!'));
  }

  async function pageAdminCourse(idParam) {
    if (!user || user.role !== 'admin') { location.hash = '#/login'; return; }
    loading();
    const isNew = idParam === 'new';
    let course = { title: '', description: '', level: 'Beginner', published: true };
    let lessons = [];
    let students = [];
    if (!isNew) {
      const d = await api('GET', `/api/courses/${idParam}`);
      course = d.course; lessons = d.lessons;
      students = (await api('GET', `/api/admin/courses/${idParam}/students`)).students;
    }

    const err = formError();
    const form = h('form', {
      novalidate: true,
      onsubmit: async (e) => {
        e.preventDefault();
        setError(err, '');
        const fd = new FormData(form);
        const body = { title: fd.get('title'), description: fd.get('description'), level: fd.get('level'), published: fd.get('published') === 'on' };
        try {
          if (isNew) {
            const r = await api('POST', '/api/admin/courses', body);
            toast('Class created. Now add lessons.');
            location.hash = `#/admin/course/${r.id}`;
          } else {
            await api('PUT', `/api/admin/courses/${idParam}`, body);
            toast('Saved.');
            pageAdminCourse(idParam);
          }
        } catch (ex) { setError(err, ex.message); }
      },
    },
      err,
      h('div', { class: 'field' }, h('label', { for: 'c-title' }, 'Class title'), h('input', { id: 'c-title', name: 'title', value: course.title, required: true })),
      h('div', { class: 'field' }, h('label', { for: 'c-desc' }, 'Description'), h('textarea', { id: 'c-desc', name: 'description' }, course.description)),
      h('div', { class: 'row' },
        h('div', { class: 'field' }, h('label', { for: 'c-level' }, 'Level'),
          h('select', { id: 'c-level', name: 'level' }, ['Beginner', 'Intermediate', 'Advanced'].map((l) => h('option', { value: l, selected: course.level === l }, l)))),
        h('div', { class: 'field' }, h('label', null, 'Visibility'),
          h('label', { class: 'check', style: 'margin-top:10px' }, h('input', { type: 'checkbox', name: 'published', checked: course.published }), 'Published (visible to students)'))),
      h('div', { class: 'inline-actions' },
        h('button', { class: 'btn accent', type: 'submit' }, isNew ? 'Create class' : 'Save changes'),
        !isNew ? h('button', { class: 'btn danger', type: 'button', onclick: async () => {
          if (!confirm('Delete this class, its lessons and all enrolments? This cannot be undone.')) return;
          await api('DELETE', `/api/admin/courses/${idParam}`);
          toast('Class deleted.');
          location.hash = '#/admin';
        } }, 'Delete class') : null));

    const parts = [
      h('a', { class: 'crumb', href: '#/admin' }, '← Admin'),
      h('div', { class: 'stack' }, h('div', { class: 'panel' }, h('h2', null, isNew ? 'New class' : 'Class details'), form)),
    ];

    if (!isNew) {
      const lessonsPanel = h('div', { class: 'panel' }, h('h2', null, 'Lessons'));
      const list = h('ol', { class: 'lessons', style: 'margin-bottom:20px' });
      if (!lessons.length) list.append(h('li', { class: 'muted' }, 'No lessons yet.'));
      lessons.forEach((l) => {
        list.append(h('li', { class: 'lesson' },
          h('header', null, h('h3', null, `${l.position}. ${l.title}`),
            h('div', { class: 'inline-actions' },
              h('span', { class: l.type === 'live' ? 'tag live' : 'tag' }, l.type === 'live' ? 'Live' : 'Recorded'),
              h('button', { class: 'btn ghost small', onclick: () => lessonEditor(l) }, 'Edit'),
              h('button', { class: 'btn danger small', onclick: async () => {
                if (!confirm('Delete this lesson?')) return;
                await api('DELETE', `/api/admin/lessons/${l.id}`);
                pageAdminCourse(idParam);
              } }, 'Delete')))));
      });
      const editorHost = h('div');
      lessonsPanel.append(list, editorHost, h('button', { class: 'btn', onclick: () => lessonEditor(null) }, '+ Add lesson'));

      function lessonEditor(l) {
        const e2 = formError();
        const typeSel = h('select', { id: 'l-type', name: 'type' },
          h('option', { value: 'video', selected: !l || l.type === 'video' }, 'Recorded video'),
          h('option', { value: 'live', selected: l && l.type === 'live' }, 'Live session'));
        const videoField = h('div', { class: 'field' }, h('label', { for: 'l-video' }, 'Video link'), h('input', { id: 'l-video', name: 'video_url', type: 'url', placeholder: 'https://youtu.be/…', value: (l && l.video_url) || '' }), h('div', { class: 'hint' }, 'YouTube or Vimeo links play on the page. Unlisted videos work well.'));
        const liveFields = h('div', null,
          h('div', { class: 'field' }, h('label', { for: 'l-meet' }, 'Meeting link'), h('input', { id: 'l-meet', name: 'meeting_url', type: 'url', placeholder: 'https://meet.google.com/…', value: (l && l.meeting_url) || '' })),
          h('div', { class: 'field' }, h('label', { for: 'l-when' }, 'Date and time'), h('input', { id: 'l-when', name: 'starts_at', type: 'datetime-local', value: l ? toLocalInput(l.starts_at) : '' }), h('div', { class: 'hint' }, 'Students see this in their own time zone.')));
        const sync = () => { videoField.hidden = typeSel.value === 'live'; liveFields.hidden = typeSel.value !== 'live'; };
        typeSel.addEventListener('change', sync);

        const f = h('form', {
          novalidate: true, class: 'panel inset',
          onsubmit: async (ev) => {
            ev.preventDefault();
            setError(e2, '');
            const fd = new FormData(f);
            const body = {
              title: fd.get('title'), type: fd.get('type'), notes: fd.get('notes'),
              video_url: fd.get('type') === 'video' ? fd.get('video_url') : '',
              meeting_url: fd.get('type') === 'live' ? fd.get('meeting_url') : '',
              starts_at: fd.get('type') === 'live' && fd.get('starts_at') ? new Date(fd.get('starts_at')).toISOString() : '',
              position: l ? Number(fd.get('position')) || l.position : 0,
            };
            try {
              if (l) await api('PUT', `/api/admin/lessons/${l.id}`, body);
              else await api('POST', `/api/admin/courses/${idParam}/lessons`, body);
              toast('Lesson saved.');
              pageAdminCourse(idParam);
            } catch (ex) { setError(e2, ex.message); }
          },
        },
          h('h3', null, l ? 'Edit lesson' : 'New lesson'), e2,
          h('div', { class: 'row' },
            h('div', { class: 'field' }, h('label', { for: 'l-title' }, 'Lesson title'), h('input', { id: 'l-title', name: 'title', value: l ? l.title : '', required: true })),
            h('div', { class: 'field' }, h('label', { for: 'l-type' }, 'Type'), typeSel)),
          videoField, liveFields,
          l ? h('div', { class: 'field' }, h('label', { for: 'l-pos' }, 'Order (1 = first)'), h('input', { id: 'l-pos', name: 'position', type: 'number', min: 1, value: l.position })) : null,
          h('div', { class: 'field' }, h('label', { for: 'l-notes' }, 'Notes (optional)'), h('textarea', { id: 'l-notes', name: 'notes' }, l ? l.notes : '')),
          h('div', { class: 'inline-actions' },
            h('button', { class: 'btn accent', type: 'submit' }, 'Save lesson'),
            h('button', { class: 'btn ghost', type: 'button', onclick: () => editorHost.replaceChildren() }, 'Cancel')));
        sync();
        editorHost.replaceChildren(f);
        f.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }

      const studentsPanel = h('div', { class: 'panel' },
        h('h2', null, `Enrolled students (${students.length})`),
        students.length
          ? h('div', { class: 'table-wrap' }, h('table', null,
              h('thead', null, h('tr', null, ['Name', 'Email', 'Enrolled'].map((x) => h('th', null, x)))),
              h('tbody', null, students.map((s) => h('tr', null, h('td', null, s.name), h('td', null, s.email), h('td', null, new Date(s.enrolled_at.replace(' ', 'T') + 'Z').toLocaleDateString()))))))
          : h('p', { class: 'muted' }, 'Nobody has enrolled yet.'));

      parts[1].append(lessonsPanel, studentsPanel);
    }
    $app.replaceChildren(...parts);
  }

  // ---------- router ----------
  async function route() {
    renderNav();
    const hash = location.hash || '#/';
    const [, a, b] = hash.split('/');
    try {
      if (hash === '#/' || hash === '') await pageHome();
      else if (a === 'login') pageAuth('login');
      else if (a === 'register') pageAuth('register');
      else if (a === 'dashboard') await pageDashboard();
      else if (a === 'course' && b) await pageCourse(b);
      else if (a === 'admin' && b === 'course') await pageAdminCourse(hash.split('/')[3]);
      else if (a === 'admin') await pageAdmin();
      else await pageHome();
    } catch (e) {
      if (e.status === 401) { user = null; renderNav(); location.hash = '#/login'; return; }
      showError(e);
    }
    window.scrollTo(0, 0);
    $app.focus({ preventScroll: true });
  }

  window.addEventListener('hashchange', route);
  refreshUser().then(route);
})();
