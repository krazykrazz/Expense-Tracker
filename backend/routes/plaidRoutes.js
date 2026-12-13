const express = require('express');
const router = express.Router();
const plaidController = require('../controllers/plaidController');
const { isEnabled } = require('../config/plaid');

// Status and settings always answer: the UI needs them to show and fix an incomplete configuration
router.get('/status', plaidController.getStatus);
router.get('/settings', plaidController.getSettings);
router.put('/settings', plaidController.saveSettings);
router.post('/settings/test', plaidController.testSettings);
router.delete('/settings', plaidController.clearSettings);

// The Inbox and file imports never contact Plaid, so they work without keys: a bank Plaid can't connect (RBC) is
// imported from files only (spec 2.9)
router.get('/file-accounts', plaidController.listFileAccounts);
router.post('/payment-methods/:id/import-file', plaidController.importPaymentMethodFile);
router.get('/inbox', plaidController.getInbox);
router.post('/inbox/not-expenses/done', plaidController.markAllNotExpensesDone);
router.post('/inbox/:id/add', plaidController.addAsExpense);
router.post('/inbox/:id/add-split', plaidController.addAsSplit);
router.post('/inbox/:id/match', plaidController.matchToExpense);
router.post('/inbox/:id/match-fixed', plaidController.matchToFixedExpense);
router.post('/inbox/:id/match-income', plaidController.matchToIncome);
router.post('/inbox/:id/add-income', plaidController.addAsIncome);
router.post('/inbox/:id/card-payment', plaidController.cardPayment);
router.post('/inbox/:id/contribution', plaidController.recordContribution);
router.get('/inbox/:id/insurance-candidates', plaidController.getInsuranceCandidates);
router.post('/inbox/:id/insurance', plaidController.applyInsurance);
router.delete('/inbox/:id/insurance', plaidController.unlinkInsurance);
router.get('/inbox/:id/loan-balance-candidates', plaidController.getLoanBalanceCandidates);
router.post('/inbox/:id/loan-balance', plaidController.linkLoanBalance);
router.delete('/inbox/:id/loan-balance', plaidController.unlinkLoanBalance);
router.get('/loans/:id/draws', plaidController.getLoanDraws);
router.get('/inbox/:id/reimbursement-candidates', plaidController.getReimbursementCandidates);
router.post('/inbox/:id/reimbursement', plaidController.applyReimbursement);
router.delete('/inbox/:id/reimbursement', plaidController.unlinkReimbursement);
router.get('/transactions/:id/split-candidates', plaidController.getSplitCandidates);
router.post('/transactions/:id/split', plaidController.splitTransaction);
router.post('/transactions/:id/unlink', plaidController.unlinkTransaction);
router.delete('/transactions/:id/split/:expenseId', plaidController.removeSplitExpense);
router.post('/inbox/:id/cancelled', plaidController.resolveCancelled);
router.post('/inbox/:id/ignore', plaidController.ignore);
router.post('/inbox/:id/unignore', plaidController.unignore);
router.post('/inbox/:id/bucket', plaidController.setBucket);

router.use((req, res, next) => {
  if (!isEnabled()) {
    return res.status(503).json({ error: 'Plaid integration is not configured. Add your keys in Settings → Bank Import.' });
  }
  next();
});

router.post('/link-token', plaidController.createLinkToken);
router.get('/items', plaidController.listItems);
router.post('/items', plaidController.connectItem);
router.post('/items/:id/reconnected', plaidController.reconnectedItem);
router.post('/items/:id/refresh', plaidController.refreshItem);
router.delete('/items/:id', plaidController.disconnectItem);
router.put('/accounts/:id', plaidController.updateAccount);
router.post('/accounts/:id/import-file', plaidController.importBankFile);
router.post('/sync', plaidController.sync);
router.get('/card-balances', plaidController.getCardBalances);
router.get('/card-cycles/:id', plaidController.getCardCycleChecks);
router.post('/card-balances/:id/use-bank-limit', plaidController.useBankCreditLimit);
router.get('/sync-settings', plaidController.getSyncSettings);
router.put('/sync-settings', plaidController.saveSyncSettings);

module.exports = router;
