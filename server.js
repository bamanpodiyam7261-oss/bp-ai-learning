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

const db = new Database(path.join(__dirname, "bp-learning.sqlite"));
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
// GEMINI API RETRY HELPER
// --------------------
// Retries temporary overload, rate-limit, server and network failures.
// Permanent client errors (for example invalid API key) are not retried.
async function geminiRequestWithRetry(apiUrl, apiKey, requestBody, timeoutMs = 30000) {
  const maxAttempts = 3;
  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(apiUrl, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        body: JSON.stringify(requestBody),
        signal: controller.signal
      });
      const data = await response.json().catch(() => ({}));

      if (response.ok || !retryableStatuses.has(response.status) || attempt === maxAttempts) {
        return { response, data, attempts: attempt };
      }

      const retryAfter = Number(response.headers.get("retry-after"));
      const retryAfterMs = Number.isFinite(retryAfter) && retryAfter > 0
        ? Math.min(retryAfter * 1000, 5000)
        : 0;
      const backoffMs = Math.min(1000 * (2 ** (attempt - 1)), 4000);
      const delayMs = Math.max(retryAfterMs, backoffMs + Math.floor(Math.random() * 250));
      console.warn(`Gemini temporary HTTP ${response.status}; retry ${attempt + 1}/${maxAttempts} in ${delayMs}ms.`);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    } catch (error) {
      lastError = error;
      if (attempt === maxAttempts) throw error;
      const delayMs = Math.min(1000 * (2 ** (attempt - 1)), 4000) + Math.floor(Math.random() * 250);
      console.warn(`Gemini network/timeout error; retry ${attempt + 1}/${maxAttempts} in ${delayMs}ms: ${error.message}`);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError || new Error("Gemini request failed after retries");
}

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
// GEMINI AI TUTOR
// --------------------

app.post("/api/ai/chat", auth, aiLimiter, async (req, res) => {
  const message = req.body?.message;
  const language = typeof req.body?.language === "string"
    ? req.body.language.slice(0, 40)
    : "Hindi";
  const history = req.body?.history;
  const mode = typeof req.body?.mode === "string" ? req.body.mode : "tutor";
  const modeInstruction = mode === "grammar"
    ? "Run a grammar lesson: ask one short question at a time, correct the learner gently, explain the rule and give one practice example."
    : mode === "speaking"
      ? "Act as a speaking partner: use short natural conversational turns, invite the learner to answer aloud, and correct the transcript constructively. Do not claim to measure pronunciation acoustically."
      : "Teach patiently with examples and step-by-step explanations.";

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

    const { response, data, attempts } = await geminiRequestWithRetry(
      apiUrl,
      apiKey,
      {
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
      },
      30000
    );
    if (attempts > 1) console.log(`Gemini Tutor succeeded after ${attempts} attempts.`);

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
  try {
    const { response, data, attempts } = await geminiRequestWithRetry(
      apiUrl,
      apiKey,
      {
        systemInstruction: { parts: [{ text: `You are BP AI Learning Script Studio. Create an original, well-structured ${type} in ${language}. Use a suitable title, clear sections and beginner-friendly language. Return only the finished script.` }] },
        contents: [{ role: "user", parts: [{ text: `Create a ${type} about: ${topic}` }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 2500 }
      },
      30000
    );
    if (attempts > 1) console.log(`Gemini Script succeeded after ${attempts} attempts.`);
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
  }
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
  try {
    const { response, data, attempts } = await geminiRequestWithRetry(
      apiUrl,
      apiKey,
      {
        contents: [{ role: "user", parts: [
          { text: prompt },
          { inlineData: { mimeType: mimeType.split(";")[0], data: audioBase64 } }
        ] }],
        generationConfig: { temperature: 0.2, maxOutputTokens: 1200 }
      },
      45000
    );
    if (attempts > 1) console.log(`Gemini Pronunciation succeeded after ${attempts} attempts.`);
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
  }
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
