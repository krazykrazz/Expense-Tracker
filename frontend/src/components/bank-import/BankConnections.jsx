import { useState, useEffect, useCallback } from 'react';
import { getBankConnections, disconnectBank, mapBankAccount, linkBankAccountInvestment, setBankAccountShowBalance, syncBanks, getFileAccounts } from '../../services/plaidApi';
import { NONE_LOADED, useActivePaymentMethods } from '../../queries/paymentMethods';
import { getAllInvestments } from '../../services/investmentApi';
import { useSyncEvent } from '../../hooks/useSyncEvent';
import AutoSyncSettings from './AutoSyncSettings';
import BankConnectionCard from './connections/BankConnectionCard';
import FileImports from './connections/FileImports';
import { usePlaidLinkFlow } from './connections/usePlaidLinkFlow';
import { MAPPABLE_TYPES, describeSync } from './connections/connectionStatus';

/**
 * Connections tab. With Plaid configured: connect banks with Plaid Link, map accounts to payment methods (investment
 * accounts to investments), sync, disconnect, and import bank files into cards Plaid can't connect (spec 2.9).
 * Without Plaid keys only the file imports are shown, and Plaid's Link script (usePlaidLink loads it from Plaid's CDN
 * whenever the hook runs) is never loaded.
 */
const BankConnections = ({ status, onStatusChange }) => (
  status.enabled
    ? <PlaidBankConnections status={status} onStatusChange={onStatusChange} />
    : <FileOnlyConnections onStatusChange={onStatusChange} />
);

const onlyMappable = (methods) => methods.filter(m => MAPPABLE_TYPES.includes(m.type));

/** The payment methods a bank account can be mapped to. */
const useMappableMethods = () => {
  const query = useActivePaymentMethods({ select: onlyMappable });
  return {
    paymentMethods: query.data ?? NONE_LOADED,
    methodsLoading: query.isPending,
    methodsError: query.isLoadingError ? query.error.message : null
  };
};

