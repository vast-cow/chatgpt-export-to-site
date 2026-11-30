import assert from 'node:assert/strict';
import test from 'node:test';
import { conversationFiles, displayedMessages, questionAnchor } from '../scripts/conversations.mjs';

test('sorts numbered conversation batches numerically', () => {
  assert.deepEqual(
    conversationFiles(['conversations-10.json', 'codex-0.json', 'conversations-2.json']),
    ['conversations-2.json', 'conversations-10.json'],
  );
});

test('restores the displayed branch and excludes internal messages', () => {
  const message = (role, type = 'text', overrides = {}) => ({
    author: { role },
    content: { content_type: type },
    ...overrides,
  });
  const conversation = {
    id: 'chat',
    current_node: 'answer',
    mapping: {
      root: { parent: null, message: null },
      system: { parent: 'root', message: message('system') },
      'user/1': { parent: 'system', message: message('user') },
      alternate: { parent: 'user/1', message: message('assistant') },
      hidden: { parent: 'user/1', message: message('user', 'text', { metadata: { is_visually_hidden_from_conversation: true } }) },
      recap: { parent: 'hidden', message: message('assistant', 'reasoning_recap') },
      thought: { parent: 'recap', message: message('assistant', 'thoughts') },
      analysis: { parent: 'thought', message: message('assistant', 'text', { channel: 'analysis' }) },
      toolCall: { parent: 'analysis', message: message('assistant', 'text', { recipient: 'tool' }) },
      answer: { parent: 'toolCall', message: message('assistant', 'multimodal_text') },
    },
  };
  assert.deepEqual(displayedMessages(conversation).map(({ id }) => id), ['user/1', 'answer']);
  assert.match(questionAnchor('user/1'), /^question-[a-zA-Z\d~_-]+$/);
  conversation.mapping.root.parent = 'answer';
  assert.throws(() => displayedMessages(conversation), /Invalid message chain/);
});
