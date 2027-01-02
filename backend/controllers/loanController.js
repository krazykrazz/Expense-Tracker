const loanService = require('../services/loanService');
const mortgageService = require('../services/mortgageService');
const mortgageInsightsService = require('../services/mortgageInsightsService');
const loanBalanceService = require('../services/loanBalanceService');
const balanceCalculationService = require('../services/balanceCalculationService');
const timeBoundaryService = require('../services/timeBoundaryService');
const loanRepository = require('../repositories/loanRepository');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const { round2 } = require('../utils/money');
const { sendServerError } = require('../middleware/errorHandler');

/**
 * Current mortgage balance and rate from values effective in the current month
 * @param {Object} loan - Mortgage loan record
 * @returns {Promise<{currentBalance: number, currentBalanceExact: number|string, currentRate: number}>}
 */
async function getMortgageBalanceAndRate(loan) {
  const calc = await balanceCalculationService.calculateBalance(
    loan.id, { includeExactBalance: true }
  );
  return {
    currentBalance: calc.currentBalance,
    currentBalanceExact: calc.currentBalanceExact ?? calc.currentBalance,
    currentRate: calc.currentRate ?? loan.fixed_interest_rate ?? 0
  };
}

/**
 * Get all loans with current balances
 * GET /api/loans
 */
async function getAllLoans(req, res) {
  try {
    const loans = await loanService.getAllLoans();
    res.status(200).json(loans);
  } catch (error) {
    sendServerError(req, res, error);
  }
}

/**
 * Get the current active-loan debt total, rounded after summing exact balances.
 * GET /api/loans/current-debt-total
 */
async function getCurrentDebtTotal(req, res) {
  const totalOutstandingDebt = await loanService.getCurrentDebtTotal();
  res.status(200).json({ totalOutstandingDebt });
}

/**
 * Create a new loan
 * POST /api/loans
 * Body: { name, initial_balance, start_date, notes, loan_type, ...mortgageFields }
 */
async function createLoan(req, res) {
  try {
    const loanData = req.body;
    const tabId = req.headers['x-tab-id'] ?? null;
    
    if (!loanData.name || loanData.initial_balance === undefined || !loanData.start_date) {
      return res.status(400).json({ error: 'Name, initial_balance, and start_date are required' });
    }
    
    // Use createMortgage for mortgage loan type
    let createdLoan;
    if (loanData.loan_type === 'mortgage') {
      createdLoan = await loanService.createMortgage(loanData, tabId);
    } else {
      createdLoan = await loanService.createLoan(loanData, tabId);
    }
    
    res.status(201).json(createdLoan);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}

/**
 * Update a loan by ID
 * PUT /api/loans/:id
 * Body: { name, notes, start_date, ...mortgageFields }
 */
async function updateLoan(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    const loanData = req.body;
    const tabId = req.headers['x-tab-id'] ?? null;
    
    if (!loanData.name) {
      return res.status(400).json({ error: 'Name is required' });
    }
    
    // Check if this is a mortgage to use the appropriate update method
    const existingLoan = await loanRepository.findById(id);
    if (!existingLoan) {
      return res.status(404).json({ error: 'Loan not found' });
    }
    
    let updatedLoan;
    if (existingLoan.loan_type === 'mortgage') {
      // Use updateMortgage which restricts which fields can be modified
      updatedLoan = await loanService.updateMortgage(id, loanData, tabId);
    } else {
      updatedLoan = await loanService.updateLoan(id, loanData, tabId);
    }
    
    if (!updatedLoan) {
      return res.status(404).json({ error: 'Loan not found' });
    }
    
    res.status(200).json(updatedLoan);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}

/**
 * Delete a loan by ID
 * DELETE /api/loans/:id
 */
async function deleteLoan(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    const tabId = req.headers['x-tab-id'] ?? null;
    const deleted = await loanService.deleteLoan(id, tabId);
    
    if (!deleted) {
      return res.status(404).json({ error: 'Loan not found' });
    }
    
    res.status(200).json({ message: 'Loan deleted successfully' });
  } catch (error) {
        sendServerError(req, res, error);
  }
}

/**
 * Mark a loan as paid off or reactivate it
 * PUT /api/loans/:id/paid-off
 * Body: { isPaidOff }
 */
async function markPaidOff(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    const { isPaidOff } = req.body;
    const tabId = req.headers['x-tab-id'] ?? null;
    
    if (isPaidOff === undefined) {
      return res.status(400).json({ error: 'isPaidOff is required' });
    }
    
    const updatedLoan = await loanService.markPaidOff(id, isPaidOff, tabId);
    
    if (!updatedLoan) {
      return res.status(404).json({ error: 'Loan not found' });
    }
    
    res.status(200).json(updatedLoan);
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}

/**
 * Get amortization schedule for a mortgage
 * GET /api/loans/:id/amortization
 */
