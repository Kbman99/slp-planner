import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

test('initial and caseload eval checklist dates stay in sync without changing other items', async (t) => {
  const loader = await createTestLoader();
  t.after(() => loader.close());
  const [{ datedItemPatch, tickPatch }, { newInitialEval, newCaseloadEval }, { todayISO }] = await Promise.all([
    loader.load('/src/components/evalChecklistDates.ts'),
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
  ]);

  for (const ev of [newInitialEval(), newCaseloadEval()]) {
    const starting = { ...ev, checklist: { ...ev.checklist, observation: true } };
    const consent = datedItemPatch(starting, 'consent', '2026-11-10');
    assert.equal(consent.consentDate, '2026-11-10');
    assert.deepEqual(consent.checklist, { ...starting.checklist, consent: true });
    assert.deepEqual(tickPatch({ ...starting, ...consent }, 'consent', true), consent);
    assert.deepEqual(tickPatch({ ...starting, ...consent }, 'consent', false), {
      consentDate: '',
      checklist: starting.checklist,
    });
    const report = tickPatch(starting, 'report', true);
    assert.equal(report.reportDate, todayISO());
    assert.deepEqual(report.checklist, { ...starting.checklist, report: true });
    assert.deepEqual(tickPatch(starting, 'testing', true), {
      checklist: { ...starting.checklist, testing: true },
    });
    assert.equal(starting.checklist.consent, false);
    assert.equal(starting.checklist.report, false);
  }
});
