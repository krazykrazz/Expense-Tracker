import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import BankLinkedBadge from './BankLinkedBadge';
import { connectionProblem } from './bankBalanceUtils';

const account = (extra = {}) => ({ institutionName: 'Wealthsimple', accountName: 'RRSP', mask: '5070', bankStatus: 'ok', ...extra });

describe('connectionProblem', () => {
  it('is the worst problem across the accounts, or null for a healthy connection', () => {
    expect(connectionProblem([account()])).toBeNull();
    expect(connectionProblem([account({ bankStatus: undefined })])).toBeNull();
    expect(connectionProblem([account({ bankStatus: 'stale' })])).toBe('plaid');
    expect(connectionProblem([account({ bankStatus: 'stale' }), account({ bankStatus: 'error' })])).toBe('error');
    expect(connectionProblem([account({ bankStatus: 'error' }), account({ bankStatus: 'needs_login' })])).toBe('login');
    expect(connectionProblem([account({ bankStatus: 'gone' })])).toBe('login');
    expect(connectionProblem([])).toBeNull();
    expect(connectionProblem(undefined)).toBeNull();
  });
});

describe('BankLinkedBadge', () => {
  it('is the green "linked" icon by default, even when the connection has a problem (other screens rely on that)', () => {
    render(<BankLinkedBadge accounts={[account({ bankStatus: 'needs_login' })]} name="RRSP" />);
    const badge = screen.getByTestId('bank-linked-badge');
    expect(badge).toHaveClass('confirmed');
    expect(badge).not.toHaveClass('differs');
    expect(badge.getAttribute('title')).not.toMatch(/log in again/);
  });

  it('renders nothing for an unlinked row', () => {
    const { container } = render(<BankLinkedBadge accounts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  describe('attentionOnly', () => {
    it('renders nothing while the connection is fine (an icon on every linked row says nothing)', () => {
      const { container } = render(<BankLinkedBadge accounts={[account()]} name="RRSP" attentionOnly />);
      expect(container).toBeEmptyDOMElement();
    });

    it('shows an amber icon that says what is wrong when the connection has a problem', () => {
      render(<BankLinkedBadge accounts={[account({ bankStatus: 'needs_login' })]} name="RRSP" balanceOnly attentionOnly />);
      const badge = screen.getByTestId('bank-linked-badge');
      expect(badge).toHaveClass('differs');
      expect(badge).not.toHaveClass('confirmed');
      expect(badge.getAttribute('title')).toContain('Wealthsimple · RRSP ••5070');
      expect(badge.getAttribute('title')).toContain('log in again');
      expect(badge).toHaveAccessibleName(/RRSP linked to bank: Wealthsimple · RRSP ••5070\. The bank needs you to log in again/);
    });

    it('also flags a bank Plaid has had nothing new from', () => {
      render(<BankLinkedBadge accounts={[account({ bankStatus: 'stale' })]} attentionOnly />);
      expect(screen.getByTestId('bank-linked-badge').getAttribute('title')).toMatch(/hasn't had new data/);
    });
  });
});
