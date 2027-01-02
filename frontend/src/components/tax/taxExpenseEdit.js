/**
 * `PUT /expenses/:id` replaces the whole expense, and the Income Tax edit form shows only some of it. These helpers
 * carry the rest over from the stored record.
 */

const MEDICAL = 'Tax - Medical';
const toCents = (value) => Math.round(Number(value) * 100);

export const storedMethodName = (stored) => stored.payment_method_display_name || stored.method || '';

export const toEditFormData = (stored) => ({
  date: stored.date.split('T')[0],
  place: stored.place || '',
  notes: stored.notes || '',
  amount: String(stored.amount),
  type: stored.type,
  newMethod: null
});

const originalCostFor = (stored, form) => {
  // The main expense form drops the original cost when an expense stops being medical
  if (stored.type === MEDICAL && form.type !== MEDICAL) return null;
  if (stored.original_cost === null || stored.original_cost === undefined) return null;
  // Nothing reimbursed yet: the original cost is only a copy of the amount, so it follows a correction
  const nothingReimbursed = toCents(stored.original_cost) === toCents(stored.amount);
  return nothingReimbursed ? parseFloat(form.amount) : stored.original_cost;
};

/**
 * @param {object} stored - the expense as loaded from the server
 * @param {object} form - the edit form's values
 * @param {{id: number, display_name: string, type: string}|null} newMethod - the method it moves to; null if unchanged
 */
export const buildExpenseUpdate = (stored, form, newMethod) => {
  const isMedical = form.type === MEDICAL;
  const insured = isMedical && Boolean(stored.insurance_eligible);
  const canHavePostedDate = !newMethod || newMethod.type === 'credit_card';

  return {
    date: form.date,
    place: form.place,
    notes: form.notes,
    amount: parseFloat(form.amount),
    type: form.type,
    payment_method_id: newMethod ? newMethod.id : stored.payment_method_id,
    // Expenses from before methods had ids only carry a name
    method: newMethod ? newMethod.display_name : storedMethodName(stored),
    posted_date: (canHavePostedDate && stored.posted_date) || null,
    original_cost: originalCostFor(stored, form),
    ...(isMedical && {
      insurance_eligible: insured,
      claim_status: insured ? stored.claim_status : null
    })
  };
};

/** Why a change can't be saved here: it contradicts a value this form doesn't show. */
export const findHiddenValueConflict = (update) => {
  if (update.posted_date && update.date > update.posted_date) {
    return `This expense posted on ${update.posted_date}, before the new date. Edit it from the expense list to change both.`;
  }
  if (update.original_cost !== null && toCents(update.amount) > toCents(update.original_cost)) {
    return `The amount can't be more than the original cost of $${Number(update.original_cost).toFixed(2)}. Edit it from the expense list to change both.`;
  }
  return null;
};
