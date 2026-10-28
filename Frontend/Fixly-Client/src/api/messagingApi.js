import api from './axiosInstance.js';

export async function getConversations(signal) {
  const response = await api.get('/conversations', { signal });
  return response.data;
}

export async function getConversation(conversationId, signal) {
  const response = await api.get(`/conversations/${encodeURIComponent(conversationId)}`, { signal });
  return response.data;
}

// The backend returns only the latest messages; it has no older-history cursor.
export async function getConversationMessages(conversationId, { limit = 100, signal } = {}) {
  const response = await api.get(`/conversations/${encodeURIComponent(conversationId)}/messages`, {
    params: { limit }, signal,
  });
  return response.data;
}
