import { useState, useEffect, useCallback, useRef } from 'react';
import './LoanDetailView.css';
import { updateLoan, markPaidOff } from '../../services/loanApi';
import { getBalanceHistory, createOrUpdateBalance, updateBalance, deleteBalance } from '../../services/loanBalanceApi';
import { getPayments, deletePayment, getCalculatedBalance, getBalanceHistory as getPaymentBalanceHistory } from '../../services/loanPaymentApi';
import { getFixedExpensesByLoan } from '../../services/fixedExpenseApi';
import { unlinkLoanBalance } from '../../services/plaidApi';
import { useLoanBankDraws } from '../../hooks/useLoanBankDraws';
import { useReloadTracker } from '../../hooks/useReloadTracker';
import LoanDrawsIndicator from '../bank-import/LoanDrawsIndicator';
import { validateName, validateAmount } from '../../utils/validation';
import { formatCurrency, formatDate, formatMonthYear } from '../../utils/formatters';
import { createLogger } from '../../utils/logger';
import { authAwareFetch } from '../../utils/fetchProvider';
import { API_ENDPOINTS } from '../../config';
import MortgageKpiStrip from './MortgageKpiStrip';
import MortgageTabbedContent from './MortgageTabbedContent';
import MortgageEditForm from './MortgageEditForm';
import LoanPaymentForm from './LoanPaymentForm';
import LoanPaymentHistory from './LoanPaymentHistory';
import PaymentBalanceChart from './PaymentBalanceChart';
import MigrationUtility from './MigrationUtility';
import ConfirmDialog from '../shared/ConfirmDialog';

const logger = createLogger('LoanDetailView');

