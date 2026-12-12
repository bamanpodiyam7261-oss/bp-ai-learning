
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

const db = new Database(
  path.join(__dirname, "bp-learning.sqlite")
);

app.set("trust proxy", 1);

const PORT = process.env.PORT || 3000;
const SECRET = process.env.JWT_SECRET;

if (!SECRET) {
  console.error("Set JWT_SECRET in environment variables.");
  process.exit(1);
}

// --------------------
// SECURITY & MIDDLEWARE
// --------------------

app.use(helmet({ contentSecurityPolicy: false }));
app.use(cors());
app.use(express.json({ limit: "30kb" }));

app.use(
  "/api/",
  rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 180,
    standardHeaders: true,
    legacyHeaders: false
  })
);

// --------------------
// DATABASE TABLES
// --------------------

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
// DEFAULT COURSES
// --------------------

const courseCount = db.prepare(
  "SELECT COUNT(*) AS n FROM courses"
).get().n;

if (courseCount === 0) {
  const insert = db.prepare(`
    INSERT INTO courses
    (title, description, language, level, category, content)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  const courses = [
    [
      "कंप्यूटर की बुनियादी जानकारी",
      "कंप्यूटर, इंटरनेट और डिजिटल कौशल की शुरुआत।",
      "Hindi",
      "Beginner",
      "Technology",
      "कंप्यूटर एक इलेक्ट्रॉनिक उपकरण है जो डेटा को प्रोसेस करता है।"
    ],
    [
      "AI और मशीन लर्निंग",
      "Artificial Intelligence को सरल भाषा में समझें।",
      "Hindi",
      "Beginner",
      "AI",
      "AI ऐसी तकनीक है जिससे मशीनें भाषा, चित्र और डेटा जैसे कार्यों में सहायता कर सकती हैं।"
    ],
    [
      "English Speaking Basics",
      "रोजमर्रा की अंग्रेज़ी बातचीत का अभ्यास।",
      "English",
      "Beginner",
      "Language",
      "Start with greetings: Hello, Good morning, How are you?"
    ],
    [
      "वेबसाइट बनाना",
      "HTML, CSS और JavaScript की नींव।",
      "Hindi",
      "Beginner",
      "Technology",
      "HTML पेज का ढाँचा बनाता है। CSS उसका रूप तय करता है। JavaScript इंटरैक्शन जोड़ता है।"
    ],
    [
      "डिजिटल सुरक्षा",
      "ऑनलाइन सुरक्षित रहने के तरीके।",
      "Hindi",
      "Beginner",
      "Digital Skills",
      "मजबूत पासवर्ड रखें। OTP किसी से साझा न करें।"
    ],
    [
      "सामान्य विज्ञान",
      "विज्ञान के मूल सिद्धांत।",
      "Hindi",
      "Beginner",
      "Science",
      "विज्ञान प्रमाण और प्रयोग के आधार पर प्राकृतिक दुनिया को समझने की विधि है।"
    ]
  ];

  courses.forEach(course => insert.run(...course));
}

// --------------------
// AUTHENTICATION
// --------------------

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
  const token = header.startsWith("Bearer ")
    ? header.slice(7)
    : "";

  try {
    req.user = jwt.verify(token, SECRET);
    next();
  } catch {
    return res.status(401).json({
      error: "कृपया दोबारा लॉगिन करें।"
    });
  }
}

function admin(req, res, next) {
  if (req.user.role !== "admin") {
    return res.status(403).json({
      error: "Admin access required"
    });
  }

  next();
}

// --------------------
// EMAIL OTP PASSWORD RESET
// --------------------

const mailer = nodemailer.createTransport({
  host: process.env.SMTP_HOST || "smtp.gmail.com",
  port: Number(process.env.SMTP_PORT || 465),
  secure: String(process.env.SMTP_SECURE).toLowerCase() === "true",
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

  return (
    aBuffer.length === bBuffer.length &&
    aBuffer.length > 0 &&
    crypto.timingSafeEqual(aBuffer, bBuffer)
  );
}

const forgotPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "बहुत अधिक अनुरोध हुए हैं। 15 मिनट बाद फिर कोशिश करें।"
  }
});

const resetPasswordLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: "बहुत अधिक कोशिशें हुई हैं। 15 मिनट बाद फिर कोशिश करें।"
  }
});

// --------------------
// FORGOT PASSWORD
// --------------------

app.post(
  "/api/auth/forgot-password",
  forgotPasswordLimiter,
  async (req, res) => {
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        error: "सही Email दर्ज करें।"
      });
    }

    const genericMessage =
      "यदि यह Email Registered है तो OTP भेज दिया गया है।";

    try {
      const existing = db.prepare(
        "SELECT id FROM users WHERE email = ?"
      ).get(email);

      if (!existing) {
        return res.json({
          ok: true,
          message: genericMessage
        });
      }

      const now = Date.now();

      const previous = db.prepare(
        "SELECT last_sent_at FROM password_resets WHERE email = ?"
      ).get(email);

      if (
        previous &&
        now - previous.last_sent_at < 60 * 1000
      ) {
        return res.status(429).json({
          error: "कृपया नया OTP माँगने से पहले 1 मिनट रुकें।"
        });
      }

      const otp = crypto
        .randomInt(100000, 1000000)
        .toString();

      const otpHash = makeOtpHash(email, otp);

      db.prepare(`
        INSERT INTO password_resets
        (email, otp_hash, expires_at, attempts, last_sent_at)
        VALUES (?, ?, ?, 0, ?)
        ON CONFLICT(email) DO UPDATE SET
          otp_hash = excluded.otp_hash,
          expires_at = excluded.expires_at,
          attempts = 0,
          last_sent_at = excluded.last_sent_at
      `).run(
        email,
        otpHash,
        now + 5 * 60 * 1000,
        now
      );

      await mailer.sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: email,
        subject: "BP AI Learning - Password Reset OTP",
        text:
          `आपका BP AI Learning OTP है: ${otp}\n\n` +
          "यह OTP 5 मिनट तक मान्य है। इसे किसी से साझा न करें।"
      });

      return res.json({
        ok: true,
        message: genericMessage
      });

    } catch (error) {
      console.error("Forgot Password Error:", error.message);

      return res.status(500).json({
        error: "Email भेजने में समस्या हुई। SMTP configuration जाँचें।"
      });
    }
  }
);

// --------------------
// RESET PASSWORD
// --------------------

app.post(
  "/api/auth/reset-password",
  resetPasswordLimiter,
  async (req, res) => {
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();

    const otp = String(req.body?.otp || "").trim();
    const newPassword = String(req.body?.newPassword || "");

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({
        error: "सही Email दर्ज करें।"
      });
    }

    if (!/^\d{6}$/.test(otp)) {
      return res.status(400).json({
        error: "6 अंकों का OTP दर्ज करें।"
      });
    }

    if (newPassword.length < 8 || newPassword.length > 128) {
      return res.status(400).json({
        error: "नया Password 8 से 128 अक्षरों का होना चाहिए।"
      });
    }

    try {
      const record = db.prepare(`
        SELECT * FROM password_resets
        WHERE email = ?
      `).get(email);

      if (!record) {
        return res.status(400).json({
          error: "OTP गलत या समाप्त हो चुका है। नया OTP लें।"
        });
      }

      if (
        Date.now() > record.expires_at ||
        record.attempts >= 5
      ) {
        db.prepare(
          "DELETE FROM password_resets WHERE email = ?"
        ).run(email);

        return res.status(400).json({
          error: "OTP समाप्त हो गया है। नया OTP लें।"
        });
      }

      const submittedHash = makeOtpHash(email, otp);

      if (!safeEqualHex(record.otp_hash, submittedHash)) {
        db.prepare(`
          UPDATE password_resets
          SET attempts = attempts + 1
          WHERE email = ?
        `).run(email);

        return res.status(400).json({
          error: "OTP गलत है। दोबारा जाँचें।"
        });
      }

      const userExists = db.prepare(
        "SELECT id FROM users WHERE email = ?"
      ).get(email);

      if (!userExists) {
        db.prepare(
          "DELETE FROM password_resets WHERE email = ?"
        ).run(email);

        return res.status(400).json({
          error: "Account नहीं मिला।"
        });
      }

      const passwordHash = await bcrypt.hash(
        newPassword,
        12
      );

      const updateUser = db.prepare(
        "UPDATE users SET password = ? WHERE email = ?"
      );

      const deleteOtp = db.prepare(
        "DELETE FROM password_resets WHERE email = ?"
      );

      const finishReset = db.transaction(() => {
        updateUser.run(passwordHash, email);
        deleteOtp.run(email);
      });

      finishReset();

      return res.json({
        ok: true,
        message: "Password सफलतापूर्वक बदल गया। अब नए Password से Login करें।"
      });

    } catch (error) {
      console.error("Password Reset Error:", error.message);

      return res.status(500).json({
        error: "Password बदलते समय समस्या हुई।"
      });
    }
  }
);

// --------------------
// HEALTH CHECK
// --------------------

app.get("/api/health", (req, res) => {
  res.json({
    ok: true,
    app: "BP AI Learning",
    aiConfigured: !!process.env.GEMINI_API_KEY,
    emailConfigured: !!(
      process.env.SMTP_USER &&
      process.env.SMTP_PASS &&
      process.env.SMTP_FROM
    )
  });
});

// --------------------
// STUDENT REGISTER
// --------------------

app.post("/api/auth/register", async (req, res) => {
  const { name, email, password } = req.body || {};

  if (
    typeof name !== "string" ||
    typeof email !== "string" ||
    typeof password !== "string" ||
    !name.trim() ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()) ||
    password.length < 8 ||
    password.length > 128
  ) {
    return res.status(400).json({
      error: "नाम, सही Email और 8 से 128 अक्षरों का Password जरूरी है।"
    });
  }

  try {
    const hash = await bcrypt.hash(password, 12);

    const info = db.prepare(`
      INSERT INTO users(name, email, password)
      VALUES (?, ?, ?)
    `).run(
      name.trim(),
      email.trim().toLowerCase(),
      hash
    );

    const user = db.prepare(`
      SELECT id, name, email, role
      FROM users
      WHERE id = ?
    `).get(info.lastInsertRowid);

    return res.status(201).json({
      ok: true,
      token: tokenFor(user),
      user
    });

  } catch (error) {
    if (String(error.message).includes("UNIQUE")) {
      return res.status(409).json({
        error: "यह Email पहले से Registered है।"
      });
    }

    console.error("Register Error:", error.message);

    return res.status(500).json({
      error: "Registration पूरा नहीं हो सका।"
    });
  }
});

// --------------------
// STUDENT / ADMIN LOGIN
// --------------------

app.post("/api/auth/login", async (req, res) => {
  const { email, password } = req.body || {};

  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    !password
  ) {
    return res.status(400).json({
      error: "Email और Password दर्ज करें।"
    });
  }

  try {
    const user = db.prepare(`
      SELECT id, name, email, password, role
      FROM users
      WHERE email = ?
    `).get(email.trim().toLowerCase());

    if (
      !user ||
      !(await bcrypt.compare(password, user.password))
    ) {
      return res.status(401).json({
        error: "Email या Password गलत है।"
      });
    }

    const safeUser = {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };

    return res.json({
      ok: true,
      token: tokenFor(safeUser),
      user: safeUser
    });

  } catch (error) {
    console.error("Login Error:", error.message);

    return res.status(500).json({
      error: "Login में समस्या हुई।"
    });
  }
});

// --------------------
// CURRENT USER
// --------------------

app.get("/api/me", auth, (req, res) => {
  const user = db.prepare(`
    SELECT id, name, email, role
    FROM users
    WHERE id = ?
  `).get(req.user.id);

  if (!user) {
    return res.status(404).json({
      error: "Account नहीं मिला।"
    });
  }

  res.json({ user });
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

  res.json(courses);
});

app.get("/api/courses/:id", (req, res) => {
  const course = db.prepare(`
    SELECT * FROM courses
    WHERE id = ? AND published = 1
  `).get(req.params.id);

  if (!course) {
    return res.status(404).json({
      error: "कोर्स नहीं मिला"
    });
  }

  res.json(course);
});

// --------------------
// STUDENT PROGRESS
// --------------------

app.post("/api/progress/:id", auth, (req, res) => {
  const id = Number(req.params.id);

  const course = db.prepare(
    "SELECT id FROM courses WHERE id = ?"
  ).get(id);

  if (!course) {
    return res.status(404).json({
      error: "कोर्स नहीं मिला"
    });
  }

  const completed = req.body.completed ? 1 : 0;

  db.prepare(`
    INSERT INTO progress
    (user_id, course_id, completed, updated_at)
    VALUES (?, ?, ?, CURRENT_TIMESTAMP)

    ON CONFLICT(user_id, course_id)
    DO UPDATE SET
      completed = excluded.completed,
      updated_at = CURRENT_TIMESTAMP
  `).run(req.user.id, id, completed);

  res.json({ ok: true });
});

app.get("/api/progress", auth, (req, res) => {
  const progress = db.prepare(`
    SELECT p.course_id, p.completed, p.updated_at, c.title
    FROM progress p
    JOIN courses c ON c.id = p.course_id
    WHERE p.user_id = ?
  `).all(req.user.id);

  res.json(progress);
});

// --------------------
// GEMINI AI TUTOR
// --------------------

app.post(
  "/api/ai/chat",
  rateLimit({
    windowMs: 60 * 1000,
    limit: 12,
    standardHeaders: true,
    legacyHeaders: false
  }),
  async (req, res) => {
    const {
      message,
      language = "Hindi",
      history = []
    } = req.body || {};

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

      const safeHistory = Array.isArray(history)
        ? history.slice(-8)
        : [];

      for (const item of safeHistory) {
        if (
          item &&
          ["user", "assistant"].includes(item.role) &&
          typeof item.content === "string" &&
          item.content.trim()
        ) {
          contents.push({
            role: item.role === "assistant" ? "model" : "user",
            parts: [
              { text: item.content.slice(0, 4000) }
            ]
          });
        }
      }

      contents.push({
        role: "user",
        parts: [
          { text: message.trim() }
        ]
      });

      const model =
        process.env.GEMINI_MODEL || "gemini-2.5-flash";

      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
        {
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
                  String(language).slice(0, 40) +
                  " unless the user asks otherwise. Use simple language, " +
                  "examples and step-by-step explanations."
              }]
            },
            contents,
            generationConfig: {
              temperature: 0.6,
              maxOutputTokens: 2048
            }
          })
        }
      );

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        console.error(
          "Gemini API Error:",
          data.error?.message || response.status
        );

        return res.status(502).json({
          error:
            data.error?.message ||
            "Gemini AI सेवा से जवाब नहीं मिला।"
        });
      }

      const reply = (
        data.candidates?.[0]?.content?.parts || []
      )
        .map(part => part.text || "")
        .join("")
        .trim();

      if (!reply) {
        return res.status(502).json({
          error: "Gemini ने खाली जवाब दिया। दोबारा कोशिश करें।"
        });
      }

      return res.json({
        reply,
        demo: false
      });

    } catch (error) {
      console.error(
        "Gemini Tutor Error:",
        error.message
      );

      return res.status(502).json({
        error:
          "AI सेवा से जवाब नहीं मिला। Render Server Logs जाँचें।"
      });
    }
  }
);

// ============================================
// ADMIN DASHBOARD
// ============================================

// Admin statistics
app.get(
  "/api/admin/stats",
  auth,
  admin,
  (req, res) => {
    const users = db.prepare(`
      SELECT COUNT(*) AS total
      FROM users
      WHERE role = 'student'
    `).get().total;

    const courses = db.prepare(`
      SELECT COUNT(*) AS total
      FROM courses
    `).get().total;

    const completed = db.prepare(`
      SELECT COUNT(*) AS total
      FROM progress
      WHERE completed = 1
    `).get().total;

    res.json({
      users,
      courses,
      completed
    });
  }
);

// All courses for Admin
app.get(
  "/api/admin/courses",
  auth,
  admin,
  (req, res) => {
    const courses = db.prepare(`
      SELECT *
      FROM courses
      ORDER BY id DESC
    `).all();

    res.json(courses);
  }
);

// Add course
app.post(
  "/api/admin/courses",
  auth,
  admin,
  (req, res) => {
    const {
      title,
      description,
      content,
      language,
      level,
      category
    } = req.body || {};

    if (
      typeof title !== "string" ||
      !title.trim() ||
      typeof description !== "string" ||
      !description.trim()
    ) {
      return res.status(400).json({
        error: "Course title और description जरूरी हैं।"
      });
    }

    const result = db.prepare(`
      INSERT INTO courses
      (title, description, content, language, level, category)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      title.trim(),
      description.trim(),
      String(content || ""),
      String(language || "Hindi"),
      String(level || "Beginner"),
      String(category || "General")
    );

    res.status(201).json({
      ok: true,
      id: result.lastInsertRowid
    });
  }
);

