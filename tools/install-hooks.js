'use strict';
// Puts tools/hooks/pre-commit into .git/hooks/ (architecture-v3, 13.5). It refuses to replace a different hook that
// is already there. Hooks are not stored in the repo, so the push routine (13.3) is the guard that always applies.
// This is a tool for Claude. The app never loads it.
const fs = require('node:fs');
const path = require('node:path');

/** Installs the hook. Returns { ok, message }. `repoRoot` is the folder that holds `.git`. */
function install(repoRoot) {
  const src = path.join(repoRoot, 'tools', 'hooks', 'pre-commit');
  const gitDir = path.join(repoRoot, '.git');
  const dstDir = path.join(gitDir, 'hooks');
  const dst = path.join(dstDir, 'pre-commit');
  if (!fs.existsSync(src)) return { ok: false, message: 'The hook file tools/hooks/pre-commit was not found.' };
  if (!fs.existsSync(gitDir)) return { ok: false, message: 'There is no .git folder here. Run git init first.' };
  fs.mkdirSync(dstDir, { recursive: true });
  const wanted = fs.readFileSync(src);
  if (fs.existsSync(dst)) {
    if (fs.readFileSync(dst).equals(wanted)) return { ok: true, message: 'The pre-commit hook is already in place.' };
    return { ok: false, message: 'A different pre-commit hook is already in place. Nothing was changed. Look at it first.' };
  }
  fs.writeFileSync(dst, wanted, { mode: 0o755 });
  return { ok: true, message: 'The pre-commit hook is now in place.' };
}

if (require.main === module) {
  const r = install(path.resolve(__dirname, '..'));
  console.log(r.message);
  process.exit(r.ok ? 0 : 1);
}

module.exports = { install };
