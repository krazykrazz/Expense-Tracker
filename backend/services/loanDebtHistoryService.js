const loanBalanceRepository = require('../repositories/loanBalanceRepository');
const loanPaymentRepository = require('../repositories/loanPaymentRepository');
const balanceCalculationService = require('./balanceCalculationService');
const {
  round2, subtractMoneyExact, maxZeroMoneyExact, sumMoneyExact
} = require('../utils/money');

async function getTotalDebtOverTime(buildTotalDebtHistory) {
  const [snapshots, payments] = await Promise.all([
    loanBalanceRepository.getAllSnapshotsWithLoanStatus(),
    loanPaymentRepository.getMonthlyTotalsByLoanForBalance()
  ]);
  const safeSnapshots = snapshots.map(snapshot => {
    const balance = snapshot.exact_remaining_balance ?? snapshot.remaining_balance;
    return Number.isFinite(Number(balance))
      ? snapshot
      : {
        ...snapshot,
        remaining_balance: null,
        exact_remaining_balance: null,
        hasNonFiniteBalance: true
      };
  });
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;
  const mortgages = new Map();
  for (const snapshot of safeSnapshots) {
    if (snapshot.loan_type !== 'mortgage') continue;
    if (!mortgages.has(snapshot.loan_id)) {
      mortgages.set(snapshot.loan_id, {
        loan: {
          id: snapshot.loan_id,
          loan_type: snapshot.loan_type,
          initial_balance: snapshot.initial_balance,
          start_date: snapshot.start_date,
          rate_type: snapshot.rate_type,
          fixed_interest_rate: snapshot.fixed_interest_rate
        },
        snapshots: [],
        monthlyPayments: []
      });
    }
    mortgages.get(snapshot.loan_id).snapshots.push(snapshot);
  }
  for (const payment of payments) {
    mortgages.get(payment.loan_id)?.monthlyPayments.push(payment);
  }
  const mortgageBalances = new Map(await Promise.all(
    [...mortgages].map(async ([loanId, data]) => [
      loanId,
      await balanceCalculationService.getMortgageBalanceTimeline(
        loanId, currentYear, currentMonth, data
      )
    ])
  ));
  return buildTotalDebtHistory(
    safeSnapshots, payments, currentYear, currentMonth, mortgageBalances
  );
}

