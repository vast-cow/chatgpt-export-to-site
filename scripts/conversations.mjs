const displayedTypes = new Set(['text', 'multimodal_text', 'audio_transcription']);

export function conversationFiles(entries) {
  return entries
    .filter((name) => /^conversations-\d+\.json$/.test(name))
    .sort((left, right) => Number(left.match(/\d+/)[0]) - Number(right.match(/\d+/)[0]));
}

export function displayedMessages(conversation) {
  const messages = [];
  const visited = new Set();
  const mapping = conversation.mapping ?? {};

  for (let id = conversation.current_node; id;) {
    if (visited.has(id) || !Object.hasOwn(mapping, id)) {
      throw new Error(`Invalid message chain in conversation ${conversation.id} at node ${id}`);
    }
    visited.add(id);
    const { message, parent } = mapping[id];
    const role = message?.author?.role;
    const metadata = message?.metadata;
    if (
      (role === 'user' || role === 'assistant') &&
      displayedTypes.has(message.content?.content_type) &&
      !metadata?.is_visually_hidden_from_conversation &&
      !metadata?.is_hidden &&
      (!message.recipient || message.recipient === 'all') &&
      message.channel !== 'analysis'
    ) {
      messages.push({ id, role, content: message.content, metadata });
    }
    id = parent;
  }

  return messages.reverse();
}

export function messageParts(content) {
  if (content.content_type === 'audio_transcription') return [content];
  return content.parts ?? [];
}

export function* assetParts(part) {
  if (!part || typeof part !== 'object') return;
  if (typeof part.asset_pointer === 'string') yield part;
  const frames = Array.isArray(part.frames_asset_pointers) ? part.frames_asset_pointers : [];
  for (const pointer of [part.audio_asset_pointer, part.video_container_asset_pointer, ...frames]) {
    if (typeof pointer === 'string') yield { asset_pointer: pointer };
    else yield* assetParts(pointer);
  }
}

export function urlId(id) {
  return /^[a-z0-9_-]+$/i.test(id) ? id : `~${Buffer.from(id).toString('base64url')}`;
}

export function questionAnchor(id) {
  return `question-${urlId(id)}`;
}
