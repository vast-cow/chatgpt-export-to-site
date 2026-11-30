import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createAttachmentStore } from './attachments.mjs';
import { conversationFiles, displayedMessages, urlId } from './conversations.mjs';
import { renderConversation, renderList } from './render.mjs';

const pageSize = 100;

export function generateSite(archive, dist, onProgress) {
  const batches = conversationFiles(readdirSync(archive, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name));
  if (!batches.length) throw new Error('No conversations-*.json files found in archive');

  mkdirSync(dist);
  mkdirSync(join(dist, 'conversations'));
  mkdirSync(join(dist, 'pages'));
  const assets = createAttachmentStore(archive, join(dist, 'attachments'));
  const rows = [];
  const usedIds = new Set();

  for (const [index, batch] of batches.entries()) {
    onProgress?.(index + 1, batches.length, batch);
    const conversations = JSON.parse(readFileSync(join(archive, batch), 'utf8'));
    if (!Array.isArray(conversations)) throw new Error(`Expected an array in ${batch}`);
    for (const conversation of conversations) {
      const id = conversation.id ?? conversation.conversation_id;
      if (typeof id !== 'string' || !id || usedIds.has(id)) {
        throw new Error(`Missing or duplicate conversation ID in ${batch}: ${id}`);
      }
      usedIds.add(id);

      const row = {
        slug: urlId(id),
        title: conversation.title?.trim() || 'Untitled conversation',
        updated: conversation.update_time ?? conversation.create_time,
      };
      const messages = displayedMessages(conversation);
      const html = renderConversation(row, messages, assets.forConversation(messages));
      writeFileSync(join(dist, 'conversations', `${row.slug}.html`), html);
      rows.push(row);
    }
  }

  rows.sort((a, b) => (b.updated ?? -Infinity) - (a.updated ?? -Infinity) ||
    a.slug.localeCompare(b.slug, 'en'));
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  for (let page = 1; page <= pages; page++) {
    const start = (page - 1) * pageSize;
    const html = renderList(rows.slice(start, start + pageSize), page, rows.length, pages);
    writeFileSync(join(dist, page === 1 ? 'index.html' : `pages/${page}.html`), html);
  }

  for (const file of ['style.css', 'search.js', 'dates.js']) {
    copyFileSync(new URL(`../site/${file}`, import.meta.url), join(dist, file));
  }
  return { batches: batches.length, conversations: rows.length, pages, ...assets.stats };
}
