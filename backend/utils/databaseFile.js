const fs = require('fs');
const sqlite3 = require('sqlite3');
const logger = require('../config/logger');
const { fail } = require('./httpError');

const openDatabase = (file) =>
  new Promise((resolve, reject) => {
    const db = new sqlite3.Database(file, sqlite3.OPEN_READWRITE, (error) => (error ? reject(error) : resolve(db)));
  });

const getRow = (db, sql) =>
  new Promise((resolve, reject) => {
    db.get(sql, (error, row) => (error ? reject(error) : resolve(row)));
  });

const close = (db) => new Promise((resolve) => { db.close(resolve); });

/**
 * Check a database from a backup before it replaces the live one. SQLite opens an empty file, or another program's
 * database, without complaint, and the app would then add its tables to it: all data gone, restore reported as done.
 * @param {string} file - A copy that may be written to (opening a WAL database creates files next to it)
 * @throws {Error} 400 when it is damaged or is not an Expense Tracker database
 */
async function assertUsableDatabase(file) {
  let problem;
  let db;
  try {
    db = await openDatabase(file);
    const { integrity_check: integrity } = await getRow(db, 'PRAGMA integrity_check');
    const expensesTable = await getRow(db, "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'expenses'");
    if (integrity !== 'ok') problem = integrity;
    else if (!expensesTable) problem = 'it has no expenses table';
  } catch (error) {
    problem = error.message;
  } finally {
    if (db) await close(db);
  }

  if (problem) {
    logger.warn('Refused to restore a database', { problem });
    throw fail('The backup does not contain a usable Expense Tracker database. Your current data was not changed.', 400);
  }
}

/** The first `length` bytes of a file as text, without reading the rest (a database can be large). */
async function readFileHeader(file, length) {
  const handle = await fs.promises.open(file, 'r');
  try {
    const buffer = Buffer.alloc(length);
    const { bytesRead } = await handle.read(buffer, 0, length, 0);
    return buffer.toString('utf8', 0, bytesRead);
  } finally {
    await handle.close();
  }
}

module.exports = { assertUsableDatabase, readFileHeader };
