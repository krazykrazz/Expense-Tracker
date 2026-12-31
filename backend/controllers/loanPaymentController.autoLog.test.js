jest.mock('../services/autoPaymentLoggerService');

const loanPaymentController = require('./loanPaymentController');
const autoPaymentLoggerService = require('../services/autoPaymentLoggerService');

describe('loanPaymentController.autoLogPayment', () => {
  let req;
  let res;
  let next;

  beforeEach(() => {
    jest.clearAllMocks();
    req = {
      params: { loanId: '17' },
      body: { fixed_expense_id: 4, year: 2026, month: 3 }
    };
    res = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn()
    };
    next = jest.fn();
  });

  test('passes the URL loan ID for pre-write validation', async () => {
    const payment = { id: 8, loan_id: 17 };
    autoPaymentLoggerService.autoLogFromSuggestion.mockResolvedValue(payment);

    await loanPaymentController.autoLogPayment(req, res, next);

    expect(autoPaymentLoggerService.autoLogFromSuggestion).toHaveBeenCalledWith(4, 2026, 3, 17);
    expect(res.status).toHaveBeenCalledWith(201);
    expect(res.json).toHaveBeenCalledWith(payment);
  });

  test('returns a client error for an expense linked to a different loan', async () => {
    const error = Object.assign(
      new Error('Fixed expense is not linked to this loan'),
      { statusCode: 400, expose: true }
    );
    autoPaymentLoggerService.autoLogFromSuggestion.mockRejectedValue(error);

    await loanPaymentController.autoLogPayment(req, res, next);

    expect(next).toHaveBeenCalledWith(error);
  });
});
