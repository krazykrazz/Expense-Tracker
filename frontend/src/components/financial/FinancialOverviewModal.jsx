import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { API_ENDPOINTS } from '../../config';
import {
  getAllLoans, getCurrentLoanDebtTotal, createLoan, updateLoan, deleteLoan
} from '../../services/loanApi';
import { getFixedExpensesByLoan } from '../../services/fixedExpenseApi';
import { getAllInvestments, createInvestment, updateInvestment, deleteInvestment } from '../../services/investmentApi';
import { getPaymentMethods, getPaymentMethod, setPaymentMethodActive } from '../../services/paymentMethodApi';
import { getCurrentCycleStatus } from '../../services/creditCardApi';
import { authAwareFetch } from '../../utils/fetchProvider';
import { useSyncEvent, useSyncReload } from '../../hooks/useSyncEvent';
import { useReloadTracker } from '../../hooks/useReloadTracker';
import { useBankAccountLinks } from '../../hooks/useBankAccountLinks';
import { useInvestmentBankLinks } from '../../hooks/useInvestmentBankLinks';
import { useTrackedBankAccounts } from '../../hooks/useTrackedBankAccounts';
import { bankBalanceOf } from '../bank-import/bankBalanceUtils';
import { useCardBalanceChecks } from '../../hooks/useCardBalanceChecks';
import BankLinkedBadge from '../bank-import/BankLinkedBadge';
import BankBalance from '../bank-import/BankBalance';
import { cardBalanceProps } from '../bank-import/cardBalanceCheck';
import CreditCardPaymentForm from '../credit-cards/CreditCardPaymentForm';
import LoanRow from '../loans/LoanRow';
import InvestmentRow from '../loans/InvestmentRow';
import InvestmentGroups from './InvestmentGroups';
import FinancialOverviewSummary from './FinancialOverviewSummary';
import { netWorthInvestmentTotal } from '../../utils/investmentGroups';
import { composition, cardUtilization, formatShare } from '../../utils/financialOverview';
import { statementDueNote } from '../../utils/statementDueNote';
import StatementNote from './StatementNote';
import { CompositionBar, MeterBar, utilizationTone } from './FinancialBars';
import { validateName, validateAmount } from '../../utils/validation';
import { formatCurrency, formatMonthYear } from '../../utils/formatters';
import { createLogger } from '../../utils/logger';
import LoanDetailView from '../loans/LoanDetailView';
import TotalDebtView from '../loans/TotalDebtView';
import InvestmentDetailView from '../loans/InvestmentDetailView';
import PaymentMethodForm from '../credit-cards/PaymentMethodForm';
import CreditCardDetailView from '../credit-cards/CreditCardDetailView';
import LoanPaymentForm from '../loans/LoanPaymentForm';
import ConfirmDialog from '../shared/ConfirmDialog';
import './FinancialOverviewModal.css';
import Icon from '../shared/Icon';

const logger = createLogger('FinancialOverviewModal');

// ─── NetWorthSummary ──────────────────────────────────────────────────────────

// Sum of estimated property values for active (not paid off) mortgages
const sumActivePropertyValue = (loans) => (loans || [])
  .filter(l => !l.is_paid_off && l.loan_type === 'mortgage')
  .reduce((sum, l) => sum + (Number(l.estimated_property_value) || 0), 0);

const NetWorthSummary = ({ totalInvestments, totalDebt, totalPropertyValue = 0, totalBankBalances = 0, loans = [] }) => {
  const totalAssets = totalInvestments + totalPropertyValue + totalBankBalances;
  const netWorth = totalDebt == null ? null : totalAssets - totalDebt;
  const isPositive = netWorth != null && netWorth >= 0;
  const assetsTitle = [
    `Investments ${formatCurrency(totalInvestments)}`,
    totalPropertyValue > 0 ? `property value ${formatCurrency(totalPropertyValue)}` : null,
    totalBankBalances > 0 ? `savings ${formatCurrency(totalBankBalances)}` : null
  ].filter(Boolean).join(' + ') + ' (RESPs are not counted)';
  const assetParts = composition([
    { key: 'property', label: 'Property', value: totalPropertyValue },
    { key: 'investments', label: 'Investments', value: totalInvestments },
    { key: 'savings', label: 'Savings', value: totalBankBalances }
  ]);
  const debtParts = totalDebt == null ? { segments: [] } : composition(
    (loans || []).filter(l => !l.is_paid_off).map(l => ({ key: String(l.id), label: l.name, value: l.currentBalance })),
    4
  );

  return (
    <div className="financial-net-worth-summary">
      <div className="financial-net-worth-item" title={assetsTitle}>
        <span className="financial-net-worth-label">Assets</span>
        <span data-testid="assets-value" className="financial-net-worth-value positive">{formatCurrency(totalAssets)}</span>
        {assetParts.segments.length > 1 && <CompositionBar segments={assetParts.segments} label="Assets" palette="assets" />}
      </div>
      <div className="financial-net-worth-item">
        <span className="financial-net-worth-label">Liabilities</span>
        <span className="financial-net-worth-value negative">
          {totalDebt == null ? '—' : formatCurrency(totalDebt)}
        </span>
        {debtParts.segments.length > 1 && <CompositionBar segments={debtParts.segments} label="Liabilities" palette="liabilities" />}
      </div>
      <div className="financial-net-worth-item net-worth">
        <span className="financial-net-worth-label">Net Worth</span>
        <span
          data-testid="net-worth-value"
          className={`financial-net-worth-value ${netWorth == null ? '' : isPositive ? 'positive' : 'negative'}`}
        >
          {netWorth == null ? '—' : formatCurrency(netWorth)}
        </span>
      </div>
    </div>
  );
};

// ─── Tabs ─────────────────────────────────────────────────────────────────────

// Section ids are the ones callers already pass as initialTab (ModalContext.openFinancialOverview)
const FINANCIAL_TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'payment-methods', label: 'Payment Methods', shortLabel: 'Payments' },
  { id: 'loans', label: 'Loans' },
  { id: 'investments', label: 'Investments' },
];

const tabFor = (requested) => (FINANCIAL_TABS.some(t => t.id === requested) ? requested : 'overview');

