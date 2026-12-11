import { useEffect } from 'react';
import { subscribeCaseUpdates } from '../services/caseUpdates.js';
export function useCaseUpdates(userId, setRefresh) {
  useEffect(() => subscribeCaseUpdates(userId, () => setRefresh(value => value + 1)), [userId, setRefresh]);
}
