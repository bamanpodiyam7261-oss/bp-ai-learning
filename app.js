
let token = localStorage.getItem("bp_token");
let user = null;
let authMode = "login";
let loginRole = "student";
let chatHistory = [];

const $ = id => document.getElementById(id);

const api = async (url, opts = {}) => {
  const headers = {
    "Content-Type": "application/json",
    ...(opts.headers || {})
  };

  if (token) headers.Authorization = "Bearer " + token;

  const r = await fetch(url, { ...opts, headers });
  const d = await r.json().catch(() => ({}));

  if (!r.ok) throw new Error(d.error || "Request failed");
  return d;
};

function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, c => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[c]));
}

// ---------------- AUTH SYSTEM ----------------

function openAuth(role = "student") {
  loginRole = role;
  authMode = "login";
  syncAuth();
  $("modal").classList.remove("hidden");
}

function syncAuth() {
  $("modalTitle").textContent =
    loginRole === "admin"
      ? "Admin Login"
      : authMode === "login"
        ? "Student Login"
        : "Student Registration";

  $("modalHint").textContent =
    loginRole === "admin"
      ? "केवल Admin account से Login करें।"
      : authMode === "login"
        ? "अपने Student account में Login करें।"
        : "अपना नया Student account बनाएं।";

  $("authName").classList.toggle(
    "hidden", authMode === "login"
  );

  $("authName").required = authMode === "register";

  $("authSubmit").textContent =
    authMode === "login" ? "Login" : "Register";

  $("switchAuth").classList.toggle(
    "hidden", loginRole === "admin"
  );

  $("switchAuth").textContent =
    authMode === "login"
      ? "Create a new student account"
      : "Already have an account? Login";

  $("authMsg").textContent = "";
}

$("adminLoginBtn").onclick = () => openAuth("admin");
$("studentLoginBtn").onclick = () => openAuth("student");

$("closeModal").onclick = () => {
  $("modal").classList.add("hidden");
};

$("switchAuth").onclick = () => {
  authMode = authMode === "login" ? "register" : "login";
  syncAuth();
};

$("authForm").onsubmit = async e => {
  e.preventDefault();

  if (loginRole === "admin" && authMode === "register") {
    $("authMsg").textContent = "Admin Registration बंद है।";
    return;
  }

  try {
    const d = await api("/api/auth/" + authMode, {
      method: "POST",
      body: JSON.stringify({
        name: $("authName").value.trim(),
        email: $("authEmail").value.trim(),
        password: $("authPassword").value
      })
    });

    if (
      (loginRole === "admin" && d.user.role !== "admin") ||
      (loginRole === "student" && d.user.role !== "student")
    ) {
      throw new Error("आपका Account इस Login के लिए अधिकृत नहीं है।");
    }

    token = d.token;
    user = d.user;

    localStorage.setItem("bp_token", token);

    $("modal").classList.add("hidden");
    $("authForm").reset();

    chatHistory = [];
    updateAuth();

  } catch (err) {
    $("authMsg").textContent = err.message;
  }
};


// ---------------- FORGOT PASSWORD OTP ----------------

let otpSent = false;

$("forgotPasswordBtn").onclick = () => {
  if (loginRole === "admin") return;

  $("authForm").classList.add("hidden");
  $("switchAuth").classList.add("hidden");
  $("forgotPasswordBtn").classList.add("hidden");
  $("forgotBox").classList.remove("hidden");

  $("forgotEmail").value = $("authEmail").value;
  $("forgotMsg").textContent = "";
  $("resetForm").classList.add("hidden");
  otpSent = false;
};

$("backToLogin").onclick = () => {
  $("forgotBox").classList.add("hidden");
  $("authForm").classList.remove("hidden");
  $("switchAuth").classList.remove("hidden");
  $("forgotPasswordBtn").classList.remove("hidden");
  $("forgotForm").reset();
  $("resetForm").reset();
  otpSent = false;
};

$("forgotForm").onsubmit = async e => {
  e.preventDefault();

  try {
    $("sendOtpBtn").disabled = true;
    $("forgotMsg").textContent = "OTP भेजा जा रहा है...";

    const d = await api("/api/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({
        email: $("forgotEmail").value.trim()
      })
    });

    otpSent = true;
    $("resetForm").classList.remove("hidden");
    $("forgotMsg").textContent =
      d.message || "यदि Email Registered है तो OTP भेज दिया गया है।";

  } catch (err) {
    $("forgotMsg").textContent = err.message;
  } finally {
    $("sendOtpBtn").disabled = false;
  }
};

$("resetForm").onsubmit = async e => {
  e.preventDefault();

  try {
    const d = await api("/api/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({
        email: $("forgotEmail").value.trim(),
        otp: $("resetOtp").value.trim(),
        newPassword: $("newPassword").value
      })
    });

    $("forgotMsg").textContent =
      d.message || "Password सफलतापूर्वक बदल गया।";

    $("resetForm").reset();

    setTimeout(() => {
  const email = $("forgotEmail").value;

  $("backToLogin").click();

  $("authEmail").value = email;

  $("authMsg").textContent =
    "Password बदल गया। अब नए Password से Login करें।";
}, 1200);


  } catch (err) {
    $("forgotMsg").textContent = err.message;
  }
};

// ---------------- DASHBOARD ----------------

