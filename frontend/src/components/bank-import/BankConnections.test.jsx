import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';
import { connectDataSync } from '../../test-utils/dataSync';
import BankConnections from './BankConnections';
import * as plaidApi from '../../services/plaidApi';
import { getActivePaymentMethods } from '../../services/paymentMethodApi';
import { getAllInvestments } from '../../services/investmentApi';
import { usePlaidLink } from 'react-plaid-link';

const plaidLink = { open: vi.fn(), ready: false };

vi.mock('react-plaid-link', () => ({
  usePlaidLink: vi.fn(() => plaidLink),
}));

vi.mock('../../services/plaidApi', () => ({
  PLAID_SETTINGS_CHANGED_EVENT: 'plaid-settings-changed',
  createLinkToken: vi.fn(),
  connectBank: vi.fn(),
  reconnectBank: vi.fn(),
  refreshBank: vi.fn(),
  getBankConnections: vi.fn(),
  disconnectBank: vi.fn(),
  mapBankAccount: vi.fn(),
  linkBankAccountInvestment: vi.fn(),
  setBankAccountShowBalance: vi.fn(),
  importBankFile: vi.fn(),
  importPaymentMethodFile: vi.fn(),
  getFileAccounts: vi.fn(),
  syncBanks: vi.fn(),
  getAutoSyncSettings: vi.fn(),
  saveAutoSyncSettings: vi.fn(),
}));

vi.mock('../../services/paymentMethodApi', () => ({
  getActivePaymentMethods: vi.fn(),
}));

vi.mock('../../services/investmentApi', () => ({
  getAllInvestments: vi.fn(),
}));

const item = {
  id: 1, institutionName: 'Test Bank', environment: 'production', lastSyncedAt: null, lastError: null,
  accounts: [{ id: 7, name: 'Chequing', mask: '1234', type: 'depository', subtype: 'checking', paymentMethodId: null }]
};

const sandbox = { enabled: true, environment: 'sandbox', trial: null };
const production = { enabled: true, environment: 'production', trial: { limit: 10, used: 3 } };

describe('BankConnections', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    plaidApi.getBankConnections.mockResolvedValue({ items: [item] });
    plaidApi.getFileAccounts.mockResolvedValue({ accounts: [] });
    plaidApi.getAutoSyncSettings.mockResolvedValue({ enabled: true, intervalMinutes: 30, startHour: 6, endHour: 23 });
    getActivePaymentMethods.mockResolvedValue([
      { id: 1, display_name: 'Cash', type: 'cash' },
      { id: 2, display_name: 'Debit', type: 'debit' },
      { id: 4, display_name: 'Visa', type: 'credit_card' },
    ]);
    getAllInvestments.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows the automatic sync schedule and saves changes', async () => {
    plaidApi.saveAutoSyncSettings.mockImplementation(async (next) => next);

    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
    const interval = await screen.findByLabelText('Sync interval');

    expect(screen.getByLabelText('Automatic sync')).toBeChecked();
    expect(interval.value).toBe('30');
    expect(screen.getByLabelText('Sync from').value).toBe('6');
    expect(screen.getByLabelText('Sync until').value).toBe('23');

    fireEvent.change(interval, { target: { value: '60' } });
    await waitFor(() => expect(plaidApi.saveAutoSyncSettings).toHaveBeenCalledWith({ enabled: true, intervalMinutes: 60, startHour: 6, endHour: 23 }));

    fireEvent.click(screen.getByLabelText('Automatic sync'));
    expect(await screen.findByText(/banks sync when the app is opened/)).toBeInTheDocument();
  });

  it('refuses a start hour after the end hour without saving', async () => {
    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
    fireEvent.change(await screen.findByLabelText('Sync from'), { target: { value: '23' } });

    expect(await screen.findByText('Start must be before end.')).toBeInTheDocument();
    expect(plaidApi.saveAutoSyncSettings).not.toHaveBeenCalled();
  });

  it('reloads when a sync finishes in the background', async () => {
    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
    await screen.findByText('Never synced');
    plaidApi.getBankConnections.mockResolvedValue({ items: [{ ...item, lastSyncedAt: '2026-11-02 17:30:00' }] });

    window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'plaid' } }));

    expect(await screen.findByText(/^Last synced /)).toBeInTheDocument();
  });

