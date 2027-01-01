jest.mock('../database/db', () => ({
  withSharedDatabaseTransaction: (operation) => operation()
}));
jest.mock('./activityLogService');
jest.mock('../repositories/loanBalanceRepository');
jest.mock('../repositories/loanRepository');
jest.mock('../repositories/loanPaymentRepository');
jest.mock('./balanceCalculationService');

const loanBalanceService = require('./loanBalanceService');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const loanRepository = require('../repositories/loanRepository');
const balanceCalculationService = require('./balanceCalculationService');

describe('LoanBalanceService.updateBalance', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('rejects a caller-supplied loan ID that differs from the persisted balance owner', async () => {
    loanBalanceRepository.findById.mockResolvedValue({
      id: 8,
      loan_id: 1,
      year: 2024,
      month: 1,
      remaining_balance: 100,
      rate: 5,
      source: 'manual'
    });

    await expect(loanBalanceService.updateBalance(8, {
      loan_id: 2,
      year: 2024,
      month: 1,
      remaining_balance: 90,
      rate: 5
    })).rejects.toThrow('Loan ID cannot be changed');

    expect(loanBalanceRepository.update).not.toHaveBeenCalled();
  });

  test('returns a conflict instead of inserting a rate snapshot with an unavailable balance', async () => {
    loanBalanceRepository.findByLoanAndMonth.mockResolvedValue(null);
    loanRepository.findById.mockResolvedValue({ id: 1, loan_type: 'mortgage' });
    loanBalanceRepository.findByLoan.mockResolvedValue([]);
    balanceCalculationService.calculateBalance.mockResolvedValue({ currentBalance: null });

    await expect(loanBalanceService.updateCurrentRate(1, 5))
      .rejects.toMatchObject({ statusCode: 409 });

    expect(loanBalanceRepository.create).not.toHaveBeenCalled();
  });
});
