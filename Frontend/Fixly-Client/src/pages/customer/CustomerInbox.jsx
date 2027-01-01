import CustomerBack from '../../components/common/CustomerBack.jsx';
import { useMessageUnread, useVisibleReads } from '../../hooks/useMessageUnread.js';
import { useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { complaintLink } from '../../utils/complaints.js';
import { ROUTES } from '../../utils/routes.js';

const link = 'inline-flex min-h-11 items-center text-sm font-semibold text-navy underline underline-offset-4 hover:text-brand';
const clock = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hour12: true });
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const shortDay = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' });

function timestamp(value, preview = false) {
  const time = Date.parse(value);
  if (!Number.isFinite(time)) return null;
  const exact = new Date(time).toLocaleString();
  const format = preview && day.format(time) !== day.format(new Date()) ? shortDay : clock;
  return <time dateTime={value} title={exact} aria-label={exact}>{format.format(time)}</time>;
}

function avatar(conversation, provider) {
  const photo = provider ? conversation.customer?.profilePhotoUrl : conversation.provider?.user?.profilePhotoUrl;
  const names = conversation.counterpartName.trim().split(/\s+/);
  const initials = (names[0][0] + (names.length > 1 ? names.at(-1)[0] : '')).toUpperCase();
  return (
    <span aria-hidden="true" className="relative flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-navy text-sm font-semibold text-white">
      {initials}
      {/^https:\/\//i.test(photo) && <img key={photo} src={photo} alt="" loading="lazy" referrerPolicy="no-referrer"
        className="absolute inset-0 size-full object-cover" onError={event => { event.currentTarget.hidden = true; }} />}
    </span>
  );
}

function messageRows(messages, userId, provider) {
  let previousDay;
  return messages.flatMap((message, index) => {
    const time = Date.parse(message.sentAt);
    const label = Number.isFinite(time) ? day.format(time) : '';
    const divider = label && label !== previousDay;
    previousDay = label;
    const own = message.senderId === userId;
    return [
      divider && <p key={'date-' + message.id} className="py-1 text-center text-xs font-medium text-muted">{label}</p>,
      <div key={message.id} data-incoming={own || (provider ? message.providerUnread : message.customerUnread) === false ? undefined : index} className={`flex w-fit max-w-[88%] flex-col lg:max-w-[75%] ${own ? 'ml-auto items-end' : 'mr-auto items-start'}`}>
        <p className={`max-w-full whitespace-pre-wrap rounded-2xl px-3.5 py-2.5 text-[15px] leading-6 [overflow-wrap:anywhere] ${own
          ? 'bg-brand text-white rounded-br-xs' : 'rounded-bl-xs border border-line bg-white text-ink'}`}>
          <span className="sr-only">{own ? 'You' : provider ? 'Customer' : 'Provider'}: </span>{message.content}
        </p>
        <span className="mt-1 px-1 text-xs text-muted">{timestamp(message.sentAt)}</span>
      </div>,
    ];
  });
}

// Follow the newest messages only while the reader is at the bottom. Keep the
// last position through a focus refresh or a mobile trip back to the inbox.
function useMessageScroll(id, messages, mobileOpen) {
  const log = useRef(null);
  const position = useRef({ id: null, follow: true, top: 0 });
  useLayoutEffect(() => {
    const element = log.current;
    if (!element || !id || !messages.length) return;
    if (position.current.id !== id) position.current = { id, follow: true, top: 0 };
    const restore = () => {
      if (element.clientHeight) element.scrollTop = position.current.follow ? element.scrollHeight : position.current.top;
    };
    restore();
    const observer = new ResizeObserver(restore);
    observer.observe(element);
    return () => observer.disconnect();
  }, [id, messages, mobileOpen]);
  function remember(event) {
    const element = event.currentTarget;
    if (!element.clientHeight || !messages.length) return;
    position.current = { id, top: element.scrollTop, follow: element.scrollHeight - element.clientHeight - element.scrollTop < 48 };
  }
  return { ref: log, onScroll: remember };
}

function EarlierMessages({ load }) {
  const [state, setState] = useState('');
  const controller = useRef(null);
  useLayoutEffect(() => () => controller.current?.abort(), []);
  async function earlier() {
    controller.current = new AbortController();
    const { signal } = controller.current;
    setState('loading');
    try {
      await load(signal);
      if (!signal.aborted) setState('');
    } catch {
      if (!signal.aborted) setState('failed');
    }
  }
  return <button type="button" className={link} onClick={earlier} disabled={state === 'loading'}>
    {state === 'loading' ? 'Loading…' : state === 'failed' ? 'Retry earlier messages' : 'Load earlier messages'}
  </button>;
}

