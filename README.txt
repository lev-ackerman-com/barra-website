SURVIVOR BUS WEBSITE

OPEN IT
Double-click index.html.

MAKE THE EMAIL WORK
1. Open assets/js/config.js and put in the company email.
2. Upload the whole folder online (Netlify, GitHub Pages, or the company hosting). Email will not send when the page is opened from your computer.
3. On the first test submit, FormSubmit sends a confirmation email. Click it once.

BUS QR CODES (one QR per bus)
Make a QR code for: https://your-site.com/?bus=8524
Change the bus number per QR. The forms fill in automatically.

CHANGE BEFORE POSTING
- Phone and terminals: index.html (search "Contact us")
- Photos: assets/images/ (keep the same file names)
- Sample trips: assets/js/main.js


python -m http.server 4000


# Build 
npm install
npm run build

ACCOUNTS (Firebase: Sign up, Log in, My account)
1. console.firebase.google.com > Add project > Add app (Web </>) > copy "firebaseConfig".
2. Paste it into assets/js/firebase-config.js (replace every PASTE_... value).
3. Authentication > Sign-in method > enable Email/Password (and Google, optional).
4. Authentication > Settings > Authorized domains > add your website domain (the *.workers.dev or custom domain).
5. Firestore Database > Create database (Production mode, region asia-southeast1).
6. Firestore Database > Rules > paste everything from firestore.rules > Publish.
7. Deploy as usual. Sign up with a Gmail, open the link in the email, then press "I've verified" on the Services section.

DATABASE (Cloud Firestore)
users/{uid}      name, email, phone, role ("user"), createdAt
requests/{id}    uid, type (rental|complaint|lost|feedback), status (pending|received|done|cancelled),
                 name, email, phone, summary, fields{...form answers}, createdAt
Passwords are never stored by us: Firebase Authentication stores only a salted hash.
Gmail-only is enforced in the form AND in firestore.rules (a verified @gmail.com account is required).
After login the user lands on Profile settings. Pages inside the account: Profile settings, Services, My requests (hash #account, #account-services, #account-requests).
Update firestore.rules in Firebase (role is now "user", profile has an optional "contact" field).

USERNAME LOGIN (bago)
Sign up: First name, Last name, Username, Gmail, phone (optional), password.
Log in: pwedeng Username O Gmail.
users/{uid}            dagdag: firstName, lastName, username  (name = "First Last" pa rin)
usernames/{username}   uid, email, createdAt   (para malaman ang email kapag username ang ginamit sa login)
IMPORTANT: i-paste ulit ang buong firestore.rules sa Firebase > Firestore Database > Rules > Publish.
Hindi gagana ang sign up at username login hangga't hindi napa-publish ang bagong rules.
Ang mga lumang account (walang username) ay Gmail pa rin ang gamit sa login.

DELETE ACCOUNT (password + 6-digit code sa Gmail)
Flow: Delete my account -> password (o Google) -> 6-digit code sa Gmail (10 minuto, 1 beses gamit, 5 try max, 1 code kada 60 segundo) -> Delete.
Ang Worker ang nagde-delete (users/{uid}.deleted = true, tapos binubura ang login, tapos email na "Your account was deleted").
Hindi na kayang mag-delete ng browser mismo. Inalis na ang rule sa firestore.rules na nagpapahintulot nito.
Walang bagong secret na kailangan. Optional: magdagdag ng secret OTP_SECRET (kahit anong mahabang random text) para sa hash ng code.
Ang code ay itinatabi sa Durable Object na "OtpBox" (nasa wrangler.jsonc). Awtomatikong ginagawa ito ng deploy.
IMPORTANT: i-paste ulit ang buong firestore.rules sa Firebase > Firestore Database > Rules > Publish.