require("dotenv").config();
const express=require("express"), helmet=require("helmet"), cors=require("cors");
const rateLimit=require("express-rate-limit"), bcrypt=require("bcryptjs"), jwt=require("jsonwebtoken");
const Database=require("better-sqlite3"), path=require("path");
const app=express(), db=new Database(path.join(__dirname,"bp-learning.sqlite"));
app.set('trust proxy', 1);
const PORT=process.env.PORT||3000, SECRET=process.env.JWT_SECRET;
if(!SECRET){console.error("Set JWT_SECRET in .env before starting.");process.exit(1);}
app.use(helmet({contentSecurityPolicy:false}));
app.use(cors());
app.use(express.json({limit:"30kb"}));
app.use(express.static(path.join(__dirname,"public")));
app.use("/api/",rateLimit({windowMs:15*60*1000,limit:180,standardHeaders:true,legacyHeaders:false}));
db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY AUTOINCREMENT,name TEXT NOT NULL,email TEXT UNIQUE NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'student',created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS courses(id INTEGER PRIMARY KEY AUTOINCREMENT,title TEXT NOT NULL,description TEXT NOT NULL,language TEXT DEFAULT 'Hindi',level TEXT DEFAULT 'Beginner',category TEXT DEFAULT 'General',content TEXT DEFAULT '',published INTEGER DEFAULT 1,created_at TEXT DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE IF NOT EXISTS progress(id INTEGER PRIMARY KEY AUTOINCREMENT,user_id INTEGER NOT NULL,course_id INTEGER NOT NULL,completed INTEGER DEFAULT 0,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,UNIQUE(user_id,course_id),FOREIGN KEY(user_id) REFERENCES users(id),FOREIGN KEY(course_id) REFERENCES courses(id));
`);
const count=db.prepare("SELECT COUNT(*) n FROM courses").get().n;
if(!count){
 const seed=db.prepare("INSERT INTO courses(title,description,language,level,category,content) VALUES(?,?,?,?,?,?)");
 [
 ["कंप्यूटर की बुनियादी जानकारी","कंप्यूटर, इंटरनेट और डिजिटल कौशल की शुरुआत।","Hindi","Beginner","Technology","कंप्यूटर एक इलेक्ट्रॉनिक उपकरण है जो डेटा को प्रोसेस करता है। इसके मुख्य भाग इनपुट, प्रोसेसिंग, आउटपुट और स्टोरेज हैं।"],
 ["AI और मशीन लर्निंग","Artificial Intelligence को सरल भाषा में समझें।","Hindi","Beginner","AI","AI ऐसी तकनीक है जिससे मशीनें भाषा, चित्र और डेटा जैसे कार्यों में सहायता कर सकती हैं। मशीन लर्निंग डेटा से पैटर्न सीखती है।"],
 ["English Speaking Basics","रोजमर्रा की अंग्रेज़ी बातचीत का अभ्यास।","English","Beginner","Language","Start with greetings: Hello, Good morning, How are you? Practice short sentences every day."],
 ["वेबसाइट बनाना","HTML, CSS और JavaScript की नींव।","Hindi","Beginner","Technology","HTML पेज का ढाँचा बनाता है। CSS उसका रूप तय करता है। JavaScript पेज में व्यवहार और इंटरैक्शन जोड़ता है।"],
 ["डिजिटल सुरक्षा","ऑनलाइन सुरक्षित रहने के तरीके।","Hindi","Beginner","Digital Skills","मजबूत और अलग पासवर्ड रखें। OTP किसी से साझा न करें। संदिग्ध लिंक और अनजान फाइलों से सावधान रहें।"],
 ["सामान्य विज्ञान","विज्ञान के मूल सिद्धांत।","Hindi","Beginner","Science","विज्ञान अवलोकन, प्रश्न, प्रयोग और प्रमाण के आधार पर प्राकृतिक दुनिया को समझने की विधि है।"]
 ].forEach(x=>seed.run(...x));
}
function tokenFor(user){return jwt.sign({id:user.id,role:user.role,name:user.name,email:user.email},SECRET,{expiresIn:"7d"});}
function auth(req,res,next){
 const h=req.headers.authorization||"",t=h.startsWith("Bearer ")?h.slice(7):"";
 try{req.user=jwt.verify(t,SECRET);next();}catch{return res.status(401).json({error:"कृपया दोबारा लॉगिन करें।"});}
}
function admin(req,res,next){if(req.user.role!=="admin")return res.status(403).json({error:"Admin access required"});next();}
app.get("/api/health",(req,res)=>res.json({ok:true,app:"BP AI Learning",aiConfigured:!!process.env.AI_API_KEY}));
app.post("/api/auth/register",async(req,res)=>{
 const {name,email,password}=req.body||{};
 if(!name||!email||!password||password.length<8)return res.status(400).json({error:"नाम, सही ईमेल और कम से कम 8 अक्षर का पासवर्ड दें।"});
 try{const hash=await bcrypt.hash(password,12);const info=db.prepare("INSERT INTO users(name,email,password) VALUES(?,?,?)").run(name.trim(),email.toLowerCase().trim(),hash);const user=db.prepare("SELECT id,name,email,role FROM users WHERE id=?").get(info.lastInsertRowid);res.json({token:tokenFor(user),user});}
 catch(e){res.status(409).json({error:"यह ईमेल पहले से पंजीकृत है।"});}
});
app.post("/api/auth/login",async(req,res)=>{
 const {email,password}=req.body||{};const user=db.prepare("SELECT * FROM users WHERE email=?").get((email||"").toLowerCase().trim());
 if(!user||!await bcrypt.compare(password||"",user.password))return res.status(401).json({error:"ईमेल या पासवर्ड गलत है।"});
 const safe={id:user.id,name:user.name,email:user.email,role:user.role};res.json({token:tokenFor(safe),user:safe});
});
app.get("/api/me",auth,(req,res)=>res.json({user:req.user}));
app.get("/api/courses",(req,res)=>res.json(db.prepare("SELECT id,title,description,language,level,category FROM courses WHERE published=1 ORDER BY id DESC").all()));
app.get("/api/courses/:id",(req,res)=>{const c=db.prepare("SELECT * FROM courses WHERE id=? AND published=1").get(req.params.id);if(!c)return res.status(404).json({error:"कोर्स नहीं मिला"});res.json(c);});
app.post("/api/progress/:id",auth,(req,res)=>{
 const id=Number(req.params.id),c=db.prepare("SELECT id FROM courses WHERE id=?").get(id);if(!c)return res.status(404).json({error:"कोर्स नहीं मिला"});
 const completed=req.body.completed?1:0;
 db.prepare("INSERT INTO progress(user_id,course_id,completed,updated_at) VALUES(?,?,?,CURRENT_TIMESTAMP) ON CONFLICT(user_id,course_id) DO UPDATE SET completed=excluded.completed,updated_at=CURRENT_TIMESTAMP").run(req.user.id,id,completed);
 res.json({ok:true});
});
app.get("/api/progress",auth,(req,res)=>res.json(db.prepare("SELECT p.course_id,p.completed,p.updated_at,c.title FROM progress p JOIN courses c ON c.id=p.course_id WHERE p.user_id=?").all(req.user.id)));
app.post("/api/ai/chat",rateLimit({windowMs:60*1000,limit:12}),async(req,res)=>{
 const {message,language="Hindi",history=[]}=req.body||{};
 if(typeof message!=="string"||!message.trim()||message.length>4000)return res.status(400).json({error:"कृपया 1 से 4000 अक्षरों के बीच सवाल लिखें।"});
 if(!process.env.AI_API_KEY)return res.json({reply:"AI Tutor अभी demo mode में है। लाइव AI जवाब चालू करने के लिए server की .env फाइल में AI_API_KEY सेट करें। आपका सवाल: "+message.trim()+"\n\nतब तक आप Courses सेक्शन में उपलब्ध पाठ पढ़ सकते हैं।",demo:true});
 try{
  const base=(process.env.AI_BASE_URL||"https://api.openai.com/v1").replace(/\/$/,"");
  const r=await fetch(base+"/chat/completions",{method:"POST",headers:{"Authorization":"Bearer "+process.env.AI_API_KEY,"Content-Type":"application/json"},body:JSON.stringify({model:process.env.AI_MODEL||"gpt-4o-mini",messages:[{role:"system",content:"You are BP AI Learning's patient tutor. Explain clearly at beginner level. Reply in "+language+" unless asked otherwise. Use examples and encourage learning."},...history.slice(-8).filter(x=>["user","assistant"].includes(x.role)),{role:"user",content:message.trim()}],temperature:0.6})});
  const data=await r.json();if(!r.ok)throw new Error(data.error?.message||"AI service error");
  res.json({reply:data.choices?.[0]?.message?.content||"माफ़ कीजिए, जवाब नहीं मिला।",demo:false});
 }catch(e){
  console.error("AI Tutor Error:", e.message);
  res.status(502).json({
    error:"AI सेवा से जवाब नहीं मिला। Server configuration जांचें"
  });
 }
});
app.get("/api/admin/stats",auth,admin,(req,res)=>res.json({users:db.prepare("SELECT COUNT(*) n FROM users WHERE role='student'").get().n,courses:db.prepare("SELECT COUNT(*) n FROM courses").get().n,completed:db.prepare("SELECT COUNT(*) n FROM progress WHERE completed=1").get().n}));
app.get("/api/admin/courses",auth,admin,(req,res)=>res.json(db.prepare("SELECT * FROM courses ORDER BY id DESC").all()));
app.post("/api/admin/courses",auth,admin,(req,res)=>{
 const {title,description,language,level,category,content,published}=req.body||{};
 if(!title||!description)return res.status(400).json({error:"शीर्षक और विवरण जरूरी हैं।"});
 const info=db.prepare("INSERT INTO courses(title,description,language,level,category,content,published) VALUES(?,?,?,?,?,?,?)").run(title,description,language||"Hindi",level||"Beginner",category||"General",content||"",published===false?0:1);
 res.json({ok:true,id:info.lastInsertRowid});
});
app.put("/api/admin/courses/:id",auth,admin,(req,res)=>{
 const {title,description,language,level,category,content,published}=req.body||{};
 db.prepare("UPDATE courses SET title=?,description=?,language=?,level=?,category=?,content=?,published=? WHERE id=?").run(title,description,language||"Hindi",level||"Beginner",category||"General",content||"",published?1:0,req.params.id);res.json({ok:true});
});
app.delete("/api/admin/courses/:id",auth,admin,(req,res)=>{db.prepare("DELETE FROM courses WHERE id=?").run(req.params.id);db.prepare("DELETE FROM progress WHERE course_id=?").run(req.params.id);res.json({ok:true});});
app.get("/api/admin/users",auth,admin,(req,res)=>res.json(db.prepare("SELECT id,name,email,role,created_at FROM users ORDER BY id DESC LIMIT 200").all()));
app.use("/api",(req,res)=>res.status(404).json({error:"API route not found"}));
// Website Home Page
app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

// CSS File
app.get("/style.css", (req, res) => {
  res.sendFile(path.join(__dirname, "style.css"));
});

// JavaScript File
app.get("/app.js", (req, res) => {
  res.sendFile(path.join(__dirname, "app.js"));
});
// BP 3D Logo
app.get("/bp-logo.png", (req, res) => {
  res.sendFile(path.join(__dirname, "bp-logo.png"));
});
// PWA Manifest
app.get("/manifest.json", (req, res) => {
  res.sendFile(path.join(__dirname, "manifest.json"));
});

// Service Worker
app.get("/sw.js", (req, res) => {
  res.sendFile(path.join(__dirname, "sw.js"));
});
async function startServer() {
  try {
    const email = (process.env.ADMIN_EMAIL || "").trim().toLowerCase();
    const pass = process.env.ADMIN_PASSWORD;
    const name = process.env.ADMIN_NAME || "BP Admin";

    if (email && pass) {
      const existing = db.prepare(
        "SELECT id FROM users WHERE email=?"
      ).get(email);

      const hash = await bcrypt.hash(pass, 12);

      if (existing) {
        db.prepare(
          "UPDATE users SET role='admin', password=? WHERE email=?"
        ).run(hash, email);
      } else {
        db.prepare(
          "INSERT INTO users(name,email,password,role) VALUES(?,?,?,'admin')"
        ).run(name, email, hash);
      }
    } else {
      console.warn("Admin credentials are not configured.");
    }

    app.listen(PORT, () => {
      console.log(`BP AI Learning running on port ${PORT}`);
    });

  } catch (error) {
    console.error("Server startup failed:", error);
    process.exit(1);
  }
}

startServer();
