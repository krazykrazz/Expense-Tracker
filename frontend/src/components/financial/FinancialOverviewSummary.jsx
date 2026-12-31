import React, { useState } from 'react';
import { formatCurrency, formatCAD } from '../../utils/formatters';
import { loanTypeLabel, summarizeFinancialOverview, cardUtilization, mortgageEquity, formatShare, investmentTag } from '../../utils/financialOverview';
import { useBankAccountLinks } from '../../hooks/useBankAccountLinks';
import { useInvestmentBankLinks } from '../../hooks/useInvestmentBankLinks';
import { useCardBalanceChecks } from '../../hooks/useCardBalanceChecks';
import { openBankImport } from '../../services/plaidApi';
import { cardBalanceProps } from '../bank-import/cardBalanceCheck';
import { bankBalanceOf, bankBalanceText, bankBalanceTitle, formatBankTime, sharedBankTime, sharedBankNote } from '../bank-import/bankBalanceUtils';
import BankLinkedBadge from '../bank-import/BankLinkedBadge';
import { MeterBar, utilizationTone } from './FinancialBars';
import './FinancialOverviewSummary.css';

const Block = ({ title, icon, total, testId, note, children, footer }) => (
  <section className="fo-summary-block" data-testid={testId} aria-label={title}>
    <div className="fo-summary-block-header">
      <h3 className="fo-summary-block-title"><span className="fo-summary-block-icon" aria-hidden="true">{icon}</span>{title}</h3>
      {total != null && <span className="fo-summary-block-total">{total}</span>}
    </div>
    {note && <p className="fo-summary-block-note" data-testid={`${testId}-note`}>{note}</p>}
    <div className="fo-summary-rows">{children}</div>
    {footer && <div className="fo-summary-footer">{footer}</div>}
  </section>
);

/**
 * @param {{badge?: React.ReactNode, amountProps?: {className?: string, attrs?: object, srText?: string|null},
 *   detailTitle?: string, detailStale?: boolean, extra?: string}} props amountProps: the bank check
 *   pill (cardBalanceProps); extra: a last line under the meter (a mortgage's equity)
 */
const Row = ({ name, tag, badge, detail, detailTitle, detailStale = false, meter, extra, amount, amountProps, onClick, muted = false }) => (
  <button type="button" className={`fo-summary-row${detail || meter || extra ? '' : ' compact'}`} onClick={onClick} title={`Open ${name}`}>
    <span className="fo-summary-row-text">
      <span className="fo-summary-row-name">
        <span className="fo-summary-row-title">{name}</span>
        <span className="fo-summary-row-marks">{tag && <span className="fo-summary-tag">{tag}</span>}{badge}</span>
      </span>
      {detail && (
        <span className={`fo-summary-row-detail${detailStale ? ' stale' : ''}`} title={detailTitle}>{detail}</span>
      )}
      {meter}
      {extra && <span className="fo-summary-row-detail">{extra}</span>}
    </span>
    <span className={`fo-summary-row-amount${muted ? ' muted' : ''}${amountProps?.className || ''}`} {...(amountProps?.attrs || {})}>
      {amount}
      {amountProps?.srText && <span className="sr-only">{amountProps.srText}</span>}
    </span>
  </button>
);

const LinkButton = ({ onClick, children }) => (
  <button type="button" className="fo-summary-link" onClick={onClick}>{children}</button>
);

const formatLoanBalance = (balance) =>
  balance != null && Number.isFinite(Number(balance)) ? formatCurrency(balance) : '—';

/**
 * "N to update for <month>": the loans and investments the monthly reminder is waiting for, each a button that opens
 * the item, so the Overview says it once instead of flagging rows.
 */
const UpdateStrip = ({ items, monthLabel }) => {
  if (items.length === 0) return null;
  return (
    <div className="fo-update-strip" role="status" data-testid="overview-update-strip">
      <span className="fo-update-strip-title">
        {items.length} to update{monthLabel ? ` for ${monthLabel}` : ''}:
      </span>
      {items.map(item => (
        <button key={`${item.kind}-${item.id}`} type="button" className="fo-update-strip-item" onClick={item.onOpen}>
          {item.name} <span className="fo-update-strip-what">{item.what}</span>
        </button>
      ))}
    </div>
  );
};

