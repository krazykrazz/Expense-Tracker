import { useState, useEffect, useCallback } from 'react';
import { API_ENDPOINTS } from '../config';
import { createLogger } from '../utils/logger';
import { authAwareFetch } from '../utils/fetchProvider';

const logger = createLogger('useVersionUpgradeCheck');

const LAST_SEEN_VERSION_KEY = 'last_seen_version';

/** "1.40.2" → [1, 40, 2]; null for anything that is not a plain x.y.z version. */
function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version ?? '');
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(a, b) {
  return a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
}

/**
 * The entries to show after an upgrade, newest first: every release after lastSeen up to and including current.
 * Empty when current has no entry (stale bundle). Falls back to current's entry alone when lastSeen is not an older
 * x.y.z version (downgrade, or an unexpected stored value).
 */
function releasesSince(entries, lastSeen, current) {
  const currentEntry = entries.find((entry) => entry.version === current);
  if (!currentEntry) return [];

  const from = parseVersion(lastSeen);
  const to = parseVersion(current);
  if (!from || !to || compareVersions(from, to) >= 0) return [currentEntry];

  return entries.filter((entry) => {
    const version = parseVersion(entry.version);
    return version && compareVersions(version, from) > 0 && compareVersions(version, to) <= 0;
  });
}

/**
 * Hook to check for version upgrades on app load.
 * Fetches current version from /api/version, compares with localStorage,
 * and returns the release notes for every version released since the one last seen.
 *
 * @param {Object} options
 * @param {Array} options.changelogEntries - All changelog entries available
 * @returns {{ showModal: boolean, newVersion: string|null, changelogEntries: Array, handleClose: function }}
 */
function useVersionUpgradeCheck({ changelogEntries = [] } = {}) {
  const [showModal, setShowModal] = useState(false);
  const [newVersion, setNewVersion] = useState(null);
  const [matchedEntries, setMatchedEntries] = useState([]);

  useEffect(() => {
    let cancelled = false;

    async function checkVersion() {
      try {
        const response = await authAwareFetch(API_ENDPOINTS.VERSION);
        if (!response.ok) {
          logger.error('Failed to fetch version', { status: response.status });
          return;
        }

        const data = await response.json();
        const currentVersion = data.version;

        if (!currentVersion) {
          logger.warn('No version in API response');
          return;
        }

        if (cancelled) return;

        let lastSeen;
        try {
          lastSeen = localStorage.getItem(LAST_SEEN_VERSION_KEY);
        } catch (e) {
          logger.warn('localStorage unavailable', e);
          return;
        }

        if (!lastSeen) {
          // First-time user: store current version, don't show modal
          try {
            localStorage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
          } catch (e) {
            logger.warn('Failed to write localStorage', e);
          }
          return;
        }

        if (lastSeen === currentVersion) {
          // Same version, nothing to do
          return;
        }

        // A stale JS bundle served after a container update has no entry for the new version yet: skip the modal
        // and let the refresh banner handle it. last_seen_version is left alone, so the modal shows after reload.
        const entries = releasesSince(changelogEntries, lastSeen, currentVersion);
        if (entries.length === 0) {
          logger.info('No changelog entry for version, deferring modal until bundle refresh', {
            currentVersion,
            lastSeen,
          });
          return;
        }
        if (!cancelled) {
          setNewVersion(currentVersion);
          setMatchedEntries(entries);
          setShowModal(true);
        }
      } catch (error) {
        logger.error('Version check failed', error);
      }
    }

    checkVersion();

    return () => {
      cancelled = true;
    };
  }, [changelogEntries]);

  const handleClose = useCallback(() => {
    setShowModal(false);
    if (newVersion) {
      try {
        localStorage.setItem(LAST_SEEN_VERSION_KEY, newVersion);
      } catch (e) {
        logger.warn('Failed to update localStorage on close', e);
      }
    }
  }, [newVersion]);

  return { showModal, newVersion, changelogEntries: matchedEntries, handleClose };
}

export default useVersionUpgradeCheck;