function buildTotalDebtHistory(snapshots, payments, currentYear, currentMonth, mortgageBalances = new Map()) {
  const monthIndex = (year, month) => year * 12 + (month - 1);
  const currentIndex = monthIndex(currentYear, currentMonth);

  const paymentsByLoan = new Map();
  for (const p of payments) {
    if (!paymentsByLoan.has(p.loan_id)) paymentsByLoan.set(p.loan_id, new Map());
    paymentsByLoan.get(p.loan_id).set(monthIndex(p.year, p.month), {
      total: p.total,
      hasNonFinitePaymentAmount: Boolean(p.hasNonFinitePaymentAmount)
    });
  }

  const snapshotsByLoan = new Map();
  for (const s of snapshots) {
    if (!snapshotsByLoan.has(s.loan_id)) snapshotsByLoan.set(s.loan_id, []);
    snapshotsByLoan.get(s.loan_id).push(s);
  }

  const totals = new Map();
  for (const [loanId, loanSnapshots] of snapshotsByLoan) {
    const byIndex = new Map(loanSnapshots.map(s => [
      monthIndex(s.year, s.month),
      !s.hasNonFiniteBalance &&
        Number.isFinite(Number(s.exact_remaining_balance ?? s.remaining_balance))
        ? s.exact_remaining_balance ?? s.remaining_balance
        : null
    ]));
    const snapshotsByIndex = new Map(loanSnapshots.map(snapshot => [
      monthIndex(snapshot.year, snapshot.month),
      snapshot
    ]));
    const firstIndex = monthIndex(loanSnapshots[0].year, loanSnapshots[0].month);
    const last = loanSnapshots[loanSnapshots.length - 1];
    const lastIndex = monthIndex(last.year, last.month);
    const loanPayments = paymentsByLoan.get(loanId) || new Map();
    const mortgageTimeline = mortgageBalances.get(loanId);
    const lastPaymentIndex = Math.max(-Infinity, ...loanPayments.keys());
    const endIndex = last.is_paid_off
      ? Math.max(lastIndex, lastPaymentIndex)
      : Math.max(lastIndex, currentIndex);

    let balance = '0';
    let balanceIsKnown = true;
    let ignoreAutoSnapshots = false;
    for (let i = firstIndex; i <= endIndex; i++) {
      const snapshot = snapshotsByIndex.get(i);
      const snapshotBalance = snapshot?.exact_remaining_balance ?? snapshot?.remaining_balance;
      const invalidSnapshot = snapshot && (
        snapshot.hasNonFiniteBalance || !Number.isFinite(Number(snapshotBalance))
      );
      const payment = loanPayments.get(i);
      if (snapshot && snapshot.source !== 'auto') {
        if (invalidSnapshot) {
          balance = null;
          balanceIsKnown = false;
          ignoreAutoSnapshots = true;
        } else {
          balance = snapshotBalance;
          balanceIsKnown = true;
          ignoreAutoSnapshots = false;
        }
      } else if (payment?.hasNonFinitePaymentAmount) {
        balance = null;
        balanceIsKnown = false;
        ignoreAutoSnapshots = true;
      } else if (mortgageTimeline?.has(i)) {
        balance = mortgageTimeline.get(i);
        balanceIsKnown = balance != null && Number.isFinite(Number(balance));
        ignoreAutoSnapshots = !balanceIsKnown;
      } else if (invalidSnapshot || ignoreAutoSnapshots) {
        balance = null;
        balanceIsKnown = false;
        ignoreAutoSnapshots = true;
      } else if (snapshot) {
        balance = byIndex.get(i);
        balanceIsKnown = balance != null && Number.isFinite(Number(balance));
      } else if (!balanceIsKnown) {
        balance = null;
        balanceIsKnown = false;
      } else {
        balance = maxZeroMoneyExact(subtractMoneyExact(balance, payment?.total || '0'));
      }

      const entry = totals.get(i) || { total: '0', count: 0, hasUnknownBalance: false };
      if (!balanceIsKnown) {
        entry.hasUnknownBalance = true;
      } else {
        entry.total = sumMoneyExact([entry.total, balance]);
        if (balance > 0) entry.count += 1;
      }
      totals.set(i, entry);
    }
  }

  return [...totals.keys()].sort((a, b) => a - b).map(i => ({
    year: Math.floor(i / 12),
    month: (i % 12) + 1,
    total_debt: totals.get(i).hasUnknownBalance ? null : round2(totals.get(i).total),
    loan_count: totals.get(i).hasUnknownBalance ? null : totals.get(i).count
  }));
}

