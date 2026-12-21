require("dotenv").config();

const express = require("express");
const helmet = require("helmet");
const cors = require("cors");
const rateLimit = require("express-rate-limit");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Database = require("better-sqlite3");
const path = require("path");
const crypto = require("crypto");
const nodemailer = require("nodemailer");

const app = express();

const PORT = Number(process.env.PORT) || 3000;
const SECRET = process.env.JWT_SECRET;

if (!SECRET || SECRET.length < 32) {
  console.error("Set a strong JWT_SECRET (at least 32 characters) in environment variables.");
  process.exit(1);
}

app.set("trust proxy", 1);

// --------------------
// DATABASE
// --------------------

// On Render, set DATABASE_PATH to a file on a Persistent Disk (e.g. /var/data/bp-learning.sqlite).
const dbPath = process.env.DATABASE_PATH || path.join(__dirname, "bp-learning.sqlite");
const db = new Database(dbPath);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'student',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS courses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  language TEXT DEFAULT 'Hindi',
  level TEXT DEFAULT 'Beginner',
  category TEXT DEFAULT 'General',
  content TEXT DEFAULT '',
  published INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS progress (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  course_id INTEGER NOT NULL,
  completed INTEGER DEFAULT 0,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(user_id, course_id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(course_id) REFERENCES courses(id)
);

CREATE TABLE IF NOT EXISTS password_resets (
  email TEXT PRIMARY KEY,
  otp_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  last_sent_at INTEGER NOT NULL
);


CREATE TABLE IF NOT EXISTS quizzes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  course_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT DEFAULT '',
  published INTEGER NOT NULL DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(course_id) REFERENCES courses(id)
);
CREATE TABLE IF NOT EXISTS quiz_questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quiz_id INTEGER NOT NULL,
  question TEXT NOT NULL,
  option_a TEXT NOT NULL,
  option_b TEXT NOT NULL,
  option_c TEXT NOT NULL,
  option_d TEXT NOT NULL,
  correct_option TEXT NOT NULL CHECK(correct_option IN ('A','B','C','D')),
  points INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  FOREIGN KEY(quiz_id) REFERENCES quizzes(id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS quiz_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  quiz_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  total_marks INTEGER NOT NULL,
  obtained_marks INTEGER NOT NULL,
  percentage REAL NOT NULL,
  answers_json TEXT NOT NULL DEFAULT '{}',
  submitted_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY(quiz_id) REFERENCES quizzes(id),
  FOREIGN KEY(user_id) REFERENCES users(id)
);

CREATE TABLE IF NOT EXISTS certificates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  certificate_code TEXT UNIQUE NOT NULL,
  user_id INTEGER NOT NULL,
  course_id INTEGER NOT NULL,
  percentage REAL NOT NULL,
  grade TEXT NOT NULL,
  issued_at TEXT DEFAULT CURRENT_TIMESTAMP,
  status TEXT NOT NULL DEFAULT 'valid',
  UNIQUE(user_id, course_id),
  FOREIGN KEY(user_id) REFERENCES users(id),
  FOREIGN KEY(course_id) REFERENCES courses(id)
);
`);

// --------------------
// SECURITY & MIDDLEWARE
// --------------------

app.use(helmet({ contentSecurityPolicy: false }));

// This app is served from the same Render domain by default.
// If a separate frontend domain is used, set CORS_ORIGIN in Render.
if (process.env.CORS_ORIGIN) {
  const allowedOrigins = process.env.CORS_ORIGIN
    .split(",")
    .map(value => value.trim())
    .filter(Boolean);

  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) {
        return callback(null, true);
      }
      return callback(new Error("Origin not allowed by CORS"));
    }
  }));
}

app.use(express.json({ limit: "8mb" }));

const apiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 180,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "बहुत अधिक अनुरोध हुए हैं। थोड़ी देर बाद फिर कोशिश करें।" }
});
app.use("/api/", apiLimiter);

const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "बहुत अधिक Login कोशिशें हुई हैं। 15 मिनट बाद फिर कोशिश करें।" }
});

const registerLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "बहुत अधिक अकाउंट बनाए गए हैं। एक घंटे बाद फिर कोशिश करें।" }
});

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "बहुत अधिक अनुरोध हुए हैं। 15 मिनट बाद फिर कोशिश करें।" }
});

const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "बहुत अधिक कोशिशें हुई हैं। 15 मिनट बाद फिर कोशिश करें।" }
});

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 12,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "AI Tutor पर बहुत अधिक अनुरोध हुए हैं। एक मिनट बाद फिर कोशिश करें।" }
});

// --------------------
// DEFAULT COURSES
// --------------------

const courseCount = db.prepare("SELECT COUNT(*) AS n FROM courses").get().n;

if (courseCount === 0) {
  const insertCourse = db.prepare(`
    INSERT INTO courses
    (title, description, language, level, category, content)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const defaultCourses = [
    [
      "कंप्यूटर की बुनियादी जानकारी",
      "कंप्यूटर, इंटरनेट और डिजिटल कौशल की शुरुआत।",
      "Hindi", "Beginner", "Technology",
      "कंप्यूटर एक इलेक्ट्रॉनिक उपकरण है जो डेटा को प्रोसेस करता है।"
    ],
    [
      "AI और मशीन लर्निंग",
      "Artificial Intelligence को सरल भाषा में समझें।",
      "Hindi", "Beginner", "AI",
      "AI ऐसी तकनीक है जिससे मशीनें भाषा, चित्र और डेटा जैसे कार्यों में सहायता कर सकती हैं।"
    ],
    [
      "English Speaking Basics",
      "रोजमर्रा की अंग्रेज़ी बातचीत का अभ्यास।",
      "English", "Beginner", "Language",
      "Start with greetings: Hello, Good morning, How are you?"
    ],
    [
      "वेबसाइट बनाना",
      "HTML, CSS और JavaScript की नींव।",
      "Hindi", "Beginner", "Technology",
      "HTML पेज का ढाँचा बनाता है। CSS उसका रूप तय करता है। JavaScript इंटरैक्शन जोड़ता है।"
    ],
    [
      "डिजिटल सुरक्षा",
      "ऑनलाइन सुरक्षित रहने के तरीके।",
      "Hindi", "Beginner", "Digital Skills",
      "मजबूत पासवर्ड रखें। OTP किसी से साझा न करें।"
    ],
    [
      "सामान्य विज्ञान",
      "विज्ञान के मूल सिद्धांत।",
      "Hindi", "Beginner", "Science",
      "विज्ञान प्रमाण और प्रयोग के आधार पर प्राकृतिक दुनिया को समझने की विधि है।"
    ]
  ];

  const seedCourses = db.transaction(() => {
    for (const course of defaultCourses) insertCourse.run(...course);
  });
  seedCourses();
}

