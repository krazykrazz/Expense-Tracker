const sqlite3 = require('sqlite3').verbose();

function createDatabase() {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(':memory:', (error) => {
      if (error) {
        reject(error);
        return;
      }

      db.serialize(() => {
        db.run('PRAGMA foreign_keys = ON');
        db.run(`
          CREATE TABLE payment_methods (
            id INTEGER PRIMARY KEY,
            type TEXT NOT NULL,
            display_name TEXT NOT NULL UNIQUE,
            current_balance REAL DEFAULT 0,
            credit_limit REAL
          )
        `);
        db.run(`
          CREATE TABLE expenses (
            id INTEGER PRIMARY KEY,
            date TEXT NOT NULL,
            posted_date TEXT,
            amount REAL NOT NULL,
            payment_method_id INTEGER,
            original_cost REAL,
            FOREIGN KEY (payment_method_id) REFERENCES payment_methods(id)
          )
        `);
        db.run(`
          CREATE TABLE credit_card_payments (
            id INTEGER PRIMARY KEY,
            payment_method_id INTEGER NOT NULL,
            amount REAL NOT NULL,
            payment_date TEXT NOT NULL,
            FOREIGN KEY (payment_method_id) REFERENCES payment_methods(id)
          )
        `);
        db.run('CREATE INDEX idx_expenses_payment_method_id ON expenses(payment_method_id)');
        db.run('CREATE INDEX idx_cc_payments_method_id ON credit_card_payments(payment_method_id)');
        db.get('SELECT 1', (error) => {
          if (error) {
            reject(error);
          } else {
            resolve(db);
          }
        });
      });
    });
  });
}

function run(db, sql, params = []) {
  return new Promise((resolve, reject) => {
    db.run(sql, params, function(error) {
      if (error) {
        reject(error);
        return;
      }
      resolve(this.lastID);
    });
  });
}

function closeDatabase(db) {
  return new Promise((resolve, reject) => {
    db.close(error => error ? reject(error) : resolve());
  });
}

module.exports = { createDatabase, run, closeDatabase };
