# Calf Care

A small, installable web app (PWA) for **gentle daily calf-strengthening and circulation exercises**, with guided timers, reminders, a symptom log and built-in safety rules.

- Plain HTML, CSS and JavaScript (ES modules), with **no build step and no dependencies**.
- **No backend, no accounts, no analytics, and no network requests.** All data stays in `localStorage` on your device.
- Works offline once opened, and can be installed to your phone's home screen.

> **Disclaimer:** this is a personal exercise helper, **not medical advice**. Follow guidance from your doctors and physiotherapist.

## Features

| Area | What it does |
|---|---|
| **Today** | A checklist of today's sessions (morning, mid-morning, afternoon, evening, bedtime), a progress bar and a big **Start** button for the next session. |
| **Guided session** | Goes through each exercise in turn, with a "get ready" intro, a large countdown, an automatic rep counter, and a rhythm cue (a soft beat plus a growing/shrinking circle, e.g. 1 s up, 1 s pause, 3 s down). Includes Pause, Skip, rest timers (+15 s), side-switch pauses, an optional tap-to-count mode, **Stop: it hurts**, and the Screen Wake Lock. |
| **12 exercises** | Each has step-by-step instructions, an animated SVG, a default dose, a "go gently" tip and a "stop if" warning. Standing calf raises stay locked until you unlock progression. |
| **Schedule builder** | Templates (Gentle start, Flare day, Building). Add, remove and reorder exercises per slot, set slot times, and adjust reps, sets and durations. |
| **Weekly progression** | Proposes +2 reps, or +1 set at the rep cap (or a little more time). It only applies when you tap **Accept**. You can always choose **Hold** or **Ease back**, and it is **blocked** if you reported pain in the last 7 days. |
| **Log** | After each session: little-toe pain (0–10), heat/redness (0–10), optional room temperature and notes. Shows a weekly chart of sessions against symptoms (with a table view) and gentle streaks that never reset because of rest days. |
| **Safety rules** | Toe pain ≥ 5 or heat/redness ≥ 7 brings up a prompt to stop and do an elevation break, and makes the next session about 40% lighter. A "When to get medical help" panel is always one tap away. |
| **Export** | CSV download, a printable summary (print or save as PDF) for your doctor or physio, and a JSON backup/restore. |
| **Reminders** | Every 30–120 min between set times, or at your slot times. Uses system notifications via the service worker (with *Start now* and *Snooze 10 min*), an in-app banner, and an **.ics calendar export** as the reliable backup. |
| **Settings** | °C/°F, sound, vibration, rep counting mode, large text, light/dark/auto theme, reduce motion, unlock progression, and reset all data. |
| **Accessibility** | Semantic HTML, ARIA labels, a live region for session cues, tap targets of at least 48–56 px, high contrast, a large-text mode, and respect for `prefers-reduced-motion`. |

### About reminders (limitations)

A web app with no server **cannot reliably wake itself at an exact time once fully closed**.

- **Reminders work best while the app is open or in the background.** When it is open you'll see a banner with Start, Snooze and Dismiss.
- **Android (Chrome), installed:** notifications work. Chrome's Periodic Background Sync may also deliver reminders while the app is closed, but Chrome decides the timing.
- **iPhone/iPad:** notifications only work for apps added to the Home Screen from Safari (iOS 16.4+), and iOS still won't fire timed reminders while the app is closed.
- **Most reliable:** Settings → Reminders → **Add to my calendar (.ics)**. Your calendar app will then alert you every day at your reminder times.

## Run it locally

