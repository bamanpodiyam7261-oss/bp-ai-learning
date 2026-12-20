# BP AI Learning — Full-stack starter

A single codebase for a responsive learning website and an Android-installable PWA, with a Node/Express API, SQLite database, student accounts, admin dashboard, course CRUD, progress tracking, and optional AI tutor integration.

## Requirements
- Node.js 20+ (LTS recommended)
- npm
- Internet connection for optional hosted AI API and Google Fonts

## Run locally
1. Extract the ZIP.
2. Open a terminal in the project folder.
3. Run `npm install`.
4. Copy `.env.example` to `.env`.
5. Set a long random `JWT_SECRET`, and change `ADMIN_EMAIL` and `ADMIN_PASSWORD`.
6. Run `npm start`.
7. Open `http://localhost:3000`.

The admin user is created automatically on first start. If that email already exists, its role is promoted to admin. Change the example credentials before exposing the app to the internet.

## Turn on live AI Tutor
Add a valid API key to `.env` as `AI_API_KEY=...`. Configure `AI_BASE_URL` and `AI_MODEL` for your provider if needed, then restart the server. The API key stays on the server and is never sent to the browser. Without a key the tutor returns a clearly labelled demo response. API usage may cost money; set provider-side usage limits.

## Android
The site is a Progressive Web App. For a quick Android install, deploy it over HTTPS and open the URL in Chrome on Android, then use browser menu → Install app / Add to Home screen.

For a native APK, add Capacitor in a separate build step:
1. Install Android Studio and Java 17.
2. In this folder run `npm install @capacitor/core @capacitor/cli @capacitor/android`.
3. Run `npx cap init "BP AI Learning" "com.bplearning.app" --web-dir public`.
4. Ensure the server URL is configured for your deployed HTTPS domain (a native wrapper must call the hosted backend; do not use localhost on the phone).
5. Run `npx cap add android` and `npx cap open android`.
6. Build → Build Bundle(s) / APK(s) in Android Studio.

For a production Android app, configure a proper hosted API URL and test login, network security, navigation and offline behavior on real devices.

## Deploy
Deploy the Node app to a Node-compatible host with persistent disk storage. SQLite needs persistent storage for `bp-learning.sqlite`; if the host has ephemeral filesystem, use managed PostgreSQL instead or mount a persistent volume. Set environment variables in the host dashboard. Use HTTPS.

## Included features
- Premium responsive website
- PWA manifest and service worker
- 9 language options for AI Tutor response language
- Student register/login (bcrypt password hashes, JWT)
- Course listing and lesson content
- Student progress tracking (login required)
- Admin dashboard: stats, add/delete courses, list users
- AI Tutor API with rate limit and server-side API key
- Seed courses on first launch

## Production checklist before public launch
- Replace default admin credentials and use a strong random JWT secret.
- Configure HTTPS, persistent database backups and monitoring.
- Add email verification, password reset, account deletion and privacy/terms pages.
- Add moderation and stronger abuse controls for public AI chat.
- Add admin edit/publish UI, course uploads/video hosting, quizzes, certificates and analytics.
- Review local privacy, consumer and education requirements.
- Add automated tests and security review. This starter is a foundation, not a certified production service.


## Student records, exports, and persistent storage

- Student profiles are stored in SQLite (`student_profiles`) and are linked to the authenticated student account. Admins can search and view records in the Admin dashboard.
- Admin exports: Excel-compatible student register (`.xls`), combined Word-compatible records (`.doc`), and printable PDF. Each student's detail view also has an individual Word-compatible download. Word/Excel files are generated as Office-readable HTML documents, so Microsoft Word/Excel can open them.
- For Render deployment, attach a **Persistent Disk** and set `DATABASE_PATH` to a file inside its mount path, for example `/var/data/bp-learning.sqlite`. Without a persistent disk, local SQLite data on a typical ephemeral deployment may be lost on redeploy/restart.
- Keep a separate scheduled backup of the database file and test restoring it. Do not upload `.env`, database files, identity documents, or student personal data to the public GitHub repository.
