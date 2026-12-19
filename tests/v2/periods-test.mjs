// Unit tests for v2 weekly period logic. Run: node tests/v2/periods-test.mjs
import assert from 'node:assert/strict';
import { periodsOfWeek, periodsFor, opensOn, canSubmitOn, chargeable, lastWorkingDay, workingDays, mondayOf } from '../../v2/src/lib/periods.js';

let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok', name); };
t('normal week is one period', () => assert.deepEqual(periodsOfWeek('2026-12-14'), [{ start: '2026-12-14', end: '2026-12-20' }]));
t('week over month end splits', () => assert.deepEqual(periodsOfWeek('2026-12-28'), [{ start: '2026-12-28', end: '2026-12-31' }, { start: '2027-01-01', end: '2027-01-03' }]));
t('monday of a sunday', () => assert.equal(mondayOf('2026-12-20'), '2026-12-14'));
t('submission opens Thursday for a full week', () => assert.equal(opensOn('2026-12-14', '2026-12-20'), '2026-12-17'));
t('split week: opens day before 31 Dec', () => assert.equal(opensOn('2026-12-28', '2026-12-31'), '2026-12-30'));
t('January stub (Fri only): opens Thursday 31 Dec', () => assert.equal(opensOn('2027-01-01', '2027-01-03'), '2026-12-31'));
t('cannot submit on Wednesday', () => assert.equal(canSubmitOn('2026-12-14', '2026-12-20', '2026-12-16'), false));
t('can submit on Thursday', () => assert.equal(canSubmitOn('2026-12-14', '2026-12-20', '2026-12-17'), true));
t('working days skip weekend', () => assert.deepEqual(workingDays('2026-12-18', '2026-12-21'), ['2026-12-18', '2026-12-21']));
t('last working day', () => assert.equal(lastWorkingDay('2026-12-14', '2026-12-20'), '2026-12-18'));
t('chargeable counts full and half only', () => assert.equal(chargeable({ a: 'full', b: 'half', c: 'sick', d: 'leave' }), 1.5));
t('periods for placement, newest first, no overlap', () => {
  const ps = periodsFor({ start_date: '2026-11-25', end_date: null }, '2026-12-19');
  assert.equal(ps[0].start, '2026-12-14');
  assert.ok(ps.some((p) => p.start === '2026-12-01' && p.end === '2026-12-06'));
  assert.ok(ps.some((p) => p.start === '2026-11-23' && p.end === '2026-11-29'));
  for (let i = 1; i < ps.length; i++) assert.ok(ps[i].end < ps[i - 1].start);
});
console.log(`${n} passed`);