// --------------------
// HELPERS & AUTH
// --------------------

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function validEmail(email) {
  return email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function tokenFor(user) {
  return jwt.sign(
    {
      id: user.id,
      role: user.role,
      name: user.name,
      email: user.email
    },
    SECRET,
    { expiresIn: "7d" }
  );
}

function auth(req, res, next) {
  const header = req.headers.authorization || "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";

  try {
    req.user = jwt.verify(token, SECRET);
    return next();
  } catch {
    return res.status(401).json({ error: "कृपया दोबारा लॉगिन करें।" });
  }
}

function admin(req, res, next) {
  if (!req.user || req.user.role !== "admin") {
    return res.status(403).json({ error: "Admin access required" });
  }
  return next();
}

function validId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function cleanCourseInput(body) {
  const data = body || {};
  const title = typeof data.title === "string" ? data.title.trim() : "";
  const description = typeof data.description === "string" ? data.description.trim() : "";
  const language = typeof data.language === "string" ? data.language.trim() : "Hindi";
  const level = typeof data.level === "string" ? data.level.trim() : "Beginner";
  const category = typeof data.category === "string" ? data.category.trim() : "General";
  const content = typeof data.content === "string" ? data.content : "";
  const published = data.published === false || data.published === 0 ? 0 : 1;

  if (
    !title || !description ||
    title.length > 200 ||
    description.length > 2000 ||
    language.length > 40 ||
    level.length > 40 ||
    category.length > 80 ||
    content.length > 100000
  ) {
    return null;
  }

  return { title, description, language, level, category, content, published };
}

// --------------------
// EMAIL / OTP PASSWORD RESET
// --------------------

const smtpPort = Number(process.env.SMTP_PORT || 465);
const smtpSecure = process.env.SMTP_SECURE !== undefined
  ? String(process.env.SMTP_SECURE).toLowerCase() === "true"
  : smtpPort === 465;

const mailer = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port: smtpPort,
  secure: smtpSecure,
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS
  },
  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 20000
});

function makeOtpHash(email, otp) {
  return crypto
    .createHmac("sha256", SECRET)
    .update(`${email}:${otp}`)
    .digest("hex");
}

function safeEqualHex(a, b) {
  const aBuffer = Buffer.from(a, "hex");
  const bBuffer = Buffer.from(b, "hex");
  return aBuffer.length === bBuffer.length &&
    aBuffer.length > 0 &&
    crypto.timingSafeEqual(aBuffer, bBuffer);
}

app.post("/api/auth/forgot-password", forgotPasswordLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email);

  if (!validEmail(email)) {
    return res.status(400).json({ error: "कृपया सही ईमेल पता दर्ज करें।" });
  }

  const genericResponse = {
    ok: true,
    message: "यदि यह ईमेल पंजीकृत है, तो OTP भेज दिया जाएगा।"
  };

  const user = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (!user) return res.json(genericResponse);

  const now = Date.now();
  const previous = db.prepare(
    "SELECT last_sent_at FROM password_resets WHERE email = ?"
  ).get(email);

  if (previous && now - previous.last_sent_at < 60 * 1000) {
    return res.status(429).json({ error: "नया OTP मांगने से पहले 1 मिनट रुकें।" });
  }

  if (!process.env.SMTP_USER || !process.env.SMTP_PASS || !process.env.SMTP_FROM) {
    console.error("SMTP environment variables are incomplete.");
    return res.status(503).json({ error: "ईमेल सेवा अभी उपलब्ध नहीं है। कृपया बाद में कोशिश करें।" });
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const otpHash = makeOtpHash(email, otp);
  const expiresAt = now + 5 * 60 * 1000;

  db.prepare(`
    INSERT INTO password_resets
    (email, otp_hash, expires_at, attempts, last_sent_at)
    VALUES (?, ?, ?, 0, ?)
    ON CONFLICT(email) DO UPDATE SET
      otp_hash = excluded.otp_hash,
      expires_at = excluded.expires_at,
      attempts = 0,
      last_sent_at = excluded.last_sent_at
  `).run(email, otpHash, expiresAt, now);

  try {
    await mailer.sendMail({
      from: process.env.SMTP_FROM,
      to: email,
      subject: "BP AI Learning - Password Reset OTP",
      text:
        `आपका BP AI Learning पासवर्ड रीसेट OTP है: ${otp}\n\n` +
        "यह OTP 5 मिनट तक मान्य है।\n" +
        "यदि आपने यह अनुरोध नहीं किया है, तो इस ईमेल को अनदेखा करें।\n" +
        "अपना OTP किसी के साथ साझा न करें।"
    });

    return res.json(genericResponse);
  } catch (error) {
    db.prepare("DELETE FROM password_resets WHERE email = ?").run(email);
    console.error("OTP email sending failed:", error.message);
    return res.status(503).json({
      error: "OTP ईमेल नहीं भेजा जा सका। SMTP सेटिंग जाँचें और फिर कोशिश करें।"
    });
  }
});