/**
 * The Overview tab of the Financial Overview: each area's total and its main items, so everything is visible at a
 * glance without scrolling; the full lists are in the other tabs. Built from data the modal already loads.
 */
const FinancialOverviewSummary = ({
  paymentMethods,
  loans,
  loansTotal,
  investments,
  trackedAccounts = [],
  highlightLoanIds = [],
  highlightInvestmentIds = [],
  monthLabel,
  onOpenTab,
  onOpenCard,
  onOpenLoan,
  onOpenInvestment
}) => {
  const s = summarizeFinancialOverview({ paymentMethods, loans, investments });
  const displayedLoansTotal = loansTotal === undefined ? s.loansTotal : loansTotal;
  const bankLinks = useBankAccountLinks();
  const investmentLinks = useInvestmentBankLinks();
  const balanceChecks = useCardBalanceChecks(paymentMethods);
  // Kids' savings (RESPs) are collapsed to one line: they are not in net worth and five rows of them crowded the card
  const [kidsOpen, setKidsOpen] = useState(false);

  // Debit accounts are always listed (with the bank balance when linked); cash and cheque aren't managed, so they stay
  // a count. Any other method with a bank balance is listed too.
  const bankAccounts = (paymentMethods || [])
    .filter(m => m.is_active && m.type !== 'credit_card')
    .map(m => ({ method: m, balance: bankBalanceOf(bankLinks.get(m.id)) }))
    .filter(a => a.balance || a.method.type === 'debit');
  const linkedAccounts = bankAccounts.filter(a => a.balance);
  // Savings accounts set to show their balance (Connections): listed with the bank accounts and counted in net worth
  const trackedBalances = trackedAccounts.map(account => ({ account, balance: bankBalanceOf([account]) }));
  const bankTotal = linkedAccounts.reduce((sum, a) => sum + a.balance.total, 0)
    + trackedBalances.reduce((sum, t) => sum + (t.balance?.total ?? 0), 0);
  const hasBalances = linkedAccounts.length > 0 || trackedBalances.some(t => t.balance);
  const unlistedOtherCount = s.otherMethodCount - bankAccounts.length;
  const bankWhen = (balance) => [
    balance.asOf ? `as of ${formatBankTime(balance.asOf)}` : null,
    balance.stale ? 'may be out of date' : null
  ].filter(Boolean).join(' · ') || null;

  // When several balances are from the same minute, say so once instead of on every row (see sharedBankTime)
  const sharedAccountsTime = sharedBankTime([...linkedAccounts.map(a => a.balance), ...trackedBalances.map(t => t.balance)]);
  const investmentBalance = (investment) => bankBalanceOf(investmentLinks.get(investment.id));
  const sharedInvestmentTime = sharedBankTime([...s.topInvestments, ...s.kidsSavings].map(investmentBalance));
  // `undefined` for "now": bankBalanceText defaults it
  const investmentLine = (balance) => bankBalanceText(balance, undefined, { shared: !!sharedInvestmentTime });

  const toUpdate = [
    ...(loans || []).filter(l => !l.is_paid_off && highlightLoanIds.includes(l.id))
      .map(l => ({ kind: 'loan', id: l.id, name: l.name, what: 'balance', onOpen: () => onOpenLoan(l.id) })),
    ...(investments || []).filter(i => highlightInvestmentIds.includes(i.id))
      .map(i => ({ kind: 'investment', id: i.id, name: i.name, what: 'value', onOpen: () => onOpenInvestment(i.id) }))
  ];

  return (
    <div className="fo-summary" data-testid="financial-overview-summary">
      <UpdateStrip items={toUpdate} monthLabel={monthLabel} />
      <div className="fo-summary-grid">
        <Block
          title={bankAccounts.length > 0 || trackedAccounts.length > 0 ? 'Cards & accounts' : 'Credit cards'}
          icon="💳"
          testId="overview-cards"
          total={s.cards.length > 0 ? `${formatCurrency(s.cardsOwed)} owed` : null}
          footer={(
            <LinkButton onClick={() => onOpenTab('payment-methods')}>
              {unlistedOtherCount > 0 ? `Other payment methods (${unlistedOtherCount}) · ` : ''}View all →
            </LinkButton>
          )}
        >
          {s.cards.length === 0 ? (
            <p className="fo-summary-empty">No credit cards</p>
          ) : s.cards.map(card => {
            const used = cardUtilization(card.current_balance, card.credit_limit);
            return (
              <Row
                key={card.id}
                name={card.display_name}
                badge={<BankLinkedBadge accounts={bankLinks.get(card.id)} name={card.display_name} attentionOnly />}
                // The bar is the one visible encoding of how much of the limit is used; the figure is on hover
                meter={used !== null ? (
                  <MeterBar fraction={used} tone={utilizationTone(used)} label={`${formatShare(used)} of the ${formatCurrency(card.credit_limit)} limit used`} />
                ) : null}
                amount={formatCurrency(card.current_balance)}
                // The bank check, as everywhere else: green when the balance matches the bank, orange when it differs
                // (the hover text says by how much and why), nothing for a card that isn't linked to a bank
                amountProps={cardBalanceProps(balanceChecks.get(card.id))}
                onClick={() => onOpenCard(card)}
              />
            );
          })}
          {(bankAccounts.length > 0 || trackedAccounts.length > 0) && (
            <div className="fo-summary-subgroup" data-testid="overview-bank-accounts">
              <div className="fo-summary-subgroup-header">
                <span>Bank accounts</span>
                {hasBalances && (
                  <span className="fo-summary-note">
                    In the bank · {formatCAD(bankTotal)}{sharedAccountsTime ? ` · as of ${sharedAccountsTime.when}${sharedAccountsTime.stale ? ' (may be out of date)' : ''}` : ''}
                  </span>
                )}
              </div>
              {bankAccounts.map(({ method, balance }) => {
                if (balance) {
                  return (
                    <Row
                      key={method.id}
                      name={method.display_name}
                      badge={<BankLinkedBadge accounts={bankLinks.get(method.id)} name={method.display_name} attentionOnly />}
                      detail={sharedAccountsTime ? null : bankWhen(balance)}
                      detailTitle={bankBalanceTitle(balance)}
                      detailStale={balance.stale}
                      amount={formatCAD(balance.total)}
                      onClick={() => onOpenTab('payment-methods')}
                    />
                  );
                }
                // Two different reasons for no figure, which "No bank balance" ran together
                const linked = (bankLinks.get(method.id) || []).length > 0;
                return (
                  <Row
                    key={method.id}
                    name={method.display_name}
                    badge={<BankLinkedBadge accounts={bankLinks.get(method.id)} name={method.display_name} attentionOnly />}
                    amount={linked ? 'No balance yet' : 'Not linked'}
                    amountProps={{
                      className: '',
                      attrs: {
                        title: linked
                          ? "Linked to a bank account, but the bank hasn't sent a balance for it (or its accounts can't be added together)"
                          : 'Not linked to a bank account (Bank Import → Connections)'
                      }
                    }}
                    muted
                    onClick={() => onOpenTab('payment-methods')}
                  />
                );
              })}
              {trackedBalances.map(({ account, balance }) => {
                const name = `${account.accountName}${account.mask ? ` ••${account.mask}` : ''}`;
                if (!balance) {
                  return (
                    <Row
                      key={`bank-${account.accountId}`}
                      name={name}
                      detail={account.institutionName}
                      amount="No balance yet"
                      amountProps={{ className: '', attrs: { title: "The bank hasn't sent a balance for this account yet" } }}
                      muted
                      onClick={() => openBankImport('connections')}
                    />
                  );
                }
                return (
                  <Row
                    key={`bank-${account.accountId}`}
                    name={name}
                    detail={[account.institutionName, sharedAccountsTime ? null : bankWhen(balance)].filter(Boolean).join(' · ')}
                    detailTitle={`${bankBalanceTitle(balance)}\nCounted in net worth`}
                    detailStale={balance.stale && !sharedAccountsTime}
                    amount={formatCAD(balance.total)}
                    onClick={() => openBankImport('connections')}
                  />
                );
              })}
            </div>
          )}
        </Block>

        <Block
          title="Loans"
          icon="🏦"
          testId="overview-loans"
          total={s.activeLoans.length > 0 ? formatLoanBalance(displayedLoansTotal) : null}
          footer={(
            <LinkButton onClick={() => onOpenTab('loans')}>
              {s.paidOffLoanCount > 0 ? `Paid off (${s.paidOffLoanCount}) · ` : ''}View all →
            </LinkButton>
          )}
        >
          {s.activeLoans.length === 0 ? (
            <p className="fo-summary-empty">No active loans</p>
          ) : s.activeLoans.map(loan => {
            const equity = loan.loan_type === 'mortgage'
              ? mortgageEquity(loan.currentBalance, loan.estimated_property_value, loan.currentEquity)
              : null;
            // Type and rate on one line, the equity under its bar, instead of one long line that wrapped mid-phrase
            const detail = [
              loanTypeLabel(loan.loan_type),
              loan.currentRate > 0 ? `${loan.currentRate}%` : null
            ].filter(Boolean).join(' · ');
            return (
              <Row
                key={loan.id}
                name={loan.name}
                detail={detail}
                meter={equity ? <MeterBar fraction={equity.fraction} tone="good" label={`Equity ${formatShare(equity.fraction)} of the property value`} /> : null}
                extra={equity ? `Equity ${formatCurrency(equity.amount)}` : null}
                amount={formatLoanBalance(loan.currentBalance)}
                onClick={() => onOpenLoan(loan.id)}
              />
            );
          })}
        </Block>

        <Block
          title="Investments"
          icon="📈"
          testId="overview-investments"
          total={s.topInvestments.length > 0 ? formatCurrency(s.investmentsTotal) : null}
          note={sharedInvestmentTime ? sharedBankNote(sharedInvestmentTime) : null}
          footer={<LinkButton onClick={() => onOpenTab('investments')}>View all →</LinkButton>}
        >
          {s.investmentCount === 0 ? (
            <p className="fo-summary-empty">No investments yet</p>
          ) : s.topInvestments.map(investment => {
            const accounts = investmentLinks.get(investment.id);
            const balance = investmentBalance(investment);
            return (
              <Row
                key={investment.id}
                name={investment.name}
                tag={investmentTag(investment)}
                badge={<BankLinkedBadge accounts={accounts} name={investment.name} balanceOnly attentionOnly />}
                detail={balance ? investmentLine(balance) : null}
                detailTitle={balance ? bankBalanceTitle(balance) : undefined}
                detailStale={balance?.stale}
                amount={formatCurrency(investment.currentValue)}
                onClick={() => onOpenInvestment(investment.id)}
              />
            );
          })}
          {s.moreInvestmentCount > 0 && (
            <button type="button" className="fo-summary-more" onClick={() => onOpenTab('investments')}>
              +{s.moreInvestmentCount} more
            </button>
          )}
          {s.kidsSavings.length > 0 && (
            <div className="fo-summary-subgroup" data-testid="overview-kids-savings">
              <button
                type="button"
                className="fo-summary-subgroup-toggle"
                aria-expanded={kidsOpen}
                onClick={() => setKidsOpen(open => !open)}
              >
                <span className="fo-summary-chevron" aria-hidden="true">{kidsOpen ? '▾' : '▸'}</span>
                <span>Kids&apos; savings ({s.kidsSavings.length} RESP{s.kidsSavings.length === 1 ? '' : 's'})</span>
                <span className="fo-summary-note">Not in net worth · {formatCurrency(s.kidsSavingsTotal)}</span>
              </button>
              {kidsOpen && s.kidsSavings.map(investment => {
                const accounts = investmentLinks.get(investment.id);
                const balance = investmentBalance(investment);
                return (
                  <Row
                    key={investment.id}
                    name={investment.name}
                    badge={<BankLinkedBadge accounts={accounts} name={investment.name} balanceOnly attentionOnly />}
                    detail={balance ? investmentLine(balance) : null}
                    detailTitle={balance ? bankBalanceTitle(balance) : undefined}
                    detailStale={balance?.stale}
                    amount={formatCurrency(investment.currentValue)}
                    muted
                    onClick={() => onOpenInvestment(investment.id)}
                  />
                );
              })}
            </div>
          )}
        </Block>
      </div>
    </div>
  );
};

export default FinancialOverviewSummary;
