const { getDatabase } = require('../database/db');
const {
  roundMoney, sumMoneyExact, isFiniteMoneyAmount
} = require('../utils/money');

class LoanPaymentRepository {
  /**
   * Create a new payment entry
   * @param {Object} payment - Payment data { loan_id, amount, payment_date, notes }
   * @returns {Promise<Object>} Created payment entry with ID
   */
  async create(payment) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        INSERT INTO loan_payments (loan_id, amount, payment_date, notes)
        VALUES (?, ?, ?, ?)
      `;
      
      const params = [
        payment.loan_id,
        payment.amount,
        payment.payment_date,
        payment.notes || null
      ];
      
      db.run(sql, params, function(err) {
        if (err) {
          reject(err);
          return;
        }
        
        resolve({
          id: this.lastID,
          loan_id: payment.loan_id,
          amount: payment.amount,
          payment_date: payment.payment_date,
          notes: payment.notes || null
        });
      });
    });
  }

  /**
   * Find all payments for a loan (default ordering by created_at DESC)
   * @param {number} loanId - Loan ID
   * @returns {Promise<Array>} Array of payment entries
   */
  async findByLoan(loanId) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT * FROM loan_payments 
        WHERE loan_id = ? 
        ORDER BY created_at DESC
      `;
      
      db.all(sql, [loanId], (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(rows || []);
      });
    });
  }

  /**
   * Find all payments for a loan ordered by payment_date (reverse chronological)
   * This is the primary method for displaying payment history
   * @param {number} loanId - Loan ID
   * @returns {Promise<Array>} Array of payment entries sorted by payment_date DESC
   */
  async findByLoanOrdered(loanId) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT * FROM loan_payments 
        WHERE loan_id = ? 
        ORDER BY payment_date DESC, id DESC
      `;
      
      db.all(sql, [loanId], (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(rows || []);
      });
    });
  }

  /**
   * Find a single payment by ID
   * @param {number} id - Payment ID
   * @returns {Promise<Object|null>} Payment entry or null if not found
   */
  async findById(id) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = 'SELECT * FROM loan_payments WHERE id = ?';
      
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
   * Update a payment entry by ID
   * @param {number} id - Payment ID
   * @param {Object} payment - Updated payment data { amount, payment_date, notes }
   * @returns {Promise<Object|null>} Updated payment or null if not found
   */
  async update(id, payment, { preserveAmount = false } = {}) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = preserveAmount
        ? `
          UPDATE loan_payments
          SET payment_date = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `
        : `
          UPDATE loan_payments
          SET amount = ?, payment_date = ?, notes = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `;
      const params = preserveAmount
        ? [payment.payment_date, payment.notes || null, id]
        : [payment.amount, payment.payment_date, payment.notes || null, id];
      
      db.run(sql, params, function(err) {
        if (err) {
          reject(err);
          return;
        }
        
        if (this.changes === 0) {
          resolve(null);
          return;
        }

        if (preserveAmount) {
          db.get('SELECT * FROM loan_payments WHERE id = ?', [id], (readError, row) => {
            if (readError) {
              reject(readError);
              return;
            }
            resolve(row || null);
          });
        } else {
          resolve({
            id,
            amount: payment.amount,
            payment_date: payment.payment_date,
            notes: payment.notes || null
          });
        }
      });
    });
  }

  /**
   * Delete a payment entry by ID
   * @param {number} id - Payment ID
   * @returns {Promise<boolean>} True if deleted, false if not found
   */
  async delete(id) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = 'DELETE FROM loan_payments WHERE id = ?';
      
      db.run(sql, [id], function(err) {
        if (err) {
          reject(err);
          return;
        }
        resolve(this.changes > 0);
      });
    });
  }

  /**
   * Get the sum of all payments for a loan
   * @param {number} loanId - Loan ID
   * @returns {Promise<number>} Total payment amount
   */
  async getTotalPayments(loanId) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT ${roundMoney('COALESCE(SUM(amount), 0)')} as total
        FROM loan_payments 
        WHERE loan_id = ?
      `;
      
      db.get(sql, [loanId], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row ? row.total : 0);
      });
    });
  }

  /**
   * Get the unrounded payment sum for balance calculations that must preserve legacy sub-cent entries.
   * @param {number} loanId - Loan ID
   * @returns {Promise<string>} Exact stored payment total as a decimal string
   */
  async getTotalPaymentsForBalance(loanId) {
    const db = await getDatabase();

    return new Promise((resolve, reject) => {
      const sql = 'SELECT amount FROM loan_payments WHERE loan_id = ? ORDER BY id';

      db.all(sql, [loanId], (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        try {
          resolve(sumMoneyExact((rows || []).map(row => String(row.amount))));
        } catch (aggregationError) {
          reject(aggregationError);
        }
      });
    });
  }

  /**
   * Get payment totals per loan per calendar month
   * @returns {Promise<Array>} Array of {loan_id, year, month, total} with exact decimal-string totals
   */
  async getMonthlyTotalsByLoan() {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT 
          loan_id,
          CAST(SUBSTR(payment_date, 1, 4) AS INTEGER) as year,
          CAST(SUBSTR(payment_date, 6, 2) AS INTEGER) as month,
          ${roundMoney('SUM(amount)')} as total
        FROM loan_payments
        GROUP BY loan_id, year, month
      `;
      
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
   * Get exact stored payment totals per loan and month for historical balance reconstruction.
   * @returns {Promise<Array>} Array of {loan_id, year, month, total}
   */
  async getMonthlyTotalsByLoanForBalance({ loanIds, throughYear, throughMonth } = {}) {
    if (Array.isArray(loanIds) && loanIds.length === 0) return [];
    const db = await getDatabase();

    return new Promise((resolve, reject) => {
      const filters = [];
      const params = [];
      if (Array.isArray(loanIds)) {
        filters.push(`loan_id IN (${loanIds.map(() => '?').join(', ')})`);
        params.push(...loanIds);
      }
      if (Number.isInteger(throughYear) && Number.isInteger(throughMonth)) {
        const cutoffDate = throughMonth === 12
          ? `${throughYear + 1}-01-01`
          : `${throughYear}-${String(throughMonth + 1).padStart(2, '0')}-01`;
        filters.push('payment_date < ?');
        params.push(cutoffDate);
      }
      const sql = `
        SELECT
          loan_id,
          CAST(SUBSTR(payment_date, 1, 4) AS INTEGER) as year,
          CAST(SUBSTR(payment_date, 6, 2) AS INTEGER) as month,
          amount
        FROM loan_payments
        ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
        ORDER BY loan_id, payment_date, id
      `;

      db.all(sql, params, (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        try {
          const totals = new Map();
          for (const row of rows || []) {
            const key = `${row.loan_id}:${row.year}:${row.month}`;
            if (!totals.has(key)) {
              totals.set(key, { loan_id: row.loan_id, year: row.year, month: row.month, amounts: [] });
            }
            totals.get(key).amounts.push(String(row.amount));
          }
          resolve([...totals.values()].map(({ amounts, ...row }) => {
            const hasNonFinitePaymentAmount = amounts.some(amount => !isFiniteMoneyAmount(amount));
            return {
              ...row,
              total: hasNonFinitePaymentAmount ? '0' : sumMoneyExact(amounts),
              ...(hasNonFinitePaymentAmount ? { hasNonFinitePaymentAmount: true } : {})
            };
          }));
        } catch (aggregationError) {
          reject(aggregationError);
        }
      });
    });
  }

  /**
   * Get the sum of payments for a loan after a specific year/month
   * Used for anchor-based balance calculation: snapshot_balance - payments_after_snapshot
   * @param {number} loanId - Loan ID
   * @param {number} year - Anchor year
   * @param {number} month - Anchor month (1-12)
   * @returns {Promise<number>} Total payment amount after the anchor month
   */
  async getTotalPaymentsAfterMonth(loanId, year, month) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const monthStr = String(month).padStart(2, '0');
      const cutoffDate = `${year}-${monthStr}-31`;
      
      const sql = `
        SELECT ${roundMoney('COALESCE(SUM(amount), 0)')} as total
        FROM loan_payments 
        WHERE loan_id = ? AND payment_date > ?
      `;
      
      db.get(sql, [loanId, cutoffDate], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row ? row.total : 0);
      });
    });
  }

  /**
   * Get exact stored payments after a snapshot month for balance calculations.
   * @param {number} loanId - Loan ID
   * @param {number} year - Anchor year
   * @param {number} month - Anchor month (1-12)
   * @returns {Promise<string>} Exact stored payment total after the anchor month
   */
  async getTotalPaymentsAfterMonthForBalance(loanId, year, month) {
    const db = await getDatabase();
    const cutoffDate = `${year}-${String(month).padStart(2, '0')}-31`;

    return new Promise((resolve, reject) => {
      const sql = `
        SELECT amount
        FROM loan_payments
        WHERE loan_id = ? AND payment_date > ?
        ORDER BY id
      `;

      db.all(sql, [loanId, cutoffDate], (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        try {
          resolve(sumMoneyExact((rows || []).map(row => String(row.amount))));
        } catch (aggregationError) {
          reject(aggregationError);
        }
      });
    });
  }

  /**
   * Get the count of payments for a loan after a specific year/month
   * @param {number} loanId - Loan ID
   * @param {number} year - Anchor year
   * @param {number} month - Anchor month (1-12)
   * @returns {Promise<number>} Number of payments after the anchor month
   */
  async getPaymentCountAfterMonth(loanId, year, month) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const monthStr = String(month).padStart(2, '0');
      const cutoffDate = `${year}-${monthStr}-31`;
      
      const sql = `
        SELECT COUNT(*) as count
        FROM loan_payments 
        WHERE loan_id = ? AND payment_date > ?
      `;
      
      db.get(sql, [loanId, cutoffDate], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row ? row.count : 0);
      });
    });
  }

  /**
   * Get payment count for a loan
   * @param {number} loanId - Loan ID
   * @returns {Promise<number>} Number of payments
   */
  async getPaymentCount(loanId) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT COUNT(*) as count
        FROM loan_payments 
        WHERE loan_id = ?
      `;
      
      db.get(sql, [loanId], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row ? row.count : 0);
      });
    });
  }

  /**
   * Get the most recent payment for a loan
   * @param {number} loanId - Loan ID
   * @returns {Promise<Object|null>} Most recent payment or null
   */
  async getLastPayment(loanId) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      const sql = `
        SELECT * FROM loan_payments 
        WHERE loan_id = ? 
        ORDER BY payment_date DESC, id DESC
        LIMIT 1
      `;
      
      db.get(sql, [loanId], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row || null);
      });
    });
  }

  /**
   * Check if a payment exists for a loan in a specific month
   * @param {number} loanId - Loan ID
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @returns {Promise<boolean>} True if payment exists for the month
   */
  async hasPaymentForMonth(loanId, year, month) {
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      // Format month with leading zero for date comparison
      const monthStr = String(month).padStart(2, '0');
      const startDate = `${year}-${monthStr}-01`;
      const endDate = `${year}-${monthStr}-31`;
      
      const sql = `
        SELECT COUNT(*) as count
        FROM loan_payments 
        WHERE loan_id = ? 
          AND payment_date >= ?
          AND payment_date <= ?
      `;
      
      db.get(sql, [loanId, startDate, endDate], (err, row) => {
        if (err) {
          reject(err);
          return;
        }
        resolve(row && row.count > 0);
      });
    });
  }

  /**
   * Get payments for multiple loans in a specific month
   * Returns a map of loan_id to boolean indicating if payment exists
   * @param {Array<number>} loanIds - Array of loan IDs
   * @param {number} year - Year
   * @param {number} month - Month (1-12)
   * @returns {Promise<Map<number, boolean>>} Map of loan_id to hasPayment
   */
  async getPaymentStatusForMonth(loanIds, year, month) {
    if (!loanIds || loanIds.length === 0) {
      return new Map();
    }
    
    const db = await getDatabase();
    
    return new Promise((resolve, reject) => {
      // Format month with leading zero for date comparison
      const monthStr = String(month).padStart(2, '0');
      const startDate = `${year}-${monthStr}-01`;
      const endDate = `${year}-${monthStr}-31`;
      
      const placeholders = loanIds.map(() => '?').join(',');
      const sql = `
        SELECT loan_id, COUNT(*) as count
        FROM loan_payments 
        WHERE loan_id IN (${placeholders})
          AND payment_date >= ?
          AND payment_date <= ?
        GROUP BY loan_id
      `;
      
      const params = [...loanIds, startDate, endDate];
      
      db.all(sql, params, (err, rows) => {
        if (err) {
          reject(err);
          return;
        }
        
        // Build map with all loan IDs, defaulting to false
        const result = new Map();
        loanIds.forEach(id => result.set(id, false));
        
        // Set true for loans that have payments
        (rows || []).forEach(row => {
          if (row.count > 0) {
            result.set(row.loan_id, true);
          }
        });
        
        resolve(result);
      });
    });
  }
}

module.exports = new LoanPaymentRepository();
