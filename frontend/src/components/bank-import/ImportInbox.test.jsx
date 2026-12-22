import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import ImportInbox from './ImportInbox';
import * as plaidApi from '../../services/plaidApi';
import * as expenseApi from '../../services/expenseApi';

vi.mock('../../services/expenseApi', () => ({
  getPlaces: vi.fn(),
}));

vi.mock('../../services/plaidApi', () => ({
  getInbox: vi.fn(),
  addInboxTransaction: vi.fn(),
  addInboxTransactionAsSplit: vi.fn(),
  matchInboxTransaction: vi.fn(),
  matchInboxTransactionToFixed: vi.fn(),
  matchInboxTransactionToIncome: vi.fn(),
  addInboxTransactionAsIncome: vi.fn(),
  cardPaymentInboxTransaction: vi.fn(),
  contributionInboxTransaction: vi.fn(),
  getInsuranceCandidates: vi.fn(),
  applyInsuranceToInboxTransaction: vi.fn(),
  getReimbursementCandidates: vi.fn(),
  applyReimbursementToInboxTransaction: vi.fn(),
  getLoanBalanceCandidates: vi.fn(),
  linkLoanBalanceToInboxTransaction: vi.fn(),
  getSplitCandidates: vi.fn(),
  splitBankTransaction: vi.fn(),
  resolveCancelledPending: vi.fn(),
  ignoreInboxTransaction: vi.fn(),
  unignoreInboxTransaction: vi.fn(),
  setInboxTransactionBucket: vi.fn(),
  markAllNotExpensesDone: vi.fn(),
  getPlaidStatus: vi.fn(),
}));

const txn = (overrides = {}) => ({
  id: 1, transactionId: 't1', date: '2026-10-10', postedDate: '2026-10-12', place: 'Coffee Shop', rawName: 'SQ *COFFEE SHOP',
  amount: 25.5, isoCurrencyCode: 'CAD', accountMask: '1234', paymentMethodId: 2, paymentMethodName: 'Debit',
  status: 'new', canAdd: true, suggestedCategory: 'Dining Out', matchCandidates: [], fixedCandidates: [], ...overrides
});

const renderInbox = (props = {}) => render(<ImportInbox onExpensesChanged={vi.fn()} onOpenConnections={vi.fn()} {...props} />);

