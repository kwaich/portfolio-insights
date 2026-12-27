import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { hostProvidedDependencies } from '../vite.config.ts';

const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
const bundle = readFileSync('dist/addon.js', 'utf8');
const imports = [...bundle.matchAll(/\bfrom\s*["']([^"']+)["']|\bimport\s*(?:\(\s*)?["']([^"']+)["']/g)].map((m) => m[1] ?? m[2]);
if (imports.length === 0) {
  console.error('No external imports parsed from dist/addon.js');
  process.exit(1);
}
const allowed = new Set(hostProvidedDependencies);
const unexpected = [...new Set(imports.filter((id) => !allowed.has(id)))];
if (unexpected.length > 0) {
  console.error('Unexpected external imports in dist/addon.js:', unexpected);
  process.exit(1);
}

const zipPath = `dist/${pkg.name}-${pkg.version}.zip`;
const entries = execFileSync('zipinfo', ['-1', zipPath], { encoding: 'utf8' }).trim().split('\n').filter(Boolean);
for (const required of ['manifest.json', 'dist/addon.js', 'README.md']) {
  if (!entries.includes(required)) {
    console.error(`Missing ${required} in ${zipPath}:`, entries);
    process.exit(1);
  }
}
if (entries.some((e) => e.endsWith('.zip'))) {
  console.error(`Nested zip found in ${zipPath}:`, entries);
  process.exit(1);
}
if (existsSync('.git') && existsSync('assets')) {
  const status = execFileSync('git', ['status', '--porcelain', '--untracked-files=normal', '--', 'assets'], { encoding: 'utf8' }).trim();
  if (status) {
    console.error('Unexpected untracked assets/ directory left behind by pnpm bundle:\n' + status);
    process.exit(1);
  }
}
console.log(`Verified ${zipPath} (${[...new Set(imports)].length} host-provided external imports, ${entries.length} zip entries).`);
