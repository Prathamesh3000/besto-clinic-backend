# BestoClinic — 4-Day Sales Sprint Plan

**Days:** Monday, Tuesday, Thursday, Friday (Wednesday left free as buffer)
**Goal:** by Friday evening BestoClinic can be demoed, trialled for free for 14 days, and sold to a real clinic without apologising for anything.
**Edit freely** — tick boxes as you go, change days, cut or add items. Items marked **[Claude]** can be built with Claude's help; **[You]** need your decision, access or sales effort.

## Assumptions (correct me if wrong)
- "Superadmin dashboard" = the **clinic owner's** dashboard (like Dr. Omkar's), not the platform product-owner screen.
- Free trial = **14 days, no card needed**, full Professional features.
- Target buyer = single- and multi-branch dental clinics in Pune / Pimpri-Chinchwad first (Jathar's is the reference customer).
- Pricing stays as live today: Starter ₹2,999, Professional ₹7,999, Enterprise ₹19,999 per month.

## Before Monday starts — blockers
- [ ] **Production API is down (502).** Get the server back up first (`docker compose ps` / `docker compose logs --tail 80 api`). Nothing below can be demoed until this is fixed.
- [ ] Deploy the latest `main` to the server (new patient-form, bulk-import and Plan & Billing code is not live yet).
- [ ] Decide the Razorpay key for the client APK (test vs live) and whether payments are in scope this week.

## Week at a glance
| Day | Theme | Headline result |
|---|---|---|
| Mon | Build the sellable core | Bugs fixed, owner dashboard redesigned, Business Insights page, 14-day free trial |
| Tue | Make it demo- and onboarding-ready | Demo clinic, first-run checklist, landing page + emails ready |
| Thu | Make it safe to put customers on | Reliable deploys, backups, monitoring, security pass, release app |
| Fri | Go to market | Sales kit, outreach list, first demos booked, pilot runbook |

---

## MONDAY — Build the sellable core

**Suggested order** (revenue-critical first): 0 → Trial → Dashboard → Insights → Bugs left over.
**If time runs short:** cut the PDF export from Insights, then the leaderboard from the dashboard. Never cut the trial.

### 0. Stabilise production (first hour) **[You]**
- [ ] Find why the API returns 502, fix, confirm `/api/v1/health` = 200.
- [ ] Deploy `main`, then confirm `/api/v1/patient-registrations` answers 401 (not 404).
- [ ] Smoke test: owner login, receptionist login, New Patient form, bulk import.

### 1. 14-day free trial module **[]**
**Already exists:** trial status on subscriptions, 14-day default in provisioning, a cron job that expires trials, a "your trial ends in N days" banner, and an admin "extend trial" action.
**Missing — build this:**
- [ ] **No-card signup:** public "Start 14-day free trial" form (clinic name, owner name, email, phone, password) that creates the clinic on Professional with `trialEnd = now + 14 days`. No Razorpay step.
- [ ] **Reminders:** in-app + email on day 7, day 12, day 13 and on expiry day (extend the lifecycle worker; wording editable per plan).
- [ ] **Gentler expiry:** today an expired trial is cancelled outright. Change to: 3-day read-only grace, then suspended, data kept 30 days, export still allowed.
- [ ] **Conversion path:** "Upgrade now" in the banner and on Plan & Billing, pre-selecting the trial plan, keeping all data.
- [ ] **Abuse guard:** one trial per email / phone / clinic name, plus signup rate limiting.
- [ ] **Platform admin view:** trials started, active, expiring this week, converted — on the existing Subscription Analytics page.
- [ ] Tests: trial start, reminder timing, expiry → grace → suspension, duplicate-signup rejection.
**Done when:** a stranger can sign up with no card, use the full product for 14 days, receives reminders, and upgrades in two clicks; you can see the funnel.

### 2. Owner dashboard redesign **[You review]**
**Exists:** stat cards, revenue chart, appointment breakdown, doctor leaderboard, live queue, today's timeline, alerts, new-patients panel.
**Goals for a sales demo:**
- [ ] **Top row (the 4 numbers an owner cares about):** revenue this month, appointments today, new patients (with source split), no-show rate — each with change vs last period.
- [ ] **"Needs attention" panel:** unpaid/overdue invoices, low stock, trial or plan expiring, pending approvals.
- [ ] **Trial countdown card** for clinics on trial, with an Upgrade button.
- [ ] Revenue trend + appointment status donut + doctor leaderboard, cleaned up and aligned.
- [ ] **Brand-new clinic state:** friendly empty states and a "Get started" checklist instead of a wall of zeros.
- [ ] Responsive on laptop and tablet; skeleton loaders; no layout jump.
**Done when:** the first screen after login looks good with demo data AND with an empty new clinic, and loads in under 2 seconds.

### 3. New "Business Insights" analytics page **[]**
(Existing Analytics page = Overview / Clinical / Financial / Patients. This new page focuses on **growth**, so it doesn't duplicate that.)
- [ ] **Patient acquisition:** new patients over time by source (reception vs QR) and by referral (Google, friend, doctor, social, self) — uses the new registration data; best referral source highlighted.
- [ ] **Appointments & utilisation:** no-show and cancellation rate, busiest days/hours heatmap, utilisation per doctor.
- [ ] **Revenue quality:** collected vs outstanding, revenue per doctor and per service.
- [ ] **Retention:** new vs returning patients, patients not seen in 90 days (follow-up list).
- [ ] Date range, compare to previous period, CSV export (PDF if time allows).
- [ ] Backend: reuse existing `/analytics/*` endpoints; add `/analytics/acquisition` and `/analytics/utilization`.
- [ ] Route `/clinic/insights`, sidebar entry, owner/admin only.
**Done when:** an owner can answer "where do my patients come from and which hours are empty?" in under a minute.

### 4. Bug fixes (as time allows; pick the demo-visible ones first) **[Claude]**
- [ ] Appointments list shows **"Unknown" patient** for every row — find out whether patients are deleted/unlinked or the name isn't being loaded.
- [ ] Mobile: receptionist **notification taps** go nowhere (target screen missing).
- [ ] Mobile: accountant / billing officer / HR logins hit **"Requires role…"** — give them a proper screen or a clear "use the web app" message.
- [ ] Bulk import: treat the placeholder phone `0000000000` as invalid (optional rule); per-entity minimum name length in the preview.
- [ ] Run the **role-permission sync** on production tenants so no one is missing a permission.
- [ ] Walk the demo-critical parts of `TEST_CHECKLIST.md` (Appointments, Billing/Insurance, Patient portal) and fix what fails.
**Done when:** the demo script runs start to finish with no error toast.

### End of Monday
- [ ] Everything committed and pushed; staging/prod updated; short note of what's left.

---

## TUESDAY — Make it demo- and onboarding-ready

### Demo environment **[Claude + You]**
- [ ] A **demo clinic** with realistic, clean data (patients, doctors, appointments, invoices, one month of history) and a script to reset it in one command. Remove stale demo data.
- [ ] Demo logins for owner, doctor, receptionist, patient (printed on a card, not guessed).
- [ ] Rehearse the existing `BestoClinic-Demo-Script.pdf` against it and note anything clumsy.

### First-run experience for new/trial clinics **[Claude]**
- [ ] "Get started" checklist on the dashboard: add branch → add doctor → add staff → import patients (bulk upload) → publish the patient QR form → book first appointment, with progress bar.
- [ ] Welcome email + in-app welcome tour (3–4 tooltips, skippable).
- [ ] Sample CSV templates linked from the import screens.

### Marketing site **[Claude + You]**
- [ ] Landing page: "Start free for 14 days — no card" button wired to the new signup.
- [ ] Pricing page matches the real plans; add a comparison table and FAQ (data safety, WhatsApp/SMS, support, cancellation).
- [ ] Real screenshots of the redesigned dashboard and Insights page.
- [ ] Email templates: welcome, trial day 7/12/13, trial ended, payment received.

### QA
- [ ] End-to-end test of the trial signup on a staging copy: signup → onboarding checklist → reminders (use a shortened trial for the test) → upgrade → payment (test mode).

---

## THURSDAY — Make it safe to put customers on

### Reliability (the 502 outage was the warning) **[You + Claude]**
- [ ] One-command deploy script (pull, build, restart, health check) with automatic rollback if `/health` fails.
- [ ] **Uptime monitor** on `/api/v1/health` with alert to your phone (WhatsApp/SMS/email).
- [ ] **Daily database backup** off the server, and a **tested restore** (an untested backup is not a backup).
- [ ] Error tracking (e.g. Sentry) for backend, web and mobile; log retention.

### Security & payments **[You + Claude]**
- [ ] **Rotate the Razorpay test secret** (it was pasted in a chat); switch production to **live keys** and a strong webhook secret; register the webhook URL in the Razorpay dashboard.
- [ ] Move keystore passwords out of `android/gradle.properties` (not safe to commit).
- [ ] Permission audit per role; confirm each tenant is isolated; rate limits on login and public endpoints.
- [ ] Patient-data basics for Indian clinics: privacy policy and terms pages, consent text on the registration form, data export on request.

### Mobile release **[Claude + You]**
- [ ] Build the release APK with the final live key (`scripts\build-release-apk.cmd`), install on two real phones, test login, form QR, reception flow, payment.
- [ ] Start the Play Store listing (internal testing track first): screenshots, description, privacy policy URL.

### Regression
- [ ] Full pass of `TEST_CHECKLIST.md` on the deployed build; log anything new in the bug list.

---

## FRIDAY — Go to market

### Sales kit **[Claude + You]**
- [ ] Update `BestoClinic-Proposal.pdf` and `BestoClinic-Demo-Script.pdf` with the new features (digital registration form + QR, bulk import, 14-day trial, Business Insights).
- [ ] One-page brochure + pricing sheet (clinic-owner language, not technical).
- [ ] 2–3 minute demo video (screen recording with voice-over).
- [ ] "Why BestoClinic" answers to the usual objections: switching from paper/Excel, data safety, staff training, price, support.

### Outreach **[You]**
- [ ] List of 20–30 target clinics (dental first) with owner name, phone, area.
- [ ] Scripts: WhatsApp first message, cold call opener, follow-up after demo.
- [ ] Book at least **5 demos** for next week; ask Jathar's for a short testimonial or case-study quote.

### Pilot & support **[You + Claude]**
- [ ] **Pilot runbook:** what you do on day 0, 3, 7, 12, 14 for each trial clinic (setup call, import their patient list, train reception, check-in call, conversion call).
- [ ] Support channel (WhatsApp number or email), response-time promise, simple issue log.
- [ ] Feedback form sent at day 7 of every trial.

### Measure and close the week
- [ ] Decide the 4 numbers to review every Friday: **trials started, activated (added first patient), converted to paid, demos booked.**
- [ ] 30-minute retro: what worked, what to cut. Write next week's backlog.

---

## Risks and how to handle them
| Risk | Plan |
|---|---|
| Monday is too big | Follow the cut list at the top of Monday; the trial and the owner dashboard are the must-haves. |
| Production is unstable again | Thursday's monitoring/rollback work matters more than any new feature — don't skip it. |
| Payments not ready | Sell trials this week and take payment manually (invoice + UPI) until live Razorpay keys are in. |
| Backend and mobile/web out of sync | Deploy backend first, then web, then ship the APK. |

## Decisions I need from you
1. Is the "superadmin dashboard" the clinic owner's (assumed) or also the platform product-owner's?
2. Trial rules: no card, full Professional features, 14 days — and after expiry, 3-day read-only grace then suspend. OK?
3. Which plan and price do you lead with in demos?
4. Can I get SSH/server access details (or will you run the deploy commands I give)?
5. Live Razorpay keys — this week or later?
