import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { generateSite } from '../scripts/generate.mjs';

test('builds a paginated synthetic export with Markdown, voice transcripts and attachments', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'chatgpt-build-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const archive = join(root, 'archive');
  const dist = join(root, 'dist');
  mkdirSync(archive);
  const message = (role, parts, metadata) => ({
    author: { role },
    content: { content_type: 'multimodal_text', parts },
    metadata,
  });
  const head = {
    id: 'first',
    title: '機械学習',
    update_time: 1_700_000_002,
    current_node: 'answer',
    mapping: {
      question: {
        parent: null,
        message: message('user', [
          '機械学習の質問\n\n```js\nlet x = 1;\n```\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n<script>raw</script>',
          { content_type: 'audio_transcription', text: 'Spoken question' },
          { content_type: 'image_asset_pointer', asset_pointer: 'sediment://file-image' },
          { content_type: 'image_asset_pointer', asset_pointer: 'sediment://file-missing' },
        ], { attachments: [{ id: 'file-image', name: 'photo.png' }, { id: 'file-text', name: 'report.txt' }] }),
      },
      hidden: {
        parent: 'question',
        message: message('assistant', ['Hidden analysis'], {
          is_visually_hidden_from_conversation: true,
          attachments: [{ id: 'file-hidden', name: 'hidden.txt' }],
        }),
      },
      voice: {
        parent: 'hidden',
        message: message('user', [
          { content_type: 'audio_transcription', text: '' },
          {
            content_type: 'real_time_user_audio_video_asset_pointer',
            audio_asset_pointer: {
              content_type: 'audio_asset_pointer',
              asset_pointer: 'sediment://file-voice',
              metadata: { transcription: 'Recovered voice transcript' },
            },
          },
        ]),
      },
      answer: {
        parent: 'voice',
        message: message('assistant', [
          '[Get report](sandbox:/mnt/data/report.txt)\n\n[Missing file](sandbox:/mnt/data/missing.txt)\n\n![remote image](https://example.test/photo.png)',
          { content_type: 'audio_transcription', text: 'Spoken answer' },
        ]),
      },
      alternate: { parent: 'question', message: message('assistant', ['Hidden alternate']) },
    },
  };
  writeFileSync(join(archive, 'conversations-10.json'), JSON.stringify([head]));
  writeFileSync(join(archive, 'conversations-2.json'), JSON.stringify(Array.from({ length: 100 }, (_, i) => ({
    id: `other-${i}`, title: i === 0 ? '  ' : 'Same title', update_time: i, current_node: null,
  }))));
  writeFileSync(join(archive, 'file-image.dat'), Buffer.from('89504e470d0a1a0a', 'hex'));
  writeFileSync(join(archive, 'file-text.dat'), 'download');
  writeFileSync(join(archive, 'file-hidden.dat'), 'hidden');

  const progress = [];
  const stats = generateSite(archive, dist, (current, total, filename) => {
    const rendered = readdirSync(join(dist, 'conversations')).length;
    progress.push({ current, total, filename, rendered });
  });
  assert.deepEqual(stats, {
    batches: 2, conversations: 101, pages: 2, mapped: 0, mappedPresent: 0, copied: 2, duplicates: 2, unresolved: 3,
  });
  assert.deepEqual(progress, [
    { current: 1, total: 2, filename: 'conversations-2.json', rendered: 0 },
    { current: 2, total: 2, filename: 'conversations-10.json', rendered: 100 },
  ]);
  assert.equal(readdirSync(join(dist, 'conversations')).length, 101);
  const html = readFileSync(join(dist, 'conversations/first.html'), 'utf8');
  for (const pattern of [
    /lang="en"/, /ChatGPT Archive/, /data-pagefind-body/, /<h1 data-pagefind-meta="title">機械学習<\/h1>/,
    /Question <a href="#question-question" aria-label="Link to this question">/,
    /<time datetime="2023-11-14T22:13:22\.000Z">Nov 14, 2023 \(UTC\)<\/time>/,
    /<script defer src="\.\.\/dates\.js"><\/script>/,
    /機械学習の質問/, /<code class="language-js">/,
    /<table>/, /&lt;script&gt;raw&lt;\/script&gt;/, /Spoken question/, /Spoken answer/, /Recovered voice transcript/,
    /<img src="\.\.\/attachments\/[a-f\d]+\.png"/, /download="report.txt">Get report<\/a>/,
    /missing\.txt · no attachment/, /image_asset_pointer · no attachment/, /audio_asset_pointer · no attachment/,
  ]) assert.match(html, pattern);
  assert.doesNotMatch(html, /Hidden alternate|Hidden analysis|hidden.txt|https:\/\/example.test|<script>raw<\/script>/);
  assert.equal((html.match(/<img /g) ?? []).length, 1);

  const index = readFileSync(join(dist, 'index.html'), 'utf8');
  assert.doesNotMatch(index, /data-pagefind-body/);
  assert.match(index, /<html lang="en">/);
  assert.match(index, /Search conversations/);
  assert.match(index, /101 conversations · Most recently updated first/);
  assert.match(index, /Page 1 of 2/);
  assert.match(index, /rel="next" href="pages\/2\.html">Next page/);
  assert.match(index, /first\.html">機械学習<\/a>/);
  assert.match(index, /Nov 14, 2023 \(UTC\)/);
  assert.match(index, /<script defer src="dates\.js"><\/script>/);
  assert.match(index, /first\.html[\s\S]+other-99\.html/);
  assert.equal((index.match(/href="conversations\//g) ?? []).length, 100);
  const secondPage = readFileSync(join(dist, 'pages/2.html'), 'utf8');
  assert.match(secondPage, /<script defer src="\.\.\/dates\.js"><\/script>/);
  assert.match(secondPage, /other-0\.html">Untitled conversation<\/a>/);
  assert.match(secondPage, /rel="prev" href="\.\.\/">Previous page/);
  const untitled = readFileSync(join(dist, 'conversations/other-0.html'), 'utf8');
  assert.match(untitled, /data-pagefind-meta="title">Untitled conversation<\/h1>/);
});
