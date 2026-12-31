const { isFiniteMoneyAmount, sumMoneyExact } = require('../utils/money');

// A valid payment covered by every anchor cannot change the balance. Anything malformed must still reach the
// invalid-history checks, and a missing anchor covers nothing.
const settledPaymentSql = (payment, anchors) => `COALESCE(
                typeof(${payment}.amount) IN ('integer', 'real')
                AND ABS(${payment}.amount) <= 1.7976931348623157e308
                AND ${payment}.payment_date GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'
                ${anchors.map(anchor => `AND ${anchor}.year IS NOT NULL
                AND ${payment}.payment_date <= printf('%d-%02d-31', ${anchor}.year, ${anchor}.month)`).join('\n                ')},
              0)`;

/**
 * SQL for one loan's payments as "count,date:amount,...", for a query that has the loan as `l`.
 * Binds the last payment date to include.
 */
const paymentRecordsSql = (anchors) => `(
            SELECT COUNT(*) || ',' || GROUP_CONCAT(lp.payment_date || ':' ||
              CASE WHEN typeof(lp.amount) IN ('integer', 'real')
                THEN printf('%!.17g', lp.amount) ELSE 'INVALID' END, ',')
            FROM loan_payments lp
            WHERE lp.loan_id = l.id
              AND lp.payment_date <= ?
              AND NOT ${settledPaymentSql('lp', anchors)}
          )`;

const snapshotCoverageEnd = (year, month) => `${year}-${String(month).padStart(2, '0')}-31`;

/** Read the text built by paymentRecordsSql, keeping only the payments after the anchor month. */
const parsePaymentRecords = (text, { anchorYear, anchorMonth, latestManualIndex, cutoffDate = null }) => {
  const [paymentCount, ...records] = text.split(',');
  const anchorDate = anchorYear == null ? null : snapshotCoverageEnd(anchorYear, anchorMonth);
  const manualAnchorDate = latestManualIndex == null
    ? null
    : snapshotCoverageEnd(Math.floor(latestManualIndex / 12), (latestManualIndex % 12) + 1);
  const amounts = [];
  const monthlyAmounts = new Map();
  let hasInvalidAmount = records.length !== Number(paymentCount);
  let hasInvalidSinceManualAnchor = hasInvalidAmount;

  for (const record of records) {
    const separator = record.indexOf(':');
    if (separator < 0) {
      hasInvalidAmount = true;
      hasInvalidSinceManualAnchor = true;
      break;
    }
    const recordDate = record.slice(0, separator);
    if (cutoffDate && recordDate > cutoffDate) continue;
    const amountText = record.slice(separator + 1);
    const isValid = isFiniteMoneyAmount(amountText);
    if (!isValid && (!manualAnchorDate || recordDate > manualAnchorDate)) hasInvalidSinceManualAnchor = true;
    if (anchorDate && recordDate <= anchorDate) continue;
    if (!isValid) {
      hasInvalidAmount = true;
      continue;
    }
    const amount = String(Number(amountText));
    amounts.push(amount);
    const paymentMonth = recordDate.slice(0, 7);
    if (!monthlyAmounts.has(paymentMonth)) monthlyAmounts.set(paymentMonth, []);
    monthlyAmounts.get(paymentMonth).push(amount);
  }

  return {
    hasInvalidAmount,
    hasInvalidSinceManualAnchor,
    amounts,
    payments: [...monthlyAmounts].map(([paymentMonth, monthAmounts]) => ({
      amount: sumMoneyExact(monthAmounts),
      payment_date: `${paymentMonth}-01`
    }))
  };
};

module.exports = { parsePaymentRecords, paymentRecordsSql };
