import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../../utils/fetchProvider', async () => {
  const actual = await vi.importActual('../../utils/fetchProvider');
  return {
    ...actual,
    getFetchFn: () => (...args) => globalThis.fetch(...args),
    authAwareFetch: (...args) => globalThis.fetch(...args),
  };
});

import { screen, fireEvent, waitFor, act } from '@testing-library/react';
import { announceSync, render } from '../../test-utils/queryWrapper';
import TaxDeductible from './TaxDeductible';
import * as peopleApi from '../../services/peopleApi';
import * as expenseApi from '../../services/expenseApi';
import { getActivePaymentMethods, getPaymentMethod } from '../../services/paymentMethodApi';
import * as categoriesApi from '../../services/categoriesApi';

// Mock the APIs
vi.mock('../../services/categoriesApi');
vi.mock('../../services/peopleApi');
vi.mock('../../services/expenseApi');
vi.mock('../../services/paymentMethodApi', () => ({
  getActivePaymentMethods: vi.fn().mockResolvedValue([
    { id: 1, display_name: 'Cash', type: 'cash', is_active: 1 },
    { id: 2, display_name: 'Debit', type: 'debit', is_active: 1 },
    { id: 7, display_name: 'Visa', type: 'credit_card', is_active: 1 },
  ]),
  getPaymentMethod: vi.fn().mockResolvedValue(null),
}));

// Mock fetch for the tax deductible endpoint
const mockFetch = vi.fn();
global.fetch = mockFetch;

