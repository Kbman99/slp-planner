// Run desktop typecheck and tests, then bump the version, commit, tag and push: GitHub Actions
// then runs server and desktop checks, builds the Windows and Mac installers, publishes the
// release, and installed apps update themselves.
//   npm run release            → patch (1.0.0 → 1.0.1)
//   npm run release -- minor   → 1.1.0
import { execSync } from 'node:child_process';

const bump = process.argv[2] ?? 'patch';
const run = (cmd) => execSync(cmd, { stdio: 'inherit' });
if (execSync('git status --porcelain').toString().trim()) {
  console.error('Commit or stash your changes first.');
  process.exit(1);
}
run('npm run typecheck');
run('npm test');
run(`npm version ${bump} -m "Release %s"`);
run('git push --follow-tags');
