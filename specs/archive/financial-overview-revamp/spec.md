# Financial Overview Revamp

> **Spec format:** Single-document spec (requirements + design + tasks combined). One file per feature.

## Status

**Complete; shipped in 1.37.0.** Archived 2026-12-05.

| Slice | PR | What |
|-------|----|------|
| 1 | #578 | Wider modal, section tabs with an Overview tab, working deep links (`initialTab`), removal of the unused `CreditCardSummary` |
| 2 | #578 | Quieter rows: the row opens its detail view, Edit / Delete move into a ⋯ menu |
| 3 | #578 | Visual summaries: composition bars in the header, card utilization and mortgage equity bars, one "needs update" strip |
| Follow-up | #580, #581 | Owner review on staging and the audit fixes (see Follow-up below) |

**Order change (2026-11-30):** the proposal put quieter rows in slice 1. They moved to slice 2 because five test suites (`FinancialOverviewModal.buttonLabels`, `.buttonStyling`, `.buttonStylingProperties`, `.preservation`, `.faultCondition`) enforce identical View / Edit / Delete buttons across sections; changing the rows means rewriting those suites, which is best reviewed on its own. Slice 1 alone fixes the main complaint (length and width).

## Introduction

The Financial Overview modal (`frontend/src/components/financial/FinancialOverviewModal.jsx`, ~1,290 lines) stacks Payment Methods, Loans and Investments in one 900px column. On a 1440×900 window its content is 2,065px tall in a 792px visible area, about 2.6 screens, and the investments are always last. Every row repeats the same three or four buttons, so actions take more room than the figures.

The owner (2026-11-30): "It's a long list still (categorized at least), a bit narrow … make it more user friendly, modern feeling … present the data in a better way." The approved mockup (shown in the session with staging data) has a wider modal, tabs with an Overview, visual summaries and quieter rows.

**A deliberate reversal:** an earlier spec (pre-1.0, not archived) replaced section tabs with this single scrolling list ("Unified view replaces tabs (Req 3.2)" in `FinancialOverviewModal.test.jsx`). The reason isn't recorded; the test checks that all three sections are visible at once without clicking. The Overview tab keeps that: it shows every area's headline figures and top items together, and the full lists move to their own tabs.

## Current-state map

| Element | Anchor | Notes |
|---------|--------|-------|
| Modal container | `FinancialOverviewModal.css` `.financial-modal-container` | `max-width: var(--modal-width-lg)` (900px), `max-height: 88vh`, scrolls |
| Sticky header | `.financial-modal-header` | Title + `NetWorthSummary` (Assets, Liabilities, Net Worth) |
| Sections | `.financial-unified-content` | `PaymentMethodsSection`, `LoansSection`, `InvestmentsSection`, always all three |
| Deep links | `initialTab` prop | Passed by `ModalContext.openFinancialOverview(tab)` with `'payment-methods'` (ExpenseForm, SummaryPanel billing cycle reminder), `'loans'` and `'investments'` (SummaryPanel reminders). **The modal ignores it**: every link lands at the top |
| `CreditCardSummary` | `FinancialOverviewModal.jsx` | Defined, never rendered (superseded by the card grid inside `PaymentMethodsSection`) |
| Totals | `fetchTotals` in the modal | Fetches loans and investments on open for the header; the sections fetch their own lists again |

## Requirements

### Slice 1

1. **Width:** the modal uses `--modal-width-xl` (1200px) and stays `width: 90%` below that; phones keep the full-width layout.
2. **Tabs:** under the net worth header, a tab bar: **Overview**, **Payment Methods n**, **Loans n**, **Investments n**, where n is the count the section's own header shows (active payment methods, active loans, all investments), so the two never disagree. Only the selected tab's content is shown. The bar stays in the sticky header so it is reachable while scrolling a long tab.
3. **Accessibility:** `role="tablist"` / `tab` / `tabpanel`, `aria-selected`, `aria-controls`; Left / Right / Home / End move between tabs.
4. **Overview tab:** one block per area in a responsive grid (three columns on desktop, one on phones):
   - **Credit cards:** each active card with its current balance, and "of $limit" when a limit is set; the total owed; a link to the other payment methods count.
   - **Loans:** each active loan by balance (largest first) with its type and rate; the total; the paid-off count.
   - **Investments:** the largest investments that count toward net worth (up to 4) with their type, "+N more", and the total that counts toward net worth. RESPs are listed apart as "Kids' savings (RESP)" with their total and "Not in net worth", only when there are any.
   - A row needing this month's update shows "Update needed", like the full rows.
   - Clicking a row opens that item's detail view (card → `CreditCardDetailView`; loan → `LoanDetailView`; investment → `InvestmentDetailView`). Each block's "View all →" opens its tab.
   - Empty area: "No credit cards", "No active loans", "No investments yet", with the link to its tab, where Add lives.
