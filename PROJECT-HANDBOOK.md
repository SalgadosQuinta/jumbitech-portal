# JumbiTech Portal — Project Handbook

Everything a future session needs to pick this up cold. Read this first, then
`README.md` for the short version.

Live at **https://portal.jumbitech.com** · Repo `SalgadosQuinta/jumbitech-portal`
(public, GitHub Free) · Supabase project ref `vxmoubfkucsygyfkxnya` (eu-west-1).

---

## 1. What this is

A placement management platform for JumbiTech: candidates submit timesheets and
download contracts, staff run the operation, clients approve where the
commercial arrangement calls for it.

Three roles, three interfaces:

| Role | Sees |
|---|---|
| `candidate` | Own placements, timesheets, contracts, profile |
| `staff` | Everything: people, placements, timesheet workflow, clients, financials |
| `client` | Their own placements and approvals only |

The commercial chain it models is JumbiTech (Nairobi) → Mullway (UK) → end
client, so placements carry their own rate, currency, rate type and approval
mode rather than assuming one arrangement.

---

## 2. Architecture

- **Front end** — React 18 + Vite, `HashRouter` (GitHub Pages has no server-side
  routing). Built to `docs/`, which Pages serves from `main`.
- **Backend** — Supabase: Postgres with row-level security, Auth with TOTP MFA,
  private Storage buckets, one Edge Function.
- **No secrets in the repo.** The anon key in `src/lib/config.js` is public by
  design; all protection is in RLS. The service-role key exists only inside the
  Edge Function's environment and must never appear in client code or chat.

### Why RLS is the security boundary

Access rules live in Postgres, not the front end, so a bug or a hand-crafted API
call cannot read another candidate's data. Every table is default-deny with
explicit policies. When adding a table, **enable RLS and write policies in the
same migration** — an un-policied table is invisible, which looks like a bug and
tempts a careless fix.

### MFA is enforced in the database

`is_aal2()` (now delegating to `mfa_ok()`) reads the JWT's assurance level.
Sensitive policies require it, so a password-only session gets *no rows* even
calling the REST API directly. `is_staff()` is itself MFA-bound.

`mfa_ok()` = MFA satisfied **or** the profile is `mfa_exempt`. Exemption is a
deliberate, audited, per-user override added at Rodney's request. An exempt
user's data is reachable with a password alone — it is visible in the People
list as a badge for exactly that reason. Prefer **Clear authenticator** (lets
them re-enrol) over exemption when someone is locked out.

---

## 3. Data model

- `profiles` — one per auth user. `role`, `mfa_exempt`, `is_test`, `client_id`.
  Created automatically by an `on_auth_user_created` trigger, defaulting to
  `candidate`. Candidates cannot change their own role (policy `with check`).
- `clients` — end-client organisations. `is_test`.
- `placements` — candidate ↔ client, with `rate_type` (daily|hourly),
  `timesheet_frequency` (weekly|monthly), `day_rate`, `currency`,
  `approval_mode` (jumbitech|client|auto).
- `candidate_profiles` — extended candidate detail, separate from auth.
- `timesheets` — one per placement per period. See below.
- `contracts` — metadata; PDFs live in the private `contracts` bucket.
- `audit_log` — append-only. No update/delete policies and privileges revoked.

### Timesheets: the fiddly part

`week_start` is really *period start*: the Monday for weekly, the 1st for
monthly. `period_type` records which, so a placement switching frequency never
reinterprets historic sheets.

`hours` is jsonb, keyed differently by period type:

- **weekly** — `{ "mon": 8, "tue": 4 }` (hours; 8 = full day, 4 = half)
- **monthly** — `{ "2026-07-01": 8, "2026-07-02": 4 }` (date-keyed, from the
  calendar grid)
- **monthly, legacy** — `{ "w1": 5, "w2": 4.5 }` (days per week row). Superseded
  by the calendar but still readable; `periodValue()` detects date keys and
  falls back. Don't delete that branch without checking for old rows.

`day_types` explains every day: `worked_full`, `worked_half`, `public_holiday`,
`annual_leave`, `sick`, `not_scheduled`, `other`. **Only the worked types carry
hours**, so leave never affects money. `day_notes` holds a per-day note.

Money: `periodValue()` is the single source of truth. Daily rate × chargeable
days (each day = hours ÷ 8, capped at 1), or hourly rate × total hours. If you
add a rate model, change it there and nowhere else.

### Lifecycle

`submitted → approved → paid`, with `rejected` returning it to the candidate
(they can edit anything not `approved`/`locked`). "Unlock" sets an approved or
paid sheet back to `rejected` with a note, and clears payment if it was paid —
so the financial totals never claim something is paid while it is being redone.

---

## 4. Security invariants — do not weaken these

1. Public signup is off at the auth layer **and** absent from the UI. Accounts
   are created by staff only.
2. `admin-users` Edge Function refuses anything that is not staff **with aal2**,
   checked server-side from the JWT. It holds the service-role key.
3. Contracts and payment proofs are private buckets, served only through
   short-lived signed URLs. Path convention `<candidate_uid>/<file>` so storage
   policies can check ownership from the first path segment.
4. Payment fields are staff-only, enforced by a database trigger, not just RLS.
5. Staff accounts cannot be marked as test — UI, function and database trigger.
   (Hiding a staff account would make the operator invisible in their own lists.)
6. Every consequential action is audited: payment changes and timesheet
   decisions by server-side trigger; downloads, denied access and admin actions
   from the client via `src/lib/audit.js`.

