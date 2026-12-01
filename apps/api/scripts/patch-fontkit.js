const fs = require('fs');
const path = require('path');

function findFontkitFiles(rootDir) {
  const candidates = [];
  const directDir = path.join(rootDir, 'node_modules', 'fontkit', 'dist');
  for (const file of ['module.mjs', 'main.cjs']) {
    const p = path.join(directDir, file);
    if (fs.existsSync(p)) candidates.push(p);
  }

  const pnpmDir = path.join(rootDir, 'node_modules', '.pnpm');
  if (fs.existsSync(pnpmDir)) {
    for (const entry of fs.readdirSync(pnpmDir)) {
      if (!entry.startsWith('fontkit@')) continue;
      for (const file of ['module.mjs', 'main.cjs']) {
        const p = path.join(pnpmDir, entry, 'node_modules', 'fontkit', 'dist', file);
        if (fs.existsSync(p)) candidates.push(p);
      }
    }
  }

  return [...new Set(candidates)];
}

function patchFile(filePath) {
  let content = fs.readFileSync(filePath, 'utf8');
  let changed = false;

  const applyTarget = '    applyAnchor(markRecord, baseAnchor, baseGlyphIndex) {';
  const applyGuard = '        if (!baseAnchor || !markRecord || !markRecord.markAnchor) return;';
  if (content.includes(applyTarget) && !content.includes(applyGuard)) {
    content = content.replace(applyTarget, `${applyTarget}\n${applyGuard}`);
    changed = true;
  }

  const getTarget = '    getAnchor(anchor) {';
  const getGuard = '        if (!anchor) return { x: 0, y: 0 };';
  if (content.includes(getTarget) && !content.includes(getGuard)) {
    content = content.replace(getTarget, `${getTarget}\n${getGuard}`);
    changed = true;
  }

  if (changed) {
    fs.writeFileSync(filePath, content, 'utf8');
    console.log(`[patch-fontkit] Patched ${filePath}`);
  }
}

const repoRoot = path.resolve(__dirname, '..', '..', '..');
const files = [
  ...findFontkitFiles(repoRoot),
  ...findFontkitFiles(path.resolve(__dirname, '..')),
];

for (const f of [...new Set(files)]) {
  patchFile(f);
}
