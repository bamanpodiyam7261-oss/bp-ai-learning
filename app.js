
"use strict";

// ============================================
// BP AI LEARNING - COMPLETE APP.JS
// Login + OTP + Courses + AI Tutor + Admin
// + BP AI 3D Virtual Teachers + Clean Voice
// ============================================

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

  if (token) {
    headers.Authorization = "Bearer " + token;
  }

  const response = await fetch(url, {
    ...opts,
    headers
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || "Request failed");
  }

  return data;
};

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, char => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  }[char]));
}

function setText(id, value) {
  const element = $(id);
  if (element) element.textContent = value;
}

// ============================================
// AUTH SYSTEM
// ============================================

function openAuth(role = "student") {
  loginRole = role;
  authMode = "login";

  syncAuth();

  if ($("modal")) {
    $("modal").classList.remove("hidden");
  }
}

function syncAuth() {
  if (!$("modalTitle")) return;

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
    "hidden",
    authMode === "login"
  );

  $("authName").required =
    authMode === "register";

  $("authSubmit").textContent =
    authMode === "login" ? "Login" : "Register";

  $("switchAuth").classList.toggle(
    "hidden",
    loginRole === "admin"
  );

  $("switchAuth").textContent =
    authMode === "login"
      ? "Create a new student account"
      : "Already have an account? Login";

  if ($("forgotPasswordBtn")) {
    $("forgotPasswordBtn").classList.toggle(
      "hidden",
      loginRole === "admin" || authMode !== "login"
    );
  }

  setText("authMsg", "");
}

if ($("adminLoginBtn")) {
  $("adminLoginBtn").onclick = () => openAuth("admin");
}

if ($("studentLoginBtn")) {
  $("studentLoginBtn").onclick = () => openAuth("student");
}

if ($("closeModal")) {
  $("closeModal").onclick = () => {
    $("modal").classList.add("hidden");
  };
}

if ($("switchAuth")) {
  $("switchAuth").onclick = () => {
    authMode =
      authMode === "login" ? "register" : "login";

    syncAuth();
  };
}

if ($("authForm")) {
  $("authForm").onsubmit = async event => {
    event.preventDefault();

    if (
      loginRole === "admin" &&
      authMode === "register"
    ) {
      setText("authMsg", "Admin Registration बंद है।");
      return;
    }

    try {
      $("authSubmit").disabled = true;

      const data = await api(
        "/api/auth/" + authMode,
        {
          method: "POST",
          body: JSON.stringify({
            name: $("authName").value.trim(),
            email: $("authEmail").value.trim(),
            password: $("authPassword").value
          })
        }
      );

      if (
        (loginRole === "admin" &&
          data.user.role !== "admin") ||
        (loginRole === "student" &&
          data.user.role !== "student")
      ) {
        throw new Error(
          "आपका Account इस Login के लिए अधिकृत नहीं है।"
        );
      }

      token = data.token;
      user = data.user;

      localStorage.setItem("bp_token", token);

      $("modal").classList.add("hidden");
      $("authForm").reset();

      chatHistory = [];
      updateAuth();

    } catch (error) {
      setText("authMsg", error.message);
    } finally {
      $("authSubmit").disabled = false;
    }
  };
}

// ============================================
// FORGOT PASSWORD - EMAIL OTP
// ============================================

let otpSent = false;

if ($("forgotPasswordBtn")) {
  $("forgotPasswordBtn").onclick = () => {
    if (loginRole === "admin") return;

    $("authForm").classList.add("hidden");
    $("switchAuth").classList.add("hidden");
    $("forgotPasswordBtn").classList.add("hidden");

    $("forgotBox").classList.remove("hidden");

    $("forgotEmail").value =
      $("authEmail").value.trim();

    setText("forgotMsg", "");

    $("resetForm").classList.add("hidden");

    otpSent = false;
  };
}

if ($("backToLogin")) {
  $("backToLogin").onclick = () => {
    $("forgotBox").classList.add("hidden");

    $("authForm").classList.remove("hidden");
    $("switchAuth").classList.remove("hidden");

    if (loginRole !== "admin") {
      $("forgotPasswordBtn").classList.remove("hidden");
    }

    $("forgotForm").reset();
    $("resetForm").reset();

    otpSent = false;
  };
}

if ($("forgotForm")) {
  $("forgotForm").onsubmit = async event => {
    event.preventDefault();

    try {
      $("sendOtpBtn").disabled = true;

      setText("forgotMsg", "OTP भेजा जा रहा है...");

      const data = await api(
        "/api/auth/forgot-password",
        {
          method: "POST",
          body: JSON.stringify({
            email: $("forgotEmail").value.trim()
          })
        }
      );

      otpSent = true;

      $("resetForm").classList.remove("hidden");

      setText(
        "forgotMsg",
        data.message ||
          "यदि Email Registered है तो OTP भेज दिया गया है।"
      );

    } catch (error) {
      setText("forgotMsg", error.message);

    } finally {
      $("sendOtpBtn").disabled = false;
    }
  };
}

if ($("resetForm")) {
  $("resetForm").onsubmit = async event => {
    event.preventDefault();

    if (!otpSent) {
      setText("forgotMsg", "पहले OTP प्राप्त करें।");
      return;
    }

    try {
      const data = await api(
        "/api/auth/reset-password",
        {
          method: "POST",
          body: JSON.stringify({
            email: $("forgotEmail").value.trim(),
            otp: $("resetOtp").value.trim(),
            newPassword: $("newPassword").value
          })
        }
      );

      const email = $("forgotEmail").value.trim();

      setText(
        "forgotMsg",
        data.message || "Password सफलतापूर्वक बदल गया।"
      );

      $("resetForm").reset();

      setTimeout(() => {
        $("backToLogin").click();

        $("authEmail").value = email;

        setText(
          "authMsg",
          "Password बदल गया। अब नए Password से Login करें।"
        );
      }, 1200);

    } catch (error) {
      setText("forgotMsg", error.message);
    }
  };
}

// ============================================
// DASHBOARD
// ============================================

function updateAuth() {
  const loggedIn = !!(token && user);

  if ($("welcomePage")) {
    $("welcomePage").classList.toggle(
      "hidden",
      loggedIn
    );
  }

  if ($("appMain")) {
    $("appMain").classList.toggle(
      "hidden",
      !loggedIn
    );
  }

  if ($("logoutBtn")) {
    $("logoutBtn").classList.toggle(
      "hidden",
      !loggedIn
    );
  }

  if ($("studentDashboard")) {
    $("studentDashboard").classList.toggle(
      "hidden",
      !(loggedIn && user.role === "student")
    );
  }

  if ($("admin")) {
    $("admin").classList.toggle(
      "hidden",
      !(loggedIn && user.role === "admin")
    );
  }

  if (loggedIn && user.role === "student") {
    loadCourses();
    loadStudentCertificates();
    loadStudentQuizzes();
    loadStudentQuizResults();
  }

  if (loggedIn && user.role === "admin") {
    loadAdmin();
  }
}

