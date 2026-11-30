import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAttachmentStore } from '../scripts/attachments.mjs';

test('copies referenced files once and keeps lookup and output within their roots', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'chatgpt-attachments-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const archive = join(root, 'archive');
  const output = join(root, 'output');
  mkdirSync(archive);
  writeFileSync(join(root, 'outside.dat'), 'outside');
  symlinkSync(join(root, 'outside.dat'), join(archive, 'file-symlink.dat'));
  writeFileSync(join(archive, 'file-image.dat'), Buffer.from('89504e470d0a1a0a', 'hex'));
  writeFileSync(join(archive, 'file-doc.dat'), 'document');
  writeFileSync(join(archive, 'file-unused.dat'), 'unused');
  writeFileSync(join(archive, 'conversation_asset_file_names.json'), JSON.stringify({
    'file-image.dat': '../\\picture.png',
    'file-doc.dat': '../../report.html',
    'file-unused.dat': 'unused.txt',
  }));

  const store = createAttachmentStore(archive, output);
  const attachments = store.forConversation([]);
  const image = attachments.fromPointer('sediment://file-image', 'image_asset_pointer');
  const again = attachments.fromMetadata({ id: 'file-image.dat' });
  const document = attachments.fromMetadata({ id: 'file-doc', name: '/other' });
  assert.deepEqual(image, again);
  assert.equal(image.name, 'picture.png');
  assert.equal(image.image, 'png');
  assert.equal(document.name, 'report.html');
  assert.match(document.href, /^\.\.\/attachments\/[a-f\d]{64}\.bin$/);
  assert.equal(readFileSync(join(output, document.href.split('/').pop()), 'utf8'), 'document');

  for (const id of ['../outside', '..\\outside.dat', '%2e%2e%2foutside.dat', 'file-symlink']) {
    assert.equal(attachments.fromPointer(id, 'document').href, undefined);
  }
  assert.equal(readdirSync(output).length, 2);
  assert.deepEqual(store.stats, { mapped: 3, mappedPresent: 3, copied: 2, duplicates: 1, unresolved: 4 });
});

test('restores sandbox links with matching paths and rejects ambiguous filenames', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'chatgpt-sandbox-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const archive = join(root, 'archive');
  mkdirSync(archive);
  writeFileSync(join(archive, 'file-first.dat'), 'first');
  writeFileSync(join(archive, 'file-second.dat'), 'second');
  const store = createAttachmentStore(archive, join(root, 'output'));
  const attachments = store.forConversation([{
    content: { content_type: 'text', parts: [] },
    metadata: { attachments: [
      { id: 'file-first', name: 'first/file.txt' },
      { id: 'file-second', name: 'second\\file.txt' },
    ] },
  }]);

  const first = attachments.fromLink('sandbox:/mnt/data/first/file.txt');
  const second = attachments.fromLink('sandbox:/mnt/data/second/file.txt');
  assert.ok(first.href);
  assert.ok(second.href);
  assert.notEqual(first.href, second.href);
  for (const name of ['file.txt', 'other/file.txt', 'first/../second/file.txt']) {
    assert.equal(attachments.fromLink(`sandbox:/mnt/data/${name}`).href, undefined);
  }
});