app.post("/api/auth/reset-password", resetPasswordLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const otp = String(req.body?.otp || "").trim();
  const newPassword = String(req.body?.newPassword || "");

  if (
    !validEmail(email) ||
    !/^\d{6}$/.test(otp) ||
    newPassword.length < 8 ||
    newPassword.length > 128
  ) {
    return res.status(400).json({
      error: "सही ईमेल, 6 अंकों का OTP और कम से कम 8 अक्षरों का नया पासवर्ड दें।"
    });
  }

  const record = db.prepare(
    "SELECT * FROM password_resets WHERE email = ?"
  ).get(email);

  if (!record || Date.now() > record.expires_at || record.attempts >= 5) {
    db.prepare("DELETE FROM password_resets WHERE email = ?").run(email);
    return res.status(400).json({ error: "OTP गलत या समाप्त हो गया है। नया OTP मांगें।" });
  }

  const suppliedHash = makeOtpHash(email, otp);

  if (!safeEqualHex(record.otp_hash, suppliedHash)) {
    const nextAttempts = record.attempts + 1;

    if (nextAttempts >= 5) {
      db.prepare("DELETE FROM password_resets WHERE email = ?").run(email);
    } else {
      db.prepare("UPDATE password_resets SET attempts = ? WHERE email = ?")
        .run(nextAttempts, email);
    }

    return res.status(400).json({ error: "OTP गलत है। कृपया फिर से जाँचें।" });
  }

  const user = db.prepare("SELECT id FROM users WHERE email = ?").get(email);
  if (!user) {
    db.prepare("DELETE FROM password_resets WHERE email = ?").run(email);
    return res.status(400).json({ error: "पासवर्ड रीसेट नहीं हो सका।" });
  }

  try {
    const passwordHash = await bcrypt.hash(newPassword, 12);

    const completeReset = db.transaction(() => {
      const current = db.prepare(
        "SELECT * FROM password_resets WHERE email = ?"
      ).get(email);

      if (
        !current ||
        current.otp_hash !== record.otp_hash ||
        Date.now() > current.expires_at ||
        current.attempts >= 5
      ) {
        return false;
      }

      db.prepare("UPDATE users SET password = ? WHERE email = ?")
        .run(passwordHash, email);
      db.prepare("DELETE FROM password_resets WHERE email = ?").run(email);
      return true;
    });

    if (!completeReset()) {
      return res.status(400).json({ error: "OTP इस्तेमाल हो चुका है या समाप्त हो गया है। नया OTP मांगें।" });
    }

    return res.json({
      ok: true,
      message: "पासवर्ड सफलतापूर्वक बदल दिया गया है। अब नए पासवर्ड से लॉगिन करें।"
    });
  } catch (error) {
    console.error("Password reset failed:", error.message);
    return res.status(500).json({ error: "पासवर्ड बदलते समय समस्या हुई। कृपया फिर कोशिश करें।" });
  }
});

// --------------------
// HEALTH CHECK
// --------------------

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    app: "BP AI Learning",
    aiConfigured: Boolean(process.env.GEMINI_API_KEY),
    emailConfigured: Boolean(
      process.env.SMTP_USER && process.env.SMTP_PASS && process.env.SMTP_FROM
    )
  });
});

// --------------------
// STUDENT REGISTER
// --------------------

app.post("/api/auth/register", registerLimiter, async (req, res) => {
  const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (
    !name || name.length > 80 ||
    !validEmail(email) ||
    password.length < 8 ||
    password.length > 128
  ) {
    return res.status(400).json({
      error: "नाम, सही ईमेल और 8 से 128 अक्षरों का पासवर्ड दें।"
    });
  }

  try {
    const hash = await bcrypt.hash(password, 12);
    const info = db.prepare(`
      INSERT INTO users(name, email, password)
      VALUES (?, ?, ?)
    `).run(name, email, hash);

    const user = db.prepare(`
      SELECT id, name, email, role
      FROM users WHERE id = ?
    `).get(info.lastInsertRowid);

    return res.json({ token: tokenFor(user), user });
  } catch (error) {
    if (String(error.code || "").includes("SQLITE_CONSTRAINT")) {
      return res.status(409).json({ error: "यह ईमेल पहले से पंजीकृत है।" });
    }
    console.error("Registration error:", error.message);
    return res.status(500).json({ error: "रजिस्ट्रेशन पूरा नहीं हो सका।" });
  }
});

// --------------------
// LOGIN
// --------------------

app.post("/api/auth/login", loginLimiter, async (req, res) => {
  const email = normalizeEmail(req.body?.email);
  const password = typeof req.body?.password === "string" ? req.body.password : "";

  if (!validEmail(email) || !password || password.length > 128) {
    return res.status(400).json({ error: "सही ईमेल और पासवर्ड दर्ज करें।" });
  }

  const user = db.prepare("SELECT * FROM users WHERE email = ?").get(email);

  if (!user || !await bcrypt.compare(password, user.password)) {
    return res.status(401).json({ error: "ईमेल या पासवर्ड गलत है।" });
  }

  const safeUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  };

  return res.json({ token: tokenFor(safeUser), user: safeUser });
});

// --------------------
// CURRENT USER
// --------------------

app.get("/api/me", auth, (req, res) => {
  const user = db.prepare(
    "SELECT id, name, email, role FROM users WHERE id = ?"
  ).get(req.user.id);

  if (!user) return res.status(401).json({ error: "यूज़र मौजूद नहीं है। दोबारा लॉगिन करें।" });
  return res.json({ user });
});

// --------------------
// COURSES
// --------------------

app.get("/api/courses", (req, res) => {
  const courses = db.prepare(`
    SELECT id, title, description, language, level, category
    FROM courses
    WHERE published = 1
    ORDER BY id DESC
  `).all();

  return res.json(courses);
});

app.get("/api/courses/:id", (req, res) => {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ error: "गलत Course ID" });

  const course = db.prepare(`
    SELECT * FROM courses
    WHERE id = ? AND published = 1
  `).get(id);

  if (!course) return res.status(404).json({ error: "कोर्स नहीं मिला" });
  return res.json(course);
});

// --------------------
// STUDENT PROGRESS
// --------------------