// ============================================
// LOGOUT
// ============================================

if ($("logoutBtn")) {
  $("logoutBtn").onclick = () => {
    token = null;
    user = null;
    chatHistory = [];
    bpStudioHistory = [];

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }

    localStorage.removeItem("bp_token");

    if ($("authForm")) {
      $("authForm").reset();
    }

    if ($("messages")) {
      $("messages").innerHTML =
        '<div class="bubble bot">नमस्ते! मैं आपका BP AI Tutor हूँ।</div>';
    }

    if ($("bpStudioMessages")) {
      $("bpStudioMessages").innerHTML = "";
    }

    updateAuth();
  };
}

// ============================================
// RESTORE LOGIN
// ============================================

async function restore() {
  if (!token) {
    updateAuth();
    return;
  }

  try {
    const data = await api("/api/me");
    user = data.user;

  } catch (error) {
    token = null;
    user = null;

    localStorage.removeItem("bp_token");
  }

  updateAuth();
}

// ============================================
// COURSES
// ============================================

async function loadCourses() {
  try {
    const courses = await api("/api/courses");

    renderCourses(courses);

    if ($("search")) {
      $("search").oninput = () => {
        const query =
          $("search").value.toLowerCase();

        renderCourses(
          courses.filter(course =>
            (
              course.title +
              course.description +
              course.category
            ).toLowerCase().includes(query)
          )
        );
      };
    }

  } catch (error) {
    setText("courseGrid", error.message);
  }
}

function renderCourses(list) {
  if (!$("courseGrid")) return;

  $("courseGrid").innerHTML =
    list.map(course => `
      <article class="course">
        <div class="courseicon">✦</div>

        <small>
          ${esc(course.category)} · ${esc(course.level)}
        </small>

        <h3>${esc(course.title)}</h3>

        <p>${esc(course.description)}</p>

        <button onclick="openCourse(${Number(course.id)})">
          Start learning →
        </button>
      </article>
    `).join("") || "<p>No courses found.</p>";
}

async function openCourse(id) {
  try {
    const course = await api(
      "/api/courses/" + id
    );

    const completed = confirm(
      course.title +
      "\n\n" +
      course.content +
      "\n\nक्या आपने यह पाठ पूरा कर लिया?"
    );

    if (completed) {
      await api("/api/progress/" + id, {
        method: "POST",
        body: JSON.stringify({
          completed: true
        })
      });

      alert("आपकी Progress सुरक्षित हो गई!");
    }

  } catch (error) {
    alert(error.message);
  }
}

// ============================================
// BP QUIZ SYSTEM
// ============================================
let bpQuizQuestions = [];
let bpActiveQuiz = null;

async function loadStudentQuizzes() {
  if (!$('studentQuizList')) return;
  try {
    const quizzes = await api('/api/quizzes');
    $('studentQuizList').innerHTML = quizzes.map(q => `<div class="adminrow"><span><b>${esc(q.title)}</b><br><small>${esc(q.course_title)} · ${q.question_count} प्रश्न · ${q.attempts} Attempt</small></span><button type="button" onclick="startBPQuiz(${Number(q.id)})">Quiz दें</button></div>`).join('') || '<p>अभी कोई Quiz उपलब्ध नहीं है।</p>';
  } catch(e) { $('studentQuizList').textContent=e.message; }
}

async function startBPQuiz(id) {
  try {
    const quiz = await api('/api/quizzes/'+id);
    bpActiveQuiz = quiz;
    $('bpQuizTake').classList.remove('hidden');
    $('bpQuizTitle').textContent = quiz.title+' · '+quiz.course_title;
    $('bpQuizQuestions').innerHTML = quiz.questions.map((q,i)=>`<fieldset class="adminform"><legend><b>${i+1}. ${esc(q.question)}</b> (${q.points} अंक)</legend>${['A','B','C','D'].map(k=>`<label style="display:block;margin:8px 0"><input type="radio" name="bpq_${q.id}" value="${k}"> ${k}. ${esc(q['option_'+k.toLowerCase()])}</label>`).join('')}</fieldset>`).join('');
    $('bpQuizResult').textContent='';
    $('bpQuizSubmit').disabled=false;
    $('bpQuizTake').scrollIntoView({behavior:'smooth',block:'start'});
  } catch(e) { alert(e.message); }
}

if ($('bpQuizSubmit')) $('bpQuizSubmit').onclick = async () => {
  if (!bpActiveQuiz) return;
  const answers={};
  for (const q of bpActiveQuiz.questions) {
    const selected=document.querySelector(`input[name="bpq_${q.id}"]:checked`);
    if (selected) answers[q.id]=selected.value;
  }
  if (Object.keys(answers).length !== bpActiveQuiz.questions.length && !confirm('कुछ प्रश्न खाली हैं। क्या फिर भी Submit करना है?')) return;
  try {
    const result=await api(`/api/quizzes/${bpActiveQuiz.id}/submit`,{method:'POST',body:JSON.stringify({answers})});
    $('bpQuizResult').innerHTML=`<b>आपका परिणाम</b><br>${result.obtainedMarks} / ${result.totalMarks} अंक<br><strong>${Number(result.percentage).toFixed(2)}%</strong>`;
    $('bpQuizSubmit').disabled=true;
    await loadStudentQuizResults();
  } catch(e) { $('bpQuizResult').textContent=e.message; }
};

async function loadStudentQuizResults() {
  if (!$('studentQuizResults')) return;
  try {
    const rows=await api('/api/quiz-results');
    $('studentQuizResults').innerHTML=rows.map(r=>`<div class="adminrow"><span><b>${esc(r.quiz_title)}</b> · ${esc(r.course_title)}<br><small>${r.obtained_marks}/${r.total_marks} अंक · ${Number(r.percentage).toFixed(2)}% · ${esc(r.submitted_at)}</small></span></div>`).join('') || '<p>अभी कोई परिणाम नहीं है।</p>';
  } catch(e) { $('studentQuizResults').textContent=e.message; }
}

