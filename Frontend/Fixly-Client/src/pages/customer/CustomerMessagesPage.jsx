import CustomerInbox from './CustomerInbox.jsx';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import { useEffect } from 'react';
import useCustomerMessages, { chatDate } from '../../hooks/useCustomerMessages.js';
import { generatePath, Link, useLocation, useSearchParams } from 'react-router-dom';
import { ROUTES } from '../../utils/routes.js';
import { isProviderRequestId } from '../../api/providerRequestApi.js';

export default function MessagesPage({ role = 'CUSTOMER' } = {}) {
  const provider = role === 'PROVIDER';
  const [search, setSearch] = useSearchParams();
  const { state } = useLocation();
  const inbox = !provider && state?.inbox;
  const conversationId = provider ? search.get('conversationId') : inbox?.id ?? null;
  const chat = useCustomerMessages({ role, conversationId });
  const { unavailableDeepLink } = chat;
  useEffect(() => {
    if (unavailableDeepLink) setSearch({}, { replace: true });
  }, [unavailableDeepLink, setSearch]);

  if (!provider) return <CustomerInbox key={chat.userId} chat={chat} inbox={inbox} />;

  const {
    conversations, activeConvo, selectConversation, messages, listLoading, listError, historyLoading,
    historyError, userId, draft, setDraft, sendMessage, canSend, sending, sendError, awaitingFirstReply, waitingForReply,
    retryList, retryHistory, historyAuthorized, readOnly, cancelledConversation,
  } = chat;
  const select = id => {
    if (provider) setSearch({ conversationId: id });
    else selectConversation(id);
  };
  const requestLink = provider
    ? (activeConvo && isProviderRequestId(activeConvo.requestId)
      ? generatePath(ROUTES.providerJobDetail, { id: activeConvo.requestId }) : ROUTES.providerRequests)
    : ROUTES.requests;
  const listText = listLoading ? 'Loading conversations...' : listError;
  const messageText = activeConvo
    ? (historyLoading ? 'Loading messages...' : historyError || (!cancelledConversation && sendError) || (messages.length === 0 ? 'No messages yet.' : ''))
    : '';
  const handleSendMessage = event => {
    event.preventDefault();
    if (canSend && !sending) sendMessage();
  };

  return (
    <div className="mx-auto max-w-[1000px] space-y-5">
      <div>
        <h1 className="text-2xl sm:text-3xl font-bold text-navy">Messages & Chat</h1>
        <p className="mt-1 text-sm text-muted">{provider ? 'Clarify repair requirements with customers.' : 'Direct communication with your selected service providers.'}</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-[320px_1fr] rounded-xl border border-line bg-white shadow-2xs overflow-hidden min-h-[520px]">
        
        {/* Left: Conversation list */}
        <div className="border-r border-line bg-page/40">
          <div className="p-3.5 border-b border-line bg-white">
            <h2 className="text-xs font-bold text-navy uppercase tracking-wider">Conversations</h2>
          </div>
          <div className="divide-y divide-line overflow-y-auto">
            {listText && (
              <div className="space-y-2 p-4">
                <p className="text-sm text-muted" role={listError ? 'alert' : 'status'}>{listText}</p>
                {retryList && <button type="button" onClick={retryList} className="text-xs font-semibold text-brand hover:underline">Retry inbox</button>}
              </div>
            )}
            {conversations.map((convo) => (
              <button
                key={convo.id}
                type="button"
                onClick={() => select(convo.id)}
                className={`w-full p-4 text-left transition-colors flex items-start gap-3 cursor-pointer ${
                  activeConvo?.id === convo.id ? 'bg-brand-light/60 border-l-4 border-brand' : 'bg-white hover:bg-slate-50'
                }`}
              >
                <div className="flex h-11 w-11 items-center justify-center rounded-full bg-navy text-sm font-bold text-white shrink-0">
                  {convo.counterpartName.charAt(0)}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-bold text-navy truncate">{convo.counterpartName}</span>
                    <span className="text-[11px] text-muted">{convo.time}</span>
                  </div>
                  <p className="text-xs text-brand font-medium truncate">{convo.service}</p>
                  <p className="mt-1 text-xs text-muted truncate">{convo.lastMessage}</p>
                </div>
              </button>
            ))}
          </div>
        </div>

        {/* Right: Active Chat Window */}
        <div className="flex flex-col h-full bg-white">
          
          {/* Header of Active Chat */}
          {activeConvo && (!provider || historyAuthorized) && (
            <div className="p-4 border-b border-line flex items-center justify-between bg-page/30 flex-wrap gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-navy text-sm font-bold text-white">
                  {activeConvo.counterpartName.charAt(0)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-navy flex items-center gap-1.5">
                    {activeConvo.counterpartName}
                    <span hidden className="text-xs text-green-700 font-semibold bg-green-50 px-1.5 py-0.5 rounded border border-green-200"></span>
                  </h3>
                  <p className="text-xs text-muted">{activeConvo.service}</p>
                </div>
              </div>
              <Link
                to={requestLink}
                state={!provider && activeConvo ? { requestId: activeConvo.requestId } : undefined}
                className="text-xs font-semibold text-brand hover:underline"
              >
                {provider && requestLink === ROUTES.providerRequests ? 'Available Jobs' : 'View Request'}
              </Link>
              <ComplaintLink role={role} type="CONVERSATION" id={activeConvo.id} />
            </div>
          )}

          {/* Messages Flow */}
          <div className="flex-1 p-5 overflow-y-auto space-y-3.5 bg-page/10">
            {messageText && <p className="text-sm text-muted" role={!historyLoading && (historyError || sendError) ? 'alert' : 'status'}>{messageText}</p>}
            {retryHistory && <button type="button" onClick={retryHistory} className="text-xs font-semibold text-brand hover:underline">Retry messages</button>}
            {!activeConvo && !listLoading && !listError && !unavailableDeepLink && (
              <div className="flex min-h-64 flex-col items-center justify-center gap-2 px-4 text-center">
                <h3 className="text-sm font-semibold text-navy">No conversations yet.</h3>
                <p className="text-sm text-muted">{provider
                  ? 'Open an available job and choose Ask Customer to start a conversation.'
                  : 'Your conversations with service providers will appear here.'}</p>
                {provider && <Link to={ROUTES.providerRequests} className="mt-1 text-sm font-semibold text-brand hover:underline">Available Jobs</Link>}
              </div>
            )}
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col max-w-[80%] ${
                  msg.senderId === userId ? 'ml-auto items-end' : 'mr-auto items-start'
                }`}
              >
                <div
                  className={`rounded-2xl px-4 py-2.5 text-sm ${
                    msg.senderId === userId
                      ? 'bg-brand text-white rounded-br-xs'
                      : 'bg-white border border-line text-ink rounded-bl-xs shadow-2xs'
                  }`}
                >
                  {msg.content}
                </div>
                <span className="mt-1 text-[10px] text-muted px-1">{chatDate(msg.sentAt)}</span>
              </div>
            ))}
            {cancelledConversation && (
              <aside role="status" className="mx-auto max-w-md rounded-lg border border-line bg-page px-4 py-3 text-center">
                <p className="text-sm font-semibold text-navy">This repair request was cancelled.</p>
                <p className="mt-1 text-xs text-muted">This conversation is closed. Previous messages are still available.</p>
              </aside>
            )}
          </div>

          {awaitingFirstReply && (
            <p role="status" className="px-4 pb-2 text-xs text-muted">
              {waitingForReply
                ? "You've already sent a clarification. Please wait for the customer's reply."
                : 'You can send one clarification before the customer replies.'}
            </p>
          )}

          {/* Input Bar */}
          {!readOnly && (!provider || historyAuthorized) && (
            <form onSubmit={handleSendMessage} className="p-3 border-t border-line flex gap-2 bg-white">
              <input
                type="text"
                value={draft}
                onChange={event => setDraft(event.target.value)}
                disabled={!canSend || sending}
                aria-label="Message"
                placeholder="Type your message..."
                className="flex-1 rounded-xl border border-line px-4 py-2.5 text-sm text-ink outline-none focus:border-brand"
              />
              <button
                type="submit"
                disabled={!canSend || sending}
                className="rounded-xl bg-brand px-5 py-2.5 text-sm font-bold text-white hover:bg-[#1648a0] transition-colors cursor-pointer"
              >
                Send
              </button>
            </form>
          )}

        </div>

      </div>
    </div>
  );
}
