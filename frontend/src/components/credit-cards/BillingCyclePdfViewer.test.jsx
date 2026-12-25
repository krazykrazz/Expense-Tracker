import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import BillingCyclePdfViewer from './BillingCyclePdfViewer';
import { fetchBillingCyclePdf } from '../../services/creditCardApi';

vi.mock('../../services/creditCardApi', () => ({ fetchBillingCyclePdf: vi.fn() }));

const cycle = { id: 7, cycle_start_date: '2026-10-16', cycle_end_date: '2026-11-15' };
const show = () =>
  render(<BillingCyclePdfViewer paymentMethodId={3} cycle={cycle} onClose={() => {}} />);

describe('BillingCyclePdfViewer', () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:statement');
    URL.revokeObjectURL = vi.fn();
  });
  afterEach(() => {
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('shows and offers the downloaded PDF, and releases it when closed', async () => {
    fetchBillingCyclePdf.mockResolvedValue(new Blob(['%PDF']));
    const { unmount } = show();

    expect(await screen.findByTitle('Statement PDF')).toHaveAttribute('src', 'blob:statement');
    expect(fetchBillingCyclePdf).toHaveBeenCalledWith(3, 7);
    expect(screen.getByRole('link', { name: /Download/ })).toHaveAttribute(
      'download',
      'statement-2026-11-15.pdf'
    );

    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:statement');
  });

  it('says why the PDF could not be loaded', async () => {
    fetchBillingCyclePdf.mockRejectedValue(new Error('PDF file not found'));
    show();

    expect(await screen.findByRole('alert')).toHaveTextContent('PDF file not found');
    expect(screen.queryByRole('link', { name: /Download/ })).not.toBeInTheDocument();
  });
});
