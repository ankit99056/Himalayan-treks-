**Hosting on Cloudflare (pages + backend + admin together): see `CLOUDFLARE.md`.**

# Himalayan Treks

A Journey of Faith and Adventure. Website, booking system and admin dashboard in one Node.js app, with data kept in Supabase.

## Put this on GitHub and make it live

1. Upload this folder to your GitHub repository (see "Upload" below).
2. Deploy from GitHub on a Node host (Render, Railway, Fly.io). On Render: New, Blueprint, pick this repository (`render.yaml` is included).
3. In the host's environment settings add: `ADMIN_PASSWORD`, `SITE_URL`, `SUPABASE_URL` and `SUPABASE_SERVICE_KEY`.
4. Open `/healthz` (should say ok) and `/admin`, then make one test booking.

**Never put the Supabase secret key, the admin password or a `.env` file on GitHub.** The included `.gitignore` already blocks `.env` and local data.

Upload: with git, run `git remote add origin https://github.com/ankit99056/Himalayan-treks-.git` then `git push -u origin main`. Without git, use "uploading an existing file" on the repository page and drag in everything in this folder (the hidden `.github` folder is optional).

---

# Himalayan Treks: website and backend in one app

One program serves everything:

- **The website** at `/` (the file `public/index.html`).
- **The admin dashboard** at `/admin` (password protected).
- **The backend** at `/api/...`, which saves inquiries, lets customers look up, change or cancel their booking, and keeps trek prices.

Because the website and the backend share one address, there is nothing to connect. Inquiries go to your database, and the trek prices you set in the dashboard appear on the website (banners, posters, details and the chat).

It has no extra packages to install. It needs **Node.js 22.5 or newer** (it uses the SQLite database built into Node).

## Run it on your computer

```
node server.js
```

The first run prints a temporary admin password. To choose your own: `ADMIN_PASSWORD=your-long-password node server.js`.
Then open http://localhost:8787 for the website and http://localhost:8787/admin for the dashboard.

Check that everything works: `node test.js`

## Put it online

Use any host that runs Node 22 or Docker (Render, Railway, Fly.io, a VPS). Upload this whole folder and set these environment variables (see `.env.example`):

| Name | What it does |
| --- | --- |
| `ADMIN_PASSWORD` | Your dashboard password. Choose a long one. |
| `TRUST_PROXY` | Set to `1` on Render, Railway and similar hosts. |
| `DATA_DIR` | Folder for the database. **Use a persistent disk**, or the data is lost when the app restarts. |
| `SITE_URL` | Your public address, for example `https://www.himalayantreks.in`. Needed for Google (sitemap, canonical link) and for the preview picture when the link is shared on WhatsApp. |
| `UPI_ID`, `UPI_NAME` | UPI ID and the name on it. Shown to customers on the payment step, with an "Open my UPI app" button. Default: `9905617225@ptsbi`, Ankit Kumar. Set `UPI_ID=` (empty) to hide it. |
| `BANK_DETAILS` | Bank account details as plain text, shown for bank transfer. Default: State Bank of India, Paliganj, account name Ankit Kumar. Set `BANK_DETAILS=` (empty) to hide it. |
| `ADVANCE_PERCENT` | Suggested advance, default `25` (percent of the total). **Set this to your real advance.** Your team can still agree a different amount. |
| `NOTIFY_WEBHOOK_URL` | Optional. Gets a message for each new inquiry (Make, Zapier, n8n, Slack-style). |

Start command: `node server.js`. Docker: `docker build -t himalayan-treks .`, then run it with a volume mounted at `/data`.
Use HTTPS (your host usually gives it for free) and point your own domain at the host. Back up `himalayan.db` regularly.
Then follow the Google steps: add your address to Google Search Console and create a Google Business Profile.

## Upcoming trips and payment details on the website

Upcoming trip dates (start, end, registration last date, show or hide) are edited in `/admin` under "Upcoming trips". The website picks up changes by itself within about 2 minutes, no code change needed. The Manali poster shows the registration date live on top of the picture.