function renderBPQuestionBuilder() {
  if (!$('bpAdminQuestionList')) return;
  $('bpAdminQuestionList').innerHTML=bpQuizQuestions.map((q,i)=>`<div class="adminrow"><span>${i+1}. ${esc(q.question)} <small>(${q.points} अंक · सही उत्तर ${q.correct_option})</small></span><button type="button" onclick="removeBPQuestion(${i})">हटाएँ</button></div>`).join('') || '<p>अभी कोई प्रश्न नहीं जोड़ा गया।</p>';
}
window.removeBPQuestion = index => { bpQuizQuestions.splice(index,1); renderBPQuestionBuilder(); };
if ($('bpAddQuestion')) $('bpAddQuestion').onclick=()=>{
  const q=$('bpQuestionText').value.trim();
  const options={A:$('bpOptionA').value.trim(),B:$('bpOptionB').value.trim(),C:$('bpOptionC').value.trim(),D:$('bpOptionD').value.trim()};
  const correct=$('bpCorrectOption').value;
  const points=Number($('bpQuestionPoints').value)||1;
  if(!q||Object.values(options).some(x=>!x)){setText('bpAdminQuizMsg','प्रश्न और चारों विकल्प भरें।');return;}
  bpQuizQuestions.push({question:q,option_a:options.A,option_b:options.B,option_c:options.C,option_d:options.D,correct_option:correct,points});
  ['bpQuestionText','bpOptionA','bpOptionB','bpOptionC','bpOptionD'].forEach(id=>$(id).value='');
  renderBPQuestionBuilder();setText('bpAdminQuizMsg',`कुल ${bpQuizQuestions.length} प्रश्न जोड़े गए।`);
};

async function loadAdminQuizzes() {
  if (!$('bpAdminQuizCourse')) return;
  try {
    const [courses,quizzes,results]=await Promise.all([api('/api/admin/courses'),api('/api/admin/quizzes'),api('/api/admin/quiz-results')]);
    $('bpAdminQuizCourse').innerHTML=courses.map(c=>`<option value="${Number(c.id)}">${esc(c.title)}</option>`).join('');
    $('bpAdminQuizList').innerHTML=quizzes.map(q=>`<div class="adminrow"><span><b>${esc(q.title)}</b><br><small>${esc(q.course_title)} · ${q.question_count} प्रश्न</small></span></div>`).join('')||'<p>अभी Quiz नहीं बने हैं।</p>';
    $('bpAdminQuizResults').innerHTML=results.map(r=>`<div class="adminrow"><span><b>${esc(r.student_name)}</b> · ${esc(r.quiz_title)}<br><small>${esc(r.course_title)} · ${r.obtained_marks}/${r.total_marks} · ${Number(r.percentage).toFixed(2)}%</small></span></div>`).join('')||'<p>अभी कोई विद्यार्थी Quiz नहीं दिया है।</p>';
  } catch(e) { setText('bpAdminQuizMsg',e.message); }
}

if ($('bpSaveManualQuiz')) $('bpSaveManualQuiz').onclick=async()=>{
  try {
    const title=$('bpAdminQuizTitle').value.trim();
    if(!title||!bpQuizQuestions.length) throw new Error('Quiz का नाम और कम-से-कम एक प्रश्न जोड़ें।');
    const result=await api('/api/admin/quizzes',{method:'POST',body:JSON.stringify({courseId:$('bpAdminQuizCourse').value,title,questions:bpQuizQuestions})});
    bpQuizQuestions=[];renderBPQuestionBuilder();$('bpAdminQuizTitle').value='';setText('bpAdminQuizMsg',`Quiz प्रकाशित हुआ। ${result.questionCount} प्रश्न जोड़े गए।`);await loadAdminQuizzes();
  } catch(e) { setText('bpAdminQuizMsg',e.message); }
};
if ($('bpGenerateAIQuiz')) $('bpGenerateAIQuiz').onclick=async()=>{
  try {
    const title=$('bpAdminQuizTitle').value.trim();if(!title) throw new Error('पहले Quiz का नाम लिखें।');
    $('bpGenerateAIQuiz').disabled=true;setText('bpAdminQuizMsg','AI प्रश्न तैयार कर रहा है...');
    const result=await api('/api/admin/quizzes/ai-generate',{method:'POST',body:JSON.stringify({courseId:$('bpAdminQuizCourse').value,title,count:$('bpAIQuizCount').value})});
    setText('bpAdminQuizMsg',`AI Quiz प्रकाशित हुआ। ${result.questionCount} प्रश्न तैयार हुए।`);await loadAdminQuizzes();
  } catch(e) { setText('bpAdminQuizMsg',e.message); } finally { $('bpGenerateAIQuiz').disabled=false; }
};

// ============================================
// MAIN AI TUTOR
// ============================================

if ($("chatForm")) {
  $("chatForm").onsubmit = async event => {
    event.preventDefault();

    if (!user || user.role !== "student") {
      alert("पहले Student Login करें।");
      return;
    }

    const message =
      $("chatInput").value.trim();

    if (!message) return;

    addBubble(message, "mine");

    $("chatInput").value = "";

    const pending =
      addBubble("सोच रहा हूँ…", "bot");

    try {
      const language =
        $("lang") ? $("lang").value : "Hindi";

      const data = await api(
        "/api/ai/chat",
        {
          method: "POST",
          body: JSON.stringify({
            message,
            language,
            history: chatHistory
          })
        }
      );

      pending.textContent =
        data.reply +
        (data.demo ? "\n\n(Demo response)" : "");

      chatHistory.push(
        { role: "user", content: message },
        { role: "assistant", content: data.reply }
      );

      chatHistory = chatHistory.slice(-8);

      // Speak clean AI response in main tutor
      speakBPTeacher(data.reply, language);

    } catch (error) {
      pending.textContent = error.message;
    }
  };
}


// ============================================
// BP STUDENT HELP DESK - AI CHAT
// ============================================
let bpHelpDeskHistory = [];

function addBPHelpDeskBubble(message, type) {
  const box = $("bpHelpDeskMessages");
  if (!box) return null;

  const bubble = document.createElement("div");
  bubble.className = "bubble " + type;
  bubble.textContent = message;
  box.appendChild(bubble);
  box.scrollTop = box.scrollHeight;
  return bubble;
}

