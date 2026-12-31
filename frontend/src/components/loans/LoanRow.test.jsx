import React from 'react';
import { render, screen } from '@testing-library/react';
import LoanRow from './LoanRow';

describe('LoanRow', () => {
  it('uses exact mortgage equity when the displayed balance is rounded', () => {
    render(
      <LoanRow
        loan={{
          id: 1,
          name: 'Synthetic mortgage',
          loan_type: 'mortgage',
          currentBalance: 89.88,
          currentRate: 0,
          estimated_property_value: 150,
          currentEquity: { equityAmount: 60.13, equityPercentage: 40.083333333333336 }
        }}
      />
    );

    expect(screen.getByText(/Equity \$60\.13 \(40%\)/)).toBeInTheDocument();
  });
});
