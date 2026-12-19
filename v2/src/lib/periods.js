// Weekly periods, split at month end. All dates are ISO strings (YYYY-MM-DD)
// handled in UTC so a period never shifts with the viewer's time zone.

export const DAY_TYPES = [
  { id: 'full', label: 'Worked', short: 'Full', chargeable: 1 },
  { id: 'half', label: 'Half day', short: 'Half', chargeable: 0.5 },
  { id: 'leave', label: 'Annual leave', short: 'Leave', chargeable: 0 },
  { id: 'sick', label: 'Sick', short: 'Sick', chargeable: 0 },
  { id: 'holiday', label: 'Public holiday', short: 'Holiday', chargeable: 0 },
  { id: 'off', label: 'Not working', short: 'Off', chargeable: 0 },
];

const DAY = 86400000;
export const toDate = (iso) => new Date(iso + 'T00:00:00Z');
export const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (s, n) => iso(new Date(toDate(s).getTime() + n * DAY));
export const isoDow = (s) => ((toDate(s).getUTCDay() + 6) % 7) + 1; // 1 = Monday
export const mondayOf = (s) => addDays(s, 1 - isoDow(s));
export const endOfMonth = (s) => {
  const d = toDate(s);
  return iso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
};
export const todayIso = () => iso(new Date(Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())));

// Periods of one week: one, or two when the week crosses month end.
export function periodsOfWeek(monday) {
  const sunday = addDays(monday, 6);
  const eom = endOfMonth(monday);
  if (eom < sunday) return [{ start: monday, end: eom }, { start: addDays(eom, 1), end: sunday }];
  return [{ start: monday, end: sunday }];
}

// All periods for a placement from its start to the current week, newest first.
export function periodsFor(placement, today = todayIso()) {
  const out = [];
  const from = mondayOf(placement.start_date);
  const last = placement.end_date && placement.end_date < today ? placement.end_date : today;
  for (let m = mondayOf(last); m >= from; m = addDays(m, -7)) {
    for (const p of periodsOfWeek(m).reverse()) {
      if (p.end < placement.start_date) continue;
      if (placement.end_date && p.start > placement.end_date) continue;
      out.push(p);
    }
    if (out.length > 60) break;
  }
  return out;
}

export function workingDays(start, end) {
  const days = [];
  for (let d = start; d <= end; d = addDays(d, 1)) if (isoDow(d) < 6) days.push(d);
  return days;
}

export function lastWorkingDay(start, end) {
  const w = workingDays(start, end);
  return w.length ? w[w.length - 1] : end;
}

// Submission opens the day before the last working day of the period.
export const opensOn = (start, end) => addDays(lastWorkingDay(start, end), -1);
export const canSubmitOn = (start, end, today = todayIso()) => today >= opensOn(start, end);

export function chargeable(days) {
  return Object.values(days || {}).reduce((t, v) => t + (DAY_TYPES.find((d) => d.id === v)?.chargeable || 0), 0);
}

const fmtDay = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtShort = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtMonth = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
export const dayLabel = (s) => fmtDay.format(toDate(s));
export const monthLabel = (s) => fmtMonth.format(toDate(s));
export const periodLabel = (p) => `${fmtShort.format(toDate(p.start || p.period_start))} to ${fmtShort.format(toDate(p.end || p.period_end))}`;

export function money(value, currency) {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency || 'GBP' }).format(Number(value || 0));
  } catch {
    return `${currency} ${Number(value || 0).toFixed(2)}`;
  }
}

export const STATUS = {
  draft: { label: 'Draft', tone: 'neutral' },
  submitted: { label: 'Awaiting approval', tone: 'warn' },
  approved: { label: 'Approved', tone: 'good' },
  queried: { label: 'Returned', tone: 'bad' },
  none: { label: 'Not started', tone: 'neutral' },
};
