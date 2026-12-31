import api from './axiosInstance.js';

export function isConversationId(id) {
  return typeof id === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id);
}

export async function openProviderConversation(requestId, signal) {
  const response = await api.post('/conversations', { requestId }, { signal });
  return response.data;
}

export async function getConversations(signal) {
  const response = await api.get('/conversations', { signal });
  return response.data;
}

export async function getConversation(conversationId, signal) {
  const response = await api.get(`/conversations/${encodeURIComponent(conversationId)}`, { signal });
  return response.data;
}

export async function getConversationMessages(conversationId, { limit = 100, before, signal } = {}) {
  const response = await api.get(`/conversations/${encodeURIComponent(conversationId)}/messages`, {
    params: before ? { limit, before } : { limit }, signal,
  });
  return response.data;
}

export async function getUnreadMessages(signal) {
  return (await api.get('/conversations/unread', { signal })).data;
}

export function acknowledgeMessages(id, messageIds, signal) {
  return api.post('/conversations/' + encodeURIComponent(id) + '/messages/read', { messageIds }, { signal });
}
