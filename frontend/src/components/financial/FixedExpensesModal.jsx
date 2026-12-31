import { useState, useEffect } from 'react';
import './FixedExpensesModal.css';
import {
  getMonthlyFixedExpenses,
  createFixedExpense,
  updateFixedExpense,
  deleteFixedExpense,
  carryForwardFixedExpenses
} from '../../services/fixedExpenseApi';
import { getActivePaymentMethods, getPaymentMethod } from '../../services/paymentMethodApi';
import { getAllLoans } from '../../services/loanApi';
import { savePlannedSavingsFromPreviousMonth } from '../../services/budgetApi';
import { validateName, validateAmount } from '../../utils/validation';
import { getMonthNameLong } from '../../utils/formatters';
import { CATEGORIES } from '../../utils/constants';
import { createLogger } from '../../utils/logger';
import ConfirmDialog from '../shared/ConfirmDialog';
import { fixedConfirmationState, fixedConfirmationTitle, bankPillProps } from '../bank-import/bankConfirmation';
import '../bank-import/BankImport.css';
import UnlinkFromBank from '../bank-import/UnlinkFromBank';
import { useReloadTracker } from '../../hooks/useReloadTracker';
import { useSyncReload } from '../../hooks/useSyncEvent';

const fixedBankPill = (fixedExpense) => bankPillProps(fixedConfirmationState(fixedExpense), fixedConfirmationTitle(fixedExpense));

const logger = createLogger('FixedExpensesModal');

/**
 * Group payment methods by type for dropdown display
 * @param {Array} methods - Array of payment methods
 * @returns {Object} Methods grouped by type
 */
const groupPaymentMethodsByType = (methods) => {
  const groups = {
    cash: [],
    debit: [],
    cheque: [],
    credit_card: []
  };
  
  methods.forEach(method => {
    if (groups[method.type]) {
      groups[method.type].push(method);
    }
  });
  
  return groups;
};

/**
 * Get display label for payment method type
 * @param {string} type - Payment method type
 * @returns {string} Display label
 */
const getTypeLabel = (type) => {
  const labels = {
    cash: 'Cash',
    debit: 'Debit',
    cheque: 'Cheque',
    credit_card: 'Credit Cards'
  };
  return labels[type] || type;
};

/**
 * Group loans by type for dropdown display
 * @param {Array} loans - Array of loans
 * @returns {Object} Loans grouped by type
 */
const groupLoansByType = (loans) => {
  const groups = {
    mortgage: [],
    loan: [],
    line_of_credit: []
  };
  
  loans.forEach(loan => {
    const type = loan.loan_type || 'loan';
    if (groups[type]) {
      groups[type].push(loan);
    }
  });
  
  return groups;
};

/**
 * Get display label for loan type
 * @param {string} type - Loan type
 * @returns {string} Display label
 */
const getLoanTypeLabel = (type) => {
  const labels = {
    mortgage: 'Mortgages',
    loan: 'Loans',
    line_of_credit: 'Lines of Credit'
  };
  return labels[type] || type;
};

