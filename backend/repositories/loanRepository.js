const { getDatabase } = require('../database/db');
const {
  maxZeroMoneyExact, subtractMoneyExact, sumMoneyExact, isFiniteMoneyAmount
} = require('../utils/money');
const {
  invalidMortgageSnapshotSql, latestValidManualJoinSql, validExactBalanceSql
} = require('./loanRepositoryHistorySql');

class LoanRepository {
  /**
   * Create a new loan
   * @param {Object} loan - Loan data
   * @returns {Promise<Object>} Created loan with ID
   */
  async create(loan) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        INSERT INTO loans (name, initial_balance, start_date, notes, loan_type, is_paid_off, estimated_months_left,
                          amortization_period, term_length, renewal_date, rate_type, payment_frequency, estimated_property_value,
                          fixed_interest_rate)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `;
      
      // Only allow fixed_interest_rate for loan_type='loan'
      const fixedRate = loan.loan_type === 'loan' ? (loan.fixed_interest_rate ?? null) : null;
      
      const params = [
        loan.name,
        loan.initial_balance,
        loan.start_date,
        loan.notes || null,
        loan.loan_type || 'loan',
        loan.is_paid_off !== undefined ? loan.is_paid_off : 0,
        loan.estimated_months_left || null,
        loan.amortization_period || null,
        loan.term_length || null,
        loan.renewal_date || null,
        loan.rate_type || null,
        loan.payment_frequency || null,
        loan.estimated_property_value || null,
        fixedRate
      ];
      
      db.run(sql, params, function(err) {
        if (err) {
          reject(err);
          return;
        }
        
        // Return the created loan with its ID
        resolve({
          id: this.lastID,
          ...loan,
          loan_type: loan.loan_type || 'loan',
          is_paid_off: loan.is_paid_off !== undefined ? loan.is_paid_off : 0,
          amortization_period: loan.amortization_period || null,
          term_length: loan.term_length || null,
          renewal_date: loan.renewal_date || null,
          rate_type: loan.rate_type || null,
          payment_frequency: loan.payment_frequency || null,
          estimated_property_value: loan.estimated_property_value || null,
          fixed_interest_rate: fixedRate
        });
      });
    });
  }

  /**
   * Find all loans
   * @returns {Promise<Array>} Array of loans
   */
  async findAll() {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = 'SELECT * FROM loans ORDER BY created_at DESC';
      
      db.all(sql, [], (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(rows || []);
      });
    });
  }

  /**
   * Find a single loan by ID
   * @param {number} id - Loan ID
   * @returns {Promise<Object|null>} Loan object or null if not found
   */
  async findById(id) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = 'SELECT * FROM loans WHERE id = ?';
      
      db.get(sql, [id], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row || null);
      });
    });
  }

  /**
   * Update a loan by ID
   * @param {number} id - Loan ID
   * @param {Object} loan - Updated loan data
   * @returns {Promise<Object|null>} Updated loan or null if not found
   */
  async update(id, loan) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        UPDATE loans 
        SET name = ?, initial_balance = ?, start_date = ?, notes = ?, loan_type = ?, estimated_months_left = ?,
            amortization_period = ?, term_length = ?, renewal_date = ?, rate_type = ?, payment_frequency = ?, 
            estimated_property_value = ?, fixed_interest_rate = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `;
      
      // Only allow fixed_interest_rate for loan_type='loan'
      const loanType = loan.loan_type || 'loan';
      const fixedRate = loanType === 'loan' ? (loan.fixed_interest_rate ?? null) : null;
      
      const params = [
        loan.name,
        loan.initial_balance,
        loan.start_date,
        loan.notes || null,
        loanType,
        loan.estimated_months_left !== undefined ? loan.estimated_months_left : null,
        loan.amortization_period !== undefined ? loan.amortization_period : null,
        loan.term_length !== undefined ? loan.term_length : null,
        loan.renewal_date !== undefined ? loan.renewal_date : null,
        loan.rate_type !== undefined ? loan.rate_type : null,
        loan.payment_frequency !== undefined ? loan.payment_frequency : null,
        loan.estimated_property_value !== undefined ? loan.estimated_property_value : null,
        fixedRate,
        id
      ];
      