it('offers no connections to map, and says why, when the payment methods cannot be loaded', async () => {
    getActivePaymentMethods.mockRejectedValue(new Error('Unable to load payment methods: offline'));
    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Unable to load payment methods: offline');
    expect(screen.queryByLabelText('Payment method for Chequing')).not.toBeInTheDocument();
  });
  it('maps an account to a bank-backed payment method', async () => {
    plaidApi.mapBankAccount.mockResolvedValue({ ...item.accounts[0], paymentMethodId: 2 });

    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
    const select = await screen.findByLabelText('Payment method for Chequing');

    expect([...select.options].map(o => o.textContent)).toEqual(["Don't import", 'Debit', 'Visa']);
    fireEvent.change(select, { target: { value: '2' } });

    await waitFor(() => expect(plaidApi.mapBankAccount).toHaveBeenCalledWith(7, 2));
    await waitFor(() => expect(select.value).toBe('2'));
  });

  describe('savings accounts that only show their balance', () => {
    it('Add accounts opens Plaid update mode with account selection on a healthy bank, without a Trial slot', async () => {
      const confirm = vi.spyOn(window, 'confirm');
      plaidApi.createLinkToken.mockResolvedValue({ linkToken: 'link-select-1' });
      plaidApi.reconnectBank.mockResolvedValue({ item: { ...item, status: 'ok' }, sync: { added: 0 } });

      render(<BankConnections status={production} onStatusChange={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Add accounts' }));

      await waitFor(() => expect(plaidApi.createLinkToken).toHaveBeenCalledWith(1, { selectAccounts: true }));
      expect(confirm).not.toHaveBeenCalled();

      await act(() => usePlaidLink.mock.calls.at(-1)[0].onSuccess('public-ignored', {}));

      expect(plaidApi.reconnectBank).toHaveBeenCalledWith(1);
      expect(plaidApi.connectBank).not.toHaveBeenCalled();
      expect(await screen.findByRole('status')).toHaveTextContent('Updated the accounts shared with Test Bank');
    });

    it('is not offered while the bank needs a login (Reconnect does that)', async () => {
      plaidApi.getBankConnections.mockResolvedValue({ items: [{ ...item, status: 'needs_login', lastError: 'ITEM_LOGIN_REQUIRED' }] });

      render(<BankConnections status={production} onStatusChange={vi.fn()} />);
      await screen.findByRole('button', { name: 'Reconnect' });

      expect(screen.queryByRole('button', { name: 'Add accounts' })).not.toBeInTheDocument();
    });

    it('offers Show balance on a deposit account no payment method uses, and saves it without mapping anything', async () => {
      plaidApi.setBankAccountShowBalance.mockResolvedValue({ ...item.accounts[0], showBalance: 1 });

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
      const box = await screen.findByLabelText('Show balance');

      expect(box).not.toBeChecked();
      fireEvent.click(box);

      await waitFor(() => expect(plaidApi.setBankAccountShowBalance).toHaveBeenCalledWith(7, true));
      await waitFor(() => expect(box).toBeChecked());
      expect(plaidApi.mapBankAccount).not.toHaveBeenCalled();
    });

    it('is not offered for accounts a payment method imports from, cards, or investment accounts linked to an investment', async () => {
      plaidApi.getBankConnections.mockResolvedValue({
        items: [{
          ...item,
          accounts: [
            { id: 1, name: 'Shared', mask: '5070', type: 'depository', subtype: 'checking', paymentMethodId: 2 },
            { id: 2, name: 'Credit Card', mask: 'KL54', type: 'credit', subtype: 'credit card', paymentMethodId: null },
            { id: 3, name: 'RRSP', mask: '3B49', type: 'investment', subtype: 'rrsp', paymentMethodId: null, investmentId: 10 }
          ]
        }]
      });

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
      await screen.findByLabelText('Payment method for Shared');

      expect(screen.queryByLabelText('Show balance')).not.toBeInTheDocument();
    });

    it('offers Show balance on an investment account no investment is linked to (a brokerage account)', async () => {
      plaidApi.getBankConnections.mockResolvedValue({
        items: [{
          ...item,
          accounts: [{ id: 5, name: 'Sample Savings', mask: 'S602', type: 'investment', subtype: 'brokerage', paymentMethodId: null, investmentId: null }]
        }]
      });
      plaidApi.setBankAccountShowBalance.mockResolvedValue({ id: 5, showBalance: 1, investmentId: null });

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
      const box = await screen.findByLabelText('Show balance');
      fireEvent.click(box);

      await waitFor(() => expect(plaidApi.setBankAccountShowBalance).toHaveBeenCalledWith(5, true));
      await waitFor(() => expect(box).toBeChecked());
      expect(plaidApi.linkBankAccountInvestment).not.toHaveBeenCalled();
    });
  });

  describe('investment accounts (spec 4.1a)', () => {
    const wealthsimple = {
      ...item,
      accounts: [
        { id: 1, name: 'RRSP', mask: '3B49', type: 'investment', subtype: 'rrsp', paymentMethodId: null, investmentId: null },
        { id: 2, name: 'RESP', mask: 'FCQ3', type: 'investment', subtype: 'resp', paymentMethodId: null, investmentId: null },
        { id: 3, name: 'Shared', mask: '5070', type: 'depository', subtype: 'checking', paymentMethodId: null }
      ]
    };
    const investments = [
      { id: 10, name: 'Kelly Managed RRSP', type: 'RRSP' },
      { id: 11, name: 'Morgan TFSA', type: 'TFSA' }
    ];

    beforeEach(() => {
      plaidApi.getBankConnections.mockResolvedValue({ items: [wealthsimple] });
      getAllInvestments.mockResolvedValue(investments);
    });

    it('links an investment account to an investment instead of a payment method, and can unlink it', async () => {
      plaidApi.linkBankAccountInvestment.mockResolvedValueOnce({ ...wealthsimple.accounts[0], investmentId: 10 })
        .mockResolvedValueOnce({ ...wealthsimple.accounts[0], investmentId: null });

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
      const select = await screen.findByLabelText('Investment for RRSP');

      expect([...select.options].map(o => o.textContent)).toEqual(["Don't link", 'Kelly Managed RRSP (RRSP)', 'Morgan TFSA (TFSA)']);
      expect(screen.queryByLabelText('Payment method for RRSP')).not.toBeInTheDocument();
      const bank = screen.getByText('Test Bank').closest('section');
      expect(within(bank).queryAllByRole('button', { name: 'Import file' })).toHaveLength(0);
      fireEvent.change(select, { target: { value: '10' } });

      await waitFor(() => expect(plaidApi.linkBankAccountInvestment).toHaveBeenCalledWith(1, 10));
      await waitFor(() => expect(select.value).toBe('10'));
      expect(plaidApi.mapBankAccount).not.toHaveBeenCalled();

      fireEvent.change(select, { target: { value: '' } });
      await waitFor(() => expect(plaidApi.linkBankAccountInvestment).toHaveBeenLastCalledWith(1, null));
    });

    it('names account kinds as written in Canada: RRSP, RESP, chequing', async () => {
      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
      await screen.findByLabelText('Investment for RRSP');

      const kinds = [...document.querySelectorAll('.bank-account > span:first-child .bank-import-muted')].map(el => el.textContent.trim());
      expect(kinds).toEqual(['RRSP', 'RESP', 'chequing']);
    });

    it('offers an RESP for linking like any other investment account, and leaves deposit accounts on payment methods', async () => {
      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);

      await screen.findByLabelText('Investment for RRSP');
      expect(screen.getByLabelText('Investment for RESP')).toBeInTheDocument();
      expect(screen.queryByText("Can't be linked yet")).not.toBeInTheDocument();
      expect(screen.getByLabelText('Payment method for Shared')).toBeInTheDocument();
      expect(screen.queryByLabelText('Investment for Shared')).not.toBeInTheDocument();
    });

    it('shows the connections even when the investments could not be loaded', async () => {
      getAllInvestments.mockRejectedValue(new Error('offline'));

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);

      const select = await screen.findByLabelText('Investment for RRSP');
      expect([...select.options].map(o => o.textContent)).toEqual(["Don't link"]);
    });

    it('shows the error and keeps the link when linking fails', async () => {
      plaidApi.linkBankAccountInvestment.mockRejectedValue(new Error('Investment not found'));

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
      const select = await screen.findByLabelText('Investment for RRSP');
      fireEvent.change(select, { target: { value: '10' } });

      expect(await screen.findByRole('alert')).toHaveTextContent('Investment not found');
      await waitFor(() => expect(select.value).toBe(''));
    });
  });

  it('confirms Trial usage before starting Plaid Link in production', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

    render(<BankConnections status={production} onStatusChange={vi.fn()} />);
    expect(await screen.findByTestId('trial-usage')).toHaveTextContent('3 / 10');
    fireEvent.click(screen.getByRole('button', { name: 'Connect a bank' }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('1 of 10'));
    expect(plaidApi.createLinkToken).not.toHaveBeenCalled();
  });

  it('requests a link token without a prompt in sandbox', async () => {
    plaidApi.createLinkToken.mockResolvedValue({ linkToken: 'link-sandbox-1' });
    const confirm = vi.spyOn(window, 'confirm');

    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Connect a bank' }));

    await waitFor(() => expect(plaidApi.createLinkToken).toHaveBeenCalled());
    expect(confirm).not.toHaveBeenCalled();
  });

  it('reports sync totals and per-bank errors', async () => {
    plaidApi.syncBanks.mockResolvedValue({
      totals: { added: 4, updated: 1, removed: 0 },
      results: [{ id: 1, institutionName: 'Test Bank', error: 'Plaid sync failed: INSTITUTION_DOWN' }]
    });

    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));

    expect(await screen.findByRole('status')).toHaveTextContent('4 new, 1 updated, 0 removed');
    expect(screen.getByRole('status')).toHaveTextContent('INSTITUTION_DOWN');
  });

  it('warns that the Trial slot is not returned when disconnecting a production bank', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    plaidApi.disconnectBank.mockResolvedValue();

    render(<BankConnections status={production} onStatusChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('not given back'));
    await waitFor(() => expect(plaidApi.disconnectBank).toHaveBeenCalledWith(1));
  });

  it('asks for a status refresh after a manual sync so a failing bank is flagged', async () => {
    plaidApi.syncBanks.mockResolvedValue({ totals: { added: 0, updated: 0, removed: 0 }, results: [] });
    const onStatusChange = vi.fn();

    render(<BankConnections status={production} onStatusChange={onStatusChange} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sync now' }));

    await waitFor(() => expect(onStatusChange).toHaveBeenCalled());
  });

  it('shows when Plaid last updated the bank, and explains a bank that is not updating', async () => {
    plaidApi.getBankConnections.mockResolvedValue({ items: [{
      ...item, status: 'stale', bankUpdatedAt: '2026-11-03T21:11:14Z',
      institutionStatus: 'DOWN', institutionStatusSince: '2026-11-04T03:05:18Z'
    }] });
    const confirm = vi.spyOn(window, 'confirm');

    render(<BankConnections status={production} onStatusChange={vi.fn()} />);

    expect(await screen.findByTestId('bank-connection-status')).toHaveTextContent('Not updating');
    const freshness = screen.getByTestId('bank-freshness');
    expect(freshness).toHaveTextContent('Bank data updated by Plaid:');
    expect(freshness).toHaveTextContent('Plaid reports Test Bank updates down since');
    expect(screen.getByText(/only send new data when you log in/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Log in again' })).toBeInTheDocument();
    expect(confirm).not.toHaveBeenCalled();
  });

  it('Log in again: asks Plaid to fetch, and opens the login when the bank needs one (CIBC)', async () => {
    const { usePlaidLink } = await import('react-plaid-link');
    const stale = { ...item, status: 'stale', bankUpdatedAt: '2026-11-03T21:11:14Z' };
    plaidApi.getBankConnections.mockResolvedValue({ items: [stale] });
    plaidApi.refreshBank.mockResolvedValue({ status: 'needs_login', item: { ...stale, status: 'needs_login' } });
    plaidApi.createLinkToken.mockResolvedValue({ linkToken: 'link-update-3' });
    plaidApi.reconnectBank.mockResolvedValue({ item: { ...stale, status: 'ok' }, sync: { added: 2, updated: 1 } });

    render(<BankConnections status={production} onStatusChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Log in again' }));
    await waitFor(() => expect(plaidApi.createLinkToken).toHaveBeenCalledWith(1));
    expect(plaidApi.refreshBank).toHaveBeenCalledWith(1);

    await act(() => usePlaidLink.mock.calls.at(-1)[0].onSuccess('public-ignored', {}));

    expect(plaidApi.reconnectBank).toHaveBeenCalledWith(1);
    expect(plaidApi.connectBank).not.toHaveBeenCalled();
    expect(await screen.findByRole('status')).toHaveTextContent('Logged in to Test Bank: 3 new or updated transactions');
  });

  it('Log in again: no login needed when Plaid can fetch on its own', async () => {
    const stale = { ...item, status: 'stale', bankUpdatedAt: '2026-11-03T21:11:14Z' };
    plaidApi.getBankConnections.mockResolvedValue({ items: [stale] });
    plaidApi.refreshBank.mockResolvedValue({ status: 'refreshing', item: stale });

    render(<BankConnections status={production} onStatusChange={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Log in again' }));

    expect(await screen.findByRole('status')).toHaveTextContent('Asked Plaid to fetch from Test Bank');
    expect(plaidApi.createLinkToken).not.toHaveBeenCalled();
  });

  it('offers Import file only for accounts that import into a payment method, and opens the import panel', async () => {
    plaidApi.getBankConnections.mockResolvedValue({ items: [{
      ...item,
      accounts: [
        { id: 7, name: 'Chequing', mask: '1234', type: 'depository', subtype: 'checking', paymentMethodId: 2 },
        { id: 8, name: 'Savings', mask: '9999', type: 'depository', subtype: 'savings', paymentMethodId: null }
      ]
    }] });

    render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);

    const bank = (await screen.findByText('Test Bank')).closest('section');
    const buttons = within(bank).getAllByRole('button', { name: 'Import file' });
    expect(buttons).toHaveLength(1);
    fireEvent.click(buttons[0]);
    expect(screen.getByTestId('bank-file-import')).toHaveTextContent('Import a file into Chequing ••1234');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByTestId('bank-file-import')).not.toBeInTheDocument();
  });

  describe('bank files without Plaid (spec 2.9)', () => {
    it('offers a card no Plaid account imports into, and opens the import panel for that payment method', async () => {
      plaidApi.getBankConnections.mockResolvedValue({ items: [{ ...item, accounts: [{ ...item.accounts[0], paymentMethodId: 2 }] }] });

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);

      const section = await screen.findByTestId('file-imports');
      fireEvent.change(within(section).getByLabelText('Card to import a bank file into'), { target: { value: '4' } });
      fireEvent.click(within(section).getByRole('button', { name: 'Import file' }));
      expect(screen.getAllByTestId('bank-file-import')).toHaveLength(1);
      expect(within(section).getByTestId('bank-file-import')).toHaveTextContent('Import a file into Visa');
      fireEvent.click(within(section).getByRole('button', { name: 'Cancel' }));
      expect(screen.queryByTestId('bank-file-import')).not.toBeInTheDocument();
    });

    it('asks for another card when the chosen one is deactivated elsewhere', async () => {
      const cards = [{ id: 4, display_name: 'Visa', type: 'credit_card' }, { id: 5, display_name: 'Maple Card', type: 'credit_card' }];
      getActivePaymentMethods.mockResolvedValue(cards);
      const remoteChange = connectDataSync();
      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />, { client: remoteChange.client });
      const choice = await screen.findByLabelText('Card to import a bank file into');
      fireEvent.change(choice, { target: { value: '4' } });

      getActivePaymentMethods.mockResolvedValue([cards[1]]);
      await remoteChange('payment_method');
      await waitFor(() => expect(within(choice).queryByRole('option', { name: 'Visa' })).not.toBeInTheDocument());

      const importButton = screen.getByRole('button', { name: 'Import file' });
      expect(importButton).toBeDisabled();
      fireEvent.change(choice, { target: { value: '5' } });
      expect(importButton).toBeEnabled();
    });

    it('keeps an open import when the last card is deactivated elsewhere', async () => {
      getActivePaymentMethods.mockResolvedValue([{ id: 4, display_name: 'Visa', type: 'credit_card' }]);
      const remoteChange = connectDataSync();
      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />, { client: remoteChange.client });
      const choice = await screen.findByLabelText('Card to import a bank file into');
      fireEvent.change(choice, { target: { value: '4' } });
      fireEvent.click(screen.getByRole('button', { name: 'Import file' }));

      getActivePaymentMethods.mockResolvedValue([]);
      await remoteChange('payment_method');
      await waitFor(() => expect(within(choice).queryByRole('option', { name: 'Visa' })).not.toBeInTheDocument());

      expect(screen.getByTestId('bank-file-import')).toHaveTextContent('Import a file into Visa');
    });

    it('does not offer a card that a Plaid account already imports into', async () => {
      plaidApi.getBankConnections.mockResolvedValue({ items: [{ ...item, accounts: [{ ...item.accounts[0], type: 'credit', paymentMethodId: 4 }] }] });

      render(<BankConnections status={sandbox} onStatusChange={vi.fn()} />);

      await screen.findByText('Test Bank');
      expect(screen.queryByTestId('file-imports')).not.toBeInTheDocument();
    });

    it('works without Plaid keys: no bank calls, a note instead of the connect buttons, and the cards imported from files', async () => {
      plaidApi.getFileAccounts.mockResolvedValue({ accounts: [{ id: 3, name: 'RBC VISA', mask: '1234', paymentMethodId: 4, rowCount: 12 }] });

      render(<BankConnections status={{ enabled: false, fileAccounts: 1 }} onStatusChange={vi.fn()} />);

      const section = await screen.findByTestId('file-imports');
      expect(section).toHaveTextContent('RBC VISA ••1234');
      expect(section).toHaveTextContent('12 imported transactions');
      expect(screen.getByTestId('plaid-not-configured')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Connect a bank' })).not.toBeInTheDocument();
      expect(plaidApi.getBankConnections).not.toHaveBeenCalled();
      // usePlaidLink loads Plaid's script from its CDN whenever it runs: it must not run without Plaid keys
      expect(usePlaidLink).not.toHaveBeenCalled();
    });
  });

  it('shows the update time without a status line when Plaid reports the bank healthy', async () => {
    plaidApi.getBankConnections.mockResolvedValue({ items: [{ ...item, status: 'ok', bankUpdatedAt: '2026-11-04T09:00:00Z', institutionStatus: 'HEALTHY' }] });

    render(<BankConnections status={production} onStatusChange={vi.fn()} />);

    const freshness = await screen.findByTestId('bank-freshness');
    expect(freshness).toHaveTextContent('Bank data updated by Plaid:');
    expect(freshness).not.toHaveTextContent('Plaid reports');
    expect(screen.queryByTestId('bank-connection-status')).not.toBeInTheDocument();
  });

  describe('a bank that needs a new login', () => {
    const expired = { ...item, status: 'needs_login', lastError: 'The bank needs you to log in again.' };

    beforeEach(() => {
      plaidApi.getBankConnections.mockResolvedValue({ items: [expired] });
    });

    it('shows the status and reconnects through update mode without using a Trial slot', async () => {
      const { usePlaidLink } = await import('react-plaid-link');
      const confirm = vi.spyOn(window, 'confirm');
      plaidApi.createLinkToken.mockResolvedValue({ linkToken: 'link-update-1' });
      plaidApi.reconnectBank.mockResolvedValue({ item: { ...expired, status: 'ok' }, sync: { added: 2 } });

      render(<BankConnections status={production} onStatusChange={vi.fn()} />);
      expect(await screen.findByTestId('bank-connection-status')).toHaveTextContent('Needs login');
      fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));

      await waitFor(() => expect(plaidApi.createLinkToken).toHaveBeenCalledWith(1));
      expect(confirm).not.toHaveBeenCalled();

      // Plaid Link finishes: the stored connection is repaired, no new bank is exchanged
      const { onSuccess } = usePlaidLink.mock.calls.at(-1)[0];
      await act(() => onSuccess('public-ignored', { institution: { name: 'Test Bank' } }));

      expect(plaidApi.reconnectBank).toHaveBeenCalledWith(1);
      expect(plaidApi.connectBank).not.toHaveBeenCalled();
      expect(await screen.findByRole('status')).toHaveTextContent('Reconnected Test Bank');
    });

    it('reports a first sync that still fails after reconnecting', async () => {
      const { usePlaidLink } = await import('react-plaid-link');
      plaidApi.createLinkToken.mockResolvedValue({ linkToken: 'link-update-2' });
      plaidApi.reconnectBank.mockResolvedValue({ item: expired, sync: { error: 'INSTITUTION_DOWN' } });

      render(<BankConnections status={production} onStatusChange={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }));
      await waitFor(() => expect(plaidApi.createLinkToken).toHaveBeenCalledWith(1));

      await act(() => usePlaidLink.mock.calls.at(-1)[0].onSuccess('public-ignored', {}));

      expect(await screen.findByRole('status')).toHaveTextContent('first sync failed: INSTITUTION_DOWN');
    });

    it('steers the user to Reconnect when they try to disconnect', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);

      render(<BankConnections status={production} onStatusChange={vi.fn()} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Disconnect' }));

      expect(confirm).toHaveBeenCalledWith(expect.stringContaining('use Reconnect instead'));
      expect(plaidApi.disconnectBank).not.toHaveBeenCalled();
    });
  });
});
