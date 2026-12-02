const crypto = require('node:crypto');
const path = require('node:path');
const { promisify } = require('node:util');
const express = require('express');
const db = require('./database');

const app = express();
const scrypt = promisify(crypto.scrypt);
const SESSION_DURATION = 7 * 24 * 60 * 60 * 1000;
const PORT = Number(process.env.PORT) || 3000;

app.use(express.json({ limit: '20kb' }));
app.use(
  '/vendor/bootstrap',
  express.static(path.join(__dirname, 'node_modules', 'bootstrap', 'dist'))
);
app.use(express.static(path.join(__dirname, 'public')));

function asyncRoute(handler) {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

function sendError(res, status, message) {
  return res.status(status).json({ error: message });
}

function readCookie(req, name) {
  const prefix = `${name}=`;
  const entry = (req.headers.cookie || '')
    .split(';')
    .map((part) => part.trim())
    .find((part) => part.startsWith(prefix));
  return entry ? entry.slice(prefix.length) : null;
}

function setSessionCookie(res, token) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `sid=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${SESSION_DURATION / 1000}${secure}`
  );
}

function clearSessionCookie(res) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  res.setHeader('Set-Cookie', `sid=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${secure}`);
}

function getRequestUser(req) {
  const token = readCookie(req, 'sid');
  if (!token || !/^[a-f0-9]{64}$/.test(token)) return null;

  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const session = db.prepare(`
    SELECT users.id, users.name, users.email, users.role
    FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ? AND sessions.expires_at > ?
  `).get(tokenHash, Date.now());

  return session || null;
}

function requireAuth(req, res, next) {
  req.user = getRequestUser(req);
  if (!req.user) return sendError(res, 401, 'Please sign in first.');
  next();
}

function requireAdmin(req, res, next) {
  req.user = getRequestUser(req);
  if (!req.user) return sendError(res, 401, 'Please sign in first.');
  if (req.user.role !== 'admin') return sendError(res, 403, 'Administrator access required.');
  next();
}

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

async function passwordMatches(password, storedHash) {
  const [saltHex, hashHex] = storedHash.split(':');
  if (!saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length);
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function createSession(userId, res) {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const expiresAt = Date.now() + SESSION_DURATION;

  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(tokenHash, userId, expiresAt);
  setSessionCookie(res, token);
}

function validId(value) {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}

app.get('/api/me', (req, res) => {
  const user = getRequestUser(req);
  res.json({ user: user ? publicUser(user) : null });
});

app.post('/api/auth/register', asyncRoute(async (req, res) => {
  const { name, email, password } = req.body || {};
  const cleanName = typeof name === 'string' ? name.trim() : '';
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';

  if (cleanName.length < 2 || cleanName.length > 80) {
    return sendError(res, 400, 'Name must be between 2 and 80 characters.');
  }
  if (cleanEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return sendError(res, 400, 'Enter a valid email address.');
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 200) {
    return sendError(res, 400, 'Password must be between 8 and 200 characters.');
  }

  try {
    const result = db.prepare(`
      INSERT INTO users (name, email, password_hash, role)
      VALUES (?, ?, ?, 'client')
    `).run(cleanName, cleanEmail, await hashPassword(password));
    const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?')
      .get(result.lastInsertRowid);
    createSession(user.id, res);
    res.status(201).json({ user });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return sendError(res, 409, 'An account with that email already exists.');
    }
    throw error;
  }
}));

app.post('/api/auth/register-admin', asyncRoute(async (req, res) => {
  const setupKey = process.env.ADMIN_SETUP_KEY;
  const suppliedKey = typeof req.body?.setupKey === 'string' ? req.body.setupKey : '';
  if (!setupKey) return sendError(res, 503, 'Administrator registration is not enabled.');

  const expected = Buffer.from(setupKey);
  const supplied = Buffer.from(suppliedKey);
  if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) {
    return sendError(res, 403, 'The administrator setup code is incorrect.');
  }
  if (db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get()) {
    return sendError(res, 409, 'An administrator account already exists.');
  }

  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (name.length < 2 || name.length > 80) {
    return sendError(res, 400, 'Name must be between 2 and 80 characters.');
  }
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return sendError(res, 400, 'Enter a valid email address.');
  }
  if (password.length < 8 || password.length > 200) {
    return sendError(res, 400, 'Password must be between 8 and 200 characters.');
  }

  try {
    const passwordHash = await hashPassword(password);
    const result = db.transaction(() => {
      if (db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get()) return null;
      return db.prepare(`
        INSERT INTO users (name, email, password_hash, role)
        VALUES (?, ?, ?, 'admin')
      `).run(name, email, passwordHash);
    })();
    if (!result) return sendError(res, 409, 'An administrator account already exists.');
    const user = db.prepare('SELECT id, name, email, role FROM users WHERE id = ?')
      .get(result.lastInsertRowid);
    createSession(user.id, res);
    res.status(201).json({ user });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      return sendError(res, 409, 'An account with that email already exists.');
    }
    throw error;
  }
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);

  if (!user || !(await passwordMatches(password, user.password_hash))) {
    return sendError(res, 401, 'Email or password is incorrect.');
  }

  createSession(user.id, res);
  res.json({ user: publicUser(user) });
}));