if ($("bpHelpDeskForm")) {
  $("bpHelpDeskForm").addEventListener("submit", async event => {
    event.preventDefault();

    const input = $("bpHelpDeskInput");
    const sendButton = $("bpHelpDeskSend");
    const language = $("bpHelpDeskLanguage")?.value || "Hindi";
    const message = input?.value.trim() || "";

    if (!message) {
      setText("bpHelpDeskStatus", "कृपया पहले अपनी समस्या लिखें।");
      return;
    }

    if (!user || user.role !== "student") {
      setText("bpHelpDeskStatus", "Help Desk इस्तेमाल करने के लिए पहले Student Login करें।");
      return;
    }

    addBPHelpDeskBubble(message, "mine");
    input.value = "";

    const pending = addBPHelpDeskBubble("आपकी समस्या समझ रहा हूँ…", "bot");
    if (sendButton) sendButton.disabled = true;
    setText("bpHelpDeskStatus", "AI सहायता तैयार कर रहा है...");

    try {
      const data = await api("/api/ai/chat", {
        method: "POST",
        body: JSON.stringify({
          mode: "helpdesk",
          message,
          language,
          history: bpHelpDeskHistory
        })
      });

      const reply = data.reply || "माफ़ कीजिए, अभी जवाब प्राप्त नहीं हुआ।";
      if (pending) pending.textContent = reply;

      bpHelpDeskHistory.push(
        { role: "user", content: message },
        { role: "assistant", content: reply }
      );
      bpHelpDeskHistory = bpHelpDeskHistory.slice(-8);

      setText("bpHelpDeskStatus", "जवाब मिल गया। आप आगे सवाल भी पूछ सकते हैं।");
    } catch (error) {
      if (pending) pending.textContent = "समस्या: " + error.message;
      setText("bpHelpDeskStatus", "जवाब नहीं मिल पाया। कृपया दोबारा कोशिश करें।");
    } finally {
      if (sendButton) sendButton.disabled = false;
      if (input) input.focus();
    }
  });
}

function addBubble(message, type) {
  const element = document.createElement("div");

  element.className = "bubble " + type;
  element.textContent = message;

  if ($("messages")) {
    $("messages").appendChild(element);

    $("messages").scrollTop =
      $("messages").scrollHeight;
  }

  return element;
}

// ============================================
// DIGITAL CERTIFICATES
// ============================================

function certificatePrintHtml(certificate) {
  const safe = value => esc(value);
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>BP AI Learning Certificate</title>
  <style>body{font-family:Georgia,serif;background:#eef2f7;padding:24px;color:#172b4d}.cert{max-width:900px;margin:20px auto;background:#fff;border:12px double #b58b36;padding:48px;text-align:center;min-height:520px;box-sizing:border-box}.brand{font: bold 18px Arial;letter-spacing:3px;color:#183c63}.kicker{color:#9a7429;letter-spacing:5px;font: bold 18px Arial;margin-top:42px}.name{font-size:38px;color:#183c63;border-bottom:1px solid #c9a85d;display:inline-block;padding:10px 35px}.course{font-size:24px;font-weight:bold}.score{font-size:34px;color:#9a7429;font-weight:bold}.meta{display:flex;justify-content:space-between;margin-top:55px;font:13px Arial}.print{display:block;margin:18px auto;padding:12px 24px;background:#183c63;color:#fff;border:0;border-radius:8px}@media print{body{background:#fff;padding:0}.cert{margin:0;max-width:none;min-height:95vh}.print{display:none}}</style></head><body><div class="cert"><div class="brand">BP AI LEARNING</div><div class="kicker">CERTIFICATE OF ACHIEVEMENT</div><p>This certificate is proudly presented to</p><div class="name">${safe(certificate.student_name || user?.name || "Student")}</div><p>For successfully completing</p><div class="course">${safe(certificate.course_title)}</div><p>with an assessment score of</p><div class="score">${Number(certificate.percentage).toFixed(2)}% · ${safe(certificate.grade)}</div><div class="meta"><span>Certificate ID: ${safe(certificate.certificate_code)}</span><span>Issued: ${safe(certificate.issued_at || new Date().toLocaleDateString())}</span></div></div><button class="print" onclick="window.print()">Print / Save as PDF</button></body></html>`;
}

function openCertificate(certificate) {
  const win = window.open("", "_blank");
  if (!win) { alert("Certificate खोलने के लिए pop-up अनुमति दें।"); return; }
  win.document.open();
  win.document.write(certificatePrintHtml(certificate));
  win.document.close();
}

async function loadStudentCertificates() {
  if (!$('studentCertificatesList')) return;
  try {
    const certificates = await api('/api/certificates');
    $('studentCertificatesList').innerHTML = certificates.length ? certificates.map((c, i) => `
      <div class="adminrow"><span><b>${esc(c.course_title)}</b><br><small>${Number(c.percentage).toFixed(2)}% · ${esc(c.grade)} · ${esc(c.certificate_code)}</small></span>
      <button type="button" onclick="openCertificateFromStudent(${i})">View / PDF</button></div>`).join('') : '<p>अभी कोई प्रमाण-पत्र जारी नहीं हुआ है। कोर्स पूरा करें और 40% या अधिक अंक प्राप्त करें।</p>';
    window.bpStudentCertificates = certificates;
  } catch (error) { $('studentCertificatesList').textContent = error.message; }
}

window.openBPCertificate = openCertificate;
window.openCertificateFromStudent = index => {
  const certificate = window.bpStudentCertificates?.[index];
  if (certificate) openCertificate(certificate);
};

async function loadAdminCertificates(users, courses) {
  if (!$('certificateStudent') || !$('certificateCourse')) return;
  $('certificateStudent').innerHTML = '<option value="">Student चुनें</option>' + users.filter(u => u.role === 'student').map(u => `<option value="${Number(u.id)}">${esc(u.name)} · ${esc(u.email)}</option>`).join('');
  $('certificateCourse').innerHTML = '<option value="">Course चुनें</option>' + courses.map(c => `<option value="${Number(c.id)}">${esc(c.title)}</option>`).join('');
  const rows = await api('/api/admin/certificates');
  $('adminCertificates').innerHTML = rows.map((c, i) => `<div class="adminrow"><span><b>${esc(c.student_name)}</b> · ${esc(c.course_title)}<br><small>${Number(c.percentage).toFixed(2)}% · ${esc(c.grade)} · ${esc(c.certificate_code)} · ${esc(c.status)}</small></span>${c.status === 'valid' ? `<button type="button" onclick="revokeBPCertificate(${Number(c.id)})">Revoke</button>` : ''}</div>`).join('') || '<p>अभी कोई प्रमाण-पत्र जारी नहीं हुआ है।</p>';
  window.bpAdminCertificates = rows;
}

window.revokeBPCertificate = async id => {
  if (!confirm('क्या आप यह प्रमाण-पत्र रद्द करना चाहते हैं?')) return;
  try { await api(`/api/admin/certificates/${id}/revoke`, { method: 'POST' }); await loadAdmin(); }
  catch (error) { alert(error.message); }
};

if ($('issueCertificateBtn')) $('issueCertificateBtn').onclick = async () => {
  try {
    const data = await api('/api/admin/certificates', { method: 'POST', body: JSON.stringify({
      userId: $('certificateStudent').value,
      courseId: $('certificateCourse').value,
    }) });
    setText('certificateAdminMsg', `प्रमाण-पत्र जारी हुआ: ${data.certificateCode}`);
    await loadAdmin();
  } catch (error) { setText('certificateAdminMsg', error.message); }
};

// ============================================
// ADMIN DASHBOARD
// ============================================

async function loadAdmin() {
  try {
    const [stats, courses, users] =
      await Promise.all([
        api("/api/admin/stats"),
        api("/api/admin/courses"),
        api("/api/admin/users")
      ]);

    if ($("adminStats")) {
      $("adminStats").innerHTML = `
        <div>
          <b>${Number(stats.users)}</b>
          <span>Students</span>
        </div>

        <div>
          <b>${Number(stats.courses)}</b>
          <span>Courses</span>
        </div>

        <div>
          <b>${Number(stats.completed)}</b>
          <span>Completed lessons</span>
        </div>
      `;
    }

    if ($("adminCourses")) {
      // Keep the complete course record available for the Edit action.
      window.bpAdminCoursesById = Object.fromEntries(
        courses.map(course => [Number(course.id), course])
      );

      $("adminCourses").innerHTML =
        courses.map(course => `
          <div class="adminrow" style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <span>${esc(course.title)}</span>
            <span style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" onclick="editCourse(${Number(course.id)})" class="outline">
                Edit
              </button>
              <button type="button" onclick="deleteCourse(${Number(course.id)})">
                Delete
              </button>
            </span>
          </div>
        `).join("");
    }

    if ($("adminUsers")) {
      $("adminUsers").innerHTML =
        users.map(student => `
          <div class="adminrow">
            <span>
              ${esc(student.name)} · ${esc(student.email)}
            </span>

            <small>${esc(student.role)}</small>
          </div>
        `).join("");
    }

    await loadAdminCertificates(users, courses);
    await loadAdminQuizzes();

  } catch (error) {
    setText("adminMsg", error.message);
  }
}

if ($("refreshAdmin")) {
  $("refreshAdmin").onclick = loadAdmin;
}

if ($("addCourse")) {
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

      setText(
        "adminMsg",
        "Course added successfully!"
      );

      $("cTitle").value = "";
      $("cDesc").value = "";
      $("cContent").value = "";

      await loadAdmin();

    } catch (error) {
      setText("adminMsg", error.message);
    }
  };
}

