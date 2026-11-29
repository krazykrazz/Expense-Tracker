/**
 * Bank file formats: a minimal CSV reader and the supported bank exports (Wealthsimple, CIBC, RBC), parsed into rows
 * shaped like Plaid transactions with a stable `file:<hash>` key. Merging them is in bankFileImport. No database access.
 */
const crypto = require('crypto');
const { toCents } = require('./plaidMatching');
const { fail: httpFail } = require('./httpError');

/** transaction_id prefix of rows that came from a file (Plaid's own ids never contain ':'). */
const FILE_ID_PREFIX = 'file:';
/** Most transactions one file may hold: years of a household's activity, far below what slows the import. */
const MAX_ROWS = 10000;

/**
 * Minimal RFC 4180 CSV reader: quoted fields, doubled quotes, commas and line breaks inside quotes, CRLF/LF,
 * and a UTF-8 BOM. Returns rows of strings; blank lines are dropped.
 * @param {string} text
 * @returns {string[][]}
 */
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  const input = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quoted) {
      if (ch === '"') {
        if (input[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && input[i + 1] === '\n') i++;
      row.push(field);
      if (row.some(value => value !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  row.push(field);
  if (row.some(value => value !== '')) rows.push(row);
  return rows;
}

const clean = (value) => (value || '').replace(/\s+/g, ' ').trim();
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** A money column as a number; empty is NaN (not 0), so a row without an amount is rejected. */
const amountOf = (value) => (clean(value) === '' ? NaN : Number(clean(value)));
const MASKED_CARD_RE = /^\d{4}\*+\d{4}$/;
const pad2 = (value) => String(value).padStart(2, '0');
/**
 * "11/17/2026" (month first, as RBC writes it) as 2026-11-17. Anything else, including a day-first or impossible date
 * ("17/11/2026"), is returned as is so the row is refused instead of imported with a wrong date.
 */
const slashDate = (value) => {
  const text = clean(value);
  const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
  if (!match) return text;
  const [month, day, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const real = new Date(Date.UTC(year, month - 1, day));
  const valid = real.getUTCFullYear() === year && real.getUTCMonth() === month - 1 && real.getUTCDate() === day;
  return valid ? `${year}-${pad2(month)}-${pad2(day)}` : text;
};

/**
 * Supported exports. `accountType` is the Plaid account type the file must be imported into; `dateKind` says
 * whether the file's date is the purchase date or the posting date. Amounts are converted to Plaid's sign:
 * positive = money out of the account (a purchase), negative = money in.
 * Formats with `columns` have a header row; `headerless` ones are recognised by their first row. A format whose
 * header is shared with other account types (RBC) also has `accepts`, which looks at the first record.
 */
const FORMATS = [
  {
    // Account Type, Account Number (in full), Transaction Date (M/D/YYYY), Cheque Number, Description 1, Description 2,
    // CAD$ (negative = purchase), USD$. Posted transactions only; RBC's date is the transaction date.
    id: 'rbc_credit_card',
    label: 'RBC credit card',
    accountType: 'credit',
    dateKind: 'purchase',
    columns: ['account type', 'account number', 'transaction date', 'description 1', 'description 2', 'cad$'],
    accepts: (record) => /visa|master ?card|credit/i.test(clean(record['account type'])),
    unsupported: 'RBC chequing and savings files are not supported yet: only RBC Visa and Mastercard.',
    amountNote: 'If this is a foreign-currency charge (only the USD$ column filled), delete that line from the file, add it by hand, and import again.',
    toRow: (r) => {
      const description1 = clean(r['description 1']);
      const description2 = clean(r['description 2']);
      return {
        date: slashDate(r['transaction date']),
        amount: -amountOf(r['cad$']),
        currency: 'CAD',
        name: [description1, description2].filter(Boolean).join(' '),
        merchantName: null,
        pending: false,
        accountNumber: clean(r['account number']),
        identity: [description1, description2, r['cheque number']]
      };
    }
  },
  {
    id: 'wealthsimple_credit_card',
    label: 'Wealthsimple credit card',
    accountType: 'credit',
    dateKind: 'purchase',
    columns: ['transaction_date', 'transaction_type', 'status', 'merchant', 'amount'],
    toRow: (r) => {
      const merchant = clean(r.merchant);
      return {
        date: r.transaction_date,
        amount: -amountOf(r.amount),
        currency: r.currency || null,
        name: merchant || clean(r.transaction_type),
        merchantName: merchant || null,
        pending: /^pending$/i.test(clean(r.status)),
        identity: [r.transaction_type, merchant]
      };
    }
  },
  {
    id: 'wealthsimple_chequing',
    label: 'Wealthsimple chequing',
    accountType: 'depository',
    dateKind: 'purchase',
    columns: ['transaction_date', 'transaction_time', 'account_number', 'transaction_type', 'status', 'payee', 'amount'],
    toRow: (r) => {
      const payee = clean(r.payee);
      const kind = clean(r.transaction_sub_type) || clean(r.transaction_type);
      return {
        date: r.transaction_date,
        amount: -amountOf(r.amount),
        currency: r.currency || null,
        name: payee ? `${payee} - ${kind}` : [clean(r.transaction_type), clean(r.transaction_sub_type)].filter(Boolean).join(' - '),
        merchantName: payee || null,
        pending: /^pending$/i.test(clean(r.status)),
        accountNumber: clean(r.account_number),
        identity: [r.transaction_time, r.transaction_type, r.transaction_sub_type, payee]
      };
    }
  },
  {
    // date, description, debit, credit, masked card number; posted transactions only, no header
    id: 'cibc_credit_card',
    label: 'CIBC credit card',
    accountType: 'credit',
    dateKind: 'posted',
    headerless: true,
    detect: (values) => values.length >= 5 && DATE_RE.test(clean(values[0])) && MASKED_CARD_RE.test(clean(values[4])),
    toRow: (values) => {
      const debit = clean(values[2]);
      const credit = clean(values[3]);
      const card = clean(values[4]);
      return {
        date: clean(values[0]),
        // Neither column filled is not a transaction (NaN is rejected by parseBankFile)
        amount: debit !== '' ? amountOf(debit) : -amountOf(credit),
        currency: 'CAD',
        name: clean(values[1]),
        merchantName: null,
        pending: false,
        accountNumber: card,
        identity: [clean(values[1]), card]
      };
    }
  }
];

const SUPPORTED_TEXT = FORMATS.map(f => f.label).join(', ');

/** The file can't be imported: bad input (400). */
const fail = (message) => httpFail(message, 400);

/**
 * Parse a bank CSV export.
 * Each row gets a stable `key` (hash of format, account, date, amount, identity and its occurrence among
 * identical rows), so importing the same file again finds the same rows. The status is not part of the key:
 * a pending row that completes in a later export updates in place.
 * @param {string} text file contents
 * @param {number|string} accountId the bank account it's imported into (part of the key)
 * @returns {{format: string, label: string, accountType: string, dateKind: string, accountNumbers: string[], rows: Array<object>}}
 */
function parseBankFile(text, accountId) {
  if (typeof text !== 'string' || text.trim() === '') throw fail('The file is empty.');
  const lines = parseCsv(text);
  const header = (lines[0] || []).map(name => clean(name).toLowerCase());
  const byHeader = FORMATS.filter(f => f.columns && f.columns.every(name => header.includes(name)));
  let format;
  let records;
  if (byHeader.length > 0) {
    records = lines.slice(1).map(values => Object.fromEntries(header.map((name, i) => [name, values[i] ?? ''])));
    format = byHeader.find(f => !f.accepts || records.length === 0 || f.accepts(records[0]));
    if (!format) throw fail(byHeader[0].unsupported || `Unrecognised file. Supported: ${SUPPORTED_TEXT} CSV exports.`);
  } else {
    format = FORMATS.find(f => f.headerless && lines.length > 0 && f.detect(lines[0]));
    records = lines;
  }
  if (!format) {
    throw fail(`Unrecognised file. Supported: ${SUPPORTED_TEXT} CSV exports.`);
  }
  // Each row is paired against the rows already staged: keep one upload's work bounded
  if (records.length > MAX_ROWS) {
    throw fail(`The file has ${records.length} rows; import at most ${MAX_ROWS} at a time (export a shorter date range).`);
  }

  const seen = new Map();
  const rows = [];
  const accountNumbers = new Set();
  records.forEach((record, index) => {
    const row = format.toRow(record);
    if (!DATE_RE.test(row.date) || !Number.isFinite(row.amount)) {
      throw fail(`Line ${index + (format.headerless ? 1 : 2)} isn't a transaction (date "${row.date}", amount ${Number.isFinite(row.amount) ? 'ok' : 'missing or not a number'}).${format.amountNote ? ` ${format.amountNote}` : ''}`);
    }
    if (row.accountNumber) accountNumbers.add(row.accountNumber);
    row.amount = Math.round(row.amount * 100) / 100;
    const base = [format.id, accountId, row.date, toCents(row.amount), ...row.identity.map(clean)].join('|');
    const occurrence = seen.get(base) || 0;
    seen.set(base, occurrence + 1);
    const { identity, accountNumber, ...rest } = row;
    rows.push({
      ...rest,
      authorizedDate: format.dateKind === 'purchase' ? row.date : null,
      key: `${FILE_ID_PREFIX}${crypto.createHash('sha256').update(`${base}|${occurrence}`).digest('hex').slice(0, 32)}`
    });
  });
  if (rows.length === 0) throw fail('The file has no transactions.');
  return {
    format: format.id, label: format.label, accountType: format.accountType, dateKind: format.dateKind,
    accountNumbers: [...accountNumbers], rows
  };
}

module.exports = { parseCsv, parseBankFile, FORMATS, FILE_ID_PREFIX, MAX_ROWS };
