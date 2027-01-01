import { useState, useEffect, useCallback } from 'react';
import { getMerchantDetails, getMerchantTrend } from '../../services/merchantAnalyticsApi';
import { createLogger } from '../../utils/logger';
import { useReloadTracker } from '../../hooks/useReloadTracker';
import { useSyncReload } from '../../hooks/useSyncEvent';
import { ANALYTICS_SYNC_TYPES } from './analyticsSyncTypes';

const logger = createLogger('useMerchantData');

/** Details and 12-month trend for one merchant, reloaded quietly when expense data changes. */
export const useMerchantData = ({ merchantName, period, includeFixedExpenses, isOpen }) => {
  const [merchantDetails, setMerchantDetails] = useState(null);
  const [trendData, setTrendData] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const track = useReloadTracker();

  const reload = useCallback(async (background) => {
    const load = track(background);
    if (!load.quiet) {
      setLoading(true);
      setError(null);
    }

    try {
      const [detailsData, trendDataResult] = await Promise.all([
        getMerchantDetails(merchantName, period, includeFixedExpenses),
        getMerchantTrend(merchantName, 12, includeFixedExpenses)
      ]);
      if (!load.isLatest()) return;

      setMerchantDetails(detailsData);
      setTrendData(trendDataResult || []);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching merchant data:', err);
      if (!load.quiet) setError(err.message || 'Network error. Unable to load merchant details. Please check your connection and try again.');
    } finally {
      if (!load.quiet && load.isLatest()) setLoading(false);
    }
  }, [merchantName, period, includeFixedExpenses, track]);

  useEffect(() => {
    if (isOpen && merchantName) reload();
  }, [isOpen, merchantName, reload]);

  useSyncReload(ANALYTICS_SYNC_TYPES, () => {
    if (isOpen && merchantName) reload(true);
  });

  const reset = () => {
    setMerchantDetails(null);
    setTrendData([]);
    setError(null);
  };

  return { merchantDetails, trendData, loading, error, reload, reset };
};
