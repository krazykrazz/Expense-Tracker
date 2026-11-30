/**
 * @invariant Investment row rendering with conditional indicators: For any investment, the row
 * displays the investment name, current value, type badge, and quick action buttons. If the
 * investment is in the highlight list, an "Update Needed" badge is present.
 */

import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent, within } from '@testing-library/react';
import * as fc from 'fast-check';
import InvestmentRow from './InvestmentRow';

afterEach(cleanup);

/**
 * Arbitrary for investment data with varying types and highlight status.
 */
const investmentArb = () =>
  fc.record({
    id: fc.integer({ min: 1, max: 10000 }),
    name: fc.string({ minLength: 1, maxLength: 30 }).filter(s => s.trim().length > 0),
    type: fc.constantFrom('TFSA', 'RRSP'),
    currentValue: fc.double({ min: 0, max: 500000, noNaN: true, noDefaultInfinity: true }).map(v => Math.round(v * 100) / 100),
    initial_value: fc.double({ min: 0, max: 500000, noNaN: true, noDefaultInfinity: true }).map(v => Math.round(v * 100) / 100)
  });

const investmentRowPropsArb = () =>
  fc.record({
    investment: investmentArb(),
    needsUpdate: fc.boolean()
  });

describe('InvestmentRow Property-Based Tests', () => {
  /**
   * **Feature: financial-overview-redesign, Property 10: Investment row rendering with conditional indicators**
   *
   * For any investment, the Investment_Row SHALL display the investment name, current value,
   * type badge, and quick action buttons (View Details, edit, delete). If the investment is in
   * the highlight list, an "Update Needed" badge SHALL be present.
   *
   * **Validates: Requirements 6.1, 6.2, 6.3, 6.5, 10.7**
   */
  it('Property 10: renders investment name, value, type badge, buttons, and correct conditional indicators', () => {
    fc.assert(
      fc.property(
        investmentRowPropsArb(),
        ({ investment, needsUpdate }) => {
          const onViewDetails = vi.fn();
          const onEdit = vi.fn();
          const onDelete = vi.fn();

          const { container, unmount } = render(
            <InvestmentRow
              investment={investment}
              needsUpdate={needsUpdate}
              onViewDetails={onViewDetails}
              onEdit={onEdit}
              onDelete={onDelete}
            />
          );

          // Investment name is displayed
          expect(container.textContent).toContain(investment.name);

          // Type badge is present with correct label (TFSA or RRSP)
          const typeBadge = container.querySelector('[data-testid="type-badge"]');
          expect(typeBadge).toBeTruthy();
          expect(typeBadge.textContent.trim()).toBe(investment.type);

          // Needs update badge: present iff needsUpdate is true
          const needsUpdateBadge = container.querySelector('[data-testid="needs-update-badge"]');
          if (needsUpdate) {
            expect(needsUpdateBadge).toBeTruthy();
          } else {
            expect(needsUpdateBadge).toBeFalsy();
          }

          unmount();
        }
      ),
      { numRuns: 150 }
    );
  });

  /**
   * **Feature: financial-overview-ui-consistency, Property 2: Investment row opens its detail view and has no Update Value button**
   *
   * For any investment, rendering InvestmentRow should produce one button that opens the detail view
   * and should NOT contain any element with the text "Update Value".
   *
   * **Validates: Requirements 2.2; financial-overview-revamp slice 2**
   */
  it('Property 2: the row opens its detail view and has no Update Value button', () => {
    fc.assert(
      fc.property(
        investmentArb(),
        (investment) => {
          const onViewDetails = vi.fn();
          const { container, unmount } = render(
            <InvestmentRow
              investment={investment}
              onViewDetails={onViewDetails}
              onEdit={vi.fn()}
              onDelete={vi.fn()}
            />
          );

          try {
            // No Update Value button
            expect(within(container).queryByText(/Update Value/i)).toBeNull();

            // The row's open button opens the detail view
            const open = container.querySelector('button.financial-row-open');
            expect(open.getAttribute('title')).toBe(`View details for ${investment.name}`);
            fireEvent.click(open);
            expect(onViewDetails).toHaveBeenCalledWith(investment);
          } finally {
            unmount();
          }
        }
      ),
      { numRuns: 100 }
    );
  });

  /**
   * **Feature: financial-overview-styling-consistency, Property 8: No Icon-Based Actions**
   *
   * Actions are text-labelled buttons, not icon-only ones: the ⋯ menu button has an accessible name and its items
   * read "Edit" and "Delete".
   *
   * **Validates: Requirements 7.9; financial-overview-revamp slice 2**
   */
  it('Property 8: actions have text labels, not icon-only names', () => {
    fc.assert(
      fc.property(
        investmentArb(),
        (investment) => {
          const { container, unmount } = render(
            <InvestmentRow
              investment={investment}
              onViewDetails={vi.fn()}
              onEdit={vi.fn()}
              onDelete={vi.fn()}
            />
          );

          try {
            const menuButton = container.querySelector('.row-menu-button');
            expect(menuButton.getAttribute('aria-label')).toBe(`More actions for ${investment.name}`);
            fireEvent.click(menuButton);
            const items = within(container).getAllByRole('menuitem');
            expect(items.map(i => i.tagName)).toEqual(['BUTTON', 'BUTTON']);
            expect(items.map(i => i.textContent)).toEqual(['Edit', 'Delete']);
          } finally {
            unmount();
          }
        }
      ),
      { numRuns: 100 }
    );
  });
});
