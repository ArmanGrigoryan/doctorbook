# PROJECT_STATUS – 048 Zonnebloem (Doctor Appointment Platform)

**Status:** complete except the limitations below.

## Links
- Repo: https://github.com/ArmanGrigoryan/doctorbook (branch `main`)
- Live demo: https://doctorbook-murex.vercel.app (Vercel Hobby + Neon free Postgres)
- Demo logins (fake, password `demo1234`): `owner@doctorbook.demo`, `staff@doctorbook.demo`; appointment page `/en/appointment/demo-appointment-token`; waiting place `/en/waiting/demo-wait-token`

## Architecture
Specialty (first and follow-up minutes and prices) / Doctor / WorkDay / TimeOff / Patient / Appointment (kind, price and duration snapshot, from-waitlist flag) / WaitEntry (day, kind, status, booked appointment) plus the shell (User, Message, ActivityLog). Pure rules in `src/lib/rules.ts` (first versus follow-up, follow-up history window, red flags, waiting-list pick by waiting time and fit, 5-minute grid with break and buffer, holidays with computed Easter, Brussels time with DST, 30-day window, 24-hour cancel window); `src/lib/doc.ts` is the service layer (availability per specialty, per-day lock plus re-check, history check, waiting list join rules, automatic fill of a freed time inside the cancelling transaction, status-guarded updates, admin guards). Database: an exclusion constraint per doctor on the booked time plus buffer, a partial unique index for one waiting place per person, specialty and day, and CHECKs (follow-up not longer than a first visit, a waiting entry is booked exactly when it has an appointment).

## Verified (actually run)
- `npx vitest run`: 22 passed (9 rules; 13 integration: availability by kind, doctor choice, price snapshot and buffer, follow-up history (365 vs 366 days, other specialty, not yet completed), red flags, 6 racers → 1, validation and limits, waiting rules, a cancelled time filling from the list in order, gap fit and skipping, several short visits in one gap and staff cancelling, cancel / close rules, admin guards).
- Playwright e2e locally: 7 passed (languages, SEO files, JSON-LD, noindex private pages; follow-up refused then booked for a patient with history; red flags to 112; waiting list join, duplicate and leave; a cancelled time booked automatically for the waiting person; 24-hour cancel rule and staff closing; roles and admin guards).
- Playwright e2e against the production URL: 7 passed.
- `npm run build`, `npx tsc --noEmit`, `npx eslint src prisma e2e` clean; `node scripts/check-i18n.mjs` ok (231 keys per language). axe-core: 0 violations on /en /nl /fr, specialties, doctors, book (English and Dutch), contact, login, privacy, the private appointment page and the private waiting-list page.

## Known limitations
- No emails, payments or rescheduling; waiting people learn about their booking only on their private page; one location.
- Lighthouse not run. Demo and production share one Neon database; `npx prisma db seed` resets it.
