import { describe, it, expect, vi, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import { render } from '../../test-utils/queryWrapper';
import { connectDataSync } from '../../test-utils/dataSync';
import CreditCardDetailView from './CreditCardDetailView';
import { getCreditCardDetail } from '../../services/creditCardApi';

vi.mock('../../services/creditCardApi', () => ({ getCreditCardDetail: vi.fn() }));

const detail = (name, errors = []) => ({
  cardDetails: { id: 1, display_name: name, full_name: name, type: 'credit_card', current_balance: 500, is_active: 1 },
  payments: [],
  billingCycles: [],
  errors
});

describe('CreditCardDetailView live refresh', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('keeps what is on screen when a background reload only partly succeeds', async () => {
    getCreditCardDetail.mockResolvedValue(detail('Sample Card'));
    const remoteChange = connectDataSync();
    render(<CreditCardDetailView paymentMethodId={1} isOpen onClose={vi.fn()} />);
    await screen.findAllByText(/Sample Card/);

    getCreditCardDetail.mockResolvedValue(detail('Partial Card', ['payments']));
    await remoteChange('expense');
    await waitFor(() => expect(getCreditCardDetail).toHaveBeenCalledTimes(2));
    expect(screen.queryByText(/Partial Card/)).not.toBeInTheDocument();

    // A bank import changes the card too, and a complete answer is shown
    getCreditCardDetail.mockResolvedValue(detail('Fresh Card'));
    await remoteChange('plaid_transaction');
    expect((await screen.findAllByText(/Fresh Card/)).length).toBeGreaterThan(0);
  });
});