app.post("/api/progress/:id", auth, (req, res) => {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ error: "गलत Course ID" });

  const course = db.prepare(
    "SELECT id FROM courses WHERE id = ? AND published = 1"
  ).get(id);

  if (!course) return res.status(404).json({ error: "कोर्स नहीं मिला" });

  const completed = req.body?.completed === true || req.body?.completed === 1 ? 1 : 0;

  db.prepare(`
    INSERT INTO progress (user_id, course_id, completed, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
    ON CONFLICT(user_id, course_id)
    DO UPDATE SET
      completed = excluded.completed,
      updated_at = CURRENT_TIMESTAMP
  `).run(req.user.id, id, completed);

  return res.json({ ok: true });
});

app.get("/api/progress", auth, (req, res) => {
  const progress = db.prepare(`
    SELECT p.course_id, p.completed, p.updated_at, c.title
    FROM progress p
    JOIN courses c ON c.id = p.course_id
    WHERE p.user_id = ?
  `).all(req.user.id);

  return res.json(progress);
});

// --------------------
// DIGITAL CERTIFICATES (40%+ AND COURSE COMPLETED)
// Percentage is entered by Admin after assessment; it is not guessed from lesson completion.
// --------------------
function certificateGrade(percentage) {
  if (percentage >= 90) return "Excellence";
  if (percentage >= 80) return "Distinction";
  if (percentage >= 70) return "First Class";
  if (percentage >= 60) return "Second Class";
  return "Completion";
}

app.get("/api/certificates", auth, (req, res) => {
  const rows = db.prepare(`
    SELECT ce.certificate_code, ce.percentage, ce.grade, ce.issued_at,
           ce.status, c.title AS course_title, u.name AS student_name
    FROM certificates ce
    JOIN courses c ON c.id = ce.course_id
    JOIN users u ON u.id = ce.user_id
    WHERE ce.user_id = ? AND ce.status = 'valid'
    ORDER BY ce.id DESC
  `).all(req.user.id);
  return res.json(rows);
});

app.get("/api/admin/certificates", auth, admin, (req, res) => {
  const rows = db.prepare(`
    SELECT ce.id, ce.certificate_code, ce.percentage, ce.grade, ce.issued_at,
           ce.status, ce.user_id, ce.course_id,
           u.name AS student_name, u.email, c.title AS course_title
    FROM certificates ce
    JOIN users u ON u.id = ce.user_id
    JOIN courses c ON c.id = ce.course_id
    ORDER BY ce.id DESC LIMIT 500
  `).all();
  return res.json(rows);
});

app.post("/api/admin/certificates", auth, admin, (req, res) => {
  const userId = validId(req.body?.userId);
  const courseId = validId(req.body?.courseId);
  if (!userId || !courseId) {
    return res.status(400).json({ error: "विद्यार्थी और कोर्स चुनें।" });
  }
  const student = db.prepare("SELECT id, name FROM users WHERE id = ? AND role = 'student'").get(userId);
  const course = db.prepare("SELECT id, title FROM courses WHERE id = ?").get(courseId);
  if (!student || !course) return res.status(404).json({ error: "विद्यार्थी या कोर्स नहीं मिला।" });
  const progress = db.prepare("SELECT completed FROM progress WHERE user_id = ? AND course_id = ?").get(userId, courseId);
  if (!progress || progress.completed !== 1) {
    return res.status(400).json({ error: "प्रमाण-पत्र के लिए विद्यार्थी को पहले यह कोर्स पूरा करना होगा।" });
  }
  const quizScores = db.prepare(`
    SELECT qa.quiz_id, qa.total_marks, qa.obtained_marks
    FROM quiz_attempts qa
    JOIN (SELECT quiz_id, MAX(id) AS latest_id FROM quiz_attempts WHERE user_id = ? GROUP BY quiz_id) latest
      ON latest.latest_id = qa.id
    JOIN quizzes q ON q.id = qa.quiz_id
    WHERE q.course_id = ?
  `).all(userId, courseId);
  const totalMarks = quizScores.reduce((sum, row) => sum + row.total_marks, 0);
  const obtainedMarks = quizScores.reduce((sum, row) => sum + row.obtained_marks, 0);
  if (!totalMarks) return res.status(400).json({ error: "इस कोर्स का Quiz पूरा करके Submit करना जरूरी है।" });
  const percentage = Math.round((obtainedMarks / totalMarks) * 10000) / 100;
  if (percentage < 40) return res.status(400).json({ error: `Quiz में ${percentage}% अंक हैं। प्रमाण-पत्र के लिए न्यूनतम 40% जरूरी हैं।` });
  const grade = certificateGrade(percentage);
  const code = `BP-${new Date().getFullYear()}-${crypto.randomBytes(4).toString("hex").toUpperCase()}`;
  try {
    const info = db.prepare(`
      INSERT INTO certificates (certificate_code, user_id, course_id, percentage, grade)
      VALUES (?, ?, ?, ?, ?)
    `).run(code, userId, courseId, percentage, grade);
    return res.status(201).json({ ok: true, id: info.lastInsertRowid, certificateCode: code, grade });
  } catch (error) {
    if (String(error.code || "").includes("SQLITE_CONSTRAINT")) {
      return res.status(409).json({ error: "इस विद्यार्थी के लिए इस कोर्स का प्रमाण-पत्र पहले से जारी है।" });
    }
    console.error("Certificate issue error:", error.message);
    return res.status(500).json({ error: "प्रमाण-पत्र जारी नहीं हो सका।" });
  }
});

app.post("/api/admin/certificates/:id/revoke", auth, admin, (req, res) => {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ error: "गलत Certificate ID" });
  const result = db.prepare("UPDATE certificates SET status = 'revoked' WHERE id = ? AND status = 'valid'").run(id);
  if (!result.changes) return res.status(404).json({ error: "सक्रिय प्रमाण-पत्र नहीं मिला।" });
  return res.json({ ok: true });
});

// --------------------
// GEMINI AI TUTOR
// --------------------