/** Loads what the file imports need: the cards that can take a file, and the ones already imported from files. */
const useFileImportData = () => {
  const [fileAccounts, setFileAccounts] = useState([]);
  const { paymentMethods, methodsLoading, methodsError } = useMappableMethods();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const load = useCallback(async (signal) => {
    try {
      const { accounts } = await getFileAccounts({ signal });
      if (signal?.aborted) return;
      setFileAccounts(accounts);
      setError(null);
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  useSyncEvent('plaid', () => { load(); });

  return {
    fileAccounts,
    paymentMethods,
    loading: loading || methodsLoading,
    error: error ?? methodsError,
    reload: () => load()
  };
};

const FileOnlyConnections = ({ onStatusChange }) => {
  const { fileAccounts, paymentMethods, loading, error, reload } = useFileImportData();
  const [message, setMessage] = useState(null);

  if (loading) return <div className="bank-import-empty">Loading…</div>;

  return (
    <div className="bank-connections">
      <div className="bank-import-muted" data-testid="plaid-not-configured">
        Plaid isn&apos;t configured (Settings → Bank Import), so banks can&apos;t be connected. Bank files can still be imported below.
      </div>
      {error && <div className="bank-import-error" role="alert">{error}</div>}
      {message && <div className="bank-import-message" role="status">{message}</div>}
      <FileImports
        paymentMethods={paymentMethods}
        mappedPaymentMethodIds={new Set()}
        fileAccounts={fileAccounts}
        onImported={(text) => {
          setMessage(text);
          reload();
          // The Inbox count in the header
          onStatusChange();
        }}
      />
    </div>
  );
};

const PlaidBankConnections = ({ status, onStatusChange }) => {
  const [loadedItems, setItems] = useState([]);
  const [fileAccounts, setFileAccounts] = useState([]);
  const { paymentMethods, methodsLoading, methodsError } = useMappableMethods();
  // Without the methods, every account would look unmapped
  const items = methodsError ? [] : loadedItems;
  const [investments, setInvestments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [message, setMessage] = useState(null);
  // Bank account whose "Import file" panel is open (one at a time)
  const [importAccountId, setImportAccountId] = useState(null);
  // Account whose payment-method mapping is being saved (its select is locked so changes can't race)
  const [mappingId, setMappingId] = useState(null);

  const load = useCallback(async (signal) => {
    try {
      const [{ items: loaded }, { accounts }, loadedInvestments] = await Promise.all([
        getBankConnections({ signal }),
        // Only the file imports need this: a failure there must not hide the connections
        getFileAccounts({ signal }).catch((err) => {
          if (err.name === 'AbortError') throw err;
          return { accounts: [] };
        }),
        // Only the investment dropdown needs these: a failure there must not hide the connections
        getAllInvestments().catch(() => [])
      ]);
      if (signal?.aborted) return;
      setItems(loaded);
      setFileAccounts(accounts);
      setInvestments(loadedInvestments || []);
      setError(null);
    } catch (err) {
      if (err.name !== 'AbortError') setError(err.message);
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  // Automatic sync finished (new "Last synced" times, errors)
  useSyncEvent('plaid', () => { load(); });

  const reload = useCallback(() => load(), [load]);
  const trial = status.trial;
  const { linkOpen, connect, reconnect, addAccounts, loginAgain } = usePlaidLinkFlow({
    trial, setBusy, setError, setMessage, reload, refreshStatus: onStatusChange
  });

  const handleSync = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await syncBanks();
      setMessage(`Sync complete: ${describeSync(result)}`);
      // A failure may have changed a bank's status (header dot, Reconnect)
      onStatusChange();
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  const saveMapping = async (accountId, save) => {
    setError(null);
    setMappingId(accountId);
    try {
      const updated = await save();
      setItems(prev => prev.map(item => ({
        ...item,
        accounts: item.accounts.map(account => (account.id === accountId ? { ...account, ...updated } : account))
      })));
    } catch (err) {
      setError(err.message);
    } finally {
      setMappingId(null);
    }
  };

  const handleMap = (accountId, value) => saveMapping(accountId, () => mapBankAccount(accountId, value === '' ? null : Number(value)));

  const handleLinkInvestment = (accountId, value) => saveMapping(accountId, () => linkBankAccountInvestment(accountId, value === '' ? null : Number(value)));

  const handleShowBalance = (accountId, show) => saveMapping(accountId, () => setBankAccountShowBalance(accountId, show));

  const handleDisconnect = async (item) => {
    const trialNote = item.environment === 'production'
      ? ' The Plaid Trial connection slot is not given back, and connecting the bank again uses a new one.'
      : '';
    const loginNote = item.status === 'needs_login'
      ? 'This bank only needs you to log in again: use Reconnect instead.\n\n'
      : '';
    if (!window.confirm(
      `${loginNote}Disconnect ${item.institutionName}? Unreviewed and ignored transactions from it are removed; expenses already added are kept.${trialNote}`
    )) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await disconnectBank(item.id);
      setMessage(`Disconnected ${item.institutionName}.`);
      onStatusChange();
      await load();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  if (loading || methodsLoading) {
    return <div className="bank-import-empty">Loading connections…</div>;
  }

  return (
    <div className="bank-connections">
      <div className="bank-import-toolbar">
        <button className="bank-import-primary" onClick={connect} disabled={busy || linkOpen}>
          Connect a bank
        </button>
        <button className="bank-import-secondary" onClick={handleSync} disabled={busy || items.length === 0}>
          {busy ? 'Working…' : 'Sync now'}
        </button>
        {trial && (
          <span className="bank-import-muted" data-testid="trial-usage">
            Trial connections used: {trial.used} / {trial.limit}
          </span>
        )}
      </div>

      {(error ?? methodsError) && <div className="bank-import-error" role="alert">{error ?? methodsError}</div>}
      {message && <div className="bank-import-message" role="status">{message}</div>}

      {items.length > 0 && <AutoSyncSettings />}

      {items.length === 0 && <div className="bank-import-empty">No banks connected yet.</div>}
      {items.map(item => (
        <BankConnectionCard
          key={item.id}
          item={item}
          paymentMethods={paymentMethods}
          investments={investments}
          busy={busy}
          linkOpen={linkOpen}
          mappingId={mappingId}
          importAccountId={importAccountId}
          onImportAccount={setImportAccountId}
          onReconnect={reconnect}
          onAddAccounts={addAccounts}
          onLoginAgain={loginAgain}
          onDisconnect={handleDisconnect}
          onMap={handleMap}
          onLinkInvestment={handleLinkInvestment}
          onShowBalance={handleShowBalance}
          onImported={(text) => {
            setMessage(text);
            load();
          }}
        />
      ))}

      <FileImports
        paymentMethods={paymentMethods}
        mappedPaymentMethodIds={new Set(items.flatMap(item => item.accounts.map(account => account.paymentMethodId)).filter(id => id != null))}
        fileAccounts={fileAccounts}
        onImported={(text) => {
          setMessage(text);
          // The Inbox count and, without Plaid keys, whether the header button shows at all
          load();
          onStatusChange();
        }}
      />
    </div>
  );
};

export default BankConnections;