- **Upcoming trips** is a section near the top of the page. Each trip is one entry in the `UP` list in `public/index.html`: trek number, dates, last registration date, places, WhatsApp group and form links. After the last registration date the card says "Registration closed" and offers "Ask about last seats". After the trip's end date the card disappears by itself.
- **Payment details** is a section near the bottom of the page: UPI QR code, UPI ID, bank details and what to do after paying. These are written in `public/index.html` (the `PAYINFO` values and the Payment section) and as defaults in `server.js`. If your bank or UPI details change, update them in both places, or set `UPI_ID` and `BANK_DETAILS` on your host for the booking step.
- To add another group trip, add a trek in the `T`, `TI`, `RT`, `WXP`, `HLT`, `MO`, `F` and `PR` lists and a row in the trek seed in `server.js`, then add an entry to `UP`.

## Booking, terms and payment (inside "My booking")

**My booking** now has two choices: **Make a new booking** and **Find or change my booking**.

New booking has four steps: (1) trek, start date, number of travellers and contact details; (2) details of every traveller (name, age, gender, ID, city), an emergency contact and medical notes; (3) terms and conditions, with two tick boxes that must be ticked; (4) a review page to check everything before pressing **Confirm booking**. The booking ID is then shown, followed by the payment step.

**How payment works.** There is no payment gateway, so no money passes through the website. The customer sees the total and the suggested advance, pays to your UPI ID or bank account, then enters the transaction (UTR) number on the website. Their booking then shows "Details sent, being verified".
You check your bank or UPI app, open `/admin`, and set **Payment** to **Verified** (or **Rejected**). Verifying a New or Contacted booking sets it to Confirmed. Nobody can mark themselves as paid.
If a trek has no price yet, the customer is told the price will be confirmed, and no payment is asked. Set prices in the admin dashboard.

The terms version and the time the customer accepted them are saved with every booking. The terms text is in `public/index.html` (the `TERMS` list). It contains your strict no-refund policy (item 4). Have it reviewed by a lawyer before you rely on it.
The admin dashboard shows start date, travellers, ID details, emergency contact, medical notes, total and payment details, and the CSV export includes them.
Customers can pay online with a gateway such as Razorpay only after a payment gateway account is added. That is not included.

## Customer log in and log out

Visitors can sign up with name, phone number and a password (at least 8 characters), then log in from the **Log in** link in the menu. Once logged in they see **My account**, which lists their bookings (view, edit, cancel), lets them change their password, and has a **Log out** button. Their name and phone are filled into the inquiry form, and new inquiries are saved to their account.

- Logging out ends the session on the server and clears bookings saved in that browser, so it is safe on a shared computer.
- Sessions last 14 days. Passwords are stored only as salted scrypt hashes. The session cookie is HttpOnly and SameSite, and Secure on HTTPS.
- Wrong-password attempts are limited per phone number and per address.
- Forgot password: ask the customer to message you, then reset it with `POST /api/admin/users/:id/reset-password` (body `{"new_password":"..."}`, admin token). `GET /api/admin/users` lists accounts. There is no email or SMS reset, because the app does not send messages.
- Logging in is optional. Guests can still send inquiries and look up a booking with its ID and phone.
- The login link only appears when the website runs with its backend (this app), not in the standalone HTML file.

## Phone app (install from the website)

The website installs like an app on phones. Once it is online with HTTPS:

- **Android (Chrome):** a bar at the bottom offers **Install**. Or tap the menu (three dots), then **Install app**. The Himalayan Treks icon appears on the home screen and opens full screen, with no browser bar.
- **iPhone (Safari):** tap **Share**, then **Add to Home Screen**. A tip bar explains this.
- The app opens fast, and shows the last loaded page if the phone is offline. Bookings, login and prices always need internet.
- Updates reach every phone automatically when you update the website. Customers never need to reinstall.
- Needs HTTPS (your host gives it free). It will not install from plain `http://`, except on `localhost`.

