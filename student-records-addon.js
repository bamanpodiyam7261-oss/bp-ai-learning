/* BP AI Learning - Student Records UI + Combined PDF Export
   Load this file AFTER app.js. It uses the existing api(), $, esc(), setText(). */
(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  const safe = value => (typeof esc === "function" ? esc(value) : String(value ?? ""));
  const fmt = value => value ? safe(value) : "—";
  let currentAdminRecord = null;

  function renderStudentRecord(record) {
    const p = record.profile || {};
    const fields = {
      bpProfilePhone:p.phone, bpProfileDob:p.dob, bpProfileGender:p.gender,
      bpProfileGuardian:p.guardian, bpProfileEnrollment:p.enrollment,
      bpProfileDistrict:p.district, bpProfileState:p.state, bpProfileAddress:p.address
    };
    for (const [id,value] of Object.entries(fields)) if ($(id)) $(id).value = value || "";
    window.bpStudentPhotoData = p.photo_data || "";
    window.bpStudentSignatureData = p.signature_data || "";
    window.bpStudentDocumentData = p.document_data || "";
    window.bpStudentDocumentName = p.document_name || "";
    const signaturePreview = $("bpProfileSignaturePreview");
    if (signaturePreview) { if (p.signature_data) { signaturePreview.src=p.signature_data; signaturePreview.hidden=false; } else { signaturePreview.removeAttribute("src"); signaturePreview.hidden=true; } }
    const documentName = $("bpProfileDocumentName");
    if (documentName) documentName.textContent = p.document_name ? `सेव दस्तावेज़: ${p.document_name}` : "आधार नंबर या संवेदनशील दस्तावेज़ अपलोड न करें।";
    const photoPreview = $("bpProfilePhotoPreview");
    if (photoPreview) {
      if (p.photo_data) { photoPreview.src = p.photo_data; photoPreview.hidden = false; }
      else { photoPreview.removeAttribute("src"); photoPreview.hidden = true; }
    }
    const photoPlaceholder=$("bpProfilePhotoPlaceholder");
    if(photoPlaceholder) photoPlaceholder.hidden=!!p.photo_data;

    if ($("bpStudentRecordSummary")) {
      $("bpStudentRecordSummary").innerHTML = `
        <div><b>${record.courses.filter(x=>Number(x.completed)===1).length}</b><span>पूरे कोर्स</span></div>
        <div><b>${record.quizzes.length}</b><span>Quiz प्रयास</span></div>
        <div><b>${record.attendance.length}</b><span>उपस्थिति प्रविष्टियाँ</span></div>
        <div><b>${record.certificates.filter(x=>x.status==='valid').length}</b><span>मान्य प्रमाण-पत्र</span></div>`;
    }
    if ($("bpStudentRecordCourses")) $("bpStudentRecordCourses").innerHTML =
      record.courses.map(c=>`<div class="bp-record-card"><b>${safe(c.title)}</b><br><small>${safe(c.language)} · ${safe(c.category)} · ${Number(c.completed)===1?'पूरा':'अधूरा'}</small></div>`).join("") || "<p>कोर्स रिकॉर्ड उपलब्ध नहीं है।</p>";
    if ($("bpStudentRecordQuizzes")) $("bpStudentRecordQuizzes").innerHTML =
      record.quizzes.map(q=>`<div class="bp-record-card"><b>${safe(q.quiz_title)}</b> · ${safe(q.course_title)}<br><small>${q.obtained_marks}/${q.total_marks} अंक · ${Number(q.percentage).toFixed(2)}% · ${safe(q.submitted_at)}</small></div>`).join("") || "<p>Quiz प्रयास उपलब्ध नहीं हैं।</p>";
    if ($("bpStudentRecordAttendance")) $("bpStudentRecordAttendance").innerHTML =
      record.attendance.map(a=>`<div class="bp-record-card">${safe(a.attendance_date)} · ${attendanceLabel(a.status)}${a.notes?' · '+safe(a.notes):''}</div>`).join("") || "<p>अभी उपस्थिति दर्ज नहीं हुई है।</p>";
    if ($("bpStudentRecordCertificates")) $("bpStudentRecordCertificates").innerHTML =
      record.certificates.map(c=>`<div class="bp-record-card"><b>${safe(c.course_title)}</b><br><small>${safe(c.certificate_code)} · ${Number(c.percentage).toFixed(2)}% · ${safe(c.grade)} · ${safe(c.status)}</small></div>`).join("") || "<p>प्रमाण-पत्र रिकॉर्ड उपलब्ध नहीं है।</p>";
  }
  function attendanceLabel(s) { return ({present:"उपस्थित",absent:"अनुपस्थित",late:"देरी से",leave:"छुट्टी"})[s] || s; }

  async function loadMyRecord() {
    if (!$("bpStudentRecordPanel") || typeof user === "undefined" || !user || user.role !== "student") return;
    try { renderStudentRecord(await api("/api/student/record")); }
    catch(e) { setText("bpStudentRecordMsg",e.message); }
  }

  window.bpStudentPhotoData = "";
  window.bpStudentSignatureData = "";
  window.bpStudentDocumentData = "";
  window.bpStudentDocumentName = "";
  function readUpload(inputId, maxBytes, allowedTypes, onLoad) {
    const input=$(inputId), file=input?.files?.[0];
    if (!file) return;
    if (!allowedTypes.includes(file.type) || file.size > maxBytes) {
      input.value="";
      setText("bpStudentRecordMsg", `कृपया सही फॉर्मेट की फाइल चुनें; अधिकतम आकार ${Math.round(maxBytes/1024)} KB है।`);
      return;
    }
    const reader=new FileReader();
    reader.onload=()=>onLoad(String(reader.result||""),file);
    reader.onerror=()=>setText("bpStudentRecordMsg","फाइल पढ़ी नहीं जा सकी। दोबारा कोशिश करें।");
    reader.readAsDataURL(file);
  }
  $("bpProfilePhoto")?.addEventListener("change",()=>readUpload("bpProfilePhoto",280000,["image/jpeg","image/png","image/webp"],data=>{
    window.bpStudentPhotoData=data; const preview=$("bpProfilePhotoPreview"), placeholder=$("bpProfilePhotoPlaceholder");
    if(preview){preview.src=data;preview.hidden=false;} if(placeholder) placeholder.hidden=true;
  }));
  $("bpProfileSignature")?.addEventListener("change",()=>readUpload("bpProfileSignature",150000,["image/jpeg","image/png","image/webp"],data=>{
    window.bpStudentSignatureData=data; const preview=$("bpProfileSignaturePreview"); if(preview){preview.src=data;preview.hidden=false;}
  }));
  $("bpProfileDocument")?.addEventListener("change",()=>readUpload("bpProfileDocument",1000000,["application/pdf","image/jpeg","image/png","image/webp"],(data,file)=>{
    window.bpStudentDocumentData=data; window.bpStudentDocumentName=file.name;
    setText("bpProfileDocumentName",`चुनी गई फाइल: ${file.name}`);
  }));

  if ($("bpStudentProfileForm")) $("bpStudentProfileForm").addEventListener("submit", async e => {
    e.preventDefault();
    const body = {
      phone:$("bpProfilePhone").value.trim(), dob:$("bpProfileDob").value,
      gender:$("bpProfileGender").value, guardian:$("bpProfileGuardian").value,
      enrollment:$("bpProfileEnrollment").value, district:$("bpProfileDistrict").value,
      state:$("bpProfileState").value, address:$("bpProfileAddress").value,
      photoData:window.bpStudentPhotoData, signatureData:window.bpStudentSignatureData,
      documentData:window.bpStudentDocumentData, documentName:window.bpStudentDocumentName
    };
    if (body.phone && !/^\d{10}$/.test(body.phone)) { setText("bpStudentRecordMsg","मोबाइल नंबर 10 अंकों का दर्ज करें।"); return; }
    try {
      const result = await api("/api/student/profile",{method:"PUT",body:JSON.stringify(body)});
      setText("bpStudentRecordMsg",result.message || "प्रोफाइल सेव हो गई। अब यह Admin Dashboard में दिखाई देगी।");
      await loadMyRecord();
    } catch(e) { setText("bpStudentRecordMsg",e.message); }
  });

  function recordPrintHtml(records, generatedAt) {
    const escHtml = v => safe(v);
    const rows = records.map((r,index) => {
      const p=r.profile||{};
      const courseRows=r.courses.map(c=>`<tr><td>${escHtml(c.title)}</td><td>${Number(c.completed)===1?'पूरा':'अधूरा'}</td><td>${escHtml(c.updated_at||'—')}</td></tr>`).join('');
      const quizRows=r.quizzes.map(q=>`<tr><td>${escHtml(q.quiz_title)}</td><td>${escHtml(q.course_title)}</td><td>${q.obtained_marks}/${q.total_marks}</td><td>${Number(q.percentage).toFixed(2)}%</td><td>${escHtml(q.submitted_at)}</td></tr>`).join('');
      const attendanceRows=r.attendance.map(a=>`<tr><td>${escHtml(a.attendance_date)}</td><td>${attendanceLabel(a.status)}</td><td>${escHtml(a.notes||'')}</td></tr>`).join('');
      const certificateRows=r.certificates.map(c=>`<tr><td>${escHtml(c.course_title)}</td><td>${escHtml(c.certificate_code)}</td><td>${Number(c.percentage).toFixed(2)}%</td><td>${escHtml(c.grade)}</td><td>${escHtml(c.status)}</td><td>${escHtml(c.issued_at)}</td></tr>`).join('');
      return `<section class="student"><h2>${index+1}. ${escHtml(r.student.name)}</h2>
        <p><b>Email:</b> ${escHtml(r.student.email)} &nbsp; <b>Account created:</b> ${escHtml(r.student.created_at)}</p>
        ${p.photo_data ? `<p><img src="${p.photo_data}" alt="Student photo" style="width:80px;height:80px;object-fit:cover;border-radius:50%"></p>` : ''}${p.signature_data ? `<p><b>हस्ताक्षर:</b><br><img src="${p.signature_data}" alt="Signature" style="max-width:180px;max-height:70px"></p>` : ''}${p.document_data ? `<p><b>दस्तावेज़:</b> ${escHtml(p.document_name||'अपलोड की गई फाइल')} (Admin रिकॉर्ड में उपलब्ध)</p>` : ''}
        <h3>प्रोफाइल</h3><p><b>मोबाइल:</b> ${escHtml(p.phone||'—')} | <b>जन्मतिथि:</b> ${escHtml(p.dob||'—')} | <b>लिंग:</b> ${escHtml(p.gender||'—')}</p>
        <p><b>अभिभावक:</b> ${escHtml(p.guardian||'—')} | <b>Enrollment:</b> ${escHtml(p.enrollment||'—')}</p>
        <p><b>जिला:</b> ${escHtml(p.district||'—')} | <b>राज्य:</b> ${escHtml(p.state||'—')}</p><p><b>पता:</b> ${escHtml(p.address||'—')}</p>
        <h3>कोर्स और प्रगति</h3><table><thead><tr><th>कोर्स</th><th>स्थिति</th><th>अपडेट</th></tr></thead><tbody>${courseRows||'<tr><td colspan="3">रिकॉर्ड नहीं</td></tr>'}</tbody></table>
        <h3>Quiz अंक और प्रयास</h3><table><thead><tr><th>Quiz</th><th>कोर्स</th><th>अंक</th><th>%</th><th>तारीख</th></tr></thead><tbody>${quizRows||'<tr><td colspan="5">रिकॉर्ड नहीं</td></tr>'}</tbody></table>
        <h3>उपस्थिति</h3><table><thead><tr><th>तारीख</th><th>स्थिति</th><th>नोट</th></tr></thead><tbody>${attendanceRows||'<tr><td colspan="3">रिकॉर्ड नहीं</td></tr>'}</tbody></table>
        <h3>प्रमाण-पत्र</h3><table><thead><tr><th>कोर्स</th><th>Certificate ID</th><th>%</th><th>Grade</th><th>स्थिति</th><th>जारी तारीख</th></tr></thead><tbody>${certificateRows||'<tr><td colspan="6">रिकॉर्ड नहीं</td></tr>'}</tbody></table></section>`;
    }).join("");
    return `<!doctype html><html lang="hi"><head><meta charset="utf-8"><title>BP AI Learning - All Student Records</title>
      <style>
      @page{size:A4;margin:14mm}body{font:12px Arial,sans-serif;color:#172033}h1{color:#183c63;text-align:center;margin-bottom:4px}h2{color:#183c63;border-bottom:2px solid #d7b66b;padding-bottom:6px}h3{margin:14px 0 6px;color:#334b68}p{line-height:1.5;margin:4px 0}table{width:100%;border-collapse:collapse;margin:6px 0 12px;page-break-inside:auto}th,td{border:1px solid #cbd3df;padding:5px;text-align:left;vertical-align:top}th{background:#edf2f8}.student{page-break-after:always}.student:last-child{page-break-after:auto}.meta{text-align:center;color:#596579;font-size:10px;margin-bottom:20px}.empty{text-align:center;margin:40px}
      </style></head><body><h1>BP AI LEARNING</h1><div class="meta">सभी विद्यार्थियों का संयुक्त रिकॉर्ड · Generated: ${escHtml(generatedAt)} · कुल विद्यार्थी: ${records.length}</div>
      ${rows || '<p class="empty">कोई विद्यार्थी रिकॉर्ड उपलब्ध नहीं है।</p>'}
      <script>window.onload=()=>setTimeout(()=>window.print(),500)<\/script></body></html>`;
  }

  function downloadBlob(content, type, filename) {
    const blob = new Blob([content], {type});
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href=url; a.download=filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
  }
  function exportAllStudentsExcel(records) {
    const rows = records.map((r,i)=>{
      const p=r.profile||{};
      return `<tr><td>${i+1}</td><td>${safe(r.student.name)}</td><td>${safe(r.student.email)}</td><td>${safe(p.phone||'')}</td><td>${safe(p.dob||'')}</td><td>${safe(p.gender||'')}</td><td>${safe(p.guardian||'')}</td><td>${safe(p.enrollment||'')}</td><td>${safe(p.district||'')}</td><td>${safe(p.state||'')}</td><td>${safe(p.address||'')}</td><td>${r.courses.filter(c=>Number(c.completed)===1).length}</td><td>${r.quizzes.length}</td><td>${r.attendance.length}</td><td>${r.certificates.filter(c=>c.status==='valid').length}</td></tr>`;
    }).join('');
    const html=`<!doctype html><html><head><meta charset="utf-8"></head><body><h2>BP AI Learning - Student Register</h2><table border="1"><thead><tr><th>क्रमांक</th><th>नाम</th><th>Email</th><th>मोबाइल</th><th>जन्मतिथि</th><th>लिंग</th><th>अभिभावक</th><th>Enrollment</th><th>जिला</th><th>राज्य</th><th>पता</th><th>पूरे कोर्स</th><th>Quiz प्रयास</th><th>उपस्थिति</th><th>मान्य प्रमाण-पत्र</th></tr></thead><tbody>${rows}</tbody></table></body></html>`;
    downloadBlob('\ufeff'+html,'application/vnd.ms-excel;charset=utf-8','BP-AI-Learning-Student-Register.xls');
  }
  function exportStudentWord(record) {
    const html=recordPrintHtml([record],new Date().toLocaleString('hi-IN'));
    downloadBlob('\ufeff'+html,'application/msword;charset=utf-8',`BP-Student-${String(record.profile?.enrollment||record.student.id).replace(/[^a-z0-9_-]/gi,'_')}.doc`);
  }
  async function exportAllStudentsWord() {
    const data=await api('/api/admin/student-records/export');
    const html=recordPrintHtml(data.records||[],data.generatedAt||new Date().toISOString());
    downloadBlob('\ufeff'+html,'application/msword;charset=utf-8','BP-AI-Learning-All-Student-Records.doc');
  }
  async function exportAllStudentsExcelAction() {
    const data=await api('/api/admin/student-records/export');
    exportAllStudentsExcel(data.records||[]);
  }
  async function exportAllStudentsPdf() {
    const button=$("bpExportAllStudentPdf");
    if(button) button.disabled=true;
    try {
      const win=window.open("","_blank");
      if(!win) throw new Error("PDF खोलने के लिए Browser में Pop-up अनुमति दें।");
      win.document.write("<p style='font:16px Arial;padding:24px'>रिकॉर्ड तैयार हो रहा है...</p>");
      const data=await api("/api/admin/student-records/export");
      win.document.open();
      win.document.write(recordPrintHtml(data.records||[],data.generatedAt||new Date().toISOString()));
      win.document.close();
    } catch(e) { alert(e.message); }
    finally { if(button) button.disabled=false; }
  }

  function renderAdminDetail(record) {
    currentAdminRecord=record;
    const p=record.profile||{};
    const courses=record.courses.map(c=>`<div class="bp-record-card">${safe(c.title)} · ${Number(c.completed)===1?'पूरा':'अधूरा'}</div>`).join("");
    const quizzes=record.quizzes.map(q=>`<div class="bp-record-card">${safe(q.quiz_title)} · ${q.obtained_marks}/${q.total_marks} · ${Number(q.percentage).toFixed(2)}%</div>`).join("");
    const attendance=record.attendance.map(a=>`<div class="bp-record-card">${safe(a.attendance_date)} · ${attendanceLabel(a.status)} ${safe(a.notes||'')}</div>`).join("");
    const certs=record.certificates.map(c=>`<div class="bp-record-card">${safe(c.course_title)} · ${safe(c.certificate_code)} · ${safe(c.status)}</div>`).join("");
    $("bpAdminRecordDetail").innerHTML=`
      <div class="bp-record-card"><h3>${safe(record.student.name)}</h3>
      ${p.photo_data?`<img src="${p.photo_data}" alt="Student photo" style="width:92px;height:92px;object-fit:cover;border-radius:50%">`:''}
      <p>${safe(record.student.email)} · ${safe(p.phone||'मोबाइल नहीं दिया')} · Enrollment: ${safe(p.enrollment||'—')}</p>
      <p>जिला: ${safe(p.district||'—')}, ${safe(p.state||'—')} · पता: ${safe(p.address||'—')}</p>
      ${p.signature_data?`<p>हस्ताक्षर:<br><img src="${p.signature_data}" alt="Signature" style="max-width:180px;max-height:70px"></p>`:''}
      ${p.document_data?`<p>दस्तावेज़: ${safe(p.document_name||'Uploaded file')} <a href="${p.document_data}" download="${safe(p.document_name||'student-document')}">देखें / डाउनलोड करें</a></p>`:''}</div>
      <h4>कोर्स</h4>${courses||'<p>कोई रिकॉर्ड नहीं।</p>'}
      <h4>Quiz</h4>${quizzes||'<p>कोई रिकॉर्ड नहीं।</p>'}
      <h4>उपस्थिति</h4>${attendance||'<p>कोई रिकॉर्ड नहीं।</p>'}
      <h4>प्रमाण-पत्र</h4>${certs||'<p>कोई रिकॉर्ड नहीं।</p>'}
      <div class="bp-record-card"><button type="button" id="bpExportThisStudentWord">📝 इस विद्यार्थी का Word रिकॉर्ड डाउनलोड करें</button></div>
      <form id="bpAttendanceForm" class="bp-record-grid bp-record-card">
        <h4 class="bp-record-wide">उपस्थिति दर्ज / अपडेट करें</h4>
        <label>तारीख<input id="bpAttendanceDate" type="date" required value="${new Date().toISOString().slice(0,10)}"></label>
        <label>स्थिति<select id="bpAttendanceStatus"><option value="present">उपस्थित</option><option value="absent">अनुपस्थित</option><option value="late">देरी से</option><option value="leave">छुट्टी</option></select></label>
        <label class="bp-record-wide">नोट<textarea id="bpAttendanceNotes" maxlength="300"></textarea></label>
        <button class="primary" type="submit">उपस्थिति सेव करें</button><span id="bpAttendanceMsg" role="status"></span>
      </form>`;
    $("bpExportThisStudentWord")?.addEventListener("click",()=>exportStudentWord(record));
    $("bpAttendanceForm").addEventListener("submit",async e=>{
      e.preventDefault();
      try {
        const result=await api(`/api/admin/student-records/${record.student.id}/attendance`,{method:"POST",body:JSON.stringify({date:$("bpAttendanceDate").value,status:$("bpAttendanceStatus").value,notes:$("bpAttendanceNotes").value})});
        setText("bpAttendanceMsg",result.message||"सेव हो गया।");
        await openAdminStudent(record.student.id);
      } catch(err) { setText("bpAttendanceMsg",err.message); }
    });
  }

  async function openAdminStudent(id) {
    try { renderAdminDetail(await api(`/api/admin/student-records/${id}`)); }
    catch(e) { $("bpAdminRecordDetail").textContent=e.message; }
  }

  async function searchAdminStudents() {
    if (!$("bpAdminRecordList")) return;
    try {
      const q=$("bpRecordSearch")?.value.trim()||"";
      const rows=await api("/api/admin/student-records?q="+encodeURIComponent(q));
      $("bpAdminRecordList").innerHTML=rows.map(s=>`<div class="adminrow"><span><b>${safe(s.name)}</b><br><small>${safe(s.email)} · ${safe(s.phone||'मोबाइल नहीं')} · Enrollment: ${safe(s.enrollment||'—')}</small></span><button type="button" data-student-id="${Number(s.id)}">रिकॉर्ड देखें</button></div>`).join("")||"<p>कोई विद्यार्थी नहीं मिला।</p>";
      $("bpAdminRecordList").querySelectorAll("[data-student-id]").forEach(btn=>btn.addEventListener("click",()=>openAdminStudent(Number(btn.dataset.studentId))));
    } catch(e) { $("bpAdminRecordList").textContent=e.message; }
  }

  if ($("bpRecordSearchBtn")) $("bpRecordSearchBtn").addEventListener("click",searchAdminStudents);
  if ($("bpRecordSearch")) $("bpRecordSearch").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();searchAdminStudents();}});
  if ($("bpAdminStudentRecords")) {
    const actions=document.createElement("div"); actions.className="bp-record-export-actions";
    const buttons=[
      ["bpExportAllStudentExcel","📊 Excel रजिस्टर डाउनलोड",exportAllStudentsExcelAction],
      ["bpExportAllStudentWord","📝 सभी रिकॉर्ड Word में डाउनलोड",exportAllStudentsWord],
      ["bpExportAllStudentPdf","📄 सभी रिकॉर्ड PDF में डाउनलोड",exportAllStudentsPdf]
    ];
    for (const [id,label,handler] of buttons) {
      const btn=document.createElement("button"); btn.type="button"; btn.id=id; btn.className="primary"; btn.textContent=label;
      btn.addEventListener("click",async()=>{btn.disabled=true;try{await handler();}catch(e){alert(e.message||"डाउनलोड नहीं हो पाया।");}finally{btn.disabled=false;}});
      actions.appendChild(btn);
    }
    $("bpAdminStudentRecords").insertBefore(actions,$("bpRecordSearch"));
  }

  // Called by the existing app's updateAuth() after student login.
  // app.js declares updateAuth as a top-level lexical function, so wrap via a safe observer.
  const studentPanel=$("bpStudentRecordPanel");
  if (studentPanel) {
    const appMain=$("appMain");
    if (appMain && window.MutationObserver) {
      new MutationObserver(()=> {
        if (!studentPanel.classList.contains("hidden") && (typeof user !== "undefined" && user?.role==="student")) loadMyRecord();
      }).observe(appMain,{attributes:true,attributeFilter:["class"]});
    }
    if ((typeof user !== "undefined" && user?.role==="student")) loadMyRecord();
  }
  if ($("bpAdminStudentRecords")) {
    const adminPanel=$("admin");
    if (adminPanel && window.MutationObserver) new MutationObserver(()=>{
      if (!adminPanel.classList.contains("hidden") && (typeof user !== "undefined" && user?.role==="admin")) searchAdminStudents();
    }).observe(adminPanel,{attributes:true,attributeFilter:["class"]});
    if ((typeof user !== "undefined" && user?.role==="admin")) searchAdminStudents();
  }
})();