async function editCourse(id) {
  const course = window.bpAdminCoursesById?.[Number(id)];
  if (!course) {
    alert("Course details नहीं मिले। Refresh करके फिर कोशिश करें।");
    return;
  }

  const title = prompt("Course का नाम बदलें:", course.title || "");
  if (title === null) return;
  if (!title.trim()) {
    alert("Course का नाम खाली नहीं हो सकता।");
    return;
  }

  const description = prompt("Course का विवरण बदलें:", course.description || "");
  if (description === null) return;
  if (!description.trim()) {
    alert("Course का विवरण खाली नहीं हो सकता।");
    return;
  }

  const content = prompt("Course का Lesson content बदलें:", course.content || "");
  if (content === null) return;

  try {
    await api("/api/admin/courses/" + Number(id), {
      method: "PUT",
      body: JSON.stringify({
        title: title.trim(),
        description: description.trim(),
        language: course.language || "Hindi",
        level: course.level || "Beginner",
        category: course.category || "General",
        content,
        published: course.published !== 0 && course.published !== false
      })
    });

    setText("adminMsg", "Course सफलतापूर्वक अपडेट हो गया!");
    await loadAdmin();
  } catch (error) {
    alert("Course अपडेट नहीं हुआ: " + error.message);
  }
}

async function deleteCourse(id) {
  if (!confirm("Delete this course?")) return;

  try {
    await api(
      "/api/admin/courses/" + id,
      { method: "DELETE" }
    );

    await loadAdmin();

  } catch (error) {
    alert(error.message);
  }
}

// ============================================
// BP AI 3D VIRTUAL TEACHERS
// ============================================

let bpActiveTeacher = "girl";
let bpStudioHistory = [];
let bpAvatarScenes = [];
let bpRecognition = null;