app.post("/api/ai/chat", auth, aiLimiter, async (req, res) => {
  const message = req.body?.message;
  const language = typeof req.body?.language === "string"
    ? req.body.language.slice(0, 40)
    : "Hindi";
  const history = req.body?.history;
  const mode = typeof req.body?.mode === "string" ? req.body.mode : "tutor";
  const modeInstruction = mode === "helpdesk"
    ? "You are BP AI Learning Student Help Desk. Your job is to solve student problems immediately and practically. Help with student login, registration, password reset (never ask for or accept passwords/OTPs), finding courses and lessons, quizzes, quiz results, certificates, website navigation, and basic app troubleshooting. Give clear numbered steps in the selected language, ask only one short clarifying question if essential, and offer a safe next step. Do not claim you changed account data, issued certificates, reset passwords, or performed actions. Never ask for passwords, OTPs, API keys, card details, or other secrets. If the issue needs an administrator or account/database access, clearly say so and explain how to contact the site admin. Keep answers friendly, concise, and specific to BP AI Learning."
    : mode === "grammar"
      ? "Run a grammar lesson: ask one short question at a time, correct the learner gently, explain the rule and give one practice example."
      : mode === "speaking"
        ? "Act as a speaking partner: use short natural conversational turns, invite the learner to answer aloud, and correct the transcript constructively. Do not claim to measure pronunciation acoustically."
        : "Teach patiently with examples and step-by-step explanations.";

  if (mode === "helpdesk" && req.user.role !== "student") {
    return res.status(403).json({ error: "Help Desk का उपयोग केवल Student Login से करें।" });
  }

  if (
    typeof message !== "string" ||
    !message.trim() ||
    message.length > 4000
  ) {
    return res.status(400).json({
      error: "कृपया 1 से 4000 अक्षरों के बीच सवाल लिखें।"
    });
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(503).json({
      error: "Gemini API Key सेट नहीं है। Render Environment जाँचें।"
    });
  }

  try {
    const contents = [];
    const safeHistory = Array.isArray(history) ? history.slice(-8) : [];

    for (const item of safeHistory) {
      if (
        item &&
        ["user", "assistant"].includes(item.role) &&
        typeof item.content === "string" &&
        item.content.trim()
      ) {
        contents.push({
          role: item.role === "assistant" ? "model" : "user",
          parts: [{ text: item.content.slice(0, 2000) }]
        });
      }
    }

    contents.push({
      role: "user",
      parts: [{ text: message.trim() }]
    });

    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const apiUrl =
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 30000);

    let response;
    try {
      response = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text:
                "You are BP AI Learning's patient and friendly tutor. " +
                "Explain clearly at beginner level. Reply in " +
                language +
                " unless the user asks otherwise. Use simple language. " + modeInstruction
            }]
          },
          contents,
          generationConfig: {
            temperature: 0.6,
            maxOutputTokens: 2048
          }
        }),
        signal: controller.signal
      });
    } finally {
      clearTimeout(timeout);
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("Gemini API Error:", data.error?.message || response.status);
      return res.status(502).json({
        error: "Gemini AI सेवा से जवाब नहीं मिला। कृपया बाद में कोशिश करें।"
      });
    }

    const reply = (data.candidates?.[0]?.content?.parts || [])
      .map(part => typeof part.text === "string" ? part.text : "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(502).json({ error: "Gemini ने खाली जवाब दिया। दोबारा कोशिश करें।" });
    }

    return res.json({ reply, demo: false });
  } catch (error) {
    console.error("Gemini Tutor Error:", error.message);
    return res.status(502).json({ error: "AI सेवा से जवाब नहीं मिला। Render Server Logs जाँचें।" });
  }
});

// --------------------
// AI SCRIPT GENERATOR (STUDENT LOGIN REQUIRED)
// --------------------
app.post("/api/ai/script", auth, aiLimiter, async (req, res) => {
  if (req.user.role !== "student") {
    return res.status(403).json({ error: "केवल Student इस सुविधा का उपयोग कर सकते हैं।" });
  }
  const topic = typeof req.body?.topic === "string" ? req.body.topic.trim() : "";
  const type = typeof req.body?.type === "string" ? req.body.type.slice(0, 60) : "भाषण";
  const language = typeof req.body?.language === "string" ? req.body.language.slice(0, 40) : "Hindi";
  if (!topic || topic.length > 500) {
    return res.status(400).json({ error: "विषय 1 से 500 अक्षरों में लिखें।" });
  }
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "Gemini API Key सेट नहीं है। Render Environment जाँचें।" });
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: `You are BP AI Learning Script Studio. Create an original, well-structured ${type} in ${language}. Use a suitable title, clear sections and beginner-friendly language. Return only the finished script.` }] },
        contents: [{ role: "user", parts: [{ text: `Create a ${type} about: ${topic}` }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 2500 }
      }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Gemini Script Error:", data.error?.message || response.status);
      return res.status(502).json({ error: "AI Script नहीं बन पाई। थोड़ी देर बाद कोशिश करें।" });
    }
    const reply = (data.candidates?.[0]?.content?.parts || []).map(part => typeof part.text === "string" ? part.text : "").join("").trim();
    if (!reply) return res.status(502).json({ error: "AI ने खाली जवाब दिया। दोबारा कोशिश करें।" });
    return res.json({ reply });
  } catch (error) {
    console.error("Gemini Script Error:", error.message);
    return res.status(502).json({ error: "AI सेवा से जवाब नहीं मिला।" });
  } finally { clearTimeout(timeout); }
});

