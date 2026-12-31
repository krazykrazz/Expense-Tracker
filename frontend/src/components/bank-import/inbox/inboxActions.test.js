// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as plaidApi from '../../../services/plaidApi';
import { INBOX_ACTIONS } from './inboxActions';

vi.mock('../../../services/plaidApi', () => ({
  addInboxTransaction: vi.fn(),
  addInboxTransactionAsSplit: vi.fn(),
  matchInboxTransaction: vi.fn(),
  matchInboxTransactionToFixed: vi.fn(),
  matchInboxTransactionToIncome: vi.fn(),
  addInboxTransactionAsIncome: vi.fn(),
  cardPaymentInboxTransaction: vi.fn(),
  contributionInboxTransaction: vi.fn(),
  applyInsuranceToInboxTransaction: vi.fn(),
  applyReimbursementToInboxTransaction: vi.fn(),
  linkLoanBalanceToInboxTransaction: vi.fn(),
  splitBankTransaction: vi.fn(),
  ignoreInboxTransaction: vi.fn(),
  unignoreInboxTransaction: vi.fn(),
  setInboxTransactionBucket: vi.fn()
}));

describe('INBOX_ACTIONS', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([
    ['add', 'addInboxTransaction', { type: 'Groceries' }],
    ['add-split', 'addInboxTransactionAsSplit', { parts: [{ type: 'Groceries', amount: 60 }, { type: 'Gifts', amount: 40 }] }],
    ['match', 'matchInboxTransaction', 42],
    ['match-fixed', 'matchInboxTransactionToFixed', 9],
    ['match-income', 'matchInboxTransactionToIncome', { incomeSourceId: 3, updateAmount: true }],
    ['add-income', 'addInboxTransactionAsIncome', { name: 'Gift', category: 'Gifts' }],
    ['card-payment', 'cardPaymentInboxTransaction', { alsoLinkId: 11 }],
    ['contribution', 'contributionInboxTransaction', 3],
    ['insurance', 'applyInsuranceToInboxTransaction', [{ expenseId: 5, amount: 105.3 }]],
    ['reimbursement', 'applyReimbursementToInboxTransaction', [{ expenseId: 5, amount: 13.74, alreadyEntered: true }]],
    ['split', 'splitBankTransaction', [8, 9]]
  ])('%s calls %s with the row and payload, and changes other screens', async (action, api, payload) => {
    await INBOX_ACTIONS[action].run(7, payload);

    expect(plaidApi[api]).toHaveBeenCalledWith(7, payload);
    expect(INBOX_ACTIONS[action].changesData).toBe(true);
  });

  it('match also accepts { expenseId, updateAmount } for a near-miss amount', async () => {
    await INBOX_ACTIONS.match.run(7, { expenseId: 42, updateAmount: true });

    expect(plaidApi.matchInboxTransaction).toHaveBeenCalledWith(7, 42, { updateAmount: true });
  });

  it('match-fixed also accepts the loan payment choice for a fixed expense linked to a loan', async () => {
    await INBOX_ACTIONS['match-fixed'].run(7, { fixedExpenseId: 9, loanPayment: 'link', loanPaymentId: 41 });

    expect(plaidApi.matchInboxTransactionToFixed).toHaveBeenCalledWith(7, 9, { loanPayment: 'link', loanPaymentId: 41 });
  });

  it.each([['ignore', 'ignoreInboxTransaction'], ['unignore', 'unignoreInboxTransaction']])('%s only moves the row', async (action, api) => {
    await INBOX_ACTIONS[action].run(7);

    expect(plaidApi[api]).toHaveBeenCalledWith(7);
    expect(INBOX_ACTIONS[action].changesData).toBe(false);
  });

  it('bucket moves the row between To review and Not expenses without changing other screens', async () => {
    await INBOX_ACTIONS.bucket.run(7, 'not_expense');

    expect(plaidApi.setInboxTransactionBucket).toHaveBeenCalledWith(7, 'not_expense');
    expect(INBOX_ACTIONS.bucket.changesData).toBe(false);
  });

  it('loanBalance links the deposit to a balance entry and changes nothing but the Inbox (the typed balance stays)', async () => {
    await INBOX_ACTIONS.loanBalance.run(7, 42);

    expect(plaidApi.linkLoanBalanceToInboxTransaction).toHaveBeenCalledWith(7, 42);
    expect(INBOX_ACTIONS.loanBalance.changesData).toBe(false);
  });

  it('has exactly the actions the Inbox row offers', () => {
    expect(Object.keys(INBOX_ACTIONS).sort()).toEqual(
      ['add', 'add-income', 'add-split', 'bucket', 'card-payment', 'contribution', 'ignore', 'insurance', 'loanBalance', 'match', 'match-fixed', 'match-income', 'reimbursement', 'split', 'unignore']
    );
  });
});
