// Week helpers. The platform keys timesheets by the Monday of the ISO week.

export const DAYS = [
  ['mon', 'Monday'],
  ['tue', 'Tuesday'],
  ['wed', 'Wednesday'],
  ['thu', 'Thursday'],
  ['fri', 'Friday'],
  ['sat', 'Saturday'],
  ['sun', 'Sunday'],
];

// Return the Monday (as a YYYY-MM-DD string) of the week containing `date`.
export function mondayOf(date = new Date()) {
  const d = new Date(date);
  const day = (d.getDay() + 6) % 7; // 0 = Monday
  d.setDate(d.getDate() - day);
  d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

// Human label for a week-start date, e.g. "Week of 20 Jul 2026".
export function weekLabel(isoDate) {
  const d = new Date(isoDate + 'T00:00:00');
  return 'Week of ' + d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function sumHours(hours) {
  return DAYS.reduce((t, [k]) => t + (Number(hours?.[k]) || 0), 0);
}

export function money(amount, currency = 'GBP') {
  if (amount == null) return '';
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(amount);
}

// Chargeable days, pro-rated: each day counts hours/8, capped at one day.
// (4 hours = 0.5 day, 8+ hours = 1 day.)
export function daysWorked(hours) {
  const d = DAYS.reduce((n, [k]) => n + Math.min((Number(hours?.[k]) || 0) / 8, 1), 0);
  return Math.round(d * 100) / 100;
}

// Timesheet value. Daily placements: chargeable days x day rate.
// Hourly placements: total hours x hourly rate.
export function sheetValue(hours, rate, rateType = 'daily') {
  if (rate == null) return null;
  const units = rateType === 'hourly' ? sumHours(hours) : daysWorked(hours);
  return Math.round(units * Number(rate) * 100) / 100;
}

// Actual calendar date for a day key within the week starting `weekStart`.
export function dateForDay(weekStart, dayKey) {
  const idx = DAYS.findIndex(([k]) => k === dayKey);
  const d = new Date(weekStart + 'T00:00:00');
  d.setDate(d.getDate() + idx);
  return d;
}

// "Mon 20 Jul" style label for a line item.
export function dayLabel(weekStart, dayKey) {
  return dateForDay(weekStart, dayKey).toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short',
  });
}

// Chargeable units for a single day, respecting rate type.
export function dayUnits(hoursForDay, rateType = 'daily') {
  const h = Number(hoursForDay) || 0;
  return rateType === 'hourly' ? h : Math.min(h / 8, 1);
}

// Value of a single line item.
export function lineValue(hoursForDay, rate, rateType = 'daily') {
  if (rate == null) return null;
  return Math.round(dayUnits(hoursForDay, rateType) * Number(rate) * 100) / 100;
}

// ---------------------------------------------------------------- periods

export const WEEK_ROWS = ['w1', 'w2', 'w3', 'w4', 'w5', 'w6'];

// First day of the month containing `date`, as YYYY-MM-DD.
export function firstOfMonth(date = new Date()) {
  const d = new Date(date);
  d.setDate(1); d.setHours(0, 0, 0, 0);
  return d.toISOString().slice(0, 10);
}

// Period start for a placement's frequency.
export function periodStart(frequency, date = new Date()) {
  return frequency === 'monthly' ? firstOfMonth(date) : mondayOf(date);
}

// Human label for a period.
export function periodLabel(periodType, start) {
  const d = new Date(start + 'T00:00:00');
  if (periodType === 'monthly') {
    return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
  }
  return weekLabel(start);
}

// The week rows inside a month: each with its date range label.
export function monthWeeks(monthStart) {
  const start = new Date(monthStart + 'T00:00:00');
  const year = start.getFullYear(), month = start.getMonth();
  const last = new Date(year, month + 1, 0).getDate();
  const rows = [];
  let cursor = new Date(start);
  let i = 0;
  while (cursor.getDate() <= last && cursor.getMonth() === month && i < 6) {
    const from = new Date(cursor);
    // Week runs to Sunday, or the month end, whichever comes first.
    const daysToSunday = (7 - ((from.getDay() + 6) % 7) - 1);
    const to = new Date(from);
    to.setDate(from.getDate() + daysToSunday);
    if (to.getMonth() !== month) { to.setFullYear(year, month, last); }
    rows.push({
      key: WEEK_ROWS[i],
      label: `${from.getDate()} – ${to.getDate()} ${to.toLocaleDateString('en-GB', { month: 'short' })}`,
      maxDays: Math.round((to - from) / 86400000) + 1,
    });
    cursor = new Date(to);
    cursor.setDate(to.getDate() + 1);
    i += 1;
  }
  return rows;
}

// Chargeable days on a monthly sheet: the week rows hold days worked directly.
export function monthlyDays(hours) {
  return WEEK_ROWS.reduce((n, k) => n + (Number(hours?.[k]) || 0), 0);
}

// Period-aware value: monthly counts days directly, weekly uses hours logic.
export function periodValue(periodType, hours, rate, rateType = 'daily') {
  if (rate == null) return null;
  if (periodType === 'monthly') {
    // Date-keyed sheets (calendar grid) take precedence; w1..w6 sheets are
    // older records kept working.
    const dated = Object.keys(hours || {}).some((k) => /^\d{4}-\d{2}-\d{2}$/.test(k));
    const units = dated
      ? (rateType === 'hourly' ? monthHoursFromDates(hours) : monthDaysFromDates(hours))
      : (rateType === 'hourly' ? monthlyDays(hours) * 8 : monthlyDays(hours));
    return Math.round(units * Number(rate) * 100) / 100;
  }
  return sheetValue(hours, rate, rateType);
}