// Delete course
app.delete(
  "/api/admin/courses/:id",
  auth,
  admin,
  (req, res) => {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({
        error: "Invalid course ID"
      });
    }

    const remove = db.transaction(() => {
      db.prepare(
        "DELETE FROM progress WHERE course_id = ?"
      ).run(id);

      return db.prepare(
        "DELETE FROM courses WHERE id = ?"
      ).run(id);
    });

    const result = remove();

    if (!result.changes) {
      return res.status(404).json({
        error: "Course नहीं मिला।"
      });
    }

    res.json({ ok: true });
  }
);

// Registered users
app.get(
  "/api/admin/users",
  auth,
  admin,
  (req, res) => {
    const users = db.prepare(`
      SELECT id, name, email, role, created_at
      FROM users
      ORDER BY id DESC
    `).all();

    res.json(users);
  }
);

// ============================================
// ADMIN ACCOUNT SETUP
// ============================================

async function setupAdmin() {
  const email = String(
    process.env.ADMIN_EMAIL || ""
  ).trim().toLowerCase();

  const password = process.env.ADMIN_PASSWORD;
  const name = String(
    process.env.ADMIN_NAME || "BP Admin"
  ).trim();

  if (!email || !password) {
    console.log(
      "ADMIN_EMAIL / ADMIN_PASSWORD not configured."
    );
    return;
  }

  if (password.length < 8 || password.length > 128) {
    console.error(
      "ADMIN_PASSWORD must be 8 to 128 characters."
    );
    return;
  }

  const existing = db.prepare(
    "SELECT id FROM users WHERE email = ?"
  ).get(email);

  const hash = await bcrypt.hash(password, 12);

  if (existing) {
    db.prepare(`
      UPDATE users
      SET name = ?, password = ?, role = 'admin'
      WHERE email = ?
    `).run(name, hash, email);

    console.log("Admin account updated.");
  } else {
    db.prepare(`
      INSERT INTO users(name, email, password, role)
      VALUES (?, ?, ?, 'admin')
    `).run(name, email, hash);

    console.log("Admin account created.");
  }
}

