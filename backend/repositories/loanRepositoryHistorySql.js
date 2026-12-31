const validExactBalanceSql = (value) => `
  CASE
    WHEN json_valid(TRIM(${value}))
    THEN json_type(TRIM(${value})) IN ('integer', 'real')
      AND ABS(CAST(${value} AS REAL)) <= 1.7976931348623157e308
    ELSE 0
  END
`;

const validRateSql = (rate) =>
  `(typeof(${rate}) IN ('integer', 'real') AND ABS(${rate}) <= 1.7976931348623157e308)`;

/** NULL when there is no rate, so the next source can be tried. */
const recordedRateValiditySql = (rate) => `CASE WHEN ${rate} IS NOT NULL THEN ${validRateSql(rate)} END`;

const monthIndexSql = (row) => `(${row}.year * 12 + ${row}.month - 1)`;
const startIndexSql = `(CAST(SUBSTR(l.start_date, 1, 4) AS INTEGER) * 12 +
                  CAST(SUBSTR(l.start_date, 6, 2) AS INTEGER) - 1)`;

/**
 * Whether a mortgage has a stored balance or rate that makes its balance unknown since its latest valid manual
 * snapshot. Follows the same rules as monthsWithoutUsableRate in services/mortgageHistory.js: a manual rate first
 * matters in the next month, unless that month records its own; without a manual snapshot, the start month uses
 * the rate stored by then, once the loan has started. Binds the target month index three times.
 */
const invalidMortgageSnapshotSql = `
          CASE WHEN l.loan_type = 'mortgage' AND ((
            latest_manual.id IS NULL AND ${startIndexSql} <= ? AND COALESCE((
              SELECT ${recordedRateValiditySql('opening.rate')}
              FROM loan_balances opening
              WHERE opening.loan_id = l.id AND ${monthIndexSql('opening')} <= ${startIndexSql}
              ORDER BY opening.year DESC, opening.month DESC
              LIMIT 1
            ), ${recordedRateValiditySql('l.fixed_interest_rate')}, 1) = 0
          ) OR (
            ${recordedRateValiditySql('latest_manual.rate')} = 0
              AND ${monthIndexSql('latest_manual')} < ?
              AND NOT EXISTS (
                SELECT 1 FROM loan_balances next_month
                WHERE next_month.loan_id = l.id
                  AND ${monthIndexSql('next_month')} = ${monthIndexSql('latest_manual')} + 1
                  AND ${validRateSql('next_month.rate')}
              )
          ) OR EXISTS (
            SELECT 1
            FROM loan_balances invalid_snapshot
            WHERE invalid_snapshot.loan_id = l.id
              AND (invalid_snapshot.source != 'auto' OR latest_manual.id IS NOT NULL OR
                ${monthIndexSql('invalid_snapshot')} >= ${startIndexSql})
              AND ${monthIndexSql('invalid_snapshot')} > COALESCE(${monthIndexSql('latest_manual')}, -2147483648)
              AND ${monthIndexSql('invalid_snapshot')} <= ?
              AND (
                ${recordedRateValiditySql('invalid_snapshot.rate')} = 0
                OR (invalid_snapshot.exact_remaining_balance IS NULL AND
                  (invalid_snapshot.remaining_balance IS NULL OR
                    typeof(invalid_snapshot.remaining_balance) NOT IN ('integer', 'real') OR
                    ABS(invalid_snapshot.remaining_balance) > 1.7976931348623157e308))
                OR (invalid_snapshot.exact_remaining_balance IS NOT NULL AND
                        NOT (${validExactBalanceSql('invalid_snapshot.exact_remaining_balance')}))
              )
          )) THEN 1 ELSE 0 END AS hasInvalidMortgageSnapshot
`;

const latestValidManualJoinSql = `
        LEFT JOIN loan_balances latest_manual ON latest_manual.id = (
          SELECT candidate.id
          FROM loan_balances candidate
          WHERE candidate.loan_id = l.id
            AND candidate.source = 'manual'
            AND (candidate.year < ? OR (candidate.year = ? AND candidate.month <= ?))
            AND (
              (candidate.exact_remaining_balance IS NULL AND
                candidate.remaining_balance IS NOT NULL AND
                typeof(candidate.remaining_balance) IN ('integer', 'real') AND
                ABS(candidate.remaining_balance) <= 1.7976931348623157e308)
              OR (candidate.exact_remaining_balance IS NOT NULL AND
                ${validExactBalanceSql('candidate.exact_remaining_balance')})
            )
          ORDER BY candidate.year DESC, candidate.month DESC
          LIMIT 1
        )
`;

module.exports = {
  invalidMortgageSnapshotSql,
  latestValidManualJoinSql,
  validExactBalanceSql
};