---

## 5. Operating procedure

Repo is the source of truth. Never work from memory of a previous session.

1. `git clone` fresh, or `git pull --rebase` before anything.
2. Patch → `node tests/scope-check.js` → `npm run build` → `npm test`. All green
   or do not deploy.
3. Bump `APP_BUILD` in `src/lib/config.js` **and** `CACHE` in `public/sw.js` in
   lockstep. The build number shows in the admin sidebar footer, which is how
   Rodney confirms what he is looking at.
4. Commit, `git pull --rebase`, push to `main`.
5. **Verify the live build matches the exact commit SHA** via
   `api.github.com/repos/.../pages/builds/latest`. Do not trust a bare "built" —
   it is often the *previous* build. If it stalls, POST to `.../pages/builds` to
   force one.

### Migrations

Numbered, idempotent, in `supabase/migrations/`. **Explicit authorisation from
Rodney before running any migration** — he says "authorise" / "run it".

1. Take a full JSON backup first (`json_agg` per table), save to
   `/mnt/user-data/outputs/`, present it.
2. Run via the Management API.
3. **`NOTIFY pgrst, 'reload schema';` after any DDL.** The raw SQL endpoint does
   not do it; forget it and the REST API serves a stale schema while direct SQL
   looks fine.
4. Verify the change landed (columns, triggers, policies) before deploying front
   end that depends on it. Deploy order: migration first, then code.

---

## 6. Environment gotchas, learned the hard way

- **Supabase Management API blocks plain `urllib`** — Cloudflare returns 403
  code 1010. Use `curl` with `-H "User-Agent: jumbitech-deploy/1.0"`.
- **GitHub Pages certificate**: if HTTPS fails with `peer_failed_verification`
  while everything else looks correct, remove and re-add the custom domain via
  the API. It re-files the certificate request and issues in seconds. Changing
  the Pages source folder mid-setup is what wedged it.
- **The sandbox intercepts TLS.** A certificate probe from here shows an
  Anthropic-issued cert, so it cannot verify real-world HTTPS. Use GitHub's
  health endpoint (`responds_to_https`) or trust the user's browser.
- **Email is the weak leg.** Free tier + default mailer means template changes
  are rejected (`Email template modification is not available for free tier
  projects`), so no branded OTP emails. Onboarding therefore defaults to
  **staff-set temporary passwords** shown once in the UI, which is more reliable
  than links. `mailer_autoconfirm` is on because there is no SMTP.
  **Configuring SMTP is the single highest-value outstanding task**: it unlocks
  invites, resets and real OTP codes at once.
- **Interrupted rebases** left the repo detached mid-session once. If `git pull
  --rebase` complains about an existing rebase directory, `git rebase --abort`,
  check `git log`, and re-attach `main` with `git checkout -B main HEAD` after
  confirming the remote is an ancestor.
- **GoDaddy CDN** (for jumbitech.com, not the portal) caches aggressively; hard
  refresh or incognito after changes.

---

## 7. Testing

`npm test` runs two things:

1. **`tests/scope-check.js`** — parses every source file with Babel and reports
   identifiers used but never bound. This exists because a stray `week` instead
   of `weekStart` shipped a blank page: the bundle parsed fine, so the old tests
   passed. It has caught two further breakages since, including a JSX structure
   error. Never remove it.
2. **`tests/run-tests.js`** — 47 assertions in jsdom covering date and money
   logic, the built shell, and security invariants (aal2 on policies, audit log
   append-only, no service key in client code, staff-not-test guard, private
   buckets).

Add a test for every feature and every bug fixed. Where a test asserts on source
text, remember it can go stale when the implementation changes — check whether a
failure is a real regression or an outdated assertion before "fixing" the code.

---

## 8. Working with Rodney

- Dictates by voice; transcripts contain noise and occasional wrong words. Read
  charitably, restate the interpretation for anything large or ambiguous, then
  build end to end without asking permission at each step.
- Wants decisions and trade-offs stated plainly, including Claude's own mistakes.
- End replies with a **numbered list** of what he needs to do.
- UK English. No dashes in copy. Confident, professional tone.
- He has accepted the risk of the access tokens remaining live in chat history
  and asked not to be reminded. Do not raise it again unless he does.

---

## 9. Current state and what is next

**Done and live** (build `2026-07-29.13`, 13 migrations, Edge Function v6):
platform on its own subdomain with enforced HTTPS; staff-only accounts with
temporary-password onboarding; full user administration; MFA controls; weekly
and monthly timesheets with a calendar grid and day types; line-item values;
payment workflow with proof attachments; test-account separation; financial
dashboard; audit trail; main website linked to the portal.

**Outstanding**

1. **SMTP** — unblocks reliable invites, resets and OTP. Highest value.
2. Invoicing from approved timesheets (data model already supports it).
3. Email notifications on submission and decision.
4. Client-user testing — the client role is built but has never been exercised
   with a real client contact.
5. Reporting across placements and clients.
6. If the platform grows, a **separate staging Supabase project** is the proper
   answer to test isolation; the `is_test` flag is right for this size, not
   forever.

**Deliberate limitations** worth knowing: proof-of-payment and audit entries
written from the client can be declined by a hostile client (server-side
triggers cover the consequential ones); day types are informational and never
affect value; timesheet values are recalculated from the current placement rate,
so changing a rate changes how historic unapproved sheets display.