const FixedExpensesModal = ({ isOpen, onClose, year, month, onUpdate }) => {
  const [fixedExpenses, setFixedExpenses] = useState([]);
  const [totalFixed, setTotalFixed] = useState(0);
  const [isAdding, setIsAdding] = useState(false);
  const [newExpenseName, setNewExpenseName] = useState('');
  const [newExpenseAmount, setNewExpenseAmount] = useState('');
  const [newExpenseCategory, setNewExpenseCategory] = useState('');
  const [newExpensePaymentType, setNewExpensePaymentType] = useState('');
  const [newExpenseDueDay, setNewExpenseDueDay] = useState('');
  const [newExpenseLinkedLoan, setNewExpenseLinkedLoan] = useState('');
  const [editingId, setEditingId] = useState(null);
  const [editName, setEditName] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editPaymentType, setEditPaymentType] = useState('');
  const [editDueDay, setEditDueDay] = useState('');
  const [editLinkedLoan, setEditLinkedLoan] = useState('');
  const [loading, setLoading] = useState(false);
  const [isCarryingForward, setIsCarryingForward] = useState(false);
  const [error, setError] = useState(null);
  const [confirmState, setConfirmState] = useState({ open: false, title: '', message: '', onConfirm: null, variant: 'danger' });
  
  // Payment methods state - fetched from API (Requirements 5.1)
  const [paymentMethods, setPaymentMethods] = useState([]);
  const [paymentMethodsLoading, setPaymentMethodsLoading] = useState(true);
  // Map of payment_method_id to payment method for quick lookup (for inactive method detection)
  const [paymentMethodsMap, setPaymentMethodsMap] = useState({});
  // Track inactive payment methods used by fixed expenses (for warning display)
  const [inactivePaymentMethods, setInactivePaymentMethods] = useState({});
  
  // Loans state - for loan linkage (Requirements 2.1, 2.2)
  const [loans, setLoans] = useState([]);
  const [loansLoading, setLoansLoading] = useState(true);
  // Map of loan_id to loan for quick lookup
  const [loansMap, setLoansMap] = useState({});
  
  const [validationErrors, setValidationErrors] = useState({
    addName: '',
    addAmount: '',
    addCategory: '',
    addPaymentType: '',
    addDueDay: '',
    editName: '',
    editAmount: '',
    editCategory: '',
    editPaymentType: '',
    editDueDay: ''
  });

  const trackPaymentMethods = useReloadTracker();
  const trackLoans = useReloadTracker();
  const trackFixedExpenses = useReloadTracker();

  // Fetch fixed expenses when modal opens or year/month changes
  useEffect(() => {
    if (isOpen) {
      fetchFixedExpenses();
      fetchPaymentMethods();
      fetchLoans();
    }
  }, [isOpen, year, month]);

  // `plaid`: the list shows each expense's bank confirmation
  useSyncReload(['fixed_expense', 'plaid'], () => {
    if (isOpen) fetchFixedExpenses(true);
  });
  useSyncReload('payment_method', () => {
    if (isOpen) fetchPaymentMethods(true);
  });
  useSyncReload('loan', () => {
    if (isOpen) fetchLoans(true);
  });

  // Fetch active payment methods from API (Requirements 5.1)
  // Filter out credit cards - fixed expenses should only use Cash, Debit, Cheque
  const fetchPaymentMethods = async (background) => {
    const load = trackPaymentMethods(background);
    if (!load.quiet) setPaymentMethodsLoading(true);
    try {
      const methods = await getActivePaymentMethods();
      if (!load.isLatest()) return;
      // Filter out credit card payment methods for fixed expenses
      const nonCreditCardMethods = (methods || []).filter(m => m.type !== 'credit_card');
      setPaymentMethods(nonCreditCardMethods);
      
      // Build a map for quick lookup (include all methods for inactive detection)
      const methodsMap = {};
      (methods || []).forEach(m => {
        methodsMap[m.id] = m;
      });
      setPaymentMethodsMap(methodsMap);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching payment methods:', err);
      if (!load.quiet) setPaymentMethods([]);
    } finally {
      if (load.isLatest()) setPaymentMethodsLoading(false);
    }
  };

  // Fetch loans from API for loan linkage (Requirements 2.1, 2.2)
  const fetchLoans = async (background) => {
    const load = trackLoans(background);
    if (!load.quiet) setLoansLoading(true);
    try {
      const allLoans = await getAllLoans();
      if (!load.isLatest()) return;
      // Filter to only active loans (is_paid_off = 0) for the dropdown
      const activeLoans = (allLoans || []).filter(loan => !loan.is_paid_off);
      setLoans(activeLoans);
      
      // Build a map for quick lookup (include all loans for display purposes)
      const loanMap = {};
      (allLoans || []).forEach(loan => {
        loanMap[loan.id] = loan;
      });
      setLoansMap(loanMap);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching loans:', err);
      if (!load.quiet) setLoans([]);
    } finally {
      if (load.isLatest()) setLoansLoading(false);
    }
  };

  // Check for inactive payment methods used by fixed expenses (Requirements 5.4)
  // This runs after both fixed expenses and payment methods are loaded
  useEffect(() => {
    const checkInactivePaymentMethods = async () => {
      if (fixedExpenses.length === 0 || paymentMethodsLoading) return;
      
      const inactiveMethods = {};
      
      for (const expense of fixedExpenses) {
        // Check if the expense has a payment_method_id that's not in active methods
        if (expense.payment_method_id && !paymentMethodsMap[expense.payment_method_id]) {
          // Fetch the inactive payment method details
          try {
            const inactiveMethod = await getPaymentMethod(expense.payment_method_id);
            if (inactiveMethod) {
              inactiveMethods[expense.payment_method_id] = inactiveMethod;
            }
          } catch (err) {
            logger.error('Error fetching inactive payment method:', err);
          }
        }
      }
      
      setInactivePaymentMethods(inactiveMethods);
    };
    
    checkInactivePaymentMethods();
  }, [fixedExpenses, paymentMethodsMap, paymentMethodsLoading]);

  const fetchFixedExpenses = async (background) => {
    const load = trackFixedExpenses(background);
    if (!load.quiet) {
      setLoading(true);
      setError(null);
    }

    try {
      const data = await getMonthlyFixedExpenses(year, month);
      if (!load.isLatest()) return;
      setFixedExpenses(data.items || []);
      setTotalFixed(data.total || 0);
      load.loaded();
    } catch (err) {
      if (!load.isLatest()) return;
      logger.error('Error fetching fixed expenses:', err);
      if (!load.quiet) setError(err.message || 'Network error. Unable to load fixed expenses. Please check your connection and try again.');
    } finally {
      if (!load.quiet && load.isLatest()) setLoading(false);
    }
  };

  const calculateTotal = (expenses) => {
    return expenses.reduce((sum, expense) => sum + parseFloat(expense.amount || 0), 0);
  };

  const clearValidationErrors = () => {
    setValidationErrors({
      addName: '',
      addAmount: '',
      addCategory: '',
      addPaymentType: '',
      addDueDay: '',
      editName: '',
      editAmount: '',
      editCategory: '',
      editPaymentType: '',
      editDueDay: ''
    });
  };

  /**
   * Validate payment due day (1-31 or empty)
   * @param {string|number} value - The due day value
   * @returns {string} Error message or empty string if valid
   */
  const validateDueDay = (value) => {
    if (value === '' || value === null || value === undefined) {
      return ''; // Optional field, empty is valid
    }
    const day = parseInt(value, 10);
    if (isNaN(day) || day < 1 || day > 31) {
      return 'Due day must be between 1 and 31';
    }
    return '';
  };

  const handleAddExpense = async () => {
    // Clear previous validation errors and general errors
    const newErrors = { ...validationErrors };
    setError(null);
    
    // Validate inputs
    const nameError = validateName(newExpenseName);
    const amountError = validateAmount(newExpenseAmount);
    const dueDayError = validateDueDay(newExpenseDueDay);
    
    newErrors.addName = nameError;
    newErrors.addAmount = amountError;
    newErrors.addDueDay = dueDayError;
    
    // Validate category
    if (!newExpenseCategory || newExpenseCategory.trim() === '') {
      newErrors.addCategory = 'Category is required';
    } else {
      newErrors.addCategory = '';
    }
    
    // Validate payment type
    if (!newExpensePaymentType || newExpensePaymentType.trim() === '') {
      newErrors.addPaymentType = 'Payment type is required';
    } else {
      newErrors.addPaymentType = '';
    }
    
    setValidationErrors(newErrors);
    
    // If there are validation errors, don't proceed
    if (nameError || amountError || newErrors.addCategory || newErrors.addPaymentType || dueDayError) {
      setError('Please fix the validation errors before submitting.');
      return;
    }

    const amount = parseFloat(newExpenseAmount);
    const paymentDueDay = newExpenseDueDay ? parseInt(newExpenseDueDay, 10) : null;
    const linkedLoanId = newExpenseLinkedLoan ? parseInt(newExpenseLinkedLoan, 10) : null;

    setLoading(true);

    try {
      const createdExpense = await createFixedExpense({
        year,
        month,
        name: newExpenseName.trim(),
        amount,
        category: newExpenseCategory,
        payment_type: newExpensePaymentType,
        payment_due_day: paymentDueDay,
        linked_loan_id: linkedLoanId
      });
      
      // Update local state
      const updatedExpenses = [...fixedExpenses, createdExpense];
      setFixedExpenses(updatedExpenses);
      setTotalFixed(calculateTotal(updatedExpenses));
      // A background reload may have been in flight with the list from before this change
      fetchFixedExpenses(true);

      // Reset form
      setNewExpenseName('');
      setNewExpenseAmount('');
      setNewExpenseCategory('');
      setNewExpensePaymentType('');
      setNewExpenseDueDay('');
      setNewExpenseLinkedLoan('');
      setIsAdding(false);
      clearValidationErrors();
    } catch (err) {
      const errorMessage = err.message || 'Network error. Unable to add fixed expense. Please check your connection and try again.';
      setError(errorMessage);
      logger.error('Error creating fixed expense:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleEditExpense = (expense) => {
    setEditingId(expense.id);
    setEditName(expense.name);
    setEditAmount(expense.amount.toString());
    setEditCategory(expense.category || '');
    setEditPaymentType(expense.payment_type || '');
    setEditDueDay(expense.payment_due_day ? expense.payment_due_day.toString() : '');
    setEditLinkedLoan(expense.linked_loan_id ? expense.linked_loan_id.toString() : '');
  };

  const handleSaveEdit = async () => {
    // Clear previous validation errors and general errors
    const newErrors = { ...validationErrors };
    setError(null);
    
    // Validate inputs
    const nameError = validateName(editName);
    const amountError = validateAmount(editAmount);
    const dueDayError = validateDueDay(editDueDay);
    
    newErrors.editName = nameError;
    newErrors.editAmount = amountError;
    newErrors.editDueDay = dueDayError;
    
    // Validate category
    if (!editCategory || editCategory.trim() === '') {
      newErrors.editCategory = 'Category is required';
    } else {
      newErrors.editCategory = '';
    }
    
    // Validate payment type
    if (!editPaymentType || editPaymentType.trim() === '') {
      newErrors.editPaymentType = 'Payment type is required';
    } else {
      newErrors.editPaymentType = '';
    }
    
    setValidationErrors(newErrors);
    
    // If there are validation errors, don't proceed
    if (nameError || amountError || newErrors.editCategory || newErrors.editPaymentType || dueDayError) {
      setError('Please fix the validation errors before saving.');
      return;
    }

    const amount = parseFloat(editAmount);
    const paymentDueDay = editDueDay ? parseInt(editDueDay, 10) : null;
    const linkedLoanId = editLinkedLoan ? parseInt(editLinkedLoan, 10) : null;

    setLoading(true);

    try {
      const updatedExpense = await updateFixedExpense(editingId, {
        name: editName.trim(),
        amount,
        category: editCategory,
        payment_type: editPaymentType,
        payment_due_day: paymentDueDay,
        linked_loan_id: linkedLoanId
      });
      
      // Update local state (the update response has no bank confirmation; editing never changes it)
      const updatedExpenses = fixedExpenses.map(expense =>
        expense.id === editingId ? { ...updatedExpense, bankConfirmation: expense.bankConfirmation ?? null } : expense
      );
      setFixedExpenses(updatedExpenses);
      setTotalFixed(calculateTotal(updatedExpenses));
      fetchFixedExpenses(true);

      // Reset edit state
      setEditingId(null);
      setEditName('');
      setEditAmount('');
      setEditCategory('');
      setEditPaymentType('');
      setEditDueDay('');
      setEditLinkedLoan('');
      clearValidationErrors();
    } catch (err) {
      const errorMessage = err.message || 'Network error. Unable to update fixed expense. Please check your connection and try again.';
      setError(errorMessage);
      logger.error('Error updating fixed expense:', err);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelEdit = () => {
    setEditingId(null);
    setEditName('');
    setEditAmount('');
    setEditCategory('');
    setEditPaymentType('');
    setEditDueDay('');
    setEditLinkedLoan('');
    clearValidationErrors();
  };

  const handleDeleteExpense = (id) => {
    setConfirmState({
      open: true,
      title: 'Delete Fixed Expense',
      message: 'Are you sure you want to delete this fixed expense?',
      variant: 'danger',
      onConfirm: async () => {
        setConfirmState(prev => ({ ...prev, open: false }));
        setLoading(true);
        setError(null);
        try {
          await deleteFixedExpense(id);
          const updatedExpenses = fixedExpenses.filter(expense => expense.id !== id);
          setFixedExpenses(updatedExpenses);
          setTotalFixed(calculateTotal(updatedExpenses));
          fetchFixedExpenses(true);
        } catch (err) {
          const errorMessage = err.message || 'Network error. Unable to delete fixed expense. Please check your connection and try again.';
          setError(errorMessage);
          logger.error('Error deleting fixed expense:', err);
        } finally {
          setLoading(false);
        }
      },
    });
  };

  const handleCarryForward = () => {
    const doCarryForward = async () => {
      setIsCarryingForward(true);
      setError(null);
      try {
        const data = await carryForwardFixedExpenses(year, month);
        if (data.count === 0) {
          setConfirmState({
            open: true,
            title: 'No Expenses Found',
            message: 'No fixed expenses found in previous month to carry forward.',
            variant: 'info',
            alertOnly: true,
            onConfirm: () => setConfirmState(prev => ({ ...prev, open: false })),
          });
        } else {
          await fetchFixedExpenses();
        }
        await savePlannedSavingsFromPreviousMonth(year, month)
          .catch(err => logger.warn('Fixed expenses carried forward, but planned savings were not saved:', err));
      } catch (err) {
        const errorMessage = err.message || 'Network error. Unable to carry forward fixed expenses. Please check your connection and try again.';
        setError(errorMessage);
        logger.error('Error carrying forward fixed expenses:', err);
      } finally {
        setIsCarryingForward(false);
      }
    };

    if (fixedExpenses.length > 0) {
      setConfirmState({
        open: true,
        title: 'Carry Forward',
        message: 'This month already has fixed expenses. Carry forward from previous month will add more items. Continue?',
        variant: 'warning',
        onConfirm: () => {
          setConfirmState(prev => ({ ...prev, open: false }));
          doCarryForward();
        },
      });
    } else {
      doCarryForward();
    }
  };

  const handleClose = () => {
    // Reset all state
    setIsAdding(false);
    setNewExpenseName('');
    setNewExpenseAmount('');
    setNewExpenseCategory('');
    setNewExpensePaymentType('');
    setNewExpenseDueDay('');
    setNewExpenseLinkedLoan('');
    setEditingId(null);
    setEditName('');
    setEditAmount('');
    setEditCategory('');
    setEditPaymentType('');
    setEditDueDay('');
    setEditLinkedLoan('');
    setError(null);
    clearValidationErrors();
    
    // Call parent's onUpdate to refresh summary
    if (onUpdate) {
      onUpdate();
    }
    
    onClose();
  };



  if (!isOpen) {
    return null;
  }

  return (
    <div className="fixed-expenses-modal-overlay" onClick={handleClose}>
      <div className="fixed-expenses-modal-container" onClick={(e) => e.stopPropagation()}>
        <div className="fixed-expenses-modal-header">
          <h2>Manage Fixed Expenses - {getMonthNameLong(month)} {year}</h2>
          <button className="fixed-expenses-modal-close" onClick={handleClose}>✕</button>
        </div>

        <div className="fixed-expenses-carry-forward-section">
          <button
            className="fixed-expenses-carry-forward-button"
            onClick={handleCarryForward}
            disabled={loading || isCarryingForward}
          >
            {isCarryingForward ? 'Carrying Forward...' : '📋 Carry Forward from Previous Month'}
          </button>
        </div>

        {error && (
          <div className="fixed-expenses-modal-error">
            <div>{error}</div>
            {fixedExpenses.length === 0 && !loading && (
              <button 
                className="fixed-expenses-error-retry-button" 
                onClick={fetchFixedExpenses}
              >
                Retry
              </button>
            )}
          </div>
        )}

        <div className="fixed-expenses-modal-content">
          {loading && fixedExpenses.length === 0 ? (
            <div className="fixed-expenses-modal-loading">Loading fixed expenses...</div>
          ) : (
            <>
              <div className="fixed-expenses-list">
                {fixedExpenses.length === 0 ? (
                  <div className="fixed-expenses-empty">
                    No fixed expenses for this month. Add one below or carry forward from previous month.
                  </div>
                ) : (
                  <>
                    <div className="fixed-expenses-list-header">
                      <span>Name</span>
                      <span>Category</span>
                      <span>Payment Type</span>
                      <span style={{ textAlign: 'right' }}>Amount</span>
                      <span>Due Day</span>
                      <span>Linked Loan</span>
                      <span>Actions</span>
                    </div>
                    {fixedExpenses.map((expense) => {
                    const bankPill = fixedBankPill(expense);
                    return (
                    <div key={expense.id} className="fixed-expense-item">
                      {editingId === expense.id ? (
                        <div className="fixed-expense-edit">
                          <div className="fixed-expense-input-group">
                            <input
                              type="text"
                              value={editName}
                              onChange={(e) => setEditName(e.target.value)}
                              placeholder="Fixed expense name"
                              className={`fixed-expense-edit-name ${validationErrors.editName ? 'input-error' : ''}`}
                              disabled={loading}
                            />
                            {validationErrors.editName && (
                              <span className="validation-error">{validationErrors.editName}</span>
                            )}
                          </div>
                          <div className="fixed-expense-input-group">
                            <select
                              value={editCategory}
                              onChange={(e) => setEditCategory(e.target.value)}
                              className={`fixed-expense-edit-category ${validationErrors.editCategory ? 'input-error' : ''}`}
                              disabled={loading}
                            >
                              <option value="">Select Category</option>
                              {CATEGORIES.map(cat => (
                                <option key={cat} value={cat}>{cat}</option>
                              ))}
                            </select>
                            {validationErrors.editCategory && (
                              <span className="validation-error">{validationErrors.editCategory}</span>
                            )}
                          </div>
                          <div className="fixed-expense-input-group">
                            <select
                              value={editPaymentType}
                              onChange={(e) => setEditPaymentType(e.target.value)}
                              className={`fixed-expense-edit-payment ${validationErrors.editPaymentType ? 'input-error' : ''}`}
                              disabled={loading || paymentMethodsLoading}
                            >
                              <option value="">Select Payment Type</option>
                              {/* Group payment methods by type */}
                              {Object.entries(groupPaymentMethodsByType(paymentMethods)).map(([type, methods]) => 
                                methods.length > 0 ? (
                                  <optgroup key={type} label={getTypeLabel(type)}>
                                    {methods.map(method => (
                                      <option key={method.id} value={method.display_name}>
                                        {method.display_name}
                                      </option>
                                    ))}
                                  </optgroup>
                                ) : null
                              )}
                              {/* Show inactive payment method if editing expense with one */}
                              {editPaymentType && !paymentMethods.some(m => m.display_name === editPaymentType) && (
                                <optgroup label="Inactive">
                                  <option value={editPaymentType} disabled>
                                    {editPaymentType} (inactive)
                                  </option>
                                </optgroup>
                              )}
                            </select>
                            {validationErrors.editPaymentType && (
                              <span className="validation-error">{validationErrors.editPaymentType}</span>
                            )}
                          </div>
                          <div className="fixed-expense-input-group">
                            <input
                              type="number"
                              value={editAmount}
                              onChange={(e) => setEditAmount(e.target.value)}
                              placeholder="0.00"
                              step="0.01"
                              min="0"
                              className={`fixed-expense-edit-amount ${validationErrors.editAmount ? 'input-error' : ''}`}
                              disabled={loading}
                            />
                            {validationErrors.editAmount && (
                              <span className="validation-error">{validationErrors.editAmount}</span>
                            )}
                          </div>
                          <div className="fixed-expense-input-group">
                            <input
                              type="number"
                              value={editDueDay}
                              onChange={(e) => setEditDueDay(e.target.value)}
                              placeholder="Due Day"
                              min="1"
                              max="31"
                              className={`fixed-expense-edit-due-day ${validationErrors.editDueDay ? 'input-error' : ''}`}
                              disabled={loading}
                              title="Day of month when payment is due (1-31)"
                            />
                            {validationErrors.editDueDay && (
                              <span className="validation-error">{validationErrors.editDueDay}</span>
                            )}
                          </div>
                          <div className="fixed-expense-input-group">
                            <select
                              value={editLinkedLoan}
                              onChange={(e) => setEditLinkedLoan(e.target.value)}
                              className="fixed-expense-edit-loan"
                              disabled={loading || loansLoading}
                              title="Link to a loan for payment tracking (optional)"
                            >
                              <option value="">No Linked Loan</option>
                              {/* Group loans by type (Requirements 2.1, 2.2) */}
                              {Object.entries(groupLoansByType(loans)).map(([type, loanList]) => 
                                loanList.length > 0 ? (
                                  <optgroup key={type} label={getLoanTypeLabel(type)}>
                                    {loanList.map(loan => (
                                      <option key={loan.id} value={loan.id}>
                                        {loan.name}
                                      </option>
                                    ))}
                                  </optgroup>
                                ) : null
                              )}
                              {/* Show paid-off loan if editing expense linked to one (Requirements 2.6) */}
                              {editLinkedLoan && loansMap[editLinkedLoan] && loansMap[editLinkedLoan].is_paid_off && (
                                <optgroup label="Paid Off">
                                  <option value={editLinkedLoan}>
                                    {loansMap[editLinkedLoan].name} (paid off)
                                  </option>
                                </optgroup>
                              )}
                            </select>
                          </div>
                          <button
                            className="fixed-expense-save-button"
                            onClick={handleSaveEdit}
                            disabled={loading}
                          >
                            {loading ? '...' : '✓'}
                          </button>
                          <button
                            className="fixed-expense-cancel-button"
                            onClick={handleCancelEdit}
                            disabled={loading}
                          >
                            ✕
                          </button>
                          {expense.bankConfirmation && (
                            <UnlinkFromBank
                              bankTransactionId={expense.bankConfirmation.bankTransactionId}
                              what="fixed expense"
                              disabled={loading}
                              onUnlinked={() => { handleCancelEdit(); fetchFixedExpenses(); }}
                            />
                          )}
                        </div>
                      ) : (
                        <div className="fixed-expense-display">
                          <span className="fixed-expense-name">{expense.name}</span>
                          <span className="fixed-expense-category">{expense.category || 'Other'}</span>
                          <span
                            className={`fixed-expense-payment ${
                              (expense.payment_method_id && inactivePaymentMethods[expense.payment_method_id]) ||
                              (expense.payment_type && !paymentMethods.some(m => m.display_name === expense.payment_type))
                                ? 'inactive-payment-method'
                                : ''
                            }${bankPill.className}`}
                            {...bankPill.attrs}
                          >
                            {expense.payment_type || 'Debit'}
                            {bankPill.srText && <span className="sr-only">{bankPill.srText}</span>}
                            {/* Show warning indicator for inactive payment methods (Requirements 5.4) */}
                            {((expense.payment_method_id && inactivePaymentMethods[expense.payment_method_id]) ||
                              (expense.payment_type && !paymentMethodsLoading && paymentMethods.length > 0 && 
                               !paymentMethods.some(m => m.display_name === expense.payment_type))) && (
                              <span className="inactive-warning" title="This payment method is inactive">⚠️</span>
                            )}
                          </span>
                          <span className="fixed-expense-amount">
                            ${parseFloat(expense.amount).toFixed(2)}
                          </span>
                          <span className={`fixed-expense-due-day ${!expense.payment_due_day ? 'no-due-day' : ''}`}>
                            {expense.payment_due_day ? `Day ${expense.payment_due_day}` : '-'}
                          </span>
                          <span className={`fixed-expense-linked-loan ${
                            !expense.linked_loan_id ? 'no-loan' : 
                            (loansMap[expense.linked_loan_id]?.is_paid_off ? 'loan-paid-off' : '')
                          }`}>
                            {expense.linked_loan_id ? (
                              <>
                                <span className="loan-icon">🏦</span>
                                {' '}
                                {loansMap[expense.linked_loan_id]?.name || 'Unknown Loan'}
                                {loansMap[expense.linked_loan_id]?.is_paid_off ? (
                                  <span title="This loan has been paid off"> (Paid Off)</span>
                                ) : null}
                              </>
                            ) : '-'}
                          </span>
                          <div className="fixed-expense-actions">
                            <button
                              className="fixed-expense-edit-button"
                              onClick={() => handleEditExpense(expense)}
                              disabled={loading}
                              title="Edit"
                            >
                              ✏️
                            </button>
                            <button
                              className="fixed-expense-delete-button"
                              onClick={() => handleDeleteExpense(expense.id)}
                              disabled={loading}
                              title="Delete"
                            >
                              🗑️
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    );
                  })}
                  </>
                )}
              </div>

              <div className="fixed-expenses-add-section">
                {!isAdding ? (
                  <button
                    className="fixed-expenses-add-toggle-button"
                    onClick={() => setIsAdding(true)}
                    disabled={loading}
                  >
                    + Add Fixed Expense
                  </button>
                ) : (
                  <div className="fixed-expenses-add-form">
                    <div className="fixed-expense-input-group">
                      <input
                        type="text"
                        value={newExpenseName}
                        onChange={(e) => setNewExpenseName(e.target.value)}
                        placeholder="Fixed expense name (e.g., Rent)"
                        className={`fixed-expense-add-name ${validationErrors.addName ? 'input-error' : ''}`}
                        disabled={loading}
                      />
                      {validationErrors.addName && (
                        <span className="validation-error">{validationErrors.addName}</span>
                      )}
                    </div>
                    <div className="fixed-expense-input-group">
                      <select
                        value={newExpenseCategory}
                        onChange={(e) => setNewExpenseCategory(e.target.value)}
                        className={`fixed-expense-add-category ${validationErrors.addCategory ? 'input-error' : ''}`}
                        disabled={loading}
                      >
                        <option value="">Select Category</option>
                        {CATEGORIES.map(cat => (
                          <option key={cat} value={cat}>{cat}</option>
                        ))}
                      </select>
                      {validationErrors.addCategory && (
                        <span className="validation-error">{validationErrors.addCategory}</span>
                      )}
                    </div>
                    <div className="fixed-expense-input-group">
                      <select
                        value={newExpensePaymentType}
                        onChange={(e) => setNewExpensePaymentType(e.target.value)}
                        className={`fixed-expense-add-payment ${validationErrors.addPaymentType ? 'input-error' : ''}`}
                        disabled={loading || paymentMethodsLoading}
                      >
                        <option value="">Select Payment Type</option>
                        {/* Group payment methods by type (Requirements 5.1) */}
                        {Object.entries(groupPaymentMethodsByType(paymentMethods)).map(([type, methods]) => 
                          methods.length > 0 ? (
                            <optgroup key={type} label={getTypeLabel(type)}>
                              {methods.map(method => (
                                <option key={method.id} value={method.display_name}>
                                  {method.display_name}
                                </option>
                              ))}
                            </optgroup>
                          ) : null
                        )}
                      </select>
                      {validationErrors.addPaymentType && (
                        <span className="validation-error">{validationErrors.addPaymentType}</span>
                      )}
                    </div>
                    <div className="fixed-expense-input-group">
                      <input
                        type="number"
                        value={newExpenseAmount}
                        onChange={(e) => setNewExpenseAmount(e.target.value)}
                        placeholder="0.00"
                        step="0.01"
                        min="0"
                        className={`fixed-expense-add-amount ${validationErrors.addAmount ? 'input-error' : ''}`}
                        disabled={loading}
                      />
                      {validationErrors.addAmount && (
                        <span className="validation-error">{validationErrors.addAmount}</span>
                      )}
                    </div>
                    <div className="fixed-expense-input-group">
                      <input
                        type="number"
                        value={newExpenseDueDay}
                        onChange={(e) => setNewExpenseDueDay(e.target.value)}
                        placeholder="Due Day"
                        min="1"
                        max="31"
                        className={`fixed-expense-add-due-day ${validationErrors.addDueDay ? 'input-error' : ''}`}
                        disabled={loading}
                        title="Day of month when payment is due (1-31, optional)"
                      />
                      {validationErrors.addDueDay && (
                        <span className="validation-error">{validationErrors.addDueDay}</span>
                      )}
                    </div>
                    <div className="fixed-expense-input-group">
                      <select
                        value={newExpenseLinkedLoan}
                        onChange={(e) => setNewExpenseLinkedLoan(e.target.value)}
                        className="fixed-expense-add-loan"
                        disabled={loading || loansLoading}
                        title="Link to a loan for payment tracking (optional)"
                      >
                        <option value="">No Linked Loan</option>
                        {/* Group loans by type (Requirements 2.1, 2.2) */}
                        {Object.entries(groupLoansByType(loans)).map(([type, loanList]) => 
                          loanList.length > 0 ? (
                            <optgroup key={type} label={getLoanTypeLabel(type)}>
                              {loanList.map(loan => (
                                <option key={loan.id} value={loan.id}>
                                  {loan.name}
                                </option>
                              ))}
                            </optgroup>
                          ) : null
                        )}
                      </select>
                    </div>
                    <button
                      className="fixed-expenses-add-button"
                      onClick={handleAddExpense}
                      disabled={loading}
                    >
                      {loading ? 'Adding...' : 'Add'}
                    </button>
                    <button
                      className="fixed-expenses-add-cancel-button"
                      onClick={() => {
                        setIsAdding(false);
                        setNewExpenseName('');
                        setNewExpenseAmount('');
                        setNewExpenseCategory('');
                        setNewExpensePaymentType('');
                        setNewExpenseDueDay('');
                        setNewExpenseLinkedLoan('');
                        clearValidationErrors();
                      }}
                      disabled={loading}
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>

              <div className="fixed-expenses-total-section">
                <span className="fixed-expenses-total-label">Total Fixed Expenses:</span>
                <span className="fixed-expenses-total-amount">
                  ${totalFixed.toFixed(2)}
                </span>
              </div>
            </>
          )}
        </div>
      </div>
      <ConfirmDialog
        isOpen={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        variant={confirmState.variant}
        alertOnly={confirmState.alertOnly}
        confirmLabel={confirmState.variant === 'danger' ? 'Delete' : 'Continue'}
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState(prev => ({ ...prev, open: false }))}
      />
    </div>
  );
};

export default FixedExpensesModal;