// ============================================
// STATIC WEBSITE FILES
// ============================================

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

app.get("/style.css", (req, res) => {
  res.sendFile(path.join(__dirname, "style.css"));
});

app.get("/app.js", (req, res) => {
  res.sendFile(path.join(__dirname, "app.js"));
});

app.get("/manifest.json", (req, res) => {
  res.sendFile(path.join(__dirname, "manifest.json"));
});

app.get("/sw.js", (req, res) => {
  res.sendFile(path.join(__dirname, "sw.js"));
});

app.get("/bp-logo.png", (req, res) => {
  res.sendFile(path.join(__dirname, "bp-logo.png"));
});

app.get("/bp-icon-192.png", (req, res) => {
  res.sendFile(path.join(__dirname, "bp-icon-192.png"));
});

app.get("/bp-icon-512.png", (req, res) => {
  res.sendFile(path.join(__dirname, "bp-icon-512.png"));
});

// ============================================
// START SERVER
// ============================================

async function startServer() {
  try {
    await setupAdmin();

    app.listen(PORT, "0.0.0.0", () => {
      console.log(
        `BP AI Learning running on port ${PORT}`
      );
    });

  } catch (error) {
    console.error(
      "Server startup error:",
      error.message
    );
    process.exit(1);
  }
}

startServer();
