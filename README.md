# Bazzix Academy

A website where students register for free, enrol in classes, and get access to
live-session links and recorded lessons. You manage everything from an admin area.

## What it does

**Students**
- Register and log in (passwords are hashed, sessions use secure cookies)
- Browse classes, enrol for free, leave a class
- See "My classes"
- Watch recorded lessons (YouTube / Vimeo play right on the page) and join live sessions
- Lesson links are **locked on the server**: people who are not enrolled never receive them

**You (admin)**
- Create, edit, publish/unpublish and delete classes
- Add recorded lessons (video link) and live lessons (meeting link + date/time)
- See every student and who is enrolled in each class

## Run it on your computer

Requires Node.js 18 or newer.

```bash
npm install
cp .env.example .env      # then edit .env (see below)
npm start
```

Open http://localhost:3000

In `.env`, set at least:
- `ADMIN_EMAIL` and `ADMIN_PASSWORD` - your admin login (created on first start)
- `JWT_SECRET` - a long random string. Generate one with:
  `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`

Log in with your admin email and you will see an **Admin** link in the menu.

Optional: set `COMMUNITY_URL` to your WhatsApp community invite link. Logged-in students
then see a "Join the Bazzix Tech Hub community" card. Leave it empty to hide the card.

## Adding a class

1. Admin > **New class** > fill in title, description, level > Create
2. On the class page, **Add lesson**
   - *Recorded video*: paste a YouTube or Vimeo link (unlisted videos are ideal)
   - *Live session*: paste your Google Meet / Zoom link and pick the date and time.
     Students see the time in their own time zone.

## Putting it online

Because it has a database, it needs a host that runs Node and keeps files between
restarts. Good options: Render, Railway, Fly.io, or a small VPS.

1. Set these environment variables on the host: `NODE_ENV=production`,
   `JWT_SECRET`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`
2. Start command: `npm start`
3. Attach a persistent disk/volume and point `DATA_DIR` to it (for example
   `DATA_DIR=/var/data`), otherwise the database is wiped on every deploy
4. Serve over HTTPS (all of the hosts above do this for you)

Back up the `academy.db` file regularly - it holds all your students and classes.

## Project layout

```
server.js        API, login, access control
db.js            SQLite database setup
public/          The website (index.html, styles.css, app.js)
.env.example     Settings template
```

## Ideas for next steps

- Password reset by email
- Paid classes (Paystack or Flutterwave) - enrolment would happen after payment succeeds
- Email reminders before live sessions
- Certificates on completion
