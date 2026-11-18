import { useCallback, useEffect, useRef, useState } from 'react';
import socket from '../services/socket.js';

export function validPersistedMessage(message) {
  return message && typeof message.id === 'string' && message.id.length > 0 &&
    typeof message.conversationId === 'string' && typeof message.senderId === 'string' &&
    typeof message.content === 'string' && message.content.trim().length > 0 &&
    message.content.length <= 5000 && Number.isFinite(Date.parse(message.sentAt));
}

export function mergeMessages(...groups) {
  const unique = new Map(groups.flat().map(message => [message.id, message]));
  return [...unique.values()].sort((a, b) => Date.parse(a.sentAt) - Date.parse(b.sentAt) || a.id.localeCompare(b.id));
}

const uncertainText = 'Delivery is unconfirmed. Your draft is preserved; no message has been resent. Return to this conversation to check its history.';
let nextSubmissionId = 0;
const waitForReply = 'Wait for the customer to reply before sending another message.';
const authenticationErrors = new Set(['Authentication required', 'Invalid authentication token', 'Invalid or expired authentication token', 'Session expired. Please log in again.']);

// Socket transport only. The existing read integration owns HTTP history and permission checks.
export default function useConversationChat({ enabled, userId, conversationId, counterpartId, authorized, permitted, messages, onMessage, onReconcile, onAuthError }) {
  const [connection, setConnection] = useState({ ownerId: null, connected: false, generation: 0, error: '' });
  const [room, setRoom] = useState({ ownerId: null, id: null, generation: 0, joined: false, error: '' });
  const [drafts, setDrafts] = useState({ ownerId: null, values: {} });
  const [sendState, setSendState] = useState({ ownerId: null, pending: false, error: '' });
  const callbacks = useRef({ onMessage, onReconcile, onAuthError });
  const pending = useRef(null);
  const timer = useRef(null);
  const generation = useRef(0);

  useEffect(() => { callbacks.current = { onMessage, onReconcile, onAuthError }; }, [onMessage, onReconcile, onAuthError]);

  const markUncertain = useCallback(() => {
    if (!pending.current) return;
    pending.current.uncertain = true;
    clearTimeout(timer.current);
    setSendState({ ownerId: userId, pending: true, error: uncertainText });
  }, [userId]);

  const reconcileMessages = useCallback(records => {
    const operation = pending.current;
    if (!operation || operation.ownerId !== userId) return;
    // No submission acknowledgement exists: only a new persisted own message with
    // matching content can confirm an outstanding send. Never infer success from emit().
    const confirmed = records.some(message => validPersistedMessage(message) &&
      message.conversationId === operation.id && message.senderId === userId &&
      message.content === operation.content && !operation.knownIds.has(message.id));
    if (!confirmed) return;
    clearTimeout(timer.current);
    pending.current = null;
    setDrafts(previous => previous.ownerId === userId && previous.values[operation.id]?.trim() === operation.content
      ? { ...previous, values: { ...previous.values, [operation.id]: '' } } : previous);
    setSendState({ ownerId: userId, pending: false, error: '' });
  }, [userId]);

  useEffect(() => {
    if (pending.current && pending.current.ownerId !== userId) pending.current = null;
    if (!enabled) { socket.disconnect(); return; }
    const connect = () => {
      generation.current += 1;
      setConnection({ ownerId: userId, connected: true, generation: generation.current, error: '' });
    };
    const disconnect = () => {
      markUncertain();
      setConnection({ ownerId: userId, connected: false, generation: generation.current, error: 'Chat connection lost. No messages have been automatically resent.' });
    };
    const reject = error => {
      const rejectedAuthentication = authenticationErrors.has(error?.message);
      markUncertain();
      setConnection({ ownerId: userId, connected: false, generation: generation.current, error: rejectedAuthentication
        ? 'Chat authentication was rejected. Please check your session and sign in again.'
        : 'Unable to connect to chat. No messages have been automatically resent.' });
      if (rejectedAuthentication) {
        socket.disconnect(); // Stop retries for a rejected cookie/session.
        callbacks.current.onAuthError();
      }
    };
    const rejectSubmission = data => {
      const operation = pending.current;
      if (data?.event !== 'message:send' || !operation || operation.ownerId !== userId ||
          operation.submissionId !== data.submissionId) return;
      clearTimeout(timer.current);
      pending.current = null;
      const message = typeof data.message === 'string' ? data.message : 'Unable to send the message.';
      setSendState({ ownerId: userId, id: operation.id, pending: false, error: message === waitForReply
        ? "You've already sent a clarification. Please wait for the customer's reply."
        : message });
      callbacks.current.onReconcile();
    };
    socket.on('connect', connect);
    socket.on('disconnect', disconnect);
    socket.on('connect_error', reject);
    socket.on('chat:error', rejectSubmission);
    if (socket.connected) connect(); else socket.connect();
    return () => {
      socket.off('connect', connect);
      socket.off('disconnect', disconnect);
      socket.off('connect_error', reject);
      socket.off('chat:error', rejectSubmission);
      clearTimeout(timer.current);
      // A temporary session check must not make an uncertain send retryable.
      markUncertain();
      socket.disconnect();
    };
  }, [enabled, userId, markUncertain]);

  const connected = enabled && connection.ownerId === userId && connection.connected && socket.connected;
  useEffect(() => {
    if (!connected || !conversationId || !authorized) return;
    const joined = data => {
      if (data?.conversationId !== conversationId || !socket.connected) return;
      setRoom({ ownerId: userId, id: conversationId, generation: connection.generation, joined: true, error: '' });
      // Close the history/join race and recover messages missed during every reconnect.
      callbacks.current.onReconcile();
    };
    const receive = message => {
      if (!validPersistedMessage(message) || message.conversationId !== conversationId ||
          ![userId, counterpartId].includes(message.senderId)) return;
      reconcileMessages([message]);
      callbacks.current.onMessage(message);
    };
    const fail = data => {
      if (!['conversation:join', 'message:send'].includes(data?.event)) return;
      if (data.event === 'message:send' && data.submissionId !== undefined) return;
      // Legacy or unexpected errors cannot confirm the outcome of a particular send.
      markUncertain();
      setRoom({ ownerId: userId, id: conversationId, generation: connection.generation, joined: false,
        error: 'Chat access or sending was refused. Check this conversation again; no message has been automatically resent.' });
      callbacks.current.onReconcile();
    };
    socket.on('conversation:joined', joined);
    socket.on('message:new', receive);
    socket.on('chat:error', fail);
    socket.emit('conversation:join', { conversationId });
    return () => {
      socket.off('conversation:joined', joined);
      socket.off('message:new', receive);
      socket.off('chat:error', fail);
      if (pending.current?.id === conversationId) markUncertain();
      if (socket.connected) socket.emit('conversation:leave', { conversationId });
    };
  }, [connected, connection.generation, conversationId, counterpartId, authorized, userId, markUncertain, reconcileMessages]);

  const joined = connected && room.ownerId === userId && room.id === conversationId && room.generation === connection.generation && room.joined;
  const canSend = Boolean(joined && permitted && authorized);
  const isPending = sendState.ownerId === userId && sendState.pending;
  const draft = drafts.ownerId === userId ? drafts.values[conversationId] || '' : '';
  const setDraft = value => {
    setDrafts(previous => ({ ownerId: userId, values: { ...(previous.ownerId === userId ? previous.values : {}), [conversationId]: value } }));
    setSendState(previous => previous.ownerId === userId && previous.id === conversationId && !previous.pending
      ? { ...previous, error: '' } : previous);
  };
  const sendMessage = () => {
    if (!canSend || !socket.connected || pending.current) return;
    const content = draft.trim();
    if (!content || content.length > 5000) {
      setSendState({ ownerId: userId, pending: false, error: !content ? 'Please enter a message.' : 'Messages must not exceed 5,000 characters.' });
      return;
    }
    const submissionId = ++nextSubmissionId;
    pending.current = { ownerId: userId, id: conversationId, submissionId, content, knownIds: new Set(messages.map(message => message.id)), uncertain: false };
    setSendState({ ownerId: userId, pending: true, error: '' });
    timer.current = setTimeout(() => { markUncertain(); callbacks.current.onReconcile(); }, 15000);
    // volatile prevents disconnected transport buffering and silent delivery after reconnect.
    socket.volatile.emit('message:send', { conversationId, content, submissionId });
  };
  return {
    draft, setDraft, sendMessage, pending: isPending, canSend, reconcileMessages,
    error: (sendState.ownerId === userId && (!sendState.id || sendState.id === conversationId) ? sendState.error : '') ||
      (connection.ownerId === userId ? connection.error : '') ||
      (room.ownerId === userId && room.id === conversationId ? room.error : '') ||
      (authorized && !permitted ? 'This conversation is read-only.' : ''),
  };
}
