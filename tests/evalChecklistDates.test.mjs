import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

const require = createRequire(import.meta.url);
const React = require('react');
const { renderToStaticMarkup } = require('react-dom/server');

let loader, syncMod, defaults, dates, undoMod, initialEvalsMod, caseloadEvalsMod, paperworkMod, dataTableMod, dialogMod, navMod;

before(async () => {
  loader = await createTestLoader({ react: true });
  [
    syncMod,
    defaults,
    dates,
    undoMod,
    initialEvalsMod,
    caseloadEvalsMod,
    paperworkMod,
    dataTableMod,
    dialogMod,
    navMod,
  ] = await Promise.all([
    loader.load('/src/components/evalChecklistDates.ts'),
    loader.loadLib('defaults'),
    loader.loadLib('dates'),
    loader.loadLib('undo'),
    loader.load('/src/pages/InitialEvals.tsx'),
    loader.load('/src/pages/CaseloadEvals.tsx'),
    loader.load('/src/components/Paperwork.tsx'),
    loader.load('/src/components/DataTable.tsx'),
    loader.load('/src/components/Dialog.tsx'),
    loader.load('/src/lib/nav.tsx'),
  ]);
});

after(() => loader?.close());

function colByKey(columns, key) {
  const col = columns.find((c) => c.key === key);
  assert.ok(col, `expected column ${key}`);
  return col;
}

function findElements(node, predicate, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const child of node) findElements(child, predicate, out);
    return out;
  }
  if (React.isValidElement(node)) {
    if (predicate(node)) out.push(node);
    findElements(node.props?.children, predicate, out);
  }
  return out;
}

function renderTable(props) {
  const { DataTable } = dataTableMod;
  const { DialogProvider } = dialogMod;
  const { NavCtx } = navMod;
  return renderToStaticMarkup(
    React.createElement(
      NavCtx.Provider,
      { value: { page: 'initialEvals', params: {}, go: () => {} } },
      React.createElement(DialogProvider, null, React.createElement(DataTable, props)),
    ),
  );
}

