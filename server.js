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

// Request a 6-digit OTP. Response does not reveal whether an account exists.
app.post(
  "/api/auth/forgot-password",
  forgotPasswordLimiter,
  async (req, res) => {
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      return res.status(400).json({
        error: "कृपया सही ईमेल पता दर्ज करें।"
      });
    }

    const genericResponse = {
      ok: true,
      message: "यदि यह ईमेल पंजीकृत है, तो OTP भेज दिया जाएगा।"
    };

    const user = db.prepare(
      "SELECT id FROM users WHERE email = ?"
    ).get(email);

    if (!user) {
      return res.json(genericResponse);
    }

    const now = Date.now();
    const previous = db.prepare(
      "SELECT last_sent_at FROM password_resets WHERE email = ?"
    ).get(email);

    if (previous && now - previous.last_sent_at < 60 * 1000) {
      return res.status(429).json({
        error: "नया OTP मांगने से पहले 1 मिनट रुकें।"
      });
    }

    if (
      !process.env.SMTP_USER ||
      !process.env.SMTP_PASS ||
      !process.env.SMTP_FROM
    ) {
      console.error("SMTP environment variables are incomplete.");
      return res.status(503).json({
        error: "ईमेल सेवा अभी उपलब्ध नहीं है। कृपया बाद में कोशिश करें।"
      });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const otpHash = makeOtpHash(email, otp);
    const expiresAt = now + 5 * 60 * 1000;

    // Save the hashed OTP before sending. If email fails, remove it.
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
      db.prepare(
        "DELETE FROM password_resets WHERE email = ?"
      ).run(email);

      console.error("OTP email sending failed:", error.message);
      return res.status(503).json({
        error: "OTP ईमेल नहीं भेजा जा सका। SMTP सेटिंग जाँचें और फिर कोशिश करें।"
      });
    }
  }
);

// Verify OTP and change password.
app.post(
  "/api/auth/reset-password",
  resetPasswordLimiter,
  async (req, res) => {
    const email = String(req.body?.email || "")
      .trim()
      .toLowerCase();
    const otp = String(req.body?.otp || "").trim();
    const newPassword = String(req.body?.newPassword || "");

    if (
      email.length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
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

    if (
      !record ||
      Date.now() > record.expires_at ||
      record.attempts >= 5
    ) {
      db.prepare(
        "DELETE FROM password_resets WHERE email = ?"
      ).run(email);

      return res.status(400).json({
        error: "OTP गलत या समाप्त हो गया है। नया OTP मांगें।"
      });
    }

    const suppliedHash = makeOtpHash(email, otp);

    if (!safeEqualHex(record.otp_hash, suppliedHash)) {
      const nextAttempts = record.attempts + 1;

      if (nextAttempts >= 5) {
        db.prepare(
          "DELETE FROM password_resets WHERE email = ?"
        ).run(email);
      } else {
        db.prepare(`
          UPDATE password_resets
          SET attempts = ?
          WHERE email = ?
        `).run(nextAttempts, email);
      }

      return res.status(400).json({
        error: "OTP गलत है। कृपया फिर से जाँचें।"
      });
    }

    const user = db.prepare(
      "SELECT id FROM users WHERE email = ?"
    ).get(email);

    if (!user) {
      db.prepare(
        "DELETE FROM password_resets WHERE email = ?"
      ).run(email);

      return res.status(400).json({
        error: "पासवर्ड रीसेट नहीं हो सका।"
      });
    }

    try {
      const passwordHash = await bcrypt.hash(newPassword, 12);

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
        message: "पासवर्ड सफलतापूर्वक बदल दिया गया है। अब नए पासवर्ड से लॉगिन करें।"
      });
    } catch (error) {
      console.error("Password reset failed:", error.message);
      return res.status(500).json({
        error: "पासवर्ड बदलते समय समस्या हुई। कृपया फिर कोशिश करें।"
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
      error: "नाम, सही ईमेल और 8 से 128 अक्षरों का पासवर्ड दें।"
    });
  }

  try {
    const hash = await bcrypt.hash(password, 12);

    const info = db.prepare(`
      INSERT INTO users(name, email, password)
      VALUES (?, ?, ?)
    `).run(
      name.trim(),
      email.toLowerCase().trim(),
      hash
    );

    const user = db.prepare(`
      SELECT id, name, email, role
      FROM users WHERE id = ?
    `).get(info.lastInsertRowid);

    res.json({
      token: tokenFor(user),
      user
    });

  } catch (error) {
    if (String(error.code || "").includes("SQLITE_CONSTRAINT")) {
      return res.status(409).json({
        error: "यह ईमेल पहले से पंजीकृत है।"
      });
    }

    console.error("Registration error:", error.message);
    return res.status(500).json({
      error: "रजिस्ट्रेशन पूरा नहीं हो सका।"
    });
  }
});

