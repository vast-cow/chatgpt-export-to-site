import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { generateSite } from './generate.mjs';

const project = process.cwd();
const destination = resolve(project, 'dist');
const lock = join(project, '.archive-build-lock');
mkdirSync(lock);

let staging;
let preserveStaging = false;
try {
  staging = mkdtempSync(join(project, '.archive-build-'));
  const dist = join(staging, 'dist');
  const stats = generateSite(join(project, 'archive'), dist);
  const index = spawnSync('pagefind', ['--site', 'dist'], {
    cwd: staging,
    stdio: 'inherit',
    shell: process.platform === 'win32',
  });
  if (index.error) throw index.error;
  if (index.status !== 0) throw new Error(`Pagefind failed (${index.signal ?? index.status})`);

  const previous = join(staging, 'previous');
  if (existsSync(destination)) renameSync(destination, previous);
  try {
    renameSync(dist, destination);
  } catch (error) {
    if (existsSync(previous)) {
      preserveStaging = true;
      renameSync(previous, destination);
      preserveStaging = false;
    }
    throw error;
  }

  console.log(`Exported ${stats.conversations} conversations from ${stats.batches} files across ${stats.pages} list pages.`);
  console.log(`Attachment filename map: ${stats.mappedPresent}/${stats.mapped} entries have a file.`);
  console.log(`Attachments: ${stats.copied} copied, ${stats.duplicates} duplicate references, ${stats.unresolved} unresolved references.`);
} finally {
  if (staging && !preserveStaging) rmSync(staging, { force: true, recursive: true });
  rmdirSync(lock);
}