5. **Other tabs:** the existing sections, unchanged in behaviour (forms, sub-tabs, detail views, bank badges, sync refresh).
6. **Deep links:** opening with `initialTab` `'payment-methods'`, `'loans'` or `'investments'` selects that tab; anything else (or none) selects Overview. Reopening the modal applies the new `initialTab`.
7. **Freshness:** the Overview reloads its data when it is selected again and on `loan`, `investment` and `credit_card` sync events (payment methods have no window sync event; they reload with the Overview), so a change made in a tab or another browser tab shows when you come back.
8. **No new requests and no backend change:** the Overview reuses the loans, investments and payment methods the modal already fetches on open.
9. **Without Plaid** nothing differs.

### Slice 2 (planned)

1. A row is one click target that opens its detail view; the primary action stays visible (card **Pay**, loan **Log payment** when tracking is on); **Edit** and **Delete** (and **Reactivate** on inactive methods) go into a ⋯ menu (keyboard and screen reader accessible).
2. The consistency PBT suites are rewritten for the new row anatomy (one primary button, a menu with the same labels).

### Slice 3 (planned)

1. Header: Assets and Liabilities each get a labelled composition bar (property / investments; each active loan), text percentages alongside (not colour alone).
2. Card utilization bar (balance ÷ limit) and mortgage equity bar (1 − balance ÷ property value) in Overview and the full rows.
3. One "N to update for <month>" strip at the top of Overview listing the items from the reminder status, replacing per-row badges there.

## Design (slice 1)

- **State:** `activeTab` in `FinancialOverviewModal`, set from `initialTab` whenever `isOpen` becomes true. Tab ids: `overview`, `payment-methods`, `loans`, `investments` (the last three are the ids callers already pass).
- **Data:** `fetchTotals` keeps the loans and investments lists it already fetches (`overviewLoans`, `overviewInvestments`); payment methods are already in `creditCardMethods`. A `refreshOverview` re-runs `fetchTotals` + `fetchCreditCards`; it runs on selecting Overview again and on the sync events above.
- **Component:** `FinancialOverviewSummary.jsx` (new, in `components/financial/`) renders the three blocks from props (`paymentMethods`, `loans`, `investments`, `highlightLoanIds`, `highlightInvestmentIds`, `onOpenTab(tab)`, `onOpenCard(card)`, `onOpenLoan(id)`, `onOpenInvestment(id)`). Pure presentation; summary maths in `utils/financialOverview.js` (owed total, active loans sorted, investments split by net worth).
- **Opening an item from Overview:** cards use the modal's existing `handleCreditCardViewDetails`. For loans and investments the modal switches to the tab and passes `openItemId`; `LoansSection` / `InvestmentsSection` select it once their list has loaded and call `onOpenItemHandled()`, so closing the detail view returns to that tab's list.
- **Tab counts:** computed in the modal from the same data, matching the section headers (active payment methods, active loans, all investments).
- **CSS:** `.financial-modal-container` → `--modal-width-xl`; a `.financial-tabs` bar inside `.financial-modal-header`; `.financial-overview-grid` (`repeat(auto-fit, minmax(300px, 1fr))`). Theme tokens only (`--bg-*`, `--text-*`, `--border-*`).
- **Cleanup:** delete the unused `CreditCardSummary`.

## Tasks

