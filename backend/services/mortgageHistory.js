/**
 * Mortgage history as the balance walks need it: snapshots and payments keyed by month index, with the
 * months whose stored values can't be used marked as invalid.
 */

const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const {
  sumMoneyExact, subtractMoneyExact, maxZeroMoneyExact, isFiniteMoneyAmount
} = require('../utils/money');

const monthIndex = (year, month) => year * 12 + (month - 1);
const dateIndex = (isoDate) => {
  const [year, month] = isoDate.split('-').map(Number);
  return monthIndex(year, month);
};
const currentIndex = () => {
  const now = new Date();
  return monthIndex(now.getFullYear(), now.getMonth() + 1);
};
const indexToYearMonth = (index) => ({ year: Math.floor(index / 12), month: (index % 12) + 1 });

const snapshotBalance = (snapshot) => snapshot.exact_remaining_balance ?? snapshot.remaining_balance;

/** @returns {Array<{year: number, month: number, rate: number}>} Months where the recorded rate changes */
function getMortgageRateChanges(snapshots) {
  const changes = [];
  let previousRate = null;
  for (const snapshot of snapshots) {
    if (snapshot.rate != null && (previousRate === null || snapshot.rate !== previousRate)) {
      changes.push({ year: snapshot.year, month: snapshot.month, rate: snapshot.rate });
    }
    previousRate = snapshot.rate;
  }
  return changes;
}

/**
 * Rate in effect at a month when no snapshot gives one: the latest snapshot on or before
 * that month, then the loan's fixed rate.
 */
function fallbackRate(loan, snapshots, index) {
  let rate = null;
  for (const snap of snapshots) {
    if (monthIndex(snap.year, snap.month) <= index) rate = snap.rate;
  }
  if (rate == null && loan.fixed_interest_rate != null) rate = loan.fixed_interest_rate;
  return rate;
}

/** Initial balance less the payments made before the loan's start month; null when one of them is invalid. */
function initialBalanceAtStart(loan, history, throughIndex) {
  const amounts = [];
  for (const [index, payments] of history.paymentsByIndex) {
    if (index >= history.startIndex || index > throughIndex) continue;
    if (payments.some(payment => !isFiniteMoneyAmount(payment.amount))) return null;
    amounts.push(...payments.map(payment => payment.amount));
  }
  return maxZeroMoneyExact(subtractMoneyExact(loan.initial_balance, sumMoneyExact(amounts)));
}

function indexSnapshots(loan, snapshots) {
  const snapshotByIndex = new Map();
  const invalidSnapshotIndexes = new Set();
  for (const snapshot of snapshots) {
    const index = monthIndex(snapshot.year, snapshot.month);
    snapshotByIndex.set(index, snapshot);
    if (snapshot.hasNonFiniteBalance || !isFiniteMoneyAmount(snapshotBalance(snapshot))) {
      invalidSnapshotIndexes.add(index);
    }
  }
  return {
    snapshots,
    snapshotByIndex,
    invalidSnapshotIndexes,
    rateChangeIndexes: new Set(
      getMortgageRateChanges(snapshots).map(({ year, month }) => monthIndex(year, month))
    ),
    startIndex: loan.start_date ? dateIndex(loan.start_date) : currentIndex(),
    rateType: loan.rate_type || null
  };
}

/** Load a mortgage's full history, with individual payments oldest first. */
async function loadMortgageHistory(loan) {
  const snapshots = await loanBalanceRepository.getBalanceHistory(loan.id);
  const payments = [...await loanPaymentRepository.findByLoanOrdered(loan.id)].reverse();

  const paymentsByIndex = new Map();
  const invalidPaymentIndexes = new Set();
  for (const payment of payments) {
    const index = dateIndex(payment.payment_date);
    if (!paymentsByIndex.has(index)) paymentsByIndex.set(index, []);
    paymentsByIndex.get(index).push(payment);
    if (!isFiniteMoneyAmount(payment.amount)) invalidPaymentIndexes.add(index);
  }

  return { ...indexSnapshots(loan, snapshots), payments, paymentsByIndex, invalidPaymentIndexes };
}

/** Index history the caller already loaded, where payments are monthly totals. */
function indexMonthlyMortgageHistory(loan, snapshots, monthlyPayments) {
  const paymentsByIndex = new Map();
  const invalidPaymentIndexes = new Set();
  for (const payment of monthlyPayments) {
    const index = monthIndex(payment.year, payment.month);
    if (payment.hasNonFinitePaymentAmount) {
      invalidPaymentIndexes.add(index);
    } else {
      paymentsByIndex.set(index, [{ amount: payment.total }]);
    }
  }

  return { ...indexSnapshots(loan, snapshots), paymentsByIndex, invalidPaymentIndexes };
}

module.exports = {
  monthIndex,
  dateIndex,
  currentIndex,
  indexToYearMonth,
  snapshotBalance,
  getMortgageRateChanges,
  fallbackRate,
  initialBalanceAtStart,
  loadMortgageHistory,
  indexMonthlyMortgageHistory
};