function createBPAvatar(canvasId, type) {
  const canvas = $(canvasId);

  if (!canvas || !window.THREE) {
    console.warn(
      "3D Avatar unavailable:",
      canvasId
    );
    return;
  }

  const THREE = window.THREE;

  try {
    const scene = new THREE.Scene();

    scene.background =
      new THREE.Color(0x171d38);

    const camera =
      new THREE.PerspectiveCamera(
        35,
        1,
        0.1,
        100
      );

    camera.position.set(0, 1.2, 5);

    const renderer =
      new THREE.WebGLRenderer({
        canvas,
        antialias: true,
        alpha: false
      });

    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, 2)
    );

    scene.add(
      new THREE.HemisphereLight(
        0xffffff,
        0x514477,
        2
      )
    );

    const mainLight =
      new THREE.DirectionalLight(
        0xffffff,
        2
      );

    mainLight.position.set(3, 4, 5);
    scene.add(mainLight);

    const teacher = new THREE.Group();

    const skin =
      new THREE.MeshStandardMaterial({
        color: 0xdca77f,
        roughness: 0.8
      });

    const clothes =
      new THREE.MeshStandardMaterial({
        color:
          type === "girl"
            ? 0x9b65ff
            : 0x287de0,
        roughness: 0.6
      });

    const hair =
      new THREE.MeshStandardMaterial({
        color:
          type === "girl"
            ? 0x21152c
            : 0x241b19
      });

    const white =
      new THREE.MeshStandardMaterial({
        color: 0xffffff
      });

    const black =
      new THREE.MeshStandardMaterial({
        color: 0x181818
      });

    function sphere(
      x, y, z,
      sx, sy, sz,
      material
    ) {
      const mesh = new THREE.Mesh(
        new THREE.SphereGeometry(
          1,
          32,
          24
        ),
        material
      );

      mesh.position.set(x, y, z);
      mesh.scale.set(sx, sy, sz);

      teacher.add(mesh);

      return mesh;
    }

    // Body
    sphere(
      0, -0.8, 0,
      0.72, 0.85, 0.4,
      clothes
    );

    // Neck
    sphere(
      0, 0.12, 0,
      0.19, 0.25, 0.19,
      skin
    );

    // Head
    sphere(
      0, 0.75, 0,
      0.58, 0.72, 0.48,
      skin
    );

    // Hair
    sphere(
      0, 1.12, -0.03,
      0.60, 0.40, 0.50,
      hair
    );

    if (type === "girl") {
      sphere(
        -0.52, 0.65, -0.05,
        0.15, 0.70, 0.20,
        hair
      );

      sphere(
        0.52, 0.65, -0.05,
        0.15, 0.70, 0.20,
        hair
      );
    }

    // Eyes
    sphere(
      -0.21, 0.80, 0.43,
      0.075, 0.09, 0.045,
      white
    );

    sphere(
      0.21, 0.80, 0.43,
      0.075, 0.09, 0.045,
      white
    );

    sphere(
      -0.21, 0.80, 0.47,
      0.035, 0.05, 0.025,
      black
    );

    sphere(
      0.21, 0.80, 0.47,
      0.035, 0.05, 0.025,
      black
    );

    // Nose
    sphere(
      0, 0.60, 0.46,
      0.07, 0.10, 0.09,
      skin
    );

    // Smile
    const smile = new THREE.Mesh(
      new THREE.TorusGeometry(
        0.12,
        0.018,
        8,
        24,
        Math.PI
      ),
      new THREE.MeshStandardMaterial({
        color: 0x8b3434
      })
    );

    smile.position.set(0, 0.49, 0.46);
    smile.rotation.z = Math.PI;

    teacher.add(smile);

    // Shoulders
    sphere(
      -0.58, -0.48, 0,
      0.28, 0.30, 0.32,
      clothes
    );

    sphere(
      0.58, -0.48, 0,
      0.28, 0.30, 0.32,
      clothes
    );

    scene.add(teacher);

    function resize() {
      const width =
        canvas.clientWidth || 280;

      const height =
        canvas.clientHeight || 280;

      renderer.setSize(
        width,
        height,
        false
      );

      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    }

    resize();

    bpAvatarScenes.push({
      scene,
      camera,
      renderer,
      teacher,
      resize
    });

  } catch (error) {
    console.error(
      "Avatar creation error:",
      error
    );
  }
}

// Create avatars once
createBPAvatar("girlAvatar", "girl");
createBPAvatar("manAvatar", "man");

// ============================================
// 3D ANIMATION
// ============================================

let bpAnimationStarted = false;

function animateBPStudio() {
  if (bpAnimationStarted) return;

  bpAnimationStarted = true;

  function animate() {
    requestAnimationFrame(animate);

    bpAvatarScenes.forEach(item => {
      item.teacher.rotation.y =
        Math.sin(Date.now() * 0.0007) * 0.12;

      item.renderer.render(
        item.scene,
        item.camera
      );
    });
  }

  animate();
}

if (window.THREE) {
  animateBPStudio();
}

// Resize
window.addEventListener("resize", () => {
  bpAvatarScenes.forEach(item => {
    item.resize();
  });
});

// ============================================
// SELECT TEACHER
// ============================================

function selectBPTeacher(type) {
  bpActiveTeacher = type;

  if ($("girlSelectBtn")) {
    $("girlSelectBtn").classList.toggle(
      "active",
      type === "girl"
    );
  }

  if ($("manSelectBtn")) {
    $("manSelectBtn").classList.toggle(
      "active",
      type === "man"
    );
  }

  setText(
    "girlStatus",
    type === "girl"
      ? "Teaching now"
      : "Ready to teach"
  );

  setText(
    "manStatus",
    type === "man"
      ? "Selected"
      : "Ready to teach"
  );

  setText(
    "girlStatus",
    type === "girl"
      ? "Selected"
      : "Ready to teach"
  );

  // Tell the D-ID loader in index.html which Agent to display.
  // The D-ID floating widget switches to the selected Girl or Man Agent.
  // Its live conversation is separate from the BP Studio text chat.
  window.dispatchEvent(new CustomEvent("bp:did-teacher-change", {
    detail: { teacher: type }
  }));
}

if ($("girlSelectBtn")) {
  $("girlSelectBtn").onclick = () => {
    selectBPTeacher("girl");
  };
}

if ($("manSelectBtn")) {
  $("manSelectBtn").onclick = () => {
    selectBPTeacher("man");
  };
}

// Default to the Girl Teacher when the Student Studio first loads.
selectBPTeacher("girl");

// ============================================
// STUDIO CHAT BUBBLE
// ============================================

function addBPStudioBubble(message, type) {
  if (!$("bpStudioMessages")) {
    return null;
  }

  const bubble =
    document.createElement("div");

  bubble.className = "bubble " + type;
  bubble.textContent = message;

  $("bpStudioMessages").appendChild(bubble);

  $("bpStudioMessages").scrollTop =
    $("bpStudioMessages").scrollHeight;

  return bubble;
}

// ============================================
// STUDIO AI CHAT
// ============================================

if ($("bpStudioChatForm")) {
  $("bpStudioChatForm").onsubmit =
    async event => {
      event.preventDefault();

      if (!user || user.role !== "student") {
        addBPStudioBubble(
          "पहले Student Login करें।",
          "bot"
        );
        return;
      }

      const message =
        $("bpStudioInput").value.trim();

      if (!message) return;

      const language =
        $("bpStudioLang").value;

      const teacherName =
        bpActiveTeacher === "girl"
          ? "AI Girl Teacher"
          : "AI Man Teacher";

      addBPStudioBubble(message, "mine");

      $("bpStudioInput").value = "";

      const pending =
        addBPStudioBubble(
          "Teacher जवाब तैयार कर रहे हैं...",
          "bot"
        );

      try {
        const data = await api(
          "/api/ai/chat",
          {
            method: "POST",
            body: JSON.stringify({
              mode: $("bpStudioMode") ? $("bpStudioMode").value : "tutor",
              message:
                "You are " +
                teacherName +
                ", a friendly language learning teacher. " +
                "Teach patiently with examples and correct mistakes. " +
                "Answer in " +
                language +
                ". Student question: " +
                message,

              language,
              history: bpStudioHistory
            })
          }
        );

        if (pending) {
          pending.textContent =
            data.reply +
            (data.demo
              ? "\n\n(Demo response)"
              : "");
        }

        bpStudioHistory.push(
          {
            role: "user",
            content: message
          },
          {
            role: "assistant",
            content: data.reply
          }
        );

        bpStudioHistory =
          bpStudioHistory.slice(-8);

        speakBPTeacher(
          data.reply,
          language
        );

      } catch (error) {
        if (pending) {
          pending.textContent = error.message;
        }
      }
    };
}