### Slice 1
- [x] Spec
- [x] `utils/financialOverview.js` + tests
- [x] `FinancialOverviewSummary.jsx` + CSS + tests
- [x] Modal: width, tab bar (keyboard), `initialTab`, Overview data and refresh, `openItemId` in Loans / Investments sections, remove `CreditCardSummary`
- [x] Update `FinancialOverviewModal*.test.jsx` for tabs (replace the "Unified view replaces tabs" test with tab and deep-link tests)
- [x] Browser check on a copy of staging data (1440×900 light and dark, 390×844)
- [x] Docs: `docs/guides/USER_GUIDE.md`, `docs/features/INVESTMENT_TRACKING.md`, `docs/features/CONFIGURABLE_PAYMENT_METHODS.md`, `docs/features/REAL_TIME_SYNC.md` (`MONTHLY_DATA_REMINDERS.md` already described the deep links, which now work)
- [x] Full suite before release (CI passed on `release/v1.37.0`)

**As built (slice 1):**
- Measured on a copy of staging at 1440×900: the Overview is 674px tall with nothing to scroll (was 2,065px for the single list); Loans and Payment Methods fit too; Investments (7) is 1,136px.
- Tab counts match each section's own header, so the badge and the header never disagree. (Originally all loans; changed to active loans only in the follow-up below.)
- On phones (≤480px) Payment Methods is labelled "Payments" (the accessible name stays "Payment Methods n") and the tabs are tighter, so all four fit at 390px.
- "+N more" sits right under the listed investments, above Kids' savings, so it can't read as more RESPs.
- **Found for slice 3:** on phones the sticky header (three stacked net worth boxes plus tabs) takes about 330px of an 844px screen. The header redesign with composition bars should make it a single compact row there.

### Slice 2
- [x] Row anatomy and ⋯ menu (`LoanRow`, `InvestmentRow`, card and other-method rows)
- [x] Rewrite the button consistency suites

**As built (slice 2):**
- **One target per row:** the row's info is a real `<button class="financial-row-open">` (title "View details for <name>") whose `::after` covers the row (`.financial-row-stretch`), so a click anywhere opens it and keyboard / screen reader users get one named control. Other buttons and anything with hover text (bank badge, bank balance, card balance check) sit above it.
- **Visible primary action only:** card **Pay** (now the primary colour), loan **Log Payment** (when tracking is on); inactive payment methods keep **Reactivate** visible, since it is their only action (requirement 1 said menu; a menu with one item is worse). Card and other-method rows had no Edit / Delete, so they have no menu.
- **`RowMenu`** (`components/shared/RowMenu.jsx`): menu button pattern; Enter / Space / ArrowDown open on the first item, ArrowUp on the last, arrows wrap, Home / End, Escape and outside clicks close, focus returns to the button; items keep the old hover text ("Edit Car Loan").
- **Tests:** `FinancialOverviewModal.buttonStyling` / `.buttonStylingProperties` (PBT over random props comparing classes in jsdom, which has no stylesheet; also built on the dead `CreditCardRow`) are replaced by the parameterized `FinancialOverviewRows.test.jsx`; `.buttonLabels` now checks every row opens through "View details for <name>" and every loan / investment has one "More actions for <name>" menu; `.preservation`, `.faultCondition`, `.pbt`, `LoanRow.pbt`, `InvestmentRow.pbt` open the menu where they used Edit / Delete. `RowMenu.test.jsx` covers the keyboard and focus rules.
- **Cleanup:** deleted the unused `CreditCardRow` (component, CSS, PBT; never rendered since the card grid moved into `PaymentMethodsSection`), the unused `onUpdateValue` prop and the old View / Edit / Delete CSS in `LoanRow.css`.

### Slice 3
- [x] Header composition bars
- [x] Utilization and equity bars
- [x] "Needs update" strip
- [x] Compact phone header (found in slice 1)