To list it in the **Google Play Store**, you can wrap this installed web app for free using PWABuilder (pwabuilder.com): enter your website address and download the Android package. A Play Store developer account costs a one-time US$25.

## Launch checklist (before you share it publicly)

1. Put the app online with HTTPS and set `ADMIN_PASSWORD`, `TRUST_PROXY=1`, `DATA_DIR` (persistent disk) and `SITE_URL`.
2. Open your address on a phone: check the menu, a trek, the inquiry form, and Log in.
3. Send a test inquiry, find it in `/admin`, then delete it there.
4. Check `/robots.txt`, `/sitemap.xml` and `/healthz` open correctly. Use `/healthz` for uptime monitoring (UptimeRobot is free).
5. Add the site to Google Search Console, submit `/sitemap.xml`, and create a Google Business Profile.
6. Share the link on WhatsApp and Instagram once, to check the preview picture and title look right.
7. Check the trek photos, prices, inclusions and itineraries for treks other than Kedarkantha. They were written from general knowledge and need your approval.
8. Set a reminder to back up `himalayan.db` every week.

Built in for public use: the page is compressed and cached, Google and WhatsApp preview tags are included, `/admin` and `/api` are hidden from search engines, and unknown pages show a friendly "not found" page.

## Edit the website

Change `public/index.html` and restart the app. Do not remove the text `var API_BASE='';` in that file: the server replaces it so the page knows where its backend is.

## API

Public:

| Method and path | Purpose |
| --- | --- |
| `GET /api/treks` | Active treks with price. |
| `POST /api/inquiries` | Save an inquiry: `name, phone, email?, trek (1-12), month?, message?`. For a full booking also send `booking: true, start_date, travellers[], emergency_name, emergency_phone, medical?, terms_accepted: true`. |
| `POST /api/inquiries/:id/payment` | Customer sends payment details: `phone, method (UPI or Bank transfer), reference, amount`. |
| `GET /api/config/payment` | UPI ID, bank details and advance percent to show to customers. |
| `POST /api/inquiries/lookup` | Find a booking: `id, phone`. |
| `PATCH /api/inquiries/:id` | Customer edits their booking (only while status is New or Contacted). Send `phone` plus fields. |
| `POST /api/inquiries/:id/cancel` | Customer cancels. Send `phone`. |
| `POST /api/auth/register` | Create an account: `name, phone, email?, password`. Logs in. |
| `POST /api/auth/login` | `phone, password`. Sets the session cookie. |
| `POST /api/auth/logout` | Ends the session. |
| `GET /api/auth/me` | The logged-in customer, or `null`. |
| `POST /api/auth/password` | Change password: `password, new_password`. |
| `GET /api/my/bookings` | Bookings of the logged-in customer. |

Admin (send `Authorization: Bearer <token>` from `POST /api/admin/login`):
`GET /api/admin/inquiries?status=&q=`, `GET /api/admin/inquiries/:id`, `PATCH /api/admin/inquiries/:id` (`status`, `admin_note`, `pay_status`: Unpaid, Submitted, Verified or Rejected), `DELETE /api/admin/inquiries/:id`, `GET /api/admin/stats`, `GET /api/admin/export.csv`, `GET /api/admin/treks`, `PUT /api/admin/treks/:id` (`price_inr`, `active`).

Statuses: New, Contacted, Confirmed, Paid, Completed, Cancelled.

## Safety built in

The admin password is never stored. Admin sign-in uses signed tokens that expire after 12 hours. Requests are rate limited, input is checked and length-limited, database queries are parameterised, the CSV export blocks spreadsheet formula tricks, and customers can only see or change a booking if they know both its ID and phone number. Pages are sent with a content security policy and clickjacking protection.

## Limits to know

