import { useCallback, useEffect, useRef, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser, selectIsAuthenticated, selectAuthInitialized, selectSessionError } from '../store/authSlice.js';
import { getConversations, getConversation, getConversationMessages, isConversationId } from '../api/messagingApi.js';
import useConversationChat, { mergeMessages } from './useConversationChat.js';
import { getMyRepairRequest } from '../api/repairRequestApi.js';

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

function canRetryRead(error) {
  const status = error.response?.status;
  return status == null || status >= 500;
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
  const [previewRevision, setPreviewRevision] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState({ ownerId: null, items: [], error: '', attempt: -1 });
  const [selection, setSelection] = useState(!provider && conversationId
    ? { ownerId: user?.id, id: conversationId } : { ownerId: null, id: null });
  const [history, setHistory] = useState({ ownerId: null, id: null, messages: [], error: '', attempt: -1 });
  const categoryCache = useRef({ ownerId: null, categories: new Map() });

  const reloadList = useCallback(() => setAttempt(value => value + 1), []);
  useEffect(() => {
    window.addEventListener('focus', reloadList);
    return () => window.removeEventListener('focus', reloadList);
  }, [reloadList]);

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
            service: provider ? conversation.request?.category?.name?.trim() || 'Repair request'
              : categories.get(conversation.requestId) || 'Service unavailable',
            lastMessage: conversation.messages[0]?.content || '',
          })),
        });
      }
    }
    load().catch(error => {
      if (controller.signal.aborted) return;
      setList({ ownerId: user.id, attempt, items: [], error: chatError(error), retryable: canRetryRead(error) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, attempt, dispatch, provider, ownerField, counterpartField, previewRevision]);

  const listMatches = list.ownerId === user?.id && list.attempt === attempt;
  const conversations = listMatches ? list.items : [];
  const hasDeepLink = provider && conversationId !== null;
  const activeConvo = hasDeepLink
    ? (isConversationId(conversationId) && conversations.find(conversation => conversation.id === conversationId)) || null
    : conversations.find(conversation => selection.ownerId === user?.id && conversation.id === selection.id) || conversations[0] || null;
  const unavailableDeepLink = enabled && hasDeepLink && listMatches && !list.error && !activeConvo;
  const selectedId = activeConvo?.id || null;
  const requestId = activeConvo?.requestId || null;
  const counterpartId = activeConvo?.[counterpartField];

  const historyKeyMatches = history.ownerId === user?.id && history.id === selectedId && history.attempt === attempt;
  const historyMatches = historyKeyMatches && history.revision === historyAttempt;
  const historyAuthorized = Boolean(selectedId && historyKeyMatches && !history.error);
  const receiveMessage = useCallback(message => {
    setHistory(previous => previous.ownerId === user?.id && previous.id === message.conversationId
      ? { ...previous, messages: mergeMessages(previous.messages, [message]) } : previous);
    setList(previous => {
      if (previous.ownerId !== user?.id) return previous;
      return { ...previous, items: previous.items.map(conversation => {
        if (conversation.id !== message.conversationId || Date.parse(conversation.messages[0]?.sentAt) > Date.parse(message.sentAt)) return conversation;
        return { ...conversation, messages: [message], lastMessage: message.content, updatedAt: message.sentAt };
      }).sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt) || b.id.localeCompare(a.id)) };
    });
  }, [user?.id]);
  const reconcileHistory = useCallback(() => setHistoryAttempt(value => value + 1), []);
  const restoreAuthentication = useCallback(() => dispatch(restoreSession()), [dispatch]);
  const realtime = useConversationChat({
    enabled, userId: user?.id, conversationId: selectedId, counterpartId,
    authorized: historyAuthorized,
    permitted: Boolean(historyMatches && history.permitted && !history.error),
    messages: historyKeyMatches ? history.messages : [],
    onMessage: receiveMessage, onReconcile: reconcileHistory, onAuthError: restoreAuthentication,
  });

  const { reconcileMessages } = realtime;
  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id || !selectedId) return () => controller.abort();
    const detailRequest = getConversation(selectedId, controller.signal);
    const readMessages = () => getConversationMessages(selectedId, { limit: 100, signal: controller.signal });
    Promise.all([
      detailRequest,
      provider ? detailRequest.then(readMessages) : readMessages(),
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
        const { status, biddingDeadline } = conversation.request ?? {};
        const requestOpen = status === 'OPEN' && (biddingDeadline == null || Date.parse(biddingDeadline) > Date.now());
        const permitted = conversation.status === 'OPEN' && (job === null ? requestOpen :
          job?.customerId === conversation.customerId && job?.providerId === conversation.providerId);
        reconcileMessages(result.messages);
        setHistory(previous => ({ ownerId: user.id, id: selectedId, attempt, revision: historyAttempt, permitted,
          bookingId: job && job.providerId === conversation.providerId && job.customerId === conversation.customerId
            ? conversation.bookingId : null,
          requestAvailable: job === null && requestOpen, preBooking: job === null, cancelled: status === 'CANCELLED' && job === null, completeWindow: result.messages.length < 100 ||
            (previous.ownerId === user.id && previous.id === selectedId && previous.attempt === attempt && previous.loadedStart),
          loadedStart: previous.ownerId === user.id && previous.id === selectedId && previous.attempt === attempt && previous.loadedStart,
          error: '',
          messages: mergeMessages(result.messages, previous.ownerId === user.id && previous.id === selectedId && previous.attempt === attempt ? previous.messages : []),
        }));
        const latest = result.messages.at(-1);
        if (latest) receiveMessage(latest);
      }
    }).catch(error => {
      if (controller.signal.aborted) return;
      const status = error.response?.status;
      setHistory({ ownerId: user.id, id: selectedId, attempt, revision: historyAttempt, permitted: false,
        messages: [], error: chatError(error, true), retryable: canRetryRead(error) });
      if (provider && [400, 403, 404].includes(status)) {
        // The inbox may have changed since it was loaded. Drop the denied row
        // and its preview before returning to the authorized inbox selection.
        setList(previous => previous.ownerId === user.id && previous.attempt === attempt
          ? { ...previous, items: previous.items.filter(row => row.id !== selectedId) } : previous);
      }
      if (status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, selectedId, requestId, attempt, historyAttempt, dispatch, reconcileMessages, receiveMessage,
    ownerField, counterpartField, counterpartId, provider]);

  async function loadEarlier(signal) {
    const before = history.messages[0].id;
    const { messages } = await getConversationMessages(selectedId, { before, signal });
    if (signal.aborted) return;
    if (!messages.every(row => validMessage(row) && row.conversationId === selectedId &&
      [user.id, counterpartId].includes(row.senderId))) throw new Error('Invalid earlier messages');
    setHistory(previous => previous.ownerId === user.id && previous.id === selectedId &&
      previous.attempt === attempt && previous.messages[0]?.id === before
      ? { ...previous, loadedStart: messages.length < 100, completeWindow: messages.length < 100, messages: mergeMessages(messages, previous.messages) }
      : previous);
  }

  const awaitingFirstReply = provider && historyMatches && history.permitted && history.preBooking &&
    !history.messages.some(message => message.senderId === counterpartId);
  // A full page may omit an older customer reply. Let the server decide in that case.
  const waitingForReply = awaitingFirstReply && history.completeWindow &&
    history.messages.some(message => message.senderId === user?.id);
  return {
    conversations, activeConvo, awaitingFirstReply, waitingForReply, unavailableDeepLink,
    selectConversation: id => setSelection({ ownerId: user?.id, id }),
    messages: historyAuthorized ? history.messages : [],
    listLoading: !listMatches,
    listError: listMatches ? list.error : '',
    retryList: listMatches && list.retryable ? reloadList : null,
    reloadList, reconcileHistory, refreshPreviews: () => setPreviewRevision(value => value + 1),
    loadEarlier: historyAuthorized && history.messages.length >= 100 && !history.completeWindow ? loadEarlier : null,
    historyLoading: Boolean(selectedId && !historyMatches),
    historyError: selectedId && historyMatches ? history.error : '',
    retryHistory: historyMatches && history.retryable ? reconcileHistory : null,
    historyAuthorized: historyAuthorized && enabled,
    bookingId: historyAuthorized ? history.bookingId : null,
    requestAvailable: historyAuthorized && history.requestAvailable,
    readOnly: historyAuthorized && !history.permitted,
    cancelledConversation: enabled && historyAuthorized && history.cancelled,
    userId: user?.id,
    draft: realtime.draft, setDraft: realtime.setDraft, sendMessage: realtime.sendMessage,
    canSend: realtime.canSend && !waitingForReply, sending: realtime.pending, sendError: realtime.error,
  };
}