**As built (slice 3):**
- **Header:** a 6px stacked bar with a text legend under Assets (Property / Investments) and Liabilities (active loans largest first, the fifth and smaller merged into "Other"), only when a total has two or more parts. The bar is `role="img"` with the shares in its name ("Liabilities: House 75%, Car Loan 25%"); the legend gives the same in text, so colour is never the only cue. Shares under 1% read "<1%". `LoansSection` now reports its list back (`onLoansChange`) so the liabilities bar follows edits made in the Loans tab.
- **Card utilization:** balance ÷ limit, on the Overview and in the Payment Methods grid (under the card name, with the percentage): green under 30%, amber under 70%, red above; no bar without a limit, none on inactive cards. The fill caps at 100%; the text says the real figure.
- **Mortgage equity:** property value − balance and its share, on the Overview ("equity $737,654.75 (70%)") and in `LoanRow`; only for a mortgage with an estimated property value; the share floors at 0% when underwater.
- **Needs-update strip:** "N to update for November 2026:" above the Overview grid with one button per item ("Poplar HELOC balance", "Kids RESP value") that opens it; the per-row "Update needed" pills on the Overview are gone (the full lists keep theirs). Built from the reminder status the modal already loads.
- **Phone header (≤480px):** the three boxes sit in one compact row and the bars are hidden there, so the sticky header shrinks from about 330px to the height of the title, one row and the tabs.
- **Shared pieces:** `components/financial/FinancialBars.jsx` (`CompositionBar`, `MeterBar`, `utilizationTone`); maths in `utils/financialOverview.js` (`composition`, `formatShare`, `cardUtilization`, `mortgageEquity`).
- **Tests:** helpers (parts merge into Other, shares sum to 1, share formatting, utilization, equity incl. underwater and missing values), the Overview meters, equity text and the strip (order, opening, no strip when nothing waits), the header bars' accessible names and the no-bar case, the Payment Methods meter, `LoanRow` equity.

## Follow-up (owner, 2026-11-30, after reviewing on staging)

- **Headings stand out more:** each Overview block has a shaded header band with its icon (💳 🏦 📈), a coloured top accent (blue, red, green) and a 16px bold title and total.
- **All investments visible:** "the mockup showed a taller window"; rather than make the modal taller, the Investments block lists every investment (up to 10, then "+N more") on one-line rows with a type tag. On staging data (7 investments) the Overview is 641px tall at 1440×900, shorter than with four two-line rows.
- **Bank figures on the Overview** (owner: "it has to be all three, otherwise more clicks are introduced to get the same info"): with a bank connected, each card's balance carries the same match / differs pill and hover text as the Payment Methods tab; deposit accounts with a bank balance are listed under "Bank accounts" with their total ("In the bank") and the block is titled "Cards & accounts"; linked investments, RESPs included, show "Bank $X · as of …" under their name. The hooks (`useBankAccountLinks`, `useInvestmentBankLinks`, `useCardBalanceChecks`) run in `FinancialOverviewSummary`; only one tab is mounted at a time, so nothing is fetched twice. Without Plaid every hook returns an empty Map and the Overview is unchanged. Neither staging nor the preview has Plaid configured, so this was checked with the Plaid responses mocked in the browser.
- **Audit fixes (2026-11-30):** the last row's ⋯ menu was clipped by `.financial-section { overflow: hidden }` (removed) and now opens upward when it would run past the bottom of the scrolling panel; the Investments tab count went stale after an add (`InvestmentsSection` reports its list back through `onInvestmentsChange`); changes from other browser tabs refresh the header totals on every tab, not only on the Overview; a failed Overview load shows "Unable to load the overview." with Retry instead of "Loading..." forever; the Payment Methods tab shows no count until the list has loaded (it read "0" while loading).
- **Counts are active items only** (owner: is it misleading to count inactive / paid-off items?): the Loans tab badge and the "Loans (n)" header now count active loans only, like payment methods (already active-only everywhere: tab badge, Overview "Other payment methods (n)"); the Active Loans / Paid Off sub-tabs still show the split. Investments have no inactive state.
- **Debit accounts always listed** (owner: "it's more clicks if some payment types are excluded … cash/cheque sure, but the debit accounts have useful info"): the "Bank accounts" subgroup lists every active debit account, with its bank balance when linked and "No bank balance" otherwise (any other method with a bank balance is listed too), and the block is titled "Cards & accounts" whenever the subgroup shows; only cash and cheque stay in the "Other payment methods (n)" count. The Overview also waits for the payment methods before rendering: it had briefly shown "No credit cards" because the list (about 1s on real data) arrives after loans and investments.

## Out of scope

- A net worth trend over time (needs an endpoint returning month-end totals).
- Backend changes.