      db.run(sql, params, function(err) {
        if (err) {
          reject(err);
          return;
        }
        
        if (this.changes === 0) {
          resolve(null); // No rows updated, loan not found
          return;
        }
        
        // Return the updated loan
        resolve({
          id: id,
          ...loan,
          fixed_interest_rate: fixedRate
        });
      });
    });
  }

  /**
   * Update only allowed fields for a loan (for loans after creation)
   * Allowed fields: name, notes, fixed_interest_rate
   * Immutable fields: initial_balance, start_date, loan_type
   * @param {number} id - Loan ID
   * @param {Object} updates - Fields to update (only allowed fields will be applied)
   * @returns {Promise<Object|null>} Updated loan or null if not found
   */
  async updateFields(id, updates) {
    const db = await getDatabase();
    
    // Only allow updating specific fields for loans
    const allowedFields = ['name', 'notes', 'fixed_interest_rate'];
    const fieldsToUpdate = [];
    const params = [];
    
    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        fieldsToUpdate.push(`${field} = ?`);
        params.push(updates[field]);
      }
    }
    
    if (fieldsToUpdate.length === 0) {
      // No allowed fields to update, return current loan
      return this.findById(id);
    }
    
    params.push(id);
    
    return new Promise((resolve, reject) => {
      const sql = `
        UPDATE loans 
        SET ${fieldsToUpdate.join(', ')}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `;
      
      db.run(sql, params, function(err) {
        if (err) {
          reject(err);
          return;
        }
        
        if (this.changes === 0) {
          resolve(null); // No rows updated, loan not found
          return;
        }
        
        // Fetch and return the updated loan using existing db reference
        db.get('SELECT * FROM loans WHERE id = ?', [id], (err, row) => {
          if (err) {
            reject(err);
            return;
          }
          resolve(row);
        });
      });
    });
  }

  /**
   * Update only allowed mortgage fields (for mortgages after creation)
   * Allowed fields: name, notes, estimated_property_value, renewal_date
   * Immutable fields: initial_balance, start_date, amortization_period, term_length
   * @param {number} id - Loan ID
   * @param {Object} updates - Fields to update (only allowed fields will be applied)
   * @returns {Promise<Object|null>} Updated loan or null if not found
   */
  async updateMortgageFields(id, updates) {
    const db = await getDatabase();
    
    // Only allow updating specific fields for mortgages
    const allowedFields = ['name', 'notes', 'estimated_property_value', 'renewal_date'];
    const fieldsToUpdate = [];
    const params = [];
    
    for (const field of allowedFields) {
      if (updates[field] !== undefined) {
        fieldsToUpdate.push(`${field} = ?`);
        params.push(updates[field]);
      }
    }
    
    if (fieldsToUpdate.length === 0) {
      // No allowed fields to update, return current loan
      return this.findById(id);
    }
    
    params.push(id);
    
    return new Promise((resolve, reject) => {
      const sql = `
        UPDATE loans 
        SET ${fieldsToUpdate.join(', ')}, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `;
      
      db.run(sql, params, function(err) {
        if (err) {
          reject(err);
          return;
        }
        
        if (this.changes === 0) {
          resolve(null); // No rows updated, loan not found
          return;
        }
        
        // Fetch and return the updated loan using existing db reference
        db.get('SELECT * FROM loans WHERE id = ?', [id], (err, row) => {
          if (err) {
            reject(err);
            return;
          }
          resolve(row);
        });
      });
    });
  }

  _mapCurrentBalanceRows(rows, includeBalanceDetails = false, calculationDate = null) {
    const loans = new Map();
    const latestValidManualIndices = new Map();
    for (const row of rows || []) {
      const {
        hasInvalidMortgageSnapshot,
        latestValidManualIndex,
        anchorBalance,
        anchorHasExactBalance,
        calculationAnchorBalance,
        calculationAnchorHasExactBalance,
        calculationAnchorSource,
        calculationAnchorYear,
        calculationAnchorMonth,
        paymentAmountsText,
        paymentRecordsText,
        paymentCount,
        ...loan
      } = row;
      if (!loans.has(loan.id)) {
        loans.set(loan.id, {
          ...loan,
          ...(includeBalanceDetails ? {
            hasInvalidMortgageHistory: hasInvalidMortgageSnapshot === 1 ||
              (loan.loan_type === 'mortgage' && latestValidManualIndex == null &&
                !isFiniteMoneyAmount(loan.initial_balance))
          } : {}),
          anchorBalance,
          anchorHasExactBalance,
          calculationAnchorBalance,
          calculationAnchorHasExactBalance,
          calculationAnchorSource,
          calculationAnchorYear,
          calculationAnchorMonth,
          paymentAmounts: [],
          paymentsAfterAnchor: [],
          calculationPaymentsAfterAnchor: [],
          hasNonFinitePaymentAmount: false,
          calculationHasNonFinitePaymentAmount: false,
          hasNonFiniteAnchorBalance: anchorBalance != null &&
            !isFiniteMoneyAmount(anchorBalance),
          calculationHasNonFiniteAnchorBalance: calculationAnchorYear != null &&
            !isFiniteMoneyAmount(calculationAnchorBalance),
          calculationHasNonFiniteStartingBalance: calculationAnchorYear == null &&
            !isFiniteMoneyAmount(loan.initial_balance)
        });
        latestValidManualIndices.set(loan.id, latestValidManualIndex);
      }
      const loanData = loans.get(loan.id);
      if (paymentCount != null) {
        const records = paymentRecordsText == null ? [] : paymentRecordsText.split(',');
        const parseRecords = (anchorYear, anchorMonth, cutoffDate = null) => {
          const anchorDate = anchorYear == null
            ? null
            : `${anchorYear}-${String(anchorMonth).padStart(2, '0')}-31`;
          const latestValidManualIndex = latestValidManualIndices.get(loan.id);
          const manualAnchorDate = latestValidManualIndex == null ? null :
            `${Math.floor(latestValidManualIndex / 12)}-${String((latestValidManualIndex % 12) + 1).padStart(2, '0')}-31`;
          const amounts = [];
          const monthlyAmounts = new Map();
          let hasInvalidAmount = records.length !== Number(paymentCount);
          let hasInvalidSinceManualAnchor = records.length !== Number(paymentCount);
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
            const numericAmount = isFiniteMoneyAmount(amountText) ? Number(amountText) : NaN;
            if (!Number.isFinite(numericAmount)) {
              if (!manualAnchorDate || recordDate > manualAnchorDate) {
                hasInvalidSinceManualAnchor = true;
              }
              if (anchorDate && recordDate <= anchorDate) continue;
              hasInvalidAmount = true;
              continue;
            }
            if (anchorDate && recordDate <= anchorDate) continue;
            const amount = String(numericAmount);
            amounts.push(amount);
            const paymentMonth = recordDate.slice(0, 7);
            if (!monthlyAmounts.has(paymentMonth)) monthlyAmounts.set(paymentMonth, []);
            monthlyAmounts.get(paymentMonth).push(amount);
          }
          return {
            hasInvalidAmount,
            hasInvalidSinceManualAnchor,
            amounts,
            payments: [...monthlyAmounts].map(([paymentMonth, monthlyAmountsForLoan]) => ({
              amount: sumMoneyExact(monthlyAmountsForLoan),
              payment_date: `${paymentMonth}-01`
            }))
          };
        };
        const parsedPayments = parseRecords(loan.anchorYear, loan.anchorMonth);
        const calculationPayments = calculationDate
          ? parseRecords(
            loanData.calculationAnchorYear,
            loanData.calculationAnchorMonth,
            calculationDate
          )
          : parsedPayments;
        if (parsedPayments.hasInvalidAmount) {
          loanData.hasNonFinitePaymentAmount = true;
        } else {
          loanData.paymentAmounts.push(...parsedPayments.amounts);
          if (includeBalanceDetails) {
            loanData.paymentsAfterAnchor.push(...parsedPayments.payments);
          }
        }
        if (calculationPayments.hasInvalidAmount) {
          loanData.calculationHasNonFinitePaymentAmount = true;
        } else {
          if (includeBalanceDetails) {
            loanData.calculationPaymentsAfterAnchor.push(...calculationPayments.payments);
          }
        }
        if (includeBalanceDetails && loanData.loan_type === 'mortgage' &&
            calculationPayments.hasInvalidSinceManualAnchor) {
          loanData.hasInvalidMortgageHistory = true;
        }
      } else if (paymentAmountsText != null) {
        const amounts = paymentAmountsText.split(',');
        if (amounts.every(isFiniteMoneyAmount)) {
          loanData.paymentAmounts.push(...amounts.map(amount => String(Number(amount))));
        } else {
          loanData.hasNonFinitePaymentAmount = true;
        }
      }
    }

    return [...loans.values()].map(({
      anchorBalance, anchorHasExactBalance, paymentAmounts, paymentsAfterAnchor,
      calculationAnchorBalance, calculationAnchorHasExactBalance,
      calculationAnchorSource, calculationAnchorYear, calculationAnchorMonth,
      calculationPaymentsAfterAnchor,
      hasNonFinitePaymentAmount, hasNonFiniteAnchorBalance, ...loan
    }) => {
      const startingBalance = anchorBalance == null ? loan.initial_balance : anchorBalance;
      const hasNonFiniteStartingBalance = startingBalance != null &&
        !isFiniteMoneyAmount(startingBalance);
      const hasUnavailableStartingBalance = startingBalance == null || hasNonFiniteStartingBalance;
      const exactBalance = hasNonFinitePaymentAmount || hasUnavailableStartingBalance
        ? null
        : maxZeroMoneyExact(subtractMoneyExact(startingBalance, sumMoneyExact(paymentAmounts)));
      const calculationStartingBalance = calculationAnchorYear == null
        ? loan.initial_balance
        : calculationAnchorBalance;
      const calculationHasNonFiniteStartingBalance = calculationAnchorYear == null
        ? !isFiniteMoneyAmount(calculationStartingBalance)
        : false;
      const numericBalance = Number(exactBalance);
      return {
        ...loan,
        currentBalance: exactBalance == null
          ? null
          : String(numericBalance) === exactBalance ? numericBalance : exactBalance,
        ...(hasNonFinitePaymentAmount ? { hasNonFinitePaymentAmount: true } : {}),
        ...(hasNonFiniteAnchorBalance ? { hasNonFiniteAnchorBalance: true } : {}),
        ...(hasNonFiniteStartingBalance ? { hasNonFiniteStartingBalance: true } : {}),
        ...(includeBalanceDetails ? {
          anchorBalance,
          anchorHasExactBalance,
          paymentsAfterAnchor,
          calculationAnchorBalance,
          calculationAnchorHasExactBalance,
          calculationAnchorSource,
          calculationAnchorYear,
          calculationAnchorMonth,
          calculationPaymentsAfterAnchor,
          calculationHasNonFinitePaymentAmount: loan.calculationHasNonFinitePaymentAmount,
          calculationHasNonFiniteAnchorBalance: loan.calculationHasNonFiniteAnchorBalance,
          calculationHasNonFiniteStartingBalance
        } : {})
      };
    });
  }

  /**
   * Delete a loan by ID (cascades to balance entries)
   * @param {number} id - Loan ID
   * @returns {Promise<boolean>} True if deleted, false if not found
   */
  async delete(id) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = 'DELETE FROM loans WHERE id = ?';
      
      db.run(sql, [id], function(err) {
        if (err) {
          reject(err);
          return;
        }
        // this.changes indicates how many rows were affected
        resolve(this.changes > 0);
      });
    });
  }

  /**
   * Mark a loan as paid off or reactivate it
   * @param {number} id - Loan ID
   * @param {number} isPaidOff - 1 for paid off, 0 for active
   * @returns {Promise<boolean>} True if updated, false if not found
   */
  async markPaidOff(id, isPaidOff) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        UPDATE loans 
        SET is_paid_off = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `;
      
      db.run(sql, [isPaidOff, id], function(err) {
        if (err) {
          reject(err);
          return;
        }
        resolve(this.changes > 0);
      });
    });
  }

  /**
   * Get the most recent balance entry for a loan, optionally bounded to an effective month
   * @param {number} loanId - Loan ID
   * @param {number|null} [throughYear] - Optional effective year
   * @param {number|null} [throughMonth] - Optional effective month
   * @returns {Promise<Object|null>} Most recent balance entry or null
   */
  async getCurrentBalance(loanId, throughYear = null, throughMonth = null) {
    const db = await getDatabase();
    const hasEffectiveDate = Number.isInteger(throughYear) && Number.isInteger(throughMonth);
    const effectiveDateFilter = hasEffectiveDate
      ? 'AND rate IS NOT NULL AND (year < ? OR (year = ? AND month <= ?))'
      : '';
    const params = hasEffectiveDate
      ? [loanId, throughYear, throughYear, throughMonth]
      : [loanId];
    
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT * FROM loan_balances 
        WHERE loan_id = ? 
        ${effectiveDateFilter}
        ORDER BY year DESC, month DESC 
        LIMIT 1
      `;
      
      db.get(sql, params, (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row || null);
      });
    });
  }

  /**
   * Get all loans with their current balances and rates
   * @returns {Promise<Array>} Array of loans with currentBalance and currentRate
   */
  async getAllWithCurrentBalances() {
      const db = await getDatabase();
      const now = new Date();
      const currentYear = now.getFullYear();
      const currentMonth = now.getMonth() + 1;

      return new Promise((resolve, reject) => {
        // Anchor-based balance calculation:
        // - If a loan_balances snapshot exists, use snapshot_balance minus payments after that snapshot month
        // - If no snapshot exists, use initial_balance minus payments through the selected month
        // This matches the logic in balanceCalculationService.calculateBalance()
        // Keep legacy fractional cents for callers to aggregate before rounding their output.
        const sql = `
          SELECT 
            l.id,
            l.name,
            l.initial_balance,
            l.start_date,
            l.notes,
            l.loan_type,
            l.is_paid_off,
            l.estimated_months_left,
            l.amortization_period,
            l.term_length,
            l.renewal_date,
            l.rate_type,
            l.payment_frequency,
            l.estimated_property_value,
            l.fixed_interest_rate,
            l.created_at,
            l.updated_at,
            COALESCE(lb.exact_remaining_balance, lb.remaining_balance) as anchorBalance,
            (
              SELECT GROUP_CONCAT(
                CASE WHEN typeof(lp.amount) IN ('integer', 'real')
                  THEN printf('%!.17g', lp.amount) ELSE 'INVALID' END)
              FROM loan_payments lp
              WHERE lp.loan_id = l.id
                AND (lb.id IS NULL
                  OR lp.payment_date > (lb.year || '-' || SUBSTR('0' || lb.month, -2) || '-31'))
            ) as paymentAmountsText,
            COALESCE((
              SELECT current_rate.rate
              FROM loan_balances current_rate
              WHERE current_rate.loan_id = l.id
                AND current_rate.rate IS NOT NULL
                AND (current_rate.year < ? OR
                  (current_rate.year = ? AND current_rate.month <= ?))
              ORDER BY current_rate.year DESC, current_rate.month DESC
              LIMIT 1
            ), l.fixed_interest_rate, 0) as currentRate
          FROM loans l
          LEFT JOIN loan_balances lb ON lb.id = (
            SELECT latest.id
            FROM loan_balances latest
            WHERE latest.loan_id = l.id
            ORDER BY latest.year DESC, latest.month DESC
            LIMIT 1
          )
          ORDER BY l.created_at DESC
        `;

        db.all(sql, [currentYear, currentYear, currentMonth], (err, rows) => {
          if (err) {
            reject(err);
            return;
          }
          try {
            resolve(this._mapCurrentBalanceRows(rows));
          } catch (mappingError) {
            reject(mappingError);
          }
        });
      });
    }



  /**
   * Get loans for a specific month (where start_date <= selected month)
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @returns {Promise<Array>} Array of loans with currentBalance and currentRate
   */
  async getLoansForMonth(year, month, calculationYear = year, calculationMonth = month) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      // Create a date string for comparison - use last day of month
      // A loan that starts any day in January should appear in January's summary
      const lastDayOfMonth = new Date(year, month, 0).getDate();
      const selectedDate = `${year}-${month.toString().padStart(2, '0')}-${lastDayOfMonth.toString().padStart(2, '0')}`;
      const calculationLastDay = new Date(calculationYear, calculationMonth, 0).getDate();
      const calculationDate = `${calculationYear}-${calculationMonth.toString().padStart(2, '0')}-${calculationLastDay.toString().padStart(2, '0')}`;
      const calculationIndex = calculationYear * 12 + calculationMonth - 1;
      const sameCalculationMonth = Number(year) === Number(calculationYear) &&
        Number(month) === Number(calculationMonth);
      const calculationAnchorColumns = sameCalculationMonth ? '' : `
          COALESCE(calculation_lb.exact_remaining_balance, calculation_lb.remaining_balance) as calculationAnchorBalance,
          calculation_lb.exact_remaining_balance IS NOT NULL as calculationAnchorHasExactBalance,
          calculation_lb.source as calculationAnchorSource,
          calculation_lb.year as calculationAnchorYear,
          calculation_lb.month as calculationAnchorMonth,`;
      const calculationAnchorJoin = sameCalculationMonth ? '' : `
        LEFT JOIN loan_balances calculation_lb ON calculation_lb.id = (
          SELECT candidate.id
          FROM loan_balances candidate
          WHERE candidate.loan_id = l.id
            AND (candidate.year < ? OR (candidate.year = ? AND candidate.month <= ?))
            AND (l.loan_type != 'mortgage' OR candidate.source = 'manual' OR
              (candidate.exact_remaining_balance IS NOT NULL AND
                ${validExactBalanceSql('candidate.exact_remaining_balance')})
            )
          ORDER BY candidate.year DESC, candidate.month DESC
          LIMIT 1
        )`;
      const calculationRateColumn = sameCalculationMonth ? '' : `
          COALESCE((
            SELECT calculation_rate.rate
            FROM loan_balances calculation_rate
            WHERE calculation_rate.loan_id = l.id
              AND calculation_rate.rate IS NOT NULL
              AND (calculation_rate.year < ? OR
                (calculation_rate.year = ? AND calculation_rate.month <= ?))
            ORDER BY calculation_rate.year DESC, calculation_rate.month DESC
            LIMIT 1
          ), l.fixed_interest_rate, 0) as calculationRate,`;
      
      // Anchor-based balance calculation (same logic as getAllWithCurrentBalances):
      // - If a loan_balances snapshot exists, use snapshot_balance minus payments after that snapshot month
      // - If no snapshot exists, use initial_balance minus all payments
      // Keep legacy fractional cents for callers to aggregate before rounding their output.
      const sql = `
        SELECT 
          l.id,
          l.name,
          l.initial_balance,
          l.start_date,
          l.notes,
          l.loan_type,
          l.is_paid_off,
          l.estimated_months_left,
          l.amortization_period,
          l.term_length,
          l.renewal_date,
          l.rate_type,
          l.payment_frequency,
          l.estimated_property_value,
          l.fixed_interest_rate,
          l.created_at,
          l.updated_at,
          COALESCE(lb.exact_remaining_balance, lb.remaining_balance) as anchorBalance,
          lb.exact_remaining_balance IS NOT NULL as anchorHasExactBalance,
          lb.source as anchorSource,
          lb.year as anchorYear,
          lb.month as anchorMonth,
          ${calculationAnchorColumns}
          lp.paymentRecordsText,
          lp.paymentCount,
          COALESCE((
            SELECT requested_rate.rate
            FROM loan_balances requested_rate
            WHERE requested_rate.loan_id = l.id
              AND requested_rate.rate IS NOT NULL
              AND (requested_rate.year < ? OR
                (requested_rate.year = ? AND requested_rate.month <= ?))
            ORDER BY requested_rate.year DESC, requested_rate.month DESC
            LIMIT 1
          ), l.fixed_interest_rate, 0) as currentRate,
          ${calculationRateColumn}
          EXISTS(
            SELECT 1
            FROM loan_balances rate_history
            WHERE rate_history.loan_id = l.id
              AND rate_history.rate > 0
              AND (rate_history.year < ? OR
                (rate_history.year = ? AND rate_history.month <= ?))
          ) as hasPositiveCalculationRateHistory,
          latest_manual.year * 12 + latest_manual.month - 1 AS latestValidManualIndex,
          ${invalidMortgageSnapshotSql}
        FROM loans l
        ${latestValidManualJoinSql}
        LEFT JOIN loan_balances lb ON lb.id = (
          SELECT candidate.id
          FROM loan_balances candidate
          WHERE candidate.loan_id = l.id
            AND (candidate.year < ? OR (candidate.year = ? AND candidate.month <= ?))
            AND (l.loan_type != 'mortgage' OR candidate.source = 'manual' OR
              (candidate.exact_remaining_balance IS NOT NULL AND
                ${validExactBalanceSql('candidate.exact_remaining_balance')})
            )
          ORDER BY candidate.year DESC, candidate.month DESC
          LIMIT 1
        )
        ${calculationAnchorJoin}
        LEFT JOIN (
          SELECT
            loan_id,
            GROUP_CONCAT(payment_date || ':' ||
              CASE WHEN amount IS NULL OR typeof(amount) NOT IN ('integer', 'real')
                THEN 'INVALID_NULL' ELSE printf('%!.17g', amount) END, ',')
              as paymentRecordsText,
            COUNT(*) as paymentCount
          FROM loan_payments
          WHERE payment_date <= ?
          GROUP BY loan_id
        ) lp ON lp.loan_id = l.id
        WHERE date(l.start_date) <= date(?)
        ORDER BY l.created_at DESC
      `;
      
      db.all(sql, [
        year, year, month,
        ...(sameCalculationMonth ? [] : [calculationYear, calculationYear, calculationMonth]),
        calculationYear, calculationYear, calculationMonth,
        calculationIndex,
        calculationYear, calculationYear, calculationMonth,
        year, year, month,
        ...(sameCalculationMonth ? [] : [calculationYear, calculationYear, calculationMonth]),
        selectedDate, selectedDate
      ], (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        try {
          const calculationRows = sameCalculationMonth ? rows.map(row => ({
            ...row,
            calculationAnchorBalance: row.anchorBalance,
            calculationAnchorHasExactBalance: row.anchorHasExactBalance,
            calculationAnchorSource: row.anchorSource,
            calculationAnchorYear: row.anchorYear,
            calculationAnchorMonth: row.anchorMonth,
            calculationRate: row.currentRate
          })) : rows;
          resolve(this._mapCurrentBalanceRows(
            calculationRows, true, sameCalculationMonth ? null : calculationDate
          ));
        } catch (mappingError) {
          reject(mappingError);
        }
      });
    });
  }
}

module.exports = new LoanRepository();
