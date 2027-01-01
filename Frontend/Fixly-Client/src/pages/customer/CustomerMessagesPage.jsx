import CustomerInbox from './CustomerInbox.jsx';
import ComplaintLink from '../../components/complaints/ComplaintLink.jsx';
import { useEffect } from 'react';
import useCustomerMessages from '../../hooks/useCustomerMessages.js';
import { generatePath, useLocation, useSearchParams } from 'react-router-dom';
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

  const active = chat.historyAuthorized && chat.activeConvo;
  const bookingPath = active && isProviderRequestId(chat.bookingId)
    ? generatePath(ROUTES.providerBookingDetail, { bookingId: chat.bookingId }) : null;
  const jobPath = active && chat.requestAvailable && isProviderRequestId(active.requestId)
    ? generatePath(ROUTES.providerJobDetail, { id: active.requestId }) : null;
  return <CustomerInbox key={chat.userId} chat={chat} provider={{
    conversationId,
    select: id => setSearch(id ? { conversationId: id } : {}, { replace: !id }),
    jobPath, bookingPath,
    complaint: active && <ComplaintLink role={role} type="CONVERSATION" id={active.id} />,
  }} />;
}
