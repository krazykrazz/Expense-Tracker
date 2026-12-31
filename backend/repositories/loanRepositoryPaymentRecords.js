const { isFiniteMoneyAmount, sumMoneyExact } = require('../utils/money');

const PAYMENT_DATE_GLOB = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]';
const PAYMENT_MONTH_GLOB = '[0-9][0-9][0-9][0-9]-[0-9][0-9]-*';
const PAYMENT_MONTH = /^\d{4}-\d{2}-/;

// A valid payment covered by every anchor cannot change the balance. Anything malformed must still reach the
// invalid-history checks, and a missing anchor covers nothing.
const settledPaymentSql = (payment, anchors) => `COALESCE(
                typeof(${payment}.amount) IN ('integer', 'real')
                AND ABS(${payment}.amount) <= 1.7976931348623157e308
                AND ${payment}.payment_date GLOB '${PAYMENT_DATE_GLOB}'
                ${anchors.map(anchor => `AND ${anchor}.year IS NOT NULL
                AND ${payment}.payment_date <= printf('%d-%02d-31', ${anchor}.year, ${anchor}.month)`).join('\n                ')},
              0)`;

/**
 * SQL for one loan's payments as "count,date:amount,...", for a query that has the loan as `l`.
 * Binds a date in the last month to include. A payment date that doesn't start with a year and month can't be
 * placed after it, so it is always included, as the loan detail view does.
 */
const paymentRecordsSql = (anchors) => `(
            SELECT COUNT(*) || ',' || GROUP_CONCAT(lp.payment_date || ':' ||
              CASE WHEN typeof(lp.amount) IN ('integer', 'real')
                THEN printf('%!.17g', lp.amount) ELSE 'INVALID' END, ',')
            FROM loan_payments lp
            WHERE lp.loan_id = l.id
              AND (SUBSTR(lp.payment_date, 1, 7) <= SUBSTR(?, 1, 7)
                OR lp.payment_date NOT GLOB '${PAYMENT_MONTH_GLOB}')
              AND NOT ${settledPaymentSql('lp', anchors)}
          )`;

/** Last date text a month can hold: day 31 also covers stored dates such as 30 February. */
const monthEndBound = (year, month) => `${year}-${String(month).padStart(2, '0')}-31`;

/** Read the text built by paymentRecordsSql, keeping only the payments after the anchor month. */
const parsePaymentRecords = (text, { anchorYear, anchorMonth, latestManualIndex, cutoffDate = null }) => {
  const [paymentCount, ...records] = text.split(',');
  const anchorDate = anchorYear == null ? null : monthEndBound(anchorYear, anchorMonth);
  const manualAnchorDate = latestManualIndex == null
    ? null
    : monthEndBound(Math.floor(latestManualIndex / 12), (latestManualIndex % 12) + 1);
  const amounts = [];
  const monthlyAmounts = new Map();
  let hasInvalidAmount = records.length !== Number(paymentCount);
  let hasInvalidSinceManualAnchor = hasInvalidAmount;

  for (const record of records) {
    // The last colon: a stored date can include a time
    const separator = record.lastIndexOf(':');
    if (separator < 0) {
      hasInvalidAmount = true;
      hasInvalidSinceManualAnchor = true;
      break;
    }
    const recordDate = record.slice(0, separator);
    if (cutoffDate && recordDate.slice(0, 7) > cutoffDate.slice(0, 7) && PAYMENT_MONTH.test(recordDate)) continue;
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

module.exports = { monthEndBound, parsePaymentRecords, paymentRecordsSql };
