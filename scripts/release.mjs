// npm run release -- [patch|minor|major]
//   Check, bump the version, push main, then start the one GitHub Actions run that builds and publishes.
// npm run release -- --from-head
//   Release the version already in package.json from the pushed main (after a failed release, with or
//   without a fix commit on top).
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

function exec(file, args) {
  return execFileSync(file, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim();
}

export function release(args, {
  git = (...args) => exec('git', args),
  gh = (...args) => exec('gh', args),
  watch = (...args) => execFileSync('gh', args, { stdio: 'inherit' }),
  npm = (...args) => execFileSync(process.execPath, [process.env.npm_execpath, ...args], { stdio: 'inherit' }),
  manifest = () => JSON.parse(readFileSync('package.json', 'utf8')),
  log = console.log,
} = {}) {
  const [mode = 'patch'] = args;
  if (args.length > 1 || !['patch', 'minor', 'major', '--from-head'].includes(mode)) {
    throw new Error('Expected patch, minor, major or --from-head');
  }
  const fromHead = mode === '--from-head';
  function cleanMain() {
    if (git('branch', '--show-current') !== 'main') throw new Error('Switch to main first.');
    if (git('status', '--porcelain')) throw new Error('Commit or stash your changes first.');
    return git('rev-parse', 'HEAD');
  }

  const initial = cleanMain();
  const { owner, repo: project } = manifest().build.publish[0];
  const repo = `${owner}/${project}`;
  const origin = git('remote', 'get-url', '--push', '--all', 'origin')
    .replace(/^(https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)/i, '').replace(/\.git$/, '');
  if (origin.toLowerCase() !== repo.toLowerCase()) throw new Error(`Unexpected origin for ${repo}`);
  const remoteMain = () => git('ls-remote', 'origin', 'refs/heads/main').split(/\s/)[0];

  if (!fromHead) {
    // Find out now, not after the version commit, that the push would be rejected.
    git('fetch', 'origin', 'main');
    if (git('rev-list', '--count', 'HEAD..FETCH_HEAD') !== '0') throw new Error('Pull the latest main first.');
    npm('run', 'typecheck');
    npm('test');
    if (cleanMain() !== initial) throw new Error('HEAD changed during tests');
    npm('version', mode, '--no-git-tag-version');
  }
  const { version } = manifest();
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Invalid release version');
  if (!fromHead) {
    git('commit', '-m', `Release v${version}`, '--', 'package.json', 'package-lock.json');
    git('push', '--no-follow-tags', 'origin', 'main');
  }

  const sha = cleanMain();
  if (remoteMain() !== sha) throw new Error('HEAD is not the pushed main. Push or pull first.');
  if (fromHead) {
    const releases = JSON.parse(gh('release', 'list', '--repo', repo, '--limit', '100', '--json', 'tagName,isDraft'));
    if (releases.some((r) => r.tagName === `v${version}` && !r.isDraft)) {
      throw new Error(`v${version} is already published. Use npm run release to bump the version.`);
    }
  }

  const output = gh('workflow', 'run', 'build.yml', '--ref', 'main', '-f', 'publish=true', '--repo', repo);
  const id = output.match(/\/actions\/runs\/(\d+)/)?.[1];
  if (!id) {
    // Don't dispatch again: the run exists, only its link is unknown.
    throw new Error(`The release was started, but gh did not return its link. Follow it at https://github.com/${repo}/actions/workflows/build.yml`);
  }
  log(`Releasing v${version}: https://github.com/${repo}/actions/runs/${id}
If a job fails for no good reason:  gh run rerun ${id} --failed
If the code needs a fix:            commit and push it, then npm run release -- --from-head`);
  if (gh('run', 'view', id, '--repo', repo, '--json', 'headSha', '--jq', '.headSha') !== sha) {
    gh('run', 'cancel', id, '--repo', repo);
    throw new Error('main moved before the release started, so it was cancelled. Pull, then use --from-head.');
  }
  try {
    watch('run', 'watch', id, '--repo', repo, '--exit-status', '--compact');
  } catch {
    throw new Error(`v${version} is not confirmed as published. The run failed or watching it was interrupted.
See what happened:  gh run view ${id}
Retry a flaky job:  gh run rerun ${id} --failed`);
  }
  log(`v${version} is published.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    release(process.argv.slice(2));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
