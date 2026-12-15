// Sound position (initial / medial / final) on a logged goal: optional, counts as data, and reads with the level.
import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createTestLoader } from './viteLoader.mjs';

let loader, types, draft;

before(async () => {
  loader = await createTestLoader();
  [types, draft] = await Promise.all([loader.loadLib('types'), loader.loadLib('sessionDraft')]);
});

after(() => loader.close());

const row = (over = {}) => ({ goalId: 'g1', score: '', level: '', rating: '', support: '', ...over });

test('position options and the levels they apply to', () => {
  assert.deepEqual([...types.POSITION_OPTIONS], ['Initial', 'Medial', 'Final']);
  assert.ok(types.POSITION_LEVELS.includes('Word'));
  assert.ok(!types.POSITION_LEVELS.includes('Isolation'));
  assert.ok(!types.POSITION_LEVELS.includes('Conversation'));
});

test('level text joins level and position; either alone still reads', () => {
  assert.equal(types.levelText(row({ level: 'Word', position: 'Initial' })), 'Word · Initial');
  assert.equal(types.levelText(row({ level: 'Word' })), 'Word');
  assert.equal(types.levelText(row({ position: 'Final' })), 'Final');
  assert.equal(types.levelText(row()), '');
});

test('a position alone counts as goal data', () => {
  assert.equal(draft.hasData(row()), false);
  assert.equal(draft.hasData(row({ position: 'Medial' })), true);
});