// ============================================
// AI SCRIPT GENERATOR
// ============================================
if ($("bpScriptGenerate")) {
  $("bpScriptGenerate").onclick = async () => {
    if (!user || user.role !== "student") {
      setText("bpScriptMessage", "पहले Student Login करें।");
      return;
    }
    const topic = $("bpScriptPrompt")?.value.trim();
    if (!topic) { setText("bpScriptMessage", "कृपया विषय लिखें।"); return; }
    const btn = $("bpScriptGenerate");
    btn.disabled = true;
    setText("bpScriptMessage", "AI आपकी Script बना रहा है...");
    try {
      const type = $("bpScriptType")?.value || "भाषण";
      const language = $("bpScriptLang")?.value || "Hindi";
      const data = await api("/api/ai/script", {
        method: "POST",
        body: JSON.stringify({ topic, type, language })
      });
      if ($("bpScriptText")) $("bpScriptText").value = data.reply;
      if ($("bpScriptTitle")) $("bpScriptTitle").value = topic.slice(0, 100);
      setText("bpScriptMessage", "Script तैयार है। अब आप इसे Edit या Copy कर सकते हैं।");
    } catch (error) { setText("bpScriptMessage", error.message); }
    finally { btn.disabled = false; }
  };
}

// ============================================
// TEACHER VOICE - STRICT LANGUAGE CLEANING
// ============================================

