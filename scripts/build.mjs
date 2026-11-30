import { once } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { clearLine, cursorTo } from 'node:readline';
import { close, createIndex } from 'pagefind';
import { generateSite } from './generate.mjs';

const stderr = process.stderr;
const interactive = stderr.isTTY && !process.env.CI;
let progressVisible = false;

function showProgress(status, filename, log = true) {
  const message = filename ? `${status}  ${filename}` : status;
  if (!interactive) {
    if (log) stderr.write(`${message}\n`);
    return;
  }

  const width = stderr.columns || 80;
  const line = message.length > width ? `${message.slice(0, width - 1)}…` : message;
  cursorTo(stderr, 0);
  clearLine(stderr, 0);
  stderr.write(line);
  progressVisible = true;
}

function finishStep(message) {
  if (!interactive) stderr.write(`${message}\n`);
}

function finishProgress() {
  if (progressVisible) stderr.write('\n');
  progressVisible = false;
}

async function writeSearchIndex(dist) {
  const files = readdirSync(join(dist, 'conversations'), { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith('.html'));
  // Keep Japanese word segmentation independent of the UI language.
  const { index, errors } = await createIndex({ forceLanguage: 'ja' });
  if (errors.length) throw new Error(`Pagefind could not create the index: ${errors.join('; ')}`);

  let lastUpdate = -Infinity;
  if (!files.length) showProgress('Indexing HTML  0/0');
  for (const [offset, file] of files.entries()) {
    const current = offset + 1;
    const boundary = current === 1 || current === files.length;
    const now = performance.now();
    if (boundary || (interactive && now - lastUpdate >= 100)) {
      showProgress(`Indexing HTML  ${current}/${files.length}`);
      lastUpdate = now;
    }

    const sourcePath = `conversations/${file.name}`;
    const content = readFileSync(join(dist, sourcePath), 'utf8');
    const { errors } = await index.addHTMLFile({ sourcePath, content });
    if (errors.length) throw new Error(`Pagefind could not index ${sourcePath}: ${errors.join('; ')}`);
  }
  finishStep('Finished indexing HTML.');

  showProgress('Writing search index…');
  const result = await index.writeFiles({ outputPath: join(dist, 'pagefind') });
  if (result.errors.length) throw new Error(`Pagefind could not write the index: ${result.errors.join('; ')}`);
  finishStep('Finished writing search index.');
}

const project = process.cwd();
const destination = resolve(project, 'dist');
const lock = join(project, '.archive-build-lock');
try {
  mkdirSync(lock);
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  throw new Error('Build lock already exists. If all builds for this project have stopped, run rmdir .archive-build-lock and retry.');
}

let staging;
let preserveStaging = false;
function cleanup() {
  try {
    finishProgress();
    if (staging && !preserveStaging) rmSync(staging, { force: true, recursive: true });
  } finally {
    rmdirSync(lock);
  }
}

process.once('exit', cleanup);
process.on('SIGINT', () => process.exit(130));
process.on('SIGTERM', () => process.exit(143));
try {
  staging = mkdtempSync(join(project, '.archive-build-'));
  const dist = join(staging, 'dist');
  const stats = generateSite(join(project, 'archive'), dist, (current, total, filename) => {
    showProgress(`Converting JSON  ${current}/${total}`, filename, current === 1 || current === total);
  });
  finishStep('Finished converting JSON.');
  // Pagefind can leave a pending request if its subprocess exits before replying.
  const idle = new AbortController();
  const backendExited = once(process, 'beforeExit', { signal: idle.signal }).then(() => {
    throw new Error('Pagefind exited before finishing the search index.');
  });
  try {
    await Promise.race([writeSearchIndex(dist), backendExited]);
  } finally {
    idle.abort();
    await close();
  }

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

  finishProgress();
  console.log(`Exported ${stats.conversations} conversations from ${stats.batches} files across ${stats.pages} list pages.`);
  console.log(`Attachment filename map: ${stats.mappedPresent}/${stats.mapped} entries have a file.`);
  console.log(`Attachments: ${stats.copied} copied, ${stats.duplicates} duplicate references, ${stats.unresolved} unresolved references.`);
} finally {
  process.off('exit', cleanup);
  cleanup();
}
