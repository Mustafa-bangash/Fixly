import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser, selectIsAuthenticated, selectAuthInitialized, selectSessionError } from '../store/authSlice.js';
import { getConversations, getConversation, getConversationMessages } from '../api/messagingApi.js';
import useConversationChat, { mergeMessages } from './useConversationChat.js';
import { getMyRepairRequest } from '../api/repairRequestApi.js';

export function chatDate(value) {
  const date = value ? new Date(value) : null;
  return date && Number.isFinite(date.getTime()) ? date.toLocaleString() : '';
}

function chatError(error, history = false) {
  const status = error.response?.status;
  if (status === 401) return 'Your session has expired. Please sign in again.';
  if (status === 403 || status === 404) return history
    ? 'This conversation is unavailable or you do not have access.'
    : 'Your conversations are unavailable. Please check your account.';
  return history ? 'Unable to load messages. Please try again later.' : 'Unable to load conversations. Please try again later.';
}

function validMessage(message) {
  return message && typeof message.id === 'string' && typeof message.senderId === 'string' && typeof message.content === 'string';
}

// Both portals use the same inbox, authorization reads and Socket.IO transport.
export default function useCustomerMessages({ role = 'CUSTOMER', conversationId = null } = {}) {
  const provider = role === 'PROVIDER';
  const ownerField = provider ? 'providerId' : 'customerId';
  const counterpartField = provider ? 'customerId' : 'providerId';
  const user = useSelector(selectCurrentUser);
  const dispatch = useDispatch();
  const authenticated = useSelector(selectIsAuthenticated);
  const initialized = useSelector(selectAuthInitialized);
  const sessionError = useSelector(selectSessionError);
  const enabled = Boolean(authenticated && initialized && !sessionError && user?.role === role);
  const [historyAttempt, setHistoryAttempt] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState({ ownerId: null, items: [], error: '', attempt: -1 });
  const [selection, setSelection] = useState({ ownerId: null, id: null });
  const [history, setHistory] = useState({ ownerId: null, id: null, messages: [], error: '', attempt: -1 });
  const categoryCache = useRef({ ownerId: null, categories: new Map() });

  // Refresh on returning to the page without adding new controls to the original UI.
  useEffect(() => {
    const refresh = () => setAttempt(value => value + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id) return () => controller.abort();
    if (categoryCache.current.ownerId !== user.id) {
      categoryCache.current = { ownerId: user.id, categories: new Map() };
    }
    const categories = categoryCache.current.categories;
    async function load() {
      const result = await getConversations(controller.signal);
      if (!Array.isArray(result?.conversations) || !result.conversations.every(conversation =>
        conversation && typeof conversation.id === 'string' && conversation[ownerField] === user.id &&
        typeof conversation.requestId === 'string' && typeof conversation[counterpartField] === 'string' &&
        typeof (provider ? conversation.customer?.fullName : conversation.provider?.user?.fullName) === 'string' &&
        (provider ? conversation.customer.fullName : conversation.provider.user.fullName).trim() && Array.isArray(conversation.messages) && conversation.messages.every(validMessage))) {
        throw new Error('Invalid conversation list');
      }
      const requestIds = provider ? [] : [...new Set(result.conversations.map(conversation => conversation.requestId))];
      // Resolve each associated category once; never substitute a sample service name.
      const resolved = await Promise.allSettled(requestIds.map(async requestId => {
        if (!categories.has(requestId)) {
          const response = await getMyRepairRequest(requestId, controller.signal);
          if (response?.request?.id !== requestId || typeof response.request.category?.name !== 'string') throw new Error('Invalid request category');
          if (!controller.signal.aborted) categories.set(requestId, response.request.category.name);
        }
      }));
      for (const outcome of resolved) {
        if (outcome.status === 'rejected' && outcome.reason.response?.status === 401) throw outcome.reason;
      }
      if (!controller.signal.aborted) {
        setSelection(previous => previous.ownerId === user.id && result.conversations.some(conversation => conversation.id === previous.id)
          ? previous : { ownerId: user.id, id: result.conversations[0]?.id || null });
        setList({
          ownerId: user.id, attempt, error: '',
          items: result.conversations.map(conversation => ({
            ...conversation,
            counterpartName: provider ? conversation.customer.fullName : conversation.provider.user.fullName,
            service: provider ? 'Repair request' : categories.get(conversation.requestId) || 'Service unavailable',
            lastMessage: conversation.messages[0]?.content || '',
            time: chatDate(conversation.messages[0]?.sentAt),
          })),
        });
      }
    }
    load().catch(error => {
      if (controller.signal.aborted) return;
      setList({ ownerId: user.id, attempt, items: [], error: chatError(error) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, attempt, dispatch, provider, ownerField, counterpartField]);

  const listMatches = list.ownerId === user?.id && list.attempt === attempt;
  const conversations = listMatches ? list.items : [];
  const activeConvo = provider && conversationId !== null
    ? conversations.find(conversation => conversation.id === conversationId) || null
    : conversations.find(conversation => selection.ownerId === user?.id && conversation.id === selection.id) || conversations[0] || null;
  const selectedId = activeConvo?.id || null;
  const requestId = activeConvo?.requestId || null;
  const counterpartId = activeConvo?.[counterpartField];

  const historyKeyMatches = history.ownerId === user?.id && history.id === selectedId && history.attempt === attempt;
  const historyMatches = historyKeyMatches && history.revision === historyAttempt;
  const receiveMessage = useCallback(message => {
    setHistory(previous => previous.ownerId === user?.id && previous.id === message.conversationId
      ? { ...previous, messages: mergeMessages(previous.messages, [message]) } : previous);
    setList(previous => {
      if (previous.ownerId !== user?.id) return previous;
      return { ...previous, items: previous.items.map(conversation => {
        if (conversation.id !== message.conversationId || Date.parse(conversation.messages[0]?.sentAt) > Date.parse(message.sentAt)) return conversation;
        return { ...conversation, messages: [message], lastMessage: message.content, time: chatDate(message.sentAt), updatedAt: message.sentAt };
      }).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.id.localeCompare(a.id)) };
    });
  }, [user?.id]);
  const reconcileHistory = useCallback(() => setHistoryAttempt(value => value + 1), []);
  const restoreAuthentication = useCallback(() => dispatch(restoreSession()), [dispatch]);
  const realtime = useConversationChat({
    enabled, userId: user?.id, conversationId: selectedId, counterpartId,
    authorized: Boolean(selectedId && historyKeyMatches && !history.error),
    permitted: Boolean(historyMatches && history.permitted && !history.error),
    messages: historyKeyMatches ? history.messages : [],
    onMessage: receiveMessage, onReconcile: reconcileHistory, onAuthError: restoreAuthentication,
  });

  const { reconcileMessages } = realtime;
  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id || !selectedId) return () => controller.abort();
    Promise.all([
      getConversation(selectedId, controller.signal),
      getConversationMessages(selectedId, { limit: 100, signal: controller.signal }),
    ]).then(([detail, result]) => {
      if (detail?.conversation?.id !== selectedId || detail.conversation[ownerField] !== user.id ||
          detail.conversation[counterpartField] !== counterpartId ||
          detail.conversation.requestId !== requestId || !Array.isArray(result?.messages) ||
          !result.messages.every(message => validMessage(message) && message.conversationId === selectedId &&
            [user.id, detail.conversation[counterpartField]].includes(message.senderId))) {
        throw new Error('Invalid conversation history');
      }
      if (!controller.signal.aborted) {
        const conversation = detail.conversation;
        const job = conversation.request?.job;
        const permitted = conversation.status === 'OPEN' && (job === null ||
          (job?.customerId === conversation.customerId && job?.providerId === conversation.providerId));
        reconcileMessages(result.messages);
        setHistory(previous => ({ ownerId: user.id, id: selectedId, attempt, revision: historyAttempt, permitted, preBooking: job === null, completeWindow: result.messages.length < 100, error: '',
          messages: mergeMessages(result.messages, previous.ownerId === user.id && previous.id === selectedId && previous.attempt === attempt ? previous.messages : []),
        }));
        const latest = result.messages.at(-1);
        if (latest) receiveMessage(latest);
      }
    }).catch(error => {
      if (controller.signal.aborted) return;
      setHistory({ ownerId: user.id, id: selectedId, attempt, revision: historyAttempt, permitted: false, messages: [], error: chatError(error, true) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, selectedId, requestId, attempt, historyAttempt, dispatch, reconcileMessages, receiveMessage,
    ownerField, counterpartField, counterpartId]);

  const awaitingFirstReply = provider && historyMatches && history.permitted && history.preBooking &&
    !history.messages.some(message => message.senderId === counterpartId);
  // A full page may omit an older customer reply. Let the server decide in that case.
  const waitingForReply = awaitingFirstReply && history.completeWindow &&
    history.messages.some(message => message.senderId === user?.id);
  return {
    conversations, activeConvo, awaitingFirstReply, waitingForReply,
    selectConversation: id => setSelection({ ownerId: user?.id, id }),
    messages: historyKeyMatches ? history.messages : [],
    listLoading: !listMatches,
    listError: listMatches
      ? list.error || (provider && conversationId !== null && !activeConvo
        ? 'This conversation is unavailable or you do not have access.' : '')
      : '',
    historyLoading: Boolean(selectedId && !historyMatches),
    historyError: selectedId && historyMatches ? history.error : '',
    userId: user?.id,
    draft: realtime.draft, setDraft: realtime.setDraft, sendMessage: realtime.sendMessage,
    canSend: realtime.canSend && !waitingForReply, sending: realtime.pending, sendError: realtime.error,
  };
}