// --------------------
// LOGIN
// --------------------

app.post("/api/auth/login", async (req, res) => {
  const email = String(req.body?.email || "")
    .toLowerCase()
    .trim();
  const password = String(req.body?.password || "");

  const user = db.prepare(
    "SELECT * FROM users WHERE email = ?"
  ).get(email);

  if (
    !user ||
    !await bcrypt.compare(password, user.password)
  ) {
    return res.status(401).json({
      error: "ईमेल या पासवर्ड गलत है।"
    });
  }

  const safeUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  };

  res.json({
    token: tokenFor(safeUser),
    user: safeUser
  });
});

// --------------------
// CURRENT USER
// --------------------

app.get("/api/me", auth, (req, res) => {
  res.json({ user: req.user });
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
            parts: [{ text: item.content.slice(0, 4000) }]
          });
        }
      }

      contents.push({
        role: "user",
        parts: [{ text: message.trim() }]
      });

      const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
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
          error: data.error?.message || "Gemini AI सेवा से जवाब नहीं मिला।"
        });
      }

      const reply = (data.candidates?.[0]?.content?.parts || [])
        .map(part => part.text || "")
        .join("")
        .trim();

      if (!reply) {
        return res.status(502).json({
          error: "Gemini ने खाली जवाब दिया। दोबारा कोशिश करें।"
        });
      }

      return res.json({ reply, demo: false });

    } catch (error) {
      console.error("Gemini Tutor Error:", error.message);
      return res.status(502).json({
        error: "AI सेवा से जवाब नहीं मिला। Render Server Logs जाँचें।"
      });
    }
  }
);
// --------------------
// ADMIN STATS
// --------------------

app.get(
  "/api/admin/stats",
  auth,
  admin,
  (req, res) => {
    res.json({
      users: db.prepare(
        "SELECT COUNT(*) n FROM users WHERE role='student'"
      ).get().n,

      courses: db.prepare(
        "SELECT COUNT(*) n FROM courses"
      ).get().n,

      completed: db.prepare(
        "SELECT COUNT(*) n FROM progress WHERE completed=1"
      ).get().n
    });
  }
);

// --------------------
// ADMIN COURSE MANAGEMENT
// --------------------

app.get(
  "/api/admin/courses",
  auth,
  admin,
  (req, res) => {
    res.json(
      db.prepare(
        "SELECT * FROM courses ORDER BY id DESC"
      ).all()
    );
  }
);

