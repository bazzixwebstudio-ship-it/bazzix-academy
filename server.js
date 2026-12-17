require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const { rateLimit } = require('express-rate-limit');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const path = require('path');
const db = require('./db');

const isProd = process.env.NODE_ENV === 'production';
const PORT = process.env.PORT || 3000;

let JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  if (isProd) {
    console.error('JWT_SECRET is required in production. Set it in your environment.');
    process.exit(1);
  }
  JWT_SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('[dev] No JWT_SECRET set - using a temporary one. Logins reset on restart.');
}

const app = express();
app.set('trust proxy', 1);
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'"],
        styleSrcAttr: ["'unsafe-inline'"], // small style="" tweaks in the page; scripts stay locked down
        imgSrc: ["'self'", 'data:', 'https:'],
        connectSrc: ["'self'"],
        frameSrc: ['https://www.youtube-nocookie.com', 'https://player.vimeo.com'],
        objectSrc: ["'none'"],
        upgradeInsecureRequests: isProd ? [] : null,
      },
    },
  })
);
app.use(express.json({ limit: '50kb' }));
app.use((req, _res, next) => {
  if (!req.body || typeof req.body !== 'object') req.body = {};
  next();
});
app.use(cookieParser());
// The three site files live in ./public, or next to server.js if uploaded without folders.
const fs = require('fs');
const siteDir = fs.existsSync(path.join(__dirname, 'public', 'index.html'))
  ? path.join(__dirname, 'public')
  : __dirname;
app.get('/', (_req, res) => res.sendFile(path.join(siteDir, 'index.html')));
['styles.css', 'app.js', 'logo.png'].forEach((name) => {
  app.get('/' + name, (_req, res) => res.sendFile(path.join(siteDir, name), { maxAge: '1h' }));
});

// ---------- helpers ----------
const clean = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const isEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
const isHttpUrl = (v) => {
  try {
    const u = new URL(v);
    return u.protocol === 'https:' || u.protocol === 'http:';
  } catch {
    return false;
  }
};
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role };
}

function setSession(res, user) {
  const token = jwt.sign({ uid: user.id }, JWT_SECRET, { expiresIn: '14d' });
  res.cookie('token', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    maxAge: 14 * 24 * 60 * 60 * 1000,
  });
}

function loadUser(req, _res, next) {
  const token = req.cookies.token;
  if (token) {
    try {
      const { uid } = jwt.verify(token, JWT_SECRET);
      req.user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(uid) || null;
    } catch {
      req.user = null;
    }
  }
  next();
}
app.use('/api', loadUser);

const requireAuth = (req, res, next) => (req.user ? next() : bad(res, 'Please log in first.', 401));
const requireAdmin = (req, res, next) =>
  req.user && req.user.role === 'admin' ? next() : bad(res, 'Admins only.', 403);

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many attempts. Please try again in a few minutes.' },
});