// --------------------
// LIVEKIT VIDEO CLASSROOM TOKEN
// --------------------
app.post("/api/livekit/token", auth, (req, res) => {
  const apiKey = process.env.LIVEKIT_API_KEY;
  const apiSecret = process.env.LIVEKIT_API_SECRET;
  const livekitUrl = process.env.LIVEKIT_URL;
  if (!apiKey || !apiSecret || !livekitUrl) {
    return res.status(503).json({ error: "LiveKit सेटअप अधूरा है। Render Environment में LIVEKIT_URL, LIVEKIT_API_KEY और LIVEKIT_API_SECRET जोड़ें।" });
  }
  const roomName = String(req.body?.roomName || "").trim();
  if (!/^[a-zA-Z0-9_-]{3,60}$/.test(roomName)) {
    return res.status(400).json({ error: "Room ID में 3-60 अक्षर, नंबर, _ या - रखें।" });
  }
  const identity = `user-${req.user.id}-${req.user.role}`;
  const now = Math.floor(Date.now() / 1000);
  const accessToken = jwt.sign({
    iss: apiKey,
    sub: identity,
    nbf: now - 5,
    exp: now + 60 * 60,
    name: String(req.user.name || identity).slice(0, 80),
    video: { room: roomName, roomJoin: true, canPublish: true, canSubscribe: true, canPublishData: true }
  }, apiSecret, { algorithm: "HS256", noTimestamp: true });
  return res.json({ token: accessToken, serverUrl: livekitUrl, roomName, identity });
});

// --------------------
// GEMINI AUDIO PRONUNCIATION FEEDBACK
// --------------------
app.post("/api/ai/pronunciation", auth, aiLimiter, async (req, res) => {
  if (req.user.role !== "student") return res.status(403).json({ error: "केवल Student इस सुविधा का उपयोग कर सकते हैं।" });
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) return res.status(503).json({ error: "Gemini API Key सेट नहीं है।" });
  const audioBase64 = String(req.body?.audioBase64 || "");
  const mimeType = String(req.body?.mimeType || "audio/webm");
  const language = String(req.body?.language || "Hindi").slice(0, 40);
  const expectedText = String(req.body?.expectedText || "").trim().slice(0, 500);
  if (!audioBase64 || audioBase64.length > 6_500_000 || !/^audio\/(webm|ogg|wav|mpeg|mp4|aac|flac)(;.*)?$/i.test(mimeType)) {
    return res.status(400).json({ error: "कृपया 5 MB से छोटी समर्थित audio recording दें।" });
  }
  const model = process.env.GEMINI_AUDIO_MODEL || process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const apiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
  const prompt = `You are a careful language pronunciation coach. Listen to the attached learner audio. Target language: ${language}. ${expectedText ? `Expected sentence: ${expectedText}.` : "If no expected sentence is provided, transcribe what the learner said."} Return feedback in Hindi with: transcript, clarity score from 0-100 (approximate, not a certified phonetic measurement), words/sounds that may need practice, and 2-3 specific improvement tips. If audio is unclear, say so and do not invent a score. Distinguish accent variation from actual pronunciation errors. Keep feedback supportive.`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [
          { text: prompt },
          { inlineData: { mimeType: mimeType.split(";")[0], data: audioBase64 } }
        ] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1200 }
      }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      console.error("Gemini pronunciation error:", data.error?.message || response.status);
      return res.status(502).json({ error: "Audio का विश्लेषण नहीं हो सका। छोटी recording करके फिर कोशिश करें।" });
    }
    const feedback = (data.candidates?.[0]?.content?.parts || []).map(p => typeof p.text === "string" ? p.text : "").join("").trim();
    if (!feedback) return res.status(502).json({ error: "AI ने audio feedback नहीं दिया। दोबारा कोशिश करें।" });
    return res.json({ feedback });
  } catch (error) {
    console.error("Pronunciation analysis failed:", error.message);
    return res.status(502).json({ error: "Audio analysis सेवा से जवाब नहीं मिला।" });
  } finally { clearTimeout(timeout); }
});

// --------------------
// ADMIN STATS
// --------------------

app.get("/api/admin/stats", auth, admin, (req, res) => {
  return res.json({
    users: db.prepare("SELECT COUNT(*) n FROM users WHERE role='student'").get().n,
    courses: db.prepare("SELECT COUNT(*) n FROM courses").get().n,
    completed: db.prepare("SELECT COUNT(*) n FROM progress WHERE completed=1").get().n
  });
});

// --------------------
// ADMIN COURSE MANAGEMENT
// --------------------

app.get("/api/admin/courses", auth, admin, (req, res) => {
  return res.json(db.prepare("SELECT * FROM courses ORDER BY id DESC").all());
});

