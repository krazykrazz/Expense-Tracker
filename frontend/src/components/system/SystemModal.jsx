import { useState, useEffect, useRef } from 'react';
import { useModalContext } from '../../contexts/ModalContext';
import useTabState from '../../hooks/useTabState';
import useActivityLog from '../../hooks/useActivityLog';
import ActivityLogTable from './ActivityLogTable';
import PlaceNameStandardization from '../shared/PlaceNameStandardization';
import { API_ENDPOINTS } from '../../config';
import { formatDateTime } from '../../utils/formatters';
import { createLogger } from '../../utils/logger';
import { authAwareFetch } from '../../utils/fetchProvider';
import './SystemModal.css';

const logger = createLogger('SystemModal');

const SystemModal = () => {
  const { closeSystemModal } = useModalContext();
  const [activeTab, setActiveTab] = useTabState('system-modal-tab', 'backup-info');
  
  // Backup Information tab state
  const [backups, setBackups] = useState([]);
  const [backupMessage, setBackupMessage] = useState({ text: '', type: '' });
  const [backupLoading, setBackupLoading] = useState(false);
  
  // Track timeouts for cleanup on unmount
  const backupMessageTimerRef = useRef(null);
  
  // Misc tab state
  const [showPlaceNameStandardization, setShowPlaceNameStandardization] = useState(false);
  
  // Activity log state (via useActivityLog hook)
  const {
    events: activityEvents,
    loading: activityLoading,
    error: activityError,
    displayLimit,
    hasMore,
    stats: activityStats,
    setDisplayLimit,
    loadMore: handleLoadMore
  } = useActivityLog(50);
  
  // About tab state
  const [versionInfo, setVersionInfo] = useState(null);
  const [dbStats, setDbStats] = useState(null);
  const [healthData, setHealthData] = useState(null);

  // Update check state
  const [updateInfo, setUpdateInfo] = useState(null);

  // Cleanup timers on unmount
  useEffect(() => {
    return () => {
      if (backupMessageTimerRef.current) {
        clearTimeout(backupMessageTimerRef.current);
      }
    };
  }, []);

  // Fetch version info and backup list on mount
  useEffect(() => {
    fetchVersionInfo();
    fetchBackupList();
  }, []);

  // Fetch database stats and health data when About tab is active
  useEffect(() => {
    if (activeTab === 'about') {
      fetchDbStats();
      fetchHealthData();
    }
  }, [activeTab]);

  // Fetch update availability when Updates tab becomes active
  useEffect(() => {
    if (activeTab === 'updates') {
      fetchUpdateInfo();
    }
  }, [activeTab]);

  // ========== Version Info Functions ==========
  
  const fetchVersionInfo = async () => {
    try {
      const response = await authAwareFetch(API_ENDPOINTS.VERSION);
      if (response.ok) {
        const data = await response.json();
        setVersionInfo(data);
      }
    } catch (error) {
      logger.error('Error fetching version info:', error);
      // Silently fail - don't block UI
    }
  };

  // ========== Database Stats Functions ==========
  
  const fetchDbStats = async () => {
    try {
      const response = await authAwareFetch(API_ENDPOINTS.BACKUP_STATS);
      if (response.ok) {
        const data = await response.json();
        setDbStats(data);
      }
    } catch (error) {
      logger.error('Error fetching database stats:', error);
      // Silently fail - don't block UI
    }
  };

  const fetchHealthData = async () => {
    try {
      const response = await authAwareFetch(API_ENDPOINTS.HEALTH);
      if (response.ok) {
        const data = await response.json();
        setHealthData(data);
      }
    } catch (error) {
      logger.error('Error fetching health data:', error);
      // Silently fail - don't block UI
    }
  };

  // ========== Update Check Functions ==========

  const fetchUpdateInfo = async () => {
    try {
      const response = await authAwareFetch(API_ENDPOINTS.VERSION_CHECK_UPDATE);
      if (response.ok) {
        const data = await response.json();
        if (!data.error) {
          setUpdateInfo(data);
        } else {
          setUpdateInfo(null);
        }
      } else {
        setUpdateInfo(null);
      }
    } catch (error) {
      logger.error('Error checking for updates:', error);
      setUpdateInfo(null);
    }
  };

  // ========== Backup Information Functions ==========

  const fetchBackupList = async () => {
    try {
      const response = await authAwareFetch(API_ENDPOINTS.BACKUP_LIST);
      if (!response.ok) throw new Error('Failed to fetch backup list');
      
      const data = await response.json();
      setBackups(data);
    } catch (error) {
      logger.error('Error fetching backups:', error);
    }
  };

  const handleManualBackup = async () => {
    setBackupMessage({ text: 'Creating backup...', type: 'info' });
    setBackupLoading(true);
    
    try {
      const response = await authAwareFetch(API_ENDPOINTS.BACKUP_MANUAL, {
        method: 'POST'
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to create backup');
      }

      const data = await response.json();
      setBackupMessage({ text: `Backup created: ${data.filename}`, type: 'success' });
      fetchBackupList();
      
      if (backupMessageTimerRef.current) clearTimeout(backupMessageTimerRef.current);
      backupMessageTimerRef.current = setTimeout(() => setBackupMessage({ text: '', type: '' }), 5000);
    } catch (error) {
      setBackupMessage({ text: error.message, type: 'error' });
    } finally {
      setBackupLoading(false);
    }
  };

  const handleDownloadBackup = () => {
    window.location.href = API_ENDPOINTS.BACKUP_DOWNLOAD;
  };

  const handleRestoreBackup = async (event) => {
    const file = event.target.files[0];
    if (!file) return;

    if (!window.confirm('⚠️ WARNING: Restoring from backup will replace ALL current data. This cannot be undone. Are you sure?')) {
      event.target.value = '';
      return;
    }

    setBackupMessage({ text: 'Restoring from backup...', type: 'info' });

    const formData = new FormData();
    formData.append('backup', file);

    try {
      const response = await authAwareFetch(API_ENDPOINTS.BACKUP_RESTORE, {
        method: 'POST',
        body: formData
      });

      if (!response.ok) {
        const errorData = await response.json();
        throw new Error(errorData.error || 'Failed to restore backup');
      }

      setBackupMessage({ text: 'Backup restored successfully! Reloading...', type: 'success' });
      
      setTimeout(() => {
        window.location.reload();
      }, 2000);
    } catch (error) {
      logger.error('Restore error:', error);
      setBackupMessage({ text: error.message, type: 'error' });
    }

    // Reset file input
    event.target.value = '';
  };

  const formatFileSize = (bytes) => {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(2) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(2) + ' MB';
  };

  // ========== Render Functions ==========

  const renderBackupInfoTab = () => {
    return (
      <>
        <div className="settings-section">
          <h3>Manual Backup</h3>
          <p>Create a backup right now. Backups include all expenses, income sources, fixed expenses, loans, budgets, investments, invoice files, and configuration data.</p>
          <div className="manual-backup-buttons">
            <button 
              onClick={handleManualBackup} 
              className="backup-button"
              disabled={backupLoading}
            >
              💾 Create Backup Now
            </button>
            <button onClick={handleDownloadBackup} className="download-button">
              📥 Download Backup
            </button>
          </div>
          <small className="backup-hint">Download creates a .tar.gz archive with all data including invoice PDFs.</small>
        </div>

        {backups.length > 0 && (
          <div className="settings-section">
            <h3>Recent Backups</h3>
            <div className="backup-list">
              {backups.map((backup, index) => (
                <div key={index} className="backup-item">
                  <div className="backup-info">
                    <div className="backup-name">{backup.name}</div>
                    <div className="backup-details">
                      {formatFileSize(backup.size)} • {formatDateTime(backup.created)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="settings-section">
          <h3>Restore from Backup</h3>
          <p className="warning-text">⚠️ WARNING: This will replace ALL current data. This action cannot be undone!</p>
          <p className="restore-info">
            Accepts <strong>.tar.gz</strong> archives (recommended - includes invoices) or legacy <strong>.db</strong> files (database only).
          </p>
          <label className="file-upload-button restore-button">
            🔄 Choose Backup File
            <input 
              type="file" 
              accept=".tar.gz,.tgz,.db"
              onChange={handleRestoreBackup}
              style={{ display: 'none' }}
            />
          </label>
        </div>

        {backupMessage.text && (
          <div className={`message ${backupMessage.type}`}>
            {backupMessage.text}
          </div>
        )}
      </>
    );
  };

  const renderMiscTab = () => {
    if (showPlaceNameStandardization) {
      return (
        <PlaceNameStandardization 
          onClose={() => setShowPlaceNameStandardization(false)}
        />
      );
    }

    return (
      <>
        <div className="settings-section">
          <h3>Data Management Tools</h3>
          <p>Miscellaneous tools for managing and cleaning up your expense data.</p>
          
          <div className="misc-tools-list">
            <div className="misc-tool-item">
              <div className="misc-tool-info">
                <h4>🏷️ Standardize Place Names</h4>
                <p>Find and fix inconsistent place names in your expenses (e.g., "Walmart", "walmart", "Wal-Mart")</p>
              </div>
              <button 
                className="misc-tool-button"
                onClick={() => setShowPlaceNameStandardization(true)}
              >
                Open Tool
              </button>
            </div>
          </div>
        </div>
      </>
    );
  };

  const renderActivityLogTab = () => {
    return (
      <ActivityLogTable
        events={activityEvents}
        loading={activityLoading}
        error={activityError}
        displayLimit={displayLimit}
        hasMore={hasMore}
        stats={activityStats}
        onDisplayLimitChange={setDisplayLimit}
        onLoadMore={handleLoadMore}
      />
    );
  };

  const renderAboutTab = () => {
    return (
      <>
        <div className="settings-section">
          <h3>Version Information</h3>
          {versionInfo && (
            <div className="version-info">
              <div className="version-item">
                <strong>Version:</strong> {versionInfo.version}
              </div>
              <div className="version-item">
                <strong>Environment:</strong> {versionInfo.environment}
              </div>
              {versionInfo.docker && (
                <>
                  <div className="version-item">
                    <strong>Docker Tag:</strong> {versionInfo.docker.tag}
                  </div>
                  <div className="version-item">
                    <strong>Build Date:</strong> {new Date(versionInfo.docker.buildDate).toLocaleString()}
                  </div>
                  <div className="version-item">
                    <strong>Git Commit:</strong> {versionInfo.docker.commit}
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {dbStats && (
          <div className="settings-section">
            <h3>Database Statistics</h3>
            <div className="db-stats">
              <div className="db-stat-item">
                <strong>Total Expenses:</strong> {dbStats.expenseCount.toLocaleString()}
              </div>
              <div className="db-stat-item">
                <strong>Total Invoices:</strong> {dbStats.invoiceCount.toLocaleString()}
              </div>
              <div className="db-stat-item">
                <strong>Payment Methods:</strong> {(dbStats.paymentMethodCount || 0).toLocaleString()}
              </div>
              <div className="db-stat-item">
                <strong>Credit Card Statements:</strong> {(dbStats.statementCount || 0).toLocaleString()}
              </div>
              <div className="db-stat-item">
                <strong>Credit Card Payments:</strong> {(dbStats.creditCardPaymentCount || 0).toLocaleString()}
              </div>
              <div className="db-stat-item">
                <strong>Database Size:</strong> {dbStats.databaseSizeMB} MB
              </div>
              <div className="db-stat-item">
                <strong>Invoice Storage:</strong> {dbStats.invoiceStorageSizeMB} MB
              </div>
              <div className="db-stat-item">
                <strong>Backup Storage:</strong> {dbStats.totalBackupSizeMB} MB ({dbStats.backupCount} backups)
              </div>
            </div>
          </div>
        )}

        {healthData && (
          <div className="settings-section">
            <h3>Real-Time Sync</h3>
            <div className="db-stats">
              <div className="db-stat-item">
                <strong>Real-time sync connections:</strong>{' '}
                {healthData.sseConnections === 0
                  ? '0 active'
                  : `${healthData.sseConnections} active`}
              </div>
            </div>
          </div>
        )}

      </>
    );
  };

  // ========== Updates Tab ==========

  const isCurrentVersion = (entryVersion) => {
    if (!versionInfo?.version || !entryVersion) return false;
    const normalized = entryVersion.replace(/^v/, '');
    return normalized === versionInfo.version;
  };

  const renderUpdatesTab = () => {
    return (
      <>
        {updateInfo && updateInfo.updateAvailable && updateInfo.latestVersion && (
          <div className="update-available-banner" data-testid="update-available-banner">
            <div className="update-banner-icon">🎉</div>
            <div className="update-banner-content">
              <strong>A new version is available!</strong>
              <span className="update-banner-version">v{updateInfo.latestVersion}</span>
            </div>
          </div>
        )}
        <div className="settings-section">
          <h3>Recent Updates</h3>
          <div className="changelog">
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.40.1
                {isCurrentVersion('v1.40.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 12, 2026</div>
              <ul className="changelog-items">
                <li>Fixes: recording a statement on a new billing cycle without a PDF; a rejected statement edit no longer deletes the attached PDF; clearer error messages for invalid billing cycle and timezone input; the backup folder setting no longer creates folders outside the data directory; faster handling of unusual upload file names; dependency security updates</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.40.0
                {isCurrentVersion('v1.40.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 11, 2026</div>
              <ul className="changelog-items">
                <li>HELOC draws: link a lender deposit to the loan balance entry it explains; Financial Overview sends one bank connections request instead of three; Plaid spec archived</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.39.1
                {isCurrentVersion('v1.39.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 11, 2026</div>
              <ul className="changelog-items">
                <li>Show balance now works for brokerage (investment-type) accounts such as a Wealthsimple savings account; a fully reimbursed (\.00 out of pocket) expense entered by hand is offered to its matching deposit, and a Paid-by-hand \.00 insurance claim to its payout</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.39.0
                {isCurrentVersion('v1.39.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 11, 2026</div>
              <ul className="changelog-items">
                <li>Savings accounts: show a bank account&#39;s balance on the Financial Overview and count it in net worth (Show balance in Connections); Add accounts to share an account opened since connecting; credit card Cycle/Projected balance fixes already in 1.38.1</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.38.1
                {isCurrentVersion('v1.38.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 11, 2026</div>
              <ul className="changelog-items">
                <li>Credit card Cycle column is now the projected balance at cycle end and Projected Balance is anchored on the last statement, so Current, Cycle and Projected line up; cycle window follows the statement close day; Last statement label and hover hints</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.38.0
                {isCurrentVersion('v1.38.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 9, 2026</div>
              <ul className="changelog-items">
                <li>RESP contributions: record contributions on an investment by hand or from bank transfers in the Import Inbox (two identical RESP transfers suggest one RESP each); fuller activity log entries; nightly property-test timeouts scale with the case count; project cleanup of dead code and stale docs</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.37.2
                {isCurrentVersion('v1.37.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 5, 2026</div>
              <ul className="changelog-items">
                <li>Financial Overview: restores the original bank balance display (green = matches, orange = differs with a hover explanation, none = not linked); stale pills stay readable</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.37.1
                {isCurrentVersion('v1.37.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 5, 2026</div>
              <ul className="changelog-items">
                <li>Calmer Financial Overview: icons and colour only where something needs attention, kids&#39; savings collapsed, one bank-balance time per card, clearer card and account wording, fixes a wrapped bank icon and legend rounding</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.37.0
                {isCurrentVersion('v1.37.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">December 3, 2026</div>
              <ul className="changelog-items">
                <li>Security and reliability hardening: login throttling and session revocation, single-use sync stream tickets, minimal public health output, no raw error text in 500 responses, atomic migrations, safer backup restore, faster analytics, smaller main bundle, CI security scanning</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.36.0
                {isCurrentVersion('v1.36.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 28, 2026</div>
              <ul className="changelog-items">
                <li>Plaid workflow polish: card payments recorded from either side and linked automatically; Not an expense = done; Unlink from bank; stuck-bank strip; one primary action on deposits; split pending charges; Update to amount pre-ticked within 5%</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.35.0
                {isCurrentVersion('v1.35.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 27, 2026</div>
              <ul className="changelog-items">
                <li>RRSP monthly values from the bank, loan payment prompt waits for the bank, unconfirmed loan payment notification, performance and cleanup sweep</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.34.0
                {isCurrentVersion('v1.34.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 26, 2026</div>
              <ul className="changelog-items">
                <li>UI freshness: month title and picker, calm modal headers and banners, quiet row actions, phone filters</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.33.0
                {isCurrentVersion('v1.33.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 25, 2026</div>
              <ul className="changelog-items">
                <li>Bank confirmation on loan payments, Plaid and notifications audit fixes (cross-site request guard), Plaid screens UI review</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.32.2
                {isCurrentVersion('v1.32.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 24, 2026</div>
              <ul className="changelog-items">
                <li>Bank deposits can now be counted as a part payment against a reimbursement entered by hand</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.32.1
                {isCurrentVersion('v1.32.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 23, 2026</div>
              <ul className="changelog-items">
                <li>Per-type Discord notification layouts, zero-count fix, faster Financial window and Annual Summary, dependency updates</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.32.0
                {isCurrentVersion('v1.32.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 23, 2026</div>
              <ul className="changelog-items">
                <li>Discord notifications via Notifiarr for bank problems and backups (Settings → Notifications), a wider Settings window, Plaid audit fixes, CI and release hardening</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.31.0
                {isCurrentVersion('v1.31.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 21, 2026</div>
              <ul className="changelog-items">
                <li>Match one bank charge to several expenses</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.30.1
                {isCurrentVersion('v1.30.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 20, 2026</div>
              <ul className="changelog-items">
                <li>Investment bank balance aligned to the right like a payment method</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.30.0
                {isCurrentVersion('v1.30.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 20, 2026</div>
              <ul className="changelog-items">
                <li>Refunds and repayments applied to expenses from the Import Inbox, and bank balances on linked investments</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.29.0
                {isCurrentVersion('v1.29.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 18, 2026</div>
              <ul className="changelog-items">
                <li>Bank import: Match offers expenses entered a few cents off the bank amount (Match and use the bank amount) and posting-dated CIBC file rows; CIBC file rows pair with pending charges; ignored rows deleted after 2 months; one-off backfills of posted dates and Plaid details; amount changes on settled charges followed; dependency updates</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.28.2
                {isCurrentVersion('v1.28.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 15, 2026</div>
              <ul className="changelog-items">
                <li>Credit card current balance includes pending charges and matches banks that count pending; card details scroll as one area</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.28.1
                {isCurrentVersion('v1.28.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 14, 2026</div>
              <ul className="changelog-items">
                <li>Bank import Inbox: row actions on their own line so the bank description is readable</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.28.0
                {isCurrentVersion('v1.28.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 14, 2026</div>
              <ul className="changelog-items">
                <li>Bank import: Inbox tabs To review and Not expenses, more Plaid fields captured; insurance claims marked Paid by hand take the payout; bank balance as of Plaid fetch; estimated posted dates for Wealthsimple charges settled from the balance</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.27.0
                {isCurrentVersion('v1.27.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 13, 2026</div>
              <ul className="changelog-items">
                <li>Insurance reimbursements from the bank: apply an insurer deposit to one or more claims with per-person shares and undo; zero out-of-pocket for fully reimbursed expenses; Wealthsimple charges not yet in the card balance show as probably pending</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.26.0
                {isCurrentVersion('v1.26.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 12, 2026</div>
              <ul className="changelog-items">
                <li>Mortgage balances rebuilt from payments with interest per payment, mortgage editing, net worth includes the house, chart and projection fixes</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.25.4
                {isCurrentVersion('v1.25.4') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 11, 2026</div>
              <ul className="changelog-items">
                <li>Plaid 2.4 refactors R2 to R8: atomic add as expense, card balances always computed, shared helpers, smaller Plaid modules</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.25.3
                {isCurrentVersion('v1.25.3') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 11, 2026</div>
              <ul className="changelog-items">
                <li>Receipt indicator refreshes after upload, dependency updates (plaid 51 via legacy entry point)</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.25.2
                {isCurrentVersion('v1.25.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 10, 2026</div>
              <ul className="changelog-items">
                <li>Balance check explains recent WS charges that are probably still pending</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.25.1
                {isCurrentVersion('v1.25.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 8, 2026</div>
              <ul className="changelog-items">
                <li>Quieter server log for bank syncs that changed nothing, plus internal Plaid inbox refactor</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.25.0
                {isCurrentVersion('v1.25.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 8, 2026</div>
              <ul className="changelog-items">
                <li>Inbox count badge on the bank icon and bank balances for linked chequing accounts on the Financial page</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.7
                {isCurrentVersion('v1.24.7') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 8, 2026</div>
              <ul className="changelog-items">
                <li>Balance check explains pending charges that post later in the tracker</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.6
                {isCurrentVersion('v1.24.6') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 8, 2026</div>
              <ul className="changelog-items">
                <li>Activity log shows every bank sync that brought something, including balance changes and the sync after a login</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.5
                {isCurrentVersion('v1.24.5') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 8, 2026</div>
              <ul className="changelog-items">
                <li>Wealthsimple pending charges settle when the card balance matches exactly</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.4
                {isCurrentVersion('v1.24.4') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 7, 2026</div>
              <ul className="changelog-items">
                <li>Fix header and accent colours missing in production builds</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.3
                {isCurrentVersion('v1.24.3') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 7, 2026</div>
              <ul className="changelog-items">
                <li>Light mode readability: text and buttons meet WCAG AA contrast across the app</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.2
                {isCurrentVersion('v1.24.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 7, 2026</div>
              <ul className="changelog-items">
                <li>Posted date now follows Plaid after a bank file import, plus Plaid spot check fixes</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.1
                {isCurrentVersion('v1.24.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 7, 2026</div>
              <ul className="changelog-items">
                <li>Keep an entered posted date when the bank only sends the purchase date (Wealthsimple)</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.24.0
                {isCurrentVersion('v1.24.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 7, 2026</div>
              <ul className="changelog-items">
                <li>Posted date follows the bank for card expenses, statement check against the bank, pending turnover warning</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.23.0
                {isCurrentVersion('v1.23.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 7, 2026</div>
              <ul className="changelog-items">
                <li>Record credit card payments from the Import Inbox: a payment paid from a bank account and received on the card becomes one payment, with the paying debit linked. Also fixes payment reminders not clearing after a statement is paid, the payment form defaulting to tomorrow in the evening, and bank syncs colliding with payments</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.22.0
                {isCurrentVersion('v1.22.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 7, 2026</div>
              <ul className="changelog-items">
                <li>Log in again asks the bank for fresh data and opens the login only when the bank needs one; the summary hides inactive payment methods with no spending that month; bank transactions keep the Plaid category</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.21.4
                {isCurrentVersion('v1.21.4') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 6, 2026</div>
              <ul className="changelog-items">
                <li>Log in again for banks that only update after a login, plus fixes from the bank import audit</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.21.3
                {isCurrentVersion('v1.21.3') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 6, 2026</div>
              <ul className="changelog-items">
                <li>Wealthsimple pending charges settle automatically once the card balance shows they posted</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.21.2
                {isCurrentVersion('v1.21.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 6, 2026</div>
              <ul className="changelog-items">
                <li>Dark mode now covers settings, the place name tool, budgets, tax, annual summary and the other finance screens</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.21.1
                {isCurrentVersion('v1.21.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 6, 2026</div>
              <ul className="changelog-items">
                <li>Bank Import suggests known places for bank transactions, and the card balance check explains transactions only in a bank file</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.21.0
                {isCurrentVersion('v1.21.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 5, 2026</div>
              <ul className="changelog-items">
                <li>Bank file import: Wealthsimple and CIBC CSV exports go into the Bank Import inbox and merge with Plaid in either order, keeping the best information</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.20.0
                {isCurrentVersion('v1.20.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 4, 2026</div>
              <ul className="changelog-items">
                <li>Bank data freshness: flags a bank that Plaid has had no new data from for over 12 hours (amber dot, Not updating), and shows when Plaid last updated each bank and how Plaid rates it</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.19.2
                {isCurrentVersion('v1.19.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 4, 2026</div>
              <ul className="changelog-items">
                <li>Financial and credit card views: balance check coloured like the expense list pill and folded into the card view, dark theme fixes, statement amount shown once paid, negative amounts as -$, banner keyboard fix, more balance-check causes</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.19.1
                {isCurrentVersion('v1.19.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 3, 2026</div>
              <ul className="changelog-items">
                <li>Fix: refresh card balances after every bank sync, so the balance check works when a sync brings nothing new</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.19.0
                {isCurrentVersion('v1.19.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 3, 2026</div>
              <ul className="changelog-items">
                <li>Credit card balance check: bank vs tracker balance on the Financial page and card details, with likely causes of a difference (unrecorded refunds, typos, unreviewed charges) and the bank credit limit</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.18.0
                {isCurrentVersion('v1.18.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 3, 2026</div>
              <ul className="changelog-items">
                <li>Plaid: Reconnect for expired bank logins (no new Trial slot), connection-problem alerts (header dot, main-screen notification, status chips), and no duplicates when a disconnected bank is connected again</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.17.0
                {isCurrentVersion('v1.17.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 2, 2026</div>
              <ul className="changelog-items">
                <li>Bank import: pending transactions can be added the day you spend (yellow payment pill) and update automatically when they settle (green); dropped pending charges are flagged for review</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.16.0
                {isCurrentVersion('v1.16.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 2, 2026</div>
              <ul className="changelog-items">
                <li>Bank import: automatic sync (scheduled and on opening the app), bank badge on mapped payment methods, activity log for inbox decisions, mapping changes and sync failures, faster inbox loading</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.15.0
                {isCurrentVersion('v1.15.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 2, 2026</div>
              <ul className="changelog-items">
                <li>Bank import: confirm expected income with bank deposits (or add unplanned deposits as income); bank-confirmed payment methods are coloured green with bank details on hover</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.14.0
                {isCurrentVersion('v1.14.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 2, 2026</div>
              <ul className="changelog-items">
                <li>Bank import (Plaid): connect banks and review transactions in an Import Inbox (add, match, confirm fixed expenses, ignore), with in-app setup; charged-amount matching; fixed expenses linked to payment methods</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.13.1
                {isCurrentVersion('v1.13.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">November 1, 2026</div>
              <ul className="changelog-items">
                <li>Fix Total Debt Trend: include paid-off loans for the months they had balances, carry active loans forward when no monthly balance is entered, and correct the Active Loans count. Make vX.Y.Z image tags immutable in CI.</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.13.0
                {isCurrentVersion('v1.13.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">October 31, 2026</div>
              <ul className="changelog-items">
                <li>Monthly budget plan with planned savings and investments, shown in Cash Flow, Annual Summary and Budget History; budget alert and carry-forward fixes; wider activity log coverage; other tabs now refresh for loans, income, investments, credit cards and people</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.12.0
                {isCurrentVersion('v1.12.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">October 16, 2026</div>
              <ul className="changelog-items">
                <li>Refreshed look: new logo and header, clearer monthly summary, colour-coded expense list, smoother dialogs; dependency and security updates</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.11.0
                {isCurrentVersion('v1.11.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">October 3, 2026</div>
              <ul className="changelog-items">
                <li>Spending and Cash Flow analytics, date-grouped expense list with quick views, custom date range filter, month stepping</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.10.3
                {isCurrentVersion('v1.10.3') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">September 14, 2026</div>
              <ul className="changelog-items">
                <li>Show a recoverable error instead of a blank page when part of the app fails, and shut down cleanly on restart</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.10.2
                {isCurrentVersion('v1.10.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">September 14, 2026</div>
              <ul className="changelog-items">
                <li>Fix a regression where the health check could close the database connection after startup</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.10.1
                {isCurrentVersion('v1.10.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">September 14, 2026</div>
              <ul className="changelog-items">
                <li>Fix a database connection leak and verify backup archives are restorable before reporting success</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.10.0
                {isCurrentVersion('v1.10.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">July 2, 2026</div>
              <ul className="changelog-items">
                <li>Add ability to exclude fuzzy-matched names when standardizing place names; security dependency updates and removal of unused xlsx import.</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.7
                {isCurrentVersion('v1.9.7') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">June 15, 2026</div>
              <ul className="changelog-items">
                <li>Security updates and smarter posting of credit card expenses</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.6
                {isCurrentVersion('v1.9.6') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">June 10, 2026</div>
              <ul className="changelog-items">
                <li>Handle payments after balancing is anchored</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.5
                {isCurrentVersion('v1.9.5') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">June 10, 2026</div>
              <ul className="changelog-items">
                <li>Anchor credit-card current balance to latest billing cycle to prevent historical drift</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.4
                {isCurrentVersion('v1.9.4') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">June 6, 2026</div>
              <ul className="changelog-items">
                <li>Performance fixes</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.3
                {isCurrentVersion('v1.9.3') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">June 6, 2026</div>
              <ul className="changelog-items">
                <li>Mortgage form bug fixes, audit cleanup, performance optimizations</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.2
                {isCurrentVersion('v1.9.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">June 1, 2026</div>
              <ul className="changelog-items">
                <li>Optimizations to support historical data import</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.1
                {isCurrentVersion('v1.9.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">May 31, 2026</div>
              <ul className="changelog-items">
                <li>Fix loan historical-balance discrepancy and mortgage auto-payment balance drift</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.9.0
                {isCurrentVersion('v1.9.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">May 31, 2026</div>
              <ul className="changelog-items">
                <li>Phase 1 UX improvements, CI optimizations, event dedup fix, LOC payment tracking</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.8.0
                {isCurrentVersion('v1.8.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">May 30, 2026</div>
              <ul className="changelog-items">
                <li>UI/UX improvements: code splitting, accessible confirm dialogs, keyboard autocomplete</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.7.1
                {isCurrentVersion('v1.7.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">May 7, 2026</div>
              <ul className="changelog-items">
                <li>Add posted indicator icon on expense rows</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.7.0
                {isCurrentVersion('v1.7.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">May 6, 2026</div>
              <ul className="changelog-items">
                <li>Mortgage rate edit, rate history, projection payment fix</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.6.1
                {isCurrentVersion('v1.6.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">May 2, 2026</div>
              <ul className="changelog-items">
                <li>Fix LOC payment suppression, budget alert overflow, project cleanup</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.6.0
                {isCurrentVersion('v1.6.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">April 18, 2026</div>
              <ul className="changelog-items">
                <li>Mortgage detail view redesign: KPI strip and tabbed layout</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.5.1
                {isCurrentVersion('v1.5.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">March 22, 2026</div>
              <ul className="changelog-items">
                <li>Fix anomaly baseline to use monthly totals</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.5.0
                {isCurrentVersion('v1.5.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">March 21, 2026</div>
              <ul className="changelog-items">
                <li>Actionable anomaly alerts with enriched detection, suppression pipeline, alert prioritization, and redesigned UX</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.4.0
                {isCurrentVersion('v1.4.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">March 14, 2026</div>
              <ul className="changelog-items">
                <li>Frontend component domain grouping</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.3.3
                {isCurrentVersion('v1.3.3') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">March 2, 2026</div>
              <ul className="changelog-items">
                <li>Fix statement balance payment calculation</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.3.2
                {isCurrentVersion('v1.3.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">March 1, 2026</div>
              <ul className="changelog-items">
                <li>Fix loan/mortgage reminder balance status check</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.3.1
                {isCurrentVersion('v1.3.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 28, 2026</div>
              <ul className="changelog-items">
                <li>Fix budget copy-from-previous-month bugs</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.3.0
                {isCurrentVersion('v1.3.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 28, 2026</div>
              <ul className="changelog-items">
                <li>Mortgage balance interest tracking, UI refresh fix</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.2.4
                {isCurrentVersion('v1.2.4') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 28, 2026</div>
              <ul className="changelog-items">
                <li>Anchor-based balance calculation fix for loans and financial overview</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.2.3
                {isCurrentVersion('v1.2.3') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 28, 2026</div>
              <ul className="changelog-items">
                <li>Fix: use calculated balance as source of truth, fix PBT test cleanup</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.2.2
                {isCurrentVersion('v1.2.2') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 27, 2026</div>
              <ul className="changelog-items">
                <li>CI pipeline hardening, health check fixes, script cleanup</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.2.1
                {isCurrentVersion('v1.2.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 27, 2026</div>
              <ul className="changelog-items">
                <li>Fix version upgrade modal stale bundle deferral</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.2.0
                {isCurrentVersion('v1.2.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 27, 2026</div>
              <ul className="changelog-items">
                <li>Auth infrastructure with password gate and session tokens</li>
                <li>Fetch infrastructure consolidation with retry logic and tab ID tracking</li>
                <li>Fix backup restore auth cache staleness and WAL replay bug</li>
                <li>Reduced scheduler and cleanup log noise</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.1.1
                {isCurrentVersion('v1.1.1') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 26, 2026</div>
              <ul className="changelog-items">
                <li>Fix backup SQLITE_MISUSE and posted date PBT race condition</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.1.0
                {isCurrentVersion('v1.1.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 25, 2026</div>
              <ul className="changelog-items">
                <li>Container update detection, version upgrade tracking, remote update checking, UX consistency fixes</li>
              </ul>
            </div>
            <div className="changelog-entry">
              <div className="changelog-version">
                v1.0.0
                {isCurrentVersion('v1.0.0') && <span className="current-version-badge">Current Version</span>}
              </div>
              <div className="changelog-date">February 23, 2026</div>
              <ul className="changelog-items">
                <li>Consolidated ~50 incremental database migrations into single declarative schema module</li>
                <li>Rebased application version from 5.17.5 to 1.0.0</li>
                <li>Removed backward-compatibility fallback patterns in billing cycle repository</li>
                <li>Updated all product documentation to reflect consolidated schema</li>
              </ul>
            </div>
          </div>
        </div>
      </>
    );
  };

  return (
    <div className="modal-overlay" onClick={closeSystemModal}>
      <div className="system-modal" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h2>System Information</h2>
          <button className="close-button" onClick={closeSystemModal}>×</button>
        </div>

        <div className="settings-tabs">
          <button 
            className={`tab-button ${activeTab === 'backup-info' ? 'active' : ''}`}
            onClick={() => setActiveTab('backup-info')}
          >
            Backup Information
          </button>
          <button 
            className={`tab-button ${activeTab === 'activity-log' ? 'active' : ''}`}
            onClick={() => setActiveTab('activity-log')}
          >
            Activity Log
          </button>
          <button 
            className={`tab-button ${activeTab === 'misc' ? 'active' : ''}`}
            onClick={() => setActiveTab('misc')}
          >
            Misc
          </button>
          <button 
            className={`tab-button ${activeTab === 'about' ? 'active' : ''}`}
            onClick={() => setActiveTab('about')}
          >
            About
          </button>
          <button 
            className={`tab-button ${activeTab === 'updates' ? 'active' : ''}`}
            onClick={() => setActiveTab('updates')}
          >
            Updates
          </button>
        </div>

        <div className="modal-content">
          {activeTab === 'backup-info' && (
            <div className="tab-panel">
              {renderBackupInfoTab()}
            </div>
          )}

          {activeTab === 'activity-log' && (
            <div className="tab-panel activity-log-tab">
              {renderActivityLogTab()}
            </div>
          )}

          {activeTab === 'misc' && (
            <div className="tab-panel">
              {renderMiscTab()}
            </div>
          )}

          {activeTab === 'about' && (
            <div className="tab-panel">
              {renderAboutTab()}
            </div>
          )}

          {activeTab === 'updates' && (
            <div className="tab-panel">
              {renderUpdatesTab()}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default SystemModal;
