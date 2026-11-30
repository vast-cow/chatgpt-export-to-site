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
    ? `Question <a href="#${anchor}" aria-label="Link to this question">#</a>`
    : 'ChatGPT'}</header>
  ${body.join('\n')}
</section>`;
}

function layout(title, prefix, content, withSearch = false) {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escape(title)}</title>
  <link rel="stylesheet" href="${prefix}style.css">
  <script defer src="${prefix}dates.js"></script>
  ${withSearch ? `<script type="module" src="${prefix}search.js"></script>` : ''}
</head>
<body>
  <header class="masthead"><a href="${prefix || './'}" class="brand">ChatGPT Archive</a></header>
  ${content}
</body>
</html>
`;
}

const dateFormat = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium',
  timeZone: 'UTC',
});
const countFormat = new Intl.NumberFormat('en-US');

function dateMarkup(seconds) {
  if (!Number.isFinite(seconds)) return '';
  const date = new Date(seconds * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return `<time datetime="${date.toISOString()}">${dateFormat.format(date)} (UTC)</time>`;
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
  return layout('Conversations · ChatGPT Archive', prefix, `<main class="index">
  <section class="search">
    <form role="search">
      <label for="query">Search conversations</label>
      <div class="search-field">
        <input id="query" name="q" type="search" placeholder="Enter keywords" autocomplete="off" required>
        <button type="submit">Search</button>
      </div>
    </form>
    <p id="search-status" role="status" hidden></p>
    <ol id="results" class="rows results" hidden></ol>
    <button id="more-results" type="button" hidden>Show more</button>
    <noscript>Enable JavaScript to search conversations.</noscript>
  </section>
  <section id="browse" aria-labelledby="list-heading">
    <div class="list-heading">
      <h1 id="list-heading">Conversations</h1>
      <span>${countFormat.format(total)} ${total === 1 ? 'conversation' : 'conversations'} · Most recently updated first</span>
    </div>
    <ul class="rows">${links}</ul>
    <nav class="pagination" aria-label="Conversation list pages">
      ${page > 1 ? `<a rel="prev" href="${listHref(page - 1, prefix)}">Previous page</a>` : ''}
      <span>Page ${countFormat.format(page)} of ${countFormat.format(lastPage)}</span>
      ${page < lastPage ? `<a rel="next" href="${listHref(page + 1, prefix)}">Next page</a>` : ''}
    </nav>
  </section>
</main>`, true);
}
