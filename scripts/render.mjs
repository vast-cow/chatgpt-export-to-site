import MarkdownIt from 'markdown-it';
import { isAttachmentLink } from './attachments.mjs';
import { assetParts, messageParts, questionAnchor } from './conversations.mjs';

const markdown = new MarkdownIt({ html: false });
const escape = markdown.utils.escapeHtml;

markdown.core.ruler.after('inline', 'restore_attachments', (state) => {
  for (const block of state.tokens) {
    if (!block.children) continue;
    let missing;
    for (const token of block.children) {
      if (token.type === 'link_open') {
        const href = token.attrGet('href');
        if (!isAttachmentLink(href)) continue;
        const file = state.env.attachments.fromLink(href);
        if (file.href) {
          token.attrSet('href', file.href);
          token.attrSet('download', file.name);
        } else {
          token.tag = 'span';
          token.attrs = [];
          missing = file.name;
        }
      }
      if (token.type === 'link_close' && missing) {
        token.tag = 'span';
        token.meta = { missing };
        missing = undefined;
      }
    }
  }
});

markdown.renderer.rules.link_close = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const close = renderer.renderToken(tokens, index, options);
  if (!token.meta?.missing) return close;
  return `${close} <small class="missing" data-pagefind-ignore>(${escape(token.meta.missing)} · no attachment)</small>`;
};

markdown.renderer.rules.image = (tokens, index, options, env, renderer) => {
  const token = tokens[index];
  const alt = renderer.renderInlineAsText(token.children, options, env);
  const source = token.attrGet('src');
  if (!isAttachmentLink(source)) return escape(alt);

  const file = env.attachments.fromLink(source);
  if (!file.image) return attachmentMarkup(file, file.href && alt ? alt : file.name, false);
  return `<img class="inline-image" src="${file.href}" alt="${escape(alt || file.name)}" loading="lazy">`;
};

function attachmentMarkup(file, label = file.name, preview = true) {
  if (!file.href) {
    return `<span class="missing" data-pagefind-ignore>${escape(label)} · no attachment</span>`;
  }
  const image = preview && file.image
    ? `<img src="${file.href}" alt="${escape(label)}" loading="lazy">`
    : '';
  return `<a class="attachment-link" href="${file.href}" download="${escape(file.name)}">${image}<span>${escape(label)}</span></a>`;
}

function renderMessage(message, attachments) {
  const parts = messageParts(message.content);
  const body = [];
  const pendingText = [];
  const files = new Map();

  function addFile(file) {
    files.set(file.href ?? `missing:${file.name}`, file);
  }

  for (const attachment of message.metadata?.attachments ?? []) {
    addFile(attachments.fromMetadata(attachment));
  }
  const hasTranscript = parts.some((part) => part?.content_type === 'audio_transcription' && part.text?.trim());
  const fallbackTranscripts = new Set();
  for (const part of parts) {
    if (typeof part === 'string') {
      pendingText.push(part);
    } else if (part?.content_type === 'audio_transcription') {
      if (typeof part.text === 'string') pendingText.push(part.text);
    } else if (part) {
      for (const asset of assetParts(part)) {
        addFile(attachments.fromPointer(asset.asset_pointer, asset.content_type ?? part.content_type));
        const transcript = asset.metadata?.transcription;
        if (!hasTranscript && typeof transcript === 'string' && transcript.trim()) {
          fallbackTranscripts.add(transcript);
        }
      }
    }
  }

  pendingText.push(...fallbackTranscripts);
  const text = pendingText.join('\n\n');
  if (text.trim()) body.push(`<div class="markdown">${markdown.render(text, { attachments })}</div>`);
  if (files.size) {
    const items = [...files.values()].map((file) => `<li>${attachmentMarkup(file)}</li>`);
    body.push(`<ul class="attachments" data-pagefind-ignore>${items.join('')}</ul>`);
  }
  if (!body.length) return '';

  const question = message.role === 'user';
  const anchor = question ? questionAnchor(message.id) : '';
  return `<section class="message ${message.role}"${question ? ` id="${anchor}"` : ''}>
  <header class="speaker" data-pagefind-ignore>${question
    ? `質問 <a href="#${anchor}" aria-label="この質問へのリンク">#</a>`
    : 'ChatGPT'}</header>
  ${body.join('\n')}
</section>`;
}

function layout(title, prefix, content, withSearch = false) {
  return `<!doctype html>
<html lang="ja">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)}</title>
  <link rel="stylesheet" href="${prefix}style.css">
  ${withSearch ? `<script type="module" src="${prefix}search.js"></script>` : ''}
</head>
<body>
  <header class="masthead"><a href="${prefix || './'}" class="brand">ChatGPT アーカイブ</a></header>
  ${content}
</body>
</html>
`;
}

const dateFormat = new Intl.DateTimeFormat('ja-JP', {
  dateStyle: 'medium',
  timeZone: 'Asia/Tokyo',
});

function dateMarkup(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return `<time datetime="${date.toISOString()}">${dateFormat.format(date)}</time>`;
}

export function renderConversation(conversation, messages, attachments) {
  const sections = messages.map((message) => renderMessage(message, attachments)).join('\n');
  return layout(conversation.title, '../', `<main class="conversation" data-pagefind-body>
  <h1 data-pagefind-meta="title">${escape(conversation.title)}</h1>
  <div class="date" data-pagefind-ignore>${dateMarkup(conversation.updated)}</div>
  ${sections}
</main>`);
}

function listHref(page, prefix) {
  return page === 1 ? prefix || './' : `${prefix}pages/${page}.html`;
}

export function renderList(rows, page, total, lastPage) {
  const prefix = page === 1 ? '' : '../';
  const links = rows.map(({ slug, title, updated }) => `<li>
    <a href="${prefix}conversations/${slug}.html">${escape(title)}</a>
    ${dateMarkup(updated)}
  </li>`).join('\n');
  return layout('会話一覧 · ChatGPT アーカイブ', prefix, `<main class="index">
  <section class="search">
    <form role="search">
      <label for="query">会話を検索</label>
      <div class="search-field">
        <input id="query" name="q" type="search" placeholder="キーワードを入力" autocomplete="off" required>
        <button type="submit">検索</button>
      </div>
    </form>
    <p id="search-status" role="status" hidden></p>
    <ol id="results" class="rows results" hidden></ol>
    <button id="more-results" type="button" hidden>さらに表示</button>
    <noscript>検索には JavaScript を有効にしてください。</noscript>
  </section>
  <section id="browse" aria-labelledby="list-heading">
    <div class="list-heading">
      <h1 id="list-heading">会話一覧</h1>
      <span>${total.toLocaleString('ja-JP')} 件 · 更新順</span>
    </div>
    <ul class="rows">${links}</ul>
    <nav class="pagination" aria-label="会話一覧のページ">
      ${page > 1 ? `<a rel="prev" href="${listHref(page - 1, prefix)}">前のページ</a>` : ''}
      <span>${page} / ${lastPage}</span>
      ${page < lastPage ? `<a rel="next" href="${listHref(page + 1, prefix)}">次のページ</a>` : ''}
    </nav>
  </section>
</main>`, true);
}