app.post("/api/admin/courses", auth, admin, (req, res) => {
  const course = cleanCourseInput(req.body);
  if (!course) return res.status(400).json({ error: "कोर्स की जानकारी सही भरें।" });

  const info = db.prepare(`
    INSERT INTO courses
    (title, description, language, level, category, content, published)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    course.title, course.description, course.language, course.level,
    course.category, course.content, course.published
  );

  return res.json({ ok: true, id: info.lastInsertRowid });
});

app.put("/api/admin/courses/:id", auth, admin, (req, res) => {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ error: "गलत Course ID" });

  const course = cleanCourseInput(req.body);
  if (!course) return res.status(400).json({ error: "कोर्स की जानकारी सही भरें।" });

  const result = db.prepare(`
    UPDATE courses
    SET title = ?, description = ?, language = ?, level = ?,
        category = ?, content = ?, published = ?
    WHERE id = ?
  `).run(
    course.title, course.description, course.language, course.level,
    course.category, course.content, course.published, id
  );

  if (!result.changes) return res.status(404).json({ error: "कोर्स नहीं मिला।" });
  return res.json({ ok: true });
});

app.delete("/api/admin/courses/:id", auth, admin, (req, res) => {
  const id = validId(req.params.id);
  if (!id) return res.status(400).json({ error: "गलत Course ID" });

  const deleteCourse = db.transaction(() => {
    db.prepare("DELETE FROM progress WHERE course_id = ?").run(id);
    return db.prepare("DELETE FROM courses WHERE id = ?").run(id);
  });

  const result = deleteCourse();
  if (!result.changes) return res.status(404).json({ error: "कोर्स नहीं मिला।" });
  return res.json({ ok: true });
});

// --------------------
// ADMIN STUDENT LIST
// --------------------

app.get("/api/admin/users", auth, admin, (req, res) => {
  const users = db.prepare(`
    SELECT id, name, email, role, created_at
    FROM users
    ORDER BY id DESC
    LIMIT 200
  `).all();

  return res.json(users);
});

// --------------------
// QUIZ SYSTEM: ADMIN + AI + STUDENT
// --------------------
function normalizeQuizQuestions(input) {
  if (!Array.isArray(input) || input.length < 1 || input.length > 50) return null;
  const questions = [];
  for (const [index, item] of input.entries()) {
    const q = String(item?.question || '').trim().slice(0, 1000);
    const options = ['A','B','C','D'].map(k => String(item?.['option_' + k.toLowerCase()] ?? item?.options?.[k] ?? '').trim().slice(0, 500));
    const correct = String(item?.correct_option || item?.correct || '').toUpperCase();
    const points = Math.max(1, Math.min(20, Number(item?.points) || 1));
    if (!q || options.some(x => !x) || !['A','B','C','D'].includes(correct)) return null;
    questions.push({ question:q, option_a:options[0], option_b:options[1], option_c:options[2], option_d:options[3], correct_option:correct, points, sort_order:index });
  }
  return questions;
}

app.get('/api/quizzes', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error:'केवल Student Quiz देख सकते हैं।' });
  const rows = db.prepare(`SELECT q.id, q.title, q.description, q.course_id, c.title AS course_title,
    (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id=q.id) AS question_count,
    (SELECT COUNT(*) FROM quiz_attempts qa WHERE qa.quiz_id=q.id AND qa.user_id=?) AS attempts
    FROM quizzes q JOIN courses c ON c.id=q.course_id WHERE q.published=1 AND c.published=1 ORDER BY q.id DESC`).all(req.user.id);
  res.json(rows);
});

app.get('/api/quizzes/:id', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error:'केवल Student Quiz दे सकते हैं।' });
  const id = validId(req.params.id);
  const quiz = db.prepare(`SELECT q.id,q.title,q.description,q.course_id,c.title AS course_title FROM quizzes q JOIN courses c ON c.id=q.course_id WHERE q.id=? AND q.published=1 AND c.published=1`).get(id);
  if (!quiz) return res.status(404).json({ error:'Quiz नहीं मिला।' });
  const questions = db.prepare('SELECT id,question,option_a,option_b,option_c,option_d,points FROM quiz_questions WHERE quiz_id=? ORDER BY sort_order,id').all(id);
  res.json({ ...quiz, questions });
});

app.post('/api/quizzes/:id/submit', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error:'केवल Student Quiz Submit कर सकते हैं।' });
  const id = validId(req.params.id);
  const quiz = db.prepare('SELECT id FROM quizzes WHERE id=? AND published=1').get(id);
  if (!quiz) return res.status(404).json({ error:'Quiz उपलब्ध नहीं है।' });
  const questions = db.prepare('SELECT id,correct_option,points FROM quiz_questions WHERE quiz_id=?').all(id);
  if (!questions.length) return res.status(400).json({ error:'इस Quiz में प्रश्न नहीं हैं।' });
  const answers = req.body?.answers && typeof req.body.answers === 'object' ? req.body.answers : {};
  let total = 0, obtained = 0;
  for (const q of questions) {
    total += q.points;
    if (String(answers[q.id] || '').toUpperCase() === q.correct_option) obtained += q.points;
  }
  const percentage = Math.round((obtained / total) * 10000) / 100;
  const result = db.prepare('INSERT INTO quiz_attempts (quiz_id,user_id,total_marks,obtained_marks,percentage,answers_json) VALUES (?,?,?,?,?,?)')
    .run(id, req.user.id, total, obtained, percentage, JSON.stringify(answers));
  res.status(201).json({ ok:true, attemptId:result.lastInsertRowid, totalMarks:total, obtainedMarks:obtained, percentage });
});

app.get('/api/quiz-results', auth, (req, res) => {
  if (req.user.role !== 'student') return res.status(403).json({ error:'केवल Student अपने परिणाम देख सकते हैं।' });
  res.json(db.prepare(`SELECT qa.id,qa.total_marks,qa.obtained_marks,qa.percentage,qa.submitted_at,q.title AS quiz_title,c.title AS course_title
    FROM quiz_attempts qa JOIN quizzes q ON q.id=qa.quiz_id JOIN courses c ON c.id=q.course_id
    WHERE qa.user_id=? ORDER BY qa.id DESC LIMIT 100`).all(req.user.id));
});

app.get('/api/admin/quizzes', auth, admin, (req, res) => {
  res.json(db.prepare(`SELECT q.id,q.title,q.course_id,q.published,q.created_at,c.title AS course_title,
    (SELECT COUNT(*) FROM quiz_questions qq WHERE qq.quiz_id=q.id) AS question_count
    FROM quizzes q JOIN courses c ON c.id=q.course_id ORDER BY q.id DESC`).all());
});

app.post('/api/admin/quizzes', auth, admin, (req, res) => {
  const courseId = validId(req.body?.courseId);
  const title = String(req.body?.title || '').trim().slice(0,120);
  const questions = normalizeQuizQuestions(req.body?.questions);
  if (!courseId || !title || !questions) return res.status(400).json({ error:'कोर्स, Quiz का नाम और सही प्रश्न/चार विकल्प/उत्तर दर्ज करें।' });
  if (!db.prepare('SELECT id FROM courses WHERE id=?').get(courseId)) return res.status(404).json({ error:'कोर्स नहीं मिला।' });
  const create = db.transaction(() => {
    const quizId = db.prepare('INSERT INTO quizzes (course_id,title,description,published) VALUES (?,?,?,1)').run(courseId,title,String(req.body?.description||'').slice(0,500)).lastInsertRowid;
    const insert = db.prepare('INSERT INTO quiz_questions (quiz_id,question,option_a,option_b,option_c,option_d,correct_option,points,sort_order) VALUES (?,?,?,?,?,?,?,?,?)');
    for (const q of questions) insert.run(quizId,q.question,q.option_a,q.option_b,q.option_c,q.option_d,q.correct_option,q.points,q.sort_order);
    return quizId;
  });
  res.status(201).json({ ok:true, quizId:create(), questionCount:questions.length });
});

app.post('/api/admin/quizzes/ai-generate', auth, admin, async (req, res) => {
  const courseId = validId(req.body?.courseId);
  const title = String(req.body?.title || '').trim().slice(0,120);
  const count = Math.max(3, Math.min(20, Number(req.body?.count) || 5));
  const course = db.prepare('SELECT id,title,description,content,language FROM courses WHERE id=?').get(courseId);
  if (!course || !title) return res.status(400).json({ error:'कोर्स और Quiz का नाम चुनें।' });
  const key = process.env.GEMINI_API_KEY;
  if (!key) return res.status(503).json({ error:'AI Quiz के लिए Render में GEMINI_API_KEY सेट करें।' });
  try {
    const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`;
    const prompt = `Create exactly ${count} multiple-choice questions for this course. Return ONLY valid JSON array, no markdown. Each object: {"question":"...","option_a":"...","option_b":"...","option_c":"...","option_d":"...","correct_option":"A|B|C|D","points":1}. Language: ${course.language || 'Hindi'}. Course: ${course.title}. Description: ${course.description}. Lesson content: ${String(course.content||'').slice(0,7000)}. Questions must be factual and based on course material; use general course knowledge if content is short.`;
    let response;
    for (let attempt=0; attempt<3; attempt++) {
      response = await fetch(url,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':key},body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],generationConfig:{temperature:0.4,responseMimeType:'application/json'}})});
      if (response.ok || ![429,500,502,503,504].includes(response.status) || attempt===2) break;
      await new Promise(resolve=>setTimeout(resolve,700*(attempt+1)));
    }
    const data = await response.json().catch(()=>({}));
    if (!response.ok) return res.status(502).json({ error:data.error?.message || 'AI Quiz नहीं बन पाया।' });
    const raw = data.candidates?.[0]?.content?.parts?.map(p=>p.text||'').join('') || '';
    const parsed = JSON.parse(raw.replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,''));
    const questions = normalizeQuizQuestions(parsed);
    if (!questions || questions.length !== count) return res.status(502).json({ error:'AI ने सही प्रश्न तैयार नहीं किए। दोबारा प्रयास करें।' });
    const create = db.transaction(() => {
      const quizId = db.prepare('INSERT INTO quizzes (course_id,title,description,published) VALUES (?,?,?,1)').run(courseId,title,'AI द्वारा तैयार किया गया Quiz').lastInsertRowid;
      const insert = db.prepare('INSERT INTO quiz_questions (quiz_id,question,option_a,option_b,option_c,option_d,correct_option,points,sort_order) VALUES (?,?,?,?,?,?,?,?,?)');
      for (const q of questions) insert.run(quizId,q.question,q.option_a,q.option_b,q.option_c,q.option_d,q.correct_option,q.points,q.sort_order);
      return quizId;
    });
    res.status(201).json({ok:true,quizId:create(),questionCount:questions.length});
  } catch (error) {
    console.error('AI Quiz error:',error.message);
    res.status(502).json({error:'AI Quiz तैयार नहीं हो पाया। कृपया फिर कोशिश करें।'});
  }
});

