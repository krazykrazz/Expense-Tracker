import React from 'react';
import { formatCurrency } from '../../utils/formatters';
import { loanTypeLabel, summarizeFinancialOverview, cardUtilization, mortgageEquity, formatShare } from '../../utils/financialOverview';
import { MeterBar, utilizationTone } from './FinancialBars';
import './FinancialOverviewSummary.css';

const Block = ({ title, icon, accent, total, testId, children, footer }) => (
  <section className={`fo-summary-block fo-accent-${accent}`} data-testid={testId} aria-label={title}>
    <div className="fo-summary-block-header">
      <h3 className="fo-summary-block-title"><span className="fo-summary-block-icon" aria-hidden="true">{icon}</span>{title}</h3>
      {total != null && <span className="fo-summary-block-total">{total}</span>}
    </div>
    <div className="fo-summary-rows">{children}</div>
    {footer && <div className="fo-summary-footer">{footer}</div>}
  </section>
);

const Row = ({ name, tag, detail, meter, amount, onClick, muted = false }) => (
  <button type="button" className={`fo-summary-row${detail || meter ? '' : ' compact'}`} onClick={onClick} title={`Open ${name}`}>
    <span className="fo-summary-row-text">
      <span className="fo-summary-row-name">{name}{tag && <span className="fo-summary-tag">{tag}</span>}</span>
      {detail && <span className="fo-summary-row-detail">{detail}</span>}
      {meter}
    </span>
    <span className={`fo-summary-row-amount${muted ? ' muted' : ''}`}>{amount}</span>
  </button>
);

const LinkButton = ({ onClick, children }) => (
  <button type="button" className="fo-summary-link" onClick={onClick}>{children}</button>
);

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
  investments,
  highlightLoanIds = [],
  highlightInvestmentIds = [],
  monthLabel,
  onOpenTab,
  onOpenCard,
  onOpenLoan,
  onOpenInvestment
}) => {
  const s = summarizeFinancialOverview({ paymentMethods, loans, investments });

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
          title="Credit cards"
          icon="💳"
          accent="cards"
          testId="overview-cards"
          total={s.cards.length > 0 ? `${formatCurrency(s.cardsOwed)} owed` : null}
          footer={(
            <LinkButton onClick={() => onOpenTab('payment-methods')}>
              {s.otherMethodCount > 0 ? `Other payment methods (${s.otherMethodCount}) · ` : ''}View all →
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
                detail={used !== null ? `${formatShare(used)} of ${formatCurrency(card.credit_limit)} limit` : null}
                meter={used !== null ? (
                  <MeterBar fraction={used} tone={utilizationTone(used)} label={`${formatShare(used)} of the limit used`} />
                ) : null}
                amount={formatCurrency(card.current_balance)}
                onClick={() => onOpenCard(card)}
              />
            );
          })}
        </Block>

        <Block
          title="Loans"
          icon="🏦"
          accent="loans"
          testId="overview-loans"
          total={s.activeLoans.length > 0 ? formatCurrency(s.loansTotal) : null}
          footer={(
            <LinkButton onClick={() => onOpenTab('loans')}>
              {s.paidOffLoanCount > 0 ? `Paid off (${s.paidOffLoanCount}) · ` : ''}View all →
            </LinkButton>
          )}
        >
          {s.activeLoans.length === 0 ? (
            <p className="fo-summary-empty">No active loans</p>
          ) : s.activeLoans.map(loan => {
            const equity = loan.loan_type === 'mortgage' ? mortgageEquity(loan.currentBalance, loan.estimated_property_value) : null;
            const detail = [
              loanTypeLabel(loan.loan_type),
              loan.currentRate > 0 ? `${loan.currentRate}%` : null,
              equity ? `equity ${formatCurrency(equity.amount)} (${formatShare(equity.fraction)})` : null
            ].filter(Boolean).join(' · ');
            return (
              <Row
                key={loan.id}
                name={loan.name}
                detail={detail}
                meter={equity ? <MeterBar fraction={equity.fraction} tone="good" label={`Equity ${formatShare(equity.fraction)} of the property value`} /> : null}
                amount={formatCurrency(loan.currentBalance)}
                onClick={() => onOpenLoan(loan.id)}
              />
            );
          })}
        </Block>

        <Block
          title="Investments"
          icon="📈"
          accent="investments"
          testId="overview-investments"
          total={s.topInvestments.length > 0 ? formatCurrency(s.investmentsTotal) : null}
          footer={<LinkButton onClick={() => onOpenTab('investments')}>View all →</LinkButton>}
        >
          {s.investmentCount === 0 ? (
            <p className="fo-summary-empty">No investments yet</p>
          ) : s.topInvestments.map(investment => (
            <Row
              key={investment.id}
              name={investment.name}
              tag={investment.type}
              amount={formatCurrency(investment.currentValue)}
              onClick={() => onOpenInvestment(investment.id)}
            />
          ))}
          {s.moreInvestmentCount > 0 && (
            <button type="button" className="fo-summary-more" onClick={() => onOpenTab('investments')}>
              +{s.moreInvestmentCount} more
            </button>
          )}
          {s.kidsSavings.length > 0 && (
            <div className="fo-summary-subgroup" data-testid="overview-kids-savings">
              <div className="fo-summary-subgroup-header">
                <span>Kids&apos; savings (RESP)</span>
                <span className="fo-summary-note">Not in net worth · {formatCurrency(s.kidsSavingsTotal)}</span>
              </div>
              {s.kidsSavings.map(investment => (
                <Row
                  key={investment.id}
                  name={investment.name}
                  amount={formatCurrency(investment.currentValue)}
                  muted
                  onClick={() => onOpenInvestment(investment.id)}
                />
              ))}
            </div>
          )}
        </Block>
      </div>
    </div>
  );
};

export default FinancialOverviewSummary;
