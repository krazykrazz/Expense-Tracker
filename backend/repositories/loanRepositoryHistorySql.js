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

/**
 * Whether a mortgage has a stored balance or rate that makes its balance unknown since its latest valid manual
 * snapshot. That snapshot's own rate only matters to the months after it, and the loan's fixed rate only when
 * there is no such snapshot. Binds the target month index twice.
 */
const invalidMortgageSnapshotSql = `
          CASE WHEN l.loan_type = 'mortgage' AND ((
            latest_manual.id IS NULL AND l.fixed_interest_rate IS NOT NULL
              AND NOT ${validRateSql('l.fixed_interest_rate')}
          ) OR (
            latest_manual.id IS NOT NULL
              AND NOT ${validRateSql('latest_manual.rate')}
              AND latest_manual.year * 12 + latest_manual.month - 1 < ?
          ) OR EXISTS (
            SELECT 1
            FROM loan_balances invalid_snapshot
            WHERE invalid_snapshot.loan_id = l.id
              AND (invalid_snapshot.source != 'auto' OR
                invalid_snapshot.year * 12 + invalid_snapshot.month - 1 >=
                  CAST(SUBSTR(l.start_date, 1, 4) AS INTEGER) * 12 +
                  CAST(SUBSTR(l.start_date, 6, 2) AS INTEGER) - 1)
              AND invalid_snapshot.year * 12 + invalid_snapshot.month - 1 >
                COALESCE(latest_manual.year * 12 + latest_manual.month - 1, -2147483648)
              AND invalid_snapshot.year * 12 + invalid_snapshot.month - 1 <= ?
              AND (
                NOT ${validRateSql('invalid_snapshot.rate')}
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
