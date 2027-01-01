// Publishes the static production build in dist/ to the `gh-pages` branch,
// which serves the public site on GitHub Pages. The working tree, index and
// current branch are left untouched — the commit is assembled from dist/
// using a temporary Git index.
//
// Usage: npm run deploy   (builds, then runs this script)
//        node scripts/publish-pages.mjs   (after `npm run build`)
//
// Requires Git and push access to `origin` (e.g. GitHub CLI credential helper
// configured with `gh auth setup-git`).

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dist = path.join(root, 'dist');
const gitDir = path.join(root, '.git');
const git = 'git';

function fail(msg) {
  console.error(`\n[publish-pages] ${msg}`);
  process.exit(1);
}

function run(args, { env = process.env, cwd = root, quiet = false } = {}) {
  try {
    const out = execFileSync(git, args, {
      cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
    });
    return String(out).trim();
  } catch (err) {
    if (quiet) return '';
    const detail = (err.stderr || err.stdout || err.message || '').toString().trim();
    fail(`git ${args.join(' ')} failed${detail ? `:\n${detail}` : ''}`);
  }
}

if (!fs.existsSync(gitDir)) fail('This folder is not a Git repository (missing .git).');
if (!fs.existsSync(path.join(dist, 'index.html'))) fail('dist/index.html not found — run "npm run build" first.');
if (!fs.existsSync(path.join(dist, '.nojekyll'))) fs.writeFileSync(path.join(dist, '.nojekyll'), '');

let originUrl = run(['remote', 'get-url', 'origin'], { quiet: true });
if (!originUrl) fail('No "origin" remote configured. Run: git remote add origin https://github.com/<user>/<repo>.git');
originUrl = originUrl.replace(/\/\/[^/@]+@/, '//'); // never print credentials
const currentBranch = run(['rev-parse', '--abbrev-ref', 'HEAD'], { quiet: true }) || 'main';

// Build a tree object containing exactly the files in dist/ at its root.
const tmpIndex = path.join(os.tmpdir(), `kg-pages-index-${process.pid}-${Date.now()}`);
const stagingEnv = {
  ...process.env,
  GIT_DIR: gitDir,
  GIT_WORK_TREE: dist,
  GIT_INDEX_FILE: tmpIndex,
};
let tree;
let commit;
try {
  run(['add', '-A', '-f', '--', '.'], { env: stagingEnv, cwd: dist });
  const count = run(['ls-files', '--cached'], { env: stagingEnv, cwd: dist }).split(/\r?\n/).filter(Boolean).length;
  if (count === 0) fail('dist/ is empty — nothing to publish.');
  tree = run(['write-tree'], { env: stagingEnv, cwd: dist });
  const date = new Date().toISOString().slice(0, 10);
  commit = run(['commit-tree', tree, '-m', `Deploy KINGGRAY DRIVE ${date}`], { env: stagingEnv, cwd: dist });
} finally {
  try { fs.rmSync(tmpIndex, { force: true }); } catch { /* ignore */ }
}

console.log(`[publish-pages] Publishing dist/ (${commit.slice(0, 8)} from ${currentBranch}) to gh-pages on ${originUrl}`);
try {
  // Never hang on an interactive credential prompt: fail with a clear message.
  const pushEnv = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never' };
  execFileSync(git, ['push', '--force', 'origin', `${commit}:refs/heads/gh-pages`], { cwd: root, stdio: 'inherit', env: pushEnv });
} catch {
  fail('git push failed. Check that you are signed in to GitHub (e.g. "gh auth setup-git") and have push access.');
}

let site = originUrl;
const m = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?$/.exec(originUrl);
if (m) site = `https://${m[1].toLowerCase()}.github.io/${m[2]}/`;
console.log(`[publish-pages] Done. GitHub Pages (gh-pages branch, root) will serve: ${site}`);
if (site) console.log('[publish-pages] First-time setup: enable Pages for the gh-pages branch in the repository settings.');
