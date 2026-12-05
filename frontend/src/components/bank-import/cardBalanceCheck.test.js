import { describe, it, expect } from 'vitest';
import { bankLagNote, describeCause, inboxViewFor, balanceNeedsAttention, describeDifferenceShort } from './cardBalanceCheck';

describe('balanceNeedsAttention', () => {
  const TODAY = '2026-12-04';
  const check = (extra) => ({ status: 'differs', difference: -140.03, unexplained: 0, causes: [], ...extra });

  it('is false when the card matches the bank, or there is no check', () => {
    expect(balanceNeedsAttention(undefined, TODAY)).toBe(false);
    expect(balanceNeedsAttention(check({ status: 'match', difference: 0 }), TODAY)).toBe(false);
    expect(balanceNeedsAttention(check({ status: 'unknown' }), TODAY)).toBe(false);
  });

  it('is false for a gap fully explained by what is normal: pending, a bank file, a fixed expense, or credit', () => {
    for (const type of ['settling', 'likely_pending', 'from_file', 'fixed_expense', 'credit_balance']) {
      expect(balanceNeedsAttention(check({ causes: [{ type, date: '2026-11-01', amount: 20 }] }), TODAY)).toBe(false);
    }
  });

  it('is false for an entry in the tracker the bank has not posted yet, within 3 days (the production Amazon.ca case)', () => {
    expect(balanceNeedsAttention(check({ causes: [{ type: 'tracker_only', kind: 'expense', date: '2026-12-04', amount: 140.03 }] }), TODAY)).toBe(false);
    expect(balanceNeedsAttention(check({ causes: [{ type: 'tracker_only', kind: 'expense', date: '2026-12-01', amount: 20 }] }), TODAY)).toBe(false);
  });

  it('is true for an entry still missing at the bank after 3 days', () => {
    expect(balanceNeedsAttention(check({ causes: [{ type: 'tracker_only', kind: 'expense', date: '2026-11-30', amount: 20 }] }), TODAY)).toBe(true);
    expect(balanceNeedsAttention(check({ causes: [{ type: 'tracker_only', kind: 'expense', amount: 20 }] }), TODAY)).toBe(true);
  });

  it('is true when part of the difference is unexplained (the production WS VISA case), even with normal causes', () => {
    expect(balanceNeedsAttention(check({ difference: -416.05, unexplained: -416.05 }), TODAY)).toBe(true);
    expect(balanceNeedsAttention(check({ unexplained: -5, causes: [{ type: 'settling', amount: 20 }] }), TODAY)).toBe(true);
  });

  it('is true for a charge at the bank that is not in the tracker, unless it is still pending, and for a cancelled one', () => {
    expect(balanceNeedsAttention(check({ causes: [{ type: 'bank_only', amount: 30, date: '2026-12-02', pending: false }] }), TODAY)).toBe(true);
    expect(balanceNeedsAttention(check({ causes: [{ type: 'bank_only', amount: 30, date: '2026-12-04', pending: true }] }), TODAY)).toBe(false);
    expect(balanceNeedsAttention(check({ causes: [{ type: 'cancelled', amount: 30, date: '2026-12-02' }] }), TODAY)).toBe(true);
  });

  it('is true when any one cause needs attention among normal ones', () => {
    expect(balanceNeedsAttention(check({ causes: [
      { type: 'settling', amount: 10 },
      { type: 'bank_only', amount: 30, pending: false }
    ] }), TODAY)).toBe(true);
  });
});

describe('describeDifferenceShort', () => {
  it('says which way and by how much, and nothing when it matches', () => {
    expect(describeDifferenceShort(-12.17)).toBe('Tracker $12.17 higher than bank');
    expect(describeDifferenceShort(50)).toBe('Tracker $50.00 lower than bank');
    expect(describeDifferenceShort(0)).toBeNull();
    expect(describeDifferenceShort(null)).toBeNull();
  });
});

describe('cardBalanceCheck describeCause', () => {
  it('explains a transaction that is only in a bank file', () => {
    expect(describeCause({ type: 'from_file', name: 'Food Basics', amount: 44.57, date: '2026-11-03' }))
      .toBe("From a bank file, not in the bank's balance yet (Plaid hasn't sent it): Food Basics $44.57 (2026-11-03)");
  });

  it('explains a recent charge that is probably still pending at a bank that does not report pending', () => {
    expect(describeCause({ type: 'likely_pending', name: 'Canadian Tire', amount: 30.5, date: '2026-11-10' }))
      .toBe("Probably still pending at the bank, which leaves pending charges out of its balance (it doesn't tell Plaid which are pending): Canadian Tire $30.50 (2026-11-10)");
  });

  it('explains a pending charge on a bank that leaves pending out', () => {
    expect(describeCause({ type: 'settling', name: 'Sobeys', amount: 12.41, date: '2026-11-05' }))
      .toBe('Still pending at the bank, which leaves pending charges out of its balance: Sobeys $12.41 (2026-11-05)');
  });

  it('says the bank\'s balance is older than when it was received (WS VISA, Nov 11: fetched 3:51 PM, received 8:45 PM)', () => {
    const tire = { type: 'likely_pending', name: 'Canadian Tire', amount: 30.5, date: '2026-11-10' };
    const stale = { bank: { asOf: '2026-11-11T20:51:15Z', receivedAt: '2026-11-12T01:45:00Z' } };
    const fresh = { bank: { asOf: '2026-11-12T01:30:00Z', receivedAt: '2026-11-12T01:45:00Z' } };

    expect(describeCause(tire, stale)).toMatch(/\(the bank's balance is from .+; it may have settled since\)$/);
    expect(describeCause(tire, fresh)).not.toMatch(/may have settled since/);
    expect(describeCause({ type: 'bank_only', name: 'X', amount: 5, date: '2026-11-10' }, stale)).not.toMatch(/may have settled since/);
    expect(bankLagNote({ bank: { asOf: null, receivedAt: null } })).toBeNull();
  });
});

describe('cardBalanceCheck inboxViewFor', () => {
  it('opens To review when a cause is there, else Not expenses, else Ignored', () => {
    const notExpense = { type: 'bank_only', inboxStatus: 'new', inboxBucket: 'not_expense' };
    const ignored = { type: 'bank_only', inboxStatus: 'ignored', inboxBucket: 'spending' };
    expect(inboxViewFor([ignored, notExpense, { type: 'bank_only', inboxStatus: 'new', inboxBucket: 'spending' }])).toBe('spending');
    expect(inboxViewFor([ignored, { type: 'cancelled' }])).toBe('spending');
    expect(inboxViewFor([ignored, notExpense, { type: 'tracker_only' }])).toBe('not_expense');
    expect(inboxViewFor([ignored])).toBe('ignored');
    expect(inboxViewFor([{ type: 'bank_only', status: 'new', bucket: 'not_expense' }])).toBe('not_expense');
  });
});