const LoanDetailView = ({ loan, isOpen, onClose, onUpdate }) => {
  const [loanData, setLoanData] = useState(loan);
  const [balanceHistory, setBalanceHistory] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [successMessage, setSuccessMessage] = useState(null);
  const [confirmState, setConfirmState] = useState({ open: false, title: '', message: '', onConfirm: null });
  // A line of credit's balance entries show the lender's deposits (draws) linked to them from the Import Inbox
  const { draws: loanDraws, reload: reloadDraws } = useLoanBankDraws(loan?.id, loan?.loan_type === 'line_of_credit');
  
  // Edit states
  const [isEditingLoan, setIsEditingLoan] = useState(false);
  const [editingBalanceId, setEditingBalanceId] = useState(null);
  const [showAddBalanceForm, setShowAddBalanceForm] = useState(false);
  
  // Form states
  const [loanFormData, setLoanFormData] = useState({
    name: '',
    notes: ''
  });
  
  const [balanceFormData, setBalanceFormData] = useState({
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    remaining_balance: '',
    rate: ''
  });
  
  const [validationErrors, setValidationErrors] = useState({});
  
  // Ref for auto-scrolling to newly added entries
  const balanceHistoryRef = useRef(null);
  const newEntryRef = useRef(null);

  // Payment tracking state (for loans and mortgages)
  const [payments, setPayments] = useState([]);
  const [calculatedBalanceData, setCalculatedBalanceData] = useState(null);
  // Mortgages: per-payment balance/interest/principal from the server
  const [paymentBalanceHistory, setPaymentBalanceHistory] = useState(null);
  const trackBalances = useReloadTracker();
  const trackPayments = useReloadTracker();
  const trackFixedExpenses = useReloadTracker();
  const trackInsights = useReloadTracker();
  const loadedLoanIdRef = useRef(null);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [editingPayment, setEditingPayment] = useState(null);
  const [loadingPayments, setLoadingPayments] = useState(false);

  // Migration utility state (for loans and mortgages with existing balance entries)
  const [showMigrationUtility, setShowMigrationUtility] = useState(false);

  // Linked fixed expenses state
  const [linkedFixedExpenses, setLinkedFixedExpenses] = useState([]);
  const [loadingFixedExpenses, setLoadingFixedExpenses] = useState(false);

  // Mortgage insights state - Requirements 2.1, 2.3
  const [mortgageInsights, setMortgageInsights] = useState(null);
  const [insightsLoading, setInsightsLoading] = useState(false);
  const [insightsError, setInsightsError] = useState(null);

  // Derive paymentDueDay from linked fixed expenses (Requirements 1.1, 1.2)
  const paymentDueDay = linkedFixedExpenses.length > 0 
    ? linkedFixedExpenses[0].payment_due_day 
    : null;

  // Determine if this loan uses payment-based tracking
  // Requirement 5.1: loans and mortgages use payment tracking
  // Requirement 5.2: lines of credit use balance tracking
  const usesPaymentTracking = loanData?.loan_type === 'loan' || loanData?.loan_type === 'mortgage';

  // Fetch when the view opens or its loan changes. The same loan arriving again (the parent list reloaded after a
  // change here or in another tab) reloads quietly and leaves whatever form is open alone.
  useEffect(() => {
    if (!isOpen || !loan) {
      loadedLoanIdRef.current = null;
      return;
    }
    const sameLoan = loadedLoanIdRef.current === loan.id;
    loadedLoanIdRef.current = loan.id;
    setLoanData(loan);
    if (!sameLoan) {
      setEditingPayment(null);
      setShowPaymentForm(false);
      setLoanFormData({
        name: loan.name,
        notes: loan.notes || ''
      });
    }

    fetchPaymentData(sameLoan);
    // Lines of credit track balances; loans and mortgages keep them as historical reference
    fetchBalanceHistory(sameLoan);
    fetchLinkedFixedExpenses(sameLoan);
    // Another loan's insights are fetched by the effect below
    if (sameLoan && loan.loan_type === 'mortgage') fetchMortgageInsights(true);
  }, [isOpen, loan]);

  const fetchBalanceHistory = async (background) => {
    if (!loan || !loan.id) return;
    
    const load = trackBalances(background);
    // `loading` also marks a save in progress, so a background reload leaves it alone
    if (!load.quiet) {
      setLoading(true);
      setError(null);
    }

    try {
      const data = await getBalanceHistory(loan.id);
      if (!load.isLatest()) return;
      setBalanceHistory(data || []);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching balance history:', err);
      if (!load.quiet) setError(err.message || 'Failed to load balance history');
    } finally {
      if (!load.quiet && load.isLatest()) setLoading(false);
    }
  };

  // Fetch payment data for loans and mortgages
  // Requirements: 1.2, 2.1
  const fetchPaymentData = async (background) => {
    if (!loan || !loan.id) return;
    
    const load = trackPayments(background);
    if (!load.quiet) {
      setLoadingPayments(true);
      setError(null);
      setPayments([]);
      setCalculatedBalanceData(null);
      setPaymentBalanceHistory(null);
    }

    try {
      const isMortgage = loan.loan_type === 'mortgage';
      const usesPaymentTracking = loan.loan_type === 'loan' || isMortgage;
      const paymentsData = await getPayments(loan.id);
      if (!load.isLatest()) return;
      if (!load.quiet) setPayments(paymentsData || []);

      const [balanceResult, historyResult] = await Promise.allSettled([
        getCalculatedBalance(loan.id),
        usesPaymentTracking ? getPaymentBalanceHistory(loan.id) : Promise.resolve(null)
      ]);
      if (!load.isLatest()) return;

      const errors = [balanceResult, historyResult]
        .filter(result => result.status === 'rejected')
        .map(result => result.reason);
      errors.forEach(err => logger.error('Error fetching derived payment data:', err));
      // A background reload replaces the figures only as a set, so new payments never sit beside old totals
      if (load.quiet && errors.length > 0) return;

      setPayments(paymentsData || []);
      setCalculatedBalanceData(
        balanceResult.status === 'fulfilled' ? balanceResult.value : null
      );
      setPaymentBalanceHistory(
        historyResult.status === 'fulfilled' && usesPaymentTracking
          ? (historyResult.value || [])
          : null
      );
      if (errors.length === 0) {
        load.loaded();
        return;
      }
      setError(errors[0].message || 'Failed to load calculated payment data');
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching payment data:', err);
      if (!load.quiet) setError(err.message || 'Failed to load payment data');
    } finally {
      if (!load.quiet && load.isLatest()) setLoadingPayments(false);
    }
  };

  // Fetch linked fixed expenses
  const fetchLinkedFixedExpenses = async (background) => {
    if (!loan || !loan.id) return;
    
    const load = trackFixedExpenses(background);
    if (!load.quiet) setLoadingFixedExpenses(true);

    try {
      const fixedExpenses = await getFixedExpensesByLoan(loan.id);
      if (!load.isLatest()) return;
      // Get unique expense names, preferring current month's entry over future months
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1; // 1-12
      
      const expensesByName = new Map();
      
      for (const expense of fixedExpenses) {
        const existing = expensesByName.get(expense.name);
        if (!existing) {
          expensesByName.set(expense.name, expense);
        } else {
          // Prefer current month's entry over any other
          const isCurrentMonth = expense.year === currentYear && expense.month === currentMonth;
          const existingIsCurrentMonth = existing.year === currentYear && existing.month === currentMonth;
          
          if (isCurrentMonth && !existingIsCurrentMonth) {
            expensesByName.set(expense.name, expense);
          }
        }
      }
      
      const uniqueExpenses = Array.from(expensesByName.values());
      
      setLinkedFixedExpenses(uniqueExpenses);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching linked fixed expenses:', err);
      if (!load.quiet) setLinkedFixedExpenses([]);
    } finally {
      if (!load.quiet && load.isLatest()) setLoadingFixedExpenses(false);
    }
  };

  // Fetch mortgage insights - Requirement 2.1
  // Uses authAwareFetch directly (lifted from MortgageInsightsPanel)
  const fetchMortgageInsights = useCallback(async (background) => {
    if (!loanData?.id) return;

    const load = trackInsights(background);
    if (!load.quiet) {
      setInsightsLoading(true);
      setInsightsError(null);
    }

    try {
      const response = await authAwareFetch(API_ENDPOINTS.LOAN_INSIGHTS(loanData.id));
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(errorText || 'Failed to load mortgage insights');
      }
      const data = await response.json();
      if (!load.isLatest()) return;
      setMortgageInsights(data);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching mortgage insights:', err);
      if (!load.quiet) setInsightsError(err.message || 'Failed to load mortgage insights');
    } finally {
      if (!load.quiet && load.isLatest()) setInsightsLoading(false);
    }
  }, [loanData?.id, trackInsights]);

  // Reload everything derived from a mortgage's payments, rate and snapshots, and let the parent
  // list refresh. Payment and rate changes rebuild the balances from the affected month on.
  const refreshMortgageData = useCallback(async () => {
    await Promise.all([fetchPaymentData(), fetchBalanceHistory(), fetchMortgageInsights()]);
    if (onUpdate) {
      onUpdate();
    }
  // fetchPaymentData/fetchBalanceHistory read the current `loan` prop on each render
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fetchMortgageInsights, onUpdate, loan]);

  // Fetch mortgage insights when modal opens for a mortgage - Requirement 2.1
  useEffect(() => {
    if (isOpen && loanData?.loan_type === 'mortgage') {
      fetchMortgageInsights();
    }
  }, [isOpen, loanData?.id, loanData?.loan_type, fetchMortgageInsights]);

  // Handle mortgage rate update - calls PUT /api/loans/:id/rate then re-fetches insights
  // Requirement 2.4, 2.5
  const handleEditRate = useCallback(async (newRate) => {
    const response = await authAwareFetch(API_ENDPOINTS.LOAN_RATE(loanData.id), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ rate: newRate })
    });
    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || 'Failed to update rate');
    }
    // The rate change rebuilds this month's balance onward
    await refreshMortgageData();
  }, [loanData?.id, refreshMortgageData]);

  // Handle mortgage scenario calculation - calls POST /api/loans/:id/insights/scenario then re-fetches insights
  // Requirement 2.4, 2.5
  const handleCalculateScenario = useCallback(async (extraPayment) => {
    const response = await authAwareFetch(API_ENDPOINTS.LOAN_SCENARIO(loanData.id), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ extra_payment: extraPayment })
    });
    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(errorText || 'Failed to calculate scenario');
    }
    return response.json();
  }, [loanData?.id]);

  // Calculate derived values
  // For payment-tracked loans, use calculated balance from payments
  // For lines of credit, use balance history
  const currentBalance = usesPaymentTracking
    ? calculatedBalanceData?.currentBalance ?? null
    : loanData?.currentBalance !== undefined
      ? loanData.currentBalance
      : (loanData?.initial_balance ?? 0);
  const hasInvalidPaymentAmounts = payments.some(payment =>
    payment.hasNonFinitePaymentAmount ||
    payment.amount == null ||
    !Number.isFinite(Number(payment.amount))
  );
  const totalPayments = calculatedBalanceData?.totalPayments ??
    (hasInvalidPaymentAmounts
      ? null
      : payments.reduce((sum, payment) => sum + Number(payment.amount), 0));
  const paymentCount = calculatedBalanceData?.paymentCount ?? payments.length;
  
  const totalPaidDown = usesPaymentTracking
    ? totalPayments
    : currentBalance == null
      ? null
      : (loanData?.initial_balance || 0) - currentBalance;
  
  const paydownPercentage = totalPaidDown != null && loanData?.initial_balance > 0
    ? (totalPaidDown / loanData.initial_balance) * 100 
    : null;
  const formatOptionalCurrency = value =>
    value != null && Number.isFinite(Number(value)) ? formatCurrency(value) : '—';
  const now = new Date();
  const currentMonthIndex = now.getFullYear() * 12 + now.getMonth();
  const currentRateSnapshot = balanceHistory.find(entry =>
    entry.year * 12 + entry.month - 1 <= currentMonthIndex
  );
  const currentRate = (loanData?.loan_type === 'mortgage'
    ? currentRateSnapshot?.rate ?? loanData?.currentRate
    : loanData?.currentRate) || 0;
  
  // Check if loan has a fixed interest rate
  const hasFixedRate = loanData?.fixed_interest_rate !== null && loanData?.fixed_interest_rate !== undefined;
  const fixedRate = loanData?.fixed_interest_rate;



  const clearMessages = () => {
    setError(null);
    setSuccessMessage(null);
  };

  const showSuccess = (message) => {
    setSuccessMessage(message);
    setTimeout(() => setSuccessMessage(null), 3000);
  };

  const handleEditLoanDetails = () => {
    setIsEditingLoan(true);
    setLoanFormData({
      name: loanData.name,
      notes: loanData.notes || '',
      estimated_property_value: loanData.estimated_property_value != null ? String(loanData.estimated_property_value) : '',
      renewal_date: loanData.renewal_date || ''
    });
    setValidationErrors({});
    clearMessages();
  };

  const handleSaveLoanDetails = async () => {
    clearMessages();
    
    // Validate name
    const nameError = validateName(loanFormData.name);
    if (nameError) {
      setValidationErrors({ name: nameError });
      setError('Please fix the validation errors before saving.');
      return;
    }

    const updates = {
      name: loanFormData.name.trim(),
      notes: loanFormData.notes.trim() || null
    };

    if (loanData.loan_type === 'mortgage') {
      const errors = {};
      const rawValue = String(loanFormData.estimated_property_value ?? '').trim();
      const propertyValue = rawValue === '' ? null : Number(rawValue);
      if (propertyValue !== null && (!Number.isFinite(propertyValue) || propertyValue <= 0)) {
        errors.estimated_property_value = 'Enter a value greater than zero, or leave it blank';
      }
      // An unchanged renewal date is not resent, so an overdue one doesn't block other edits
      if (loanFormData.renewal_date !== (loanData.renewal_date || '')) {
        if (!loanFormData.renewal_date) {
          errors.renewal_date = 'Renewal date is required';
        } else {
          updates.renewal_date = loanFormData.renewal_date;
        }
      }
      if (Object.keys(errors).length > 0) {
        setValidationErrors(errors);
        setError('Please fix the validation errors before saving.');
        return;
      }
      updates.estimated_property_value = propertyValue;
    }

    setLoading(true);

    try {
      const updated = await updateLoan(loanData.id, updates);
      
      // Update local state
      setLoanData({
        ...loanData,
        ...updates,
        ...(updated && typeof updated === 'object' ? updated : {}),
        currentBalance: loanData.currentBalance,
        currentRate: loanData.currentRate
      });
      
      setIsEditingLoan(false);
      showSuccess('Loan details updated successfully');
      
      // Notify parent to refresh
      if (onUpdate) {
        onUpdate();
      }
    } catch (err) {
      const errorMessage = err.message || 'Failed to update loan details';
      setError(errorMessage);
      logger.error('Error updating loan:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelEditLoan = () => {
    setIsEditingLoan(false);
    setValidationErrors({});
    clearMessages();
  };

  const handleMarkPaidOff = () => {
    const newPaidOffStatus = !loanData.is_paid_off;
    const confirmMessage = newPaidOffStatus
      ? 'Are you sure you want to mark this loan as paid off?'
      : 'Are you sure you want to reactivate this loan?';
    
    setConfirmState({
      open: true,
      title: newPaidOffStatus ? 'Mark as Paid Off' : 'Reactivate Loan',
      message: confirmMessage,
      onConfirm: async () => {
        setConfirmState(prev => ({ ...prev, open: false }));
        clearMessages();
        setLoading(true);
        try {
          await markPaidOff(loanData.id, newPaidOffStatus);
          setLoanData({
            ...loanData,
            is_paid_off: newPaidOffStatus ? 1 : 0
          });
          showSuccess(newPaidOffStatus ? 'Loan marked as paid off' : 'Loan reactivated');
          if (onUpdate) {
            onUpdate();
          }
        } catch (err) {
          const errorMessage = err.message || 'Failed to update paid-off status';
          setError(errorMessage);
          logger.error('Error updating paid-off status:', err);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  const handleEditBalance = (balanceEntry) => {
    setEditingBalanceId(balanceEntry.id);
    setBalanceFormData({
      year: balanceEntry.year,
      month: balanceEntry.month,
      remaining_balance: balanceEntry.remaining_balance?.toString() ?? '',
      rate: balanceEntry.rate?.toString() ?? ''
    });
    setValidationErrors({});
    clearMessages();
  };

  const handleSaveBalance = async (balanceId) => {
    clearMessages();
    
    // Validate balance entry
    const errors = {};
    
    const balanceError = validateAmount(balanceFormData.remaining_balance);
    if (balanceError) {
      errors.remaining_balance = balanceError;
    }
    
    const rateError = validateAmount(balanceFormData.rate);
    if (rateError) {
      errors.rate = rateError;
    }
    
    if (balanceFormData.month < 1 || balanceFormData.month > 12) {
      errors.month = 'Month must be between 1 and 12';
    }
    
    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      setError('Please fix the validation errors before saving.');
      return;
    }

    setLoading(true);

    try {
      await updateBalance(balanceId, {
        loan_id: loanData.id,
        year: parseInt(balanceFormData.year),
        month: parseInt(balanceFormData.month),
        remaining_balance: parseFloat(balanceFormData.remaining_balance),
        rate: parseFloat(balanceFormData.rate)
      });
      
      // Refresh balance history
      await fetchBalanceHistory();
      
      setEditingBalanceId(null);
      showSuccess('Balance entry updated successfully');
      
      // Notify parent to refresh
      if (onUpdate) {
        onUpdate();
      }
    } catch (err) {
      const errorMessage = err.message || 'Failed to update balance entry';
      setError(errorMessage);
      logger.error('Error updating balance:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelEditBalance = () => {
    setEditingBalanceId(null);
    setValidationErrors({});
    clearMessages();
  };

  const handleDeleteBalance = (balanceId) => {
    const linkedDraws = (loanDraws.get(balanceId) || []).length;
    setConfirmState({
      open: true,
      title: 'Delete Balance Entry',
      message: linkedDraws > 0
        ? `Are you sure you want to delete this balance entry? Its ${linkedDraws} linked bank deposit${linkedDraws === 1 ? ' returns' : 's return'} to the Import Inbox.`
        : 'Are you sure you want to delete this balance entry?',
      onConfirm: async () => {
        setConfirmState(prev => ({ ...prev, open: false }));
        clearMessages();
        setLoading(true);
        try {
          await deleteBalance(balanceId);
          await fetchBalanceHistory();
          showSuccess('Balance entry deleted successfully');
          if (onUpdate) {
            onUpdate();
          }
        } catch (err) {
          const errorMessage = err.message || 'Failed to delete balance entry';
          setError(errorMessage);
          logger.error('Error deleting balance:', err);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  /** Unlink a lender's deposit from the balance entry it explained: it returns to the Import Inbox; the balance stays. */
  const handleUnlinkDraw = async (draw) => {
    clearMessages();
    setLoading(true);
    try {
      await unlinkLoanBalance(draw.transactionId);
      await reloadDraws();
      showSuccess('Bank deposit unlinked: it is back in the Import Inbox');
    } catch (err) {
      setError(err.message || 'Failed to unlink the bank deposit');
      logger.error('Error unlinking draw:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleShowAddBalanceForm = () => {
    setShowAddBalanceForm(true);
    setBalanceFormData({
      year: new Date().getFullYear(),
      month: new Date().getMonth() + 1,
      remaining_balance: '',
      rate: ''
    });
    setValidationErrors({});
    clearMessages();
  };

  const handleAddBalance = async () => {
    clearMessages();
    
    // Validate balance entry
    const errors = {};
    
    const balanceError = validateAmount(balanceFormData.remaining_balance);
    if (balanceError) {
      errors.remaining_balance = balanceError;
    }
    
    // Only validate rate if loan doesn't have a fixed rate
    if (!hasFixedRate) {
      const rateError = validateAmount(balanceFormData.rate);
      if (rateError) {
        errors.rate = rateError;
      }
    }
    
    if (balanceFormData.month < 1 || balanceFormData.month > 12) {
      errors.month = 'Month must be between 1 and 12';
    }
    
    if (!balanceFormData.year || balanceFormData.year < 1900 || balanceFormData.year > 2100) {
      errors.year = 'Please enter a valid year';
    }
    
    if (Object.keys(errors).length > 0) {
      setValidationErrors(errors);
      setError('Please fix the validation errors before saving.');
      return;
    }

    setLoading(true);

    try {
      // Check if entry already exists
      const existingEntry = balanceHistory.find(
        entry => entry.year === parseInt(balanceFormData.year) && 
                 entry.month === parseInt(balanceFormData.month)
      );
      
      if (existingEntry) {
        setError(`A balance entry already exists for ${formatMonthYear(balanceFormData.year, balanceFormData.month)}. It will be updated with the new values.`);
      }
      
      // Build balance data - only include rate if loan doesn't have fixed rate
      const balanceData = {
        loan_id: loanData.id,
        year: parseInt(balanceFormData.year),
        month: parseInt(balanceFormData.month),
        remaining_balance: parseFloat(balanceFormData.remaining_balance)
      };
      
      // Only include rate if loan doesn't have a fixed rate
      if (!hasFixedRate) {
        balanceData.rate = parseFloat(balanceFormData.rate);
      }
      
      if (existingEntry) {
        if (hasFixedRate) {
          balanceData.rate = loanData.fixed_interest_rate;
        }
        await updateBalance(existingEntry.id, balanceData);
      } else {
        await createOrUpdateBalance(balanceData);
      }
      
      // Refresh balance history
      await fetchBalanceHistory();
      
      setShowAddBalanceForm(false);
      showSuccess(existingEntry ? 'Balance entry updated successfully' : 'Balance entry added successfully');
      
      // Auto-scroll to the newly added entry (most recent will be at top)
      setTimeout(() => {
        if (newEntryRef.current) {
          newEntryRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }, 100);
      
      // Notify parent to refresh
      if (onUpdate) {
        onUpdate();
      }
    } catch (err) {
      const errorMessage = err.message || 'Failed to add balance entry';
      setError(errorMessage);
      logger.error('Error adding balance:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelAddBalance = () => {
    setShowAddBalanceForm(false);
    setValidationErrors({});
    clearMessages();
  };

  // Payment tracking handlers (for loans and mortgages)
  // Requirement 6.1: Show "Log Payment" button
  const handleShowPaymentForm = () => {
    setShowPaymentForm(true);
    setEditingPayment(null);
    clearMessages();
  };

  // Handle payment recorded (create or update)
  const handlePaymentRecorded = async () => {
    setShowPaymentForm(false);
    setEditingPayment(null);
    showSuccess(editingPayment ? 'Payment updated successfully' : 'Payment recorded successfully');
    
    if (loanData?.loan_type === 'mortgage') {
      await refreshMortgageData();
      return;
    }

    // Refresh payment data
    await fetchPaymentData();
    
    // Notify parent to refresh
    if (onUpdate) {
      onUpdate();
    }
  };

  // Handle payment edit
  const handleEditPayment = (payment) => {
    setEditingPayment(payment);
    setShowPaymentForm(true);
    clearMessages();
  };

  // Handle payment delete
  // Requirement 1.4: Delete payment and recalculate balance
  const handleDeletePayment = async (paymentId) => {
    clearMessages();
    setLoadingPayments(true);

    try {
      await deletePayment(loanData.id, paymentId);
      showSuccess('Payment deleted successfully');
      
      if (loanData.loan_type === 'mortgage') {
        await refreshMortgageData();
      } else {
        await fetchPaymentData();
        if (onUpdate) {
          onUpdate();
        }
      }
    } catch (err) {
      const errorMessage = err.message || 'Failed to delete payment';
      setError(errorMessage);
      logger.error('Error deleting payment:', err);
    } finally {
      setLoadingPayments(false);
    }
  };

  // Cancel payment form
  const handleCancelPaymentForm = () => {
    setShowPaymentForm(false);
    setEditingPayment(null);
    clearMessages();
  };

  // Migration utility handlers
  // Requirement 4.1, 4.5: Migration UI for converting balance entries to payments
  const handleShowMigrationUtility = () => {
    setShowMigrationUtility(true);
    clearMessages();
  };

  const handleMigrationComplete = async (result) => {
    showSuccess(`Migration complete: ${result.summary.totalConverted} payment(s) created`);
    
    if (loanData?.loan_type === 'mortgage') {
      await refreshMortgageData();
      return;
    }

    // Refresh payment data to show newly created payments
    await fetchPaymentData();
    
    // Notify parent to refresh
    if (onUpdate) {
      onUpdate();
    }
  };

  const handleCloseMigrationUtility = () => {
    setShowMigrationUtility(false);
  };

  const handleClose = () => {
    // Reset all state
    setIsEditingLoan(false);
    setEditingBalanceId(null);
    setShowAddBalanceForm(false);
    setShowPaymentForm(false);
    setEditingPayment(null);
    setShowMigrationUtility(false);
    setValidationErrors({});
    clearMessages();
    
    onClose();
  };

  if (!isOpen || !loanData) {
    return null;
  }

  return (
    <div className="loan-detail-overlay" onClick={handleClose}>
      <div className="loan-detail-container" onClick={(e) => e.stopPropagation()}>
        {/* Header */}
        <div className="loan-detail-header">
          <button className="loan-detail-back-button" onClick={handleClose}>
            ← Back
          </button>
          <h2>{loanData.name}</h2>
          <button className="loan-detail-close" onClick={handleClose}>✕</button>
        </div>

        {/* Messages */}
        {error && (
          <div className="loan-detail-error">{error}</div>
        )}
        {successMessage && (
          <div className="loan-detail-success">{successMessage}</div>
        )}

        <div className="loan-detail-content">
          {loanData.loan_type === 'mortgage' ? (
            <>
              {isEditingLoan && (
                <MortgageEditForm
                  formData={loanFormData}
                  onChange={setLoanFormData}
                  validationErrors={validationErrors}
                  loading={loading}
                  onSave={handleSaveLoanDetails}
                  onCancel={handleCancelEditLoan}
                />
              )}
              <MortgageKpiStrip
                loanData={loanData}
                currentRate={currentRate}
                calculatedBalanceData={calculatedBalanceData}
                insights={mortgageInsights}
                insightsLoading={insightsLoading}
                paymentDueDay={paymentDueDay}
              />
              <MortgageTabbedContent
                loanData={loanData}
                calculatedBalanceData={calculatedBalanceData}
                insights={mortgageInsights}
                insightsLoading={insightsLoading}
                payments={payments}
                balanceHistory={balanceHistory}
                paymentBalanceHistory={paymentBalanceHistory}
                linkedFixedExpenses={linkedFixedExpenses}
                totalPayments={calculatedBalanceData?.totalPayments}
                currentBalance={currentBalance}
                currentRate={currentRate}
                paymentDueDay={paymentDueDay}
                loading={loading}
                loadingPayments={loadingPayments}
                showPaymentForm={showPaymentForm}
                editingPayment={editingPayment}
                showMigrationUtility={showMigrationUtility}
                onEditRate={handleEditRate}
                onCalculateScenario={handleCalculateScenario}
                onShowPaymentForm={handleShowPaymentForm}
                onCancelPaymentForm={handleCancelPaymentForm}
                onPaymentRecorded={handlePaymentRecorded}
                onEditPaymentEntry={handleEditPayment}
                onDeletePayment={handleDeletePayment}
                onEditLoanDetails={handleEditLoanDetails}
                onMarkPaidOff={handleMarkPaidOff}
                onShowMigrationUtility={handleShowMigrationUtility}
                onMigrationComplete={handleMigrationComplete}
                onCloseMigrationUtility={handleCloseMigrationUtility}
              />
            </>
          ) : (
            <>
          {/* Loan Summary Card */}
          <div className="loan-summary-card">
            <h3>Loan Summary</h3>
            
            {isEditingLoan ? (
              <div className="loan-edit-form">
                <div className="loan-input-group">
                  <label>Loan Name *</label>
                  <input
                    type="text"
                    value={loanFormData.name}
                    onChange={(e) => setLoanFormData({ ...loanFormData, name: e.target.value })}
                    className={validationErrors.name ? 'input-error' : ''}
                    disabled={loading}
                  />
                  {validationErrors.name && (
                    <span className="validation-error">{validationErrors.name}</span>
                  )}
                </div>
                
                <div className="loan-input-group">
                  <label>Notes</label>
                  <textarea
                    value={loanFormData.notes}
                    onChange={(e) => setLoanFormData({ ...loanFormData, notes: e.target.value })}
                    rows="3"
                    disabled={loading}
                  />
                </div>
                
                <div className="loan-edit-actions">
                  <button
                    className="loan-save-button"
                    onClick={handleSaveLoanDetails}
                    disabled={loading}
                  >
                    {loading ? 'Saving...' : 'Save'}
                  </button>
                  <button
                    className="loan-cancel-button"
                    onClick={handleCancelEditLoan}
                    disabled={loading}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="loan-summary-grid">
                  <div className="loan-summary-item">
                    <span className="loan-summary-label">Original Amount:</span>
                    <span className="loan-summary-value">{formatCurrency(loanData.initial_balance)}</span>
                  </div>
                  
                  <div className="loan-summary-item">
                    <span className="loan-summary-label">Current Balance:</span>
                    <span className="loan-summary-value loan-current-balance">
                    {formatOptionalCurrency(currentBalance)}
                    </span>
                  </div>
                  
                  {/* Show total payments for all loan types that have payment tracking */}
                  {loanData.loan_type !== 'line_of_credit' && (
                    <div className="loan-summary-item">
                      <span className="loan-summary-label">
                        {usesPaymentTracking ? 'Total Payments:' : 'Total Paid Down:'}
                      </span>
                      <span className="loan-summary-value loan-paid-down">
                        {formatOptionalCurrency(totalPaidDown)}
                        {usesPaymentTracking && paymentCount > 0 && (
                          <span className="payment-count-badge">
                            ({paymentCount} payment{paymentCount !== 1 ? 's' : ''})
                          </span>
                        )}
                      </span>
                    </div>
                  )}
                  {loanData.loan_type === 'line_of_credit' && payments.length > 0 && (
                    <div className="loan-summary-item">
                      <span className="loan-summary-label">Total Payments:</span>
                      <span className="loan-summary-value loan-paid-down">
                        {formatCurrency(payments.reduce((sum, p) => sum + (p.amount || 0), 0))}
                        <span className="payment-count-badge">
                          ({payments.length} payment{payments.length !== 1 ? 's' : ''})
                        </span>
                      </span>
                    </div>
                  )}
                  
                  <div className="loan-summary-item">
                    <span className="loan-summary-label">Current Interest Rate:</span>
                    <span className="loan-summary-value">
                      {currentRate > 0 ? `${currentRate}%` : 'N/A'}
                    </span>
                  </div>
                  
                  <div className="loan-summary-item">
                    <span className="loan-summary-label">Start Date:</span>
                    <span className="loan-summary-value">{formatDate(loanData.start_date)}</span>
                  </div>
                  
                  <div className="loan-summary-item">
                    <span className="loan-summary-label">Type:</span>
                    <span className="loan-summary-value">
                      {loanData.loan_type === 'mortgage' ? 'Mortgage' : 
                       loanData.loan_type === 'line_of_credit' ? 'Line of Credit' : 'Loan'}
                      {/* Fixed Rate Badge - Requirement 3.4 */}
                      {hasFixedRate && (
                        <span className="fixed-rate-badge-summary">🔒 Fixed Rate</span>
                      )}
                    </span>
                  </div>
                  
                  {loanData.loan_type === 'loan' && loanData.estimated_months_left && (
                    <div className="loan-summary-item">
                      <span className="loan-summary-label">Estimated Months Left:</span>
                      <span className="loan-summary-value loan-months-left">
                        {loanData.estimated_months_left} months
                      </span>
                    </div>
                  )}
                  
                  {loanData.notes && (
                    <div className="loan-summary-item loan-summary-notes">
                      <span className="loan-summary-label">Notes:</span>
                      <span className="loan-summary-value">{loanData.notes}</span>
                    </div>
                  )}
                </div>
                
                {/* Progress Indicator - Only show for traditional loans (not lines of credit or mortgages) */}
                {loanData.loan_type !== 'line_of_credit' && loanData.loan_type !== 'mortgage' && (
                  <div className="loan-progress-section">
                    <div className="loan-progress-label">
                      Paydown Progress: {paydownPercentage == null ? '—' : `${paydownPercentage.toFixed(1)}%`}
                    </div>
                    {paydownPercentage != null && (
                      <div className="loan-progress-bar">
                        <div
                          className="loan-progress-fill"
                          style={{ width: `${Math.min(paydownPercentage, 100)}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}

                {/* Balance & Rate Line Graph - Only show for lines of credit with history */}
                {loanData.loan_type === 'line_of_credit' && balanceHistory.length > 0 && (
                  <div className="loan-balance-chart-section">
                    <div className="loan-balance-chart-header">
                      <div className="loan-balance-chart-label">
                        Balance & Interest Rate Over Time
                      </div>
                      <div className="loan-balance-chart-legend">
                        <span className="legend-item">
                          <span className="legend-color" style={{ backgroundColor: '#007bff' }}></span>
                          Balance
                        </span>
                        <span className="legend-item">
                          <span className="legend-color" style={{ backgroundColor: '#dc3545' }}></span>
                          Interest Rate
                        </span>
                      </div>
                    </div>
                    <div className="loan-balance-line-chart">
                      {(() => {
                        // Prepare data in chronological order (oldest first)
                        const chartData = [...balanceHistory].reverse();
                        const maxBalance = Math.max(
                          loanData.initial_balance,
                          ...chartData.map(entry => entry.remaining_balance),
                          1
                        );
                        const maxRate = Math.max(...chartData.map(entry => entry.rate), 1);
                        
                        const chartWidth = 600;
                        const chartHeight = 200;
                        const padding = { top: 20, right: 70, bottom: 40, left: 60 };
                        const graphWidth = chartWidth - padding.left - padding.right;
                        const graphHeight = chartHeight - padding.top - padding.bottom;
                        
                        // Calculate points for balance line
                        const balancePoints = chartData.map((entry, index) => {
                          const x = padding.left + (index / (chartData.length - 1 || 1)) * graphWidth;
                          const y = padding.top + graphHeight - (entry.remaining_balance / maxBalance) * graphHeight;
                          return { x, y, entry };
                        });
                        
                        // Calculate points for rate line
                        const ratePoints = chartData.map((entry, index) => {
                          const x = padding.left + (index / (chartData.length - 1 || 1)) * graphWidth;
                          const y = padding.top + graphHeight - (entry.rate / maxRate) * graphHeight;
                          return { x, y, entry };
                        });
                        
                        // Create paths
                        const balanceLinePath = balancePoints.map((point, index) => 
                          `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`
                        ).join(' ');
                        
                        const rateLinePath = ratePoints.map((point, index) => 
                          `${index === 0 ? 'M' : 'L'} ${point.x} ${point.y}`
                        ).join(' ');
                        
                        const areaPath = `${balanceLinePath} L ${balancePoints[balancePoints.length - 1].x} ${chartHeight - padding.bottom} L ${padding.left} ${chartHeight - padding.bottom} Z`;
                        
                        return (
                          <svg width="100%" height={chartHeight} viewBox={`0 0 ${chartWidth} ${chartHeight}`} preserveAspectRatio="xMidYMid meet">
                            {/* Left Y-axis grid lines (Balance) */}
                            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                              const y = padding.top + graphHeight * (1 - ratio);
                              const value = maxBalance * ratio;
                              return (
                                <g key={`balance-${ratio}`}>
                                  <line
                                    x1={padding.left}
                                    y1={y}
                                    x2={chartWidth - padding.right}
                                    y2={y}
                                    style={{ stroke: 'var(--border-default)' }}
                                    strokeWidth="1"
                                  />
                                  <text
                                    x={padding.left - 10}
                                    y={y + 4}
                                    textAnchor="end"
                                    fontSize="11"
                                    fill="#007bff"
                                  >
                                    {formatCurrency(value)}
                                  </text>
                                </g>
                              );
                            })}
                            
                            {/* Right Y-axis labels (Rate) */}
                            {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
                              const y = padding.top + graphHeight * (1 - ratio);
                              const value = maxRate * ratio;
                              return (
                                <text
                                  key={`rate-${ratio}`}
                                  x={chartWidth - padding.right + 10}
                                  y={y + 4}
                                  textAnchor="start"
                                  fontSize="11"
                                  fill="#dc3545"
                                >
                                  {value.toFixed(1)}%
                                </text>
                              );
                            })}
                            
                            {/* Area under balance line */}
                            <path
                              d={areaPath}
                              fill="url(#lineGradient)"
                              opacity="0.2"
                            />
                            
                            {/* Balance line */}
                            <path
                              d={balanceLinePath}
                              fill="none"
                              stroke="#007bff"
                              strokeWidth="3"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                            />
                            
                            {/* Rate line */}
                            <path
                              d={rateLinePath}
                              fill="none"
                              stroke="#dc3545"
                              strokeWidth="2"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              strokeDasharray="5,5"
                            />
                            
                            {/* Balance data points */}
                            {balancePoints.map((point, index) => (
                              <circle
                                key={`balance-${index}`}
                                cx={point.x}
                                cy={point.y}
                                r="5"
                                fill="#007bff"
                                stroke="white"
                                strokeWidth="2"
                                style={{ cursor: 'pointer' }}
                              >
                                <title>
                                  {formatMonthYear(point.entry.year, point.entry.month)}: {formatCurrency(point.entry.remaining_balance)} @ {point.entry.rate}%
                                </title>
                              </circle>
                            ))}
                            
                            {/* Rate data points */}
                            {ratePoints.map((point, index) => (
                              <circle
                                key={`rate-${index}`}
                                cx={point.x}
                                cy={point.y}
                                r="4"
                                fill="#dc3545"
                                stroke="white"
                                strokeWidth="2"
                                style={{ cursor: 'pointer' }}
                              >
                                <title>
                                  {formatMonthYear(point.entry.year, point.entry.month)}: {point.entry.rate}%
                                </title>
                              </circle>
                            ))}
                            
                            {/* X-axis labels */}
                            {balancePoints.map((point, index) => {
                              if (chartData.length <= 6 || index % 2 === 0) {
                                return (
                                  <text
                                    key={index}
                                    x={point.x}
                                    y={chartHeight - padding.bottom + 20}
                                    textAnchor="middle"
                                    fontSize="11"
                                    style={{ fill: 'var(--text-tertiary)' }}
                                  >
                                    {new Date(point.entry.year, point.entry.month - 1).toLocaleDateString('en-US', { month: 'short', year: '2-digit' })}
                                  </text>
                                );
                              }
                              return null;
                            })}
                            
                            {/* Gradient definition */}
                            <defs>
                              <linearGradient id="lineGradient" x1="0%" y1="0%" x2="0%" y2="100%">
                                <stop offset="0%" stopColor="#007bff" stopOpacity="0.5" />
                                <stop offset="100%" stopColor="#007bff" stopOpacity="0.1" />
                              </linearGradient>
                            </defs>
                          </svg>
                        );
                      })()}
                    </div>
                  </div>
                )}
                
                {/* Action Buttons */}
                <div className="loan-summary-actions">
                  <button
                    className="loan-edit-details-button"
                    onClick={handleEditLoanDetails}
                    disabled={loading}
                  >
                    ✏️ Edit Loan Details
                  </button>
                  <button
                    className={`loan-paid-off-button ${loanData.is_paid_off ? 'active' : ''}`}
                    onClick={handleMarkPaidOff}
                    disabled={loading}
                  >
                    {loanData.is_paid_off ? '✓ Paid Off' : 'Mark as Paid Off'}
                  </button>
                </div>
              </>
            )}
          </div>

          {/* Linked Fixed Expenses Section */}
          {linkedFixedExpenses.length > 0 && (
            <div className="loan-linked-expenses-section">
              <h3>Linked Fixed Expenses</h3>
              <div className="linked-expenses-list">
                {linkedFixedExpenses.map((expense) => (
                  <div key={expense.id} className="linked-expense-item">
                    <div className="linked-expense-info">
                      <span className="linked-expense-name">{expense.name}</span>
                      <span className="linked-expense-amount">{formatCurrency(expense.amount)}</span>
                    </div>
                    {expense.payment_due_day ? (
                      <div className="linked-expense-due">
                        Due: Day {expense.payment_due_day} of month
                      </div>
                    ) : null}
                  </div>
                ))}
              </div>
              <div className="linked-expenses-note">
                These fixed expenses are automatically linked to this loan. Manage them in the Fixed Expenses modal.
              </div>
            </div>
          )}

          {/* Payment Tracking Section - For loans only (not mortgages, not line_of_credit) */}
          {loanData.loan_type === 'loan' && (
            <div className="loan-payment-tracking-section">
              <div className="loan-payment-tracking-header">
                <h3>Payment Tracking</h3>
                {!showPaymentForm && (
                  <button
                    className="loan-log-payment-button"
                    onClick={handleShowPaymentForm}
                    disabled={loading || loadingPayments}
                  >
                    + Log Payment
                  </button>
                )}
              </div>

              {/* Payment Summary - Requirement 6.4 */}
              <div className="loan-payment-summary">
                <div className="payment-summary-item">
                  <span className="payment-summary-label">Total Payments:</span>
                  <span className="payment-summary-value positive">
                    {formatOptionalCurrency(totalPayments)}
                  </span>
                </div>
                <div className="payment-summary-item">
                  <span className="payment-summary-label">Current Balance:</span>
                  <span className="payment-summary-value">
                    {formatOptionalCurrency(currentBalance)}
                  </span>
                </div>
                {/* Interest accrued for mortgages with interest-aware calculation */}
                {calculatedBalanceData?.interestAware && calculatedBalanceData?.totalInterestAccrued > 0 && (
                  <div className="payment-summary-item">
                    <span className="payment-summary-label">Total Interest Accrued:</span>
                    <span className="payment-summary-value interest-accrued">
                      {formatCurrency(calculatedBalanceData.totalInterestAccrued)}
                    </span>
                  </div>
                )}
                {/* Show calculated balance when there's a discrepancy (historical loan) */}
                {calculatedBalanceData?.hasDiscrepancy && (
                  <div className="payment-summary-item payment-summary-discrepancy">
                    <span className="payment-summary-label">Calculated from Payments:</span>
                    <span className="payment-summary-value muted">
                      {formatCurrency(calculatedBalanceData.calculatedBalance)}
                    </span>
                    <span className="payment-summary-note">
                      (Difference due to payments before tracking started)
                    </span>
                  </div>
                )}
                {calculatedBalanceData?.lastPaymentDate && (
                  <div className="payment-summary-item">
                    <span className="payment-summary-label">Last Payment:</span>
                    <span className="payment-summary-value">
                      {formatDate(calculatedBalanceData.lastPaymentDate)}
                    </span>
                  </div>
                )}
              </div>

              {/* Payment Form - Requirement 6.3 */}
              {showPaymentForm && (
                <LoanPaymentForm
                  loanId={loanData.id}
                  loanName={loanData.name}
                  loanType={loanData.loan_type}
                  currentBalance={currentBalance}
                  calculatedBalanceData={calculatedBalanceData}
                  editingPayment={editingPayment}
                  onPaymentRecorded={handlePaymentRecorded}
                  onCancel={handleCancelPaymentForm}
                  disabled={loading || loadingPayments}
                />
              )}

              {/* Payment History - Requirement 6.2 */}
              <LoanPaymentHistory
                payments={payments}
                initialBalance={
                  calculatedBalanceData?.hasDiscrepancy
                    ? currentBalance + totalPayments
                    : loanData.initial_balance
                }
                loading={loadingPayments}
                onEdit={handleEditPayment}
                onDelete={handleDeletePayment}
                disabled={loading || loadingPayments}
                serverHistory={paymentBalanceHistory}
                totalPayments={totalPayments}
                currentBalance={calculatedBalanceData ? calculatedBalanceData.currentBalance : null}
                hideRunningBalanceRows={paymentBalanceHistory === null}
              />

              {/* Payment Balance Chart - Requirements 7.1, 7.2, 7.3 */}
              {payments.length > 0 && !hasInvalidPaymentAmounts &&
                (calculatedBalanceData || paymentBalanceHistory?.length > 0) && (
                <PaymentBalanceChart
                  payments={payments}
                  initialBalance={
                    calculatedBalanceData?.hasDiscrepancy
                      ? currentBalance + totalPayments
                      : loanData.initial_balance
                  }
                  loanName={loanData.name}
                  serverHistory={paymentBalanceHistory}
                />
              )}

              {/* Migration Utility - Requirements 4.1, 4.5 */}
              {balanceHistory.length >= 2 && payments.length === 0 && !showMigrationUtility && (
                <div className="loan-migration-prompt">
                  <div className="migration-prompt-content">
                    <span className="migration-prompt-icon">📊</span>
                    <div className="migration-prompt-text">
                      <span className="migration-prompt-title">Have existing balance entries?</span>
                      <span className="migration-prompt-description">
                        {balanceHistory.length} balance entries available for migration
                      </span>
                    </div>
                  </div>
                  <button
                    className="loan-migrate-button"
                    onClick={handleShowMigrationUtility}
                    disabled={loading || loadingPayments}
                  >
                    Migrate Balances
                  </button>
                </div>
              )}

              {showMigrationUtility && (
                <MigrationUtility
                  loanId={loanData.id}
                  loanName={loanData.name}
                  onMigrationComplete={handleMigrationComplete}
                  onClose={handleCloseMigrationUtility}
                  disabled={loading || loadingPayments}
                />
              )}
            </div>
          )}

          {/* Payment Tracking Section - For lines of credit */}
          {loanData.loan_type === 'line_of_credit' && (
            <div className="loan-payment-tracking-section">
              <div className="loan-payment-tracking-header">
                <h3>Payment Tracking</h3>
                {!showPaymentForm && (
                  <button
                    className="loan-log-payment-button"
                    onClick={handleShowPaymentForm}
                    disabled={loading || loadingPayments}
                  >
                    + Log Payment
                  </button>
                )}
              </div>

              {/* Payment Form */}
              {showPaymentForm && (
                <LoanPaymentForm
                  loanId={loanData.id}
                  loanName={loanData.name}
                  loanType={loanData.loan_type}
                  currentBalance={currentBalance}
                  editingPayment={editingPayment}
                  onPaymentRecorded={handlePaymentRecorded}
                  onCancel={handleCancelPaymentForm}
                  disabled={loading || loadingPayments}
                />
              )}

              {/* Payment History */}
              <LoanPaymentHistory
                payments={payments}
                initialBalance={loanData.initial_balance}
                loading={loadingPayments}
                onEdit={handleEditPayment}
                onDelete={handleDeletePayment}
                disabled={loading || loadingPayments}
                hideRunningBalance={true}
              />
            </div>
          )}

          {/* Balance History Section - For lines of credit only */}
          {/* Requirement 5.2, 5.3: Lines of credit continue using balance-based tracking */}
          {loanData.loan_type === 'line_of_credit' && (
          <div className="loan-balance-history-section" ref={balanceHistoryRef}>
            <div className="loan-balance-history-header">
              <h3>Balance History</h3>
              <button
                className="loan-add-balance-button"
                onClick={handleShowAddBalanceForm}
                disabled={loading || showAddBalanceForm}
              >
                + Add Balance Entry
              </button>
            </div>
            
            {/* Add Balance Form */}
            {showAddBalanceForm && (
              <div className="loan-add-balance-form">
                <h4>Add Balance Entry</h4>
                
                {/* Fixed Rate Indicator */}
                {hasFixedRate && (
                  <div className="fixed-rate-indicator">
                    <span className="fixed-rate-badge">🔒 Fixed Rate: {fixedRate}%</span>
                    <span className="fixed-rate-note">Interest rate will be automatically applied</span>
                  </div>
                )}
                
                <div className="balance-form-grid">
                  <div className="balance-input-group">
                    <label>Year *</label>
                    <input
                      type="number"
                      value={balanceFormData.year}
                      onChange={(e) => setBalanceFormData({ ...balanceFormData, year: e.target.value })}
                      min="1900"
                      max="2100"
                      className={validationErrors.year ? 'input-error' : ''}
                      disabled={loading}
                    />
                    {validationErrors.year && (
                      <span className="validation-error">{validationErrors.year}</span>
                    )}
                  </div>
                  
                  <div className="balance-input-group">
                    <label>Month *</label>
                    <select
                      value={balanceFormData.month}
                      onChange={(e) => setBalanceFormData({ ...balanceFormData, month: e.target.value })}
                      className={validationErrors.month ? 'input-error' : ''}
                      disabled={loading}
                    >
                      <option value="1">January</option>
                      <option value="2">February</option>
                      <option value="3">March</option>
                      <option value="4">April</option>
                      <option value="5">May</option>
                      <option value="6">June</option>
                      <option value="7">July</option>
                      <option value="8">August</option>
                      <option value="9">September</option>
                      <option value="10">October</option>
                      <option value="11">November</option>
                      <option value="12">December</option>
                    </select>
                    {validationErrors.month && (
                      <span className="validation-error">{validationErrors.month}</span>
                    )}
                  </div>
                  
                  <div className="balance-input-group">
                    <label>Remaining Balance *</label>
                    <input
                      type="number"
                      value={balanceFormData.remaining_balance}
                      onChange={(e) => setBalanceFormData({ ...balanceFormData, remaining_balance: e.target.value })}
                      placeholder="0.00"
                      step="0.01"
                      min="0"
                      className={validationErrors.remaining_balance ? 'input-error' : ''}
                      disabled={loading}
                    />
                    {validationErrors.remaining_balance && (
                      <span className="validation-error">{validationErrors.remaining_balance}</span>
                    )}
                  </div>
                  
                  {/* Only show rate input if loan doesn't have a fixed rate */}
                  {!hasFixedRate && (
                    <div className="balance-input-group">
                      <label>Interest Rate (%) *</label>
                      <input
                        type="number"
                        value={balanceFormData.rate}
                        onChange={(e) => setBalanceFormData({ ...balanceFormData, rate: e.target.value })}
                        placeholder="0.00"
                        step="0.01"
                        min="0"
                        className={validationErrors.rate ? 'input-error' : ''}
                        disabled={loading}
                      />
                      {validationErrors.rate && (
                        <span className="validation-error">{validationErrors.rate}</span>
                      )}
                    </div>
                  )}
                </div>
                
                <div className="balance-form-actions">
                  <button
                    className="balance-form-submit-button"
                    onClick={handleAddBalance}
                    disabled={loading}
                  >
                    {loading ? 'Saving...' : 'Add Balance Entry'}
                  </button>
                  <button
                    className="balance-form-cancel-button"
                    onClick={handleCancelAddBalance}
                    disabled={loading}
                  >
                    Cancel
                  </button>
                </div>
              </div>
            )}
            
            {loading && balanceHistory.length === 0 ? (
              <div className="loan-loading">Loading balance history...</div>
            ) : balanceHistory.length === 0 ? (
              <div className="loan-empty-history">
                No balance entries yet. Add your first balance entry below.
              </div>
            ) : (
              <div className="loan-balance-table-container">
                <table className="loan-balance-table">
                  <thead>
                    <tr>
                      <th>Month/Year</th>
                      <th>Remaining Balance</th>
                      <th>Interest Rate</th>
                      <th>Balance Change</th>
                      {/* Conditionally hide Rate Change column for fixed-rate loans - Requirement 3.1 */}
                      {!hasFixedRate && <th>Rate Change</th>}
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {balanceHistory.map((entry, index) => {
                      const isEditing = editingBalanceId === entry.id;
                      
                      return (
                        <tr key={entry.id} ref={index === 0 ? newEntryRef : null}>
                          <td>{formatMonthYear(entry.year, entry.month)}</td>
                          
                          {isEditing ? (
                            <>
                              <td>
                                <input
                                  type="number"
                                  value={balanceFormData.remaining_balance}
                                  onChange={(e) => setBalanceFormData({ 
                                    ...balanceFormData, 
                                    remaining_balance: e.target.value 
                                  })}
                                  step="0.01"
                                  min="0"
                                  className={validationErrors.remaining_balance ? 'input-error' : ''}
                                  disabled={loading}
                                />
                                {validationErrors.remaining_balance && (
                                  <div className="validation-error-small">
                                    {validationErrors.remaining_balance}
                                  </div>
                                )}
                              </td>
                              <td>
                                <input
                                  type="number"
                                  value={balanceFormData.rate}
                                  onChange={(e) => setBalanceFormData({ 
                                    ...balanceFormData, 
                                    rate: e.target.value 
                                  })}
                                  step="0.01"
                                  min="0"
                                  className={validationErrors.rate ? 'input-error' : ''}
                                  disabled={loading}
                                />
                                {validationErrors.rate && (
                                  <div className="validation-error-small">
                                    {validationErrors.rate}
                                  </div>
                                )}
                              </td>
                              <td colSpan={hasFixedRate ? 1 : 2}>
                                <div className="balance-edit-actions">
                                  <button
                                    className="balance-save-button"
                                    onClick={() => handleSaveBalance(entry.id)}
                                    disabled={loading}
                                  >
                                    ✓
                                  </button>
                                  <button
                                    className="balance-cancel-button"
                                    onClick={handleCancelEditBalance}
                                    disabled={loading}
                                  >
                                    ✕
                                  </button>
                                </div>
                              </td>
                            </>
                          ) : (
                            <>
                              <td>{entry.hasNonFiniteBalance
                                ? 'Invalid amount'
                                : formatCurrency(entry.remaining_balance)}</td>
                              <td>{entry.rate}%</td>
                              <td>
                                {entry.balanceChange !== null && entry.balanceChange !== undefined ? (
                                  <span className={`balance-change ${entry.balanceChange < 0 ? 'decrease' : entry.balanceChange > 0 ? 'increase' : 'no-change'}`}>
                                    {entry.balanceChange < 0 ? '↓' : entry.balanceChange > 0 ? '↑' : '—'}
                                    {' '}
                                    {formatCurrency(Math.abs(entry.balanceChange))}
                                  </span>
                                ) : (
                                  <span className="no-change">—</span>
                                )}
                                <LoanDrawsIndicator
                                  draws={loanDraws.get(entry.id)}
                                  balanceChange={entry.balanceChange}
                                  onUnlink={handleUnlinkDraw}
                                  disabled={loading}
                                />
                              </td>
                              {/* Conditionally hide Rate Change cell for fixed-rate loans - Requirement 3.1 */}
                              {!hasFixedRate && (
                                <td>
                                  {entry.rateChange !== null && entry.rateChange !== undefined ? (
                                    <span className={`rate-change ${entry.rateChange < 0 ? 'decrease' : entry.rateChange > 0 ? 'increase' : 'no-change'}`}>
                                      {entry.rateChange < 0 ? '↓' : entry.rateChange > 0 ? '↑' : '—'}
                                      {' '}
                                      {Math.abs(entry.rateChange).toFixed(2)}%
                                    </span>
                                  ) : (
                                    <span className="no-change">—</span>
                                  )}
                                </td>
                              )}
                            </>
                          )}
                          
                          {!isEditing && (
                            <td>
                              <div className="balance-actions">
                                <button
                                  className="balance-edit-button"
                                  onClick={() => handleEditBalance(entry)}
                                  disabled={loading}
                                  title="Edit"
                                >
                                  ✏️
                                </button>
                                <button
                                  className="balance-delete-button"
                                  onClick={() => handleDeleteBalance(entry.id)}
                                  disabled={loading}
                                  title="Delete"
                                >
                                  🗑️
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          )}
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        isOpen={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        variant="danger"
        confirmLabel="Confirm"
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState(prev => ({ ...prev, open: false }))}
      />
    </div>
  );
};

export default LoanDetailView;
