const { getDatabase } = require('../database/db');
const { maxZeroMoneyExact, subtractMoneyExact, sumMoneyExact } = require('../utils/money');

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

  _mapCurrentBalanceRows(rows, includeBalanceDetails = false) {
    const loans = new Map();
    for (const row of rows || []) {
      const { anchorBalance, anchorHasExactBalance, paymentAmount, paymentDate, ...loan } = row;
      if (!loans.has(loan.id)) {
        loans.set(loan.id, {
          ...loan,
          anchorBalance,
          anchorHasExactBalance,
          paymentAmounts: [],
          paymentsAfterAnchor: [],
          hasNonFinitePaymentAmount: false,
          hasNonFiniteAnchorBalance: anchorBalance != null &&
            !Number.isFinite(Number(anchorBalance))
        });
      }
      if (paymentAmount != null) {
        const loanData = loans.get(loan.id);
        const amount = String(paymentAmount);
        if (!Number.isFinite(Number(amount))) {
          loanData.hasNonFinitePaymentAmount = true;
        } else {
          loanData.paymentAmounts.push(amount);
        }
        if (includeBalanceDetails) {
          loans.get(loan.id).paymentsAfterAnchor.push({
            amount,
            payment_date: paymentDate
          });
        }
      }
    }

    return [...loans.values()].map(({
      anchorBalance, anchorHasExactBalance, paymentAmounts, paymentsAfterAnchor,
      hasNonFinitePaymentAmount, hasNonFiniteAnchorBalance, ...loan
    }) => {
      const startingBalance = anchorBalance == null ? loan.initial_balance : anchorBalance;
      // Older writes could persist Infinity; SQLite's former sum path clamped that balance to zero.
      const exactBalance = hasNonFinitePaymentAmount || hasNonFiniteAnchorBalance
        ? '0'
        : maxZeroMoneyExact(subtractMoneyExact(startingBalance, sumMoneyExact(paymentAmounts)));
      const numericBalance = Number(exactBalance);
      return {
        ...loan,
        currentBalance: String(numericBalance) === exactBalance ? numericBalance : exactBalance,
        ...(hasNonFinitePaymentAmount ? { hasNonFinitePaymentAmount: true } : {}),
        ...(hasNonFiniteAnchorBalance ? { hasNonFiniteAnchorBalance: true } : {}),
        ...(includeBalanceDetails ? {
          anchorBalance,
          anchorHasExactBalance,
          paymentsAfterAnchor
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
            lp.amount as paymentAmount,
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
          LEFT JOIN (
            SELECT 
              loan_id,
              remaining_balance,
              exact_remaining_balance,
              rate,
              year,
              month,
              ROW_NUMBER() OVER (PARTITION BY loan_id ORDER BY year DESC, month DESC) as rn
            FROM loan_balances
          ) lb ON l.id = lb.loan_id AND lb.rn = 1
          LEFT JOIN loan_payments lp ON lp.loan_id = l.id
            AND (lb.loan_id IS NULL
              OR lp.payment_date > (lb.year || '-' || SUBSTR('0' || lb.month, -2) || '-31'))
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
  async getLoansForMonth(year, month) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      // Create a date string for comparison - use last day of month
      // A loan that starts any day in January should appear in January's summary
      const lastDayOfMonth = new Date(year, month, 0).getDate();
      const selectedDate = `${year}-${month.toString().padStart(2, '0')}-${lastDayOfMonth.toString().padStart(2, '0')}`;
      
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
          lp.amount as paymentAmount,
          lp.payment_date as paymentDate,
          COALESCE(lb.rate, l.fixed_interest_rate, 0) as currentRate
        FROM loans l
        LEFT JOIN loan_balances lb ON lb.id = (
          SELECT candidate.id
          FROM loan_balances candidate
          WHERE candidate.loan_id = l.id
            AND (candidate.year < ? OR (candidate.year = ? AND candidate.month <= ?))
          ORDER BY candidate.year DESC, candidate.month DESC
          LIMIT 1
        )
        LEFT JOIN loan_payments lp ON lp.loan_id = l.id
          AND (lb.loan_id IS NULL
            OR lp.payment_date > (lb.year || '-' || SUBSTR('0' || lb.month, -2) || '-31'))
          AND lp.payment_date <= ?
        WHERE date(l.start_date) <= date(?)
        ORDER BY l.created_at DESC
      `;
      
      db.all(sql, [year, year, month, selectedDate, selectedDate], (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        try {
          resolve(this._mapCurrentBalanceRows(rows, true));
        } catch (mappingError) {
          reject(mappingError);
        }
      });
    });
  }
}

module.exports = new LoanRepository();