describe('TaxDeductible', () => {
  const defaultProps = {
    year: 2025
  };

  const mockPeople = [
    { id: 1, name: 'John Doe', dateOfBirth: '1990-05-15' },
    { id: 2, name: 'Jane Smith', dateOfBirth: null }
  ];

  const mockTaxDeductibleData = {
    year: 2025,
    totalDeductible: 1500.00,
    medicalTotal: 1200.00,
    donationTotal: 300.00,
    monthlyBreakdown: [
      { month: 1, total: 200 },
      { month: 2, total: 150 },
      { month: 3, total: 0 },
      { month: 4, total: 100 },
      { month: 5, total: 0 },
      { month: 6, total: 250 },
      { month: 7, total: 0 },
      { month: 8, total: 300 },
      { month: 9, total: 0 },
      { month: 10, total: 200 },
      { month: 11, total: 0 },
      { month: 12, total: 300 }
    ],
    expenses: {
      medical: [
        { id: 1, date: '2025-01-15', place: 'City Hospital', amount: 200, type: 'Tax - Medical', notes: 'Checkup' },
        { id: 2, date: '2025-02-20', place: 'Pharmacy', amount: 150, type: 'Tax - Medical', notes: null }
      ],
      donations: [
        { id: 3, date: '2025-06-10', place: 'Red Cross', amount: 300, type: 'Tax - Donation', notes: 'Annual donation' }
      ]
    }
  };

  const mockGroupedData = {
    ...mockTaxDeductibleData,
    groupedByPerson: {
      1: {
        personId: 1,
        personName: 'John Doe',
        total: 800.00,
        providers: [
          {
            providerName: 'City Hospital',
            total: 500.00,
            expenses: [
              { id: 1, date: '2025-01-15', place: 'City Hospital', amount: 500, allocatedAmount: 500, type: 'Tax - Medical', notes: 'Surgery' }
            ]
          },
          {
            providerName: 'Pharmacy',
            total: 300.00,
            expenses: [
              { id: 2, date: '2025-02-20', place: 'Pharmacy', amount: 300, allocatedAmount: 300, type: 'Tax - Medical', notes: null }
            ]
          }
        ]
      },
      2: {
        personId: 2,
        personName: 'Jane Smith',
        total: 200.00,
        providers: [
          {
            providerName: 'Dental Clinic',
            total: 200.00,
            expenses: [
              { id: 4, date: '2025-04-10', place: 'Dental Clinic', amount: 200, allocatedAmount: 200, type: 'Tax - Medical', notes: 'Cleaning' }
            ]
          }
        ]
      }
    },
    personTotals: {
      1: { personId: 1, personName: 'John Doe', medicalTotal: 800.00, donationTotal: 0, total: 800.00 },
      2: { personId: 2, personName: 'Jane Smith', medicalTotal: 200.00, donationTotal: 0, total: 200.00 }
    },
    unassignedExpenses: {
      providers: [
        {
          providerName: 'Unknown Clinic',
          total: 200.00,
          expenses: [
            { id: 5, date: '2025-08-15', place: 'Unknown Clinic', amount: 200, type: 'Tax - Medical', method: 'Credit Card', notes: null }
          ]
        }
      ],
      total: 200.00,
      count: 1
    }
  };

  beforeEach(() => {
    vi.clearAllMocks();
    peopleApi.getPeople.mockResolvedValue(mockPeople);
    expenseApi.updateExpense.mockResolvedValue({ success: true });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('Basic Rendering', () => {
    it('should display loading state initially', () => {
      mockFetch.mockImplementation(() => new Promise(() => {})); // Never resolves
      
      render(<TaxDeductible {...defaultProps} />);
      
      expect(screen.getByText('Loading tax deductible data...')).toBeInTheDocument();
    });

    it('should display tax deductible data after loading', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockTaxDeductibleData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText(/Tax Deductible Expenses/)).toBeInTheDocument();
        // Check that summary cards are rendered
        const summaryCards = document.querySelectorAll('.summary-card');
        expect(summaryCards.length).toBe(3);
        // Use getAllByText since "Total Deductible" appears in both summary card and YoY section
        const totalDeductibleElements = screen.getAllByText('Total Deductible');
        expect(totalDeductibleElements.length).toBeGreaterThanOrEqual(1);
      });
    });

    it('should display empty state when no expenses', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({ totalDeductible: 0 })
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('No tax-deductible expenses found for 2025')).toBeInTheDocument();
      });
    });
  });

  describe('Person Grouping Toggle', () => {
    it('should display toggle when medical expenses exist', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockTaxDeductibleData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });
    });

    it('should not display toggle when no medical expenses', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve({
          ...mockTaxDeductibleData,
          medicalTotal: 0,
          expenses: { medical: [], donations: mockTaxDeductibleData.expenses.donations }
        })
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.queryByText('Group Medical Expenses by Person')).not.toBeInTheDocument();
      });
    });

    it('should fetch grouped data when toggle is enabled', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve(mockTaxDeductibleData)
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve(mockGroupedData)
        });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });

      // Enable grouping
      const checkbox = screen.getByRole('checkbox');
      fireEvent.click(checkbox);

      await waitFor(() => {
        expect(mockFetch).toHaveBeenCalledWith('/api/expenses/tax-deductible?year=2025&groupByPerson=true');
      });
    });
  });

  describe('Person-Grouped Display', () => {
    it('should display person groups when grouping is enabled', async () => {
      // Mock needs to handle multiple fetch calls - initial tax data, then grouped data
      mockFetch.mockImplementation((url) => {
        if (url.includes('groupByPerson=true')) {
          return Promise.resolve({
            ok: true,
            json: () => Promise.resolve(mockGroupedData)
          });
        }
        // Initial fetch without groupByPerson
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockTaxDeductibleData)
        });
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });

      // Enable grouping
      fireEvent.click(screen.getByRole('checkbox'));

      await waitFor(() => {
        expect(screen.getByText('👤 John Doe')).toBeInTheDocument();
        expect(screen.getByText('👤 Jane Smith')).toBeInTheDocument();
      });
    });

    it('should expand person group to show providers', async () => {
      mockFetch.mockImplementation((url) => {
        // Return grouped data for all requests when groupByPerson is enabled
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve(mockGroupedData)
        });
      });

      render(<TaxDeductible {...defaultProps} />);

      // Wait for initial load and enable grouping
      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('checkbox'));

      await waitFor(() => {
        expect(screen.getByText('👤 John Doe')).toBeInTheDocument();
      });

      // Click to expand John Doe's group
      fireEvent.click(screen.getByText('👤 John Doe').closest('.person-group-header'));

      await waitFor(() => {
        expect(screen.getByText('🏥 City Hospital')).toBeInTheDocument();
        expect(screen.getByText('🏥 Pharmacy')).toBeInTheDocument();
      });
    });
  });

  describe('Unassigned Expenses Handling', () => {
    it('should display unassigned section when unassigned expenses exist', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockGroupedData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('checkbox'));

      await waitFor(() => {
        // Check for the unassigned section by looking for the class
        const unassignedSection = document.querySelector('.unassigned-section');
        expect(unassignedSection).toBeInTheDocument();
        expect(screen.getByText(/Unassigned Medical Expenses/)).toBeInTheDocument();
      });
    });

    it('should expand unassigned section to show expenses', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockGroupedData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('checkbox'));

      await waitFor(() => {
        expect(screen.getByText(/Unassigned Medical Expenses/)).toBeInTheDocument();
      });

      // Click to expand unassigned section
      fireEvent.click(screen.getByText(/Unassigned Medical Expenses/).closest('.unassigned-header'));

      await waitFor(() => {
        expect(screen.getByText('🏥 Unknown Clinic')).toBeInTheDocument();
      });
    });
  });

  describe('Quick Assign Functionality', () => {
    it('should display edit button for unassigned expenses', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockGroupedData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('checkbox'));

      await waitFor(() => {
        expect(screen.getByText(/Unassigned Medical Expenses/)).toBeInTheDocument();
      });

      // Unassigned section should be expanded by default in the test data
      // Click to expand if needed
      const unassignedHeader = screen.getByText(/Unassigned Medical Expenses/).closest('.unassigned-header');
      fireEvent.click(unassignedHeader);

      await waitFor(() => {
        const editButton = screen.getByRole('button', { name: /Edit/i });
        expect(editButton).toBeInTheDocument();
      });
    });

    it('should open edit modal when edit button is clicked', async () => {
      mockFetch
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve(mockGroupedData)
        })
        .mockResolvedValueOnce({
          ok: true,
          json: () => Promise.resolve(mockGroupedData)
        });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText('Group Medical Expenses by Person')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByRole('checkbox'));

      await waitFor(() => {
        expect(screen.getByText(/Unassigned Medical Expenses/)).toBeInTheDocument();
      });

      // Expand unassigned section
      fireEvent.click(screen.getByText(/Unassigned Medical Expenses/).closest('.unassigned-header'));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /Edit/i })).toBeInTheDocument();
      });

      // Click edit button - this should trigger the edit modal
      const editButton = screen.getByRole('button', { name: /Edit/i });
      fireEvent.click(editButton);

      // This expense was paid with a method that is no longer active
      expect(await screen.findByLabelText('Payment Method *')).toHaveDisplayValue('Credit Card');
    });

    describe('editing an expense paid with a card that is now inactive', () => {
      const charge = {
        id: 9, date: '2025-03-05', posted_date: '2025-03-07', place: 'Clinic', amount: 40, notes: '', type: 'Tax - Medical',
        method: 'Old Card', payment_method_id: 6, people: []
      };

      const openEdit = async () => {
        mockFetch.mockResolvedValue({
          ok: true, json: () => Promise.resolve({
            ...mockGroupedData,
            unassignedExpenses: { total: 40, count: 1, providers: [{ providerName: 'Clinic', total: 40, expenses: [charge] }] }
          })
        });
        categoriesApi.getCategories.mockResolvedValue(['Tax - Medical']);
        expenseApi.getExpenseWithPeople.mockResolvedValue(charge);
        getPaymentMethod.mockResolvedValue({ id: 6, display_name: 'Renamed Card', type: 'credit_card', is_active: 0 });
        render(<TaxDeductible {...defaultProps} />);
        await screen.findByText('Group Medical Expenses by Person');
        fireEvent.click(screen.getByRole('checkbox'));
        fireEvent.click(await screen.findByText(/Unassigned Medical Expenses/));
        fireEvent.click(await screen.findByRole('button', { name: /Edit/i }));
        const method = await screen.findByLabelText('Payment Method *');
        await waitFor(() => expect(method).toHaveDisplayValue('Renamed Card (inactive)'));
        return method;
      };
      const save = async () => {
        fireEvent.click(screen.getByRole('button', { name: /save|update/i }));
        await waitFor(() => expect(expenseApi.updateExpense).toHaveBeenCalled());
        return expenseApi.updateExpense.mock.calls[0][1];
      };

      it('saves the same method and posted date', async () => {
        await openEdit();

        expect(await save()).toMatchObject({ payment_method_id: 6, posted_date: '2025-03-07' });
      });

      it('drops the posted date when the expense moves to a method without one', async () => {
        fireEvent.change(await openEdit(), { target: { value: '2' } });

        expect(await save()).toMatchObject({ payment_method_id: 2, posted_date: null });
      });

      it('keeps the name and posted date of a newly chosen card that is deactivated before the save', async () => {
        const cash = { id: 1, display_name: 'Cash', type: 'cash', is_active: 1 };
        getActivePaymentMethods.mockResolvedValueOnce([cash, { id: 3, display_name: 'Maple Card', type: 'credit_card', is_active: 1 }]);
        const method = await openEdit();
        fireEvent.change(method, { target: { value: '3' } });

        getActivePaymentMethods.mockResolvedValueOnce([cash]);
        getPaymentMethod.mockRejectedValue(new Error('offline'));
        act(() => { announceSync('payment_method'); });
        await waitFor(() => expect(getPaymentMethod).toHaveBeenCalledWith(3, expect.anything()));

        expect(method).toHaveDisplayValue('Maple Card');
        expect(await save()).toMatchObject({ payment_method_id: 3, posted_date: '2025-03-07' });
      });
    });
  });

  describe('Standard View (Non-Grouped)', () => {
    it('should display medical expenses list when not grouped', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockTaxDeductibleData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText(/Medical Expenses.*2 items/)).toBeInTheDocument();
      });
    });

    it('should expand medical expenses to show details', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockTaxDeductibleData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText(/Medical Expenses.*2 items/)).toBeInTheDocument();
      });

      // Click to expand
      fireEvent.click(screen.getByText(/Medical Expenses.*2 items/).closest('.tax-category-header-collapsible'));

      await waitFor(() => {
        expect(screen.getByText('City Hospital')).toBeInTheDocument();
        expect(screen.getByText('Pharmacy')).toBeInTheDocument();
      });
    });

    it('should display donations section', async () => {
      mockFetch.mockResolvedValue({
        ok: true,
        json: () => Promise.resolve(mockTaxDeductibleData)
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        expect(screen.getByText(/Donations.*1 items/)).toBeInTheDocument();
      });
    });
  });

  describe('Error Handling', () => {
    it('should handle fetch error gracefully', async () => {
      mockFetch.mockResolvedValue({
        ok: false,
        json: () => Promise.resolve({ error: 'Server error' })
      });

      render(<TaxDeductible {...defaultProps} />);

      await waitFor(() => {
        // Should show empty state on error
        expect(screen.getByText('No tax-deductible expenses found for 2025')).toBeInTheDocument();
      });
    });
  });

  describe('Editing an expense', () => {
    const stored = {
      id: 5,
      date: '2025-08-15',
      posted_date: '2025-08-18',
      place: 'Unknown Clinic',
      notes: null,
      amount: 200,
      type: 'Tax - Medical',
      method: 'Visa',
      payment_method_id: 7,
      payment_method_display_name: 'Visa',
      insurance_eligible: 1,
      claim_status: 'in_progress',
      original_cost: 260,
      people: []
    };

    const openEditForm = async (record = stored) => {
      categoriesApi.getCategories.mockResolvedValue(['Tax - Medical', 'Tax - Donation']);
      mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(mockGroupedData) });
      if (record) {
        expenseApi.getExpenseWithPeople.mockResolvedValue(record);
      } else {
        expenseApi.getExpenseWithPeople.mockRejectedValue(new Error('offline'));
      }
      render(<TaxDeductible {...defaultProps} />);
      fireEvent.click(await screen.findByLabelText('Group Medical Expenses by Person'));
      fireEvent.click(await screen.findByText(/Unassigned Medical Expenses/));
      fireEvent.click(screen.getByRole('button', { name: /Edit/ }));
      await screen.findByText('Edit Expense');
    };

    const change = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
    const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    const savedExpense = async () => {
      await waitFor(() => expect(expenseApi.updateExpense).toHaveBeenCalled());
      return expenseApi.updateExpense.mock.calls[0][1];
    };

    it('sends back the stored details the form does not show', async () => {
      await openEditForm();
      change('Notes', 'Follow-up');
      save();

      expect(await savedExpense()).toMatchObject({
        notes: 'Follow-up',
        posted_date: '2025-08-18',
        insurance_eligible: true,
        claim_status: 'in_progress',
        original_cost: 260,
        payment_method_id: 7
      });
    });

    it('moves the original cost with the amount while nothing is reimbursed', async () => {
      await openEditForm({ ...stored, original_cost: 200 });
      change('Amount *', '230');
      fireEvent.change(screen.getByLabelText('Assign to People'), { target: { value: '1' } });
      save();

      expect(await savedExpense()).toMatchObject({ amount: 230, original_cost: 230 });
      expect(expenseApi.updateExpense.mock.calls[0][2]).toEqual([{ personId: 1, amount: 230, originalAmount: 230 }]);
    });

    it('splits the original cost between people for an insured expense, allowing a $0 share', async () => {
      await openEditForm();
      await screen.findByRole('option', { name: 'Jane Smith' });
      const select = screen.getByLabelText('Assign to People');
      Array.from(select.options).forEach(option => { option.selected = !option.disabled; });
      fireEvent.change(select);
      save();

      expect(await screen.findByText('Original Cost:')).toBeInTheDocument();
      // Per person: original cost, then out-of-pocket
      const shares = screen.getAllByPlaceholderText('0.00').filter(input => input.closest('.allocation-row'));
      [60, 0, 200, 200].forEach((value, i) => fireEvent.change(shares[i], { target: { value: String(value) } }));
      fireEvent.click(screen.getByRole('button', { name: 'Save Allocation' }));
      save();

      await savedExpense();
      expect(expenseApi.updateExpense.mock.calls[0][2]).toEqual([
        { personId: 1, amount: 0, originalAmount: 60 },
        { personId: 2, amount: 200, originalAmount: 200 }
      ]);
    });

    it('drops the insurance details and original cost when the type is no longer medical', async () => {
      peopleApi.getPeople.mockResolvedValue([]);
      await openEditForm();
      change('Type *', 'Tax - Donation');
      save();

      const update = await savedExpense();
      expect(update).toMatchObject({ original_cost: null, posted_date: '2025-08-18' });
      expect(update).not.toHaveProperty('insurance_eligible');
    });

    it('drops the posted date when the payment method is no longer a credit card', async () => {
      await openEditForm();
      await screen.findByRole('option', { name: 'Debit' });
      change('Payment Method *', '2');
      save();

      expect(await savedExpense()).toMatchObject({ payment_method_id: 2, method: 'Debit', posted_date: null });
    });

    it('keeps the payment method and posted date when saved before the payment methods have loaded', async () => {
      getActivePaymentMethods.mockReturnValueOnce(new Promise(() => {}));
      await openEditForm();

      expect(screen.getByLabelText('Payment Method *')).toHaveDisplayValue('Visa');
      save();
      expect(await savedExpense()).toMatchObject({ payment_method_id: 7, posted_date: '2025-08-18' });
    });

    it('keeps the payment method and posted date of an old expense that only has a method name', async () => {
      await openEditForm({ ...stored, payment_method_id: null, payment_method_display_name: null });
      await screen.findByRole('option', { name: 'Debit' });

      expect(screen.getByLabelText('Payment Method *')).toHaveDisplayValue('Visa');
      save();
      expect(await savedExpense()).toMatchObject({ payment_method_id: null, method: 'Visa', posted_date: '2025-08-18' });
    });

    it('can go back to a saved payment method that is no longer offered', async () => {
      await openEditForm({
        ...stored, method: 'Old Card', payment_method_id: 8, payment_method_display_name: 'Old Card', payment_method_is_active: 0
      });
      getPaymentMethod.mockRejectedValue(new Error('offline'));
      await screen.findByRole('option', { name: 'Debit' });
      change('Payment Method *', '2');
      expect(screen.getByLabelText('Payment Method *')).toHaveDisplayValue('Debit');
      expect(screen.getByRole('option', { name: 'Old Card (inactive)' })).toHaveValue('8');
      change('Payment Method *', '8');

      expect(screen.getByLabelText('Payment Method *')).toHaveDisplayValue('Old Card (inactive)');
      save();
      expect(await savedExpense()).toMatchObject({ payment_method_id: 8, posted_date: '2025-08-18' });
    });

    describe('when a load or save finishes late', () => {
      const other = { ...stored, id: 4, place: 'Slow Clinic' };

      const showEditButtons = async () => {
        categoriesApi.getCategories.mockResolvedValue(['Tax - Medical', 'Tax - Donation']);
        mockFetch.mockResolvedValue({
          ok: true, json: () => Promise.resolve({
            ...mockGroupedData,
            unassignedExpenses: { total: 400, count: 2, providers: [{ providerName: 'Clinics', total: 400, expenses: [other, stored] }] }
          })
        });
        render(<TaxDeductible {...defaultProps} />);
        fireEvent.click(await screen.findByLabelText('Group Medical Expenses by Person'));
        fireEvent.click(await screen.findByText(/Unassigned Medical Expenses/));
        return screen.getAllByRole('button', { name: /Edit/ });
      };

      it('keeps the form of the expense clicked last', async () => {
        let loadOther;
        expenseApi.getExpenseWithPeople.mockImplementation((id) => (
          id === other.id ? new Promise((resolve) => { loadOther = () => resolve(other); }) : Promise.resolve(stored)
        ));
        const [editOther, editStored] = await showEditButtons();

        fireEvent.click(editOther);
        fireEvent.click(editStored);
        await screen.findByText('Edit Expense');
        await act(async () => loadOther());

        expect(screen.getByLabelText('Place')).toHaveValue('Unknown Clinic');
      });

      it('closes an open form as soon as Edit is clicked on another expense', async () => {
        expenseApi.getExpenseWithPeople.mockResolvedValueOnce(other).mockReturnValueOnce(new Promise(() => {}));
        const [editOther, editStored] = await showEditButtons();

        fireEvent.click(editOther);
        await screen.findByText('Edit Expense');
        fireEvent.click(editStored);

        expect(screen.queryByText('Edit Expense')).not.toBeInTheDocument();
      });

      it('keeps what was typed when Edit was clicked twice, and stays closed once cancelled', async () => {
        const loads = [];
        expenseApi.getExpenseWithPeople.mockImplementation(() => new Promise((resolve) => { loads.push(() => resolve(stored)); }));
        const [, editStored] = await showEditButtons();

        [1, 2, 3].forEach(() => fireEvent.click(editStored));
        await act(async () => loads[2]());
        change('Notes', 'Follow-up');
        await act(async () => loads[0]());
        expect(screen.getByLabelText('Notes')).toHaveValue('Follow-up');

        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        await act(async () => loads[1]());
        expect(screen.queryByText('Edit Expense')).not.toBeInTheDocument();
      });

      it.each([
        ['succeeds', (settle) => settle.resolve({})],
        ['fails', (settle) => settle.reject(new Error('Save failed'))]
      ])('leaves the next form alone when a cancelled form\'s save %s', async (_outcome, finish) => {
        let settle;
        expenseApi.updateExpense.mockReturnValueOnce(new Promise((resolve, reject) => { settle = { resolve, reject }; }));
        expenseApi.getExpenseWithPeople.mockImplementation((id) => Promise.resolve(id === other.id ? other : stored));
        const [editOther, editStored] = await showEditButtons();

        fireEvent.click(editOther);
        await screen.findByText('Edit Expense');
        await screen.findByRole('option', { name: 'Tax - Donation' });
        save();
        await savedExpense();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        fireEvent.click(editStored);
        await screen.findByText('Edit Expense');
        change('Notes', 'Follow-up');
        await act(async () => finish(settle));

        await waitFor(() => expect(screen.getByRole('button', { name: 'Save Changes' })).toBeEnabled());
        expect(screen.getByLabelText('Notes')).toHaveValue('Follow-up');
        expect(screen.queryByText('Save failed')).not.toBeInTheDocument();
      });
    });

    it.each([
      ['Amount *', '300', /original cost of \$260\.00/],
      ['Date *', '2025-08-20', /posted on 2025-08-18/]
    ])('explains why a %s change that contradicts a hidden value is not saved', async (label, value, message) => {
      await openEditForm();
      change(label, value);
      save();

      expect(screen.getByText(message)).toBeInTheDocument();
      expect(expenseApi.updateExpense).not.toHaveBeenCalled();
    });

    it('does not allow saving when the stored expense could not be loaded', async () => {
      await openEditForm(null);

      expect(screen.getByText(/Could not load this expense/)).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save Changes' })).toBeDisabled();
    });
  });
});