const FinancialTabs = ({ activeTab, counts, onSelect }) => {
  const refs = useRef({});

  const handleKeyDown = (event) => {
    const index = FINANCIAL_TABS.findIndex(t => t.id === activeTab);
    const last = FINANCIAL_TABS.length - 1;
    const next = { ArrowRight: index === last ? 0 : index + 1, ArrowLeft: index === 0 ? last : index - 1, Home: 0, End: last }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    const tab = FINANCIAL_TABS[next].id;
    onSelect(tab);
    refs.current[tab]?.focus();
  };

  return (
    <div className="financial-tabs" role="tablist" aria-label="Financial sections" onKeyDown={handleKeyDown}>
      {FINANCIAL_TABS.map(tab => {
        const selected = tab.id === activeTab;
        const count = counts[tab.id];
        return (
          <button
            key={tab.id}
            ref={el => { refs.current[tab.id] = el; }}
            type="button"
            role="tab"
            id={`financial-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`financial-panel-${tab.id}`}
            aria-label={count != null ? `${tab.label} ${count}` : tab.label}
            tabIndex={selected ? 0 : -1}
            className={`financial-tab${selected ? ' active' : ''}`}
            onClick={() => onSelect(tab.id)}
          >
            {tab.shortLabel ? (
              <>
                <span className="financial-tab-label-long">{tab.label}</span>
                <span className="financial-tab-label-short">{tab.shortLabel}</span>
              </>
            ) : tab.label}
            {count != null && <span className="financial-tab-count">{count}</span>}
          </button>
        );
      })}
    </div>
  );
};

// ─── PaymentMethodsSection ────────────────────────────────────────────────────

const TYPE_LABELS = { debit: 'Debit', cheque: 'Cheque', cash: 'Cash' };

const PaymentMethodsSection = ({ paymentMethods, loading, onPaymentRecorded, onViewDetails, onAddNew }) => {
  const [activeTab, setActiveTab] = useState('active');
  const bankLinks = useBankAccountLinks();
  const balanceChecks = useCardBalanceChecks(paymentMethods);
  const [cardData, setCardData] = useState([]);
  const [cardLoading, setCardLoading] = useState(true);
  const [payingCardId, setPayingCardId] = useState(null);
  const [reactivating, setReactivating] = useState(null);
  const [reactivateError, setReactivateError] = useState(null);

  const allMethods = (paymentMethods || []).filter(m => activeTab === 'active' ? m.is_active : !m.is_active);
  const creditCards = allMethods.filter(m => m.type === 'credit_card');
  // Stable key for credit card IDs to prevent infinite re-fetch loops
  const creditCardKey = creditCards.map(c => c.id).sort().join(',');
  const otherMethods = allMethods.filter(m => m.type !== 'credit_card');
  const totalCount = allMethods.length;

  // Filter cardData to only include cards that match the current tab's credit cards,
  // preventing stale data from a previous tab's fetch from being rendered
  const creditCardIds = useMemo(() => new Set(creditCards.map(c => c.id)), [creditCardKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const filteredCardData = useMemo(() => cardData.filter(c => creditCardIds.has(c.id)), [cardData, creditCardIds]);

  const fetchCardData = useCallback(async (opts = {}) => {
    const { onStale } = opts;
    if (creditCards.length === 0) { setCardData([]); setCardLoading(false); return; }
    setCardLoading(true);
    const results = await Promise.all(
      creditCards.map(async (card) => {
        let statementBalance = null;
        let statementNote = null;
        let cycleBalance = null;
        // Skip balance fetches for inactive cards — they may not have billing_cycle_day
        // configured, which causes validation errors on getCurrentCycleStatus
        if (activeTab === 'active') {
          const [cycleStatus, method] = await Promise.all([
            getCurrentCycleStatus(card.id).catch(() => null),
            getPaymentMethod(card.id).catch(() => null)
          ]);
          // Use same logic as CreditCardDetailView: prefer actual balance, fall back to calculated balance
          // Both use calculateCycleBalance which includes previous cycle carry-forward
          if (cycleStatus?.hasActualBalance) {
            statementBalance = cycleStatus.actualBalance;
          } else if (cycleStatus?.calculatedBalance != null) {
            statementBalance = cycleStatus.calculatedBalance;
          }
          // Cycle: what this cycle will add to what is owed (the backend works it out from the projected balance at
          // the cycle end less what is still due on the last statement)
          cycleBalance = method?.current_cycle?.cycle_balance ?? null;
          statementNote = statementDueNote({
            statementAmount: statementBalance,
            remaining: method?.statement_balance,
            cycleStartDate: method?.current_cycle?.start_date,
            paymentDueDay: method?.payment_due_day
          });
        }
        return { id: card.id, name: card.display_name, currentBalance: card.current_balance, creditLimit: card.credit_limit, statementBalance, statementNote, cycleBalance };
      })
    );
    // Skip state update if this fetch was superseded by a newer one
    if (onStale && onStale()) return;
    setCardData(results);
    setCardLoading(false);
  }, [creditCardKey, activeTab]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let stale = false;
    fetchCardData({ onStale: () => stale });
    return () => { stale = true; };
  }, [fetchCardData]);

  useSyncEvent('credit_card', () => fetchCardData());

  const payingCard = payingCardId ? filteredCardData.find(c => c.id === payingCardId) : null;

  const handleReactivate = async (methodId) => {
    setReactivating(methodId);
    setReactivateError(null);
    try {
      await setPaymentMethodActive(methodId, true);
      if (onPaymentRecorded) onPaymentRecorded();
    } catch (error) {
      logger.error('Failed to reactivate payment method:', error);
      setReactivateError('Failed to reactivate payment method. Please try again.');
    } finally {
      setReactivating(null);
    }
  };

  const getTypeBadgeLabel = (type) => TYPE_LABELS[type] || (type ? type.charAt(0).toUpperCase() + type.slice(1) : 'Other');

  return (
    <div className="financial-section" data-testid="payment-methods-section">
      {reactivateError && <div className="error-message" role="alert">{reactivateError}</div>}
      <div className="financial-section-header">
        <div className="financial-section-header-left">
          <span className="financial-section-icon">💳</span>
          <h3 className="financial-section-title">Payment Methods ({totalCount})</h3>
        </div>
        <button className="financial-section-add-button" onClick={onAddNew} disabled={loading}>+ Add</button>
      </div>
      
      <div className="payment-methods-tabs">
        <button 
          className={`payment-methods-tab ${activeTab === 'active' ? 'active' : ''}`}
          onClick={() => setActiveTab('active')}
          data-testid="active-tab"
        >
          Active
        </button>
        <button 
          className={`payment-methods-tab ${activeTab === 'inactive' ? 'active' : ''}`}
          onClick={() => setActiveTab('inactive')}
          data-testid="inactive-tab"
        >
          Inactive
        </button>
      </div>

      <div className="financial-section-content">
        {totalCount === 0 ? (
          <div className="financial-section-empty">No payment methods configured yet. Add one to get started.</div>
        ) : (
          <>
            {creditCards.length > 0 && (
              <div data-testid="cc-subsection" className="payment-methods-cc-subsection">
                {payingCard ? (
                  <CreditCardPaymentForm
                    paymentMethodId={payingCard.id}
                    paymentMethodName={payingCard.name}
                    currentBalance={payingCard.currentBalance}
                    onPaymentRecorded={async () => {
                      setPayingCardId(null);
                      await fetchCardData();
                      if (onPaymentRecorded) onPaymentRecorded();
                    }}
                    onCancel={() => setPayingCardId(null)}
                  />
                ) : cardLoading ? (
                  <div className="financial-cc-summary-loading">Loading...</div>
                ) : (
                  <div className="financial-cc-summary-grid">
                    <div className="financial-cc-summary-header-row">
                      <span>Card</span>
                      <span title="What you owe today, including pending">Current</span>
                      <span title="The last statement's amount, muted once it has been paid; otherwise when the rest of it is due">Last statement</span>
                      <span title="What this billing cycle adds to what you owe, projected to its end: starts at zero when the cycle opens and includes charges already logged for later dates in it. Anything still due on the last statement is not included">This cycle</span>
                      <span></span>
                    </div>
                    {filteredCardData.map(card => {
                      const balancePill = cardBalanceProps(balanceChecks.get(card.id));
                      const utilization = activeTab === 'active' ? cardUtilization(card.currentBalance, card.creditLimit) : null;
                      return (
                      <div key={card.id} className={`financial-cc-summary-row${activeTab === 'active' ? ' financial-row-stretch' : ''}`}>
                        <span className="financial-cc-name">
                          <span className="financial-cc-name-line">
                            {activeTab === 'active' ? (
                              <button
                                type="button"
                                className="financial-row-open financial-cc-open"
                                onClick={() => onViewDetails && onViewDetails(card)}
                                title={`View details for ${card.name}`}
                              >
                                {card.name}
                              </button>
                            ) : card.name}
                            <BankLinkedBadge accounts={bankLinks.get(card.id)} name={card.name} />
                          </span>
                          {utilization !== null && (
                            <span className="financial-cc-util">
                              <MeterBar
                                fraction={utilization}
                                tone={utilizationTone(utilization)}
                                label={`${formatShare(utilization)} of ${formatCurrency(card.creditLimit)} limit used`}
                              />
                              <span className="financial-cc-util-text">{formatShare(utilization)}</span>
                            </span>
                          )}
                        </span>
                        <span className={`financial-cc-amount${balancePill.className}`} {...balancePill.attrs}>
                          {formatCurrency(card.currentBalance)}
                          {balancePill.srText && <span className="sr-only">{balancePill.srText}</span>}
                        </span>
                        <span className="financial-cc-statement">
                          <span className={`financial-cc-amount${card.statementNote?.paid ? ' financial-cc-amount-paid' : ''}`}>
                            {card.statementBalance != null ? formatCurrency(card.statementBalance) : '—'}
                          </span>
                          <StatementNote note={card.statementNote} />
                        </span>
                        <span className="financial-cc-amount">{card.cycleBalance != null ? formatCurrency(card.cycleBalance) : '—'}</span>
                        <span className="financial-cc-pay-cell">
                          {activeTab === 'active' ? (
                            <button
                              type="button"
                              className="financial-cc-pay-btn"
                              onClick={() => setPayingCardId(card.id)}
                              title={`Log payment for ${card.name}`}
                            >
                              Pay
                            </button>
                          ) : (
                            <button
                              className="financial-cc-reactivate-btn"
                              onClick={() => handleReactivate(card.id)}
                              disabled={reactivating === card.id}
                              title={`Reactivate ${card.name}`}
                            >
                              {reactivating === card.id ? 'Reactivating...' : 'Reactivate'}
                            </button>
                          )}
                        </span>
                      </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
            {otherMethods.length > 0 && (
              <div data-testid="other-subsection" className="payment-methods-other-subsection">
                {creditCards.length > 0 && <div className="payment-methods-subsection-divider">Other Payment Methods</div>}
                {otherMethods.map(method => (
                  <div key={method.id} className={`other-payment-method-row${activeTab === 'active' ? ' financial-row-stretch' : ''}`}>
                    <span className="other-payment-method-name">
                      {activeTab === 'active' ? (
                        <button
                          type="button"
                          className="financial-row-open"
                          onClick={() => onViewDetails && onViewDetails(method)}
                          title={`View details for ${method.display_name}`}
                        >
                          {method.display_name}
                        </button>
                      ) : method.display_name}
                      <BankLinkedBadge accounts={bankLinks.get(method.id)} name={method.display_name} />
                    </span>
                    <BankBalance accounts={bankLinks.get(method.id)} />
                    <span className="other-payment-method-type-badge" data-testid="type-badge">{getTypeBadgeLabel(method.type)}</span>
                    {activeTab !== 'active' && (
                      <button
                        className="other-payment-method-reactivate-btn"
                        onClick={() => handleReactivate(method.id)}
                        disabled={reactivating === method.id}
                        title={`Reactivate ${method.display_name}`}
                      >
                        {reactivating === method.id ? 'Reactivating...' : 'Reactivate'}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};

// ─── LoansSection ─────────────────────────────────────────────────────────────

const LoansSection = ({ year, month, onUpdate, highlightIds = [], onTotalDebtChange, onTotalPropertyValueChange, onLoansChange, openItemId = null, onOpenItemHandled }) => {
  const [loans, setLoans] = useState([]);
  const [activeTab, setActiveTab] = useState('active');
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingLoanId, setEditingLoanId] = useState(null);
  const [selectedLoanId, setSelectedLoanId] = useState(null);
  const [showTotalDebt, setShowTotalDebt] = useState(false);
  const [loanFixedExpenseCounts, setLoanFixedExpenseCounts] = useState({});
  const [payingLoan, setPayingLoan] = useState(null);
  const [confirmState, setConfirmState] = useState({ open: false, title: '', message: '', onConfirm: null });

  const [formData, setFormData] = useState({
    name: '', initial_balance: '', start_date: '', loan_type: 'loan', notes: '',
    fixed_interest_rate: '', amortization_period: '', term_length: '', renewal_date: '',
    rate_type: 'fixed', payment_frequency: 'monthly', estimated_property_value: ''
  });
  const [validationErrors, setValidationErrors] = useState({});
  const [originalRenewalDate, setOriginalRenewalDate] = useState('');

  const trackLoanList = useReloadTracker();
  // A background reload finishing must not re-enable the form while a write is still pending
  const [saving, setSaving] = useState(false);
  const loading = listLoading || saving;

  const fetchLoans = useCallback(async (background) => {
    const load = trackLoanList(background);
    if (!load.quiet) {
      setListLoading(true);
      setError(null);
    }
    try {
      const [data, debtTotal] = await Promise.all([
        getAllLoans(),
        getCurrentLoanDebtTotal().catch(err => {
          logger.error('Error fetching exact loan debt total:', err);
          return null;
        })
      ]);
      // An older response must not put stale records back into the open detail view
      if (!load.isLatest()) return;
      const loanList = data || [];
      setLoans(loanList);
      // Badge counts fill in when they arrive; the list and totals don't wait on one request per loan
      fetchFixedExpenseCounts(loanList, load);
      if (onTotalDebtChange && (debtTotal || !load.quiet)) onTotalDebtChange(debtTotal?.totalOutstandingDebt ?? null);
      if (onTotalPropertyValueChange) onTotalPropertyValueChange(sumActivePropertyValue(loanList));
      if (onLoansChange) onLoansChange(loanList);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      if (!load.quiet) setError(err.message || 'Unable to load loans.');
      logger.error('Error fetching loans:', err);
    } finally {
      if (!load.quiet && load.isLatest()) setListLoading(false);
    }
  }, [onTotalDebtChange, onTotalPropertyValueChange, onLoansChange, trackLoanList]);

  const fetchFixedExpenseCounts = async (loansList, load) => {
    const counts = {};
    await Promise.all(loansList.map(async (loan) => {
      try {
        const fixedExpenses = await getFixedExpensesByLoan(loan.id);
        counts[loan.id] = new Set(fixedExpenses.map(fe => fe.name)).size;
      } catch {
        // Left out, so the loan keeps the count already shown
      }
    }));
    if (load.isLatest()) setLoanFixedExpenseCounts((shown) => ({ ...shown, ...counts }));
  };

  useEffect(() => { fetchLoans(); }, [fetchLoans]);

  // Opened from the Overview tab: show that loan's detail once the list has it
  useEffect(() => {
    if (openItemId == null || !loans.some(l => l.id === openItemId)) return;
    setSelectedLoanId(openItemId);
    if (onOpenItemHandled) onOpenItemHandled();
  }, [openItemId, loans, onOpenItemHandled]);

  // Loan payments/balances and linked fixed expenses changed in another tab
  useSyncReload(['loan', 'fixed_expense', 'plaid'], () => fetchLoans(true));

  const clearForm = () => {
    setFormData({
      name: '', initial_balance: '', start_date: '', loan_type: 'loan', notes: '',
      fixed_interest_rate: '', amortization_period: '', term_length: '', renewal_date: '',
      rate_type: 'fixed', payment_frequency: 'monthly', estimated_property_value: ''
    });
    setValidationErrors({});
    setOriginalRenewalDate('');
  };

  const validatePropertyValue = (errors) => {
    if (formData.estimated_property_value !== '') {
      const v = parseFloat(formData.estimated_property_value);
      if (isNaN(v)) errors.estimated_property_value = 'Must be a valid number';
      else if (v <= 0) errors.estimated_property_value = 'Must be greater than zero';
    }
  };

  const validateForm = () => {
    const errors = {};
    const nameError = validateName(formData.name);
    if (nameError) errors.name = nameError;
    const amountError = validateAmount(formData.initial_balance);
    if (amountError) errors.initial_balance = amountError;
    if (!formData.start_date) errors.start_date = 'Start date is required';
    if (formData.loan_type === 'loan' && formData.fixed_interest_rate !== '') {
      const r = parseFloat(formData.fixed_interest_rate);
      if (isNaN(r)) errors.fixed_interest_rate = 'Must be a valid number';
      else if (r < 0) errors.fixed_interest_rate = 'Must be >= 0';
    }
    if (formData.loan_type === 'mortgage') {
      if (!formData.amortization_period) errors.amortization_period = 'Required';
      else { const v = parseInt(formData.amortization_period, 10); if (isNaN(v) || v < 1 || v > 40) errors.amortization_period = 'Must be 1-40 years'; }
      if (!formData.term_length) errors.term_length = 'Required';
      else { const v = parseInt(formData.term_length, 10); if (isNaN(v) || v < 1 || v > 10) errors.term_length = 'Must be 1-10 years'; }
      if (!formData.renewal_date) errors.renewal_date = 'Required';
      if (!['fixed', 'variable'].includes(formData.rate_type)) errors.rate_type = 'Invalid';
      if (!['monthly', 'bi-weekly', 'accelerated_bi-weekly'].includes(formData.payment_frequency)) errors.payment_frequency = 'Invalid';
      validatePropertyValue(errors);
    }
    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleCreateLoan = async () => {
    setError(null);
    if (!validateForm()) { setError('Please fix validation errors.'); return; }
    setSaving(true);
    try {
      const loanData = {
        name: formData.name.trim(),
        initial_balance: parseFloat(formData.initial_balance),
        start_date: formData.start_date,
        loan_type: formData.loan_type,
        notes: formData.notes.trim() || null
      };
      if (formData.loan_type === 'loan') loanData.fixed_interest_rate = formData.fixed_interest_rate !== '' ? parseFloat(formData.fixed_interest_rate) : null;
      if (formData.loan_type === 'mortgage') {
        loanData.amortization_period = parseInt(formData.amortization_period, 10);
        loanData.term_length = parseInt(formData.term_length, 10);
        loanData.renewal_date = formData.renewal_date;
        loanData.rate_type = formData.rate_type;
        loanData.payment_frequency = formData.payment_frequency;
        loanData.estimated_property_value = formData.estimated_property_value ? parseFloat(formData.estimated_property_value) : null;
      }
      await createLoan(loanData);
      await fetchLoans();
      setShowAddForm(false);
      clearForm();
    } catch (err) {
      setError(err.message || 'Unable to create loan.');
      logger.error('Error creating loan:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateLoan = async () => {
    setError(null);
    const errors = {};
    const nameError = validateName(formData.name);
    if (nameError) errors.name = nameError;
    if (formData.loan_type === 'mortgage') {
      if (!formData.renewal_date && originalRenewalDate) errors.renewal_date = 'Required';
      validatePropertyValue(errors);
    }
    setValidationErrors(errors);
    if (Object.keys(errors).length > 0) { setError('Please fix validation errors.'); return; }
    setSaving(true);
    try {
      const updateData = { name: formData.name.trim(), notes: formData.notes.trim() || null };
      if (formData.loan_type === 'loan') updateData.fixed_interest_rate = formData.fixed_interest_rate !== '' ? parseFloat(formData.fixed_interest_rate) : null;
      if (formData.loan_type === 'mortgage') {
        // Backend rejects past renewal dates, so only resend it when the user changed it
        if (formData.renewal_date !== originalRenewalDate) updateData.renewal_date = formData.renewal_date;
        updateData.estimated_property_value = formData.estimated_property_value !== '' ? parseFloat(formData.estimated_property_value) : null;
      }
      await updateLoan(editingLoanId, updateData);
      await fetchLoans();
      setShowAddForm(false);
      setEditingLoanId(null);
      clearForm();
    } catch (err) {
      setError(err.message || 'Unable to update loan.');
      logger.error('Error updating loan:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteLoan = (loan) => {
    setConfirmState({
      open: true,
      title: 'Delete Loan',
      message: 'Delete this loan? This will also delete all balance entries.',
      onConfirm: async () => {
        setConfirmState(prev => ({ ...prev, open: false }));
        setSaving(true);
        setError(null);
        try {
          await deleteLoan(loan.id);
          await fetchLoans();
        } catch (err) {
          setError(err.message || 'Unable to delete loan.');
          logger.error('Error deleting loan:', err);
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleEditLoan = (loan) => {
    setFormData({
      name: loan.name, initial_balance: loan.initial_balance.toString(),
      start_date: loan.start_date, loan_type: loan.loan_type || 'loan',
      notes: loan.notes || '',
      fixed_interest_rate: loan.fixed_interest_rate != null ? loan.fixed_interest_rate.toString() : '',
      amortization_period: loan.amortization_period ? loan.amortization_period.toString() : '',
      term_length: loan.term_length ? loan.term_length.toString() : '',
      renewal_date: loan.renewal_date || '', rate_type: loan.rate_type || 'fixed',
      payment_frequency: loan.payment_frequency || 'monthly',
      estimated_property_value: loan.estimated_property_value != null ? loan.estimated_property_value.toString() : ''
    });
    setOriginalRenewalDate(loan.renewal_date || '');
    setEditingLoanId(loan.id);
    setShowAddForm(true);
    setValidationErrors({});
  };

  const handleCloseLoanDetail = () => {
    setSelectedLoanId(null);
    fetchLoans();
    if (onUpdate) onUpdate();
  };

  const handleLogPayment = (loan) => {
    setPayingLoan(loan);
  };

  const handlePaymentRecorded = () => {
    setPayingLoan(null);
    fetchLoans();
    if (onUpdate) onUpdate();
  };

  const activeLoans = loans.filter(l => !l.is_paid_off);
  const paidOffLoans = loans.filter(l => l.is_paid_off);
  const selectedLoan = selectedLoanId ? loans.find(l => l.id === selectedLoanId) : null;

  if (showTotalDebt) {
    return <TotalDebtView isOpen={true} onClose={() => setShowTotalDebt(false)} />;
  }

  if (selectedLoan) {
    return (
      <LoanDetailView
        loan={selectedLoan}
        isOpen={true}
        onClose={handleCloseLoanDetail}
        onUpdate={fetchLoans}
      />
    );
  }

  return (
    <div className="financial-section" data-testid="loans-section">
      <div className="financial-section-header">
        <div className="financial-section-header-left">
          <span className="financial-section-icon">🏦</span>
          <h3 className="financial-section-title">Loans ({activeLoans.length})</h3>
        </div>
        <div className="financial-section-header-actions">
          <button
            className="financial-section-debt-trend-button"
            onClick={() => setShowTotalDebt(true)}
            disabled={loading}
            title="View Total Debt Trend"
          >
            📊 View Total Debt Trend
          </button>
          <button
            className="financial-section-add-button"
            onClick={() => { clearForm(); setEditingLoanId(null); setShowAddForm(true); }}
            disabled={loading || showAddForm}
            title="Add New Loan"
          >
            + Add
          </button>
        </div>
      </div>
      <div className="financial-section-content">
        {error && (
          <div className="financial-section-error">
            <div>{error}</div>
            {loans.length === 0 && !loading && (
              <button className="financial-error-retry-button" onClick={fetchLoans}>Retry</button>
            )}
          </div>
        )}
        {loading && loans.length === 0 ? (
          <div className="financial-section-loading">Loading loans...</div>
        ) : (
          <>
            {payingLoan && (
              <div className="financial-section-inline-form">
                <LoanPaymentForm
                  loanId={payingLoan.id}
                  loanName={payingLoan.name}
                  loanType={payingLoan.loan_type}
                  currentBalance={payingLoan.currentBalance}
                  onPaymentRecorded={handlePaymentRecorded}
                  onCancel={() => setPayingLoan(null)}
                />
              </div>
            )}

            {showAddForm && (
              <div className="loans-form-section">
                <h3>{editingLoanId ? 'Edit Loan' : 'Add New Loan'}</h3>
                <div className="loans-form">
                  <div className="loans-input-group">
                    <label>Loan Name *</label>
                    <input type="text" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} placeholder="e.g., Car Loan" className={`form-input ${validationErrors.name ? 'input-error' : ''}`} disabled={loading} />
                    {validationErrors.name && <span className="validation-error">{validationErrors.name}</span>}
                  </div>
                  <div className="loans-input-group">
                    <label>Initial Balance * {editingLoanId && '(cannot be changed)'}</label>
                    <input type="number" value={formData.initial_balance} onChange={(e) => setFormData({ ...formData, initial_balance: e.target.value })} placeholder="0.00" step="0.01" min="0" className={`form-input ${validationErrors.initial_balance ? 'input-error' : ''}`} disabled={loading || !!editingLoanId} />
                    {validationErrors.initial_balance && <span className="validation-error">{validationErrors.initial_balance}</span>}
                  </div>
                  <div className="loans-input-group">
                    <label>Start Date * {editingLoanId && '(cannot be changed)'}</label>
                    <input type="date" value={formData.start_date} onChange={(e) => setFormData({ ...formData, start_date: e.target.value })} className={`form-input ${validationErrors.start_date ? 'input-error' : ''}`} disabled={loading || !!editingLoanId} />
                    {validationErrors.start_date && <span className="validation-error">{validationErrors.start_date}</span>}
                  </div>
                  <div className="loans-input-group">
                    <label>Loan Type *</label>
                    <select value={formData.loan_type} onChange={(e) => setFormData({ ...formData, loan_type: e.target.value })} className="form-input" disabled={loading || !!editingLoanId}>
                      <option value="loan">Loan</option>
                      <option value="line_of_credit">Line of Credit</option>
                      <option value="mortgage">Mortgage</option>
                    </select>
                  </div>
                  {formData.loan_type === 'loan' && (
                    <div className="loans-input-group">
                      <label>Fixed Interest Rate (%)</label>
                      <input type="number" value={formData.fixed_interest_rate} onChange={(e) => setFormData({ ...formData, fixed_interest_rate: e.target.value })} placeholder="e.g., 5.25" step="0.01" min="0" className={`form-input ${validationErrors.fixed_interest_rate ? 'input-error' : ''}`} disabled={loading} />
                      {validationErrors.fixed_interest_rate && <span className="validation-error">{validationErrors.fixed_interest_rate}</span>}
                    </div>
                  )}
                  {formData.loan_type === 'mortgage' && (
                    <>
                      <div className="loans-input-group">
                        <label htmlFor="loan-amortization-period">Amortization Period (years) * {editingLoanId && '(cannot be changed)'}</label>
                        <input id="loan-amortization-period" type="number" value={formData.amortization_period} onChange={(e) => setFormData({ ...formData, amortization_period: e.target.value })} placeholder="e.g., 25" step="1" min="1" max="40" className={`form-input ${validationErrors.amortization_period ? 'input-error' : ''}`} disabled={loading || !!editingLoanId} />
                        {validationErrors.amortization_period && <span className="validation-error">{validationErrors.amortization_period}</span>}
                      </div>
                      <div className="loans-input-group">
                        <label htmlFor="loan-term-length">Term Length (years) * {editingLoanId && '(cannot be changed)'}</label>
                        <input id="loan-term-length" type="number" value={formData.term_length} onChange={(e) => setFormData({ ...formData, term_length: e.target.value })} placeholder="e.g., 5" step="1" min="1" max="10" className={`form-input ${validationErrors.term_length ? 'input-error' : ''}`} disabled={loading || !!editingLoanId} />
                        {validationErrors.term_length && <span className="validation-error">{validationErrors.term_length}</span>}
                      </div>
                      <div className="loans-input-group">
                        <label htmlFor="loan-renewal-date">Renewal Date *</label>
                        <input id="loan-renewal-date" type="date" value={formData.renewal_date} onChange={(e) => setFormData({ ...formData, renewal_date: e.target.value })} className={`form-input ${validationErrors.renewal_date ? 'input-error' : ''}`} disabled={loading} />
                        {validationErrors.renewal_date && <span className="validation-error">{validationErrors.renewal_date}</span>}
                      </div>
                      <div className="loans-input-group">
                        <label htmlFor="loan-rate-type">Rate Type * {editingLoanId && '(cannot be changed)'}</label>
                        <select id="loan-rate-type" value={formData.rate_type} onChange={(e) => setFormData({ ...formData, rate_type: e.target.value })} className={`form-input ${validationErrors.rate_type ? 'input-error' : ''}`} disabled={loading || !!editingLoanId}>
                          <option value="fixed">Fixed</option>
                          <option value="variable">Variable</option>
                        </select>
                        {validationErrors.rate_type && <span className="validation-error">{validationErrors.rate_type}</span>}
                      </div>
                      <div className="loans-input-group">
                        <label htmlFor="loan-payment-frequency">Payment Frequency * {editingLoanId && '(cannot be changed)'}</label>
                        <select id="loan-payment-frequency" value={formData.payment_frequency} onChange={(e) => setFormData({ ...formData, payment_frequency: e.target.value })} className={`form-input ${validationErrors.payment_frequency ? 'input-error' : ''}`} disabled={loading || !!editingLoanId}>
                          <option value="monthly">Monthly</option>
                          <option value="bi-weekly">Bi-weekly</option>
                          <option value="accelerated_bi-weekly">Accelerated Bi-weekly</option>
                        </select>
                        {validationErrors.payment_frequency && <span className="validation-error">{validationErrors.payment_frequency}</span>}
                      </div>
                      <div className="loans-input-group">
                        <label htmlFor="loan-property-value">Estimated Property Value</label>
                        <input id="loan-property-value" type="number" value={formData.estimated_property_value} onChange={(e) => setFormData({ ...formData, estimated_property_value: e.target.value })} placeholder="Optional" step="0.01" min="0" className={`form-input ${validationErrors.estimated_property_value ? 'input-error' : ''}`} disabled={loading} />
                        {validationErrors.estimated_property_value && <span className="validation-error">{validationErrors.estimated_property_value}</span>}
                      </div>
                    </>
                  )}
                  <div className="loans-input-group">
                    <label>Notes</label>
                    <textarea value={formData.notes} onChange={(e) => setFormData({ ...formData, notes: e.target.value })} className="form-input" rows="2" disabled={loading} />
                  </div>
                  <div className="loans-form-actions">
                    <button className="loans-form-submit-button btn-primary" onClick={editingLoanId ? handleUpdateLoan : handleCreateLoan} disabled={loading}>
                      {loading ? 'Saving...' : (editingLoanId ? 'Update Loan' : 'Create Loan')}
                    </button>
                    <button className="loans-form-cancel-button btn-cancel" onClick={() => { setShowAddForm(false); setEditingLoanId(null); clearForm(); }} disabled={loading}>Cancel</button>
                  </div>
                </div>
              </div>
            )}

            <div className="loans-tabs">
              <button className={`loans-tab ${activeTab === 'active' ? 'active' : ''}`} onClick={() => setActiveTab('active')}>Active Loans ({activeLoans.length})</button>
              <button className={`loans-tab ${activeTab === 'paidOff' ? 'active' : ''}`} onClick={() => setActiveTab('paidOff')}>Paid Off ({paidOffLoans.length})</button>
            </div>

            <div className="financial-section-list">
              {(activeTab === 'active' ? activeLoans : paidOffLoans).length === 0 ? (
                <div className="financial-section-empty">{activeTab === 'active' ? 'No active loans.' : 'No paid off loans yet.'}</div>
              ) : (
                (activeTab === 'active' ? activeLoans : paidOffLoans).map((loan) => (
                  <LoanRow
                    key={loan.id}
                    loan={loan}
                    needsUpdate={highlightIds.includes(loan.id)}
                    fixedExpenseCount={loanFixedExpenseCounts[loan.id] || 0}
                    onLogPayment={handleLogPayment}
                    onViewDetails={(l) => setSelectedLoanId(l.id)}
                    onEdit={handleEditLoan}
                    onDelete={handleDeleteLoan}
                  />
                ))
              )}
            </div>
          </>
        )}
      </div>
      <ConfirmDialog
        isOpen={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        variant="danger"
        confirmLabel="Delete"
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState(prev => ({ ...prev, open: false }))}
      />
    </div>
  );
};

// ─── InvestmentsSection ───────────────────────────────────────────────────────

const InvestmentsSection = ({ onUpdate, highlightIds = [], onTotalInvestmentsChange, onInvestmentsChange, openItemId = null, onOpenItemHandled }) => {
  const bankLinks = useInvestmentBankLinks();
  const [investments, setInvestments] = useState([]);
  const [listLoading, setListLoading] = useState(false);
  const [error, setError] = useState(null);
  const [showAddForm, setShowAddForm] = useState(false);
  const [editingInvestmentId, setEditingInvestmentId] = useState(null);
  const [selectedInvestmentId, setSelectedInvestmentId] = useState(null);
  const [formData, setFormData] = useState({ name: '', type: 'TFSA', initial_value: '' });
  const [validationErrors, setValidationErrors] = useState({});
  const [confirmState, setConfirmState] = useState({ open: false, title: '', message: '', onConfirm: null });

  const trackInvestmentList = useReloadTracker();
  const [saving, setSaving] = useState(false);
  const loading = listLoading || saving;

  const fetchInvestments = useCallback(async (background) => {
    const load = trackInvestmentList(background);
    if (!load.quiet) {
      setListLoading(true);
      setError(null);
    }
    try {
      const data = await getAllInvestments();
      if (!load.isLatest()) return;
      const list = data || [];
      setInvestments(list);
      if (onTotalInvestmentsChange) onTotalInvestmentsChange(netWorthInvestmentTotal(list));
      if (onInvestmentsChange) onInvestmentsChange(list);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      if (!load.quiet) setError(err.message || 'Unable to load investments.');
      logger.error('Error fetching investments:', err);
    } finally {
      if (!load.quiet && load.isLatest()) setListLoading(false);
    }
  }, [onTotalInvestmentsChange, onInvestmentsChange, trackInvestmentList]);

  useEffect(() => { fetchInvestments(); }, [fetchInvestments]);

  // Opened from the Overview tab: show that investment's detail once the list has it
  useEffect(() => {
    if (openItemId == null || !investments.some(i => i.id === openItemId)) return;
    setSelectedInvestmentId(openItemId);
    if (onOpenItemHandled) onOpenItemHandled();
  }, [openItemId, investments, onOpenItemHandled]);

  // The form is at the top of the list: bring it into view when it opens from a row or group lower down, below
  // the modal's sticky header
  const formRef = useRef(null);
  useEffect(() => {
    const form = formRef.current;
    if (!showAddForm || !form) return;
    const header = form.closest('.financial-modal-container')?.querySelector('.financial-modal-header');
    form.style.scrollMarginTop = `${(header?.offsetHeight || 0) + 12}px`;
    form.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  }, [showAddForm, editingInvestmentId]);

  useSyncReload(['investment', 'plaid'], () => fetchInvestments(true));

  const clearForm = () => { setFormData({ name: '', type: 'TFSA', initial_value: '' }); setValidationErrors({}); };

  const handleAddOfType = (type) => {
    setFormData({ name: '', type, initial_value: '' });
    setValidationErrors({});
    setEditingInvestmentId(null);
    setShowAddForm(true);
  };

  const validateForm = () => {
    const errors = {};
    const nameError = validateName(formData.name);
    if (nameError) errors.name = nameError;
    if (!['TFSA', 'RRSP', 'RESP'].includes(formData.type)) errors.type = 'Must be TFSA, RRSP or RESP';
    const amountError = validateAmount(formData.initial_value);
    if (amountError) errors.initial_value = amountError;
    setValidationErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const handleCreate = async () => {
    setError(null);
    if (!validateForm()) { setError('Please fix validation errors.'); return; }
    setSaving(true);
    try {
      await createInvestment({ name: formData.name.trim(), type: formData.type, initial_value: parseFloat(formData.initial_value) });
      await fetchInvestments();
      setShowAddForm(false);
      clearForm();
    } catch (err) {
      setError(err.message || 'Unable to create investment.');
      logger.error('Error creating investment:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdate = async () => {
    setError(null);
    const errors = {};
    const nameError = validateName(formData.name);
    if (nameError) errors.name = nameError;
    if (!['TFSA', 'RRSP', 'RESP'].includes(formData.type)) errors.type = 'Must be TFSA, RRSP or RESP';
    if (Object.keys(errors).length > 0) { setValidationErrors(errors); setError('Please fix validation errors.'); return; }
    setSaving(true);
    try {
      await updateInvestment(editingInvestmentId, { name: formData.name.trim(), type: formData.type, initial_value: parseFloat(formData.initial_value) });
      await fetchInvestments();
      if (onUpdate) onUpdate();
      setShowAddForm(false);
      setEditingInvestmentId(null);
      clearForm();
    } catch (err) {
      setError(err.message || 'Unable to update investment.');
      logger.error('Error updating investment:', err);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = (investment) => {
    setConfirmState({
      open: true,
      title: 'Delete Investment',
      message: 'Delete this investment? This will also delete all value entries.',
      onConfirm: async () => {
        setConfirmState(prev => ({ ...prev, open: false }));
        setSaving(true);
        setError(null);
        try {
          await deleteInvestment(investment.id);
          await fetchInvestments();
        } catch (err) {
          setError(err.message || 'Unable to delete investment.');
          logger.error('Error deleting investment:', err);
        } finally {
          setSaving(false);
        }
      },
    });
  };

  const handleEditInvestment = (investment) => {
    setFormData({ name: investment.name, type: investment.type, initial_value: investment.initial_value.toString() });
    setEditingInvestmentId(investment.id);
    setShowAddForm(true);
    setValidationErrors({});
  };

  const handleViewDetails = (investment) => {
    setSelectedInvestmentId(investment.id);
  };

  // An investment deleted elsewhere drops out of the list, which closes its detail view
  const selectedInvestment = investments.find(i => i.id === selectedInvestmentId);
  if (selectedInvestment) {
    return (
      <InvestmentDetailView
        investment={selectedInvestment}
        bankAccounts={bankLinks.get(selectedInvestmentId)}
        isOpen={true}
        onClose={() => { setSelectedInvestmentId(null); }}
        onUpdate={() => { fetchInvestments(); if (onUpdate) onUpdate(); }}
      />
    );
  }

  return (
    <div className="financial-section" data-testid="investments-section">
      <div className="financial-section-header">
        <div className="financial-section-header-left">
          <span className="financial-section-icon">📈</span>
          <h3 className="financial-section-title">Investments ({investments.length})</h3>
        </div>
        <button
          className="financial-section-add-button"
          onClick={() => { clearForm(); setEditingInvestmentId(null); setShowAddForm(true); }}
          disabled={loading || showAddForm}
          title="Add New Investment"
        >
          + Add
        </button>
      </div>
      <div className="financial-section-content">
        {error && (
          <div className="financial-section-error">
            <div>{error}</div>
            {investments.length === 0 && !loading && (
              <button className="financial-error-retry-button" onClick={fetchInvestments}>Retry</button>
            )}
          </div>
        )}
        {loading && investments.length === 0 ? (
          <div className="financial-section-loading">Loading investments...</div>
        ) : (
          <>
            {showAddForm && (
              <div className="investments-form-section" ref={formRef}>
                <h3>{editingInvestmentId ? 'Edit Investment' : 'Add New Investment'}</h3>
                <div className="investments-form">
                  <div className="investments-input-group">
                    <label>Investment Name *</label>
                    <input type="text" value={formData.name} onChange={(e) => setFormData({ ...formData, name: e.target.value })} placeholder="e.g., My TFSA" className={`form-input ${validationErrors.name ? 'input-error' : ''}`} disabled={loading} />
                    {validationErrors.name && <span className="validation-error">{validationErrors.name}</span>}
                  </div>
                  <div className="investments-input-group">
                    <label>Investment Type *</label>
                    <select value={formData.type} onChange={(e) => setFormData({ ...formData, type: e.target.value })} className={`form-input ${validationErrors.type ? 'input-error' : ''}`} disabled={loading}>
                      <option value="TFSA">TFSA</option>
                      <option value="RRSP">RRSP</option>
                      <option value="RESP">RESP</option>
                    </select>
                    {validationErrors.type && <span className="validation-error">{validationErrors.type}</span>}
                  </div>
                  <div className="investments-input-group">
                    <label>Initial Value * {editingInvestmentId && '(cannot be changed)'}</label>
                    <input type="number" value={formData.initial_value} onChange={(e) => setFormData({ ...formData, initial_value: e.target.value })} placeholder="0.00" step="0.01" min="0" className={`form-input ${validationErrors.initial_value ? 'input-error' : ''}`} disabled={loading || !!editingInvestmentId} />
                    {validationErrors.initial_value && <span className="validation-error">{validationErrors.initial_value}</span>}
                  </div>
                  <div className="investments-form-actions">
                    <button className="investments-form-submit-button btn-primary" onClick={editingInvestmentId ? handleUpdate : handleCreate} disabled={loading}>
                      {loading ? 'Saving...' : (editingInvestmentId ? 'Update Investment' : 'Create Investment')}
                    </button>
                    <button className="investments-form-cancel-button btn-cancel" onClick={() => { setShowAddForm(false); setEditingInvestmentId(null); clearForm(); }} disabled={loading}>Cancel</button>
                  </div>
                </div>
              </div>
            )}

            {investments.length === 0 ? (
              <div className="financial-section-list">
                <div className="financial-section-empty">No investments yet. Add one to get started.</div>
              </div>
            ) : (
              <InvestmentGroups
                investments={investments}
                addDisabled={loading || showAddForm}
                onAdd={handleAddOfType}
                renderRow={(investment) => (
                  <InvestmentRow
                    key={investment.id}
                    investment={investment}
                    bankAccounts={bankLinks.get(investment.id)}
                    needsUpdate={highlightIds.includes(investment.id)}
                    onViewDetails={handleViewDetails}
                    onEdit={handleEditInvestment}
                    onDelete={handleDelete}
                  />
                )}
              />
            )}
          </>
        )}
      </div>
      <ConfirmDialog
        isOpen={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        variant="danger"
        confirmLabel="Delete"
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState(prev => ({ ...prev, open: false }))}
      />
    </div>
  );
};

// ─── FinancialOverviewModal ───────────────────────────────────────────────────

const FinancialOverviewModal = ({
  isOpen,
  onClose,
  year,
  month,
  onUpdate,
  onPaymentMethodsUpdate,
  initialTab,
  _testNetWorth,
}) => {
  const [totalInvestments, setTotalInvestments] = useState(_testNetWorth ? _testNetWorth.totalInvestments : 0);
  const [totalDebt, setTotalDebt] = useState(_testNetWorth ? _testNetWorth.totalDebt : 0);
  const [totalPropertyValue, setTotalPropertyValue] = useState(_testNetWorth?.totalPropertyValue ?? 0);
  const [highlightLoanIds, setHighlightLoanIds] = useState([]);
  const [highlightInvestmentIds, setHighlightInvestmentIds] = useState([]);
  const [creditCardMethods, setCreditCardMethods] = useState([]);
  const [creditCardsLoaded, setCreditCardsLoaded] = useState(false);
  const [selectedCreditCard, setSelectedCreditCard] = useState(null);
  const [showPaymentMethodForm, setShowPaymentMethodForm] = useState(false);
  const [editingPaymentMethod, setEditingPaymentMethod] = useState(null);
  const [activeTab, setActiveTab] = useState(() => tabFor(initialTab));
  const [overviewLoans, setOverviewLoans] = useState(null);
  const [overviewInvestments, setOverviewInvestments] = useState(null);
  const [overviewError, setOverviewError] = useState(false);
  const [openItem, setOpenItem] = useState(null);
  // Savings accounts set to show their balance (Bank Import → Connections): listed on the Overview, counted in net worth
  const trackedAccounts = useTrackedBankAccounts();
  const totalBankBalances = trackedAccounts.reduce((sum, account) => sum + (bankBalanceOf([account])?.total ?? 0), 0);

  // Each opening starts on the tab it was asked for (reminders and the expense form link to a section)
  useEffect(() => {
    if (isOpen) { setActiveTab(tabFor(initialTab)); setOpenItem(null); }
  }, [isOpen, initialTab]);

  // The header totals and the Overview tab share these lists
  const fetchTotals = useCallback(async () => {
    try {
      const [loansData, debtTotal, investmentsData] = await Promise.all([
        getAllLoans(),
        getCurrentLoanDebtTotal(),
        getAllInvestments(),
      ]);
      setOverviewLoans(loansData || []);
      setOverviewInvestments(investmentsData || []);
      setOverviewError(false);
      const debt = debtTotal.totalOutstandingDebt;
      const assets = netWorthInvestmentTotal(investmentsData);
      if (!_testNetWorth) {
        setTotalDebt(debt);
        setTotalInvestments(assets);
        setTotalPropertyValue(sumActivePropertyValue(loansData));
      }
    } catch (err) {
      setOverviewError(true);
      logger.error('Error fetching totals in FinancialOverviewModal:', err);
    }
  }, [_testNetWorth]);

  const fetchCreditCards = useCallback(async () => {
    try {
      const pmData = await getPaymentMethods();
      setCreditCardMethods(pmData || []);
      setCreditCardsLoaded(true);
    } catch (err) {
      // Show the rest of the Overview rather than wait forever
      setCreditCardsLoaded(true);
      logger.error('Error fetching payment methods in FinancialOverviewModal:', err);
    }
  }, []);

  const refreshOverview = useCallback(() => Promise.all([fetchTotals(), fetchCreditCards()]), [fetchTotals, fetchCreditCards]);

  // Fetch reminder status and payment methods on open
  useEffect(() => {
    if (!isOpen) return;

    // The three requests are independent, so run them together: the card list shouldn't wait on loans/investments
    const fetchReminders = async () => {
      try {
        const response = await authAwareFetch(API_ENDPOINTS.REMINDER_STATUS(year, month));
        if (response.ok) {
          const data = await response.json();
          setHighlightLoanIds((data.loans || []).filter(l => !l.hasBalance).map(l => l.id));
          setHighlightInvestmentIds((data.investments || []).filter(i => !i.hasValue).map(i => i.id));
        }
      } catch (err) {
        logger.error('Error fetching reminder status in FinancialOverviewModal:', err);
      }
    };

    Promise.all([fetchReminders(), fetchTotals(), fetchCreditCards()]);
  }, [isOpen, year, month, fetchTotals, fetchCreditCards]);

  // Changes from other browser tabs: the header totals (and the Overview) follow on every tab, since the section
  // that would have reported them may not be mounted
  useSyncEvent(['loan', 'investment', 'credit_card'], () => { if (isOpen) refreshOverview(); });

  const selectTab = (tab) => {
    if (tab === activeTab) return;
    setActiveTab(tab);
    setOpenItem(null);
    // Back on the Overview: pick up whatever was changed in a section tab
    if (tab === 'overview') refreshOverview();
  };

  const openFromOverview = (tab, id) => {
    setActiveTab(tab);
    setOpenItem({ tab, id });
  };

  const clearOpenItem = useCallback(() => setOpenItem(null), []);

  const handleClose = () => {
    if (onUpdate) onUpdate();
    onClose();
  };

  const handleCreditCardViewDetails = (card) => {
    if (card.type && card.type !== 'credit_card') {
      // Non-CC payment method — open edit form
      setEditingPaymentMethod(card);
      setShowPaymentMethodForm(true);
    } else {
      setSelectedCreditCard(card.id);
    }
  };

  const handlePaymentMethodFormSave = async () => {
    setShowPaymentMethodForm(false);
    setEditingPaymentMethod(null);
    try {
      const pmData = await getPaymentMethods();
      setCreditCardMethods(pmData || []);
    } catch (err) {
      logger.error('Error refreshing payment methods:', err);
    }
    if (onPaymentMethodsUpdate) onPaymentMethodsUpdate();
    if (onUpdate) onUpdate();
  };

  if (!isOpen) return null;

  const tabCounts = {
    'payment-methods': creditCardsLoaded ? creditCardMethods.filter(m => m.is_active).length : null,
    // Active items only, like the payment methods count; paid-off loans are counted in their own sub-tab
    loans: overviewLoans ? overviewLoans.filter(l => !l.is_paid_off).length : null,
    investments: overviewInvestments ? overviewInvestments.length : null,
  };

  if (showPaymentMethodForm) {
    return (
      <div className="modal-overlay" onClick={handleClose}>
        <div className="financial-modal-container" onClick={(e) => e.stopPropagation()}>
          <PaymentMethodForm
            isOpen={true}
            method={editingPaymentMethod}
            onSave={handlePaymentMethodFormSave}
            onCancel={() => { setShowPaymentMethodForm(false); setEditingPaymentMethod(null); }}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="modal-overlay" onClick={handleClose}>
      <div className="financial-modal-container" onClick={(e) => e.stopPropagation()}>
        <div className="financial-modal-header">
          <div className="financial-modal-header-top">
            <h2><Icon name="briefcase" size={22} className="modal-title-icon" />Financial Overview</h2>
            <button className="financial-modal-close" onClick={handleClose} aria-label="Close">✕</button>
          </div>
          <NetWorthSummary totalInvestments={totalInvestments} totalDebt={totalDebt} totalPropertyValue={totalPropertyValue} totalBankBalances={totalBankBalances} loans={overviewLoans} />
          <FinancialTabs activeTab={activeTab} counts={tabCounts} onSelect={selectTab} />
        </div>

        <div
          className="financial-unified-content"
          role="tabpanel"
          id={`financial-panel-${activeTab}`}
          aria-labelledby={`financial-tab-${activeTab}`}
        >
          {activeTab === 'overview' && (
            overviewLoans === null || overviewInvestments === null || !creditCardsLoaded ? (
              overviewError ? (
                <div className="financial-section-error" role="alert">
                  <div>Unable to load the overview.</div>
                  <button type="button" className="financial-error-retry-button" onClick={refreshOverview}>Retry</button>
                </div>
              ) : (
                <div className="financial-section-loading">Loading...</div>
              )
            ) : (
              <FinancialOverviewSummary
                paymentMethods={creditCardMethods}
                loans={overviewLoans}
                loansTotal={totalDebt}
                investments={overviewInvestments}
                trackedAccounts={trackedAccounts}
                highlightLoanIds={highlightLoanIds}
                highlightInvestmentIds={highlightInvestmentIds}
                monthLabel={year && month ? formatMonthYear(year, month) : null}
                onOpenTab={selectTab}
                onOpenCard={handleCreditCardViewDetails}
                onOpenLoan={(id) => openFromOverview('loans', id)}
                onOpenInvestment={(id) => openFromOverview('investments', id)}
              />
            )
          )}

          {activeTab === 'payment-methods' && (
            <PaymentMethodsSection
              paymentMethods={creditCardMethods}
              loading={false}
              onPaymentRecorded={async () => {
                try {
                  const pmData = await getPaymentMethods();
                  setCreditCardMethods(pmData || []);
                } catch (err) {
                  logger.error('Error refreshing payment methods after payment:', err);
                }
              }}
              onViewDetails={handleCreditCardViewDetails}
              onAddNew={() => { setEditingPaymentMethod(null); setShowPaymentMethodForm(true); }}
            />
          )}

          {activeTab === 'loans' && (
            <LoansSection
              year={year}
              month={month}
              onUpdate={onUpdate}
              highlightIds={highlightLoanIds}
              onTotalDebtChange={setTotalDebt}
              onTotalPropertyValueChange={setTotalPropertyValue}
              onLoansChange={setOverviewLoans}
              openItemId={openItem?.tab === 'loans' ? openItem.id : null}
              onOpenItemHandled={clearOpenItem}
            />
          )}

          {activeTab === 'investments' && (
            <InvestmentsSection
              onUpdate={onUpdate}
              highlightIds={highlightInvestmentIds}
              onTotalInvestmentsChange={setTotalInvestments}
              onInvestmentsChange={setOverviewInvestments}
              openItemId={openItem?.tab === 'investments' ? openItem.id : null}
              onOpenItemHandled={clearOpenItem}
            />
          )}
        </div>

        <CreditCardDetailView
          paymentMethodId={selectedCreditCard}
          isOpen={selectedCreditCard !== null}
          onClose={() => setSelectedCreditCard(null)}
          onUpdate={async () => {
            try {
              const pmData = await getPaymentMethods();
              setCreditCardMethods(pmData || []);
            } catch (err) {
              logger.error('Error refreshing payment methods:', err);
            }
            if (onUpdate) onUpdate();
          }}
          onEdit={(creditCard) => {
            // Close detail view and open edit form
            setSelectedCreditCard(null);
            setEditingPaymentMethod(creditCard);
            setShowPaymentMethodForm(true);
          }}
        />
      </div>
    </div>
  );
};

export default FinancialOverviewModal;
