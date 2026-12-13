import {
  addInboxTransaction, addInboxTransactionAsSplit, matchInboxTransaction, matchInboxTransactionToFixed, matchInboxTransactionToIncome,
  addInboxTransactionAsIncome, cardPaymentInboxTransaction, contributionInboxTransaction, ignoreInboxTransaction, unignoreInboxTransaction,
  applyInsuranceToInboxTransaction, applyReimbursementToInboxTransaction, linkLoanBalanceToInboxTransaction, setInboxTransactionBucket, splitBankTransaction
} from '../../../services/plaidApi';

/**
 * Inbox decisions on one bank transaction: the API call for each, and whether it can change other screens.
 * `changesData`: it created or changed an expense, fixed expense, income or card payment, so expenses and the
 * summary reload and the Inbox is fetched again (what was matched is no longer a candidate for other rows).
 * Ignore, Undo ignore and moving between To review and Not expenses (`bucket`) only move the row between the
 * Inbox filters.
 * Adding an Inbox action is one entry here plus its form or picker in InboxRow.
 */
export const INBOX_ACTIONS = {
  add: { run: (id, fields) => addInboxTransaction(id, fields), changesData: true },
  // The charge as one new expense per category; the payload is { parts, place, date }
  'add-split': { run: (id, fields) => addInboxTransactionAsSplit(id, fields), changesData: true },
  // The payload is an expense id, or { expenseId, updateAmount: true } to also use the bank's amount
  match: {
    run: (id, payload) => (typeof payload === 'object'
      ? matchInboxTransaction(id, payload.expenseId, { updateAmount: payload.updateAmount })
      : matchInboxTransaction(id, payload)),
    changesData: true
  },
  // The payload is a fixed expense id, or { fixedExpenseId, loanPayment, loanPaymentId } to also record or link a loan payment
  'match-fixed': {
    run: (id, payload) => (typeof payload === 'object'
      ? matchInboxTransactionToFixed(id, payload.fixedExpenseId, { loanPayment: payload.loanPayment, loanPaymentId: payload.loanPaymentId, updateAmount: payload.updateAmount })
      : matchInboxTransactionToFixed(id, payload)),
    changesData: true
  },
  'match-income': { run: (id, payload) => matchInboxTransactionToIncome(id, payload), changesData: true },
  'add-income': { run: (id, fields) => addInboxTransactionAsIncome(id, fields), changesData: true },
  'card-payment': { run: (id, body) => cardPaymentInboxTransaction(id, body), changesData: true },
  // A transfer recorded as a contribution to an investment (spec 3.3); the payload is the investment id
  contribution: { run: (id, investmentId) => contributionInboxTransaction(id, investmentId), changesData: true },
  insurance: { run: (id, claims) => applyInsuranceToInboxTransaction(id, claims), changesData: true },
  reimbursement: { run: (id, expenses) => applyReimbursementToInboxTransaction(id, expenses), changesData: true },
  // A lender's deposit linked to the loan balance entry it explains (spec 3.10); the payload is the entry id. Nothing
  // but the Inbox changes: the typed balance stays as it is
  loanBalance: { run: (id, loanBalanceId) => linkLoanBalanceToInboxTransaction(id, loanBalanceId), changesData: false },
  // Match the charge to several expenses already entered (spec 3.9); the payload is their ids
  split: { run: (id, expenseIds) => splitBankTransaction(id, expenseIds), changesData: true },
  ignore: { run: (id) => ignoreInboxTransaction(id), changesData: false },
  unignore: { run: (id) => unignoreInboxTransaction(id), changesData: false },
  bucket: { run: (id, bucket) => setInboxTransactionBucket(id, bucket), changesData: false }
};
