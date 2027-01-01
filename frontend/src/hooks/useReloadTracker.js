import { useCallback, useRef } from 'react';

/**
 * Bookkeeping for a loader that also reloads in the background when data changes elsewhere. A background reload of
 * data already on screen must be quiet: no spinner, nothing cleared, and the old data stays if it fails.
 *
 * Call the returned function at the start of every load. `background` must be exactly `true` for a background reload,
 * so a loader can be passed straight to onClick.
 *
 * @returns {(background?: boolean) => {quiet: boolean, isLatest: () => boolean, loaded: () => void}}
 *   `isLatest` is false once a newer load has started; call `loaded` when the data arrived complete.
 */
export function useReloadTracker() {
  const latestRef = useRef(0);
  const loadedRef = useRef(false);

  return useCallback((background) => {
    // A foreground load may be for a different record, so nothing on screen counts as loaded until it succeeds
    if (background !== true) loadedRef.current = false;
    const id = ++latestRef.current;
    return {
      quiet: background === true && loadedRef.current,
      isLatest: () => id === latestRef.current,
      loaded: () => { loadedRef.current = true; }
    };
  }, []);
}

export default useReloadTracker;
