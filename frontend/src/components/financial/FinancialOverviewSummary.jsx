import React from 'react';
import { formatCurrency } from '../../utils/formatters';
import { loanTypeLabel, summarizeFinancialOverview } from '../../utils/financialOverview';
import './FinancialOverviewSummary.css';

const UpdateNeeded = () => <span className="fo-summary-update" data-testid="overview-update-needed">Update needed</span>;

const Block = ({ title, total, testId, children, footer }) => (
  <section className="fo-summary-block" data-testid={testId} aria-label={title}>
    <div className="fo-summary-block-header">
      <h3 className="fo-summary-block-title">{title}</h3>
      {total != null && <span className="fo-summary-block-total">{total}</span>}
    </div>
    <div className="fo-summary-rows">{children}</div>
    {footer && <div className="fo-summary-footer">{footer}</div>}
  </section>
);

const Row = ({ name, detail, amount, onClick, flag, muted = false }) => (
  <button type="button" className="fo-summary-row" onClick={onClick} title={`Open ${name}`}>
    <span className="fo-summary-row-text">
      <span className="fo-summary-row-name">{name}{flag}</span>
      {detail && <span className="fo-summary-row-detail">{detail}</span>}
    </span>
    <span className={`fo-summary-row-amount${muted ? ' muted' : ''}`}>{amount}</span>
  </button>
);

const LinkButton = ({ onClick, children }) => (
  <button type="button" className="fo-summary-link" onClick={onClick}>{children}</button>
);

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
  onOpenTab,
  onOpenCard,
  onOpenLoan,
  onOpenInvestment
}) => {
  const s = summarizeFinancialOverview({ paymentMethods, loans, investments });

  return (
    <div className="fo-summary-grid" data-testid="financial-overview-summary">
      <Block
        title="Credit cards"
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
        ) : s.cards.map(card => (
          <Row
            key={card.id}
            name={card.display_name}
            detail={card.credit_limit > 0 ? `of ${formatCurrency(card.credit_limit)} limit` : null}
            amount={formatCurrency(card.current_balance)}
            onClick={() => onOpenCard(card)}
          />
        ))}
      </Block>

      <Block
        title="Loans"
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
        ) : s.activeLoans.map(loan => (
          <Row
            key={loan.id}
            name={loan.name}
            detail={[loanTypeLabel(loan.loan_type), loan.currentRate > 0 ? `${loan.currentRate}%` : null].filter(Boolean).join(' · ')}
            amount={formatCurrency(loan.currentBalance)}
            flag={highlightLoanIds.includes(loan.id) ? <UpdateNeeded /> : null}
            onClick={() => onOpenLoan(loan.id)}
          />
        ))}
      </Block>

      <Block
        title="Investments"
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
            detail={investment.type}
            amount={formatCurrency(investment.currentValue)}
            flag={highlightInvestmentIds.includes(investment.id) ? <UpdateNeeded /> : null}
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
                flag={highlightInvestmentIds.includes(investment.id) ? <UpdateNeeded /> : null}
                onClick={() => onOpenInvestment(investment.id)}
              />
            ))}
          </div>
        )}
      </Block>
    </div>
  );
};

export default FinancialOverviewSummary;
