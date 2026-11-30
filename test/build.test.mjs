import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import test from 'node:test';

const build = fileURLToPath(new URL('../scripts/build.mjs', import.meta.url));

function buildFixture(t, conversations) {
  const root = mkdtempSync(join(tmpdir(), 'chatgpt-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'archive'));
  writeFileSync(join(root, 'archive/conversations-000.json'), JSON.stringify(conversations));
  return root;
}

function runBuild(root, nodeOptions = []) {
  const result = spawnSync(process.execPath, [...nodeOptions, build], {
    cwd: root, encoding: 'utf8', timeout: 10_000,
  });
  assert.ifError(result.error);
  return result;
}

test('registers zero conversations with Pagefind when the archive is empty', (t) => {
  const root = buildFixture(t, []);
  const result = runBuild(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Indexing HTML \(0 conversations\)…/);
  assert.match(result.stderr, /Finished indexing HTML \(0 conversations\)/);
  const entry = JSON.parse(readFileSync(join(root, 'dist/pagefind/pagefind-entry.json'), 'utf8'));
  assert.deepEqual(entry.languages, {});
});

test('registers only conversation pages and returns working conversation links', async (t) => {
  const root = buildFixture(t, [
    { id: 'first', title: 'Marigold garden' },
    { id: 'second', title: '日本語の検索' },
  ]);
  const result = runBuild(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stderr, /Indexing HTML \(2 conversations\)…/);
  assert.match(result.stderr, /Finished indexing HTML \(2 conversations\)/);

  const dist = join(root, 'dist');
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'module' }));
  const bundle = await import(pathToFileURL(join(dist, 'pagefind/pagefind.js')));
  const server = createServer(async (request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    if (!path.startsWith('/archive/')) {
      response.writeHead(404).end();
      return;
    }
    try {
      response.end(await readFile(join(dist, path.slice('/archive/'.length))));
    } catch {
      response.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;
  const pagefind = bundle.createInstance({
    basePath: `${origin}/archive/pagefind/`,
    baseUrl: '/archive/',
  });
  t.after(() => pagefind.destroy());

  const listPage = await fetch(`${origin}/archive/index.html`);
  assert.match(await listPage.text(), /Conversations · ChatGPT Archive/);
  assert.equal((await pagefind.search('Conversations')).results.length, 0);

  for (const [term, id] of [['marigold', 'first'], ['検索', 'second']]) {
    const { results } = await pagefind.search(term);
    assert.equal(results.length, 1);
    const { url } = await results[0].data();
    assert.equal(url, `/archive/conversations/${id}.html`);
    const conversationPage = await fetch(new URL(url, origin));
    assert.equal(conversationPage.status, 200);
    assert.match(await conversationPage.text(), new RegExp(term, 'i'));
  }
});

const failures = [
  {
    name: 'Pagefind stops replying during registration',
    expected: /Pagefind exited before finishing the search index/,
  },
  {
    name: 'Pagefind stops replying during export',
    registration: { errors: [], page_count: 1 },
    reachesExport: true,
    expected: /Pagefind exited before finishing the search index/,
  },
  {
    name: 'Pagefind reports a registration error',
    registration: { errors: ['Registration failed'] },
    expected: /Pagefind could not index the conversations: Registration failed/,
  },
  {
    name: 'Pagefind registers the wrong number of pages',
    registration: { errors: [], page_count: 0 },
    expected: /Pagefind indexed 0 conversations, expected 1/,
  },
];

for (const { name, registration, reachesExport, expected } of failures) {
  test(`cleans up and preserves the previous site when ${name}`, (t) => {
    const root = buildFixture(t, [{ id: 'first' }]);
    mkdirSync(join(root, 'dist'));
    const previous = join(root, 'dist/previous.html');
    writeFileSync(previous, 'Previous build');

    const mock = 'data:text/javascript,' + encodeURIComponent(`
      export async function createIndex() {
        const registration = ${JSON.stringify(registration)};
        return { errors: [], index: {
          async addDirectory() { return registration ?? new Promise(() => {}); },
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
    const result = runBuild(root, ['--import', preload]);

    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Indexing HTML \(1 conversations\)…/);
    if (reachesExport) assert.match(result.stderr, /Writing search index…/);
    else assert.doesNotMatch(result.stderr, /Writing search index…/);
    assert.match(result.stderr, expected);
    assert.deepEqual(readdirSync(root).sort(), ['archive', 'dist']);
    assert.equal(readFileSync(previous, 'utf8'), 'Previous build');
  });
}
