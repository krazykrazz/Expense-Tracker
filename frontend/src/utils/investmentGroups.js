/** Investment types in the order the Financial page lists them. */
export const INVESTMENT_TYPES = ['RRSP', 'TFSA', 'RESP'];

// An RESP is money set aside for the children, so it is not part of net worth (same list as the backend's
// EXCLUDED_FROM_NET_WORTH in investmentService.js)
const EXCLUDED_FROM_NET_WORTH = ['RESP'];

export const countsTowardNetWorth = (type) => !EXCLUDED_FROM_NET_WORTH.includes(type);

/** The sum of the current values of the investments that count toward net worth. */
export const netWorthInvestmentTotal = (investments) => (investments || [])
  .filter(investment => countsTowardNetWorth(investment.type))
  .reduce((sum, investment) => sum + (investment.currentValue || 0), 0);

/**
 * Groups investments by type for the Financial page: only types that have an investment, in INVESTMENT_TYPES order,
 * each with its investments in the given order and the sum of their current values.
 * @param {Array<{type: string, currentValue?: number}>} investments
 * @returns {Array<{type: string, items: Array<object>, total: number}>}
 */
export function groupInvestmentsByType(investments) {
  return INVESTMENT_TYPES
    .map(type => {
      const items = investments.filter(investment => investment.type === type);
      const total = items.reduce((sum, investment) => sum + (investment.currentValue || 0), 0);
      return { type, items, total };
    })
    .filter(group => group.items.length > 0);
}