function cleanSpeechText(message, language = "Hindi") {
  let text = String(message || "");

  // Remove code blocks, URLs and HTML
  text = text.replace(/```[\s\S]*?```/g, " ");
  text = text.replace(/`[^`]*`/g, " ");
  text = text.replace(/https?:\/\/\S+/gi, " ");
  text = text.replace(/<[^>]*>/g, " ");

  // Keep visible text from Markdown links
  text = text.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");

  // Remove Markdown headings and list markers
  text = text.replace(/^\s*#{1,6}\s*/gm, "");
  text = text.replace(/^\s*[-*+]\s+/gm, "");
  text = text.replace(/^\s*\d+[.)]\s+/gm, "");

  // Allowed scripts for each language
  const scripts = {
    Hindi: "\\u0900-\\u097F",
    English: "A-Za-z",
    Gondi: "\\u0900-\\u097F",
    Telugu: "\\u0C00-\\u0C7F",
    Marathi: "\\u0900-\\u097F",
    Odia: "\\u0B00-\\u0B7F",
    Sanskrit: "\\u0900-\\u097F",
    Russian: "\\u0400-\\u04FF",
    Chinese: "\\u3400-\\u4DBF\\u4E00-\\u9FFF"
  };

  const range = scripts[language] || scripts.Hindi;

  // Keep only selected language letters and combining marks.
  // Remove punctuation, numbers, emojis and other scripts.
  const unwanted = new RegExp(
    `[^${range}\\p{M}\\s]`,
    "gu"
  );

  text = text.replace(unwanted, " ");
  text = text.replace(/\\s+/g, " ").trim();

  return text;
}

function speakBPTeacher(message, language = "Hindi") {
  if (!("speechSynthesis" in window)) {
    console.warn("Speech Synthesis not supported.");
    return;
  }

  window.speechSynthesis.cancel();

  const cleanText = cleanSpeechText(message, language);

  if (!cleanText) return;

  const voiceLanguages = {
    Hindi: "hi-IN",
    English: "en-IN",
    Gondi: "hi-IN",
    Telugu: "te-IN",
    Marathi: "mr-IN",
    Odia: "or-IN",
    Sanskrit: "hi-IN",
    Russian: "ru-RU",
    Chinese: "zh-CN"
  };

  const speech = new SpeechSynthesisUtterance(cleanText);

  speech.lang = voiceLanguages[language] || "hi-IN";
  speech.rate = 0.85;
  speech.volume = 1;
  speech.pitch = bpActiveTeacher === "girl" ? 1.15 : 0.85;

  const voices = window.speechSynthesis.getVoices();

  const selectedVoice = voices.find(
    voice =>
      voice.lang.toLowerCase() === speech.lang.toLowerCase()
  );

  if (selectedVoice) {
    speech.voice = selectedVoice;
  }

  window.speechSynthesis.speak(speech);
}

// ============================================
// MICROPHONE INPUT
// ============================================

if ($("bpStudioMic")) {
  $("bpStudioMic").onclick = () => {
    const Recognition =
      window.SpeechRecognition ||
      window.webkitSpeechRecognition;

    if (!Recognition) {
      alert(
        "इस Browser में Voice Input उपलब्ध नहीं है।"
      );
      return;
    }

    bpRecognition = new Recognition();

    const selectedLanguage =
      $("bpStudioLang").value;

    const recognitionLanguages = {
      Hindi: "hi-IN",
      English: "en-IN",
      Gondi: "hi-IN",
      Telugu: "te-IN",
      Marathi: "mr-IN",
      Odia: "or-IN",
      Sanskrit: "hi-IN",
      Russian: "ru-RU",
      Chinese: "zh-CN"
    };

    bpRecognition.lang =
      recognitionLanguages[selectedLanguage] || "hi-IN";

    bpRecognition.interimResults = false;

    bpRecognition.onresult = event => {
      $("bpStudioInput").value =
        event.results[0][0].transcript;
    };

    bpRecognition.onerror = () => {
      alert(
        "Microphone की अनुमति जाँचें।"
      );
    };

    bpRecognition.start();
  };
}

// ============================================
// STOP VOICE
// ============================================

if ($("bpStudioStop")) {
  $("bpStudioStop").onclick = () => {
    if (bpRecognition) {
      bpRecognition.stop();
    }

    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
  };
}

// ============================================
// LIVE VIDEO CLASSROOM (LIVEKIT)
// ============================================
let bpLiveRoom = null;
let bpLocalTracks = [];
const bpClassStatus = message => setText("bpClassStatus", message);

if ($("bpJoinClass")) {
  $("bpJoinClass").onclick = async () => {
    if (!user || !["student", "admin"].includes(user.role)) {
      bpClassStatus("पहले Login करें।"); return;
    }
    const roomName = $("bpRoomName").value.trim();
    if (!roomName) { bpClassStatus("पहले Room ID लिखें।"); return; }
    const joinBtn = $("bpJoinClass"); joinBtn.disabled = true;
    bpClassStatus("Live classroom से कनेक्ट हो रहा है...");
    try {
      if (!window.BPLiveKit) throw new Error("LiveKit client लोड नहीं हुआ। पेज Refresh करें।");
      const authData = await api("/api/livekit/token", { method: "POST", body: JSON.stringify({ roomName }) });
      const { Room, RoomEvent, Track, createLocalTracks } = window.BPLiveKit;
      if (typeof createLocalTracks !== "function") {
        throw new Error("LiveKit media helper लोड नहीं हुआ। पेज Refresh करके फिर कोशिश करें।");
      }
      bpLiveRoom = new Room({ adaptiveStream: true, dynacast: true });
      bpLiveRoom.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
        const element = track.attach();
        element.autoplay = true; element.playsInline = true;
        if (track.kind === Track.Kind.Video) element.className = "bp-remote-video";
        $("bpLiveVideoGrid").appendChild(element);
      });
      bpLiveRoom.on(RoomEvent.TrackUnsubscribed, track => track.detach().forEach(el => el.remove()));
      bpLiveRoom.on(RoomEvent.ParticipantDisconnected, () => bpClassStatus("एक participant क्लास से बाहर गया।"));
      bpLiveRoom.on(RoomEvent.Disconnected, () => bpClassStatus("क्लास से कनेक्शन समाप्त हो गया।"));
      await bpLiveRoom.connect(authData.serverUrl, authData.token);
      // LiveKit JS SDK v2 exposes createLocalTracks() as a module helper,
      // not as localParticipant.createCameraAndMicrophoneTracks().
      bpLocalTracks = await createLocalTracks({ audio: true, video: true });
      for (const track of bpLocalTracks) {
        if (track.kind === Track.Kind.Video) {
          const localVideo = $("bpLocalVideo");
          if (localVideo) {
            track.attach(localVideo);
            localVideo.muted = true;
            localVideo.autoplay = true;
            localVideo.playsInline = true;
            localVideo.className = "bp-local-video";
          }
        }
        await bpLiveRoom.localParticipant.publishTrack(track);
      }
      $("bpLeaveClass").disabled = false;
      $("bpToggleMic").disabled = false; $("bpToggleCamera").disabled = false;
      bpClassStatus(`क्लास में जुड़े हैं: ${authData.roomName}. यह Room ID अन्य विद्यार्थियों से साझा करें।`);
    } catch (error) {
      bpClassStatus(error.message || "क्लास से जुड़ने में समस्या हुई।");
      joinBtn.disabled = false;
    }
  };
}
if ($("bpLeaveClass")) $("bpLeaveClass").onclick = async () => {
  try { if (bpLiveRoom) await bpLiveRoom.disconnect(); } catch (_) {}
  bpLiveRoom = null; bpLocalTracks = [];
  $("bpLiveVideoGrid").innerHTML = '<video id="bpLocalVideo" autoplay playsinline muted></video>';
  $("bpJoinClass").disabled = false; $("bpLeaveClass").disabled = true;
  $("bpToggleMic").disabled = true; $("bpToggleCamera").disabled = true;
  bpClassStatus("आप क्लास से बाहर आ गए हैं।");
};
if ($("bpToggleMic")) $("bpToggleMic").onclick = async () => {
  if (bpLiveRoom) await bpLiveRoom.localParticipant.setMicrophoneEnabled(!bpLiveRoom.localParticipant.isMicrophoneEnabled);
};
if ($("bpToggleCamera")) $("bpToggleCamera").onclick = async () => {
  if (bpLiveRoom) await bpLiveRoom.localParticipant.setCameraEnabled(!bpLiveRoom.localParticipant.isCameraEnabled);
};

// ============================================
// AUDIO PRONUNCIATION ASSESSMENT
// ============================================
let bpMediaRecorder = null;
let bpAudioChunks = [];
let bpAudioStream = null;
if ($("bpRecordPronunciation")) $("bpRecordPronunciation").onclick = async () => {
  if (!user || user.role !== "student") { setText("bpPronunciationStatus", "पहले Student Login करें।"); return; }
  if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) { setText("bpPronunciationStatus", "इस Browser में audio recording उपलब्ध नहीं है। Chrome में खोलें।"); return; }
  try {
    bpAudioStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    bpAudioChunks = [];
    const options = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? { mimeType: "audio/webm;codecs=opus" } : {};
    bpMediaRecorder = new MediaRecorder(bpAudioStream, options);
    bpMediaRecorder.ondataavailable = event => { if (event.data.size) bpAudioChunks.push(event.data); };
    bpMediaRecorder.start();
    $("bpRecordPronunciation").disabled = true; $("bpStopPronunciation").disabled = false;
    setText("bpPronunciationStatus", "रिकॉर्डिंग चालू है... बोलकर Stop & Assess दबाएँ।");
  } catch (error) { setText("bpPronunciationStatus", "Microphone permission दें: " + error.message); }
};
if ($("bpStopPronunciation")) $("bpStopPronunciation").onclick = () => {
  if (!bpMediaRecorder || bpMediaRecorder.state === "inactive") return;
  $("bpStopPronunciation").disabled = true;
  bpMediaRecorder.onstop = async () => {
    try {
      if (bpAudioStream) bpAudioStream.getTracks().forEach(track => track.stop());
      const blob = new Blob(bpAudioChunks, { type: bpMediaRecorder.mimeType || "audio/webm" });
      if (!blob.size || blob.size > 5 * 1024 * 1024) throw new Error("Recording खाली है या 5 MB से बड़ी है। छोटी recording करें।");
      setText("bpPronunciationStatus", "Gemini आपकी आवाज़ का विश्लेषण कर रहा है...");
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader(); reader.onload = () => resolve(String(reader.result).split(",")[1] || ""); reader.onerror = reject; reader.readAsDataURL(blob);
      });
      const data = await api("/api/ai/pronunciation", { method: "POST", body: JSON.stringify({ audioBase64: base64, mimeType: blob.type || "audio/webm", language: $("bpStudioLang").value, expectedText: $("bpPronunciationText").value.trim() }) });
      $("bpPronunciationResult").textContent = data.feedback;
      setText("bpPronunciationStatus", "विश्लेषण पूरा हुआ।");
    } catch (error) { setText("bpPronunciationStatus", error.message); }
    finally { $("bpRecordPronunciation").disabled = false; $("bpStopPronunciation").disabled = true; }
  };
  bpMediaRecorder.stop();
};

// ============================================
// START APPLICATION
// ============================================

restore();

if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("/sw.js")
    .catch(error => {
      console.warn(
        "Service Worker error:",
        error
      );
    });
}

console.log("BP AI Learning Loaded");