async function getYearEndLoansWithAccruedMortgageBalances(yearEndLoans, year) {
  const autoMortgages = yearEndLoans.filter(loan =>
    loan.loan_type === 'mortgage' && loan.source === 'auto'
  );
  if (autoMortgages.length === 0) return yearEndLoans;

  const invalidLoanIds = new Set();
  const loanIds = autoMortgages.map(loan => loan.loan_id);
  const [snapshots, monthlyPayments] = await Promise.all([
    loanBalanceRepository.getAllSnapshotsWithLoanStatus({
      loanIds, throughYear: year, throughMonth: 12
    }),
    loanPaymentRepository.getMonthlyTotalsByLoanForBalance({
      loanIds, throughYear: year, throughMonth: 12
    })
  ]);
  const mortgageData = new Map(autoMortgages.map(loan => [loan.loan_id, {
    loan: {
      id: loan.loan_id,
      loan_type: loan.loan_type,
      initial_balance: loan.initial_balance,
      start_date: loan.start_date,
      rate_type: loan.rate_type,
      fixed_interest_rate: loan.fixed_interest_rate
    },
    snapshots: [],
    monthlyPayments: []
  }]));
  const snapshotsByLoan = new Map(loanIds.map(id => [id, []]));
  const paymentsByLoan = new Map(loanIds.map(id => [id, []]));
  for (const snapshot of snapshots) {
    snapshotsByLoan.get(snapshot.loan_id)?.push(snapshot);
  }
  for (const payment of monthlyPayments) {
    paymentsByLoan.get(payment.loan_id)?.push(payment);
  }

  const timelines = new Map();
  for (const loan of autoMortgages) {
    const targetIndex = year * 12 + loan.month - 1;
    const snapshotsForLoan = snapshotsByLoan.get(loan.loan_id) || [];
    const startIndex = loan.start_date
      ? Number(loan.start_date.slice(0, 4)) * 12 +
        Number(loan.start_date.slice(5, 7)) - 1
      : targetIndex;
    const trustedAnchors = snapshotsForLoan.filter(snapshot => {
      const index = snapshot.year * 12 + snapshot.month - 1;
      const balance = snapshot.exact_remaining_balance ?? snapshot.remaining_balance;
      return index <= targetIndex &&
        isFiniteMoneyAmount(balance) &&
        (snapshot.source !== 'auto' || snapshot.exact_remaining_balance != null);
    });
    const anchor = trustedAnchors.reduce((latest, snapshot) =>
      !latest || snapshot.year * 12 + snapshot.month > latest.year * 12 + latest.month
        ? snapshot
        : latest, null);
    const anchorIndex = anchor ? anchor.year * 12 + anchor.month - 1 : null;
    const latestValidManualIndex = snapshotsForLoan.reduce((latest, snapshot) => {
      const index = snapshot.year * 12 + snapshot.month - 1;
      const balance = snapshot.exact_remaining_balance ?? snapshot.remaining_balance;
      return snapshot.source !== 'auto' && index <= targetIndex &&
        isFiniteMoneyAmount(balance)
        ? Math.max(latest, index)
        : latest;
    }, -Infinity);
    const invalidHistoryStartIndex = latestValidManualIndex === -Infinity
      ? startIndex - 1
      : latestValidManualIndex;
    const relevantInvalidSnapshot = snapshotsForLoan.some(snapshot => {
      const index = snapshot.year * 12 + snapshot.month - 1;
      const balance = snapshot.exact_remaining_balance ?? snapshot.remaining_balance;
      return index <= targetIndex &&
        index > invalidHistoryStartIndex &&
        !isFiniteMoneyAmount(balance);
    });
    const paymentsForLoan = paymentsByLoan.get(loan.loan_id) || [];
    const relevantInvalidPayment = paymentsForLoan.some(payment => {
      const index = payment.year * 12 + payment.month - 1;
      return index <= targetIndex &&
        index > latestValidManualIndex &&
        (payment.hasNonFinitePaymentAmount || !isFiniteMoneyAmount(payment.total));
    });
    const invalidOpeningBalance = latestValidManualIndex === -Infinity &&
      !isFiniteMoneyAmount(loan.initial_balance);
    if (relevantInvalidSnapshot || relevantInvalidPayment || invalidOpeningBalance) {
      invalidLoanIds.add(loan.loan_id);
      continue;
    }

    const data = mortgageData.get(loan.loan_id);
    data.snapshots = snapshotsForLoan.filter(snapshot => {
      const index = snapshot.year * 12 + snapshot.month - 1;
      const balance = snapshot.exact_remaining_balance ?? snapshot.remaining_balance;
      return index <= targetIndex && isFiniteMoneyAmount(balance);
    });
    data.monthlyPayments = paymentsForLoan.filter(payment => {
      const index = payment.year * 12 + payment.month - 1;
      return index <= targetIndex &&
        index > (anchorIndex ?? -Infinity) &&
        !payment.hasNonFinitePaymentAmount &&
        isFiniteMoneyAmount(payment.total);
    });
    timelines.set(loan.loan_id, await balanceCalculationService.getMortgageBalanceTimeline(
      loan.loan_id, year, loan.month, { ...data, targetOnly: true }
    ));
  }
  return yearEndLoans.map(loan => {
    if (invalidLoanIds.has(loan.loan_id)) {
      return { ...loan, hasNonFiniteBalance: true };
    }
    const timeline = timelines.get(loan.loan_id);
    const exactBalance = timeline?.get(year * 12 + loan.month - 1);
    return exactBalance === undefined ? loan : { ...loan, exact_remaining_balance: exactBalance };
  });
}

const isFiniteMoneyAmount = value => value != null && Number.isFinite(Number(value));

module.exports = {
  getTotalDebtOverTime,
  buildTotalDebtHistory,
  getYearEndLoansWithAccruedMortgageBalances
};