app.post('/api/auth/logout', (req, res) => {
  const token = readCookie(req, 'sid');
  if (token && /^[a-f0-9]{64}$/.test(token)) {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/categories', (req, res) => {
  const categories = db.prepare('SELECT id, name FROM categories ORDER BY name').all();
  res.json({ categories });
});

app.get('/api/faq', (req, res) => {
  const search = typeof req.query.search === 'string' ? req.query.search.trim() : '';
  const categoryId = req.query.category ? validId(req.query.category) : null;
  if (req.query.category && !categoryId) return sendError(res, 400, 'Invalid category.');

  const entries = db.prepare(`
    SELECT
      q.id AS question_id,
      q.title,
      q.body AS question,
      q.category_id,
      c.name AS category,
      a.id AS answer_id,
      a.body AS answer,
      COALESCE(SUM(CASE WHEN v.helpful = 1 THEN 1 ELSE 0 END), 0) AS helpful_count,
      COALESCE(SUM(CASE WHEN v.helpful = 0 THEN 1 ELSE 0 END), 0) AS not_helpful_count
    FROM questions q
    JOIN answers a ON a.question_id = q.id
    LEFT JOIN categories c ON c.id = q.category_id
    LEFT JOIN helpful_votes v ON v.answer_id = a.id
    WHERE q.status = 'resolved'
      AND q.is_public = 1
      AND (? = '' OR q.title LIKE '%' || ? || '%' OR q.body LIKE '%' || ? || '%' OR a.body LIKE '%' || ? || '%')
      AND (? IS NULL OR q.category_id = ?)
    GROUP BY a.id
    ORDER BY q.created_at DESC, a.created_at ASC
  `).all(search, search, search, search, categoryId, categoryId);

  res.json({ entries });
});

app.post('/api/answers/:answerId/votes', (req, res) => {
  const answerId = validId(req.params.answerId);
  const helpful = req.body?.helpful;
  if (!answerId || typeof helpful !== 'boolean') {
    return sendError(res, 400, 'Provide a valid answer and a helpful true/false value.');
  }
  if (!db.prepare('SELECT 1 FROM answers WHERE id = ?').get(answerId)) {
    return sendError(res, 404, 'Answer not found.');
  }

  db.prepare('INSERT INTO helpful_votes (answer_id, helpful) VALUES (?, ?)')
    .run(answerId, helpful ? 1 : 0);
  res.status(201).json({ ok: true });
});

app.get('/api/my/questions', requireAuth, (req, res) => {
  const questions = db.prepare(`
    SELECT q.id, q.request_type, q.title, q.body, q.status, q.created_at,
      c.name AS category,
      (SELECT a.body FROM answers a WHERE a.question_id = q.id ORDER BY a.id DESC LIMIT 1) AS latest_answer
    FROM questions q
    LEFT JOIN categories c ON c.id = q.category_id
    WHERE q.user_id = ?
    ORDER BY q.created_at DESC
  `).all(req.user.id);

  res.json({ questions });
});

app.post('/api/questions', requireAuth, (req, res) => {
  const { requestType, title, body } = req.body || {};
  const categoryId = req.body?.categoryId ? validId(req.body.categoryId) : null;
  const cleanTitle = typeof title === 'string' ? title.trim() : '';
  const cleanBody = typeof body === 'string' ? body.trim() : '';

  if (!['question', 'complaint'].includes(requestType)) {
    return sendError(res, 400, 'Choose question or complaint.');
  }
  if (cleanTitle.length < 4 || cleanTitle.length > 160) {
    return sendError(res, 400, 'Title must be between 4 and 160 characters.');
  }
  if (cleanBody.length < 10 || cleanBody.length > 5000) {
    return sendError(res, 400, 'Details must be between 10 and 5000 characters.');
  }
  if (req.body?.categoryId && !categoryId) {
    return sendError(res, 400, 'Invalid category.');
  }
  if (categoryId && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(categoryId)) {
    return sendError(res, 400, 'Category not found.');
  }

  const result = db.prepare(`
    INSERT INTO questions (user_id, category_id, request_type, title, body)
    VALUES (?, ?, ?, ?, ?)
  `).run(req.user.id, categoryId, requestType, cleanTitle, cleanBody);

  res.status(201).json({ id: result.lastInsertRowid });
});

app.get('/api/admin/questions', requireAdmin, (req, res) => {
  const questions = db.prepare(`
    SELECT q.id, q.request_type, q.title, q.body, q.status, q.is_public,
      q.created_at, q.updated_at, q.category_id, c.name AS category,
      u.name AS customer_name, u.email AS customer_email
    FROM questions q
    JOIN users u ON u.id = q.user_id
    LEFT JOIN categories c ON c.id = q.category_id
    ORDER BY q.updated_at DESC, q.id DESC
  `).all();

  const answers = db.prepare(`
    SELECT a.id, a.question_id, a.body, a.created_at, u.name AS admin_name
    FROM answers a
    JOIN users u ON u.id = a.admin_id
    ORDER BY a.created_at ASC
  `).all();

  res.json({
    questions: questions.map((question) => ({
      ...question,
      answers: answers.filter((answer) => answer.question_id === question.id),
    })),
  });
});

app.patch('/api/admin/questions/:questionId', requireAdmin, (req, res) => {
  const questionId = validId(req.params.questionId);
  if (!questionId) return sendError(res, 400, 'Invalid question.');

  const question = db.prepare('SELECT id FROM questions WHERE id = ?').get(questionId);
  if (!question) return sendError(res, 404, 'Question not found.');

  const updates = [];
  const values = [];
  const { status, isPublic, categoryId } = req.body || {};

  if (status !== undefined) {
    if (!['submitted', 'under_review', 'resolved'].includes(status)) {
      return sendError(res, 400, 'Invalid status.');
    }
    updates.push('status = ?');
    values.push(status);
  }
  if (isPublic !== undefined) {
    if (typeof isPublic !== 'boolean') return sendError(res, 400, 'Invalid public setting.');
    updates.push('is_public = ?');
    values.push(isPublic ? 1 : 0);
  }
  if (categoryId !== undefined) {
    const parsedCategoryId = categoryId === null ? null : validId(categoryId);
    if (categoryId !== null && !parsedCategoryId) return sendError(res, 400, 'Invalid category.');
    if (parsedCategoryId && !db.prepare('SELECT 1 FROM categories WHERE id = ?').get(parsedCategoryId)) {
      return sendError(res, 400, 'Category not found.');
    }
    updates.push('category_id = ?');
    values.push(parsedCategoryId);
  }
  if (updates.length === 0) return sendError(res, 400, 'No changes provided.');

  updates.push('updated_at = CURRENT_TIMESTAMP');
  db.prepare(`UPDATE questions SET ${updates.join(', ')} WHERE id = ?`)
    .run(...values, questionId);
  res.json({ ok: true });
});

app.post('/api/admin/questions/:questionId/answers', requireAdmin, (req, res) => {
  const questionId = validId(req.params.questionId);
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (!questionId) return sendError(res, 400, 'Invalid question.');
  if (body.length < 2 || body.length > 5000) {
    return sendError(res, 400, 'Answer must be between 2 and 5000 characters.');
  }
  if (!db.prepare('SELECT 1 FROM questions WHERE id = ?').get(questionId)) {
    return sendError(res, 404, 'Question not found.');
  }

  const result = db.prepare(`
    INSERT INTO answers (question_id, admin_id, body) VALUES (?, ?, ?)
  `).run(questionId, req.user.id, body);
  db.prepare('UPDATE questions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(questionId);
  res.status(201).json({ id: result.lastInsertRowid });
});

app.use('/api', (req, res) => sendError(res, 404, 'API endpoint not found.'));

app.use((error, req, res, next) => {
  console.error(error);
  if (res.headersSent) return next(error);
  sendError(res, 500, 'An unexpected server error occurred.');
});

app.listen(PORT, () => {
  console.log(`Helpdesk is running at http://localhost:${PORT}`);
});
