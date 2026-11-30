import { createHash, hash } from 'node:crypto';
import { cpSync, lstatSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

export const cacheFilename = '.pagefind-cache.json';

function addFile(digest, root, path) {
  // The JSON string and fixed-length file digest delimit each entry.
  digest.update(JSON.stringify(path)).update(hash('sha256', readFileSync(join(root, path)), 'buffer'));
}

export function hashSearchInput(dist, settings) {
  const digest = createHash('sha256').update(JSON.stringify(settings));
  const filenames = readdirSync(join(dist, 'conversations')).filter((name) => name.endsWith('.html'));
  for (const name of filenames.sort()) addFile(digest, dist, `conversations/${name}`);
  return digest.digest('hex');
}

export function hashSearchIndex(index) {
  const digest = createHash('sha256');

  function addDirectory(prefix) {
    const entries = readdirSync(join(index, prefix), { withFileTypes: true });
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    for (const name of [...byName.keys()].sort()) {
      const path = `${prefix}${name}`;
      const entry = byName.get(name);
      if (entry.isDirectory()) {
        digest.update(JSON.stringify(`${path}/`));
        addDirectory(`${path}/`);
      } else if (entry.isFile()) {
        addFile(digest, index, path);
      } else {
        throw new Error(`Unexpected file type in Pagefind index: ${path}`);
      }
    }
  }

  if (!lstatSync(index).isDirectory()) throw new Error('Expected a Pagefind index directory.');
  addDirectory('');
  return digest.digest('hex');
}

export function reuseSearchIndex(previous, index, inputHash) {
  try {
    const cache = JSON.parse(readFileSync(join(previous, cacheFilename), 'utf8'));
    if (cache?.inputHash !== inputHash || !/^[0-9a-f]{64}$/.test(cache.indexHash)) return;

    cpSync(join(previous, 'pagefind'), index, { recursive: true });
    if (hashSearchIndex(index) === cache.indexHash) return cache.indexHash;
  } catch {
    // A missing or unreadable cache or index is a cache miss.
  }
  rmSync(index, { force: true, recursive: true });
}