app.get('/api/admin/quiz-results', auth, admin, (req, res) => {
  res.json(db.prepare(`SELECT qa.id,qa.total_marks,qa.obtained_marks,qa.percentage,qa.submitted_at,
    u.name AS student_name,u.email,q.title AS quiz_title,c.title AS course_title
    FROM quiz_attempts qa JOIN users u ON u.id=qa.user_id JOIN quizzes q ON q.id=qa.quiz_id JOIN courses c ON c.id=q.course_id
    ORDER BY qa.id DESC LIMIT 500`).all());
});

require("./student-records-routes")(app, { db, auth, admin, validId });
// --------------------
// WEBSITE & STATIC FILES
// --------------------

app.use(express.static(__dirname, {
  index: "index.html",
  setHeaders(res, filePath) {
    if (path.basename(filePath) === "sw.js") {
      res.setHeader("Cache-Control", "no-cache");
    }
  }
}));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.use("/api", (req, res) => {
  res.status(404).json({ error: "API route not found" });
});

// --------------------
// ERROR HANDLER
// --------------------

app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);

  if (error instanceof SyntaxError && error.status === 400 && "body" in error) {
    return res.status(400).json({ error: "गलत JSON डेटा भेजा गया है।" });
  }

  if (error.message === "Origin not allowed by CORS") {
    return res.status(403).json({ error: "यह वेबसाइट इस API का उपयोग नहीं कर सकती।" });
  }

  console.error("Server error:", error.message);
  return res.status(500).json({ error: "Server में समस्या हुई।" });
});

// --------------------
// START SERVER & ADMIN SETUP
// --------------------

async function startServer() {
  try {
    const email = normalizeEmail(process.env.ADMIN_EMAIL);
    const password = process.env.ADMIN_PASSWORD;
    const name = (process.env.ADMIN_NAME || "BP Admin").trim();

    if (email && password) {
      if (!validEmail(email) || password.length < 12 || password.length > 128) {
        throw new Error("ADMIN_EMAIL must be valid and ADMIN_PASSWORD must be 12-128 characters.");
      }

      const existing = db.prepare("SELECT id FROM users WHERE email = ?").get(email);

      if (existing) {
        // Keep the existing password. Do not silently overwrite it on every restart.
        db.prepare("UPDATE users SET role = 'admin' WHERE email = ?").run(email);
        console.log("Configured admin account verified.");
      } else {
        const hash = await bcrypt.hash(password, 12);
        db.prepare(`
          INSERT INTO users(name, email, password, role)
          VALUES (?, ?, ?, 'admin')
        `).run(name || "BP Admin", email, hash);
        console.log("Initial admin account created.");
      }
    } else {
      console.warn("ADMIN_EMAIL / ADMIN_PASSWORD are not configured. Existing admin accounts will remain unchanged.");
    }

    app.listen(PORT, () => {
      console.log(`BP AI Learning running on port ${PORT}`);
    });
  } catch (error) {
    console.error("Server startup failed:", error.message);
    process.exit(1);
  }
}

startServer();
