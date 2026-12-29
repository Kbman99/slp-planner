import test from 'node:test';
import assert from 'node:assert/strict';
import { release } from '../scripts/release.mjs';

const sha = 'a'.repeat(40);

function mock(overrides = {}) {
  const commands = [];
  const logs = [];
  let version = '1.2.3';
  const deps = {
    log: (text) => logs.push(text),
    manifest: () => ({ version, build: { publish: [{ owner: 'owner', repo: 'app' }] } }),
    npm(...args) {
      commands.push(`npm ${args.join(' ')}`);
      if (args[0] === overrides.npmFails) throw new Error('npm failed');
      if (args[0] === 'version') version = '1.2.4';
    },
    git(...args) {
      commands.push(`git ${args.join(' ')}`);
      return {
        branch: 'main', status: '', remote: 'git@github.com:owner/app.git', 'rev-parse': sha,
        'rev-list': '0', 'ls-remote': `${sha}\trefs/heads/main`, ...overrides,
      }[args[0]] ?? '';
    },
    gh(...args) {
      commands.push(`gh ${args.join(' ')}`);
      if (args[0] === 'release') return JSON.stringify(overrides.releases ?? []);
      if (args[0] === 'workflow') return overrides.dispatched ?? 'https://github.com/owner/app/actions/runs/42';
      return args[1] === 'view' ? overrides.runSha ?? sha : '';
    },
    watch(...args) {
      commands.push(`gh ${args.join(' ')}`);
      if (overrides.runFails) throw new Error('exit 1');
    },
  };
  return { deps, commands, logs };
}
const dispatch = 'gh workflow run build.yml --ref main -f publish=true --repo owner/app';
const watched = 'gh run watch 42 --repo owner/app --exit-status --compact';
const changes = (commands) => commands.filter((c) => /^(npm|git (commit|push|tag)|gh (workflow|run (watch|cancel)))/.test(c));

test('a release checks, bumps, pushes main without a tag, then dispatches and watches one run', () => {
  const { deps, commands, logs } = mock();
  release([], deps);
  assert.deepEqual(changes(commands), [
    'npm run typecheck', 'npm test', 'npm version patch --no-git-tag-version',
    'git commit -m Release v1.2.4 -- package.json package-lock.json',
    'git push --no-follow-tags origin main', dispatch, watched,
  ]);
  assert.match(logs[0], /gh run rerun 42 --failed/);
});

test('--from-head releases the current version from any pushed commit, replacing an unpublished draft', () => {
  const { deps, commands } = mock({ releases: [{ tagName: 'v1.2.3', isDraft: true }, { tagName: 'v1.2.2', isDraft: false }] });
  release(['--from-head'], deps);
  assert.deepEqual(changes(commands), [dispatch, watched]);
});

test('nothing is changed or dispatched from an unsafe state', () => {
  const unsafe = [{ branch: 'feature' }, { status: '?? dirty' }, { remote: 'https://github.com/fork/app' }];
  for (const [args, states] of [
    [[], [...unsafe, { 'rev-list': '1' }]],
    [['--from-head'], [...unsafe, { 'ls-remote': 'old\trefs/heads/main' }, { releases: [{ tagName: 'v1.2.3', isDraft: false }] }]],
    [['invalid'], [{}]],
    [['patch', 'extra'], [{}]],
  ]) {
    for (const state of states) {
      const { deps, commands } = mock(state);
      assert.throws(() => release(args, deps));
      assert.deepEqual(changes(commands), [], JSON.stringify(state));
    }
  }
});

test('failed local tests stop before the version changes', () => {
  const { deps, commands } = mock({ npmFails: 'test' });
  assert.throws(() => release([], deps), /npm failed/);
  assert.deepEqual(changes(commands), ['npm run typecheck', 'npm test']);
});

test('a run on another commit is cancelled, and a failed or unknown run is never called published', () => {
  const moved = mock({ runSha: 'other' });
  assert.throws(() => release(['--from-head'], moved.deps), /main moved/);
  assert.deepEqual(changes(moved.commands), [dispatch, 'gh run cancel 42 --repo owner/app']);

  const failed = mock({ runFails: true });
  assert.throws(() => release(['--from-head'], failed.deps), /gh run rerun 42 --failed/);
  assert.ok(!failed.logs.some((l) => /is published/.test(l)));

  assert.throws(() => release(['--from-head'], mock({ dispatched: '' }).deps), /actions\/workflows\/build\.yml/);
});