function updateAuth() {
  const loggedIn = !!(token && user);

  $("welcomePage").classList.toggle("hidden", loggedIn);
  $("appMain").classList.toggle("hidden", !loggedIn);
  $("logoutBtn").classList.toggle("hidden", !loggedIn);

  $("studentDashboard").classList.toggle(
    "hidden",
    !(loggedIn && user.role === "student")
  );

  $("admin").classList.toggle(
    "hidden",
    !(loggedIn && user.role === "admin")
  );

  if (loggedIn && user.role === "student") {
    loadCourses();
  }

  if (loggedIn && user.role === "admin") {
    loadAdmin();
  }
}

// ---------------- LOGOUT ----------------

$("logoutBtn").onclick = () => {
  token = null;
  user = null;
  chatHistory = [];

  localStorage.removeItem("bp_token");

  $("authForm").reset();
  $("messages").innerHTML =
    '<div class="bubble bot">नमस्ते! मैं आपका BP AI Tutor हूँ।</div>';

  updateAuth();
};

// ---------------- RESTORE LOGIN ----------------

async function restore() {
  if (!token) {
    updateAuth();
    return;
  }

  try {
    const d = await api("/api/me");
    user = d.user;
  } catch (err) {
    token = null;
    user = null;
    localStorage.removeItem("bp_token");
  }

  updateAuth();
}

// ---------------- COURSES ----------------

async function loadCourses() {
  try {
    const courses = await api("/api/courses");
    renderCourses(courses);

    $("search").oninput = () => {
      const q = $("search").value.toLowerCase();

      renderCourses(
        courses.filter(c =>
          (c.title + c.description + c.category)
            .toLowerCase()
            .includes(q)
        )
      );
    };
  } catch (e) {
    $("courseGrid").textContent = e.message;
  }
}

function renderCourses(list) {
  $("courseGrid").innerHTML = list.map(c => `
    <article class="course">
      <div class="courseicon">✦</div>
      <small>${esc(c.category)} · ${esc(c.level)}</small>
      <h3>${esc(c.title)}</h3>
      <p>${esc(c.description)}</p>
      <button onclick="openCourse(${c.id})">
        Start learning →
      </button>
    </article>
  `).join("") || "<p>No courses found.</p>";
}

async function openCourse(id) {
  try {
    const c = await api("/api/courses/" + id);

    const ok = confirm(
      c.title + "\n\n" +
      c.content +
      "\n\nक्या आपने यह पाठ पूरा कर लिया?"
    );

    if (ok) {
      await api("/api/progress/" + id, {
        method: "POST",
        body: JSON.stringify({ completed: true })
      });

      alert("आपकी Progress सुरक्षित हो गई!");
    }
  } catch (e) {
    alert(e.message);
  }
}

// ---------------- AI TUTOR ----------------

$("chatForm").onsubmit = async e => {
  e.preventDefault();

  if (!user || user.role !== "student") return;

  const message = $("chatInput").value.trim();
  if (!message) return;

  addBubble(message, "mine");
  $("chatInput").value = "";

  const pending = addBubble("सोच रहा हूँ…", "bot");

  try {
    const d = await api("/api/ai/chat", {
      method: "POST",
      body: JSON.stringify({
        message,
        language: $("lang").value,
        history: chatHistory
      })
    });

    pending.textContent =
      d.reply + (d.demo ? "\n\n(Demo response)" : "");

    chatHistory.push(
      { role: "user", content: message },
      { role: "assistant", content: d.reply }
    );

    chatHistory = chatHistory.slice(-8);

  } catch (err) {
    pending.textContent = err.message;
  }
};

function addBubble(text, cls) {
  const el = document.createElement("div");
  el.className = "bubble " + cls;
  el.textContent = text;

  $("messages").appendChild(el);
  $("messages").scrollTop = $("messages").scrollHeight;

  return el;
}

// ---------------- ADMIN DASHBOARD ----------------

async function loadAdmin() {
  try {
    const [s, c, u] = await Promise.all([
      api("/api/admin/stats"),
      api("/api/admin/courses"),
      api("/api/admin/users")
    ]);

    $("adminStats").innerHTML = `
      <div><b>${s.users}</b><span>Students</span></div>
      <div><b>${s.courses}</b><span>Courses</span></div>
      <div><b>${s.completed}</b><span>Completed lessons</span></div>
    `;

    $("adminCourses").innerHTML = c.map(x => `
      <div class="adminrow">
        <span>${esc(x.title)}</span>
        <button onclick="deleteCourse(${x.id})">Delete</button>
      </div>
    `).join("");

    $("adminUsers").innerHTML = u.map(x => `
      <div class="adminrow">
        <span>${esc(x.name)} · ${esc(x.email)}</span>
        <small>${esc(x.role)}</small>
      </div>
    `).join("");

  } catch (e) {
    $("adminMsg").textContent = e.message;
  }
}

$("refreshAdmin").onclick = loadAdmin;

$("addCourse").onclick = async () => {
  try {
    await api("/api/admin/courses", {
      method: "POST",
      body: JSON.stringify({
        title: $("cTitle").value,
        description: $("cDesc").value,
        content: $("cContent").value
      })
    });

    $("adminMsg").textContent = "Course added successfully!";

    $("cTitle").value = "";
    $("cDesc").value = "";
    $("cContent").value = "";

    await loadAdmin();

  } catch (e) {
    $("adminMsg").textContent = e.message;
  }
};

async function deleteCourse(id) {
  if (!confirm("Delete this course?")) return;

  try {
    await api("/api/admin/courses/" + id, {
      method: "DELETE"
    });

    await loadAdmin();

  } catch (e) {
    alert(e.message);
  }
}

// ---------------- START APPLICATION ----------------

restore();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
console.log("BP APP JS LOADED");

window.addEventListener("error", function(e) {
  alert("JavaScript Error: " + e.message);
});
