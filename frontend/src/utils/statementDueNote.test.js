// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { statementDueNote } from './statementDueNote';

// The statement closed 2026-12-13, so the current cycle opened 2026-12-14; CIBC's payment is due on the 3rd
const open = { statementAmount: 5260.23, remaining: 5260.23, cycleStartDate: '2026-12-14', paymentDueDay: 3 };

describe('statementDueNote', () => {
  it('says when an unpaid statement is due: the due day of the month after it closed', () => {
    expect(statementDueNote(open, '2026-12-20')).toEqual({
      paid: false, remaining: 5260.23, partial: false, dueDate: '2027-01-03', overdue: false
    });
  });

  it('is overdue once the due date has passed, but not on it', () => {
    expect(statementDueNote(open, '2027-01-03').overdue).toBe(false);
    expect(statementDueNote(open, '2027-01-04').overdue).toBe(true);
  });

  it('flags a partly paid statement and carries what is left', () => {
    expect(statementDueNote({ ...open, remaining: 1260.23 }, '2026-12-20')).toMatchObject({ paid: false, partial: true, remaining: 1260.23 });
  });

  it('says paid once nothing is left on it', () => {
    expect(statementDueNote({ ...open, remaining: 0 })).toEqual({ paid: true });
  });

  it('clamps the due day to the last day of a short month and rolls over the year', () => {
    // Closed 2026-01-31, so the cycle opened 02-01: a due day of 31 lands on 02-28
    expect(statementDueNote({ ...open, cycleStartDate: '2026-02-01', paymentDueDay: 31 }, '2026-02-10').dueDate).toBe('2026-02-28');
    // Closed 2026-12-31, so the cycle opened 2027-01-01: the payment is due early in the new year
    expect(statementDueNote({ ...open, cycleStartDate: '2027-01-01', paymentDueDay: 5 }, '2027-01-05').dueDate).toBe('2027-01-05');
  });

  it('has no due date without a payment due day or a cycle', () => {
    expect(statementDueNote({ ...open, paymentDueDay: null }, '2026-12-20')).toMatchObject({ paid: false, dueDate: null, overdue: false });
    expect(statementDueNote({ ...open, cycleStartDate: undefined }, '2026-12-20').dueDate).toBeNull();
  });

  it('says nothing without a statement amount or without knowing what is unpaid', () => {
    expect(statementDueNote({ ...open, statementAmount: null })).toBeNull();
    expect(statementDueNote({ ...open, statementAmount: 0 })).toBeNull();
    expect(statementDueNote({ ...open, remaining: null })).toBeNull();
    expect(statementDueNote({ ...open, remaining: undefined })).toBeNull();
  });
});