describe('ImportInbox', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    expenseApi.getPlaces.mockResolvedValue([]);
  });

  it('lists transactions and points to account mapping when rows are hidden', async () => {
    const onOpenConnections = vi.fn();
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn()], hiddenUnmapped: 2 });

    renderInbox({ onOpenConnections });

    expect(await screen.findByText('Coffee Shop')).toBeInTheDocument();
    expect(screen.getByText('SQ *COFFEE SHOP')).toBeInTheDocument();
    expect(screen.getByText(/2 new transactions are hidden/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Map accounts' }));
    expect(onOpenConnections).toHaveBeenCalled();
    expect(plaidApi.getInbox).toHaveBeenCalledWith('new', 'spending', expect.any(Object));
  });

  it('explains rows from an account the bank never listed, with no mapping action', async () => {
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn()], hiddenUnmapped: 0, hiddenUnknown: 3 });

    renderInbox();

    expect(await screen.findByText(/3 new transactions are hidden because they belong to an account the bank connection never listed/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Map accounts' })).not.toBeInTheDocument();
  });

  it('adds a transaction as an expense with the edited fields and refreshes expenses', async () => {
    const onExpensesChanged = vi.fn();
    plaidApi.getInbox
      .mockResolvedValueOnce({ transactions: [txn()], hiddenUnmapped: 0 })
      .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
    plaidApi.addInboxTransaction.mockResolvedValue({ transaction: {}, expense: { id: 9 } });

    renderInbox({ onExpensesChanged });
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    fireEvent.change(screen.getByLabelText('Notes'), { target: { value: 'latte' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add expense' }));

    await waitFor(() => expect(plaidApi.addInboxTransaction).toHaveBeenCalledWith(1, {
      place: 'Coffee Shop', type: 'Dining Out', date: '2026-10-10', notes: 'latte'
    }));
    await waitFor(() => expect(screen.queryByText('Coffee Shop')).not.toBeInTheDocument());
    expect(onExpensesChanged).toHaveBeenCalled();
  });

  it('suggests existing places when editing the bank place and submits the selected place', async () => {
    expenseApi.getPlaces.mockResolvedValue(['Brown’s Independent', 'Coffee Shop']);
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn()], hiddenUnmapped: 0 });
    plaidApi.addInboxTransaction.mockResolvedValue({ transaction: {}, expense: { id: 9 } });

    renderInbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    await waitFor(() => expect(expenseApi.getPlaces).toHaveBeenCalled());
    const place = screen.getByRole('combobox', { name: 'Place' });
    fireEvent.change(place, { target: { value: 'indep' } });
    fireEvent.click(await screen.findByRole('option', { name: 'Brown’s Independent' }));
    expect(place).toHaveValue('Brown’s Independent');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add expense' }));
    await waitFor(() => expect(plaidApi.addInboxTransaction).toHaveBeenCalledWith(1, expect.objectContaining({
      place: 'Brown’s Independent'
    })));
  });

  it('supports keyboard selection and keeps a custom place when suggestions are dismissed', async () => {
    expenseApi.getPlaces.mockResolvedValue(['Coffee Shop', 'Coffee House']);
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn()], hiddenUnmapped: 0 });

    renderInbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    await waitFor(() => expect(expenseApi.getPlaces).toHaveBeenCalled());
    const place = screen.getByRole('combobox', { name: 'Place' });
    fireEvent.change(place, { target: { value: 'coffee' } });
    await screen.findByRole('option', { name: 'Coffee House' });
    fireEvent.keyDown(place, { key: 'ArrowDown' });
    fireEvent.keyDown(place, { key: 'ArrowDown' });
    fireEvent.keyDown(place, { key: 'Enter' });
    expect(place).toHaveValue('Coffee House');
    expect(plaidApi.addInboxTransaction).not.toHaveBeenCalled();

    fireEvent.change(place, { target: { value: 'coffee custom' } });
    expect(place).toHaveValue('coffee custom');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
  });

  it('shows matching places if they load after the user starts typing', async () => {
    let resolvePlaces;
    expenseApi.getPlaces.mockReturnValue(new Promise(resolve => { resolvePlaces = resolve; }));
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn()], hiddenUnmapped: 0 });

    renderInbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
    const place = screen.getByRole('combobox', { name: 'Place' });
    await act(async () => { place.focus(); });
    fireEvent.change(place, { target: { value: 'cof' } });
    await act(async () => { resolvePlaces(['Coffee House']); });

    expect(screen.getByRole('option', { name: 'Coffee House' })).toBeInTheDocument();
  });

  it('requires a category when there is no suggestion', async () => {
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn({ suggestedCategory: null })], hiddenUnmapped: 0 });

    renderInbox();
    const add = await screen.findByRole('button', { name: 'Add' });
    await act(async () => { fireEvent.click(add); });

    expect(screen.getByRole('button', { name: 'Add expense' })).toBeDisabled();
  });

  it('matches to a candidate expense', async () => {
    const candidate = { id: 42, date: '2026-10-10', place: 'Coffee', amount: 25.5, originalCost: null, chargedAmount: 25.5, type: 'Dining Out', notes: null };
    plaidApi.getInbox
      .mockResolvedValueOnce({ transactions: [txn({ matchCandidates: [candidate] })], hiddenUnmapped: 0 })
      .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
    plaidApi.matchInboxTransaction.mockResolvedValue({ transaction: {} });

    renderInbox();
    expect(await screen.findByText('Possible match')).toBeInTheDocument();
    const toggle = screen.getByRole('button', { name: 'Match' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(toggle);
    // The open action says so, for the eye (its style) and for screen readers
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const picker = document.querySelector('.inbox-match-picker');
    fireEvent.click(within(picker).getByRole('button', { name: 'Match' }));

    await waitFor(() => expect(plaidApi.matchInboxTransaction).toHaveBeenCalledWith(1, 42));
  });

  it('shows the charged amount and the out-of-pocket share for reimbursed candidates', async () => {
    const candidate = { id: 7, date: '2026-10-10', place: 'Clinic', amount: 5.5, originalCost: 25.5, chargedAmount: 25.5, type: 'Tax - Medical', notes: null };
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn({ matchCandidates: [candidate] })], hiddenUnmapped: 0 });

    renderInbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Match' }));

    const row = document.querySelector('.inbox-match-picker');
    expect(within(row).getByText(/Clinic · Tax - Medical · \$25\.50/)).toBeInTheDocument();
    expect(within(row).getByText(/you paid \$5\.50 after reimbursement/)).toBeInTheDocument();
  });

  describe('a candidate whose amount is a little off the bank\'s', () => {
    const exact = { id: 41, date: '2026-10-10', place: 'Coffee', amount: 25.5, originalCost: null, chargedAmount: 25.5, type: 'Dining Out', notes: null, amountDiff: 0, canUseBankAmount: false };
    const typo = { id: 42, date: '2026-10-10', place: 'Coffee', amount: 25.53, originalCost: null, chargedAmount: 25.53, type: 'Dining Out', notes: null, amountDiff: -0.03, canUseBankAmount: true };
    const reimbursed = { id: 43, date: '2026-10-10', place: 'Clinic', amount: 5.5, originalCost: 25.6, chargedAmount: 25.6, type: 'Tax - Medical', notes: null, amountDiff: -0.1, canUseBankAmount: false };

    const openPicker = async (candidates) => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [txn({ matchCandidates: candidates })], hiddenUnmapped: 0 });
      plaidApi.matchInboxTransaction.mockResolvedValue({ transaction: {} });
      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Match' }));
      return document.querySelector('.inbox-match-picker');
    };

    it('says how far off it is, and offers Match & use the bank amount only for it', async () => {
      const picker = await openPicker([exact, typo]);

      const rows = within(picker).getAllByRole('listitem');
      expect(within(rows[0]).queryByTestId('amount-differs')).not.toBeInTheDocument();
      expect(within(rows[0]).queryByRole('button', { name: /use/ })).not.toBeInTheDocument();
      expect(within(rows[1]).getByTestId('amount-differs')).toHaveTextContent('the bank charged $25.50 ($0.03 less)');
      expect(within(rows[1]).getByRole('button', { name: 'Match & use $25.50' })).toBeInTheDocument();
    });

    it('plain Match sends only the expense id, so the amount you entered is kept', async () => {
      const picker = await openPicker([typo]);

      fireEvent.click(within(picker).getByRole('button', { name: 'Match' }));
      await waitFor(() => expect(plaidApi.matchInboxTransaction).toHaveBeenCalledWith(1, 42));
    });

    it('Match & use the bank amount sends updateAmount', async () => {
      const picker = await openPicker([typo]);

      fireEvent.click(within(picker).getByRole('button', { name: 'Match & use $25.50' }));

      await waitFor(() => expect(plaidApi.matchInboxTransaction).toHaveBeenCalledWith(1, 42, { updateAmount: true }));
    });

    it('a reimbursed expense can be matched but not changed to the bank amount', async () => {
      const picker = await openPicker([reimbursed]);

      expect(within(picker).getByTestId('amount-differs')).toHaveTextContent('$0.10 less');
      expect(within(picker).getByRole('button', { name: 'Match' })).toBeInTheDocument();
      expect(within(picker).queryByRole('button', { name: /use/ })).not.toBeInTheDocument();
    });
  });

  it('says that matching a settled card transaction sets the posted date, and not for a debit or a pending charge', async () => {
    const candidate = { id: 42, date: '2026-10-31', place: 'La Vie En Rose', amount: 35.54, originalCost: null, chargedAmount: 35.54, type: 'Clothing', notes: null };
    const card = (overrides) => txn({ paymentMethodType: 'credit_card', paymentMethodName: 'CIBC MC', postedDate: '2026-11-02', matchCandidates: [candidate], ...overrides });
    plaidApi.getInbox.mockResolvedValue({
      transactions: [card({ id: 1 }), card({ id: 2, pending: true }), txn({ id: 3, paymentMethodType: 'debit', matchCandidates: [candidate] })],
      hiddenUnmapped: 0
    });

    renderInbox();
    const rows = await screen.findAllByTestId('inbox-row');
    const notes = [];
    for (const row of rows) {
      fireEvent.click(within(row).getByRole('button', { name: 'Match' }));
      notes.push(row.querySelector('.inbox-match-picker')?.textContent ?? '');
    }

    expect(notes[0]).toContain("Matching sets the expense's posted date to the bank's (Nov 2, 2026); its purchase date stays.");
    expect(notes[1]).not.toContain('posted date');
    expect(notes[2]).not.toContain('posted date');
  });

  it('flags a pending card charge made just before the statement closes', async () => {
    const card = (overrides) => txn({ paymentMethodType: 'credit_card', paymentMethodName: 'CIBC MC', billingCycleDay: 15, ...overrides });
    plaidApi.getInbox.mockResolvedValue({
      transactions: [
        card({ id: 1, date: '2026-10-14', pending: true }),
        card({ id: 2, date: '2026-10-14', pending: false }),
        card({ id: 3, date: '2026-10-05', pending: true }),
        txn({ id: 4, date: '2026-10-14', pending: true, paymentMethodType: 'debit', billingCycleDay: null })
      ],
      hiddenUnmapped: 0
    });

    renderInbox();
    const rows = await screen.findAllByTestId('inbox-row');

    expect(within(rows[0]).getByTestId('pending-turnover')).toHaveTextContent('→ next?');
    expect(within(rows[1]).queryByTestId('pending-turnover')).not.toBeInTheDocument();
    expect(within(rows[2]).queryByTestId('pending-turnover')).not.toBeInTheDocument();
    expect(within(rows[3]).queryByTestId('pending-turnover')).not.toBeInTheDocument();
  });

  describe('fixed expenses', () => {
    const fixed = (overrides = {}) => ({
      id: 9, year: 2026, month: 10, name: 'Mortgage', category: 'Housing', amount: 1500, dueDay: 1,
      expectedDate: '2026-10-01', amountDiffers: false, linkedLoanId: null, ...overrides
    });

    it('flags a matching fixed expense and confirms it from the picker', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [txn({ place: 'MORTGAGE PMT', amount: 1500, fixedCandidates: [fixed()] })], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.matchInboxTransactionToFixed.mockResolvedValue({ transaction: {}, fixedExpense: { id: 9 } });
      const onExpensesChanged = vi.fn();

      renderInbox({ onExpensesChanged });
      expect(await screen.findByText('Fixed: Mortgage')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Match' }));
      const candidate = screen.getByTestId('fixed-candidate');
      expect(candidate).toHaveTextContent('Mortgage · due Oct 1, 2026 · $1,500.00');
      fireEvent.click(within(candidate).getByRole('button', { name: 'Confirm' }));

      await waitFor(() => expect(plaidApi.matchInboxTransactionToFixed).toHaveBeenCalledWith(1, 9, expect.objectContaining({ updateAmount: true })));
      await waitFor(() => expect(onExpensesChanged).toHaveBeenCalled());
    });

    it('offers to update a far-off planned amount, unticked, and only badges close amounts', async () => {
      plaidApi.getInbox.mockResolvedValue({
        transactions: [txn({ amount: 17.78, fixedCandidates: [fixed({ name: 'HELOC Interest', amount: 6.91, amountDiffers: true })] })],
        hiddenUnmapped: 0
      });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Match' }));

      expect(screen.getByLabelText('Update to $17.78')).not.toBeChecked();
      expect(screen.queryByText(/^Fixed:/)).not.toBeInTheDocument();
    });
  });

  describe('income', () => {
    const deposit = (overrides = {}) => txn({
      place: 'JAT - Direct deposit', rawName: 'JAT - Direct deposit', date: '2026-10-29', postedDate: '2026-10-29',
      amount: -10848.23, canAdd: false, isDeposit: true, incomeSuggestion: { name: 'JAT - Direct deposit', category: 'Other' }, ...overrides
    });
    const income = (overrides = {}) => ({
      id: 5, year: 2026, month: 11, name: 'JAT', category: 'Salary', amount: 10848.23, amountDiffers: false, nameMatch: true, ...overrides
    });

    it('labels deposits, flags expected income and confirms it from the picker', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [deposit({ incomeCandidates: [income()] })], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.matchInboxTransactionToIncome.mockResolvedValue({ transaction: {}, incomeSource: { id: 5 } });
      const onExpensesChanged = vi.fn();

      renderInbox({ onExpensesChanged });
      expect(await screen.findByText('Deposit')).toBeInTheDocument();
      expect(screen.queryByText('Refund / credit')).not.toBeInTheDocument();
      expect(screen.getByText('Income: JAT')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Match' }));
      const candidate = screen.getByTestId('income-candidate');
      expect(candidate).toHaveTextContent('JAT · Nov 2026 · $10,848.23');
      expect(within(candidate).queryByRole('checkbox')).not.toBeInTheDocument();
      fireEvent.click(within(candidate).getByRole('button', { name: 'Confirm' }));

      await waitFor(() => expect(plaidApi.matchInboxTransactionToIncome).toHaveBeenCalledWith(1, { incomeSourceId: 5, updateAmount: true }));
      await waitFor(() => expect(onExpensesChanged).toHaveBeenCalled());
    });

    it('offers to update a different amount, pre-checked, and sends the choice', async () => {
      plaidApi.getInbox.mockResolvedValue({
        transactions: [deposit({ incomeCandidates: [income({ amount: 10500, amountDiffers: true })] })], hiddenUnmapped: 0
      });
      plaidApi.matchInboxTransactionToIncome.mockResolvedValue({ transaction: {}, incomeSource: { id: 5 } });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Match' }));
      const checkbox = within(screen.getByTestId('income-candidate')).getByRole('checkbox', { name: /Update to \$10,848\.23/ });
      expect(checkbox).toBeChecked();
      fireEvent.click(checkbox);
      fireEvent.click(within(screen.getByTestId('income-candidate')).getByRole('button', { name: 'Confirm' }));

      await waitFor(() => expect(plaidApi.matchInboxTransactionToIncome).toHaveBeenCalledWith(1, { incomeSourceId: 5, updateAmount: false }));
    });

    it('adds an unplanned deposit as income with the suggested name and chosen category', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [deposit({ incomeCandidates: [] })], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.addInboxTransactionAsIncome.mockResolvedValue({ transaction: {}, incomeSource: { id: 6 } });

      renderInbox();
      expect(await screen.findByText('Deposit')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Match' })).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Add income' }));
      expect(screen.getByText('Adds $10,848.23 to Oct 2026 income')).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'Salary' } });
      fireEvent.click(within(document.querySelector('.inbox-add-form')).getByRole('button', { name: 'Add income' }));

      await waitFor(() => expect(plaidApi.addInboxTransactionAsIncome).toHaveBeenCalledWith(1, { name: 'JAT - Direct deposit', category: 'Salary' }));
    });
  });

  describe('insurance reimbursements', () => {
    // The DSF deposit of 2026-11-12 and the claim it pays
    const dsf = (overrides = {}) => txn({
      place: 'DSF - Direct deposit', rawName: 'DSF - Direct deposit', date: '2026-11-12', postedDate: '2026-11-12',
      amount: -105.3, canAdd: false, isDeposit: true, incomeCandidates: [], insurance: { suggested: true }, ...overrides
    });
    const claim = (overrides = {}) => ({
      expenseId: 25378, date: '2026-11-10', place: 'Cedar Chiro', claimStatus: 'in_progress', originalCost: 117, outOfPocket: 11.7,
      reimbursed: 0, expectedPayout: 105.3, rank: 'exact',
      people: [{ personId: 1, name: 'Avery', originalAmount: 61, amount: 6.1 }, { personId: 2, name: 'Jordan', originalAmount: 56, amount: 5.6 }],
      ...overrides
    });
    const other = claim({ expenseId: 4877, date: '2026-10-02', place: 'The Wren Centre', claimStatus: 'not_claimed', originalCost: 180, outOfPocket: 18, expectedPayout: 162, rank: null, people: [] });

    it('suggests the insurance action, pre-selects the exact claim with its preview, and applies it', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [dsf()], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.getInsuranceCandidates.mockResolvedValue({
        deposit: { id: 1, amount: 105.3, date: '2026-11-12' }, candidates: [claim(), other],
        suggestion: [{ expenseId: 25378, amount: 105.3 }], paidAvailable: 0
      });
      plaidApi.applyInsuranceToInboxTransaction.mockResolvedValue({});
      const onExpensesChanged = vi.fn();

      renderInbox({ onExpensesChanged });
      expect(await screen.findByText('Insurance')).toBeInTheDocument();
      const button = screen.getByRole('button', { name: 'Apply to insurance' });
      expect(button).toHaveClass('bank-import-primary');
      fireEvent.click(button);

      const picker = await screen.findByTestId('insurance-picker');
      await waitFor(() => expect(within(picker).getByTestId('insurance-preview')).toHaveTextContent('Out-of-pocket after: $11.70 (Avery $6.10, Jordan $5.60)'));
      expect(within(picker).getByTestId('insurance-total')).toHaveTextContent('Applied $105.30 of $105.30');
      fireEvent.click(within(picker).getByRole('button', { name: 'Apply to claims' }));

      await waitFor(() => expect(plaidApi.applyInsuranceToInboxTransaction).toHaveBeenCalledWith(1, [{ expenseId: 25378, amount: 105.3 }]));
      await waitFor(() => expect(onExpensesChanged).toHaveBeenCalled());
    });

    it('a pending deposit from the insurer is not offered Apply to insurance yet', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [dsf({ amount: -267.3, pending: true, insurance: { suggested: true } })], hiddenUnmapped: 0 });

      renderInbox();

      expect(await screen.findByRole('button', { name: 'Add income' })).toHaveClass('bank-import-primary');
      expect(screen.queryByRole('button', { name: 'Apply to insurance' })).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'More…' })).not.toBeInTheDocument();
    });

    it('splits across picked claims and only applies once the amounts add up to the deposit', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [dsf({ amount: -267.3, insurance: { suggested: false } })], hiddenUnmapped: 0 });
      plaidApi.getInsuranceCandidates.mockResolvedValue({
        deposit: { id: 1, amount: 267.3 }, candidates: [claim({ rank: 'combination' }), other], suggestion: null, paidAvailable: 0
      });

      renderInbox();
      // Nothing suggests a claim, so Add income is the main action and the rest are under More…
      expect(await screen.findByRole('button', { name: 'Add income' })).toHaveClass('bank-import-primary');
      fireEvent.click(screen.getByRole('button', { name: 'More…' }));
      const button = await screen.findByRole('button', { name: 'Apply to insurance' });
      expect(button).toHaveClass('bank-import-secondary');
      fireEvent.click(button);
      const picker = await screen.findByTestId('insurance-picker');
      await waitFor(() => expect(within(picker).getAllByTestId('insurance-candidate')).toHaveLength(2));
      const [first, second] = within(picker).getAllByRole('checkbox');
      fireEvent.click(first);
      fireEvent.click(second);

      // Expected payouts 105.30 + 162.00 add up to the deposit
      const inputs = within(picker).getAllByRole('spinbutton');
      expect(inputs.map(input => input.value)).toEqual(['105.30', '162.00']);
      expect(within(picker).getByRole('button', { name: 'Apply to claims' })).toBeEnabled();

      fireEvent.change(inputs[1], { target: { value: '150.00' } });
      expect(within(picker).getByTestId('insurance-total')).toHaveTextContent('$12.00 left to apply');
      expect(within(picker).getByRole('button', { name: 'Apply to claims' })).toBeDisabled();
    });

    it('shows paid claims only on request, and an error keeps the row', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [dsf()], hiddenUnmapped: 0 });
      plaidApi.getInsuranceCandidates
        .mockResolvedValueOnce({ deposit: {}, candidates: [claim()], suggestion: [{ expenseId: 25378, amount: 105.3 }], paidAvailable: 46 })
        .mockResolvedValueOnce({ deposit: {}, candidates: [claim(), claim({ expenseId: 9, place: 'Paid one', claimStatus: 'paid', rank: null })], suggestion: [{ expenseId: 25378, amount: 105.3 }], paidAvailable: 0 });
      plaidApi.applyInsuranceToInboxTransaction.mockRejectedValue(new Error('This bank transaction changed while it was being added.'));

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Apply to insurance' }));
      fireEvent.click(await screen.findByRole('button', { name: /Show paid claims \(46\)/ }));

      await waitFor(() => expect(plaidApi.getInsuranceCandidates).toHaveBeenLastCalledWith(1, expect.objectContaining({ includePaid: true })));
      expect(await screen.findByText(/Paid one/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Apply to claims' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('changed while it was being added');
      expect(screen.getByText('DSF - Direct deposit')).toBeInTheDocument();
    });
  });

  describe('a lender\'s deposit that is a line-of-credit draw (spec 3.10)', () => {
    const poplar = (overrides = {}) => txn({
      place: 'Poplar Canada Len - Direct deposit', rawName: 'Poplar Canada Len - Direct deposit', date: '2026-10-06', postedDate: '2026-10-06',
      amount: -4000, canAdd: false, isDeposit: true, incomeCandidates: [], loanBalance: { suggested: false }, ...overrides
    });
    const entry = (overrides = {}) => ({ id: 3, year: 2026, month: 11, balance: 8575, rate: 5.2, increase: 4000, drawn: 0, drawCount: 0, remaining: 4000, ...overrides });
    const candidates = (overrides = {}) => ({
      deposit: { id: 1, amount: 4000, date: '2026-10-06' },
      loans: [{ id: 33, name: 'Poplar HELOC', entries: [entry({ id: 4, month: 12, balance: 9225, increase: 650, remaining: 650 }), entry(), entry({ id: 2, month: 10, balance: 4575, increase: 275, remaining: 275 })] }],
      suggestion: { loanId: 33, entryId: 3, reason: 'exact' },
      ...overrides
    });

    it('is under More… for a deposit nothing suggests a loan for, and links the suggested entry without touching expenses', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [poplar()], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.getLoanBalanceCandidates.mockResolvedValue(candidates());
      plaidApi.linkLoanBalanceToInboxTransaction.mockResolvedValue({});
      const onExpensesChanged = vi.fn();

      renderInbox({ onExpensesChanged });
      expect(await screen.findByRole('button', { name: 'Add income' })).toHaveClass('bank-import-primary');
      expect(screen.queryByText('Loan draw')).not.toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'More…' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Link to loan balance' }));

      const picker = await screen.findByTestId('loan-balance-picker');
      await waitFor(() => expect(within(picker).getAllByTestId('loan-balance-entry')).toHaveLength(3));
      // The entry whose increase equals the draw is pre-selected, not the newest
      const radios = within(picker).getAllByRole('radio');
      expect(radios.map(radio => radio.checked)).toEqual([false, true, false]);
      expect(within(picker).getByText('Exact')).toBeInTheDocument();
      fireEvent.click(within(picker).getByRole('button', { name: /^Link \$4,000\.00 to / }));

      await waitFor(() => expect(plaidApi.linkLoanBalanceToInboxTransaction).toHaveBeenCalledWith(1, 3));
      await waitFor(() => expect(screen.queryByText('Poplar Canada Len - Direct deposit')).not.toBeInTheDocument());
      expect(onExpensesChanged).not.toHaveBeenCalled();
    });

    it('is the main action, with a badge, when the same description was linked to a loan before', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [poplar({ loanBalance: { suggested: true } })], hiddenUnmapped: 0 });

      renderInbox();

      expect(await screen.findByText('Loan draw')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Link to loan balance' })).toHaveClass('bank-import-primary');
    });

    it('is not offered for a deposit when the install has no line of credit', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [poplar({ loanBalance: null })], hiddenUnmapped: 0 });

      renderInbox();

      expect(await screen.findByRole('button', { name: 'Add income' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Link to loan balance' })).not.toBeInTheDocument();
      // More… still holds the other deposit actions, but not this one
      fireEvent.click(screen.getByRole('button', { name: 'More…' }));
      expect(await screen.findByRole('button', { name: 'Apply to insurance' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Link to loan balance' })).not.toBeInTheDocument();
    });

    it('says so when the loan has no balance entry yet, and keeps Link disabled', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [poplar({ loanBalance: { suggested: true } })], hiddenUnmapped: 0 });
      plaidApi.getLoanBalanceCandidates.mockResolvedValue({ deposit: {}, loans: [{ id: 33, name: 'Poplar HELOC', entries: [] }], suggestion: null });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Link to loan balance' }));

      const picker = await screen.findByTestId('loan-balance-picker');
      expect(await within(picker).findByText(/has no balance entries yet/)).toBeInTheDocument();
      expect(within(picker).getByRole('button', { name: /^Link / })).toBeDisabled();
    });
  });

  describe('refunds and deposits that repay an expense', () => {
    const refund = (overrides = {}) => txn({
      id: 1, place: 'HomeSense', rawName: 'HOMESENSE #123 MARKHAM', date: '2026-11-16', postedDate: '2026-11-16', amount: -13.74, canAdd: false,
      paymentMethodType: 'credit_card', paymentMethodName: 'CIBC MC', reimbursement: { kind: 'refund', suggested: true }, ...overrides
    });
    const purchase = { expenseId: 41, date: '2026-11-12', place: 'HomeSense', notes: null, type: 'Household', method: 'CIBC MC', amount: 50, charged: 50, reimbursed: 0, tags: ['merchant'], alreadyEntered: false };

    it('offers Apply to an expense on a refund, suggests it, and applies it with the expenses reloaded', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [refund()], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.getReimbursementCandidates.mockResolvedValue({
        kind: 'refund', row: { id: 1, amount: 13.74 }, candidates: [purchase], suggestion: [{ expenseId: 41, amount: 13.74, alreadyEntered: false }], moreAvailable: false
      });
      plaidApi.applyReimbursementToInboxTransaction.mockResolvedValue({});
      const onExpensesChanged = vi.fn();

      renderInbox({ onExpensesChanged });
      expect(await screen.findByText('Refund')).toBeInTheDocument();
      const button = screen.getByRole('button', { name: 'Apply to an expense' });
      expect(button).toHaveClass('bank-import-primary');
      fireEvent.click(button);
      fireEvent.click(await screen.findByRole('button', { name: 'Apply refund' }));

      await waitFor(() => expect(plaidApi.applyReimbursementToInboxTransaction).toHaveBeenCalledWith(1, [{ expenseId: 41, amount: 13.74 }]));
      await waitFor(() => expect(onExpensesChanged).toHaveBeenCalled());
    });

    it('a deposit gets the same action, secondary unless something fits, and rows that cannot repay an expense get none', async () => {
      plaidApi.getInbox.mockResolvedValue({
        transactions: [
          txn({ id: 2, amount: -40, canAdd: false, isDeposit: true, incomeCandidates: [], reimbursement: { kind: 'deposit', suggested: false } }),
          txn({ id: 3 })
        ],
        hiddenUnmapped: 0
      });

      renderInbox();
      const rows = await screen.findAllByTestId('inbox-row');

      fireEvent.click(within(rows[0]).getByRole('button', { name: 'More…' }));
      const button = within(rows[0]).getByRole('button', { name: 'Apply to an expense' });
      expect(button).toHaveClass('bank-import-secondary');
      expect(within(rows[0]).queryByText('Repays an expense')).not.toBeInTheDocument();
      expect(within(rows[1]).queryByRole('button', { name: 'Apply to an expense' })).not.toBeInTheDocument();
    });
  });

  describe('a charge entered as several expenses (spec 3.9)', () => {
    const brio = (overrides = {}) => txn({
      id: 7, place: 'Brio', rawName: 'Brio Bodywear Inc-Hamilton - Purchase', date: '2026-11-20', postedDate: '2026-11-20', amount: 326.49,
      paymentMethodId: 6, paymentMethodType: 'credit_card', paymentMethodName: 'WS VISA', split: { suggested: true }, ...overrides
    });
    const parts = [
      { expenseId: 1, date: '2026-11-20', place: 'Brio', notes: 'Pointe + Accessories', type: 'Recreation Activities', amount: 244.02, originalCost: null, charged: 244.02 },
      { expenseId: 2, date: '2026-11-20', place: 'Brio', notes: 'Suit & Ballet Shoes', type: 'Gifts', amount: 82.47, originalCost: null, charged: 82.47 }
    ];

    it('offers Match, a badge and a primary Match several button when the expenses add up, and matches them all', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [brio()], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.getSplitCandidates.mockResolvedValue({
        mode: 'match', row: { id: 7 }, bankAmount: 326.49, partsTotal: 0, remaining: 326.49, minExpenses: 2, parts: [], candidates: parts, suggestion: [1, 2]
      });
      plaidApi.splitBankTransaction.mockResolvedValue({});
      const onExpensesChanged = vi.fn();

      renderInbox({ onExpensesChanged });
      expect(await screen.findByText('Adds up: several expenses')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Match' }));
      const offer = screen.getByTestId('split-offer');
      expect(within(offer).getByRole('button', { name: 'Match several expenses…' })).toHaveClass('bank-import-primary');
      fireEvent.click(within(offer).getByRole('button', { name: 'Match several expenses…' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Match expenses' }));

      await waitFor(() => expect(plaidApi.splitBankTransaction).toHaveBeenCalledWith(7, [1, 2]));
      await waitFor(() => expect(onExpensesChanged).toHaveBeenCalled());
    });

    it('a charge with only possible parts still gets Match, a secondary button and no badge; a row without split gets neither', async () => {
      plaidApi.getInbox.mockResolvedValue({
        transactions: [brio({ split: { suggested: false } }), txn({ id: 8, place: 'Plain', split: null })],
        hiddenUnmapped: 0
      });

      renderInbox();
      const rows = await screen.findAllByTestId('inbox-row');

      expect(within(rows[0]).queryByText('Adds up: several expenses')).not.toBeInTheDocument();
      fireEvent.click(within(rows[0]).getByRole('button', { name: 'Match' }));
      expect(within(screen.getByTestId('split-offer')).getByRole('button', { name: 'Match several expenses…' })).toHaveClass('bank-import-secondary');
      expect(within(rows[1]).queryByRole('button', { name: 'Match' })).not.toBeInTheDocument();
    });
  });

  describe('adding a charge as one expense per category', () => {
    const receipt = (overrides = {}) => txn({ amount: 100, place: 'Costco', suggestedCategory: 'Groceries', ...overrides });
    const openSplit = async () => {
      fireEvent.click(await screen.findByRole('button', { name: 'Add' }));
      fireEvent.click(screen.getByRole('button', { name: 'Split across categories' }));
    };

    it('adds the parts once they add up to the charge, with the bank place and date, and refreshes expenses', async () => {
      const onExpensesChanged = vi.fn();
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [receipt()], hiddenUnmapped: 0 })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0 });
      plaidApi.addInboxTransactionAsSplit.mockResolvedValue({ transaction: {}, expenses: [{ id: 1 }, { id: 2 }] });

      renderInbox({ onExpensesChanged });
      await openSplit();
      const add = screen.getByRole('button', { name: 'Add 2 expenses' });
      expect(add).toBeDisabled();
      expect(screen.getByRole('status')).toHaveTextContent('$100.00 left to allocate');

      fireEvent.change(screen.getAllByLabelText(/^Amount/)[0], { target: { value: '70.25' } });
      fireEvent.change(screen.getByLabelText('Category 2 *'), { target: { value: 'Pet Care' } });
      fireEvent.change(screen.getAllByLabelText(/^Amount/)[1], { target: { value: '29.75' } });
      expect(add).toBeEnabled();
      fireEvent.click(add);

      await waitFor(() => expect(plaidApi.addInboxTransactionAsSplit).toHaveBeenCalledWith(1, {
        place: 'Costco',
        date: '2026-10-10',
        parts: [{ type: 'Groceries', amount: 70.25, notes: '' }, { type: 'Pet Care', amount: 29.75, notes: '' }]
      }));
      await waitFor(() => expect(screen.queryByText('Costco')).not.toBeInTheDocument());
      expect(onExpensesChanged).toHaveBeenCalled();
    });

    it('does not add parts that are over or short of the charge', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [receipt()], hiddenUnmapped: 0 });

      renderInbox();
      await openSplit();
      fireEvent.change(screen.getAllByLabelText(/^Amount/)[0], { target: { value: '70' } });
      fireEvent.change(screen.getAllByLabelText(/^Amount/)[1], { target: { value: '31' } });

      expect(screen.getByRole('status')).toHaveTextContent('$1.00 over the total');
      expect(screen.getByRole('button', { name: 'Add 2 expenses' })).toBeDisabled();
    });

    it('keeps the form open and shows the reason when the server refuses', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [receipt()], hiddenUnmapped: 0 });
      plaidApi.addInboxTransactionAsSplit.mockRejectedValue(new Error('This bank transaction changed meanwhile.'));

      renderInbox();
      await openSplit();
      fireEvent.change(screen.getAllByLabelText(/^Amount/)[0], { target: { value: '60' } });
      fireEvent.change(screen.getAllByLabelText(/^Amount/)[1], { target: { value: '40' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add 2 expenses' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('This bank transaction changed meanwhile.');
      expect(screen.getByTestId('add-split-form')).toBeInTheDocument();
    });
  });

  describe('pending transactions', () => {
    it('marks pending rows and still lets you add them', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [txn({ pending: true })], hiddenUnmapped: 0, cancelled: [] });

      renderInbox();

      expect(await screen.findByText('Pending')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
    });

    it('reviews a dropped pending charge: link to the settled transaction, keep, or delete', async () => {
      const cancelledRow = {
        id: 7, date: '2026-10-10', place: 'Gas Station', amount: 100, accountMask: '1234', paymentMethodName: 'Visa',
        expense: { id: 55, place: 'Gas Station', amount: 100, date: '2026-10-10' },
        settledCandidates: [{ id: 8, date: '2026-10-12', place: 'GAS STATION', amount: 62.4 }]
      };
      plaidApi.getInbox.mockResolvedValue({ transactions: [], hiddenUnmapped: 0, cancelled: [cancelledRow] });
      plaidApi.resolveCancelledPending.mockResolvedValue({ action: 'link' });
      const onExpensesChanged = vi.fn();

      renderInbox({ onExpensesChanged });
      const row = await screen.findByTestId('cancelled-row');
      expect(within(row).getByText('Cancelled at bank')).toBeInTheDocument();
      expect(within(row).getByText(/GAS STATION · \$62\.40/)).toBeInTheDocument();
      expect(screen.queryByText(/Nothing to review/)).not.toBeInTheDocument();

      fireEvent.click(within(row).getByRole('button', { name: 'Link' }));
      await waitFor(() => expect(plaidApi.resolveCancelledPending).toHaveBeenCalledWith(7, { action: 'link', postedId: 8 }));
      await waitFor(() => expect(onExpensesChanged).toHaveBeenCalled());

      fireEvent.click(within(row).getByRole('button', { name: 'Delete expense' }));
      await waitFor(() => expect(plaidApi.resolveCancelledPending).toHaveBeenCalledWith(7, { action: 'delete_expense' }));
    });
  });

  it('refunds can only be ignored', async () => {
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn({ amount: -10, canAdd: false })], hiddenUnmapped: 0 });
    plaidApi.ignoreInboxTransaction.mockResolvedValue({ transaction: {} });

    renderInbox();
    expect(await screen.findByText('Refund / credit')).toBeInTheDocument();
    // Money in reads as +$, whatever sign Plaid gives it
    expect(screen.getByText('+$10.00')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ignore' }));

    await waitFor(() => expect(plaidApi.ignoreInboxTransaction).toHaveBeenCalledWith(1));
    await waitFor(() => expect(screen.queryByText('Coffee Shop')).not.toBeInTheDocument());
  });

  it('tells the header badge when an Inbox decision changed what is waiting', async () => {
    const onInboxChanged = vi.fn();
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn({ amount: -10, canAdd: false })], hiddenUnmapped: 0 });
    plaidApi.ignoreInboxTransaction.mockResolvedValue({ transaction: {} });

    renderInbox({ onInboxChanged });
    fireEvent.click(await screen.findByRole('button', { name: 'Ignore' }));

    await waitFor(() => expect(onInboxChanged).toHaveBeenCalledTimes(1));
  });

  it('does not tell the badge about a decision that failed', async () => {
    const onInboxChanged = vi.fn();
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn()], hiddenUnmapped: 0 });
    plaidApi.ignoreInboxTransaction.mockRejectedValue(new Error('Bank transaction was already added'));

    renderInbox({ onInboxChanged });
    fireEvent.click(await screen.findByRole('button', { name: 'Ignore' }));

    await screen.findByRole('alert');
    expect(onInboxChanged).not.toHaveBeenCalled();
  });

  it('shows the server error on the row and keeps it', async () => {
    plaidApi.getInbox.mockResolvedValue({ transactions: [txn()], hiddenUnmapped: 0 });
    plaidApi.ignoreInboxTransaction.mockRejectedValue(new Error('Bank transaction was already added'));

    renderInbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Ignore' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('already added');
    expect(screen.getByText('Coffee Shop')).toBeInTheDocument();
  });

  it('restores ignored transactions from the Ignored filter', async () => {
    plaidApi.getInbox.mockImplementation(async (status) => (
      status === 'ignored'
        ? { transactions: [txn({ status: 'ignored' })], hiddenUnmapped: 0 }
        : { transactions: [], hiddenUnmapped: 0 }
    ));
    plaidApi.unignoreInboxTransaction.mockResolvedValue({ transaction: {} });

    renderInbox();
    fireEvent.click(await screen.findByRole('button', { name: 'Done & ignored' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Undo ignore' }));

    await waitFor(() => expect(plaidApi.unignoreInboxTransaction).toHaveBeenCalledWith(1));
  });

  describe('To review / Not expenses', () => {
    const transfer = (overrides = {}) => txn({
      id: 20, transactionId: 'xfer', place: 'To savings', rawName: 'To savings', amount: 300, bucket: 'not_expense', kind: 'transfer', ...overrides
    });

    it('shows each tab with its count and fetches the Not expenses tab by bucket', async () => {
      plaidApi.getInbox.mockImplementation(async (status, bucket) => ({
        transactions: status === 'new' && bucket === 'not_expense' ? [transfer()] : [txn({ bucket: 'spending' })],
        hiddenUnmapped: 0,
        counts: { toReview: 4, notExpenses: 1 }
      }));

      renderInbox();

      fireEvent.click(await screen.findByRole('button', { name: 'Not expenses (1)' }));
      expect(screen.getByRole('button', { name: 'To review (4)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Done & ignored' })).toBeInTheDocument();
      expect(await screen.findByText('To savings')).toBeInTheDocument();
      expect(plaidApi.getInbox).toHaveBeenLastCalledWith('new', 'not_expense', expect.any(Object));
      expect(screen.getByTestId('inbox-kind-badge')).toHaveTextContent('Transfer');
    });

    it('opens on the tab it is asked for (Open Inbox from a card balance cause)', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [transfer()], hiddenUnmapped: 0, counts: { toReview: 0, notExpenses: 1 } });

      renderInbox({ initialView: 'not_expense' });

      expect(await screen.findByText('To savings')).toBeInTheDocument();
      expect(plaidApi.getInbox).toHaveBeenCalledWith('new', 'not_expense', expect.any(Object));
      expect(screen.getByRole('button', { name: 'Not expenses (1)' })).toHaveAttribute('aria-pressed', 'true');
    });

    it('keeps the actions on a Not expenses row, with Done instead of Ignore, and moves it back to To review', async () => {
      const onInboxChanged = vi.fn();
      plaidApi.getInbox.mockImplementation(async (status, bucket) => ({
        transactions: bucket === 'not_expense' ? [transfer({ matchCandidates: [{ id: 3, date: '2026-10-10', place: 'Savings', amount: 300 }] })] : [],
        hiddenUnmapped: 0,
        counts: { toReview: 0, notExpenses: 1 }
      }));
      plaidApi.setInboxTransactionBucket.mockResolvedValue({ transaction: {} });

      renderInbox({ onInboxChanged });
      fireEvent.click(await screen.findByRole('button', { name: 'Not expenses (1)' }));
      const row = await screen.findByTestId('inbox-row');
      for (const name of ['Add', 'Match', 'Done']) expect(within(row).getByRole('button', { name })).toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: 'Not an expense' })).not.toBeInTheDocument();
      expect(within(row).queryByRole('button', { name: 'Ignore' })).not.toBeInTheDocument();
      fireEvent.click(within(row).getByRole('button', { name: 'Move to To review' }));

      await waitFor(() => expect(plaidApi.setInboxTransactionBucket).toHaveBeenCalledWith(20, 'spending'));
      await waitFor(() => expect(screen.queryByText('To savings')).not.toBeInTheDocument());
      expect(screen.getByRole('button', { name: 'To review (1)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Not expenses (0)' })).toBeInTheDocument();
      expect(onInboxChanged).toHaveBeenCalled();
    });

    it('Not an expense finishes a To review row: it leaves both tabs', async () => {
      plaidApi.getInbox.mockResolvedValue({ transactions: [txn({ bucket: 'spending' })], hiddenUnmapped: 0, counts: { toReview: 1, notExpenses: 0 } });
      plaidApi.setInboxTransactionBucket.mockResolvedValue({ transaction: {} });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Not an expense' }));

      await waitFor(() => expect(plaidApi.setInboxTransactionBucket).toHaveBeenCalledWith(1, 'not_expense'));
      expect(await screen.findByRole('button', { name: 'To review (0)' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Not expenses (0)' })).toBeInTheDocument();
    });

    it('Mark all done clears the Not expenses tab', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [], hiddenUnmapped: 0, counts: { toReview: 0, notExpenses: 2 } })
        .mockResolvedValueOnce({ transactions: [transfer(), transfer({ id: 21, transactionId: 'x2' })], hiddenUnmapped: 0, counts: { toReview: 0, notExpenses: 2 } })
        .mockResolvedValue({ transactions: [], hiddenUnmapped: 0, counts: { toReview: 0, notExpenses: 0 } });
      plaidApi.markAllNotExpensesDone.mockResolvedValue({ done: 2 });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Not expenses (2)' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Mark all done' }));

      await waitFor(() => expect(plaidApi.markAllNotExpensesDone).toHaveBeenCalled());
      expect(await screen.findByRole('button', { name: 'Not expenses (0)' })).toBeInTheDocument();
    });

    it('a row marked not an expense is listed under Done & ignored, and Undo brings it back', async () => {
      plaidApi.getInbox.mockImplementation(async (status) => ({
        transactions: status === 'ignored' ? [transfer({ status: 'ignored' })] : [],
        hiddenUnmapped: 0
      }));
      plaidApi.unignoreInboxTransaction.mockResolvedValue({ transaction: {} });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Done & ignored' }));
      expect(await screen.findByTestId('inbox-done-badge')).toHaveTextContent('Not an expense');
      fireEvent.click(screen.getByRole('button', { name: 'Undo not an expense' }));

      await waitFor(() => expect(plaidApi.unignoreInboxTransaction).toHaveBeenCalledWith(20));
    });
  });

  describe('credit card payments', () => {
    const cp = (overrides = {}) => ({
      side: 'card', kind: 'card_payment', looksLikeCardPayment: true, pairCandidates: [], paymentCandidates: [], ...overrides
    });
    const debitPair = (overrides = {}) => ({
      id: 11, date: '2026-10-30', amount: 3471.31, accountName: 'Chequing', accountMask: '5070', paymentMethodName: 'Debit', ...overrides
    });
    const visaCredit = (overrides = {}) => txn({
      id: 10, transactionId: 'visa-credit', place: 'Credit Card Payment - From: Cash', rawName: 'Credit Card Payment - From: Cash',
      amount: -3471.31, date: '2026-10-30', postedDate: '2026-10-30', accountMask: 'KL54', paymentMethodId: 4, paymentMethodName: 'WS VISA',
      canAdd: false, cardPayment: cp({ pairCandidates: [debitPair()] }), ...overrides
    });
    const chequingDebit = (overrides = {}) => txn({
      id: 11, transactionId: 'visa-debit', place: 'Credit Card Payment', rawName: 'Credit Card Payment', amount: 3471.31,
      date: '2026-10-30', postedDate: '2026-10-30', accountMask: '5070', paymentMethodName: 'Debit', suggestedCategory: null,
      cardPayment: cp({ side: 'funding', kind: null, pairCandidates: [{ id: 10, date: '2026-10-30', amount: -3471.31, accountMask: 'KL54', paymentMethodId: 4, paymentMethodName: 'WS VISA' }] }),
      ...overrides
    });
    const respond = (transactions, extra = {}) => plaidApi.getInbox
      .mockResolvedValueOnce({ transactions, hiddenUnmapped: 0, creditCards: [], ...extra })
      .mockResolvedValue({ transactions: [], hiddenUnmapped: 0, creditCards: [] });

    it('labels a credit on a card as a card payment instead of a refund, and offers Record payment', async () => {
      respond([visaCredit(), visaCredit({ id: 12, transactionId: 'refund', place: 'AMAZON REFUND', amount: -25, cardPayment: cp({ kind: null, looksLikeCardPayment: false }) })]);

      renderInbox();

      expect(await screen.findByText('Card payment')).toBeInTheDocument();
      // A credit nothing says is a payment keeps its label, and can still be recorded
      expect(screen.getAllByText('Refund / credit')).toHaveLength(1);
      expect(screen.getAllByRole('button', { name: 'Record payment' })).toHaveLength(2);
    });

    it('records the payment and takes the paying debit along when exactly one could have paid it', async () => {
      const onExpensesChanged = vi.fn();
      respond([visaCredit(), chequingDebit()]);
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: true, payment: { id: 5 }, linkedTransactionIds: [10, 11] });

      renderInbox({ onExpensesChanged });
      const rows = await screen.findAllByTestId('inbox-row');
      fireEvent.click(within(rows[0]).getByRole('button', { name: 'Record payment' }));

      const panel = await screen.findByTestId('card-payment-panel');
      expect(panel).toHaveTextContent('Records a $3,471.31 payment to WS VISA dated Oct 30, 2026');
      expect(within(panel).getByLabelText(/Also mark the Debit ••5070 debit on Oct 30, 2026 as this payment/)).toBeChecked();
      fireEvent.click(within(panel).getByRole('button', { name: 'Record payment' }));

      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(10, { alsoLinkId: 11 }));
      await waitFor(() => expect(screen.queryByText('Credit Card Payment')).not.toBeInTheDocument());
      expect(onExpensesChanged).toHaveBeenCalled();
    });

    it('records the credit alone when the paying debit is unchecked', async () => {
      respond([visaCredit()]);
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: true, payment: { id: 5 }, linkedTransactionIds: [10] });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
      const panel = await screen.findByTestId('card-payment-panel');
      fireEvent.click(within(panel).getByLabelText(/Also mark/));
      fireEvent.click(within(panel).getByRole('button', { name: 'Record payment' }));

      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(10, {}));
    });

    it('makes the user choose when several debits could have paid it', async () => {
      respond([visaCredit({ cardPayment: cp({ pairCandidates: [debitPair(), debitPair({ id: 13, accountMask: '9999' })] }) })]);
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: true, payment: { id: 5 }, linkedTransactionIds: [10, 13] });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
      const panel = await screen.findByTestId('card-payment-panel');
      expect(within(panel).getByLabelText(/Don't link a debit/)).toBeChecked();
      fireEvent.click(within(panel).getByLabelText(/••9999/));
      fireEvent.click(within(panel).getByRole('button', { name: 'Record payment' }));

      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(10, { alsoLinkId: 13 }));
    });

    it('offers to match a payment already entered by hand instead of recording it twice', async () => {
      const byHand = { id: 7, paymentMethodId: 4, paymentMethodName: 'WS VISA', date: '2026-10-29', amount: 3471.31, notes: 'by hand' };
      respond([visaCredit({ cardPayment: cp({ paymentCandidates: [byHand] }) })]);
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: false, payment: byHand, linkedTransactionIds: [10] });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
      const panel = await screen.findByTestId('card-payment-panel');
      expect(panel).toHaveTextContent(/Already recorded for WS VISA/);
      fireEvent.click(within(within(panel).getByTestId('payment-candidate')).getByRole('button', { name: 'Match' }));

      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(10, { creditCardPaymentId: 7 }));
    });

    it('cannot record a pending credit', async () => {
      respond([visaCredit({ pending: true })]);

      renderInbox();

      expect(await screen.findByRole('button', { name: 'Record payment' })).toBeDisabled();
    });

    it('offers Record payment on the debit, and keeps Add with a double-count warning', async () => {
      respond([chequingDebit()], { creditCards: [{ id: 4, name: 'WS VISA', connected: true }] });

      renderInbox();

      expect(await screen.findByText('Card payment')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Link to card payment' })).not.toBeInTheDocument();
      await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Add' })); });
      expect(screen.getByRole('note')).toHaveTextContent(/counts the spending twice/);
    });

    it('does not warn when adding an ordinary purchase', async () => {
      respond([txn()]);

      renderInbox();
      const add = await screen.findByRole('button', { name: 'Add' });
      await act(async () => { fireEvent.click(add); });

      expect(screen.queryByRole('note')).not.toBeInTheDocument();
    });

    it('links a debit to a payment that is already recorded', async () => {
      const recorded = { id: 5, paymentMethodId: 4, paymentMethodName: 'WS VISA', date: '2026-10-30', amount: 3471.31, notes: 'Bank: Credit Card Payment' };
      respond([chequingDebit({ cardPayment: cp({ side: 'funding', kind: null, paymentCandidates: [recorded] }) })]);
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: false, payment: recorded, linkedTransactionIds: [11] });

      renderInbox();
      expect(await screen.findByText('Card payment → WS VISA')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Link to card payment' }));
      const panel = await screen.findByTestId('card-payment-panel');
      fireEvent.click(within(panel).getByRole('button', { name: 'Link' }));

      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(11, { creditCardPaymentId: 5 }));
    });

    it('records a debit to any card, the suggested one preselected; a connected card\'s credit links later', async () => {
      respond(
        [chequingDebit({ cardPayment: cp({ side: 'funding', kind: 'card_payment', pairCandidates: [], suggestedCardId: 4 }) })],
        { creditCards: [{ id: 4, name: 'CIBC MC', connected: true }, { id: 12, name: 'Store Card', connected: false }] }
      );
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: true, payment: { id: 6 }, linkedTransactionIds: [11] });

      renderInbox();
      expect(await screen.findByText(/its credit links to this payment by itself/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
      const suggested = await screen.findByTestId('card-payment-panel');
      expect(within(suggested).getByLabelText('Card')).toHaveValue('4');
      expect(suggested).toHaveTextContent('Its credit links to it when it arrives.');
      fireEvent.click(within(suggested).getByRole('button', { name: 'Record payment' }));
      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(11, { paymentMethodId: 4 }));
    });

    it('records a debit from its card credit already in the inbox', async () => {
      respond([chequingDebit({ cardPayment: cp({ side: 'funding', kind: null, suggestedCardId: 4,
        pairCandidates: [{ id: 10, date: '2026-10-30', amount: -3471.31, accountMask: 'KL54', paymentMethodId: 4, paymentMethodName: 'WS VISA' }] }) })],
      { creditCards: [{ id: 4, name: 'WS VISA', connected: true }] });
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: true, payment: { id: 6 }, linkedTransactionIds: [10, 11] });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
      const panel = await screen.findByTestId('card-payment-panel');
      expect(panel).toHaveTextContent('is linked too');
      fireEvent.click(within(panel).getByRole('button', { name: 'Record payment' }));
      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(11, { alsoLinkId: 10 }));
    });

    it('asks which card when none is suggested', async () => {
      respond(
        [chequingDebit({ cardPayment: cp({ side: 'funding', kind: null, looksLikeCardPayment: true, pairCandidates: [] }) })],
        { creditCards: [{ id: 9, name: 'Amex', connected: false }, { id: 12, name: 'Store Card', connected: false }] }
      );
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: true, payment: { id: 6 }, linkedTransactionIds: [11] });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
      const panel = await screen.findByTestId('card-payment-panel');
      const submit = within(panel).getByRole('button', { name: 'Record payment' });
      expect(submit).toBeDisabled();
      fireEvent.change(within(panel).getByLabelText('Card'), { target: { value: '12' } });
      fireEvent.click(submit);

      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(11, { paymentMethodId: 12 }));
    });

    it('offers nothing for a debit that is not a card payment', async () => {
      respond([txn({ id: 20, transactionId: 'hydro', place: 'HYDRO ONE - Bill payment', cardPayment: null })]);

      renderInbox();

      await screen.findByText('HYDRO ONE - Bill payment');
      expect(screen.queryByText(/card payment/i)).not.toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Record payment/ })).not.toBeInTheDocument();
    });

    it('reloads when a card payment changes elsewhere, and the pre-checked debit follows the new candidates', async () => {
      plaidApi.getInbox
        .mockResolvedValueOnce({ transactions: [visaCredit()], hiddenUnmapped: 0, creditCards: [] })
        .mockResolvedValue({
          transactions: [visaCredit({ cardPayment: cp({ pairCandidates: [debitPair({ id: 13, accountMask: '9999' })] }) })],
          hiddenUnmapped: 0,
          creditCards: []
        });
      plaidApi.cardPaymentInboxTransaction.mockResolvedValue({ created: true, payment: { id: 5 }, linkedTransactionIds: [10, 13] });

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
      const before = await screen.findByTestId('card-payment-panel');
      expect(within(before).getByLabelText(/Also mark the Debit ••5070/)).toBeChecked();

      // Deleting a card payment in another tab (or a sync) changes what could have paid this credit
      act(() => { window.dispatchEvent(new CustomEvent('syncEvent', { detail: { entityType: 'credit_card' } })); });

      const panel = await screen.findByTestId('card-payment-panel');
      await waitFor(() => expect(within(panel).getByLabelText(/Also mark the Debit ••9999/)).toBeChecked());
      fireEvent.click(within(panel).getByRole('button', { name: 'Record payment' }));

      await waitFor(() => expect(plaidApi.cardPaymentInboxTransaction).toHaveBeenCalledWith(10, { alsoLinkId: 13 }));
      expect(plaidApi.getInbox.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('shows the failure and keeps the row when the server refuses', async () => {
      respond([visaCredit({ cardPayment: cp() })]);
      plaidApi.cardPaymentInboxTransaction.mockRejectedValue(new Error('Bank transaction was already reviewed'));

      renderInbox();
      fireEvent.click(await screen.findByRole('button', { name: 'Record payment' }));
      fireEvent.click(within(await screen.findByTestId('card-payment-panel')).getByRole('button', { name: 'Record payment' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('already reviewed');
      expect(screen.getByText('Credit Card Payment - From: Cash')).toBeInTheDocument();
    });
  });

  describe('contributions (spec 3.3)', () => {
    const investments = [{ id: 30, name: 'Jordan RESP WS', type: 'RESP' }, { id: 31, name: 'Avery RESP WS', type: 'RESP' }];
    const transfer = (overrides = {}) => txn({
      id: 40, transactionId: 'resp-1', place: 'Transfer out', rawName: 'Transfer out', amount: 75, date: '2026-11-27',
      postedDate: '2026-11-27', bucket: 'not_expense', kind: 'transfer', suggestedCategory: null,
      contribution: { suggestedInvestmentId: 31 }, ...overrides
    });
    const respond = (transactions, extra = {}) => plaidApi.getInbox
      .mockResolvedValueOnce({ transactions, hiddenUnmapped: 0, creditCards: [], investments, ...extra })
      .mockResolvedValue({ transactions: [], hiddenUnmapped: 0, creditCards: [], investments });

    it('records a transfer to the suggested investment, which the row names', async () => {
      respond([transfer()]);
      plaidApi.contributionInboxTransaction.mockResolvedValue({ contribution: { id: 1 }, transaction: { id: 40 } });

      renderInbox({ initialView: 'not_expense' });
      expect(await screen.findByText('Contribution: Avery RESP WS')).toBeInTheDocument();
      const button = screen.getByRole('button', { name: 'Record contribution' });
      expect(button).toHaveClass('bank-import-primary');
      fireEvent.click(button);
      const panel = await screen.findByTestId('contribution-panel');
      expect(within(panel).getByLabelText('Investment')).toHaveValue('31');
      expect(panel).toHaveTextContent('Records a $75.00 contribution to Avery RESP WS');
      fireEvent.click(within(panel).getByRole('button', { name: 'Record contribution' }));

      await waitFor(() => expect(plaidApi.contributionInboxTransaction).toHaveBeenCalledWith(40, 31));
      await waitFor(() => expect(screen.queryByText('Transfer out')).not.toBeInTheDocument());
    });

    it('asks which investment when none is suggested, and offers nothing without a contribution offer', async () => {
      respond([transfer({ contribution: { suggestedInvestmentId: null } }), transfer({ id: 41, transactionId: 'hydro', place: 'Hydro', rawName: 'Hydro', contribution: null })]);

      renderInbox({ initialView: 'not_expense' });
      const buttons = await screen.findAllByRole('button', { name: 'Record contribution' });
      expect(buttons).toHaveLength(1);
      expect(buttons[0]).toHaveClass('bank-import-secondary');
      fireEvent.click(buttons[0]);
      const panel = await screen.findByTestId('contribution-panel');
      const submit = within(panel).getByRole('button', { name: 'Record contribution' });
      expect(submit).toBeDisabled();
      fireEvent.change(within(panel).getByLabelText('Investment'), { target: { value: '30' } });
      fireEvent.click(submit);

      await waitFor(() => expect(plaidApi.contributionInboxTransaction).toHaveBeenCalledWith(40, 30));
    });
  });
});
