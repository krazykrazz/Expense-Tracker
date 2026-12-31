import { useEffect, useRef } from 'react';

/**
 * Run a callback when another tab/device changes one of the given entity types. For screens whose reads aren't
 * queries yet; useDataSync invalidates the queries itself.
 *
 * @param {string|string[]} entityTypes - routing keys to react to
 * @param {(entityType: string) => void} callback - called with the matching entity type
 */
export function useSyncEvent(entityTypes, callback) {
  const callbackRef = useRef(callback);
  useEffect(() => {
    callbackRef.current = callback;
  });

  const typesKey = [].concat(entityTypes).join(',');
  useEffect(() => {
    const types = new Set(typesKey.split(','));
    const handleSyncEvent = (event) => {
      const entityType = event.detail?.entityType;
      if (types.has(entityType)) {
        callbackRef.current(entityType);
      }
    };
    window.addEventListener('syncEvent', handleSyncEvent);
    return () => window.removeEventListener('syncEvent', handleSyncEvent);
  }, [typesKey]);
}

/**
 * Like useSyncEvent for a screen that reloads everything whatever changed: types that arrive together (all of them,
 * when a hidden tab returns) end in one call.
 *
 * @param {string|string[]} entityTypes - routing keys to react to
 * @param {() => void} reload
 */
export function useSyncReload(entityTypes, reload) {
  const reloadRef = useRef(reload);
  useEffect(() => {
    reloadRef.current = reload;
  });

  const timerRef = useRef(null);
  useEffect(() => () => clearTimeout(timerRef.current), []);

  useSyncEvent(entityTypes, () => {
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => reloadRef.current(), 0);
  });
}

export default useSyncEvent;