async function getAmortizationSchedule(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    // Get the loan
    const loan = await loanRepository.findById(id);
    
    if (!loan) {
      return res.status(404).json({ error: 'Mortgage not found' });
    }
    
    if (loan.loan_type !== 'mortgage') {
      return res.status(400).json({ error: 'Amortization schedule is only available for mortgages' });
    }
    
    const { currentBalance, currentBalanceExact, currentRate } = await getMortgageBalanceAndRate(loan);
    const remainingMonths = mortgageService.getRemainingAmortizationMonths(loan);

    // Schedule starts at the next due date of the linked fixed expense, when there is one
    const linkedExpense = await mortgageInsightsService.getCurrentLinkedPayment(id);
    const firstPaymentDate = linkedExpense && linkedExpense.payment_due_day
      ? mortgageService.getNextPaymentDate(linkedExpense.payment_due_day)
      : null;

    const scheduleParams = {
      balance: currentBalanceExact,
      rate: currentRate,
      amortizationYears: loan.amortization_period,
      remainingMonths,
      paymentFrequency: loan.payment_frequency,
      rateType: loan.rate_type,
      firstPaymentDate
    };
    const schedule = mortgageService.generateAmortizationSchedule(scheduleParams);
    const paymentAmount = mortgageService.calculatePaymentAmountRounded(scheduleParams);
    
    res.status(200).json({
      loanId: id,
      loanName: loan.name,
      currentBalance,
      currentRate,
      amortizationPeriod: loan.amortization_period,
      remainingAmortizationMonths: remainingMonths,
      paymentFrequency: loan.payment_frequency,
      paymentAmount: currentBalanceExact == null ? null : round2(paymentAmount),
      schedule
    });
  } catch (error) {
    sendServerError(req, res, error);
  }
}

/**
 * Get equity history for a mortgage
 * GET /api/loans/:id/equity-history
 */
async function getEquityHistory(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    // Get the loan
    const loan = await loanRepository.findById(id);
    
    if (!loan) {
      return res.status(404).json({ error: 'Mortgage not found' });
    }
    
    if (loan.loan_type !== 'mortgage') {
      return res.status(400).json({ error: 'Equity history is only available for mortgages' });
    }
    
    if (!loan.estimated_property_value) {
      return res.status(200).json({
        loanId: id,
        loanName: loan.name,
        estimatedPropertyValue: null,
        currentEquity: null,
        history: [],
        message: 'No estimated property value set for this mortgage'
      });
    }
    
    // Get balance history
    const balanceHistory = await loanBalanceRepository.getBalanceHistory(id);
    const lastBalance = balanceHistory[balanceHistory.length - 1];
    const now = new Date();
    const currentIndex = now.getFullYear() * 12 + now.getMonth();
    const historyEndIndex = lastBalance ? lastBalance.year * 12 + lastBalance.month - 1 : currentIndex;
    const throughIndex = Math.max(historyEndIndex, currentIndex);
    const throughYear = Math.floor(throughIndex / 12);
    const throughMonth = (throughIndex % 12) + 1;
    const mortgageTimeline = await balanceCalculationService.getMortgageBalanceTimeline(
      id, throughYear, throughMonth, { loan }
    );
    
    // Calculate equity for each balance entry
    const equityHistory = balanceHistory.map(entry => {
      const index = entry.year * 12 + entry.month - 1;
      const balance = entry.source === 'auto' && mortgageTimeline.has(index)
        ? mortgageTimeline.get(index)
        : (entry.exact_remaining_balance ?? entry.remaining_balance);
      const equity = mortgageService.calculateEquity(
        loan.estimated_property_value,
        balance
      );
      
      return {
        year: entry.year,
        month: entry.month,
        balance: balance == null ? null : round2(balance),
        estimatedPropertyValue: loan.estimated_property_value,
        equityAmount: equity ? round2(equity.equityAmount) : null,
        equityPercentage: equity ? equity.equityPercentage : null
      };
    });
    
    // Calculate current equity
    const { currentBalance, currentBalanceExact } = await getMortgageBalanceAndRate(loan);
    const currentEquity = mortgageService.calculateEquity(loan.estimated_property_value, currentBalanceExact);
    
    res.status(200).json({
      loanId: id,
      loanName: loan.name,
      estimatedPropertyValue: loan.estimated_property_value,
      currentBalance,
      currentEquity,
      history: equityHistory
    });
  } catch (error) {
    sendServerError(req, res, error);
  }
}

/**
 * Update estimated property value for a mortgage
 * PUT /api/loans/:id/property-value
 * Body: { estimated_property_value } (estimatedPropertyValue is also accepted)
 */
