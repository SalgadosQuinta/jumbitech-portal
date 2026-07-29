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
