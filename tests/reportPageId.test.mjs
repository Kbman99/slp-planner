// Bug/feedback report page IDs must normalize to canonical page_view keys and pass server validation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, test } from 'node:test';
import { validateReport } from '../server/src/validate.ts';
import { createTestLoader } from './viteLoader.mjs';

function readNavPageIds() {
  const source = readFileSync(new URL('../src/lib/nav.tsx', import.meta.url), 'utf8');
  const block = /export type PageId =([\s\S]*?);/.exec(source)?.[1];
  assert.ok(block, 'could not locate PageId union in src/lib/nav.tsx');
  const ids = [...block.matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.ok(ids.length > 0, 'PageId union is empty');
  return ids;
}

const APP = { version: '1.5.0', platform: 'win' };
const toWire = (payload) => JSON.parse(JSON.stringify({ v: 1, ...payload, app: APP }));

let loader;
let telemetry;
let feedback;

before(async () => {
  loader = await createTestLoader();
  [telemetry, feedback] = await Promise.all([
    loader.loadLib('telemetry'),
    loader.load('/src/components/Feedback.tsx'),
  ]);
});

after(async () => {
  await loader?.close();
});

test('bug and feedback payloads for every PageId pass actual server validateReport', () => {
  const pageIds = readNavPageIds();
  const baseDraft = {
    title: 'Synthetic report title',
    message: 'Synthetic report body',
    expected: '',
    steps: '',
    category: 'idea',
    rating: 4,
    contact: '',
    withDiag: false,
    diag: null,
  };

  for (const page of pageIds) {
    const expectedPage = telemetry.telemetryPageId(page);

    const bugPayload = feedback.buildReportPayload({ ...baseDraft, kind: 'bug', page });
    assert.equal(bugPayload.page, expectedPage, `bug payload page for ${page}`);
    const bugResult = validateReport(toWire(bugPayload));
    assert.ok(bugResult.ok, `server rejected bug payload for ${page}: ${bugResult.ok ? '' : bugResult.error}`);
    assert.equal(bugResult.value.page, expectedPage);

    const fbPayload = feedback.buildReportPayload({ ...baseDraft, kind: 'feedback', page });
    assert.equal(fbPayload.page, expectedPage, `feedback payload page for ${page}`);
    const fbResult = validateReport(toWire(fbPayload));
    assert.ok(fbResult.ok, `server rejected feedback payload for ${page}: ${fbResult.ok ? '' : fbResult.error}`);
    assert.equal(fbResult.value.page, expectedPage);
  }
});