async function updatePropertyValue(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    const estimatedPropertyValue = req.body.estimated_property_value !== undefined
      ? req.body.estimated_property_value
      : req.body.estimatedPropertyValue;
    
    if (estimatedPropertyValue === undefined) {
      return res.status(400).json({ error: 'estimated_property_value is required' });
    }
    
    // Get the loan
    const loan = await loanRepository.findById(id);
    
    if (!loan) {
      return res.status(404).json({ error: 'Mortgage not found' });
    }
    
    if (loan.loan_type !== 'mortgage') {
      return res.status(400).json({ error: 'Property value can only be updated for mortgages' });
    }
    
    // Update the property value using the mortgage update method
    const updatedLoan = await loanService.updateMortgage(id, {
      name: loan.name, // Required field
      estimated_property_value: estimatedPropertyValue
    });
    
    if (!updatedLoan) {
      return res.status(404).json({ error: 'Mortgage not found' });
    }
    
    // Calculate new equity
    const { currentBalance, currentBalanceExact } = await getMortgageBalanceAndRate(loan);
    const equity = mortgageService.calculateEquity(estimatedPropertyValue, currentBalanceExact);
    
    res.status(200).json({
      ...updatedLoan,
      currentBalance,
      equity
    });
  } catch (error) {
    res.status(400).json({ error: error.message });
  }
}

/**
 * Get mortgage insights
 * GET /api/loans/:id/insights
 */
async function getMortgageInsights(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    const insights = await mortgageInsightsService.getMortgageInsights(id);
    res.status(200).json(insights);
  } catch (error) {
    if (error.message === 'Mortgage not found') {
      return res.status(404).json({ error: error.message });
    }
    if (error.message === 'Insights are only available for mortgages') {
      return res.status(400).json({ error: error.message });
    }
    sendServerError(req, res, error);
  }
}

/**
 * Calculate what-if scenario for extra payment
 * POST /api/loans/:id/insights/scenario
 * Body: { extra_payment }
 */
async function calculateScenario(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    const { extra_payment } = req.body;
    
    if (extra_payment === undefined || extra_payment === null) {
      return res.status(400).json({ error: 'Extra payment amount is required' });
    }
    if (typeof extra_payment !== 'number' || isNaN(extra_payment)) {
      return res.status(400).json({ error: 'Extra payment amount must be a number' });
    }
    if (extra_payment <= 0) {
      return res.status(400).json({ error: 'Extra payment amount must be a positive number' });
    }
    
    // Get current insights to get balance, rate, and current payment
    const insights = await mortgageInsightsService.getMortgageInsights(id);
    const balanceData = await balanceCalculationService.calculateBalance(
      id, { includeExactBalance: true }
    );
    const scenarioBalance = balanceData.currentBalanceExact ?? balanceData.currentBalance;
    if (scenarioBalance == null || !Number.isFinite(Number(scenarioBalance))) {
      return res.status(409).json({ error: 'Mortgage balance is unavailable; cannot calculate a payment scenario' });
    }
    
    // Calculate scenario with extra payment
    const scenario = mortgageInsightsService.calculateExtraPaymentScenario({
      balance: scenarioBalance,
      rate: insights.currentStatus.rate,
      currentPayment: insights.currentStatus.currentPayment,
      extraPayment: extra_payment,
      rateType: insights.currentStatus.rateType,
      today: await timeBoundaryService.getBusinessToday()
    });
    
    res.status(200).json(scenario);
  } catch (error) {
    if (error.message === 'Mortgage not found') {
      return res.status(404).json({ error: error.message });
    }
    if (error.message === 'Insights are only available for mortgages') {
      return res.status(400).json({ error: error.message });
    }
    sendServerError(req, res, error);
  }
}

/**
 * Update the current interest rate for a mortgage (variable rate support)
 * PUT /api/loans/:id/rate
 * Body: { rate }
 */
async function updateCurrentRate(req, res) {
  try {
    const id = parseInt(req.params.id);
    
    if (isNaN(id)) {
      return res.status(400).json({ error: 'Invalid loan ID' });
    }
    
    const { rate } = req.body;
    
    if (rate === undefined || rate === null) {
      return res.status(400).json({ error: 'Rate is required' });
    }
    if (typeof rate !== 'number' || isNaN(rate)) {
      return res.status(400).json({ error: 'Rate must be a number' });
    }
    if (rate < 0 || rate > 100) {
      return res.status(400).json({ error: 'Rate must be between 0 and 100' });
    }
    
    // Verify the loan exists and is a mortgage
    const loan = await loanRepository.findById(id);
    if (!loan) {
      return res.status(404).json({ error: 'Mortgage not found' });
    }
    if (loan.loan_type !== 'mortgage') {
      return res.status(400).json({ error: 'Rate updates are only available for mortgages' });
    }
    
    // Update the rate
    const result = await loanBalanceService.updateCurrentRate(id, rate);
    
    // Return updated insights
    const insights = await mortgageInsightsService.getMortgageInsights(id);
    
    res.status(200).json({
      message: 'Rate updated successfully',
      balanceEntry: result,
      currentStatus: insights.currentStatus
    });
  } catch (error) {
    if (error.statusCode && error.statusCode < 500) {
      return res.status(error.statusCode).json({ error: error.message });
    }
    sendServerError(req, res, error);
  }
}

module.exports = {
  getAllLoans,
  getCurrentDebtTotal,
  createLoan,
  updateLoan,
  deleteLoan,
  markPaidOff,
  getAmortizationSchedule,
  getEquityHistory,
  updatePropertyValue,
  getMortgageInsights,
  calculateScenario,
  updateCurrentRate
};
