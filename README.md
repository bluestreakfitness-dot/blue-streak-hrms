# Blue Streak HRMS

In-house HR system for Blue Streak Fitness: employees across all branches, eSSL biometric attendance,
salary cycles (23rd to 22nd), and later leave, payroll, offer letters, notices and puzzles.

Phase 1 (this code) covers:

- **Logins and roles.** Owner, HR Admin, Branch Manager, Accounts and Employee. Access is enforced in the
  database with row level security, not only hidden in screens. Branch roles see only their branches;
  salary and bank details are visible only to Owner, HR, Accounts and the employee.
- **Employee records** for every branch: identity, job, shift, weekly off, eSSL IDs, private details
  (bank, PAN, last 4 of Aadhaar only), salary with Owner approval, exit date, and an audit log of every change.
- **eSSL attendance**: a Sync Agent for the eTimeTrack Lite PC, plus upload of the monthly Four Punch report or
  any punch log. Raw punches are stored untouched; the rules engine works out each day from the person's real shift.
- **Rules engine** (`src/lib/attendance/engine.ts`, with tests): 3-minute double-tap merge, 6 h inside shift
  for a full day, 3 to 6 h is HD, under 3 h is A, 15/10-minute late/early grace, 2 free strikes per cycle
  then all strike minutes deducted, split shifts checked per half, missing punches held for review.
- **Profile calendar** per salary cycle with < > arrows, day-by-day punches and an earned-so-far estimate.
- **Silent machine warning** (`src/lib/attendance/silence.ts`, with tests): the Owner and HR see a red warning on
  the home page when a branch sends no punches for 4 opening hours, or all branches for 3. Sundays and the
  branch's holidays don't count, and the limit is raised for a branch whose normal gaps are longer. Opening
  hours come from Settings > Branches (06:00 to 22:00 when blank).
- Mobile-first, installable on phones (PWA).

Phase 2 adds:

- **Leave** (`/leave`, rules in `src/lib/leave/rules.ts` with tests): 12 SL + 12 CL a calendar year, at most
  2 of each a calendar month, CL 3 working days ahead, SL on the day or after, leave in probation unpaid (UL).
  Sundays and holidays inside a request don't count. HR can record leave past the cap or notice with a note.
- **Attendance fixes**: employees ask to add a missing punch or change a day; HR can fix any day on the
  profile ("Fix this day"). An added punch is stored as a separate manual punch, so eSSL data stays untouched,
  and undoing the fix removes it. On a Sunday or holiday, "Present" confirms the work for an extra day's pay.
- **Two-step approval** (`/requests`): the branch manager recommends, then HR or the Owner approves.
  The database enforces who can do each step. The same page lists missing punches and unconfirmed
  Sunday/holiday work for the open cycle, so they're cleared before payroll.
- **Shift changes and official duty** (`/leave` to ask, `/requests` to decide, rules in `src/lib/duty/rules.ts` with
  tests): the employee says the branch manager changed their timings, or that they were on official duty outside.
  HR refers it to the branch manager, who approves or rejects, marks the day (Present, Half day, Late, Left early,
  Absent) and adds remarks that show on that date. Late and Left early take minutes and count as strikes. A rejected
  request can be asked again, and the manager can change a decision until payroll for the cycle is locked. With no
  manager login HR decides; the Owner always can. Between this and an HR fix on the same day, the later one wins.
- **HR Admins' own matters** go straight to the Super Admin (the Owner role): only the Owner can decide their
  requests, change their pay or mark them as leaving, and the database enforces it. HR Admins whose login is linked
  to their employee record can switch between the HR panel and *My profile*, the app as any employee sees it.
- **Red number on Requests**: leave + attendance fixes + shift changes and official duty waiting, refreshed every minute.
- **Payroll** (`/payroll`, rules in `src/lib/payroll/compute.ts` with tests): per branch and cycle. Per-day =
  monthly salary / working days; paid days x per-day (each day at the salary in force that day), extra days for
  confirmed Sunday/holiday work, strike deductions, bonus, and additions/deductions (advance, fine, incentive…).
  Missing punches hold a person's pay. HR or Accounts sends it to the Owner, who approves and locks it; locking
  saves every slip, which staff then see under **My salary** (printable, Save as PDF). Excel export has the
  payroll, an attendance grid and a bank transfer sheet.
