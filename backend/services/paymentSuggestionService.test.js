jest.mock('../repositories/loanRepository', () => ({}));
jest.mock('../repositories/loanPaymentRepository', () => ({}));
jest.mock('../repositories/loanBalanceRepository', () => ({
  getBalanceHistory: jest.fn()
}));
jest.mock('./balanceCalculationService', () => ({
  calculateBalance: jest.fn()
}));
jest.mock('./mortgageService', () => ({
  getRemainingAmortizationMonths: jest.fn(),
  calculatePaymentAmountRounded: jest.fn()
}));
jest.mock('./mortgageInsightsService', () => ({
  getCurrentLinkedPayment: jest.fn()
}));

const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const balanceCalculationService = require('./balanceCalculationService');
const mortgageService = require('./mortgageService');
const mortgageInsightsService = require('./mortgageInsightsService');
const paymentSuggestionService = require('./paymentSuggestionService');

describe('paymentSuggestionService mortgage rates', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('does not use a future mortgage rate snapshot for the current suggestion', async () => {
    const now = new Date();
    const nextMonth = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    mortgageInsightsService.getCurrentLinkedPayment.mockResolvedValue(null);
    balanceCalculationService.calculateBalance.mockResolvedValue({
      interestAware: true,
      currentBalance: 200000
    });
    loanBalanceRepository.getBalanceHistory.mockResolvedValue([
      { year: nextMonth.getFullYear(), month: nextMonth.getMonth() + 1, rate: 7.25 },
      { year: now.getFullYear(), month: now.getMonth() + 1, rate: 5.5 }
    ]);
    mortgageService.getRemainingAmortizationMonths.mockReturnValue(240);
    mortgageService.calculatePaymentAmountRounded.mockReturnValue(1234.56);

    const suggestion = await paymentSuggestionService.getMortgageSuggestion(12, {
      id: 12,
      currentRate: 4.5,
      fixed_interest_rate: null,
      rate_type: 'variable'
    });

    expect(suggestion).toMatchObject({
      suggestedAmount: 1234.56,
      source: 'calculated_amortization'
    });
    expect(mortgageService.calculatePaymentAmountRounded).toHaveBeenCalledWith(
      expect.objectContaining({ rate: 5.5 })
    );
  });

  it('uses the exact calculated mortgage balance for amortization suggestions', async () => {
    const now = new Date();
    mortgageInsightsService.getCurrentLinkedPayment.mockResolvedValue(null);
    balanceCalculationService.calculateBalance.mockResolvedValue({
      interestAware: true,
      currentBalance: 99.76,
      currentBalanceExact: '99.755'
    });
    loanBalanceRepository.getBalanceHistory.mockResolvedValue([
      { year: now.getFullYear(), month: now.getMonth() + 1, rate: 5.5 }
    ]);
    mortgageService.getRemainingAmortizationMonths.mockReturnValue(240);
    mortgageService.calculatePaymentAmountRounded.mockReturnValue(1.24);

    const suggestion = await paymentSuggestionService.getMortgageSuggestion(12, {
      id: 12,
      currentRate: 5.5,
      fixed_interest_rate: null,
      rate_type: 'fixed'
    });

    expect(balanceCalculationService.calculateBalance).toHaveBeenCalledWith(
      12,
      { includeExactBalance: true }
    );
    expect(mortgageService.calculatePaymentAmountRounded).toHaveBeenCalledWith(
      expect.objectContaining({ balance: '99.755' })
    );
    expect(suggestion.suggestedAmount).toBe(1.24);
  });

  it('rounds interest-only suggestions with the mortgage balance engine', async () => {
    const now = new Date();
    mortgageInsightsService.getCurrentLinkedPayment.mockResolvedValue(null);
    balanceCalculationService.calculateBalance.mockResolvedValue({
      interestAware: true,
      currentBalance: 120.6
    });
    loanBalanceRepository.getBalanceHistory.mockResolvedValue([
      { year: now.getFullYear(), month: now.getMonth() + 1, rate: 10 }
    ]);
    mortgageService.getRemainingAmortizationMonths.mockReturnValue(null);

    const suggestion = await paymentSuggestionService.getMortgageSuggestion(12, {
      id: 12,
      currentRate: 10,
      fixed_interest_rate: null,
      rate_type: 'variable'
    });

    expect(suggestion).toMatchObject({
      suggestedAmount: 1.01,
      source: 'interest_projection'
    });
  });
});