export default function CustomerInbox({ chat, inbox, provider }) {
  const {
    conversations, activeConvo: active, selectConversation, messages, listLoading, listError, historyLoading,
    historyError, userId, draft, setDraft, sendMessage, canSend, sending, sendError,
    retryList, retryHistory, readOnly, cancelledConversation,
  } = chat;
  const [search, setSearch] = useState(inbox?.search ?? '');
  const [customerThread, setOpened] = useState(inbox?.id ?? null);
  const opened = provider ? provider.conversationId : customerThread;
  const mobileOpen = Boolean(active && opened === active.id);
  const back = useRef(null);
  const selected = useRef(null);
  const panel = useRef(null);
  const composer = useRef(null);
  const unread = useMessageUnread(userId, Boolean(provider));
  const log = useMessageScroll(active?.id, messages, mobileOpen);
  useVisibleReads(log.ref, userId, active?.id, messages, chat.historyAuthorized && !historyLoading, Boolean(provider));
  const previousCounts = useRef(new Map());
  useLayoutEffect(() => {
    if (!unread || listLoading || listError) return;
    const previous = previousCounts.current;
    previousCounts.current = unread.counts;
    // Other rooms do not receive the active conversation's socket events.
    let refreshPreviews = false;
    for (const [id, count] of unread.counts) {
      if (count <= (previous.get(id) || 0)) continue;
      if (!conversations.some(row => row.id === id)) {
        if (provider) chat.refreshPreviews();
        else chat.reloadList();
        return;
      }
      if (provider && id !== active?.id) refreshPreviews = true;
      if (id === active?.id && chat.historyAuthorized && !historyLoading) chat.reconcileHistory();
    }
    if (refreshPreviews) chat.refreshPreviews();
  }, [active?.id, chat, conversations, historyLoading, listError, listLoading, unread, provider]);
  const query = search.trim().toLowerCase();
  const visible = conversations.filter(row => [row.counterpartName, row.service, provider ? undefined : row.request?.description]
    .some(value => value?.toLowerCase().includes(query)));

  useLayoutEffect(() => {
    if (!mobileOpen || !back.current?.offsetWidth) return;
    back.current.focus({ preventScroll: true });
    panel.current.scrollIntoView({ block: 'nearest' });
  }, [mobileOpen, opened]);

  useLayoutEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport || !panel.current) return;
    const element = panel.current;
    // Mobile keyboards can shrink only the visual viewport, leaving dvh unchanged.
    function fitKeyboard() {
      const editing = document.activeElement === composer.current ||
        (element.contains(document.activeElement) && document.activeElement.type === 'search');
      if (!editing || viewport.scale !== 1 || viewport.height >= window.innerHeight - 100) {
        element.style.removeProperty('height');
        return;
      }
      const header = document.querySelector('header')?.offsetHeight || 0;
      const available = viewport.height - header - 16;
      element.style.height = Math.max(224, available) + 'px';
      const bottom = element.getBoundingClientRect().bottom - viewport.offsetTop;
      window.scrollBy(0, bottom - viewport.height + 8);
    }
    viewport.addEventListener('resize', fitKeyboard);
    element.addEventListener('focusin', fitKeyboard);
    element.addEventListener('focusout', fitKeyboard);
    return () => {
      viewport.removeEventListener('resize', fitKeyboard);
      element.removeEventListener('focusin', fitKeyboard);
      element.removeEventListener('focusout', fitKeyboard);
      element.style.removeProperty('height');
    };
  }, [mobileOpen, listLoading]);

  const description = provider ? undefined : active?.request?.description;
  const wrapper = provider ? 'mx-auto max-w-[1080px] space-y-4' : '-mx-1 space-y-6 pt-1 sm:mx-0';
  const heading = provider ? 'text-3xl font-bold tracking-tight text-navy' : 'text-2xl font-semibold tracking-tight text-navy sm:text-4xl';
  if (!conversations.length) return (
    <div className={wrapper}>
      <h1 className={heading}>Messages</h1>
      {provider && !listLoading && !listError ? (
        <section className="mx-auto flex max-w-xl flex-col items-center rounded-xl border border-line bg-white px-5 py-7 text-center sm:py-8">
          <svg aria-hidden="true" className="mb-3 size-9 text-brand" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M5 4h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6 4V6a2 2 0 0 1 2-2Z" />
            <path d="M8 9h8m-8 4h5" />
          </svg>
          <h2 className="text-xl font-bold text-navy">No conversations yet</h2>
          <p className="mt-1 max-w-sm text-sm leading-6 text-muted">Open an available job to discuss repair requirements with a customer.</p>
          <Link to={ROUTES.providerRequests} className="mt-4 inline-flex min-h-11 items-center rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-navy">Browse available jobs</Link>
        </section>
      ) : <div className="rounded-xl border border-line bg-white p-5 text-sm text-muted">
        <p role={listError ? 'alert' : 'status'}>{listLoading ? 'Loading conversations...' : listError || 'No conversations yet.'}</p>
        {retryList && <button type="button" onClick={retryList} className={link}>Retry inbox</button>}
      </div>}
    </div>
  );

  const destination = provider ? provider.bookingPath || provider.jobPath : ROUTES.requests;
  return (
    <div className={wrapper}>
      <h1 className={`${heading} ${mobileOpen ? 'max-md:sr-only max-md:mb-0' : ''}`}>Messages</h1>
      <div ref={panel} className={`grid min-w-0 grid-cols-1 grid-rows-1 overflow-hidden rounded-xl border border-line bg-white md:grid-cols-[minmax(17rem,32%)_minmax(0,1fr)] md:h-[clamp(15rem,calc(100dvh-14rem),42rem)] ${mobileOpen ? 'h-[max(14rem,calc(100dvh-7rem))]' : 'h-[clamp(12rem,calc(100dvh-12rem),42rem)]'}`}>
        <section aria-label="Conversations" className={`min-h-0 min-w-0 flex-col border-line md:flex md:border-r ${mobileOpen ? 'hidden' : 'flex'}`}>
          <div className="shrink-0 border-b border-line p-3">
            <label className="flex min-h-11 items-center gap-2 rounded-lg border border-line bg-white px-3 text-muted focus-within:ring-2 focus-within:ring-brand">
              <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="2" fill="none"><circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" /></svg>
              <input type="search" aria-label="Search conversations" placeholder="Search conversations" value={search}
                onChange={event => setSearch(event.target.value)} className="min-w-0 flex-1 text-ink outline-none placeholder:text-muted md:text-sm" />
            </label>
          </div>
          <div className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-y-contain">
            {!visible.length && <p role="status" className="p-4 text-sm text-muted">No matching conversations.</p>}
            {visible.map(row => {
              const current = active?.id === row.id;
              const count = unread?.counts.get(row.id);
              const context = [row.service, provider ? undefined : row.request?.description].filter(Boolean).join(' · ');
              return (
                <button type="button" key={row.id} ref={current ? selected : undefined} aria-pressed={current}
                  onClick={() => {
                    if (provider) provider.select(row.id);
                    else { selectConversation(row.id); setOpened(row.id); }
                  }}
                  className="relative flex w-full items-start gap-3 px-3 py-2.5 text-left hover:bg-page focus-visible:-outline-offset-4 aria-pressed:bg-navy-light aria-pressed:before:absolute aria-pressed:before:inset-y-2 aria-pressed:before:left-0 aria-pressed:before:w-[3px] aria-pressed:before:rounded-r-full aria-pressed:before:bg-navy lg:px-4 lg:py-3">
                  {avatar(row, provider)}
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className={provider && count > 0 ? 'truncate font-bold text-navy' : 'truncate font-semibold text-navy'}>{row.counterpartName}</span>
                      <span className="shrink-0 text-xs text-muted"> {count > 0 && <span className="mr-1 inline-block rounded-full bg-brand px-1.5 leading-5 text-white" aria-label={count + (count === 1 ? ' unread message' : ' unread messages')}>{count}</span>}{timestamp(row.messages[0]?.sentAt, true)}</span>
                    </span>
                    <span title={context} className="block truncate text-sm text-muted">{context}</span>
                    <span className="mt-1 block truncate text-sm text-muted">{row.lastMessage || 'No messages yet.'}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section aria-label="Conversation" className={`min-h-0 min-w-0 flex-col md:flex ${mobileOpen ? 'flex' : 'hidden'}`}>
          {!active ? <p className="m-auto p-5 text-sm text-muted">Select a conversation to view messages.</p> : <>
            <div key={active.id} className="grid shrink-0 grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 border-b border-line px-3 pb-2 md:px-4 md:py-3">
              <CustomerBack ref={back} className="justify-self-start md:hidden" onClick={() => {
                if (provider) provider.select(null);
                else setOpened(null);
                requestAnimationFrame(() => selected.current?.focus());
              }}>Back to messages</CustomerBack>
              <div className="flex min-w-0 items-center gap-2 max-md:col-span-2 max-md:col-start-1 max-md:row-start-2 lg:gap-3">
                {avatar(active, provider)}
                <div className="min-w-0 flex-1">
                  <h2 className="truncate font-semibold text-navy" title={active.counterpartName}>{active.counterpartName}</h2>
                  <p className="truncate text-sm text-muted" title={description}>{active.service}{description && ' · ' + description}</p>
                </div>
              </div>
              {destination && <Link to={destination} state={provider ? undefined : { requestId: active.requestId }} className={link + ' justify-self-end max-md:col-span-2 max-md:col-start-2 max-md:row-start-1'}>{provider?.bookingPath ? 'View booking' : provider ? 'View job' : 'View request'}</Link>}
              {(!provider || provider.complaint) && <details className="relative justify-self-end max-md:col-start-3 max-md:row-start-2" onBlur={event => {
                if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
              }} onKeyDown={event => {
                if (event.key === 'Escape') {
                  event.currentTarget.open = false;
                  event.currentTarget.querySelector('summary').focus();
                }
              }}>
                <summary aria-label="Conversation actions" className="flex size-11 cursor-pointer list-none items-center justify-center rounded-lg text-navy hover:bg-page focus-visible:outline-2 focus-visible:outline-brand [&::-webkit-details-marker]:hidden">
                  <svg aria-hidden="true" width="22" height="6" fill="currentColor"><circle cx="3" cy="3" r="2"/><circle cx="11" cy="3" r="2"/><circle cx="19" cy="3" r="2"/></svg>
                </summary>
                {provider ? <div className="absolute right-0 z-10 w-52 rounded-lg border border-line bg-white px-3 py-1 shadow-sm">{provider.complaint}</div> :
                <Link className="absolute right-0 z-10 flex min-h-12 w-52 items-center rounded-lg border border-line bg-white px-3 text-sm font-semibold text-navy shadow-sm hover:underline"
                  state={{ inbox: { id: active.id, search } }}
                  to={complaintLink('customer', 'CONVERSATION', active.id)}>Submit a private complaint</Link>}
              </details>}
            </div>
            <div {...log} role="log" aria-label="Messages" tabIndex={0} className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-y-contain bg-page p-3 focus-visible:-outline-offset-4 sm:p-5">
              {historyLoading && !messages.length && <p role="status" className="text-sm text-muted">Loading messages...</p>}
              {historyError && <p role="alert" className="text-sm text-danger">{historyError}</p>}
              {retryHistory && <button type="button" onClick={retryHistory} className={link}>Retry messages</button>}
              {!historyLoading && !historyError && !messages.length && <p role="status" className="text-sm text-muted">No messages yet.</p>}
              {chat.loadEarlier && <EarlierMessages key={active.id} load={chat.loadEarlier} />}
              {messageRows(messages, userId, provider)}
            </div>
            {readOnly ? <div role="status" className="shrink-0 border-t border-line p-3 text-center text-sm text-muted">
              {cancelledConversation ? 'This repair request was cancelled. This conversation is closed. Previous messages are still available.' : 'This conversation is read-only.'}
            </div> : !historyError && (!provider || chat.historyAuthorized) && <div className="shrink-0 border-t border-line p-3">
              {provider && chat.awaitingFirstReply && !sendError && <p role="status" id="clarification" className="mb-2 text-sm text-muted">
                {chat.waitingForReply ? 'Waiting for the customer to reply.' : 'You can send one clarification before the customer replies.'}
              </p>}
              {provider && !historyLoading && !canSend && !chat.waitingForReply && !sendError &&
                <p role="status" className="mb-2 text-sm text-muted">Connecting to chat…</p>}
              {sendError && !historyLoading && <p role="alert" className="mb-2 text-sm text-danger [overflow-wrap:anywhere]">{sendError}</p>}
              <form className="flex items-center gap-2" onSubmit={event => {
                event.preventDefault();
                if (canSend && !sending) sendMessage();
              }}>
                <input ref={composer} type="text" aria-label="Message" placeholder="Write a message..." value={draft}
                  aria-describedby={provider && chat.awaitingFirstReply && !sendError ? 'clarification' : undefined}
                  onChange={event => setDraft(event.target.value)} disabled={!canSend || sending}
                  className="min-h-11 min-w-0 flex-1 rounded-lg border border-line px-3 text-base text-ink outline-none placeholder:text-muted focus:ring-2 focus:ring-brand disabled:bg-page" />
                <button type="submit" disabled={!canSend || sending}
                  className="min-h-11 rounded-lg bg-brand px-4 text-sm font-semibold text-white hover:bg-navy disabled:opacity-60">
                  {sending && !sendError ? 'Sending…' : 'Send'}
                </button>
              </form>
            </div>}
          </>}
        </section>
      </div>
    </div>
  );
}