You need [Node.js](https://nodejs.org) 18+ (only for the tiny dev server and the tests; the app itself needs nothing).

```bash
npm start          # serves the app at http://localhost:8080
npm test           # unit tests: timers, rep counter, progression, safety, reminders, CSV
npm run test:e2e   # browser test at phone size (needs Playwright + Chromium installed)
```

Any static server works too, e.g. `python3 -m http.server 8080`. Service workers need `http://localhost` or HTTPS.

## Deploy

There's nothing to build. Upload the folder as-is.

**GitHub Pages:** push to your repository, then go to *Settings → Pages → Build and deployment → Deploy from a branch*, choose `main` and `/ (root)`. The app will be at `https://<user>.github.io/<repo>/`. All paths are relative, so a sub-folder URL works.

**Netlify:** drag the project folder onto <https://app.netlify.com/drop>, or connect the repo with no build command and publish directory `.`.

After you change files, bump `VERSION` in `sw.js` so installed copies pick up the update.

## Install on your phone

1. Open the deployed HTTPS link on your phone.
2. **Android (Chrome):** tap ⋮ → **Install app** (or **Add to Home screen**).
3. **iPhone (Safari):** tap the **Share** button → **Add to Home Screen** → **Add**. Then open Calf Care from the home-screen icon (not from Safari) and turn on reminders in Settings.
4. Open it once while online. After that it works offline.

## Project structure

```
index.html            App shell, dialogs, tab bar
manifest.webmanifest  PWA manifest
sw.js                 Service worker: offline cache, notification actions, periodic sync
css/styles.css        Theme tokens (light/dark), components, illustrations, print styles
js/app.js             Router and all screens (Today, Exercises, Schedule, Log, Settings, Session)
js/engine.js          Session timeline + runner (timers, tempo, reps, rests). DOM-free and tested
js/exercises.js       The 12 exercises: steps, tips, warnings, doses, tempos
js/illustrations.js   Animated SVG illustrations
js/schedule.js        Slots, templates, levels, weekly progression
js/safety.js          Safety thresholds and medical-help text
js/history.js         Log entries, streaks, chart data, CSV, report summary
js/reminders.js       Reminder times, due checks, .ics export, notification glue
js/feedback.js        Soft beats (Web Audio), vibration, Screen Wake Lock
js/chart.js           Weekly SVG chart (sessions + symptoms) with table view
js/store.js           localStorage persistence
icons/                App icons (SVG sources + PNGs; regenerate with `npm run icons`)
tests/                Unit tests (node:test) and an end-to-end browser test
```

## Privacy

No cookies, analytics, fonts or scripts from other sites. A Content-Security-Policy blocks external requests. Your log only leaves the device when you choose to download or share an export.

---

# Fluid Log (in `fluid-log/`)

A second, separate app in this repo: an installable iPhone web app for tracking **fluid intake and urine output**.

- **Today:** a progress ring against your daily target, how much is left, and whether you're on pace for your waking hours. Shows intake, output and balance (in − out), plus a breakdown by drink.
- **Log intake:** one tap on a drink type (Water, Tea, Coffee, Milk, Juice, Soft drink, Soup, Other, or your own), pick a volume, adjust the time if needed, and add an optional note. It remembers the last volume you used for each drink.
- **Log output:** urine volume and time.
- **Edit or delete** any entry (with undo). Browse back to earlier days to see or add entries.
- **History:** 7/14/30/90-day chart of intake vs output vs target, averages, days the target was met, and a day list you can tap into.
- **Daily target:** set in Settings. A new target applies from today, so earlier days are still judged against the target they had.
- **Export:** all entries as CSV, daily totals as CSV, and a JSON backup you can restore. On iPhone this opens the share sheet, so you can save to Files, AirDrop or email.
- ml or US fl oz, light/dark mode, works offline. No accounts and no network requests; data is stored on the device.

URL once GitHub Pages is on: `https://<user>.github.io/<repo>/fluid-log/`

**iPhone:** open the link in Safari → Share → **Add to Home Screen**, then always open it from the home-screen icon. Safari can clear data for sites you haven't visited in a while, but home-screen web apps are exempt. Still, make a JSON backup now and then.

Tests: `npm test` (includes `tests/unit/fluid-log.test.js`). Icons: `node scripts/make-fluid-icons.cjs`. After changing files, bump `VERSION` in `fluid-log/sw.js`.

---

# Trip Planner (in `travel-planner/`)

A third, separate app: an installable web app (works in any browser and on iPhone) for **planning a trip together**: flights, hotels, car hire, drives, trains/ferries and daily activities. It shows what's on today, maps the whole trip, and works out drive times.

- **Today:** the day's timeline, a Now card (what's on and what's next; the plan on now is outlined, finished ones fade), where you're staying, and car hire in progress. Swipe through the trip with the day strip or the ‹ › arrows.
- **Weather on Today:** each day shows 📍 where the forecast is for (the trip's destination from Plan → Edit for the main stay, otherwise the town you're staying in or arriving at), then conditions, high/low, chance of rain and strong wind. On a **ski trip** a second line shows the new snow that day and the **snow depth at the top and in the valley**: the top is the highest ground within 5 km of where you stay and the valley the lowest (the heights are shown under the days). Forecasts cover the next 16 days, so they appear about two weeks before you go; they're saved on the phone (shown offline) and refreshed every couple of hours. Data from [Open-Meteo](https://open-meteo.com) (free, no key). Snow depths are weather-model estimates, not the resort's official snow report. Shown in °F and inches when distances are set to miles.
- **Live checks on Today (AI):** flight tiles have **Check flight status** (on time / delayed / cancelled, new departure time, terminal, gate, arrival, with the source and when it was checked). On shared trips the status comes from airline schedule data (AeroDataBox, through the trip server; the same as **Find flight**), with Claude's web search as a fallback. It's checked automatically while the app is open, from 2 days before departure until the flight lands: every 12 h at first, every 3 h on the last day, every 30 min in the last 3 hours, hourly in the air; **Refresh** checks straight away. Drive tiles have **Check for delays on the route**: the app gets the main roads from the route and Claude searches for roadworks, closures and incidents on them that day (it can't see live congestion; use Directions in Maps for that). Results are kept on the phone until you tap Refresh.
- **Ask about this trip (AI chat):** the 💬 button in the top bar opens a chat that knows the whole trip (bookings, times, places, booking references, notes, costs and payments, budget, and the text of attached documents) and can search the web for things like weather and opening hours, with sources. Answers stream in as they're written. The conversation is kept per trip on the phone (**New chat** clears it). It only answers questions; it can't change the plan. Uses your own API key; the trip details are sent to Anthropic with each question.
- **Flight lookup (AI):** when adding a flight, enter just the flight number and date and tap **Find flight**: the airline, airports (placed on the map), local departure and arrival times (including next-day arrivals) and departure/arrival terminals are filled in from the web. Check and save. Existing flights have **Update from the flight number**. Terminals show on the Today tiles.
- **Ideas:** when the chat recommends restaurants, activities or attractions, each appears as a card with **☆ Save idea**, **＋ Add to plan** and **Map**. Saved ideas go in the shared **💡 Ideas** list at the top of the Plan tab, where admins can add one to the plan (it then leaves Ideas) or remove it; everyone on the trip sees them, and the chat knows about them.
- **Offline:** shared trips keep a copy on the phone. With no signal you see the trip as it was last synced (and can tick packing or to-dos, which sync later); if the app is opened with no signal before sync could start, it shows the saved copy ("Offline copy · time") and reconnects by itself as soon as you're back online, pulling the latest changes. The app's files and the sync library are kept for offline starts.
- **🔒 App lock (Face ID):** Settings → App lock asks for Face ID (Touch ID on a Mac, or the phone's passcode as a fallback) to open the app on that phone, and again after you leave it (straight away, or after 1, 5 or 15 minutes). It uses a passkey on the device, so there's no password and nothing leaves the phone; it hides the app from someone holding your phone but doesn't encrypt the data. Each phone is set up separately; on iPhone, use the Home Screen app. If the passkey is ever deleted, *Can't unlock?* removes the lock together with the trips on that phone (shared trips can be reopened from their link).
- **AI chat offline:** both chats (💬 and Plan with AI) show a clear "You're offline" note and don't take questions until the connection is back; earlier answers stay readable.
- **Who's going:** a new trip asks how many people and their names. They become the packing list's people and are offered as "Who" on to-dos, and the number sets the travellers for booking links.
- **Plan (planning checklist):** the Plan tab shows the trip basics (destination, dates, travellers; tap **Edit** to change), your lists (To do, Packing, Ideas), and a checklist: **Getting there & back** (flags a missing way back), **Where you're staying** (which nights have no booking), **Getting around**, **Things to do**, **Eating out**, **Ski extras** (on ski trips) and **Before you go**. Each section lists what's booked and links to booking sites (Booking.com, Airbnb, Google Flights, Skyscanner, Kayak, GetYourGuide, Viator, Google Maps, Tripadvisor…) with the destination, dates and travellers filled in where the site allows. Your plans day by day are on Today.
- **Plan with AI:** on the Plan tab, a planning chat (separate from the 💬 trip chat) for ideas, a day-by-day plan, and what to book and when. It knows your dates, stays, travellers and what's still to plan; suggested places come with Save idea / Add to plan / Find tickets, and booking jobs with Add to to-do.
- **To-do list:** Plan → ✅ To do. Things to book, buy or sort out, with an optional due date and who's doing it; tick them off, edit, or remove. Due and overdue to-dos show on Today and get a 9:00 reminder. In the 💬 chat, ask "what do we still need to book?" or "add renewing the passports to the to-do list" and tap **＋ Add to to-do** on the suggestions; the chat also knows what's on the list. Everyone on the trip can add and tick, including view-only phones. *Needs the updated `firestore.rules` pasted into Firebase.*
- **Ideas:** places and activities you might do. Save them from the chat, or add them by hand with **＋ Add idea** on the Plan tab.
- **🛟 Safety & documents** (card on the Plan tab): the emergency numbers for the trip's country (worked out from the bookings, or choose it), with one-tap calling; an AI summary of the current official travel advice (UK Foreign Office / US State Department: safety level, warnings, entry rules, health) with links to the official pages; travel insurance, passports, health cards, visas and other documents with their numbers, phone lines and attached photos or PDFs; and contacts, plus the phone numbers already on your bookings. It's all saved with the trip, so it works offline, and during the trip Today shows the local emergency number. Everyone with the trip link can see these, so think twice before saving full passport numbers on a widely shared trip.
- **Packing list:** Plan → 🎒 Packing. Add the people on the trip, then things to take for **each person**, one person, or **shared**, with categories and quantities; tick them off as they're packed, filter by person, hide packed items, untick all for the trip home. Start from a ready-made list (Ski trip, Beach, City break, Essentials) or **✨ Suggest a list** (Claude looks at the destination, dates, weather, activities and people). Everyone on the trip can tick, including view-only phones, and the chat knows what's still to pack. *Needs the updated `firestore.rules` pasted into Firebase.*
- **Booking details:** tapping a plan on Today shows its details read only (times, addresses with Directions, references, cost and payment, notes, documents). **✏️ Edit** (admin phones) opens the form; Save or Cancel brings you back to the details.
- **Compact tiles:** Today and Plan show the essentials (time, title, one key line, live status chip). Tap ⌄ on a tile for everything (terminals, refs, costs, documents, notes, directions, live checks), or **Expand all / Collapse all**; remembered per phone.
- **Pull to refresh:** pull down at the top of Today (or tap **↻ Refresh**) to re-check live flight status and road checks already run for that day, update times and check for an app update.
- **Directions:** every tile with a place (activities, restaurants, hotels, car pick-up, departure airports, drives) has **🧭 Directions**, and so does every address in a booking. It opens Google Maps (or Apple Maps, under Settings → On this device) with directions from wherever the phone is now; the maps app uses its own live location.
- **Swipe left to delete** a plan on Today or Plan (admin phones): a short swipe shows **Delete**, a long swipe deletes straight away, and there's always **Undo**.
- **Drive times between plans:** when two plans on the same day are in different places (hotel → museum, airport → hotel, back to the hotel at night), it shows the estimated drive time and distance, and warns you when there isn't enough time (**tight** or **you'd be late**). There's a **Directions** link that opens Apple Maps on iPhone and Google Maps elsewhere.
- **Drive planner:** add a drive with *From*, *To* and *Leave at*, and it calculates the duration, distance and arrival time. Add a traffic buffer (+10% by default, set per trip) and time for stops. There's also a stand-alone **Drive time calculator** (Map tab or the + button).
- **Plan:** the whole itinerary, day by day.
- **Map:** every place on an OpenStreetMap map. Flights show as arcs, drives follow the actual roads, and you can filter by day. Tap a pin for details and directions.
- **Place search:** type a place, address or airport and pick from the results. Places you've already used show up as one-tap chips, and you can use your current location.
- **Sharing:** with sync turned on (below), everyone with the trip link sees the same plan and can edit it. Changes appear within seconds, and it works offline (changes sync when you're back online). It shows who last edited each item.
- **Documents:** attach tickets, booking confirmations, PDFs and photos to any booking (up to 10 MB each; large photos are shrunk automatically). Bookings with documents show a 📎 on the timeline, and **Settings → Documents** lists them all in one place. Tap **View** to preview, open, or **Share / Save to Files**. On shared trips everyone sees the documents, and the app downloads them in the background so they're there at the airport with no signal.
- **Costs & Budget:** every booking has a cost (any currency) and a payment status: *Not paid yet*, *Deposit paid* (with the deposit amount and an optional *Balance due by* date) or *Paid in full*. The **Budget** tab shows planned spend against your total budget, paid vs still to pay (deposits count as paid, the balance as still to pay), **Upcoming payments** in date order with overdue balances flagged, spend by category and by day (hotel and car hire costs are spread across their nights/days), and which bookings still have no cost. Set the trip's home currency and exchange rates there; costs in a currency without a rate are flagged rather than silently ignored.
- **Spending (not tied to a booking):** Budget → **＋ Add spending** logs meals, lift passes, fuel, souvenirs and so on: amount (any currency; the app remembers the last one you used), what for, category, date (today by default), who paid and a note. Entries are listed by day, tap one to edit or delete it. They count as spent in the totals, the budget left, and the by-category and by-day charts, and the 💬 chat knows about them. Everyone on the trip can add spending, including view-only phones. *Needs the updated `firestore.rules` pasted into Firebase.*
- **Scan bookings (AI):** tap **+ → Scan a booking**, then take a photo, pick a screenshot or PDF, or paste a confirmation email. Claude reads it, finds every booking in it (e.g. outbound and return flights), fills in times, places, booking refs and prices, and puts the places on the map. Review anything that's missing, then add them in one tap. The original is attached to each booking, and for photos the text is saved too. Any image or PDF document can also be turned into text later (**View → Get the text from this document**). See *Turn on scanning* below.
- **Export:** add everything to your calendar (.ics), or download/import a JSON backup (plans only, not documents).

URL once GitHub Pages is on: `https://<user>.github.io/<repo>/travel-planner/`. On iPhone: Safari → Share → **Add to Home Screen**.

**Services used** (free, no API keys): map tiles from OpenStreetMap, weather from Open-Meteo, place search from [Nominatim](https://nominatim.org), driving routes from the [OSRM](https://project-osrm.org) public server. Drive times don't include live traffic, which is why there's a buffer. These public servers are fine for personal use but have fair-use limits; the app spaces out requests and caches routes on the device.

## Turn on sharing (one-time, about 5 minutes)

Without this, trips are saved only on the device you made them on. To share live with other people, connect the app to a free Firebase database:

1. Go to <https://console.firebase.google.com>, click **Create a project** (Google Analytics is not needed).
2. **Build → Firestore Database → Create database.** Pick a location near you and start in **production mode**.
3. **Firestore → Rules:** replace the rules with the contents of [`travel-planner/firestore.rules`](travel-planner/firestore.rules), then click **Publish**.
4. **Build → Authentication → Get started → Sign-in method → Anonymous → Enable.** (No one has to make an account; this just lets the rules check that the request comes from the app.)
5. **Authentication → Settings → Authorized domains:** add `<user>.github.io`.
6. **Project settings (⚙️) → Your apps → Web (`</>`)**, register an app (no hosting), and copy the `firebaseConfig` values into [`travel-planner/js/config.js`](travel-planner/js/config.js):
   ```js
   export const firebaseConfig = {
     apiKey: 'AIza…',
     authDomain: 'your-project.firebaseapp.com',
     projectId: 'your-project',
     appId: '1:…:web:…',
   };
   ```
   This config is not a secret, so committing it is fine: access is controlled by the rules.
7. Commit, push, and bump `VERSION` in `travel-planner/sw.js`.

Now new trips are shared. Trips you made before turning on sync have a **Move to shared sync** button (Settings tab).

**Documents** are stored in the same Firestore database (split into chunks under 1 MB), so you don't need Firebase Storage, which requires the paid plan on new projects. The free tier includes 1 GB of Firestore storage. Whenever `firestore.rules` changes, paste it into the Firebase console again.

### View link and admin link

Each shared trip has two links, under **Settings → Share**:

| Link | Send it to | They can |
|---|---|---|
| 👁 **View link** | Family and friends | See everything (plan, map, documents, budget), updated live. Can't change anything. |
| ✏️ **Admin link** | The one or two people who manage the plan | Edit everything. Opening it makes that phone an admin of the trip. |

- The phone that creates a trip is its first admin. Admins can see the admin link and **Make a new admin link**, which stops the old one working (phones that are already admins stay admins).
- This is enforced by the database rules, not just hidden in the app: a view-only phone that tries to write is refused.
- Admin rights belong to the *device* (each phone signs in anonymously and gets its own id). If you delete the app, clear Safari's website data or change phone, open your admin link again, so keep it somewhere safe (e.g. a locked note). On iPhone the home-screen app and Safari count as different devices: open admin links from inside the app (**Trips → Join a shared trip**, paste the link).
- The links contain long random codes that can't be guessed, and nobody can list trips. They also carry the trip's encryption key (see below), so anyone with either link can see booking references and attached documents: only send links to people you trust.

The free Firebase tier (50k reads / 20k writes per day) is far more than a family trip needs.

### End-to-end encryption

Shared trips are **encrypted end to end**, so friends and family can share a trip without worrying that whoever runs the database (you, as the Firebase owner, or Google) can read it.

- Everything on the trip is encrypted on the phone before it's uploaded (AES-256-GCM, [`travel-planner/js/crypt.js`](travel-planner/js/crypt.js)): the trip's details and settings, bookings, attached documents and their text, packing, to-dos, spending, ideas and the names of the phones that edit it. Each piece is tied to where it's stored, so it can't be swapped with another piece unnoticed.
- The key is made when the trip is shared. It's kept on each phone that has the trip and is part of both links, after the `#`, which browsers never send to a server. **Anyone with a link can read the trip**, so send links privately, only to people you trust.
- The Firebase console shows only scrambled text, plus how many bookings, documents and so on there are, document sizes, and when things changed.
- **Reminders** are sent to the trip server sealed, under a general title such as "✈️ Flight day". Each phone unlocks the text when the notification arrives, so the server (and your Cloudflare dashboard) can't read it.
- **Features that use outside services** send only what each request needs, when you use them. Through the trip server: the AI features (chat, scanning, planning, live flight status) send trip details to Anthropic, place search sends what you typed to Google, and flight look-up sends the flight number to AeroDataBox. The trip server doesn't keep any of it. Straight from the phone: weather sends the trip's map positions to Open-Meteo, and the map and drive times use OpenStreetMap.
- A phone that has the trip but not its key (for example, it opened an old link) shows the trip as **🔒 Locked** until it opens the current link.
- **Trips shared before encryption** show *⚠️ Not encrypted* in **Settings → Share**. An admin taps **Encrypt this trip**: everything is uploaded again, encrypted, and the links change. Send everyone the new links: old ones stop opening the trip. If it's interrupted, tap it again and it carries on with the same key.
- Trips kept only on this device are never uploaded, so they don't need encrypting.
- *Needs the updated `firestore.rules` pasted into Firebase*, so the database accepts encrypted entries.

## Turn on scanning (optional)

Scanning uses Claude through the Anthropic API, paid per use. Each scan costs a few cents.

1. Sign in at <https://console.anthropic.com>, add a little credit under **Billing**, then **API keys → Create key**.
2. In the app: **Settings → Scanning bookings**, paste the key and tap **Turn on scanning**.

The key is stored only on that device (it's never put into the shared trip), and the app sends it straight to Anthropic. Anyone else who wants to scan adds their own key, or you add yours on their phone. The scanned document is sent to Anthropic to be read. Check what was filled in before saving: times are kept as printed, and the model can misread a blurry photo.

On iPhone, the easiest way to scan an email is to copy its text (press and hold → Select All → Copy) and paste it in, or take a screenshot of it.

## Shared AI key (optional, so nobody needs their own key)

The AI features normally need an Anthropic key on each phone. Instead, a small free server can hold one key for everyone on your shared trips: [`workers/trip-ai/worker.js`](workers/trip-ai/worker.js), a Cloudflare Worker. Phones never see the key. Each request is checked: it must come from the app's address, carry the phone's Firebase sign-in (verified against Google's keys), belong to a phone on that trip (asked of Firestore, so the database rules decide), stay under a daily limit per phone, and be one of the requests the app makes. Then the key is added and the request is passed to Anthropic.

1. Create a free account at <https://dash.cloudflare.com>.
2. **Workers & Pages → Create → Create Worker** (start from "Hello World"), name it `trip-ai`, click **Deploy**.
3. Click **Edit code**, delete everything, paste the contents of `workers/trip-ai/worker.js`, and click **Deploy**.
4. Worker **Settings → Variables and Secrets → Add**: type **Secret**, name `ANTHROPIC_API_KEY`, value: your Anthropic key. **Deploy**.
5. Daily limit (recommended): **Storage & Databases → KV → Create** a namespace called `trip-ai-usage`. Then the worker's **Settings → Bindings → Add → KV namespace**: variable name `USAGE`, namespace `trip-ai-usage`.
6. Optional variables (Settings → Variables and Secrets, type **Text**): `DAILY_LIMIT` (requests per phone per day, default 40) and `ACCESS` (`everyone` = anyone with the trip link, default; `admins` = admin phones only).
7. Copy the worker's address (like `https://trip-ai.yourname.workers.dev`) into `aiProxyUrl` in [`travel-planner/js/config.js`](travel-planner/js/config.js), commit and push.

Also set a monthly spending limit in the Anthropic Console (Settings → Limits). Phones with their own key keep using it; device-only trips need a key on the phone.

## Place search with Google Maps (optional)

By default, searching for a place uses OpenStreetMap (free, no setup). With a Google Maps key on the trip server, shared trips search with Google instead: better for restaurants, attractions and hotels, and Directions open the exact Google place. The key stays on the server (the same Cloudflare Worker as the shared AI key); phones never see it. If Google isn't set up or fails, search falls back to OpenStreetMap.

1. Open <https://console.cloud.google.com> and pick your Firebase project (it's also a Google Cloud project), or create a new one.
2. **Billing**: link a billing account. Google Maps Platform has a free monthly allowance; set a **budget alert** (Billing → Budgets & alerts) so you hear about any charges.
3. **APIs & Services → Library**: search for **Places API (New)** and click **Enable**.
4. **APIs & Services → Credentials → Create credentials → API key**. Edit the new key: under **API restrictions** choose **Restrict key** and tick only **Places API (New)**. Save, and copy the key.
5. Optional cap: **APIs & Services → Places API (New) → Quotas**, lower the requests per day (e.g. 500).
6. Cloudflare: worker **Settings → Variables and Secrets → Add**: type **Secret**, name `GOOGLE_MAPS_API_KEY`, the key as the value. Paste the latest `workers/trip-ai/worker.js` (**Edit code**) and **Deploy**.

Optional variable `PLACES_DAILY_LIMIT` (searches per phone per day, default 300). Searches on device-only trips always use OpenStreetMap.

## Flight details from airline schedules (optional)

Adding a flight by number and date normally asks Claude to search the web, which can get times wrong (especially months ahead). With an AeroDataBox key on the trip server, shared trips get the airline's schedule instead: exact local departure and arrival times, airports (already on the map), terminals and aircraft. If AeroDataBox has nothing (e.g. more than about a year ahead), the app falls back to the web search.

1. Create an account at <https://rapidapi.com>, open the **AeroDataBox** API, choose a plan (there's a free Basic plan for light use) and **Subscribe**.
2. Copy your **X-RapidAPI-Key** (shown in the API's code examples, or under **Apps → default application → Authorization**).
3. Cloudflare: worker **Settings → Variables and Secrets → Add**: type **Secret**, name `AERODATABOX_API_KEY`, the key as the value. Paste the latest `workers/trip-ai/worker.js` (**Edit code**) and **Deploy**.

If you buy a key directly from aerodatabox.com instead of RapidAPI, also add a **Text** variable `AERODATABOX_GATEWAY` = `direct`. Optional variable `FLIGHT_DAILY_LIMIT` (look-ups per phone per day, default 100).

## Reminders (push notifications)

Phones on a shared trip can get notifications: time to leave (from the drive time), 3 hours before a flight, online check-in, hotel check-out, car return and parking, payments due, packing, to-dos due, and a morning summary. Each phone picks its own in **Settings → Reminders**.

How it works: whenever the plan changes, a phone on the trip works out the reminder list (using each place's time zone, looked up offline from its map location) and sends it to the trip server (the same Cloudflare Worker as the shared AI key). The worker keeps it in KV and a cron trigger sends whatever is due every 5 minutes, as standard Web Push (encrypted to each phone, signed with a key the worker makes for itself on first use). Only short reminder texts and times are stored, and only while some phone has reminders on.

Setup, once the worker from "Shared AI key" is running:

1. Paste the latest `workers/trip-ai/worker.js` into the worker (**Edit code**) and **Deploy**.
2. Make sure the worker has the **KV binding `USAGE`** (step 5 above). Reminders need it.
3. Worker **Settings → Trigger events → Add → Cron trigger**: `*/5 * * * *` (every 5 minutes). Save.
4. On each phone: open the trip, **Settings → Reminders → Turn on reminders**, allow notifications, then **Send a test**.

On iPhone, notifications only work when the app is added to the Home Screen (Safari → Share → Add to Home Screen) and opened from there (iOS 16.4 or later).

## Notes

- Times are stored exactly as you type them (the local time on your ticket), with no time-zone conversion, so a 09:30 departure from London and an 11:20 arrival in New York both show as printed.
- Tests: `npm test` (includes `tests/unit/travel-planner.test.js`) and `npm run test:e2e:travel` (phone-sized browser test with the map and route services mocked).
- `tests/unit/ai-proxy.test.js` checks the AI server: token signatures, trip membership, admins-only mode, allowed requests, daily limit, CORS.
- Sharing tests (need Java and `npm install`): `npm run test:rules` checks `firestore.rules` in the Firestore emulator (viewers can't write, admin links, new admin links); `npm run test:e2e:cloud` runs several phones against the Auth + Firestore emulators with the real Firebase SDK.
- Icons: `node scripts/make-travel-icons.cjs`. After changing files, bump `VERSION` in `travel-planner/sw.js`.

# Family Finance (in `family-finance/`)

A fourth, separate app: a **family financial planner for two people**, kept in sync between your phones and computers. It's a web app (works in any browser, installable on iPhone and Android) and uses the same Firebase project as the Trip Planner.

| Tab | What it does |
|---|---|
| **Home** | Personal net worth, property business equity, rental cash flow and everything together, kept separate. A retirement summary, **renewals coming up** (insurance and mortgage deal ends, overdue ones flagged) with **📅 Add to calendar** (.ics with reminders 30 and 7 days before), and bucket-list progress. |
| **Personal** | **Spending now**: roughly what the two of you spend now, a month or a year, after tax (everything, including mortgage, loans and insurance); it shows how much goes on mortgage, loan and life insurance payments and how much is for living, and compares it with the plan. In the retirement plan, under the spending slider, it shows what living the same way would cost in the first year you're both retired (with the payments still running then) and a button to use that amount; the adviser says if the plan leaves a lot less (or more) to live on than now. Savings, investments & assets, grouped by who owns them (one of you or joint) (current, savings, ISAs, LISA, investments, Premium Bonds, crypto, your home, cars that lose value each year), **pensions** (workplace/SIPP/personal with % of gross salary or a fixed monthly amount, employer contribution and fees; final-salary/DB pensions as an income from an age), the home mortgage and other debts (with deal-end dates; mortgages are **repayment** or **interest only**: repayment balances fall to zero by the end of the term, interest-only ones are due in full at the end, and you choose whether that is paid from savings and pensions, by selling or downsizing, or another way. Payments still running after you retire, and interest-only lump sums paid from savings, are included in the retirement plan), and personal insurance with renewal dates. |
| **Retirement** | **Your adviser:** recommendations from your figures and the current UK rules (`family-finance/js/rules.js`, 2026/27 plus announced changes), guided by *Die with Zero*: the 60% tax trap over £100k, higher-rate relief, annual allowance and its taper, tax-free cash cap, balancing pots, tax-free years before the State Pension, inheritance tax on pensions from April 2027, the most you could spend without running out, the earliest you could retire, bucket-list timing, giving to children, and rental-income tax and ownership. Spending can be "more in the active years" (85% from 75, 70% from 85), "gradually less" (a % a year less after inflation from an age you choose, never below half) or the same every year, with an optional **care allowance** (a year, in today's money) for the last few years of the plan. **Where the money comes from** (plan section): income that comes in anyway is used first (State Pensions, final salary pensions, work after retiring, rent in your names, and the company when it pays out All or a set amount); the rest comes from the company (when it is "As needed"), pensions, and savings & ISAs either **in order** (move each up or down, with an optional most a year from each, in today's money; once one runs out or reaches its limit the next pays) or **split by %** (e.g. 40/40/20; if one can't pay its share, the others make up the difference). The plan panel has each person's retirement age at the top, then folding sections (Spending, Where the money comes from, Working after retiring, Rental properties & company (the "Count the rental properties" tick box and how much to take from the company), Our home, Saving & growth, Tax-free cash from pensions (how much and when for each of you, and where it goes)), each showing a one-line summary when folded. A bar at the top of the panel says whether what's on screen is **Saved** or has **Unsaved changes**, with Save and Undo; **More** holds Save as a new plan, Make this our plan, Reset to standard settings and Delete. On a phone the panel folds away under a **Change** button. On the Overview, the chart comes first and the story ("In short") under it; each person's pensions at retirement are in the "Pots & savings" tile. Projects every pension pot and the savings you mark "count towards retirement" year by year. **Sliders** for each person's retirement age, **tax-free cash** (0–25% of their pensions, capped at £268,275, taken at the age you choose: from 55, or 57 from April 2028, even before retiring; moved into savings, used to pay off mortgages and debts, or spent), extra contribution (% of salary), investment growth, **property values** (% a year), **rent increases** (% a year; running costs rise with inflation and mortgage payments stay fixed until a repayment mortgage is paid off) and spending in retirement redraw the chart straight away. **Spending in retirement is everything you spend** as a couple: your mortgage and loan payments, life insurance premiums and rent come out of it and the rest is for living (bucket-list items and care are extra; abroad, the country's cost of living is living only, so UK payments are on top). Under the slider the first year both retired is split ("£40,058 mortgage & loan payments + £1,631 life insurance come out of it, leaving £18,311 for living"); if the payments are more than the spending, a red warning, the income story and the adviser say so and the least that covers them; the plan still pays them. Spending in retirement is **after tax**: each year the plan works out each person's income tax (State Pension, DB pensions, the taxable part of pension withdrawals, rental profit, company dividends (money taken from the company repays any director's loan first, tax-free; only the rest is taxed as dividends), and returns on savings outside ISAs and Premium Bonds) and draws enough extra to pay it, sharing withdrawals between you to use both allowances. **Your income in retirement** (Overview) starts with the story in a few lines: the phases of your retirement and where the money mainly comes from in each, the year income tax is highest and the total over retirement, and any years where more comes in than you spend (with a tip if that's because the company pays out All its profit). A switch shows the bar chart two ways: **Where it comes from** (State Pensions, final salary pensions, pension withdrawals, savings and ISAs, work after retiring, rent owned personally, and the company: director's loan repaid tax-free, then dividends), with a dashed line for everything going out (called "Everything going out" when you have mortgage or loan payments, life insurance, rent or bucket-list items; the first line of the story adds it up for one year, e.g. £18,311 living + £40,058 mortgage & loan payments + £1,631 life insurance = £60,000); or **Where it goes** (spent, income tax, and anything not needed that year, which goes into savings). Tapping or hovering over a year describes it in words under the chart, splitting what's spent into its parts. The year-by-year table shows spending, other payments and the total going out. A year-by-year table is below; income beyond what you spend goes into savings. **Average costs** (Business page): empty periods, repairs & maintenance (with a reserve for big items) and running costs (insurance, certificates, accountant) as a % of the rent, 5% / 8% / 3% by default, used for every property that has no figure of its own (blank voids, blank maintenance, or blank insurance and other costs); each property says which averages it uses, and flags a letting agent fee if one is set. They feed the business's cash flow, its tax, the company's profit and so the dividends in the plan. **Count the rental properties in this plan** (tick box under the plan): says how the rent reaches you: from the property company only as director's loan repayments (tax-free, while the loan lasts) and then dividends, with its profit a year after costs, mortgage payments and corporation tax; from properties in your names directly, taxed as income. **Money from the company** (plan slider): only the company's rental income comes out, the properties stay in it. Its profit after corporation tax builds up in the company until you've both retired; then "As needed" (the default) takes only what your spending needs after other income, "All" takes each year's rental income plus an equal share of what built up (used up by the end of the plan), or you choose a set amount a year in today's money; the rest stays in the company, earning interest, and shows in purple on **Pots over time**. The first money out repays any director's loan tax-free, the rest is taxed as dividends. **Our home** (plan section): keep it, move somewhere cheaper, or sell and rent, in a year you choose. The home's value is projected at the property-growth rate; estate agent and solicitor (about 2%) and the mortgage come off, and for a cheaper home its price (today's money, risen with house prices), stamp duty (England & NI rates) and about 1% buying costs; the rest goes into savings. Renting adds the rent (today's money, rising with inflation) to your spending once you've both retired. The Assets tab shows the sum ("Selling your home in YEAR"). **Your estate and inheritance tax** (Assets tab) shows, now, when you've both retired and at the end of the plan, what counts towards your estate (home, savings and ISAs, pensions from 6 April 2027, cars, the property business, less debts), what passes on tax-free (nil-rate bands and residence allowances, tapered above £2m, assumed to rise with inflation after April 2031), the inheritance tax at 40% and how much is because of pensions, and what isn't part of your estate (what you leave each other, what you spend and give away, life insurance in trust). The Assets tab shows everything you own, personal (pensions, savings, other investments, home, cars, money the company owes you, less mortgages and debts) and business (rental properties less their mortgages, business cash, less director's loans), with your net worth now, when you've both retired and at the end of the plan, a chart and a year-by-year table. **Your property business** projects what the rental properties are worth each year (values rise at the plan's rate, 3% a year by default, or each property's own rate), the mortgages left (repayment mortgages fall to nothing, interest-only ones stay), your equity, and the cash they make each year after costs, mortgage payments and corporation tax, with a chart, a table and the total income over your retirement. A switch at the top, **Today's money | Actual prices** (today's money by default, remembered on each device), sets how every amount on the page is shown. A line under it explains the choice with your own spending as an example (e.g. £142,000 today is about £205,000 in 2041 in actual prices), and the main charts carry a small label saying which one they show; in actual prices, tapping a year on the income chart also gives that year's figure in today's money. Buttons, switches and sliders redraw the figures without moving the page: what you touched stays where it is on screen, and tables or sections you've opened stay open (this works in Safari too, which doesn't do it by itself). On a computer the plan panel scrolls on its own; it keeps its place too, even when a choice (such as how much to take from the company) redraws the whole page. Shows the pots at retirement, **net income after tax** with the tax and average rate, and whether the money lasts to 95. If it doesn't, the **Will it last?** tile says "Short from YEAR": which years can't pay your full spending, how much of it your income still covers from then on, and whether a pension that can't be touched yet (before 57) is causing a gap. The income chart shows the missing amount each year as a red outlined block ("Not enough"), and the adviser explains the cause. **Income & tax in retirement** shows each person's taxable income, tax, average and top rate, tax over the whole retirement, a year-by-year table, and a **tax calculator**: slide how much you take a year from pensions, savings & ISAs and the business (shared between you for the least tax, or set for each person) to see the tax on each source, the total tax, what's left after tax, the rate on the next £1,000 and each person's band. **Bucket list** with costs and target years; items with a year are paid from savings in the projection and shown as ★ on the chart. "Save as our plan" stores the slider settings. **Several plans**: "Save as a new plan…" stores the current settings under a name (shared with your partner); pick a plan at the top of the panel to open it, save changes to it, make it "our plan", or delete it. **Working after retiring** (plan section): for each of you, paid work after leaving your main job (a year before tax, today's money) until an age you choose, counted once you've both retired; it's taxed as earnings with National Insurance until State Pension age, pays towards spending before pensions and savings (anything left over goes into savings) and shows as its own colour on the income chart. In Simulations it stops once you move abroad. **Life insurance**: each life policy can say when it ends (a date, or whole of life), whether it's written in trust, and whether it pays on the first or the second death. Premiums still running once you've both retired are added to your spending; the estate card adds cover that isn't in trust to your estate, lists cover in trust outside it, and compares it with the inheritance tax bill. **If one of us died** (Overview) shows, for either of you dying at an age you choose, whether the other's money lasts: their life cover is paid out (tax-free), their pensions pass over (tax-free and available at any age if they die before 75), their State Pension stops, a final-salary pension pays the survivor about half, the survivor has one personal allowance and spends a % of what you'd spend together (70% by default); it also shows the most the survivor could spend. Life cover is never counted in the main plan. **Compare your plans** (Overview) shows each plan side by side: retirement ages, spending, whether it lasts, the first year's spending, pots when you've both retired and inheritance tax at the end, plus what's on screen if it isn't saved. **Reset** goes back to standard settings (each of you retiring at your State Pension age, 5% growth, £40,000 a year, the home kept); "Undo changes" goes back to the plan as saved. |
| **Business** | The rental business (each property marked as owned by one of you, jointly, or by a company), business bank/savings accounts and other assets, and a **director's loan account** (money the business owes you: counted in your personal net worth and taken off the business's net assets). **Income from the business** shows each property's income, costs, mortgage, cash flow and estimated tax, now and in retirement; the after-tax figure can be included in the retirement plan. each property's value, mortgage (interest-only or repayment, rate, monthly payment, deal end), rent, empty-period allowance, agent fee and running costs. Tax: properties in your names pay income tax at your (property) rates; properties in a limited company pay corporation tax while the money stays in the company, and personal dividend tax as well when you draw it as retirement income. Shows equity, LTV, gross yield and monthly/yearly cash flow per property and for the portfolio, plus business insurance (landlord, rent guarantee, liability…) linked to properties. |
| **Simulate** | Try a different retirement on your real figures. Each scenario starts from a saved plan: our plan, or another named plan picked under **Based on** (its retirement ages, spending, pensions, company and home choices); the scenario changes only where you live and spend, compares against that plan in the UK, and nothing in Simulate changes your plans. If the plan is deleted, the scenario falls back to our plan. **Live abroad**: Thailand, Portugal, Spain, France, Italy, Cyprus, Malaysia, the UAE or Israel, from a year you choose. Pick how you'd live (modest, comfortable, generous: a monthly figure for the two of you in today's money, or your own) and what happens to your UK home (keep it empty, let it, or sell it); health insurance (dearer with age) and flights home are added, and a slider tries a weaker or stronger pound. The projection then applies that country's tax on top of the UK tax treaty rules (the UK keeps taxing rent from UK property, and for Thailand pensions too, with a credit abroad): Thailand's remittance basis (a slider for how much you bring in) and the LTR visa, Portugal, Spain and France's bands, Italy's 7% regime for small southern towns, Cyprus's 5% option on pensions, Malaysia's foreign-income exemption to 2036, no income tax in the UAE, and in Israel your **status**: returning citizen abroad 10+ years or new immigrant (10 years tax-free on foreign income), returning citizen abroad 6–10 years (5 years on pensions, rent and investments), or none. The **UK State Pension is frozen** in Thailand, Malaysia and the UAE (the amount lost over the plan is shown) and rises in the EU countries and Israel. Each country lists **visas and how long you can stay** (as a UK visitor, and each retirement or residence route with its money test and length), ways to pay less tax, things to know, and its sources. **UK base + travel**: add destinations and months away each year; it costs short lets (about 20% more than living there), flights and travel insurance, less a share of UK costs you save, until an age you choose; **Your year** shows the whole year (months at home, UK bills that keep going while you're away, each destination, flights and insurance) against staying in the UK all year, and checks the days you'll be in the UK (183+ keeps you UK tax resident), the Schengen 90-in-180 limit and each country's visitor limit. **Money from the company** (if you have one): the company stays in the UK paying corporation tax; the director's loan is repaid tax-free and dividends are taxed by the new country (not the UK once you're non-resident). It shows dividends, the tax on them, what's left in the company and your pots against the UK plan, and where dividends are taxed at 10% or less for some years (Israel's exemption, Malaysia to 2036, the UAE, Italy's 7% regime…) a column for **taking the company's cash out in those years**, with how much better or worse off that leaves you (company cash valued after the tax to take it out); one tick applies it to the scenario. Tips cover the UK's 5-year temporary non-residence rule and keeping the company run from the UK. Each scenario shows whether the money lasts, spending, tax against the UK plan, pots at the end and a chart. Save scenarios (shared with your partner) to compare them side by side, or **Ask the adviser** about one. Rules checked December 2026: estimates to compare options, not tax or immigration advice. |
| **Adviser** | A **chat with an AI financial adviser** (Claude) that answers questions using everything in the app: your people, accounts, pensions, debts, insurance, the rental business, the retirement projection, the recommendations above and the UK rules. It explains with your actual numbers and follows the *Die with Zero* approach. Conversations stay on the device; **＋ New chat** clears it and starts again. Guidance, not regulated advice. **Beside every page on a computer** (a window at least 1200 pixels wide): the adviser sits in a panel on the right of Home, Personal, Retirement, Business and Simulate (not Settings), so you can ask while you look at the figures, like an assistant in an office app. The conversation is the same one as on the Adviser page and stays put as you move between pages (with anything half-typed). Each question also says which page you're on, and uses the plan as it is on screen, unsaved changes included; the starter questions follow the page ("Explain what I'm looking at"). ✕ hides it to a small "Adviser" tab on the right edge (remembered on that device); "Full page" opens the Adviser page. |
| **Settings** | The two of you (date of birth, salary, projected annual bonus and whether pension contributions are paid on it, retirement age, state pension and its age), assumptions (currency, growth, inflation, salary growth, retirement spending), the **invite link**, which devices are in the household, **where your data is kept** (shared and synced, optionally **encrypted with a household passphrase**, or **this device only**, with a switch both ways), JSON backup/restore (with the date of the last download, and a reminder on Home when a device-only household hasn't been backed up for 30 days), **Encrypt this device** (figures, chat and keys sealed in the browser, unlocked with Face ID or a device passphrase), a **Face ID lock** for this device (Touch ID, fingerprint or Windows Hello elsewhere: asks when the app opens and when you come back after a time you choose, hides figures in the app switcher, 🔒 in the top bar locks it at once; until it's on, a banner under the top bar recommends it on devices that support it, and ✕ hides it for a week), and an **AI adviser** on/off switch for the household (off: nothing is sent and the Adviser tab is hidden). |

The projection is an estimate (income tax included for England, Wales and Northern Ireland; thresholds frozen to 2031, then assumed to rise with inflation), not financial advice; *How this is worked out* on the Retirement tab explains the model.

URL once GitHub Pages is on: `https://<user>.github.io/<repo>/family-finance/`.

## Sharing it between the two of you

1. **Publish the updated rules once:** Firebase console → Firestore → Rules, paste the whole of [`travel-planner/firestore.rules`](travel-planner/firestore.rules) (it now has a *Family Finance* section) and click **Publish**. Until then, creating a shared household is refused.
2. One of you opens the app and taps **Create**. Then **Settings → People**: add dates of birth and salaries.
3. **Settings → Share with your partner → Copy** the invite link and send it to the other person. Opening it on their phone or computer adds that device to the household. On iPhone, add the app to the Home Screen first and paste the link into **Join your partner** inside the app (the Home Screen app and Safari count as different devices).

Privacy: unlike trips, a household has no view link. **Only devices that joined with the invite link can read anything**, and this is enforced by the database rules. A new invite link cancels the old one, and Settings lets you remove a device. Each device signs in anonymously, so if you clear the browser's data, join again with a fresh invite link. The figures are stored in your own Firebase project; don't store account numbers or passwords in notes.

### Where your data is kept

**Settings → Where your data is kept** offers three levels:

- **Shared and synced** (default): the figures are in your Firebase project as plain fields, readable by member devices through the app and by whoever runs the Firebase project in its console.
- **Encrypted with a passphrase** (shared): each value is sealed on the device with AES-256-GCM, using a key made from your passphrase (PBKDF2-SHA256, 600,000 rounds, random salt) before it's sent. Firebase then holds only scrambled values; what stays readable is the owner's device id, the names of the household's top-level fields, each record's kind (account, pension…: the rules check it), device display names and when they joined. The passphrase never leaves the device; each device asks for it once and keeps the key in its own storage. **If you both forget it, the figures can't be recovered**: keep a backup. Change it or turn encryption off in Settings (everything is re-saved).
- **This device only**: nothing goes to the database. Moving here copies everything to the device and either deletes the shared copy (figures, invite links and joined devices; the household's empty entry stays because the rules don't allow deleting it) or leaves it shared for the other device. You can move back to shared sync at any time (it starts a fresh shared household with a new invite link).

**Face ID lock** (Settings › On this device): a passkey on the device (WebAuthn, user verification required) unlocks the app. It's a screen lock for the app on that device, so someone holding your unlocked phone can't open your figures; it doesn't encrypt what the device stores (use the passphrase for the shared copy). If the passkey is deleted, clearing the website's data removes the lock (rejoin with an invite link, or load a backup for a device-only household).

**Encrypt this device** (Settings › On this device): seals everything the app keeps in that browser about your money with AES-256-GCM: the household's figures (the offline copy of a shared household, or the whole household when it's kept on this device only), the adviser chat, the remembered household passphrase and an Anthropic API key. A random device key does the sealing; it is stored sealed with a **device passphrase** (PBKDF2-SHA256, 600,000 rounds) and, where the device can, also with a secret that a passkey releases only after **Face ID, Touch ID or Windows Hello** (WebAuthn PRF extension). The app opens on a lock screen and asks for one of them; after you leave it for the time you choose (straight away up to an hour), or when you tap 🔒, it forgets the key and every figure in memory and asks again. With it on, Firebase keeps its own copy of the synced data in memory only, and the readable copy it kept before is deleted. What stays readable: which household the device belongs to, your name on this device, and screen preferences. It replaces the Face ID screen lock (that turns off), works the same for a shared or device-only household, and is per device, so your partner turns it on separately. It doesn't encrypt downloaded backups or the shared copy in Firebase (use the household passphrase for that). If you forget the device passphrase and Face ID can't open it, *Forgot the passphrase?* erases this device's copy: a shared household comes back from Firebase, a device-only household needs a backup.

On every device, the chat history, your own API key (if any) and screen preferences are kept only on that device. The AI adviser sends a summary of your figures with each question; turn it off in Settings to send nothing.

## Turn on the adviser chat

The Adviser tab uses the same Cloudflare Worker as the Trip Planner's shared AI key (see "Shared AI key" above); its address is `aiProxyUrl` in [`family-finance/js/config.js`](family-finance/js/config.js). The worker only answers devices that are members of the household (it asks Firestore with the device's own sign-in, so the database rules decide).

1. Paste the latest [`workers/trip-ai/worker.js`](workers/trip-ai/worker.js) into the worker (**Edit code**) and **Deploy**. (The new version accepts households as well as trips.)
2. That's it: open the Adviser tab on a shared household. Each device counts towards the worker's `DAILY_LIMIT`.

A household kept on one device only can't use the worker; the Adviser tab then asks for an Anthropic API key, saved on that device only. Your figures (not policy numbers, phone numbers or addresses) are sent to Anthropic with each question.

Tests: `npm test` (calculations), `npm run test:rules` (security rules), `npm run test:e2e:finance` (two devices syncing through the Firebase emulators). After changing files, bump `VERSION` in `family-finance/sw.js`.

---

# Landlord Hub (in `landlord-hub/`)

A fifth, separate app for **running your rental properties at a high level**: what's due, what the law asks of each property (HMOs included), your insurance, mortgage deal ends, and cash flow. It doesn't record individual rent or mortgage payments. Plain HTML/CSS/JS, installable, works offline. Data is kept on the device (back it up from Settings) and, if you turn on **sharing**, synced with your partner's devices.

| Tab | What it does |
|---|---|
| **Home** | Equity, LTV, monthly cash flow and a paperwork score. Below that, **Needs attention** (anything overdue or missing, e.g. an expired fire risk assessment, missing Right to Rent checks, a lease under 80 years), **Coming up** for the next 90 days, and your obligations as a landlord. |
| **Properties** | Each property's nation (England, Wales, Scotland or Northern Ireland), ownership (you, partner, joint or company), how it's let (single let or HMO, number of people and households), gas, solid fuel, furnished, bills included, council licensing areas, tenure and lease end. **Compliance** works out which checks apply and shows the status of each: gas safety (12 months), EICR (5 years), EPC (10 years, with the minimum E and the planned C by 2030), smoke/CO alarms tested at the start of each tenancy, deposit protected on time with prescribed information, Right to Rent (England), written terms, legionella, HMO / additional / selective licences, fire risk assessment, fire alarm and emergency lighting servicing, HMO management duties, PAT, boiler and chimney, the PRS Database (England), lease length and lender consent. Each item explains the rule in plain English and links to the official guidance; **Record** stores the certificate (date, expiry, EPC rating, reference, who did it, cost). There are also sections for the tenancy, mortgages, insurance, running costs and dates. |
| **Maintenance** | Jobs linked to a property: what's wrong, priority (urgent, normal, when convenient), status (reported → booked → in progress → done), who's doing it, the booked date, quote and final cost. Open jobs are grouped by status; each property page has its own list and Home shows urgent ones. Booked visits appear on Dates and in the calendar export. |
| **To do** | Your own list of anything else you need to do: type it in and press Add (on the To do page, on Home, or from a property's page). Tap one to add a date, a property, *Urgent*, notes and when to be reminded (on the day, the day before, a week or a month before). Grouped into Overdue, This week, Later and No date; tick it off (with Undo) and it moves to Done. Dated to-dos also appear in Dates, the calendar export and email reminders. Shared with your partner. |
| **Tenants** | Each tenant's name, room (HMOs), phone, email, emergency contact, move-in and move-out dates, room rent and notes, linked to a property and shown on its Tenancy card. In England, Right to Rent is tracked per adult: the date you checked them and any follow-up check for a time-limited right, which become reminders. Search across all properties; past tenants are kept but hidden. Keep only what you need: it's personal data (and you likely need to pay the ICO fee). |
| **Contacts** | Contractors, agents and advisers with their trades (gas engineer, electrician, roofer, accountant…), accreditation, phone and email, and the properties they cover. Search by name or trade. **WhatsApp** buttons open a chat (in the app on a phone, WhatsApp Desktop or Web on a computer) for mobile numbers, or a separate WhatsApp number; on a job, the message is filled in with the job and the property's address. Tenants get WhatsApp buttons too. Certificates and jobs can name who did them; the compliance items suggest the right trade (e.g. a gas engineer for the gas check). |
| **Company** | For the limited company that owns your properties: its number, incorporation date, year end, directors and accountant. Works out the **accounts** (9 months after the year end), **Corporation Tax** payment (9 months and a day) and **CT600** return (12 months), the **confirmation statement** (14 days after the review date) and directors' **identity verification**; mark each as filed or paid and the next one appears. Add your own **activities** (dividends, board meetings, director's loan repayments) with amounts. Shows the properties the company owns and their combined value, mortgages and cash flow. |
| **Dates** | Every date in one list: certificate and licence expiries, mortgage deal, ERC and term ends, insurance renewals, fixed-term ends, rent reviews, the date the lease drops to 80 years, tenants moving out, Right to Rent follow-ups, booked repairs, company filing deadlines and activities, Self Assessment and MTD deadlines, ATED, and your own one-off, monthly or yearly reminders. **Add to calendar (.ics)** exports them with alerts at 9am before each date (90/30/7 days by default; mortgage deals 6 months ahead, licences 6 months, insurance 45 days). |
| **Remortgage** (from each mortgage) | Plan the next deal before the current one ends. Add the deals you're offered (product transfer or remortgage quotes) with the **new rate**, **product fee** (paid up front or added to the loan), other costs and deal length. Each deal shows the monthly payment, the change from now, and the **cost a year** (interest plus fees spread over the deal), so a low rate with a big fee can be compared fairly with a no-fee deal; the cheapest is marked, and the app says whether a fee pays for itself. Compared with doing nothing (the lender's revert rate). Track progress (comparing, applied, offer received), the broker, offer expiry and start date, which become reminders. Choosing a deal updates the cash flow outlook (new payment from the deal end, up-front fees in their month); **New deal has started** makes it the current deal and keeps the old one in past deals. Home flags deals ending within 3 months with nothing arranged. |
| **Insurance** | Total premiums, a matrix of which property has buildings, contents, liability, loss of rent, rent guarantee and legal expenses cover, and **things to check**: no buildings cover (or the freeholder's block policy for flats), no liability on an HMO, furnished but no contents, empty property, a sum insured below the rebuild cost, renewals that have passed. |
| **Cash flow** | Rent less empty periods, agent, repairs allowance, mortgage, insurance, certificates and running costs, per property and for the portfolio. A **12-month outlook** with annual premiums, certificates and yearly bills in the month they fall due, mortgages moved to an assumed rate after their deal ends, and the rise in payments for deals ending within a year. All figures are before tax. |
| **Projection** (from Cash flow, or More) | How the portfolio, or one property, might develop over 1 to 30 years. **Sliders** for capital growth, rental growth, cost inflation and the mortgage rate once deals end; the figures and charts redraw as you drag. Shows value, mortgages and equity by year (hover or tap for the figures), cash flow each year, totals at the end and a year-by-year table. Mortgages keep their rate until the deal ends (or the new deal you've chosen), repayment mortgages pay down and interest-only balances stay. Before tax; your slider settings are kept and shared. |
| **Regulations** (from Home) | Landlord-level duties: the Renters' Rights Act changes and information sheet (England), Rent Smart Wales, landlord registration in Scotland and NI, **Making Tax Digital** (estimated from your rent and any self-employed income: £50k from April 2026, £30k from 2027, £20k from 2028), Section 24, company filings, ATED for company-owned homes over £500k, the ICO fee. Also explains what counts as an HMO in each nation. |

Rules were checked in December 2026 and are a checklist to keep you on track, not legal advice. Councils run their own licensing schemes, and dates for planned changes (EPC C, the PRS Database, Decent Homes) can move. The rules are in [`landlord-hub/js/rules.js`](landlord-hub/js/rules.js).

**Sharing with your partner:** Settings → *Share with your partner* creates a shared portfolio and an invite link with a secret code; making a new code cancels the old link, and you can remove a device at any time. Everything syncs: properties, certificates, mortgages, insurance, costs, dates, contacts, jobs, tenants, companies and to-dos; notification and email settings stay per device. Changes made offline sync when you're back online, and an update that arrives while you're editing waits until you close the form. It uses the same Firebase project as Family Finance (anonymous sign-in, so no accounts); only members of a portfolio can read it. **Publish the rules once:** paste [`travel-planner/firestore.rules`](travel-planner/firestore.rules) into the Firebase console (Firestore → Rules → Publish), as it now includes the `portfolios` section. Without sharing, the app makes no network requests.

**Encrypted end to end:** every record, the shared settings and each device's name are encrypted on the device (AES-256-GCM, [`landlord-hub/js/crypt.js`](landlord-hub/js/crypt.js)) before anything is uploaded. The key is made when you first share and is only kept on your devices and in the invite link, after the `#`, which browsers never send to a server. Firebase, Google and anyone who can open your Firebase console see only scrambled text, record ids, when things changed and how many records there are. Without the key the data can't be read, even by a device that has joined, so **send the invite link privately** and keep a copy somewhere safe (a password manager): it's how a new device gets the key if you lose all of yours. Backups (Settings → Download backup) are plain files kept on your device. Removing a device stops it reading the shared copy, but the key doesn't change. To change it, stop sharing on every device and share again. A portfolio shared before encryption was added shows *Not encrypted* in Settings, with the steps to encrypt it.

**Delete the shared copy:** Settings → *Shared with your partner* → *Delete the shared copy* deletes everything stored in the cloud for the portfolio, for both of you: every device's entry, the invite and every record, then the portfolio itself. Every device stops sharing, and each keeps its own copy as it was. Any email reminder lists on the reminder server are deleted too. With rules published before this button existed, the portfolio's own entry can't be deleted, so it is emptied instead, leaving only an anonymous device id and a date. Publish the latest [`travel-planner/firestore.rules`](travel-planner/firestore.rules) to remove that too.

**Screens:** on a phone it's one column with tabs at the bottom (Home, Properties, Maintenance, Dates and More for the rest). On a computer it fills the window: a sidebar (with Regulations and Settings), the dashboard and cash flow side by side, compliance next to the mortgage, insurance and cash flow on each property page, and dates laid out by month in columns.

**Reminders:** notifications appear when you open the app (turn them on in Settings). For reminders that work even when the app is closed, use the calendar export and download it again after changes; events keep the same IDs, so your calendar updates them rather than duplicating them. **Try it** with **Try it with example properties** on first run (erase in Settings).

**Email reminders** (optional): one email on days when something needs your attention, listing what's due that day and what reaches a reminder point (90, 30 and 7 days before by default; insurance, licences, lease and mortgage dates earlier; to-dos as set on each). Nothing is sent on other days. Each of you turns it on in Settings → *Email reminders* with your own address and time. It works for shared portfolios (share with just your own devices if you like) and uses the same Cloudflare Worker as the Trip Planner's shared AI key, which sends email through [Resend](https://resend.com) (free for up to 100 emails a day). By default only the date and the kind of thing due (e.g. "A certificate, licence or check") are sent: no titles, property names or other details. Tick *Show what's due in the email* if you'd rather see titles and property names, which then go to the worker and Resend. The worker also stores your address, and only emails the addresses you list on it. One-time setup:

1. Make a free account at [resend.com](https://resend.com), then **API Keys → Create API key** (sending access), and copy it.
2. Cloudflare dashboard → **Workers & Pages → trip-ai → Settings → Variables and Secrets → Add**:
   - type **Secret**, name `RESEND_API_KEY`, value: the key;
   - type **Text**, name `MAIL_TO`, value: the address(es) reminders may go to, separated by commas.
3. Worker **Edit code**: paste the latest [`workers/trip-ai/worker.js`](workers/trip-ai/worker.js), then **Deploy**.
4. The worker needs the `USAGE` KV binding and the `*/5 * * * *` cron trigger. If you set up Trip Planner reminders they're already there; if not, follow steps 2–3 of "Reminders (push notifications)" above.
5. In Landlord Hub: Settings → *Email reminders*: enter your address, tick **Email me reminders**, then **Send me a test email**.

Until you verify a domain, Resend only delivers to the address you signed up with. To email your partner too, add a domain you own in Resend (**Domains → Add domain**, then the DNS records it shows), and add a Text variable `MAIL_FROM` such as `Landlord Hub <reminders@your-domain>`. The server's list is refreshed whenever you change something and each day the app is opened; if no device opens the app for 60 days, the emails stop.

URL once GitHub Pages is on: `https://<user>.github.io/<repo>/landlord-hub/`

Tests: `npm test` (includes `tests/unit/landlord-hub.test.js`), `npm run test:e2e:landlord`, `npm run test:e2e:landlord-sync` (two devices against the Firebase emulators) and `npm run test:rules`. Icons: `npm run icons:landlord`. After changing files, bump `VERSION` in `landlord-hub/sw.js`.

---

# Lease Compare (in `lease-compare/`)

Leasing new, leasing used or buying used: works out what each really costs, compares them side by side and picks the best.

- **Three types**, labelled everywhere and listed in separate groups: **Lease new**, **Lease used** and **Buy used**. A car entered as the wrong type can be switched in its form.
- **Compare:** the cheapest car of each type, then every car ranked within its type by **best value** (lowest yearly cost as a share of what the car is worth) or **lowest cost** (lowest average per month), and a full table. Tick 2 or 3 cars to compare just those.
- **Leases:** any number of quotes per car, each with its own leasing company, length, monthly payment, deposit (including "9 + 35" deals and refundable deposits), fees, mileage allowance and excess charge. The cheapest per month is used unless you choose another. Each is judged against the list price: payments, deposit and fees, averaged per month, up to 1% is great, 1.25% good, 1.5% fair (rules of thumb, in `DEALS`). A lease on a used car is judged against what a car of that age is likely to lose in value instead (our own bands, `USED_DEALS`).
- **Used cars you'd buy:** year, mileage and price, with the price when new and the typical price now to show depreciation so far and whether it's a good price (`PRICES`). Estimates what it would sell for after 2, 3 or 4 years; the cost is what it loses in that time, plus fees, loan interest and running costs.
- **Features:** set the car you have now, and see what each car would add or lose (heated seats, heated steering wheel and so on), marked + and − in the table and outlined where only some versions have it, the difference in size and boot space, and notes on comfort.
- **Look up:** in the form, searches the web, opens the pages it finds, and fills in blank prices, size and features for a make, model, version and year, with links to where they came from. Saving any car, or your current one, also looks up whatever size and features are still blank, and cars saved earlier have a **Look them up** button in Features. Saving a car also gets What Car?, Auto Express and Parkers ratings and a short AI summary of each review. See below to turn both on. Without them, type the figures in and use the search links.
- **Ask AI:** a panel that opens beside any screen (over it on a phone) to ask questions about the saved cars, such as which to choose or what goes wrong with one. The answer appears as it's written and can use web searches, with links to the sources. The last 20 questions are kept in the browser; **New chat** clears them.
- **Settings** (yearly mileage, fuel prices, how much less you'd sell for than a dealer charges) apply to every car. The defaults are only starting points. Miles or km, with a choice of currency.
- **Explains each verdict:** what was measured, the limits for great, good, fair and poor in pounds, where this one falls, and how much less it would need to be for the next one up.
- **Warns when it isn't like for like**, e.g. insurance filled in for one car but blank for another.

**Future values are averages, not valuations.** They follow webuyanycar's average depreciation for years 1 to 5 and about 80% lost by year 10 (Motorpoint, Motorway), with a straight line between and an assumed tenth of the value a year after that (`LOST`, `valueLeft`). Mileage isn't allowed for. The 10% selling gap is a starting guess.

It opens with made-up examples; **Start with my own cars** clears them. No accounts: cars and figures stay in the browser. For look-ups, only a car's make, model, version and year are sent. **Ask** also sends the question, the recent conversation and the saved cars with their figures to the server and on to Anthropic. The sums are in [`lease-compare/js/logic.js`](lease-compare/js/logic.js).

**See what each app costs** (optional): in the Claude Console, create a key for Lease Compare and one for Family Finance, and add them to the worker as **Secrets** named `ANTHROPIC_API_KEY_LEASE` and `ANTHROPIC_API_KEY_FINANCE`. The Console then shows usage for each key. Trip Planner keeps using `ANTHROPIC_API_KEY`, as does any app without its own key.

**Turn on reviews and look-ups:** they use the Trip Planner's AI server (the `trip-ai` Cloudflare Worker), with its `ANTHROPIC_API_KEY` secret and `USAGE` KV binding. In the Cloudflare dashboard open **Workers & Pages → trip-ai → Edit code**, replace everything with the latest [`workers/trip-ai/worker.js`](workers/trip-ai/worker.js), then **Deploy**. Each new car is up to four paid look-ups: reviews (up to 4 searches), prices (4 searches, 3 pages), size (4 searches, 3 pages) and features (6 searches, 5 pages), plus tokens. Opening pages uses the most. Answers are kept for 30 days and shared by everyone using the app. As this app has no sign-in, the server allows only 20 new look-ups of each kind a day in total; change that with a **Text** variable `REVIEW_DAILY_LIMIT` (`0` turns look-ups off). **Ask** uses the same server and allows 40 questions a day in total (`CHAT_DAILY_LIMIT`), each with up to 3 searches and 2 pages. The server's address is in [`lease-compare/js/config.js`](lease-compare/js/config.js).

URL once GitHub Pages is on: `https://<user>.github.io/<repo>/lease-compare/`

Tests: `npm test` (includes `tests/unit/lease-compare.test.js`) and `npm run test:e2e:lease`. Icons: `npm run icons:lease`. After changing files, bump `VERSION` in `lease-compare/sw.js`.

---

# My Apps (in `launcher/`)

A dashboard for a computer that opens every app in this repo from one place.

- **Tiles** open an app inside the dashboard; the bar on the left switches between them. Apps you've opened stay loaded, so you return to where you were. **New tab** opens the current app on its own.
- **Same data:** the apps are the same pages at the same address, so they show what's already saved in that browser. The dashboard doesn't read it.
- **Locks still work:** switching apps tells the one you left that it's hidden, as if you'd changed browser tab, so Trip Planner and Family Finance lock after the time you chose.
- **Links:** add any other website. They open in a new tab and are saved in that browser only.

**Add an app:** add an entry to [`launcher/js/apps.js`](launcher/js/apps.js) and its icon to `SHELL` in `launcher/sw.js`. `npm test` fails if an app folder is missing from the dashboard.

URL once GitHub Pages is on: `https://<user>.github.io/<repo>/launcher/`

Tests: `npm test` (includes `tests/unit/launcher.test.js`) and `npm run test:e2e:launcher`. Icons: `npm run icons:launcher`. After changing files, bump `VERSION` in `launcher/sw.js`.
