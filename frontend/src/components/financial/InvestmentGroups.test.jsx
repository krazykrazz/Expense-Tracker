import { describe, it, expect, vi } from 'vitest';
import { render, screen, within, fireEvent } from '@testing-library/react';
import InvestmentGroups from './InvestmentGroups';
import { groupInvestmentsByType, netWorthInvestmentTotal } from '../../utils/investmentGroups';

const investments = [
  { id: 1, name: 'Spousal RRSP', type: 'RRSP', currentValue: 92280.32 },
  { id: 2, name: 'Melissa TFSA', type: 'TFSA', currentValue: 30000 },
  { id: 3, name: 'Kevin RRSP', type: 'RRSP', currentValue: 40235.89 },
  { id: 4, name: 'Kids RESP', type: 'RESP', currentValue: 8117.07 }
];

const renderGroups = (list = investments, props = {}) => render(
  <InvestmentGroups
    investments={list}
    renderRow={(investment) => <div key={investment.id} data-testid={`row-${investment.id}`}>{investment.name}</div>}
    onAdd={vi.fn()}
    {...props}
  />
);

describe('groupInvestmentsByType', () => {
  it('orders groups RRSP, TFSA, RESP, keeps list order inside a group and sums current values', () => {
    const groups = groupInvestmentsByType(investments);

    expect(groups.map(g => g.type)).toEqual(['RRSP', 'TFSA', 'RESP']);
    expect(groups[0].items.map(i => i.id)).toEqual([1, 3]);
    expect(groups[0].total).toBeCloseTo(132516.21, 2);
  });

  it('leaves out types with no investment and treats a missing value as zero', () => {
    const groups = groupInvestmentsByType([{ id: 1, name: 'New', type: 'RESP' }]);

    expect(groups).toEqual([{ type: 'RESP', items: [{ id: 1, name: 'New', type: 'RESP' }], total: 0 }]);
  });
});

describe('netWorthInvestmentTotal', () => {
  it('sums every investment except an RESP, and is zero for no list', () => {
    expect(netWorthInvestmentTotal(investments)).toBeCloseTo(162516.21, 2);
    expect(netWorthInvestmentTotal(null)).toBe(0);
  });
});

describe('InvestmentGroups', () => {
  it('shows the total with each type, and each type with its subtotal and rows', () => {
    renderGroups();

    expect(within(screen.getByTestId('investment-summary')).getByText('Total (RESPs not included)')).toBeInTheDocument();
    expect(within(screen.getByTestId('investment-summary')).getByText('$162,516.21')).toBeInTheDocument();
    expect(within(screen.getByTestId('investment-summary-RESP')).getByText('$8,117.07')).toBeInTheDocument();
    const rrsp = screen.getByTestId('investment-group-RRSP');
    expect(within(rrsp).getByText('$132,516.21')).toBeInTheDocument();
    expect(within(rrsp).getAllByTestId(/^row-/).map(row => row.textContent)).toEqual(['Spousal RRSP', 'Kevin RRSP']);
    const resp = screen.getByTestId('investment-group-RESP');
    expect(within(resp).getByTestId('row-4')).toBeInTheDocument();
    expect(within(resp).getByText('Not in net worth')).toBeInTheDocument();
    expect(within(rrsp).queryByText('Not in net worth')).not.toBeInTheDocument();
  });

  it('counts every type in the total when there is no RESP', () => {
    renderGroups(investments.filter(i => i.type !== 'RESP'));

    expect(screen.getByText('Total investments')).toBeInTheDocument();
    expect(screen.getByText('$162,516.21')).toBeInTheDocument();
  });

  it('shows no heading for a type without investments', () => {
    renderGroups(investments.filter(i => i.type !== 'RESP'));

    expect(screen.queryByTestId('investment-group-RESP')).not.toBeInTheDocument();
    expect(screen.queryByTestId('investment-summary-RESP')).not.toBeInTheDocument();
  });

  it('adds an investment of the group\'s type, and disables Add while a form is open', () => {
    const onAdd = vi.fn();
    const { rerender } = renderGroups(investments, { onAdd });

    fireEvent.click(screen.getByRole('button', { name: '+ Add RESP' }));
    expect(onAdd).toHaveBeenCalledWith('RESP');

    rerender(
      <InvestmentGroups investments={investments} renderRow={() => null} onAdd={onAdd} addDisabled />
    );
    expect(screen.getByRole('button', { name: '+ Add RESP' })).toBeDisabled();
  });
});
