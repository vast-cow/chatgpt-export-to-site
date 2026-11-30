import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

test('cleans up and preserves the previous site when Pagefind stops replying', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'chatgpt-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'archive'));
  mkdirSync(join(root, 'dist'));
  writeFileSync(join(root, 'archive/conversations-000.json'), '[{"id":"first"}]');
  const previous = join(root, 'dist/previous.html');
  writeFileSync(previous, 'Previous build');

  // Simulate a service exit that leaves the write request pending without any active handles.
  const mock = 'data:text/javascript,' + encodeURIComponent(`
    export async function createIndex() {
      return { errors: [], index: {
        async addHTMLFile() { return { errors: [] }; },
        writeFiles() { return new Promise(() => {}); },
      } };
    }
    export async function close() {}
  `);
  const loader = 'data:text/javascript,' + encodeURIComponent(`
    export function resolve(specifier, context, nextResolve) {
      if (specifier === 'pagefind') return { url: ${JSON.stringify(mock)}, shortCircuit: true };
      return nextResolve(specifier, context);
    }
  `);
  const preload = 'data:text/javascript,' + encodeURIComponent(`
    import { register } from 'node:module';
    register(${JSON.stringify(loader)});
  `);
  const build = fileURLToPath(new URL('../scripts/build.mjs', import.meta.url));
  const result = spawnSync(process.execPath, ['--import', preload, build], {
    cwd: root, encoding: 'utf8', timeout: 10_000,
  });

  assert.ifError(result.error);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stderr, /Writing search index…/);
  assert.match(result.stderr, /Pagefind exited before finishing the search index/);
  assert.deepEqual(readdirSync(root).sort(), ['archive', 'dist']);
  assert.equal(readFileSync(previous, 'utf8'), 'Previous build');
});
