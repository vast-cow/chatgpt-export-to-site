import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, mkdirSync, openSync, readFileSync, readSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { assetParts, messageParts } from './conversations.mjs';

function basename(name) {
  return name.split(/[\\/]/).pop();
}

function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function safeFileId(id) {
  return typeof id === 'string' && /^[a-z\d][a-z\d._-]*$/i.test(id);
}

function sandboxPath(name) {
  const segments = name.split(/[\\/]/);
  if (segments.some((segment) => !segment || segment === '..' || segment === '.')) return null;
  return segments.join('/');
}

export function isAttachmentLink(href) {
  return /^(?:(?:sediment|file-service):\/\/|sandbox:\/mnt\/data\/)/i.test(href);
}

function rasterExtension(source) {
  const header = Buffer.alloc(16);
  const fd = openSync(source, 'r');
  let size;
  try {
    size = readSync(fd, header, 0, header.length, 0);
  } finally {
    closeSync(fd);
  }

  if (size >= 8 && header.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (size >= 3 && header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
  if (size >= 6 && /^GIF8[79]a$/.test(header.toString('ascii', 0, 6))) return 'gif';
  if (size >= 12 && header.toString('ascii', 0, 4) === 'RIFF' && header.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (size >= 14 && header.toString('ascii', 0, 2) === 'BM') return 'bmp';
  if (size >= 12 && /^ftypavi[fs]$/.test(header.toString('ascii', 4, 12))) return 'avif';
  return null;
}

export function createAttachmentStore(archive, destination) {
  const files = new Set(readdirSync(archive, { withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name));
  const mapFile = 'conversation_asset_file_names.json';
  const names = new Map(files.has(mapFile)
    ? Object.entries(JSON.parse(readFileSync(join(archive, mapFile), 'utf8')))
    : []);
  const copied = new Map();
  const stats = {
    mapped: names.size,
    mappedPresent: [...names.keys()].filter((file) => files.has(file)).length,
    copied: 0,
    duplicates: 0,
    unresolved: 0,
  };
  mkdirSync(destination);

  function resolveFile(id) {
    if (!safeFileId(id)) return null;
    if (files.has(id) && (names.has(id) || /^(?:file[-_]|.+\.dat$)/i.test(id))) return id;
    if (files.has(`${id}.dat`)) return `${id}.dat`;
    return null;
  }

  function resolveId(pointer) {
    if (typeof pointer !== 'string') return null;
    return resolveFile(decode(pointer.replace(/^(?:sediment|file-service):\/\//i, '')));
  }

  function reference(file, originalName, type) {
    const name = basename(names.get(file) || originalName || file || '') || type || 'Attachment';
    if (!file) {
      stats.unresolved++;
      return { name };
    }

    if (copied.has(file)) {
      stats.duplicates++;
    } else {
      const source = join(archive, file);
      const image = rasterExtension(source);
      const hash = createHash('sha256').update(file).digest('hex');
      const output = `${hash}.${image ?? 'bin'}`;
      copyFileSync(source, join(destination, output));
      copied.set(file, { image, href: `../attachments/${output}` });
      stats.copied++;
    }
    return { ...copied.get(file), name };
  }

  function forConversation(messages) {
    const aliases = new Map();
    const preferredNames = new Map();
    function addAlias(name, file) {
      if (typeof name !== 'string' || !name) return;
      for (const alias of new Set([sandboxPath(name), basename(name)])) {
        if (!alias) continue;
        aliases.set(alias, aliases.has(alias) && aliases.get(alias) !== file ? null : file);
      }
    }

    for (const message of messages) {
      for (const attachment of message.metadata?.attachments ?? []) {
        const file = resolveId(attachment.id ?? attachment.asset_pointer);
        if (!file) continue;
        if (attachment.name) preferredNames.set(file, attachment.name);
        for (const name of [attachment.name, names.get(file), file]) {
          addAlias(name, file);
        }
      }
      for (const part of messageParts(message.content)) {
        for (const asset of assetParts(part)) {
          const file = resolveId(asset.asset_pointer);
          if (file) addAlias(names.get(file), file);
        }
      }
    }

    return {
      fromMetadata(attachment) {
        const file = resolveId(attachment.id ?? attachment.asset_pointer);
        return reference(file, attachment.name, attachment.mime_type);
      },
      fromPointer(pointer, type) {
        const file = resolveId(pointer);
        return reference(file, preferredNames.get(file), type);
      },
      fromLink(href) {
        const sandboxPrefix = 'sandbox:/mnt/data/';
        if (href.toLowerCase().startsWith(sandboxPrefix)) {
          const name = decode(href.slice(sandboxPrefix.length));
          const path = sandboxPath(name);
          const file = path ? resolveFile(path) ?? aliases.get(path) : null;
          return reference(file, name, 'Attachment');
        }
        const file = resolveId(href);
        return reference(file, preferredNames.get(file), decode(href.split('://').pop()) || 'Attachment');
      },
    };
  }

  return { stats, forConversation };
}