// ---------- auth ----------
app.post('/api/auth/register', authLimiter, async (req, res) => {
  const name = clean(req.body.name, 80);
  const email = clean(req.body.email, 160).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';

  if (name.length < 2) return bad(res, 'Please enter your full name.');
  if (!isEmail(email)) return bad(res, 'Please enter a valid email address.');
  if (password.length < 8 || password.length > 100)
    return bad(res, 'Password must be at least 8 characters.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email))
    return bad(res, 'An account with this email already exists. Try logging in.', 409);

  const hash = await bcrypt.hash(password, 12);
  const info = db
    .prepare('INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)')
    .run(name, email, hash);
  const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?').get(info.lastInsertRowid);
  setSession(res, user);
  res.status(201).json({ user: publicUser(user) });
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  const email = clean(req.body.email, 160).toLowerCase();
  const password = typeof req.body.password === 'string' ? req.body.password : '';
  const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  // compare even when user is missing, to keep timing similar
  const ok = await bcrypt.compare(password, row ? row.password_hash : '$2a$12$invalidinvalidinvalidinvalidinvalidinvalidinvalidinvalidi');
  if (!row || !ok) return bad(res, 'Incorrect email or password.', 401);
  setSession(res, row);
  res.json({ user: publicUser(row) });
});

app.post('/api/auth/logout', (_req, res) => {
  res.clearCookie('token');
  res.json({ ok: true });
});

app.get('/api/auth/me', (req, res) => res.json({ user: req.user ? publicUser(req.user) : null }));

// Community invite link (e.g. WhatsApp). Only shown to logged-in students.
app.get('/api/config', (req, res) => {
  const url = (process.env.COMMUNITY_URL || '').trim();
  res.json({ community_url: req.user && isHttpUrl(url) ? url : null });
});

// ---------- courses (students) ----------
function courseRows(user, onlyEnrolled = false) {
  const isAdmin = user && user.role === 'admin';
  const uid = user ? user.id : 0;
  return db
    .prepare(
      `SELECT c.id, c.title, c.description, c.level, c.published,
              (SELECT COUNT(*) FROM lessons l WHERE l.course_id = c.id) AS lesson_count,
              (SELECT COUNT(*) FROM enrollments e WHERE e.course_id = c.id) AS student_count,
              EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id = c.id AND e.user_id = ?) AS enrolled
       FROM courses c
       WHERE (? = 1 OR c.published = 1)
       ${onlyEnrolled ? 'AND EXISTS(SELECT 1 FROM enrollments e WHERE e.course_id = c.id AND e.user_id = ?)' : ''}
       ORDER BY c.id DESC`
    )
    .all(...(onlyEnrolled ? [uid, isAdmin ? 1 : 0, uid] : [uid, isAdmin ? 1 : 0]))
    .map((c) => ({ ...c, published: !!c.published, enrolled: !!c.enrolled }));
}

app.get('/api/courses', (req, res) => {
  const rows = courseRows(req.user);
  // student counts are admin-only information
  if (!req.user || req.user.role !== 'admin') rows.forEach((r) => delete r.student_count);
  res.json({ courses: rows });
});

app.get('/api/my-courses', requireAuth, (req, res) => {
  const rows = courseRows(req.user, true);
  rows.forEach((r) => delete r.student_count);
  res.json({ courses: rows });
});

app.get('/api/courses/:id', (req, res) => {
  const course = db.prepare('SELECT * FROM courses WHERE id = ?').get(req.params.id);
  const isAdmin = req.user && req.user.role === 'admin';
  if (!course || (!course.published && !isAdmin)) return bad(res, 'Course not found.', 404);

  const enrolled =
    !!req.user &&
    !!db.prepare('SELECT 1 FROM enrollments WHERE user_id = ? AND course_id = ?').get(req.user.id, course.id);
  const hasAccess = enrolled || isAdmin;

  const lessons = db
    .prepare('SELECT * FROM lessons WHERE course_id = ? ORDER BY position, id')
    .all(course.id)
    .map((l) => {
      const base = { id: l.id, title: l.title, type: l.type, starts_at: l.starts_at, position: l.position };
      // Links and notes are only sent to enrolled students and admins.
      return hasAccess
        ? { ...base, video_url: l.video_url, meeting_url: l.meeting_url, notes: l.notes }
        : base;
    });

  res.json({
    course: { id: course.id, title: course.title, description: course.description, level: course.level, published: !!course.published },
    lessons,
    enrolled,
    has_access: hasAccess,
  });
});

app.post('/api/courses/:id/enroll', requireAuth, (req, res) => {
  const course = db.prepare('SELECT id, published FROM courses WHERE id = ?').get(req.params.id);
  if (!course || !course.published) return bad(res, 'Course not found.', 404);
  db.prepare('INSERT OR IGNORE INTO enrollments (user_id, course_id) VALUES (?, ?)').run(req.user.id, course.id);
  res.json({ ok: true });
});

app.delete('/api/courses/:id/enroll', requireAuth, (req, res) => {
  db.prepare('DELETE FROM enrollments WHERE user_id = ? AND course_id = ?').run(req.user.id, req.params.id);
  res.json({ ok: true });
});

// ---------- admin ----------
function parseCourse(body) {
  const title = clean(body.title, 120);
  const description = clean(body.description, 2000);
  const level = ['Beginner', 'Intermediate', 'Advanced'].includes(body.level) ? body.level : 'Beginner';
  const published = body.published === false || body.published === 0 ? 0 : 1;
  if (title.length < 3) return { error: 'Course title is too short.' };
  return { title, description, level, published };
}

function parseLesson(body) {
  const title = clean(body.title, 140);
  const type = body.type === 'live' ? 'live' : 'video';
  const video_url = clean(body.video_url, 500) || null;
  const meeting_url = clean(body.meeting_url, 500) || null;
  const starts_at = clean(body.starts_at, 40) || null;
  const notes = clean(body.notes, 4000);
  const position = Number.isInteger(body.position) ? body.position : 0;
  if (title.length < 2) return { error: 'Lesson title is too short.' };
  if (video_url && !isHttpUrl(video_url)) return { error: 'Video link must start with http:// or https://' };
  if (meeting_url && !isHttpUrl(meeting_url)) return { error: 'Meeting link must start with http:// or https://' };
  if (starts_at && Number.isNaN(Date.parse(starts_at))) return { error: 'Invalid date/time.' };
  return { title, type, video_url, meeting_url, starts_at, notes, position };
}

app.post('/api/admin/courses', requireAdmin, (req, res) => {
  const c = parseCourse(req.body);
  if (c.error) return bad(res, c.error);
  const info = db
    .prepare('INSERT INTO courses (title, description, level, published) VALUES (?, ?, ?, ?)')
    .run(c.title, c.description, c.level, c.published);
  res.status(201).json({ id: info.lastInsertRowid });
});

app.put('/api/admin/courses/:id', requireAdmin, (req, res) => {
  const c = parseCourse(req.body);
  if (c.error) return bad(res, c.error);
  const info = db
    .prepare('UPDATE courses SET title = ?, description = ?, level = ?, published = ? WHERE id = ?')
    .run(c.title, c.description, c.level, c.published, req.params.id);
  if (!info.changes) return bad(res, 'Course not found.', 404);
  res.json({ ok: true });
});

app.delete('/api/admin/courses/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM courses WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.post('/api/admin/courses/:id/lessons', requireAdmin, (req, res) => {
  if (!db.prepare('SELECT 1 FROM courses WHERE id = ?').get(req.params.id)) return bad(res, 'Course not found.', 404);
  const l = parseLesson(req.body);
  if (l.error) return bad(res, l.error);
  const next = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS n FROM lessons WHERE course_id = ?').get(req.params.id).n;
  const info = db
    .prepare(
      'INSERT INTO lessons (course_id, title, type, video_url, meeting_url, starts_at, notes, position) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(req.params.id, l.title, l.type, l.video_url, l.meeting_url, l.starts_at, l.notes, l.position || next);
  res.status(201).json({ id: info.lastInsertRowid });
});

app.put('/api/admin/lessons/:id', requireAdmin, (req, res) => {
  const l = parseLesson(req.body);
  if (l.error) return bad(res, l.error);
  const info = db
    .prepare(
      'UPDATE lessons SET title = ?, type = ?, video_url = ?, meeting_url = ?, starts_at = ?, notes = ?, position = ? WHERE id = ?'
    )
    .run(l.title, l.type, l.video_url, l.meeting_url, l.starts_at, l.notes, l.position, req.params.id);
  if (!info.changes) return bad(res, 'Lesson not found.', 404);
  res.json({ ok: true });
});

app.delete('/api/admin/lessons/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM lessons WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

app.get('/api/admin/students', requireAdmin, (_req, res) => {
  const students = db
    .prepare(
      `SELECT u.id, u.name, u.email, u.created_at,
              (SELECT COUNT(*) FROM enrollments e WHERE e.user_id = u.id) AS enrolled_count
       FROM users u WHERE u.role = 'student' ORDER BY u.id DESC`
    )
    .all();
  res.json({ students });
});

app.get('/api/admin/courses/:id/students', requireAdmin, (req, res) => {
  const students = db
    .prepare(
      `SELECT u.id, u.name, u.email, e.created_at AS enrolled_at
       FROM enrollments e JOIN users u ON u.id = e.user_id
       WHERE e.course_id = ? ORDER BY e.created_at DESC`
    )
    .all(req.params.id);
  res.json({ students });
});

// ---------- startup seeding ----------
(async function seed() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD, ADMIN_NAME } = process.env;
  if (ADMIN_EMAIL && ADMIN_PASSWORD) {
    const email = ADMIN_EMAIL.toLowerCase();
    if (!db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
      const hash = await bcrypt.hash(ADMIN_PASSWORD, 12);
      db.prepare("INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'admin')").run(
        ADMIN_NAME || 'Bazzix Admin',
        email,
        hash
      );
      console.log(`Admin account created for ${email}`);
    }
  } else if (!db.prepare("SELECT 1 FROM users WHERE role = 'admin'").get()) {
    console.warn('No admin account yet. Set ADMIN_EMAIL and ADMIN_PASSWORD in .env and restart.');
  }

  if (!db.prepare('SELECT 1 FROM courses').get()) {
    const c = db
      .prepare("INSERT INTO courses (title, description, level) VALUES (?, ?, 'Beginner')")
      .run(
        'Welcome to Bazzix Academy',
        'A sample course so you can see how things look. Log in as admin to edit or delete it and add your own classes.'
      );
    db.prepare(
      "INSERT INTO lessons (course_id, title, type, notes, position) VALUES (?, 'Orientation (live)', 'live', 'The meeting link will be added here by your instructor.', 1)"
    ).run(c.lastInsertRowid);
  }
})();

// JSON error handler
app.use((err, _req, res, _next) => {
  if (err.type === 'entity.parse.failed') return bad(res, 'Invalid request.');
  console.error(err);
  res.status(500).json({ error: 'Something went wrong on our side.' });
});

app.listen(PORT, () => console.log(`Bazzix Academy running on http://localhost:${PORT}`));
