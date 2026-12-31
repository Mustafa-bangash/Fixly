import { useEffect, useState } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { restoreSession, selectCurrentUser } from '../store/authSlice.js';
import { getCompletedRepair } from '../api/repairRequestApi.js';
import { loadCompletedHistory, historyError, validCompletedRepair } from '../utils/completedHistory.js';

export default function useCompletedHistory(repairId) {
  const user = useSelector(selectCurrentUser), dispatch = useDispatch();
  const [attempt, setAttempt] = useState(0);
  const [list, setList] = useState({ ownerId: null, attempt: -1, records: [], error: '' });
  const [selection, setSelection] = useState(repairId ? { ownerId: user?.id, id: repairId } : null);
  const [detailAttempt, setDetailAttempt] = useState(0);
  const [ratingRefresh, setRatingRefresh] = useState(0);
  const [detail, setDetail] = useState({ ownerId: null, id: null, attempt: -1, record: null, error: '' });
  useEffect(() => {
    const refresh = () => setAttempt(value => value + 1);
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id) return () => controller.abort();
    loadCompletedHistory(controller.signal).then(records => {
      if (!controller.signal.aborted) setList({ ownerId: user.id, attempt, records, error: '' });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setList({ ownerId: user.id, attempt, records: [], error: historyError(error) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, attempt, dispatch]);
  const selectedId = selection?.ownerId === user?.id ? selection.id : null;
  useEffect(() => {
    const controller = new AbortController();
    if (!user?.id || !selectedId) return () => controller.abort();
    getCompletedRepair(selectedId, controller.signal).then(result => {
      if (!validCompletedRepair(result?.request) || result.request.id !== selectedId) throw new Error('Invalid completed repair');
      if (!controller.signal.aborted) setDetail({ ownerId: user.id, id: selectedId, attempt: detailAttempt, record: result.request, error: '' });
    }).catch(error => {
      if (controller.signal.aborted) return;
      setDetail({ ownerId: user.id, id: selectedId, attempt: detailAttempt, record: null, error: historyError(error, true) });
      if (error.response?.status === 401) dispatch(restoreSession());
    });
    return () => controller.abort();
  }, [user?.id, selectedId, detailAttempt, ratingRefresh, dispatch]);
  const listMatches = list.ownerId === user?.id && list.attempt === attempt;
  const detailMatches = detail.ownerId === user?.id && detail.id === selectedId &&
    detail.attempt === detailAttempt;
  return {
    userId: user?.id, records: listMatches ? list.records : [], loading: !listMatches, error: listMatches ? list.error : '',
    showDetails: Boolean(selectedId), detailRecord: detailMatches ? detail.record : null,
    detailLoading: Boolean(selectedId && !detailMatches), detailError: detailMatches ? detail.error : '',
    openDetails: id => { setSelection({ ownerId: user?.id, id }); setDetailAttempt(value => value + 1); },
    refreshReviews: () => {
      setAttempt(value => value + 1);
      setRatingRefresh(value => value + 1);
    },
    closeDetails: () => setSelection(null),
  };
}
