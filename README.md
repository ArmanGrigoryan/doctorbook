# Zonnebloem – doctor appointments (Ghent)

A demo medical centre in three languages. Patients book a first visit or a shorter follow-up with a GP, cardiologist or dermatologist; a full day has a waiting list that fills a cancelled time automatically; red-flag symptoms are sent to the emergency number instead of an appointment.

The centre, prices and doctors are fictional. No emails are sent and no medical details are stored. Not for real medical advice.

## Features

**Public site (EN / NL / FR)**
- Home, specialties with time and price of a first visit and of a follow-up, doctors with their specialty and weekly hours, contact form, privacy page (placeholder).
- **Booking:** pick a specialty, the kind of visit and a day; free times (every 5 minutes) come from the doctors of that specialty (working hours, break, time off, other appointments, a 5-minute buffer after each visit). At least two hours of notice, up to 30 days ahead; closed on Belgian public holidays.
- **First visit or follow-up:** a follow-up is shorter and cheaper and is only allowed for a patient with a **completed** visit in the same specialty in the last 365 days; the server checks the history, not the checkbox.
- **Red flags:** ticking chest pain, severe breathing difficulty, signs of a stroke, heavy bleeding or fainting refuses the booking and tells the patient to call 112. The ticked symptoms are never stored.
- **Waiting list:** only offered for a day with no free time; one place per person, specialty and day, at most two days at once. When a time is cancelled (by the patient or by staff), the longest waiter whose visit fits in the freed gap is booked automatically with the same doctor; a gap can take several short visits one after the other, and a waiter whose visit is too long is skipped, not removed.
- **Private pages** (noindex): the appointment (cancel up to 24 hours before; a "booked from the waiting list" note) and the waiting-list place (status, link to the appointment, leave the list).
- The sitemap lists public pages only; private links, admin and login are noindex and excluded.

**Admin (`/{lang}/admin`, roles OWNER and STAFF)**
- Dashboard (patients today, upcoming appointments, people waiting, takings this month), appointments per day with Completed / No-show / Cancel (cancelling shows how many waiting people were booked into the freed time), the waiting list with removal, messages inbox.
- Owner only: doctors (hours with break, time off), specialties (three languages, minutes and prices for both kinds of visit), activity log.

## Rules (tested)
- **No double booking:** a database exclusion constraint per doctor on the booked time plus buffer; a per-day lock and a re-check inside it. Six patients racing for one time with the only doctor: exactly one wins.
- **Waiting-list fill runs inside the cancelling transaction** under the same day lock, so a freed time cannot be taken twice; a partial unique index allows one waiting place per person, specialty and day.
- Time and price are fixed from the specialty and the kind of visit on the server and stored on the appointment. At most three open appointments per patient; honeypot against bots.
- A doctor with upcoming appointments cannot be hidden; working days cannot shrink and time off cannot cover appointments. A follow-up can never be longer than a first visit (checked in the service and by a database constraint).

## Stack
Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · PostgreSQL + Prisma 7 · Auth.js v5 · Zod · Vitest · Playwright. Domain code: `src/lib/rules.ts` (pure) and `src/lib/doc.ts` (service). Dictionaries are generated from `scripts/dictionary.py`.

## Run locally
```bash
npm install
cp .env.example .env        # fill in DATABASE_URL, DIRECT_URL, AUTH_SECRET
npx prisma migrate deploy
npx prisma db seed          # demo data; also resets it (dates relative to today)
npm run dev
```
Demo logins (fake, password `demo1234`): `owner@doctorbook.demo`, `staff@doctorbook.demo`. Demo appointment: `/en/appointment/demo-appointment-token`; demo waiting place: `/en/waiting/demo-wait-token`. `pieter@example.com` has a completed GP visit, so he can book follow-ups. The seeded Thursday with the dermatologist away shows the waiting list.

## Tests
```bash
npx vitest run              # 9 rule unit tests + 13 integration tests (use the configured database)
npm run build && npx playwright test
BASE_URL=https://your-deployment.vercel.app npx playwright test
node scripts/check-i18n.mjs
```

## Deploy
Vercel (Hobby) + Neon (free Postgres). Set `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET`, `AUTH_TRUST_HOST=true`, `NEXT_PUBLIC_SITE_URL`.

## Limitations
No emails or payments, no rescheduling (cancel and book again), waiting people are booked with the doctor whose time was freed and are only told on their private page, one location.