- **Offer letters** (`/offers`): HR fills in the candidate, position, salary, joining date and shift; the letter
  (terms from the Roorkee Sports Complex sample) downloads as Word on the branch's own letterhead, or prints.
  "Accepted: add as employee" opens the new-employee form already filled in. Letterhead templates live in
  `src/letterheads/` and are rebuilt with `python3 scripts/build-letterheads.py <folder of letterheads>`.
- **Notice board** (`/notices`): HR posts to all branches or chosen ones, can pin, schedule and expire notices,
  and can ask staff to confirm they've read a policy; "Who has read it" lists read and confirmed times.
- **Birthdays and anniversaries**: the home page shows today's and this week's across all branches, with a
  Congratulate button; the person sees everyone's wishes on their day. Birth year is never shown.
- **Weekly puzzle** (`/puzzle`): HR schedules puzzles ahead; staff see a countdown, then the question at the drop
  time. The server checks answers (3 tries, 30 s wait after a wrong one) and times them to the millisecond; the
  winner and next 9 show on a leaderboard. HR and the author can't play because they can see the answers.

## Stack

Next.js 16 (App Router, server actions) · Supabase (Postgres, Auth) in the Mumbai region · Tailwind CSS 4 ·
Vitest. The Sync Agent is a small Node.js program (`sync-agent/`).

## Going live (one-time setup)

1. **Supabase.** Create a project at [supabase.com](https://supabase.com), region **Mumbai (ap-south-1)**.
   The Pro plan is recommended for daily backups.
2. **Database.** In the project's SQL Editor, run `supabase/migrations/20261218000001_phase1_core.sql`,
   then `supabase/migrations/20261218000002_api_grants.sql` (lets signed-in users reach the tables;
   newer projects don't allow it by default), then the other files in `supabase/migrations/` in name order,
   then `supabase/seed.sql` (the 8 branches and departments).
3. **Your Owner login.** Authentication > Users > Add user, with your email and a password, tick
   *Auto confirm user*. Then run `supabase/make-owner.sql` in the SQL Editor with your email in it.
4. **Hosting.** Import this repository in [Vercel](https://vercel.com) (`vercel.json` pins functions to Mumbai).
   Add the three variables from `.env.example` (Supabase > Project Settings > API keys).
5. Sign in, add shifts (Settings > Shifts), add employees, then connect each eTimeTrack PC
   (Settings > eSSL Sync Agents and `sync-agent/README.md`), or upload a Four Punch report.

### How staff sign in

- HR creates each employee's login from their profile (*App login*). Staff sign in with their
  **employee ID** (for example BSF0042) and that password. Behind the scenes the ID maps to
  `<id>@staff.bluestreak.local`, so no real email is needed.
- Owner and office staff can sign in with their email.
- Mobile OTP is built in but hidden until an SMS provider is configured in Supabase Auth
  (Indian SMS needs DLT registration); then set `NEXT_PUBLIC_PHONE_OTP_ENABLED=true`.

## Local development

Needs Node 20.9+ and Docker.

```bash
npm install
npx supabase start          # local Postgres + Auth, applies migrations and seed
cp .env.example .env.local  # fill with the URL and keys `supabase start` prints
npm run dev
```

Create a local Owner the same way as step 3 (Studio runs at http://127.0.0.1:54323).

Checks: `npm test` (rules engine and file readers), `npm run lint`, `npm run typecheck`, `npm run build`.

## Project layout

```
src/lib/attendance/   rules engine, salary cycle, IST date helpers (pure, unit tested)
src/lib/import/       eSSL Four Punch and punch-log readers, punch storage
src/app/(app)/        signed-in screens: home, people, attendance, settings, approvals
src/app/api/sync/     endpoint the Sync Agent posts punches to
supabase/migrations/  schema, row level security, audit triggers
sync-agent/           Windows agent that reads eTimeTrack Lite's SQL Server database
```

## Notes

- Times are Indian Standard Time throughout. eSSL enrolment numbers are compared without leading
  zeros, so "0004" in a report and "4" on a device are the same person.
- Pages render per request (Cache Components is off) because every screen depends on who is signed in.
