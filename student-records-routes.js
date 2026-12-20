// BP AI Learning - Student Records Add-on
// Register this module before express.static(...) in server.js.
module.exports = function registerStudentRecordRoutes(app, { db, auth, admin, validId }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS student_profiles (
      user_id INTEGER PRIMARY KEY,
      phone TEXT NOT NULL DEFAULT '',
      dob TEXT NOT NULL DEFAULT '',
      gender TEXT NOT NULL DEFAULT '',
      guardian TEXT NOT NULL DEFAULT '',
      enrollment TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      state TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS attendance (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL,
      attendance_date TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('present','absent','late','leave')),
      notes TEXT NOT NULL DEFAULT '',
      marked_by INTEGER,
      created_at TEXT DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(user_id, attendance_date),
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY(marked_by) REFERENCES users(id)
    );
  `);

  // Add the optional photo column safely for databases created by older deployments.
  const profileColumns = db.prepare("PRAGMA table_info(student_profiles)").all().map(c => c.name);
  for (const [column, type] of [['photo_data','TEXT NOT NULL DEFAULT \'\''],['signature_data','TEXT NOT NULL DEFAULT \'\''],['document_data','TEXT NOT NULL DEFAULT \'\''],['document_name','TEXT NOT NULL DEFAULT \'\'']]) {
    if (!profileColumns.includes(column)) db.exec(`ALTER TABLE student_profiles ADD COLUMN ${column} ${type}`);
  }

  const getProfile = db.prepare(`
    SELECT phone,dob,gender,guardian,enrollment,district,state,address,photo_data,signature_data,document_data,document_name,updated_at
    FROM student_profiles WHERE user_id=?
  `);

  function collectRecord(userId) {
    const student = db.prepare(`
      SELECT id,name,email,created_at FROM users
      WHERE id=? AND role='student'
    `).get(userId);
    if (!student) return null;

    const profile = getProfile.get(userId) || {
      phone:'',dob:'',gender:'',guardian:'',enrollment:'',
      district:'',state:'',address:'',photo_data:'',signature_data:'',document_data:'',document_name:'',updated_at:null
    };

    const courses = db.prepare(`
      SELECT c.id AS course_id,c.title,c.language,c.category,
             COALESCE(p.completed,0) AS completed,p.updated_at
      FROM courses c
      LEFT JOIN progress p ON p.course_id=c.id AND p.user_id=?
      ORDER BY c.title
    `).all(userId);

    const quizzes = db.prepare(`
      SELECT qa.id,qa.total_marks,qa.obtained_marks,qa.percentage,qa.submitted_at,
             q.title AS quiz_title,c.title AS course_title
      FROM quiz_attempts qa
      JOIN quizzes q ON q.id=qa.quiz_id
      JOIN courses c ON c.id=q.course_id
      WHERE qa.user_id=?
      ORDER BY qa.id DESC
    `).all(userId);

    const attendanceRows = db.prepare(`
      SELECT attendance_date,status,notes,created_at
      FROM attendance WHERE user_id=?
      ORDER BY attendance_date DESC,id DESC
    `).all(userId);

    const certificates = db.prepare(`
      SELECT ce.certificate_code,ce.percentage,ce.grade,ce.issued_at,ce.status,
             c.title AS course_title
      FROM certificates ce JOIN courses c ON c.id=ce.course_id
      WHERE ce.user_id=? ORDER BY ce.id DESC
    `).all(userId);

    return { student, profile, courses, quizzes, attendance:attendanceRows, certificates };
  }

  app.get('/api/student/record', auth, (req,res) => {
    if (req.user.role !== 'student') return res.status(403).json({error:'केवल Student अपना रिकॉर्ड देख सकते हैं।'});
    const record = collectRecord(req.user.id);
    if (!record) return res.status(404).json({error:'Student रिकॉर्ड नहीं मिला।'});
    res.json(record);
  });

  app.put('/api/student/profile', auth, (req,res) => {
    if (req.user.role !== 'student') return res.status(403).json({error:'केवल Student अपनी प्रोफाइल अपडेट कर सकते हैं।'});
    const b = req.body || {};
    const fields = {
      phone:String(b.phone||'').trim(),
      dob:String(b.dob||'').trim(),
      gender:String(b.gender||'').trim(),
      guardian:String(b.guardian||'').trim(),
      enrollment:String(b.enrollment||'').trim(),
      district:String(b.district||'').trim(),
      state:String(b.state||'').trim(),
      address:String(b.address||'').trim(),
      photo_data:String(b.photoData||'').trim(),
      signature_data:String(b.signatureData||'').trim(),
      document_data:String(b.documentData||'').trim(),
      document_name:String(b.documentName||'').trim()
    };
    const limits = {phone:30,dob:10,gender:20,guardian:120,enrollment:80,district:100,state:100,address:240,photo_data:400000,signature_data:220000,document_data:1500000,document_name:120};
    for (const [key,value] of Object.entries(fields)) {
      if (value.length > limits[key]) return res.status(400).json({error:`${key} की जानकारी बहुत लंबी है।`});
    }
    if (fields.dob && !/^\d{4}-\d{2}-\d{2}$/.test(fields.dob)) {
      return res.status(400).json({error:'जन्मतिथि सही दर्ज करें।'});
    }
    if (fields.photo_data && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(fields.photo_data)) {
      return res.status(400).json({error:'फोटो केवल JPG, PNG या WEBP फॉर्मेट में अपलोड करें।'});
    }
    if (fields.signature_data && !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(fields.signature_data)) return res.status(400).json({error:'हस्ताक्षर JPG, PNG या WEBP में अपलोड करें।'});
    if (fields.document_data && !/^data:(?:application\/pdf|image\/(?:jpeg|png|webp));base64,[A-Za-z0-9+/]+={0,2}$/.test(fields.document_data)) return res.status(400).json({error:'दस्तावेज़ PDF या JPG/PNG/WEBP होना चाहिए।'});
    if (fields.gender && !['पुरुष','महिला','अन्य'].includes(fields.gender)) {
      return res.status(400).json({error:'लिंग का विकल्प सही चुनें।'});
    }
    db.prepare(`
      INSERT INTO student_profiles
      (user_id,phone,dob,gender,guardian,enrollment,district,state,address,photo_data,signature_data,document_data,document_name,updated_at)
      VALUES (@user_id,@phone,@dob,@gender,@guardian,@enrollment,@district,@state,@address,@photo_data,@signature_data,@document_data,@document_name,CURRENT_TIMESTAMP)
      ON CONFLICT(user_id) DO UPDATE SET
        phone=excluded.phone,dob=excluded.dob,gender=excluded.gender,
        guardian=excluded.guardian,enrollment=excluded.enrollment,
        district=excluded.district,state=excluded.state,address=excluded.address,
        photo_data=excluded.photo_data,signature_data=excluded.signature_data,
        document_data=excluded.document_data,document_name=excluded.document_name,updated_at=CURRENT_TIMESTAMP
    `).run({user_id:req.user.id,...fields});
    res.json({ok:true,message:'प्रोफाइल सेव हो गई।'});
  });

  app.get('/api/admin/student-records', auth, admin, (req,res) => {
    const q = String(req.query.q||'').trim().slice(0,120);
    const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`;
    const students = q
      ? db.prepare(`
          SELECT u.id,u.name,u.email,u.created_at,
                 COALESCE(p.phone,'') AS phone,COALESCE(p.enrollment,'') AS enrollment
          FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id
          WHERE u.role='student' AND
            (u.name LIKE ? ESCAPE '\\' OR u.email LIKE ? ESCAPE '\\'
             OR p.phone LIKE ? ESCAPE '\\' OR p.enrollment LIKE ? ESCAPE '\\')
          ORDER BY u.id DESC LIMIT 500
        `).all(like,like,like,like)
      : db.prepare(`
          SELECT u.id,u.name,u.email,u.created_at,
                 COALESCE(p.phone,'') AS phone,COALESCE(p.enrollment,'') AS enrollment
          FROM users u LEFT JOIN student_profiles p ON p.user_id=u.id
          WHERE u.role='student' ORDER BY u.id DESC LIMIT 500
        `).all();
    res.json(students);
  });

  app.get('/api/admin/student-records/export', auth, admin, (req,res) => {
    const ids = db.prepare("SELECT id FROM users WHERE role='student' ORDER BY name COLLATE NOCASE,id").all();
    const records = ids.map(row => collectRecord(row.id)).filter(Boolean);
    res.json({generatedAt:new Date().toISOString(),count:records.length,records});
  });

  app.get('/api/admin/student-records/:id', auth, admin, (req,res) => {
    const id = validId(req.params.id);
    if (!id) return res.status(400).json({error:'गलत Student ID'});
    const record = collectRecord(id);
    if (!record) return res.status(404).json({error:'Student रिकॉर्ड नहीं मिला।'});
    res.json(record);
  });

  app.post('/api/admin/student-records/:id/attendance', auth, admin, (req,res) => {
    const id = validId(req.params.id);
    const date = String(req.body?.date||'').trim();
    const status = String(req.body?.status||'').trim();
    const notes = String(req.body?.notes||'').trim().slice(0,300);
    if (!id || !db.prepare("SELECT id FROM users WHERE id=? AND role='student'").get(id)) {
      return res.status(404).json({error:'Student नहीं मिला।'});
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        !['present','absent','late','leave'].includes(status)) {
      return res.status(400).json({error:'तारीख और उपस्थिति का सही विकल्प चुनें।'});
    }
    db.prepare(`
      INSERT INTO attendance(user_id,attendance_date,status,notes,marked_by)
      VALUES(?,?,?,?,?)
      ON CONFLICT(user_id,attendance_date) DO UPDATE SET
        status=excluded.status,notes=excluded.notes,marked_by=excluded.marked_by,
        created_at=CURRENT_TIMESTAMP
    `).run(id,date,status,notes,req.user.id);
    res.json({ok:true,message:'उपस्थिति सेव हो गई।'});
  });
};