// Offset a period start by n periods (negative for earlier).
export function shiftPeriod(periodType, start, n) {
  const d = new Date(start + 'T00:00:00');
  if (periodType === 'monthly') d.setMonth(d.getMonth() + n);
  else d.setDate(d.getDate() + n * 7);
  return d.toISOString().slice(0, 10);
}


// ------------------------------------------------- monthly calendar grid

// Weeks of a month as rows of dated cells (Mon..Sun). Cells outside the month
// are null so the grid still aligns to weekdays.
export function monthGrid(monthStart) {
  const first = new Date(monthStart + 'T00:00:00');
  const year = first.getFullYear(), month = first.getMonth();
  const lastDay = new Date(year, month + 1, 0).getDate();

  const rows = [];
  let row = new Array(7).fill(null);
  for (let d = 1; d <= lastDay; d += 1) {
    const date = new Date(year, month, d);
    const col = (date.getDay() + 6) % 7; // Monday = 0
    row[col] = {
      key: `${year}-${String(month + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
      day: d,
      weekend: col > 4,
    };
    if (col === 6 || d === lastDay) {
      rows.push(row);
      row = new Array(7).fill(null);
    }
  }
  return rows;
}

// Days worked on a monthly sheet keyed by date: hours/8 per day, capped at 1.
export function monthDaysFromDates(hours) {
  let total = 0;
  for (const k of Object.keys(hours || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    total += Math.min((Number(hours[k]) || 0) / 8, 1);
  }
  return Math.round(total * 100) / 100;
}

// Total hours on a date-keyed sheet.
export function monthHoursFromDates(hours) {
  let total = 0;
  for (const k of Object.keys(hours || {})) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    total += Number(hours[k]) || 0;
  }
  return Math.round(total * 100) / 100;
}

// ------------------------------------------------------------- day types

export const DAY_TYPES = [
  { key: 'worked_full',    label: 'Full day worked',  short: 'Full',     hours: 8, chargeable: true },
  { key: 'worked_half',    label: 'Half day worked',  short: 'Half',     hours: 4, chargeable: true },
  { key: 'public_holiday', label: 'Public holiday',   short: 'Holiday',  hours: 0, chargeable: false },
  { key: 'annual_leave',   label: 'Annual leave',     short: 'Leave',    hours: 0, chargeable: false },
  { key: 'sick',           label: 'Sick leave',       short: 'Sick',     hours: 0, chargeable: false },
  { key: 'not_scheduled',  label: 'Not a working day', short: 'Off',     hours: 0, chargeable: false },
  { key: 'other',          label: 'Other (add a note)', short: 'Other',  hours: 0, chargeable: false },
];

export function dayTypeMeta(key) {
  return DAY_TYPES.find((t) => t.key === key) || null;
}

// Weekdays in a month that carry neither hours nor an explanation.
export function unexplainedWeekdays(monthStart, hours, types) {
  const out = [];
  for (const week of monthGrid(monthStart)) {
    for (const cell of week) {
      if (!cell || cell.weekend) continue;
      const h = Number(hours?.[cell.key]) || 0;
      if (h > 0) continue;
      if (types?.[cell.key]) continue;
      out.push(cell.key);
    }
  }
  return out;
}

// ---------------------------------------------------------- day approvals

// Keys of the chargeable days on a sheet, in order.
export function chargeableKeys(periodType, hours) {
  const keys = Object.keys(hours || {}).filter((k) => (Number(hours[k]) || 0) > 0);
  if (periodType === 'monthly') return keys.filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
  return DAYS.map(([k]) => k).filter((k) => keys.includes(k));
}

// Value of only the days marked approved. Used for partial settlement.
export function approvedValue(periodType, hours, approvals, rate, rateType = 'daily') {
  if (rate == null) return null;
  let units = 0;
  for (const k of chargeableKeys(periodType, hours)) {
    if (approvals?.[k] !== 'approved') continue;
    const h = Number(hours[k]) || 0;
    units += rateType === 'hourly' ? h : Math.min(h / 8, 1);
  }
  return Math.round(units * Number(rate) * 100) / 100;
}

// Counts for the interface: how many chargeable days are approved or rejected.
export function approvalCounts(periodType, hours, approvals) {
  const keys = chargeableKeys(periodType, hours);
  let approved = 0, rejected = 0;
  for (const k of keys) {
    if (approvals?.[k] === 'approved') approved += 1;
    else if (approvals?.[k] === 'rejected') rejected += 1;
  }
  return { total: keys.length, approved, rejected, undecided: keys.length - approved - rejected };
}


// A day is locked once approved: the candidate may not change it, but the rest
// of the period stays open so a month can be approved progressively.
export function isDayLocked(approvals, key) {
  return approvals?.[key] === 'approved';
}

// Value already settled versus still open, for progressive approval.
export function splitValue(periodType, hours, approvals, rate, rateType = 'daily') {
  if (rate == null) return { approved: null, pending: null };
  let ap = 0, pend = 0;
  for (const k of chargeableKeys(periodType, hours)) {
    const h = Number(hours[k]) || 0;
    const units = rateType === 'hourly' ? h : Math.min(h / 8, 1);
    if (approvals?.[k] === 'approved') ap += units; else pend += units;
  }
  const r = (n) => Math.round(n * Number(rate) * 100) / 100;
  return { approved: r(ap), pending: r(pend) };
}