test('initial and caseload eval checklist dates stay in sync without changing other items', () => {
  const { datedItemPatch, tickPatch } = syncMod;
  const { newInitialEval, newCaseloadEval } = defaults;
  const { todayISO } = dates;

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

test('InitialEvals table columns sync consent and report dates, preserve legacy values, and support undo', () => {
  const iso = '2026-12-10';
  const data = defaults.emptyData();
  const columns = initialEvalsMod.buildInitialEvalColumns({
    settings: data.settings,
    iso,
    studentIds: new Set(),
    onOpen: () => {},
    onOpenStudent: () => {},
    onAddToCaseload: () => {},
    onPatch: () => {},
  });

  const consentDateCol = colByKey(columns, 'consentDate');
  const consentCol = colByKey(columns, 'cl_consent');
  const reportCol = colByKey(columns, 'cl_report');
  const testingCol = colByKey(columns, 'cl_testing');
  const readyCol = colByKey(columns, 'ready');

  // Fresh row with missing reportDate (undefined) and blank consentDate.
  const fresh = { ...defaults.newInitialEval(), id: 'ie-1', firstName: 'Avery', lastName: 'Brooks' };
  assert.equal(fresh.reportDate, undefined);
  assert.equal(consentCol.get(fresh), false);
  assert.equal(reportCol.get(fresh), false);

  const consentOn = consentCol.set(true, fresh);
  assert.equal(consentOn.consentDate, iso);
  assert.equal(consentOn.checklist.consent, true);

  const reportOn = reportCol.set(true, fresh);
  assert.equal(reportOn.reportDate, iso);
  assert.equal(reportOn.checklist.report, true);
  assert.equal(reportOn.checklist.consent, false);

  const reportOff = reportCol.set(false, { ...fresh, ...reportOn });
  assert.equal(reportOff.reportDate, '');
  assert.equal(reportOff.checklist.report, false);

  // Consent date column drives checklist.consent both ways.
  const datedConsent = consentDateCol.set('2026-11-04', fresh);
  assert.equal(datedConsent.consentDate, '2026-11-04');
  assert.equal(datedConsent.checklist.consent, true);
  const clearedConsent = consentDateCol.set('', { ...fresh, ...datedConsent });
  assert.equal(clearedConsent.consentDate, '');
  assert.equal(clearedConsent.checklist.consent, false);

  // Legacy raw values: existing dates with unticked flags are preserved until edited.
  const legacy = {
    ...defaults.newInitialEval(),
    id: 'ie-legacy',
    firstName: 'Jordan',
    lastName: 'Ellis',
    consentDate: '2026-10-05',
    reportDate: '2026-10-22',
  };
  assert.equal(consentCol.get(legacy), false);
  assert.equal(reportCol.get(legacy), false);

  // Unrelated checklist edits leave legacy consent/report dates and flags untouched.
  const testingPatch = testingCol.set(true, legacy);
  assert.deepEqual(testingPatch, { checklist: { ...legacy.checklist, testing: true } });
  assert.equal('consentDate' in testingPatch, false);
  assert.equal('reportDate' in testingPatch, false);
  assert.equal(readyCol.set, undefined);

  // Ticking consent or report ON preserves existing date rather than overwriting with today.
  assert.deepEqual(consentCol.set(true, legacy), {
    consentDate: '2026-10-05',
    checklist: { ...legacy.checklist, consent: true },
  });
  assert.deepEqual(reportCol.set(true, legacy), {
    reportDate: '2026-10-22',
    checklist: { ...legacy.checklist, report: true },
  });

  // Undo restores exact prior row (including reportDate: undefined) without clobbering unrelated edits.
  const before = { ...data, initialEvals: [fresh, legacy] };
  const after = {
    ...before,
    initialEvals: before.initialEvals.map((r) => (r.id === fresh.id ? { ...r, ...reportOn } : r)),
  };
  const withOtherEdit = {
    ...after,
    initialEvals: after.initialEvals.map((r) => (r.id === legacy.id ? { ...r, notes: 'kept' } : r)),
  };
  const undone = undoMod.applyUndo(withOtherEdit, before, after, ['initialEvals']);
  assert.equal(undone.initialEvals[0].reportDate, undefined);
  assert.equal(undone.initialEvals[0].checklist.report, false);
  assert.equal(undone.initialEvals[1].notes, 'kept');

  // Rendered table smoke check with legacy ticked-without-date row.
  const legacyTickedNoDate = {
    ...fresh,
    id: 'ie-nodate',
    checklist: { ...fresh.checklist, consent: true, report: true },
  };
  const html = renderTable({
    rows: [legacyTickedNoDate],
    columns,
    onPatch: () => {},
  });
  assert.match(html, /Avery Brooks/);
  assert.match(html, /Consent received/);
  assert.match(html, /Write report/);
});

test('CaseloadEvals table columns sync consent and report dates, preserve legacy values, and support undo', () => {
  const iso = '2026-12-10';
  const student = { ...defaults.newStudent(), id: 's-1', firstName: 'Sam', lastName: 'Rivera' };
  const data = { ...defaults.emptyData(), students: [student] };
  const columns = caseloadEvalsMod.buildCaseloadEvalColumns({
    data,
    iso,
    onEdit: () => {},
  });

  const consentDateCol = colByKey(columns, 'consentDate');
  const consentCol = colByKey(columns, 'cl_consent');
  const reportCol = colByKey(columns, 'cl_report');
  const testingCol = colByKey(columns, 'cl_testing');
  const readyCol = colByKey(columns, 'ready');

  const fresh = { ...defaults.newCaseloadEval(), id: 'ce-1', studentId: student.id };
  assert.equal(fresh.reportDate, undefined);
  assert.equal(consentCol.get(fresh), false);
  assert.equal(reportCol.get(fresh), false);

  const consentOn = consentCol.set(true, fresh);
  assert.equal(consentOn.consentDate, iso);
  assert.equal(consentOn.checklist.consent, true);

  const reportOn = reportCol.set(true, fresh);
  assert.equal(reportOn.reportDate, iso);
  assert.equal(reportOn.checklist.report, true);

  const reportOff = reportCol.set(false, { ...fresh, ...reportOn });
  assert.equal(reportOff.reportDate, '');
  assert.equal(reportOff.checklist.report, false);

  const datedConsent = consentDateCol.set('2026-11-08', fresh);
  assert.equal(datedConsent.consentDate, '2026-11-08');
  assert.equal(datedConsent.checklist.consent, true);
  assert.deepEqual(consentDateCol.set('', { ...fresh, ...datedConsent }), {
    consentDate: '',
    checklist: { ...fresh.checklist, consent: false },
  });

  // Legacy row with existing dates and unticked flags.
  const legacy = {
    ...defaults.newCaseloadEval(),
    id: 'ce-legacy',
    studentId: student.id,
    consentDate: '2026-10-03',
    reportDate: '2026-10-19',
  };
  assert.equal(consentCol.get(legacy), false);
  assert.equal(reportCol.get(legacy), false);
  assert.deepEqual(testingCol.set(true, legacy), { checklist: { ...legacy.checklist, testing: true } });
  assert.equal(readyCol.set, undefined);
  assert.deepEqual(consentCol.set(true, legacy), {
    consentDate: '2026-10-03',
    checklist: { ...legacy.checklist, consent: true },
  });
  assert.deepEqual(reportCol.set(true, legacy), {
    reportDate: '2026-10-19',
    checklist: { ...legacy.checklist, report: true },
  });

  // Undo reverses report tick patch back to reportDate: undefined.
  const before = { ...data, caseloadEvals: [fresh, legacy] };
  const after = {
    ...before,
    caseloadEvals: before.caseloadEvals.map((r) => (r.id === fresh.id ? { ...r, ...reportOn } : r)),
  };
  const undone = undoMod.applyUndo(after, before, after, ['caseloadEvals']);
  assert.equal(undone.caseloadEvals[0].reportDate, undefined);
  assert.equal(undone.caseloadEvals[0].checklist.report, false);

  const html = renderTable({
    rows: [fresh],
    columns,
    onPatch: () => {},
  });
  assert.match(html, /Sam Rivera/);
  assert.match(html, /Write report/);
});

test('Snapshot Paperwork card re-eval controls sync consent and report dates, preserve legacy values, and support undo', () => {
  const data = defaults.emptyData();
  const today = dates.todayISO();

  const inspectDetail = (ev) => {
    const patches = [];
    const tree = paperworkMod.ReEvalPaperworkDetail({
      ev,
      lists: data.settings.lists,
      onPatch: (p) => patches.push(p),
      onDelete: () => {},
    });
    const fieldByLabel = (label) => {
      const fields = findElements(tree, (el) => el.props?.label === label);
      assert.equal(fields.length, 1, `expected single field "${label}"`);
      return fields[0];
    };
    const chipByText = (text) => {
      const chips = findElements(tree, (el) => typeof el.props?.on === 'boolean' && el.props?.children === text);
      assert.equal(chips.length, 1, `expected single chip "${text}"`);
      return chips[0];
    };
    const consentInput = findElements(fieldByLabel('Consent received'), (el) => el.type === 'input')[0];
    assert.ok(consentInput, 'expected consent date input');
    return { patches, consentInput, chipByText };
  };

  // Fresh re-eval with missing reportDate (undefined) and blank consentDate.
  const fresh = { ...defaults.newCaseloadEval(), id: 'pw-1', studentId: 's-1' };
  {
    const { patches, consentInput, chipByText } = inspectDetail(fresh);
    assert.equal(chipByText('Consent received').props.on, false);
    assert.equal(chipByText('Write report').props.on, false);

    chipByText('Consent received').props.onClick();
    assert.deepEqual(patches.at(-1), {
      consentDate: today,
      checklist: { ...fresh.checklist, consent: true },
    });

    chipByText('Write report').props.onClick();
    assert.deepEqual(patches.at(-1), {
      reportDate: today,
      checklist: { ...fresh.checklist, report: true },
    });

    consentInput.props.onChange({ target: { value: '2026-11-12' } });
    assert.deepEqual(patches.at(-1), {
      consentDate: '2026-11-12',
      checklist: { ...fresh.checklist, consent: true },
    });
  }

  // Legacy re-eval with existing dates and unticked flags: raw flags stay false until edited, and ticking keeps dates.
  const legacy = {
    ...defaults.newCaseloadEval(),
    id: 'pw-legacy',
    studentId: 's-1',
    consentDate: '2026-10-02',
    reportDate: '2026-10-18',
  };
  {
    const { patches, chipByText } = inspectDetail(legacy);
    assert.equal(chipByText('Consent received').props.on, false);
    assert.equal(chipByText('Write report').props.on, false);

    chipByText('Complete testing').props.onClick();
    assert.deepEqual(patches.at(-1), {
      checklist: { ...legacy.checklist, testing: true },
    });

    chipByText('Consent received').props.onClick();
    assert.deepEqual(patches.at(-1), {
      consentDate: '2026-10-02',
      checklist: { ...legacy.checklist, consent: true },
    });

    chipByText('Write report').props.onClick();
    assert.deepEqual(patches.at(-1), {
      reportDate: '2026-10-18',
      checklist: { ...legacy.checklist, report: true },
    });
  }

  // Unticking consent or report clears its date; clearing consent date unticks consent.
  const ticked = {
    ...legacy,
    checklist: { ...legacy.checklist, consent: true, report: true },
  };
  {
    const { patches, consentInput, chipByText } = inspectDetail(ticked);
    chipByText('Consent received').props.onClick();
    assert.deepEqual(patches.at(-1), {
      consentDate: '',
      checklist: { ...ticked.checklist, consent: false },
    });

    chipByText('Write report').props.onClick();
    assert.deepEqual(patches.at(-1), {
      reportDate: '',
      checklist: { ...ticked.checklist, report: false },
    });

    consentInput.props.onChange({ target: { value: '' } });
    assert.deepEqual(patches.at(-1), {
      consentDate: '',
      checklist: { ...ticked.checklist, consent: false },
    });
  }

  // Undo reverses a Paperwork report-tick patch back to reportDate: undefined.
  const { patches, chipByText } = inspectDetail(fresh);
  chipByText('Write report').props.onClick();
  const patch = patches[0];
  const before = { ...data, caseloadEvals: [fresh] };
  const after = { ...before, caseloadEvals: [{ ...fresh, ...patch }] };
  const undone = undoMod.applyUndo(after, before, after, ['caseloadEvals']);
  assert.equal(undone.caseloadEvals[0].reportDate, undefined);
  assert.equal(undone.caseloadEvals[0].checklist.report, false);

  // Rendered markup smoke check.
  const html = renderToStaticMarkup(
    React.createElement(paperworkMod.ReEvalPaperworkDetail, {
      ev: fresh,
      lists: data.settings.lists,
      onPatch: () => {},
      onDelete: () => {},
    }),
  );
  assert.match(html, /Consent received/);
  assert.match(html, /Write report/);
});
