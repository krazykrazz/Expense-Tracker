const { getDatabase } = require('../database/db');
const { runInTransaction } = require('../utils/dbHelper');

/**
 * Get all unique place names with their counts
 * @returns {Promise<Array>} Array of {place: string, count: number}
 */
async function getAllPlaceNames() {
  const db = await getDatabase();
  
  return new Promise((resolve, reject) => {
    const query = `
      SELECT place, COUNT(*) as count
      FROM expenses
      WHERE place IS NOT NULL AND place != ''
      GROUP BY place
      ORDER BY count DESC
    `;

    db.all(query, [], (err, rows) => {
      if (err) {
        reject(err);
      } else {
        resolve(rows);
      }
    });
  });
}

/**
 * Update place names from variations to canonical name with transaction support
 * @param {Array<string>} fromNames - Array of place name variations to update
 * @param {string} toName - Canonical name to update to
 * @returns {Promise<number>} Number of rows updated
 */
async function updatePlaceNames(fromNames, toName) {
  const db = await getDatabase();
  
  return new Promise((resolve, reject) => {
    // Create placeholders for the IN clause
    const placeholders = fromNames.map(() => '?').join(',');
    
    const query = `
      UPDATE expenses
      SET place = ?
      WHERE place IN (${placeholders})
    `;

    const params = [toName, ...fromNames];

    db.run(query, params, function(err) {
      if (err) {
        reject(err);
      } else {
        resolve(this.changes);
      }
    });
  });
}

/**
 * Update multiple place name groups in a single transaction
 * @param {Array<Object>} updates - Array of {from: string[], to: string} objects
 * @returns {Promise<number>} Total number of rows updated
 */
async function updatePlaceNamesTransaction(updates) {
  let totalUpdated = 0;
  return runInTransaction(async ({ run }) => {
    for (const update of updates) {
      const placeholders = update.from.map(() => '?').join(',');
      const query = `
        UPDATE expenses
        SET place = ?
        WHERE place IN (${placeholders})
      `;
      const result = await run(query, [update.to, ...update.from]);
      totalUpdated += result.changes;
    }

    return totalUpdated;
  });
}

module.exports = {
  getAllPlaceNames,
  updatePlaceNames,
  updatePlaceNamesTransaction
};
