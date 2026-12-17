export const CONVERSATION_ID_REGEX = /^([^\s@]+@[^\s@_]+\.[^\s@_]+)_([^\s@]+@[^\s@_]+\.[^\s@_]+)$/;

export function parseConversationParticipants(conversationId: unknown): [string, string] | null {
  if (typeof conversationId !== 'string') return null;
  const match = CONVERSATION_ID_REGEX.exec(conversationId);
  if (!match) return null;
  return [match[1], match[2]];
}
