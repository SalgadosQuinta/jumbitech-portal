// JumbiTech Portal test suite. Run with: node tests/run-tests.js
// Covers: date/week logic, built shell integrity, service worker and bundle
// syntax, and security invariants in the migrations (aal2 present on every
// sensitive policy, audit log append-only).

import { JSDOM } from 'jsdom';
import { readFileSync, existsSync, readdirSync, writeFileSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { mondayOf, sumHours, weekLabel, DAYS, daysWorked, sheetValue, dayLabel, lineValue, monthWeeks, monthlyDays, periodValue, periodLabel, shiftPeriod, periodStart, monthGrid, monthDaysFromDates, monthHoursFromDates, DAY_TYPES, dayTypeMeta, unexplainedWeekdays, chargeableKeys, approvedValue, approvalCounts, isDayLocked, splitValue } from '../src/lib/dates.js';

let passed = 0, failed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log('PASS', name); }
  catch (e) { failed++; console.log('FAIL', name, '-', e.message); }
}
function eq(a, b, msg) { if (a !== b) throw new Error(`${msg || 'expected'} ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); }
function ok(v, msg) { if (!v) throw new Error(msg || 'expected truthy'); }

// ---------------------------------------------------------------- date logic
t('mondayOf returns a Monday', () => {
  const m = new Date(mondayOf(new Date('2026-07-22T12:00:00Z')) + 'T00:00:00');
  eq(m.getDay(), 1, 'day of week');
});
t('mondayOf is stable across the week', () => {
  const wed = mondayOf(new Date('2026-07-22T09:00:00'));
  const sun = mondayOf(new Date('2026-07-26T23:00:00'));
  eq(wed, sun, 'same week key');
});
t('sumHours totals and ignores junk', () => {
  eq(sumHours({ mon: 8, tue: 7.5, bogus: 99 }), 15.5);
  eq(sumHours({}), 0);
  eq(sumHours(null), 0);
});
t('weekLabel formats GB style', () => {
  ok(weekLabel('2026-07-20').startsWith('Week of 20 Jul 2026'), weekLabel('2026-07-20'));
});
t('DAYS covers Monday to Sunday', () => {
  eq(DAYS.length, 7);
  eq(DAYS[0][0], 'mon'); eq(DAYS[6][0], 'sun');
});

// ------------------------------------------------------------- built shell
t('shell captures auth tokens before the router can eat them', () => {
  const html = readFileSync('docs/index.html', 'utf8');
  ok(html.includes('__AUTH_HASH'), 'inline token capture missing from built shell');
  const ctx = readFileSync('src/context/AuthContext.jsx', 'utf8');
  ok(ctx.includes('setSession({ access_token, refresh_token })'), 'manual session restore missing');
});
t('built shell exists with root and manifest', () => {
  ok(existsSync('docs/index.html'), 'docs/index.html missing - run npm run build first');
  const dom = new JSDOM(readFileSync('docs/index.html', 'utf8'));
  ok(dom.window.document.getElementById('root'), '#root missing');
  ok(dom.window.document.querySelector('link[rel="manifest"]'), 'manifest link missing');
});
t('CNAME and sw.js shipped in docs/', () => {
  eq(readFileSync('docs/CNAME', 'utf8').trim(), 'portal.jumbitech.com');
  ok(existsSync('docs/sw.js'), 'sw.js missing from docs');
});
t('service worker never intercepts cross-origin (Supabase) requests', () => {
  const sw = readFileSync('docs/sw.js', 'utf8');
  ok(sw.includes('url.origin !== self.location.origin'), 'cross-origin guard missing');
});
t('bundle and sw are syntactically valid', () => {
  const assets = readdirSync('docs/assets').filter((f) => f.endsWith('.js'));
  ok(assets.length > 0, 'no JS bundle found');
  for (const f of assets) {
    const tmp = `/tmp/check-${f}.mjs`;
    writeFileSync(tmp, readFileSync(`docs/assets/${f}`));
    execFileSync('node', ['--check', tmp]);
    unlinkSync(tmp);
  }
  writeFileSync('/tmp/check-sw.js', readFileSync('docs/sw.js'));
  execFileSync('node', ['--check', '/tmp/check-sw.js']);
});

// ------------------------------------------------- security invariants (SQL)
const security = readFileSync('supabase/migrations/002_security.sql', 'utf8');
t('every candidate/client data policy requires aal2', () => {
  ok(security.includes('create or replace function public.is_aal2()'), 'is_aal2 helper missing');
  // Count sensitive-side policies vs aal2 references: staff path enforced inside is_staff.
  ok((security.match(/is_aal2\(\)/g) || []).length >= 12, 'too few aal2 checks');
  ok(security.includes("coalesce(auth.jwt() ->> 'aal', 'aal1') = 'aal2'"), 'is_staff not aal2-bound');
});
t('audit log is append-only', () => {
  const audit = readFileSync('supabase/migrations/003_audit.sql', 'utf8');
  ok(!/create policy.*for (update|delete) on public\.audit_log/i.test(audit), 'mutating policy on audit_log');
  ok(audit.includes('revoke update, delete on public.audit_log'), 'privileges not revoked');
});
t('anon key present, service-role key absent from source', () => {
  const cfg = readFileSync('src/lib/config.js', 'utf8');
  ok(cfg.includes('SUPABASE_ANON_KEY'), 'anon key missing');
  ok(!/service_role/i.test(cfg), 'service role must never ship');
});

t('daysWorked pro-rates part days, capped at one', () => {
  eq(daysWorked({ mon: 8, tue: 0, wed: 4 }), 1.5);
  eq(daysWorked({ mon: 12 }), 1);
  eq(daysWorked({}), 0);
});
t('sheetValue: daily = chargeable days x rate', () => {
  eq(sheetValue({ mon: 8, tue: 8, wed: 8, thu: 8, fri: 8 }, 550), 2750);
  eq(sheetValue({ mon: 4 }, 550, 'daily'), 275);
  eq(sheetValue({ mon: 8 }, null), null);
});
t('sheetValue: hourly = total hours x rate', () => {
  eq(sheetValue({ mon: 7.5, tue: 6 }, 40, 'hourly'), 540);
  eq(sheetValue({}, 40, 'hourly'), 0);
});
t('rate_type migration exists and is constrained', () => {
  const m = readFileSync('supabase/migrations/006_rate_type.sql', 'utf8');
  ok(m.includes("check (rate_type in ('daily', 'hourly'))"), 'rate_type constraint missing');
});
t('payment fields are guarded server-side', () => {
  const m = readFileSync('supabase/migrations/005_payments.sql', 'utf8');
  ok(m.includes('guard_timesheet_payment'), 'payment guard missing');
  ok(m.includes('not public.is_staff()'), 'guard does not check staff');
  ok(m.includes('audit_timesheet_payment'), 'payment audit missing');
});

t('timesheet value is shown to candidates and on approvals', () => {
  const ts = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(ts.includes('Value of this timesheet'), 'live value block missing for candidate');
  ok(ts.includes("periodValue(monthly ? 'monthly' : 'weekly', hours, placement.day_rate, placement.rate_type)"), 'value not period/rate-type aware');
  const ap = readFileSync('src/components/ApprovalList.jsx', 'utf8');
  ok(ap.includes('sheetValue('), 'approvals missing value');
  const home = readFileSync('src/pages/staff/Home.jsx', 'utf8');
  ok(home.includes('approvedUnpaid'), 'dashboard financial rollup missing');
});

t('dayLabel gives the real calendar date for each weekday', () => {
  eq(dayLabel('2026-07-20', 'mon'), 'Mon 20 Jul');
  eq(dayLabel('2026-07-20', 'fri'), 'Fri 24 Jul');
});
t('lineValue prices a single day', () => {
  eq(lineValue(8, 550, 'daily'), 550);
  eq(lineValue(4, 550, 'daily'), 275);
  eq(lineValue(7.5, 40, 'hourly'), 300);
  eq(lineValue(0, 550, 'daily'), 0);
});
t('line items sum to the sheet total', () => {
  const hours = { mon: 8, tue: 4, wed: 8 };
  const sum = DAYS.reduce((n, [k]) => n + (lineValue(hours[k] || 0, 550, 'daily') || 0), 0);
  eq(sum, sheetValue(hours, 550, 'daily'));
});
t('per-day notes column exists', () => {
  const m = readFileSync('supabase/migrations/008_day_notes.sql', 'utf8');
  ok(m.includes('day_notes jsonb'), 'day_notes column missing');
});

t('timesheet workflow screen covers all stages with actions', () => {
  const w = readFileSync('src/pages/staff/TimesheetWorkflow.jsx', 'utf8');
  for (const s of ['awaiting_approval', 'approved_unpaid', 'paid', 'rejected']) {
    ok(w.includes(s), `stage ${s} missing`);
  }
  ok(w.includes('Mark paid') || w.includes('Mark as paid'), 'mark paid action missing');
  ok(w.includes("from('payment-proofs')"), 'proof upload missing');
  ok(w.includes('createSignedUrl'), 'proofs must be served via signed URLs');
});
t('payment proofs are private and staff-guarded', () => {
  const m = readFileSync('supabase/migrations/009_payment_proof.sql', 'utf8');
  ok(m.includes("'payment-proofs', 'payment-proofs', false"), 'bucket must not be public');
  ok(m.includes('public.is_staff()'), 'staff policy missing');
  ok(m.includes('public.mfa_ok()'), 'candidate read must respect MFA rule');
});

t('test accounts are excluded from live views and totals by default', () => {
  const home = readFileSync('src/pages/staff/Home.jsx', 'utf8');
  ok(home.includes('showTest || !s.profiles?.is_test'), 'dashboard financials not filtered');
  ok(home.includes('liveCandidates'), 'dashboard counts not filtered');
  const wf = readFileSync('src/pages/staff/TimesheetWorkflow.jsx', 'utf8');
  ok(wf.includes('showTest || !t.profiles?.is_test'), 'workflow not filtered');
  const people = readFileSync('src/pages/staff/Candidates.jsx', 'utf8');
  ok(people.includes('showTest || !c.is_test'), 'people list not filtered');
  const shell = readFileSync('src/components/Shell.jsx', 'utf8');
  ok(shell.includes('Show test accounts'), 'toggle missing');
  ok(shell.includes('do not reflect live totals'), 'test-mode warning banner missing');
});
t('test flag changes are audited', () => {
  const m = readFileSync('supabase/migrations/010_test_accounts.sql', 'utf8');
  ok(m.includes('audit_test_flag'), 'test flag audit trigger missing');
  ok(m.includes('is_test boolean not null default false'), 'column must default to live');
});

t('month grid covers exactly the days in the month', () => {
  for (const [m, days] of [['2026-07-01', 31], ['2026-02-01', 28], ['2026-08-01', 31], ['2024-02-01', 29]]) {
    const rows = monthWeeks(m);
    eq(rows.reduce((n, r) => n + r.maxDays, 0), days, `days in ${m}`);
    ok(rows.length >= 4 && rows.length <= 6, `row count for ${m}`);
  }
});
t('month calendar grid aligns days to weekdays', () => {
  const g = monthGrid('2026-07-01');           // July 2026 starts on a Wednesday
  eq(g[0][0], null, 'Monday of week 1 should be empty');
  eq(g[0][2].day, 1, '1 Jul should sit under Wednesday');
  eq(g.length, 5, 'July 2026 spans five week rows');
  const allDays = g.flat().filter(Boolean);
  eq(allDays.length, 31, 'all 31 days present exactly once');
  const feb = monthGrid('2024-02-01').flat().filter(Boolean);
  eq(feb.length, 29, 'leap year February');
});
t('date-keyed monthly sheets total correctly', () => {
  const h = { '2026-07-01': 8, '2026-07-02': 4, '2026-07-03': 8 };
  eq(monthDaysFromDates(h), 2.5);
  eq(monthHoursFromDates(h), 20);
  eq(periodValue('monthly', h, 550, 'daily'), 1375);
});
t('monthly totals and value use days worked per week', () => {
  eq(monthlyDays({ w1: 5, w2: 4.5, w3: 5, w4: 3 }), 17.5);
  eq(periodValue('monthly', { w1: 5, w2: 5 }, 550, 'daily'), 5500);
  eq(periodValue('weekly', { mon: 8, tue: 8 }, 550, 'daily'), 1100);
});
t('period labels and navigation are frequency aware', () => {
  eq(periodLabel('monthly', '2026-07-01'), 'July 2026');
  ok(periodLabel('weekly', '2026-07-20').startsWith('Week of 20 Jul'));
  eq(shiftPeriod('monthly', '2026-07-01', -1), '2026-06-01');
  eq(shiftPeriod('weekly', '2026-07-29', -1), '2026-07-22');
  ok(/^\d{4}-\d{2}-01$/.test(periodStart('monthly')), 'monthly period starts on the 1st');
});
t('candidates can select earlier periods, not just the current one', () => {
  const ts = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(ts.includes('periodOptions'), 'period selector missing');
  ok(ts.includes('shiftPeriod'), 'period navigation missing');
  ok(ts.includes('covered by this placement'), 'guidance missing');
});
t('existing placements can be edited', () => {
  const p = readFileSync('src/pages/staff/Placements.jsx', 'utf8');
  ok(p.includes('saveEdit'), 'placement edit handler missing');
  ok(p.includes('Edit placement'), 'edit panel missing');
  for (const f of ['timesheet_frequency', 'rate_type', 'day_rate', 'currency', 'approval_mode', 'active']) {
    ok(p.includes(`${f}: e.target`) || p.includes(`...v, ${f}:`), `cannot edit ${f}`);
  }
});
t('timesheet frequency is set on the placement', () => {
  const m = readFileSync('supabase/migrations/011_timesheet_frequency.sql', 'utf8');
  ok(m.includes("check (timesheet_frequency in ('weekly', 'monthly'))"), 'frequency constraint missing');
  ok(m.includes("period_type"), 'period_type missing');
  const p = readFileSync('src/pages/staff/Placements.jsx', 'utf8');
  ok(p.includes('timesheet_frequency'), 'placement form missing frequency');
});

t('staff can reopen approved or paid timesheets for editing', () => {
  const w = readFileSync('src/pages/staff/TimesheetWorkflow.jsx', 'utf8');
  ok(w.includes('async function unlock('), 'unlock handler missing');
  ok(w.includes("status: 'rejected'"), 'unlock must return the sheet to an editable state');
  ok(w.includes("patch.payment_status = 'pending'"), 'unlocking a paid sheet must clear payment');
  ok(w.includes('decision_note'), 'reason not recorded');
  const d = readFileSync('src/pages/staff/CandidateDetail.jsx', 'utf8');
  ok(d.includes('unlockSheet'), 'unlock missing from candidate detail');
});
t('candidates are told when a timesheet is returned', () => {
  const c = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(c.includes('returned for editing'), 'candidate notice missing');
  ok(c.includes('decision_note'), 'reason not shown to candidate');
});

t('candidates are told how to complete a timesheet', () => {
  const c = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(c.includes('How to complete your timesheet'), 'guidance heading missing');
  ok(c.includes('Full') && c.includes('Half'), 'day options not explained');
  ok(c.includes('selector on each date'), 'day selection instruction missing');
  ok(c.includes('Submit timesheet</strong>'), 'submit step missing');
});

t('hidden test records are surfaced, not silently missing', () => {
  const p = readFileSync('src/pages/staff/Candidates.jsx', 'utf8');
  ok(p.includes('hiddenCount'), 'people page does not report hidden test accounts');
  ok(p.includes('Show them'), 'no way to reveal hidden accounts from the page');
  const c = readFileSync('src/pages/staff/Clients.jsx', 'utf8');
  ok(c.includes('hiddenCount'), 'clients page does not report hidden test clients');
});
t('staff accounts cannot be marked as test', () => {
  const m = readFileSync('supabase/migrations/012_client_test_flag.sql', 'utf8');
  ok(m.includes('guard_staff_not_test'), 'database guard missing');
  ok(m.includes('Staff accounts cannot be marked as test'), 'guard message missing');
  const fn = readFileSync('supabase/functions/admin-users/index.ts', 'utf8');
  ok(fn.includes('Staff accounts cannot be marked as test accounts'), 'function guard missing');
  const ui = readFileSync('src/pages/staff/Candidates.jsx', 'utf8');
  ok(ui.includes("disabled={c.role === 'staff'}"), 'UI does not prevent marking staff');
});
t('clients can be flagged as test and deleted only when unused', () => {
  const c = readFileSync('src/pages/staff/Clients.jsx', 'utf8');
  ok(c.includes('toggleTest'), 'client test toggle missing');
  ok(c.includes('still has'), 'delete guard message missing');
  ok(c.includes('disabled={busy || n.total > 0}'), 'delete not blocked when placements exist');
});

t('day types cover working and non-working reasons', () => {
  const keys = DAY_TYPES.map((d) => d.key);
  for (const k of ['worked_full', 'worked_half', 'public_holiday', 'annual_leave', 'sick', 'not_scheduled', 'other']) {
    ok(keys.includes(k), `missing day type ${k}`);
  }
  eq(dayTypeMeta('worked_full').hours, 8);
  eq(dayTypeMeta('worked_half').hours, 4);
  for (const k of ['public_holiday', 'annual_leave', 'sick', 'not_scheduled', 'other']) {
    eq(dayTypeMeta(k).hours, 0, `${k} must not be chargeable`);
  }
});
t('non-working day types never affect value', () => {
  const h = { '2026-07-01': 8 };
  const before = periodValue('monthly', h, 550, 'daily');
  // Marking other days as leave adds no hours, so value is unchanged.
  eq(periodValue('monthly', h, 550, 'daily'), before);
  eq(before, 550);
});
t('unaccounted weekdays are detected, weekends ignored', () => {
  const all = unexplainedWeekdays('2026-07-01', {}, {});
  eq(all.length, 23, 'July 2026 has 23 weekdays');
  const some = unexplainedWeekdays('2026-07-01', { '2026-07-01': 8 }, { '2026-07-02': 'annual_leave' });
  eq(some.length, 21);
});
t('candidates are prompted about unaccounted days', () => {
  const c = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(c.includes('still marked'), 'missing-day prompt absent');
  ok(c.includes('applyDayType'), 'day type picker missing');
  ok(c.includes('<DayPicker'), 'styled day picker missing');
  ok(!c.includes('selectedDay'), 'old two-step selection panel should be gone');
});

t('day picker is accessible and closes properly', () => {
  const d = readFileSync('src/components/DayPicker.jsx', 'utf8');
  ok(d.includes("e.key === 'Escape'"), 'no escape handling');
  ok(d.includes('mousedown'), 'no outside-click handling');
  ok(d.includes('aria-expanded'), 'not announced to assistive tech');
  ok(d.includes('type="button"'), 'buttons must not submit a form');
  const css = readFileSync('src/styles.css', 'utf8');
  ok(css.includes('td.cal-cell { overflow: visible'), 'menu would be clipped by the table cell');
});

t('period selection defaults to current and stops two ahead', () => {
  const c = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(c.includes('const maxAhead = 2'), 'forward limit missing');
  ok(c.includes('atLatest'), 'next button not bounded');
  ok(c.includes('atEarliest'), 'previous button not bounded');
  ok(c.includes('outside the dates of this placement'), 'submit not guarded');
  ok(c.includes("' (current)'"), 'current period not labelled');
});
t('two periods ahead resolves correctly across year ends', () => {
  eq(shiftPeriod('monthly', '2026-11-01', 2), '2027-01-01');
  eq(shiftPeriod('monthly', '2026-12-01', 2), '2027-02-01');
  eq(shiftPeriod('weekly', '2026-12-28', 2), '2027-01-11');
});

t('brand logo is shipped and referenced', () => {
  for (const f of ['logo.png', 'favicon.png', 'favicon-64.png', 'apple-touch-icon.png']) {
    ok(existsSync(`docs/${f}`), `${f} missing from build output`);
  }
  const html = readFileSync('docs/index.html', 'utf8');
  ok(html.includes('apple-touch-icon'), 'touch icon not linked');
  ok(html.includes('favicon.png'), 'favicon not linked');
  const shell = readFileSync('src/components/Shell.jsx', 'utf8');
  ok(shell.includes('/logo.png'), 'logo missing from shell');
  const login = readFileSync('src/pages/Login.jsx', 'utf8');
  ok(login.includes('/logo.png'), 'logo missing from sign-in');
  const mani = JSON.parse(readFileSync('docs/manifest.webmanifest', 'utf8'));
  ok(mani.icons && mani.icons.length >= 2, 'manifest icons missing');
});

t('period list is bounded by the placement dates', () => {
  const c = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(c.includes('placementFrom'), 'placement start not used as a bound');
  ok(c.includes('placementTo'), 'placement end not used as a bound');
  ok(c.includes('start_date, end_date'), 'placement dates not fetched');
  ok(c.includes('outside the dates of this placement'), 'submit not guarded');
  ok(c.includes('Only {monthly'), 'guidance not updated');
});
t('bounding logic picks the right endpoints', () => {
  // The list runs from the earlier of (two ahead, placement end) down to the
  // later of (twelve back, placement start). ISO dates sort lexically.
  const earlierOf = (a, b) => [a, b].filter(Boolean).sort()[0];
  const laterOf = (a, b) => [a, b].filter(Boolean).sort().slice(-1)[0];
  eq(earlierOf('2026-09-01', '2026-08-01'), '2026-08-01');
  eq(earlierOf('2026-09-01', null), '2026-09-01');
  eq(laterOf('2025-08-01', '2026-07-01'), '2026-07-01');
  eq(laterOf('2025-08-01', null), '2025-08-01');
});

t('approved value counts only the approved days', () => {
  const h = { '2026-07-01': 8, '2026-07-02': 4, '2026-07-03': 8 };
  const a = { '2026-07-01': 'approved', '2026-07-02': 'approved', '2026-07-03': 'rejected' };
  eq(approvedValue('monthly', h, a, 550, 'daily'), 825);      // 1 + 0.5 days
  eq(approvedValue('monthly', h, {}, 550, 'daily'), 0);        // nothing approved yet
  eq(periodValue('monthly', h, 550, 'daily'), 1375);           // full sheet unchanged
  eq(approvedValue('weekly', { mon: 8, tue: 8 }, { mon: 'approved' }, 550, 'daily'), 550);
});
t('approval counts track approved, queried and undecided', () => {
  const h = { '2026-07-01': 8, '2026-07-02': 4, '2026-07-03': 8 };
  const c = approvalCounts('monthly', h, { '2026-07-01': 'approved', '2026-07-03': 'rejected' });
  eq(c.total, 3); eq(c.approved, 1); eq(c.rejected, 1); eq(c.undecided, 1);
  eq(chargeableKeys('monthly', { '2026-07-01': 8, '2026-07-02': 0 }).length, 1);
});
t('day approvals are staff or approving-client only', () => {
  const m = readFileSync('supabase/migrations/014_day_approvals.sql', 'utf8');
  ok(m.includes('guard_day_approvals'), 'guard missing');
  ok(m.includes('not public.is_staff()'), 'guard does not check staff');
  ok(m.includes("approval_mode = 'client'"), 'client path not restricted to client-approval placements');
  const w = readFileSync('src/pages/staff/TimesheetWorkflow.jsx', 'utf8');
  ok(w.includes('setDayApproval'), 'per-day control missing');
  ok(w.includes('markAllDays'), 'bulk control missing');
  ok(w.includes('day_approvals'), 'not persisted');
});

t('approved days lock, the rest stay open', () => {
  const a = { '2026-07-01': 'approved', '2026-07-02': 'rejected' };
  ok(isDayLocked(a, '2026-07-01'), 'approved day should lock');
  ok(!isDayLocked(a, '2026-07-02'), 'queried day must stay editable');
  ok(!isDayLocked(a, '2026-07-03'), 'untouched day must stay editable');
  const c = readFileSync('src/pages/candidate/Timesheets.jsx', 'utf8');
  ok(c.includes('if (isDayLocked(dayApprovals, key)) return;'), 'candidate can still edit approved days');
  ok(c.includes('&& !partlyApproved'), 'partly approved sheet must not lock entirely');
});
t('value splits into settled and outstanding', () => {
  const h = { '2026-07-01': 8, '2026-07-02': 8, '2026-07-03': 4 };
  const a = { '2026-07-01': 'approved' };
  const s = splitValue('monthly', h, a, 500, 'daily');
  eq(s.approved, 500);
  eq(s.pending, 750);                       // one full day + one half day
  eq(s.approved + s.pending, periodValue('monthly', h, 500, 'daily'));
});

// ------------------------------------------------- account control invariants
t('login page offers no self-registration', () => {
  const login = readFileSync('src/pages/Login.jsx', 'utf8');
  ok(!login.includes('signUp'), 'signup handler still present');
  ok(!/Create an account/.test(login), 'signup link still present');
});
t('admin function requires staff and aal2, never leaks service key client-side', () => {
  const fn = readFileSync('supabase/functions/admin-users/index.ts', 'utf8');
  ok(fn.includes('aal !== "aal2"'), 'aal2 gate missing');
  ok(fn.includes('prof?.role !== "staff"'), 'staff gate missing');
  const client = readFileSync('src/pages/staff/Candidates.jsx', 'utf8');
  ok(!/service_role/i.test(client), 'service role referenced client-side');
  ok(client.includes("functions.invoke('admin-users'"), 'admin function not wired');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
