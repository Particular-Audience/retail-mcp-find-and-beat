import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
function javascriptFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return javascriptFiles(path);
    return entry.isFile() && /\.(?:mjs|cjs|js)$/.test(entry.name) ? [path] : [];
  });
}

const files = ['src', 'test', 'public', 'scripts'].flatMap(name => javascriptFiles(join(root, name))).sort();
for (const file of files) {
  try {
    execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' });
  } catch (error) {
    console.error(`Syntax check failed: ${relative(root, file)}`);
    if (error.stderr) process.stderr.write(error.stderr);
    process.exit(1);
  }
}
console.log(`Syntax checked ${files.length} JavaScript files.`);