- Payments are not handled here. Confirm and collect payment yourself, then set the status to Paid.
- There is one admin password and no separate staff accounts.
- Emails to customers are not sent. Use the webhook, or tell customers on WhatsApp.
- Live weather on the route maps comes from Open-Meteo, a free service the visitor's browser contacts directly.
- It uses SQLite, which suits thousands of inquiries on one server. A much bigger business would move to a larger database.

## Final hosting checklist

1. Host that runs Node.js 22.5 or newer (Render, Railway, Fly.io, a VPS) or Docker (`Dockerfile` included). Plain static hosts will show the site but not bookings or login.
2. Set these environment variables: `SITE_URL` (your https address), `ADMIN_PASSWORD` (a strong one), `TOKEN_SECRET` (a long random text), `UPI_ID`, `UPI_NAME`, `ADVANCE_PERCENT`.
3. Set `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` (see "Database: Supabase" below) so bookings are kept safely.
4. Start with `node server.js`. Open `/healthz` to confirm it is running, then `/admin` to sign in.
5. Make a test booking, verify the payment in `/admin`, then delete the test entry.
6. Have the terms, no-refund policy and declaration form checked by a lawyer.

## Database: Supabase (connected)

Your Supabase project "Himalayan treks" is set up with all tables, locked so that only this app can use them. To make the app use it, set two environment settings on your host:

- `SUPABASE_URL` = `https://udxbzhcpgixpzqxkfoqu.supabase.co`
- `SUPABASE_SERVICE_KEY` = the **secret** (service role) key from Supabase, Project Settings, API Keys. Keep it private: only in your host's environment settings, never in the website, GitHub or a chat.

The start-up line then says `database: supabase`. Without these two settings the app uses a local file instead (good for testing only). Bookings, customers, payments and upcoming trips are then kept in Supabase and survive restarts. You can see them in Supabase, Table Editor. Tests: `npm test` (the second test checks the Supabase requests using a built-in imitation, so it needs no internet).

## Google Drive copy of your bookings

Every booking, payment, cancellation and change is also written to a Google Sheet in your Google Drive. Follow `google-drive/README.txt` (5 minutes, no code to write). Supabase stays the main database.

## Rating and Review

Customers who are logged in can write a review on the website (menu: Rating and Review). A new review is saved as "pending" and shows on the website only after you approve it in the admin page (section "Customer reviews"). You can also add a public reply, hide a review or delete it. Supabase users: run the `reviews` part of `supabase/schema.sql` once (already done for the "Himalayan treks" project).

## Sign up and forgot password (email OTP)

- **Log in** needs only phone number (or email) and password. No code.
- **Sign up** is confirmed with a 6-digit code sent to the customer's email.
- **Forgot password**: enter phone or email, confirm the code sent to the account's email, then create a new password.
- Codes last 10 minutes, allow 5 wrong tries, and can be re-sent after 45 seconds. SMS is not used.
- Older accounts that were created without an email cannot reset by email; reset those from the admin page.

**Easiest (free, uses your own Gmail):** follow `google-drive/EMAIL-OTP-SETUP.txt`. It sets `EMAIL_WEBHOOK_URL` and `EMAIL_WEBHOOK_SECRET`. About 100 codes a day.

Or, for more volume, add an email service: create a Resend or Brevo account, verify your sender, then set `RESEND_API_KEY` (or `BREVO_API_KEY`) and `EMAIL_FROM` as Secrets in Cloudflare (Worker, Settings, Variables and Secrets), never in GitHub. Run the SQL in `supabase/schema.sql` once if you use Supabase (it adds the `otps` table).

## Google Search Console and sitemap

Pages with their own address: `/`, `/upcoming`, `/treks`, `/banaras`, `/reviews`, `/about`, `/faq`, `/contact`. Set `SITE_URL` (for example `https://www.yourdomain.in`), deploy, then in Google Search Console add your site and submit `https://www.yourdomain.in/sitemap.xml`. `robots.txt` already points to it.