app.post(
  "/api/admin/courses",
  auth,
  admin,
  (req, res) => {
    const {
      title,
      description,
      language,
      level,
      category,
      content,
      published
    } = req.body || {};

    if (!title || !description) {
      return res.status(400).json({
        error: "शीर्षक और विवरण जरूरी हैं।"
      });
    }

    const info = db.prepare(`
      INSERT INTO courses
      (title, description, language, level, category, content, published)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(
      title,
      description,
      language || "Hindi",
      level || "Beginner",
      category || "General",
      content || "",
      published === false ? 0 : 1
    );

    res.json({
      ok: true,
      id: info.lastInsertRowid
    });
  }
);

app.put(
  "/api/admin/courses/:id",
  auth,
  admin,
  (req, res) => {
    const {
      title,
      description,
      language,
      level,
      category,
      content,
      published
    } = req.body || {};

    if (!title || !description) {
      return res.status(400).json({
        error: "शीर्षक और विवरण जरूरी हैं।"
      });
    }

    db.prepare(`
      UPDATE courses
      SET title = ?,
          description = ?,
          language = ?,
          level = ?,
          category = ?,
          content = ?,
          published = ?
      WHERE id = ?
    `).run(
      title,
      description,
      language || "Hindi",
      level || "Beginner",
      category || "General",
      content || "",
      published ? 1 : 0,
      req.params.id
    );

    res.json({ ok: true });
  }
);

app.delete(
  "/api/admin/courses/:id",
  auth,
  admin,
  (req, res) => {
    db.prepare(
      "DELETE FROM progress WHERE course_id = ?"
    ).run(req.params.id);

    db.prepare(
      "DELETE FROM courses WHERE id = ?"
    ).run(req.params.id);

    res.json({ ok: true });
  }
);

// --------------------
// ADMIN STUDENT LIST
// --------------------

app.get(
  "/api/admin/users",
  auth,
  admin,
  (req, res) => {
    const users = db.prepare(`
      SELECT id, name, email, role, created_at
      FROM users
      ORDER BY id DESC
      LIMIT 200
    `).all();

    res.json(users);
  }
);

// --------------------
// WEBSITE FILES
// --------------------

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
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(path.join(__dirname, "sw.js"));
});

// --------------------
// BP LOGO
// --------------------

app.get("/bp-logo.png", (req, res) => {
  res.sendFile(path.join(__dirname, "bp-logo.png"));
});

// --------------------
// AI TEACHER IMAGES
// --------------------

app.get("/ai-girl-teacher.jpg", (req, res) => {
  res.sendFile(path.join(__dirname, "ai-girl-teacher.jpg"));
});

app.get("/ai-man-teacher.jpg", (req, res) => {
  res.sendFile(path.join(__dirname, "ai-man-teacher.jpg"));
});

// --------------------
// PWA APP ICONS
// --------------------

app.get("/bp-icon-192.png", (req, res) => {
  res.sendFile(
    path.join(__dirname, "bp-icon-192.png")
  );
});

app.get("/bp-icon-512.png", (req, res) => {
  res.sendFile(
    path.join(__dirname, "bp-icon-512.png")
  );
});

// --------------------
// UNKNOWN API ROUTES
// --------------------

app.use("/api", (req, res) => {
  res.status(404).json({
    error: "API route not found"
  });
});

// --------------------
// START SERVER & ADMIN SETUP
// --------------------

async function startServer() {
  try {
    const email = (
      process.env.ADMIN_EMAIL || ""
    ).trim().toLowerCase();

    const password = process.env.ADMIN_PASSWORD;
    const name = process.env.ADMIN_NAME || "BP Admin";

    if (email && password) {
      const existing = db.prepare(
        "SELECT id FROM users WHERE email = ?"
      ).get(email);

      const hash = await bcrypt.hash(password, 12);

      if (existing) {
        db.prepare(`
          UPDATE users
          SET role = 'admin', password = ?
          WHERE email = ?
        `).run(hash, email);

      } else {
        db.prepare(`
          INSERT INTO users(name, email, password, role)
          VALUES (?, ?, ?, 'admin')
        `).run(name, email, hash);
      }

    } else {
      console.warn(
        "Admin credentials are not configured."
      );
    }

    app.listen(PORT, () => {
      console.log(
        `BP AI Learning running on port ${PORT}`
      );
    });

  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
}

startServer();
