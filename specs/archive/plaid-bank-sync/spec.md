# Plaid Bank Sync

> **Archived 2026-12-11 (v1.40.0).** Phases 2–4 are built and in production; Phases 5–7 were not started. The
> integration is complete enough to stop here. Everything that is **not** done is listed in
> [Remaining work](#remaining-work-at-archive-time) just below, each item with where its design lives in this file,
> so any of it can be picked up later without re-reading the whole spec. The rest of the file is kept as the design
> and decision record.

## Remaining work at archive time

### Built, waiting to be seen on production (tick the exit criterion when it happens)
| Item | What to check | Exit criterion |
|---|---|---|
| 2.9 bank files without Plaid | The first real RBC Visa CSV import, including that the file's date is the purchase date (compare a charge's posted date on the statement) | Phase 2 |
| 3.3 contributions | The Dec 27 RESP transfers recorded with **Record contribution**, each suggested RESP checked | Phase 3 |
| 3.10 HELOC draws | The Oct 6 $4,000 "Pine Canada Len" deposit linked to November's Pine HELOC entry; the Nov 20 $650 one (ignored: **Undo ignore** first) to December's | Phase 3 |
| 4.4 savings accounts | **Show balance** ticked on Cutler Savings ••S602 (added with **Add accounts**; Wealthsimple reports it as investment / brokerage) and its $1,000 counted in Net Worth | Phase 4 |
| 3.8 lowering out-of-pocket | A deposit that **lowers** an expense's out-of-pocket amount (only the "entered by hand" paths have been used) | ticked, not yet seen |
| Q26 purged rows after a login | After the next Wealthsimple login: do ignored rows older than 2 months come back as new? If yes, build the fix in Q26 | — |
| Docs / full-suite rows | The "Docs per the matrix; full-suite validation" rows of Phases 2–4 were never formally ticked; docs were updated in each PR and the suites run in CI | Phases 2–4 |

### Not built: gaps inside built features
- **2.2 item status:** consent expiry (`consent_expiring`, `/item/get` refresh), an `institution_down` state separate from `error`, and a stored status column. Low value: neither bank has a consent expiry, and 2.6 shows Plaid's institution status.
- **2.9 files without Plaid:** RBC chequing and savings formats (wait for a sample file; the header is shared, those files are refused with a message); a Financial-page entry point for the file import; the first import with no Plaid keys at all (Q24). Known limit: a file account keeps the card's last four digits from its first file, so a reissued card's files are refused.
- **3.9 splits:** step 5, **Add as split** straight from the Add form. The reverse case (one expense, several bank charges) is not planned (Q23), with a workaround.
- **4.1b loans and lines of credit:** monthly loan balances from the bank wait for a loan account reachable through Plaid (none of Pine Mortgage, Pine HELOC, Green Homes is). 3.10 covers the HELOC's draws meanwhile.
- **6.3 refresh:** a Sync now that asks Plaid to fetch for banks that accept it without a login (1 per item per hour).

### Not started
- **Phase 5, less typing:** 5.3 bulk actions first (91% of reviewed rows already had a history suggestion), then 5.2 learned merchant rules with amount / payment-method scoping, then 5.1 Plaid categories as a tiebreaker only. See the [Phase 5 audit](#phase-5-audit-of-production-data-2026-11-28).
- **Phase 6, extra Plaid products** (one consent per bank, Q7): 6.1 Liabilities for CIBC (statement balance, minimum payment, due date into the billing cycles and reminders), 6.2 Investments for Wealthsimple (contributions inside the brokerage).
- **Phase 7, webhooks:** optional, for installs with a public hostname; low value while both banks are Classic connections (Q16).

### Open questions still open
Q15 (scheduled syncs for a login-only bank such as CIBC), Q16 (webhooks), Q18 (insurance split pre-fill), Q23 (one expense, several charges: not planned), Q24 (first file import without Plaid keys), Q26 (soaking). See [Open questions](#open-questions).

### Review at archive time (2026-12-11)
A performance and clarity pass over the Plaid code before archiving, measured on production data (≈320 staged rows, ≈25,000 expenses):
- **Server:** every Plaid read endpoint answers in milliseconds (status ≈3 ms, items ≈3 ms, card balances ≈9 ms, Inbox 13–33 ms). Every link table is uniquely indexed on `plaid_transaction_id` and the reverse lookups have indexes. The largest single cost is the Inbox's place suggestions: `expenseRepository.getPlaceUsage` groups every expense by place on each Inbox load (≈19 ms), and only when a listed row is a charge. Fine at this size; cache it (invalidated on expense changes) if the expense table grows by an order of magnitude.
- **Fixed in this release:** the Financial Overview sent three identical `GET /api/plaid/items` on open and on every bank sync event (the payment-method, investment and savings-account hooks); `getBankConnections` now shares one request per task like `getPlaidStatus` (`sharedInTask` in `plaidApi.js`). A failed clean-up of a loan payment recorded for a bank confirmation is now logged instead of dropped. Small clarity fixes (a stable `reload` from `useLoanBankDraws`, the reimbursement indicator using `formatCurrency`).
- **Checked and fine:** no dead exports outside test helpers, no swallowed errors without a log, no stray `console` calls or stale TODOs; the sync isolates every follow-up step (settlements, balance settling, investment values, auto-linking, backfills) so none can fail a sync.

---

Optional bank connection through Plaid. Transactions sync into an Import Inbox where they become expenses, confirm planned items, or are ignored. This spec has three parts:
- **As built** (what exists, how it works): the implementation reference.
- **Roadmap** (Phases 2–7): ordered so each phase only depends on earlier ones.
- **Open questions.**

Phase 1 (the PoC) is archived at [`specs/archive/plaid-integration/spec.md`](../plaid-integration/spec.md). User-facing behaviour is in [`docs/features/PLAID_INTEGRATION.md`](../../../docs/features/PLAID_INTEGRATION.md).

## Status

| Version | PR | Shipped |
|---|---|---|
| 1.14.0 | #425, #429 | Phase 1: in-app Plaid configuration, connect / sync / Import Inbox, add / match / confirm fixed expense / ignore, charged-amount matching, fixed-expense payment-method link |
| 1.15.0 | #431, #432 | Confirm income with deposits / Add income; bank state as a coloured payment-method pill |
| 1.16.0 | #434, #435, #436 | Automatic sync (scheduled + on open); bank badge on mapped payment methods; activity log for inbox decisions, mappings and sync failures; batched category suggestions; atomic disconnect |
| 1.17.0 | #438 | Pending transactions: add the day you spend, settle in place, cancelled-charge review |
| 1.18.0 | #440 | Reconnect expired logins (update mode), connection alerts, re-attach on reconnect (most of 2.2) |
| 1.19.0–1.19.2 | #442, #444, #446 | Credit card balance check (4.2, pulled forward) with the balance capture part of 2.1; balances refreshed via `/accounts/get`; card view and dark theme cleanup; more balance-check causes |
| 1.20.0 | #448 | Data freshness: "Not updating" status from Plaid's `/item/get` and institution status (2.6) |
| 1.21.0 | #450 | Bank file import fallback (2.7): Wealthsimple card/chequing and CIBC card CSV exports into the Inbox, merged with Plaid in either order |
| 1.21.1 | #452 | Inbox place suggestions (learned place per bank description, else the existing place the description starts with); balance check `from_file` cause |
| 1.21.2 | #454 | Dark mode coverage (includes the Bank Import screens) |
| 1.21.3 | #456 | Wealthsimple pending charges settle when the card balance shows they posted (`settleFromBalance`) |
| 1.21.4 | #459, #460 | Log in again on a "Not updating" bank (2.8, first version); fixes from the Plaid/CSV audit |
| 1.22.0 | #462, #464 | Log in again asks Plaid to fetch (`/transactions/refresh`) and opens the login when the bank needs one (2.8). Plaid's personal finance category stored on every staged transaction (`plaid_transactions_pfc_v1`, part of 2.1) and the pure card payment classifier `utils/plaidClassification.js` (part of 3.1), both groundwork for 3.2 |
| 1.23.0 | #466 | Credit card payments from the Inbox (3.2): Record payment on a card credit (taking the paying debit along), Link to card payment on the debit, Record payment to… for a card with no bank connection; payments recorded from the bank are marked in the card view. Fixes from the credit card payment audit (serialised DB transactions, reminder after a paid entered statement, local-date payment form) |
| 1.24.0 | #468 | Posted date follows the bank: Match and settle set a card expense's posted date from the settled transaction (replacing an estimate; the purchase date is never changed); the green check in the expense list is replaced by a marker only when an expense posts on a later statement; a pending charge made just before the statement closes shows **→ next?**; and a bank-linked card's Billing Cycles tab compares each of its last closed statements with the bank (`GET /api/plaid/card-cycles/:id`). One-off: 16 matched card expenses got the bank's posted date (production, Nov 7) |
| 1.24.1 | #470 | A same-day bank date only clears a posted date you entered when the bank reports real posting dates (CIBC), not purchase dates (Wealthsimple) |
| 1.24.2 | #472 | Spot-check fixes: Plaid taking over a settled bank-file row now passes its posting date to the linked card expense (`posted_date` log action); the posting-date test tolerates an occasional weekend posting; no double marker on a pending charge already dated on the next statement; the statement check can't show an older response or another card's cycles |
| 1.24.3 | #474 | Light mode readability: text and buttons meet WCAG AA contrast across the app |
| 1.24.4 | #476 | Fix header and accent colours missing in production builds |
| 1.24.5 | #478 | Wealthsimple pending charges settle when the card balance matches exactly (a $0 difference counts) |
| 1.24.6 | #480 | Activity log shows every bank sync that brought something, including balance changes and the sync after a login |
| 1.24.7 | #484 | Balance check explains pending charges that post later in the tracker (`posts_later`) |
| 1.25.0 | #486 | Inbox count badge on the header icon (2.3: `toReview` on `GET /status`); the bank's balance of mapped chequing/savings accounts on the Financial page (4.3: balances now on the `/items` accounts) |
| 1.25.1 | #488 | 2.4 R1: `plaidInboxService` split into listing / `plaidReviewService` / `plaidSettlementService` (no behaviour change); a sync that changed nothing (no transactions, settlements or mapped-account balance changes) is logged at debug, not info |
| 1.25.2 | #497 | Balance check explains recent Wealthsimple charges that are probably still pending |
| 1.25.3 | #501, #502 | Receipt indicator refreshes after upload (not Plaid); dependency updates (Plaid SDK 51 via its legacy entry point) |
| 1.25.4 | #504, #505, #506 | 2.4 done. R2: `plaidLinkRepository` (shared `linkTransaction` / `unlinkTransaction`) and `plaidSyncRepository` (one handler per case). R3: `ImportInbox` / `BankConnections` split into `inbox/` and `connections/`. R4 shared ranking helpers, R5 Add as expense creates and links in one transaction, R6 shared test fixtures, R7 card balances always computed (the stored `current_balance` and the New card form's Initial Balance retired; the reminder for a card without a statement uses the balance as of today), R8 shared `fail` / money helpers and one status request per refresh; no Plaid file over ~350 lines |
| 1.27.0 | #509, #512 | 2.5.10: a recent Wealthsimple charge its card balance doesn't include yet shows yellow ("Probably pending at bank") in the expense list, green once the balance includes it; the expense list reloads after a bank sync. 3.7: Apply to insurance on a deposit (one deposit over several claims, per-person shares, undo); any reimbursed expense may be $0.00 out of pocket |
| 1.28.0 | #515, #516 | 3.7 fix: a claim marked Paid by hand before its deposit takes the insurer's payout (it was offered only the co-pay). 2.5.9: the bank balance "as of" is when Plaid last fetched from the bank. 2.5.7: a Wealthsimple charge settled from the balance gets an estimated posted date. Sunday-Christmas Boxing Day in-lieu day fixed in the business-day calendar. 3.1: Inbox tabs To review / Not expenses (card payments and transfers between accounts; e-Transfers and loan payments stay in To review), moved by hand with a sticky override; Open Inbox from a balance cause opens the tab its row is in. 2.1: the remaining Plaid fields are captured (no backfill) |
| 1.28.2 | #520 | Current balance = what you owe today, including pending (owner, 2026-11-14): purchases up to today that aren't on the latest statement, posted or not, plus, after an entered statement, linked charges still pending at the bank. CIBC matched the bank to the cent on production data (it showed "$247.74 isn't explained" plus four `posts_later` causes after the Nov 13 statement). `posts_later` retired. Card details scroll as one area |
| 1.29.0 | #525 | Phase 2 completed: 2.5 data hygiene (ignored rows deleted after 2 months; unknown-account rows counted apart from unmapped ones; Bank Import settings reach other tabs; a modified amount on a settled linked row follows the bank; one-off posted-date backfill for linked Wealthsimple card expenses; 2.5.4 retired) and the 2.1 capture backfill for rows staged before 1.28.0. The merchant logo in Inbox rows was dropped |
| 1.29.0 | #526 | Matching tolerates what real data does (owner, 2026-11-17): **Match** also offers an expense entered a few cents off the bank's amount (within max($1.00, 1%), exact ones first, labelled with the difference), with **Match & use the bank amount** to correct it; and a settled row dated by its posting date reaches an expense up to 10 days earlier. A CIBC file row now pairs with Plaid's pending charge up to 10 days earlier (exact amount, similar name), and a duplicate unreviewed file row is dropped when Plaid settles that charge. Found on production: a $43.00 Shoppers Drug Mart charge (Plaid pending Nov 12, file row posted Nov 16) sat in the Inbox as a duplicate, with no Match offered, because the pair was 4 days apart |
| 1.30.0 | #528 | Refunds and repayments (3.6, 3.8): **Apply to an expense** on a card refund credit or on a deposit lowers the expense's out-of-pocket (original cost kept), records a card refund as a payment on the card ("Refund: <place>"), shows each row with **Undo** in the expense form, and returns the row to the Inbox when the expense or the refund payment is deleted. A full refund leaves $0.00. One link table and service for both kinds |
| 1.30.0 | #531 | Investment accounts and their bank balance (4.1a, owner: a smaller, less intrusive first slice of 4.1): link a Wealthsimple RRSP/TFSA account to an investment in Connections; the Financial page (Investments) and the investment's **View** show **Bank $X · as of 6:37 am** with the bank icon, next to the entered Current Value, which it never replaces. Nothing is written to the monthly values (4.1b). RESP accounts can't be linked yet (Q13) |
| 1.30.1 | #533 | The investment's bank balance is aligned to the right like a payment method's |
| 1.31.0 | #535 | Split charges (3.9, owner, 2026-11-20): one card charge entered as several expenses (e.g. Brio $326.49 = $244.02 + $82.47) can be matched to all of them. **Match several expenses…** in the Inbox, and **Add another expense to this charge** / **Remove from this charge** on Edit Expense; every expense of the split shares one bank pill that compares their total with the bank (green when it adds up), and the card balance and billing cycle checks treat every part as linked. New table plaid_split_links and migration plaid_transactions_split_links_v1 (the expense-delete trigger now promotes another part). Adding the lines straight from the Add form is not built yet |
| 1.32.0 | #538, #541, #543 | Plaid audit fixes: the Bank Import modal traps focus and restores it (`useModalBehavior`); settling a split moves every part to the posted date; Plaid route ids must be positive integers; the expense list's bank reimbursements load only for the listed expenses. **Discord notifications** (own spec, [`specs/archive/discord-notifications/spec.md`](../discord-notifications/spec.md)): bank needs login / not updating / recovered and sync changes are reported from `plaidSyncService.reportStatus` and `_logSync`, and disconnecting a bank forgets its state |
| 1.32.1 | #549, #551 | Per-type Discord message layouts; zero counts are not sent (no Plaid behaviour change) |
| 1.32.2 | #552 | 3.8 fix (owner, 2026-11-24, found on production): a deposit smaller than the reimbursement entered by hand on an expense (a $75.00 e-Transfer against an expected $375.00 on a group purchase) could only lower the out-of-pocket amount. It now counts **against the entered reimbursement** (the expense stays as it is) and the rest stays available for later deposits; a per-expense checkbox in the picker chooses between that and lowering the cost. See 3.8 |
| 1.33.0 | #555 | 3.4 (merged with 3.5, owner, 2026-11-24): a bank payment that confirms a fixed expense linked to a loan can also be the loan's payment: **Confirm** offers to link the payment already logged or record one at the bank's date and amount, and the loan's Payment History shows a bank icon on payments the bank confirmed (`plaid_fixed_expense_links.loan_payment_id`, migration `plaid_fixed_expense_links_loan_payment_v1`, which links earlier confirmations only where the month held exactly one payment). The unlinked "Record loan payment" flow was dropped. See 3.4 |
| 1.33.0 | #556, #557 | Plaid and notifications audit: a cross-site request guard on the API (`middleware/crossSiteGuard.js`), `itemId` validated on link-token, CSV imports capped at 10,000 rows, stale loads fixed in `useBankLinks` / `useCardBalanceChecks`, shared money helpers. Plaid screens UI review: money in shown as +$, `aria-expanded` on row actions, badges that don't break, phone layouts, account kind labels, `formatBankTime` with the year |
| 1.35.0 | #562 | 4.1b, investments only (owner, 2026-11-27): after each sync a linked investment's value for the current business month is written from its accounts' balance (`investment_values.source = 'bank'`, migration `investment_values_source_v1`) and kept up to date until the month ends; a hand-entered or edited month is never overwritten. Loans are deferred: none of the active loans is reachable through Plaid. With it, the loan payment prompt waits 5 days after the due date when the fixed expense is paid from a bank-imported payment method (3.4 records the payment from the Inbox), and a new Discord notification, `loan_payment_unconfirmed` (default on), says when such a payment is still not recorded after that wait, and when it is. See 4.1b |
| next | (this PR) | 3.1/3.2 change (owner, 2026-11-27, after a $3,383.73 CIBC payment debit sat unnoticed in Not expenses while CIBC wasn't updating): card payments land in **To review** (only transfers go to Not expenses), and **whichever side arrives first records the payment**: the debit gets **Record payment** for any card (suggested from its pair or its wording), taking the card's credit along when it is already there. The side that arrives later, and both sides of a payment entered by hand, link themselves (`plaidCardPaymentService.autoLink`, after each sync, file import and hand-entered payment) when exactly one payment fits and it is the only row fitting it (a debit also only when its card credit or its text names that payment's card); otherwise **Link** as before. See 3.2 |
| next | (PR after #566) | Workflow polish (owner, 2026-11-27: "workflows should be intuitive"): **Not an expense = done** (3.1: the row leaves the Inbox, status `ignored` with bucket `not_expense`, Undo returns it to To review; Not expenses rows get **Done** and **Mark all done**; the Ignored tab is **Done & ignored**). **Unlink from bank** on an added/matched expense, a confirmed fixed expense or income (`POST /transactions/:id/unlink`; splits, card payments, insurance and reimbursements keep their own undo). A **stuck-bank strip** at the top of the Inbox (stale data → Log in again, needs login → Reconnect, gone → Open Connections). **One primary action on deposits** (the rest under More…). **Pending charges can be split** (3.9). **Update to $X** pre-ticked only within 5% (fixed expenses get the checkbox too). |
| 1.37.0 | #572 | 4.1c RESP accounts (owner, 2026-11-30: "the next logical slice … would be support for RESP investment accounts"; closes Q13): RESP is an investment type (migration `investments_resp_type_v1` rebuilds `investments`), addable on the Financial page and in the investment's Edit, and a Wealthsimple RESP account links like an RRSP: the bank balance shows next to the entered value and, through 4.1b, fills the month's value. See 4.1c |
| next | (this PR) | 3.3 Contributions per investment (owner, 2026-12-09: production has no budget allocations, so not against them): an investment's View lists its contributions (this year, all time) and takes one by hand; **Record contribution** in the Inbox records a transfer out of a bank account to an investment, suggested from earlier ones (two identical RESP transfers in a month suggest one RESP each). Tables `investment_contributions`, `plaid_contribution_links`. See 3.3 |
| next | (this PR) | 3.10 Line-of-credit draws (owner, 2026-12-11): a lender's deposit (the Pine HELOC's "Pine Canada Len - Direct deposit") can be **linked to the manual balance entry it explains** from the Inbox (**Link to loan balance**), 1-to-1 or several deposits to one entry; the typed balance is never changed. The loan's balance history shows each entry's draws with **Unlink**. Table `plaid_loan_balance_links` and trigger `plaid_transactions_unlink_on_loan_balance_delete`. See 3.10 |
| next | (this PR) | 4.4 Savings accounts (owner, 2026-12-11): a Wealthsimple savings account no payment method imports from has a **Show balance** checkbox in Connections; ticked, its balance is listed on the Financial Overview and counted in Assets and Net Worth. Column `plaid_accounts.show_balance` (migration `plaid_accounts_show_balance_v1`). See 4.4 |

**As built (#526):**
- **Near-miss Match.** `matchFit(txn, expense)` returns the amount difference in cents and the date gap; `findMatchCandidates` sorts by absolute difference, then date gap, and adds `amountDiff`. Tolerance `max($1.00, 1%)` of the bank amount (`nearAmountCents`); a credit never matches a near miss. `GET /inbox` candidates carry `amountDiff` and `canUseBankAmount` (a plain expense: no original cost, not insurance-tracked). `POST /inbox/:id/match { expenseId, updateAmount? }`: `updateAmount` sets the amount through `expenseService.updateExpense` **before** linking (a refused change links nothing) and puts it back when the link then fails. Never silent: plain Match keeps the amount (the expense pill shows the difference, principle 3) and the choice is one explicit button.
- **Posting lag in Match.** A settled row with no purchase date (`!authorizedDate`, not pending) reaches an expense up to `POSTING_LAG_DAYS` (10) before it; the candidate query looks back that far.
- **Posting lag in file ↔ Plaid pairing** (see the file import rules below) and the cleanup of a duplicate unreviewed file row when a pending charge settles in place (`plaidSyncRepository._dropDuplicateFileRow`: at most one, the closest, exact amount, similar name, status `new`, no expense link).
- **Correction (owner was told otherwise):** before this PR a Plaid sync did **not** sort the production Shoppers row out: a settled Plaid row that names its pending version replaces it in place and never looks for a file row.
- **Not changed:** the production Shoppers file row (id 167) was staged before this rule; it clears when Plaid settles the pending charge after this is deployed, or by ignoring it.

**Next (2026-11-27):** 4.1b for investments is built and waits for the release (loans wait for a loan account reachable through Plaid). 2.9 bank files without a Plaid connection is built for RBC Visa (this PR; RBC chequing waits for a sample), 3.9 leftover (Add as split; splitting a pending charge is built in the workflow polish PR, after the owner's Nov 25 Costco charge, $536.71 = $325.51 + $211.20, had to wait for it to settle), 3.3 contributions and Phase 5 (5.3 bulk actions first, per the 2026-11-28 audit) are next. 3.4 shipped in 1.33.0. The old 3.4 "Record loan payment" for a bank row with no fixed expense was dropped: on production every active loan (Green Homes, Pine Mortgage, Pine HELOC) has a fixed expense linked to it, `autoPaymentLoggerService` logs the payment on the due day (31 of the 49 payments) and no staged bank row carries Plaid's `LOAN_PAYMENTS` category. 3.2 is verified in production: the Oct 30 WS VISA and CIBC MC payments are recorded from the card credits with their chequing debits linked. Still to see in real use: a card refund through **Apply to an expense** (3.6), a deposit that **lowers** the out-of-pocket amount (3.8; the part-payment path of 1.32.2 is new and unused until the Nov 24 $75.00 e-Transfer is applied) and, with 2.9 and 3.3, the unbuilt items above.

**Order changes:**
- **2026-11-03:** card balance reconciliation is the biggest day-to-day problem, so 4.2 was built before the rest of Phase 2. It only needed balance capture from 2.1, done as its own migration `plaid_account_balances_v1`; the transaction columns of 2.1 still come in `plaid_capture_v1`.
- **2026-11-04 → 06:** Plaid outages at Wealthsimple and CIBC's login-only updates (see [Production findings](#production-findings-2026-11-03--07)) pulled in 2.6, 2.7 and 2.8 ahead of the rest of Phase 2.
- **2026-11-07:** 3.2 needs to recognise card payments. Plaid's category columns (2.1) and `kindFor` (3.1) were pulled forward as their own PR, ahead of the rest of 2.1 and 3.1.
- **2026-11-28:** the [Phase 5 audit](#phase-5-audit-of-production-data-2026-11-28) shows place history already suggests the right category for most rows, so Phase 5 is reordered: 5.3 first, 5.2 narrowed to learned rules with scoping, 5.1 a tiebreaker only.

## Guiding principles

1. **The tracker is complete without Plaid or bank files; they only make it smarter.** Plaid and CSV imports complement the tracker; neither is ever required. Every feature works with manual entry. Plaid UI (header button, badges, coloured pills, inbox, bank balances) appears only when Plaid is configured (or, for 2.9, when bank files have been imported); while it isn't, no Plaid calls or background jobs run (check `isEnabled()` / `/api/plaid/status` first), and no screen depends on bank data.
2. **Nothing becomes money data without the user's say-so.** Every bank transaction goes through the inbox. Rules only pre-fill (no auto-add, Q6). Bank-driven *updates* to records the user already created are allowed when they follow the bank faithfully and are logged: settled amounts (as built), current-month balances (Phase 4), and optionally loan payments from confirmed fixed expenses (3.4).
3. **Never overwrite what the user typed.** Bank values fill empty slots, or update values that came from the bank; a hand-entered or hand-edited value wins, and the difference is shown. **Exceptions the owner chose:** a credit card expense's `posted_date` always follows the bank once the transaction is settled (Add, Match, a pending charge settling, or Plaid taking over a settled bank-file row), because statements are built from it; the purchase `date` is never changed. A bank date equal to the purchase date only replaces an entered posted date when the bank's dates are real posting dates (see Production findings).
4. **Never waste a Trial slot.** No flow may require disconnect + reconnect when update mode can repair the same Item (`TRIAL_ITEM_LIMIT = 10`, never refunded).
5. **Reuse the domain services for writes** (`expenseService`, `fixedExpenseService`, `incomeService`, `creditCardPaymentService`, `loanPaymentService`, `investmentValueService`, `loanBalanceService`). Validation, balances, activity log and SSE then behave as for manual entry.
6. **Every user-visible mutation emits an activity-log event** whose `entity_type` is routed by `useDataSync` (directly or via `ENTITY_TYPE_ALIASES`) to a consumer that refreshes.
7. **Secrets stay where Phase 1 put them:** encrypted with the key in `/config/secrets` (or `PLAID_TOKEN_KEY`); never logged, never sent to the browser, never in backups.
8. **Self-hosted first.** Everything works on a LAN-only install. Public exposure (Phase 7 webhooks) is optional.

---

# As built (v1.21.4, plus #462)

## Data

**Tables** (all created by `backend/database/schema.js`; columns added after release come from migrations):

| Table | Purpose | Key columns |
|---|---|---|
| `plaid_items` | One per connected bank login | `item_id` UNIQUE, `institution_name`, `access_token_enc` (AES-256-GCM `v1:iv:tag:ct`, 12-byte IV, 16-byte tag), `environment` (`sandbox`/`production`), `sync_cursor`, `last_synced_at`, `last_error`, `bank_updated_at`, `bank_update_failed_at`, `institution_status`, `institution_status_since` |
| `plaid_accounts` | Accounts of an item | `account_id` UNIQUE, `name`, `mask`, `type`, `subtype`, `payment_method_id` → payment_methods (SET NULL), `current_balance`, `available_balance`, `credit_limit`, `balance_currency`, `balance_as_of` |
| `plaid_transactions` | Staged bank transactions (from Plaid, or from a bank file: `transaction_id` starting `file:`) | `transaction_id` UNIQUE, `plaid_account_id`, `amount` (Plaid sign: + money out), `date` (posted), `authorized_date`, `name`, `merchant_name`, `status` (`new`/`added`/`matched`/`ignored`), `expense_id` (partial UNIQUE), `pending`, `pending_transaction_id`, `removed_at` |
| `plaid_fixed_expense_links` | Bank payment confirming a fixed expense | `plaid_transaction_id` UNIQUE, `fixed_expense_id` UNIQUE, `landed_date`, `planned_amount`, `loan_payment_id` (the loan payment it is, 3.4) |
| `plaid_income_links` | Deposit confirming (or creating) an income source | `plaid_transaction_id` UNIQUE, `income_source_id` UNIQUE, `landed_date`, `planned_amount` |
| `plaid_reimbursement_links` | Refund or deposit applied to an expense (3.6, 3.8) | `plaid_transaction_id`, `expense_id` (UNIQUE together), `kind` (`refund`/`deposit`), `amount`, `applied_amount`, `previous_original_cost`, `previous_amount`, `credit_card_payment_id` (refunds) |

**Triggers** return a bank row to the inbox (`status = 'new'`) when its target is deleted: `plaid_transactions_unlink_on_expense_delete`, `…_on_fixed_expense_delete`, `…_on_income_source_delete`.

**Migrations:**
- `fixed_expenses_payment_method_id_backfill_v1`: links fixed expenses to payment methods by name.
- `plaid_transactions_pending_v1`: adds the `pending`, `pending_transaction_id` and `removed_at` columns.
- `plaid_account_balances_v1`: account balance columns (4.2).
- `plaid_item_freshness_v1`: `bank_updated_at`, `bank_update_failed_at`, `institution_status`, `institution_status_since` (2.6).

**Settings keys:**
- `plaid_client_id`, `plaid_secret_enc`, `plaid_environment`;
- `plaid_production_items_created` (Trial counter, never decremented);
- `plaid_auto_sync_enabled`, `plaid_auto_sync_interval_minutes`, `plaid_auto_sync_start_hour`, `plaid_auto_sync_end_hour` (defaults: on, 30 min, 06–23).

**Secrets:** the key is `<CONFIG_DIR>/secrets/plaid.key` (generated on first use, mode 600, excluded from backups) or `PLAID_TOKEN_KEY`. `PLAID_*` environment variables override the in-app keys and make Settings read-only.

## Backend

| Module | Responsibility |
|---|---|
| `config/plaid.js` | Effective config (env over settings), `isEnabled()`, cached Plaid client, token key load/generate |
| `utils/tokenCrypto.js` | AES-256-GCM encrypt/decrypt (IV and tag lengths checked) |
| `utils/plaidMatching.js` | Pure rules: expense match (same payment method, **charged** amount `COALESCE(original_cost, amount)` equal to the bank's or within max($1.00, 1%) of it (a charge only), ±3 days on the purchase date, or up to 10 days earlier for a settled row dated by posting; exact amounts first, `matchFit`), fixed-expense window (due −3/+10 days, clamped due day, settled only), deposits and income window (own month; next month in the last 3 days; previous month in the first 3), income ranking (learned name → name tokens → own month → amount) |
| `utils/plaidFreshness.js` | `isBankDataStale` (`STALE_AFTER_HOURS = 12`), shared by `connectionStatus` and the balance check |
| `utils/bankFileFormats.js` | CSV reader and the bank file formats (`FORMATS`, `parseBankFile`, `FILE_ID_PREFIX`) |
| `utils/bankFileImport.js` | The file ↔ Plaid merge rules (2.7); re-exports the format helpers |
| `utils/plaidCardBalanceMath.js` | Pure balance check helpers: `bankOwed`, `pairUp`, `postedFromBalance`, subset fitting |
| `utils/httpError.js`, `utils/money.js` | `fail(message, statusCode)`; `toCents`, `round2` |
| `utils/placeSuggestion.js` | Inbox place pre-fill: learned place per cleaned description, else the longest existing place the description starts with |
| `repositories/plaidRepository.js` | Items/accounts, disconnect, inbox queries, learned places, pending settlement and cancelled-charge queries, `findLinksForExpenses` |
| `repositories/plaidFileImportRepository.js` | `applyFileImport` and the file import account / date lookups |
| `repositories/plaidBalanceCheckRepository.js` | Balance-check queries, `markSettled`, `bankReportsPostingDates` |
| `repositories/plaidSyncRepository.js` | `applySyncBatch` (atomic page apply + cursor), one handler per case in this order: `_replacePending`, `_takeOverFileRow`, `_reattachOrphan`, `_insert`, `_settleInPlace`, `_update`, `_applyRemoval` (a settled row never goes back to pending) |
| `repositories/plaidLinkRepository.js` | Links to fixed expenses and income (candidates, link / unlink, confirmations for their screens) through the shared `linkTransaction(conn, kind, …)` / `unlinkTransaction(kind, …)`; `plaidCardPaymentRepository.link` uses the same helper |
| `repositories/plaidSql.js` | SQL fragments the repositories share (`STAGED_COLUMNS`, category columns) |
| `services/plaidConnectionSupport.js` | Shared by the two below: Plaid client, error-code sets, `connectionStatus`, `plaidErrorOf`, `toServiceError` |
| `services/plaidService.js` | Link token, connect (Trial counter, orphan cleanup), `markReconnected`, `requestRefresh` (2.8), mapping (+ `plaid_account_updated`), disconnect (atomic), `getStatus` (`needsAttention`, `staleData`); passes the sync calls through to `plaidSyncService` |
| `services/plaidSyncService.js` | `syncItem` (per-item lock, mutation-during-pagination restart ×3, `/accounts/get` balances, `/item/get` + institution status, settle-from-balance when the balances were refreshed, error recorded once as `plaid_sync_failed`), `syncAll`, `findStaleItems`, `syncItems` |
| `services/plaidInboxService.js` | `listInbox`: candidates, place and category suggestions, cancelled charges, `source: file\|plaid` |
| `services/plaidReviewService.js` | The decisions: add / match / match-fixed / match-income / add-income / ignore / unignore (409 when a sync changed the row meanwhile; Add as expense creates and links in one transaction, so nothing is left behind), each under the per-row lock, logging through `logReview` |
| `services/plaidLoanPaymentService.js` | 3.4: the loan payment a bank payment confirming a loan's fixed expense can be: `attachOffers` (the Inbox's `fixedCandidates[].loanPayment`), `plan` (validates before anything changes), `apply` (records through `loanPaymentService` or links, then names it on the confirmation); `utils/loanPaymentOffer.js` holds the 5-day window and `pickExistingPayment` |
| `services/plaidSettlementService.js` | `applySettlements` (pending charge settled or changed, posted date from the bank; logs `settle_failed` when the expense can't be updated) and `resolveCancelled` |
| `services/plaidInboxSupport.js` | Shared by the three above and `plaidCardPaymentService`: errors, per-row in-flight lock, `requireNew`, `logReview`, `postedDateChange` / `postedDateFor` |
| `services/plaidCardBalanceService.js` | Credit card balance check (4.2), `applyBankCreditLimit`, `settleFromBalance` |
| `services/plaidFileImportService.js` | `importFile` (validation, default start date, preview / apply, settlements, `plaid_file_imported`) |
| `services/plaidSettingsService.js` | Load/save/test/clear keys (encrypted secret), environment switch guard |
| `services/plaidSyncSchedulerService.js` | 5-minute tick: syncs banks older than interval − 3 min within active hours (business timezone); settings |
| `services/categorySuggestionService.getSuggestedCategories` | One grouped query for all inbox places (689 ms → 8 ms on production data) |
| `expenseService.getExpenses` / `fixedExpenseService` / `incomeService` | Attach `bankLink` / `bankConfirmation` for the UI |

**Sync rules:**
- **New rows:** pending and posted transactions are staged. A new Plaid transaction that matches an unclaimed bank-file row takes it over (2.7); one that matches a row kept from a disconnected connection re-attaches to it (2.2).
- **Updates and removals:** modified and removed rows only touch `status = 'new'`, except pending rows:
  - a posted transaction carrying `pending_transaction_id` replaces its pending row in place (keeping status and links);
  - a pending row that Plaid now sends as settled is updated and settled, reviewed or not; a settled row never goes back to pending;
  - a linked pending row whose amount changes is updated;
  - linked rows are returned as `settlements` and applied after the commit. The expense follows the bank if it still has the previous amount and isn't reimbursed or insurance-tracked; credit cards get `posted_date`;
  - a removed linked pending row gets `removed_at` and is reviewed as **Cancelled at bank** (Link to a settled row on the same account within 10 days and 25%, Keep, or Delete expense).
- **After the batch:** balances (`/accounts/get`), freshness (`/item/get`, institution status), settlements, then `settleFromBalance` for banks whose balance leaves pending out (only when the balances were refreshed in this sync).

## API (`/api/plaid`, behind `authMiddleware`; 503 when not configured except status and settings)

| Method | Path | Notes |
|---|---|---|
| GET | `/status` | `{ enabled, source, environment, trial, needsAttention, staleData }` |
| GET/PUT/DELETE | `/settings`; POST `/settings/test` | Keys; secret only ever masked |
| POST | `/link-token { itemId? }`; GET/POST `/items`; DELETE `/items/:id` | Connect (or update mode with `itemId`), list, disconnect |
| POST | `/items/:id/reconnected` | After update mode: clear the error, log, sync |
| POST | `/items/:id/refresh` | Ask Plaid to fetch now; `{ status: 'refreshing' \| 'needs_login' }` (2.8) |
| PUT | `/accounts/:id` | `{ paymentMethodId \| null }` |
| POST | `/accounts/:id/import-file` | `{ csv, fromDate?, dryRun? }`, 2 MB route-scoped JSON limit (2.7) |
| POST | `/sync` (`?ifStaleMinutes=N` for sync-on-open, background) | |
| GET | `/card-balances`; POST `/card-balances/:id/use-bank-limit` | Balance check (4.2) |
| GET/PUT | `/sync-settings` | Automatic sync schedule |
| GET | `/inbox?status=new\|ignored` | Rows with candidates and suggestions; `cancelled` for `new` |
| POST | `/inbox/:id/{add,match,match-fixed,match-income,add-income,cancelled,ignore,unignore}` | Decisions |

## Activity log and sync

| Event | Entity | When |
|---|---|---|
| `plaid_item_added` / `plaid_item_deleted` | plaid_item | Connect / disconnect |
| `plaid_item_updated` | plaid_item | Reconnected after a login error, or logged in again |
| `plaid_sync_failed` | plaid_item | A bank first goes into error |
| `plaid_account_updated` | plaid_account | Mapping changed |
| `plaid_sync_completed` | plaid_transaction | Per bank, a sync that brought anything (manual, scheduled, on open, after a login): transaction counts incl. re-attached, and changed balances of mapped accounts |
| `plaid_file_imported` | plaid_transaction | A bank file added or updated rows |
| `plaid_transaction_updated` | plaid_transaction | Inbox decisions (`add`, `match`, `match_fixed`, `match_income`, `add_income`, `ignore`, `unignore`, `cancelled_keep`, `cancelled_delete`) and sync-driven `settled` / `pending_changed` / `settle_failed` |
| `settings_updated` | settings | `section: 'plaid'` (keys, never values) or `'plaid_auto_sync'` |

All `plaid_*` entity types route to the `plaid` window event. Consumers: `ImportInbox`, `BankConnections`, `useBankAccountLinks`, `usePlaidStatus` and `useCardBalanceChecks`. The records created or changed also log their own events (`expense_added`, `fixed_expense_updated`, …). Balance changes of unmapped accounts aren't logged: investments until 4.1a, loans until 4.1b.

## Frontend (`components/bank-import/`)

- **`BankImportButton`:** header entry, hidden unless enabled, with the Inbox count badge (2.3) and the red attention / amber stale dot. It runs sync-on-open: on load, on tab visible (throttled to 5 min), and on modal open.
- **`BankImportModal`:** the Inbox and Connections tabs, portalled to `<body>`.
- **`ImportInbox`:** the Inbox tab: loading, filters, the Cancelled-at-bank section, and decisions through the `inbox/inboxActions` map (`INBOX_ACTIONS`: action → API call and whether it changes other screens). Its parts are in `inbox/`: `InboxRow` (badges, buttons, the open form or picker), `AddExpenseForm` and `AddIncomeForm` (place, category or income name pre-filled), `MatchPicker` with `IncomeCandidates` (expenses, fixed expenses, income), `CancelledRow`, and `inboxFormat` helpers.
- **`BankConnections`:** the Connections tab: load, Sync now, mapping, Disconnect, Trial counter; contains `AutoSyncSettings`. Its parts are in `connections/`: `BankConnectionCard` (one bank: status chip, freshness line, Reconnect / Log in again / Disconnect, accounts with mapping and Import file via `BankFileImport`), `BankFreshness`, `connectionStatus` texts, and `usePlaidLinkFlow` (Plaid Link: connect with the Trial confirm, Reconnect and Log in again in update mode).
- **`BankFileImport`:** file picker, preview, editable start date, Import.
- **`PlaidSettings`:** the Settings → Bank Import screen.
- **`bankConfirmation.js`:** pill states for the expense list and Fixed Expenses: `confirmed` green, `pending` yellow, `differs` / `cancelled` red-orange.
- **`cardBalanceCheck.js`**, **`CardBankBalance`** and `hooks/useCardBalanceChecks`: the balance check on the Financial card table and the card detail view.
- **`IncomeConfirmationIndicator`:** income has no pill, so it shows an icon.
- **`BankLinkedBadge`** with `hooks/useBankAccountLinks`: the Financial page badge on mapped payment methods; **`BankBalance`** (`bankBalanceUtils.js`) next to it: the bank's balance of a mapped chequing/savings account (4.3).
- **`notifications/BankAttentionBanner`** with `hooks/usePlaidStatus`: the main-screen banner when a bank needs the user.

---

# Phase 0 findings (2026-11-02)

Production on the Trial plan: **Wealthsimple** (chequing, Visa, line of credit, 4 RRSP, 3 RESP) and **CIBC** (Mastercard). Measured with read-only calls (counts only).

| Measure | CIBC | Wealthsimple | Consequence |
|---|---|---|---|
| Login | Credentials, no OAuth | Credentials, no OAuth | Q1 closed: no `redirect_uri` needed; no consent expiry |
| Purchase date (`authorized_date`) | 20/20 (≈1.2 days before posting) | 0/86 | Wealthsimple expenses get the posting date |
| Pending | Marked `pending`; settles under a new id with `pending_transaction_id` | Sent as **settled** while still pending in the Wealthsimple app | CIBC: yellow → green. Wealthsimple: green at once; later amount changes arrive as *modified* (2.5 R10) |
| Balance includes pending | Yes, via `limit − available` | No (cached balance lags) | Balance check rules (4.2) |
| `merchant_name` | 18/20 | 51/86 | Place falls back to the raw description for ~40% of Wealthsimple rows |
| `merchant_entity_id` / logo / website | 9/20 | 17/86 | Merchant-id rules (5.2), logos |
| `personal_finance_category` | 20/20; 13 HIGH+ | 86/86; 31 HIGH+ (55 LOW) | Suggestions need confidence (5.1); classification (3.1) can use primary/detailed |
| Not-spending share | 1 LOAN_PAYMENTS | 10 TRANSFER_OUT, 7 TRANSFER_IN, 5 INCOME, 3 LOAN_PAYMENTS of 86 | ~30% of Wealthsimple rows aren't spending: Phase 3 |
| Location (city) | 18/20 | 0/86 | Low value |
| Extra products supported | Liabilities, Recurring, Transactions refresh | Investments, Transactions refresh (no Liabilities, no Recurring) | Phase 6 is per bank |
| Balances | every account | every account (incl. RRSP, RESP, LOC) | Phase 4 needs no extra product |

Balance check on the same day, done right (4.2 rules): CIBC tracker $1,554.40 = bank $1,554.40; WS VISA $2,129.92 vs $2,115.23. The difference is one $14.69 charge still pending at Wealthsimple. A naive comparison showed −$646.81 / −$1,000.00: it used the stored `current_balance`, which included some future-dated expenses (retired in 2.4 R7), and CIBC's balance excludes pending.

# Production findings (2026-11-03 → 07)

What a week of real use showed; each one shaped 2.6–2.8 and the merge rules in 2.7.

| Finding | Evidence | Consequence |
|---|---|---|
| Both banks are **Classic** (credential) connections at Plaid; no OAuth in Canada | `institutionsSearch`: `oauth: false` for CIBC, Wealthsimple, Simplii | Outages and login prompts will recur; nothing to switch to |
| **Wealthsimple outage at Plaid**, Nov 3 → Nov 6 | `/item/get` last successful update stuck; institution status DOWN (`error_plaid`); our syncs kept succeeding with nothing new. A re-login didn't help; it recovered on its own | 2.6 "Not updating"; 2.7 file import as the fallback |
| **CIBC only gives Plaid data during a login** | New CIBC transactions arrived only right after a login, never from the scheduled syncs in between; the login expires ~24 h later (`ITEM_LOGIN_REQUIRED` at the next sync). `/transactions/refresh` returns `ITEM_LOGIN_REQUIRED` even minutes after a login. A login on a connection Plaid considers healthy fetched nothing; a login on one marked as needing a login fetched at once (Nov 6) | 2.8: Log in again = refresh request, then the login when needed |
| CIBC's pending charges arrive pending, then settle under a new id | As in Phase 0; the CIBC file then had Shoppers settled while Plaid still had it pending | 2.7: a file can settle a Plaid pending row |
| Wealthsimple never flags pending through Plaid, and its card balance leaves pending out | Plaid rows `pending = 0`, no `authorized_date`; the file marks them Pending; WS VISA differed from the tracker by exactly the pending charges | File pending rows stay pending after takeover; `settleFromBalance` settles them when the balance includes them |
| File vs Plaid dates | WS file date = purchase date, 0–1 day before Plaid's; CIBC file date = posting date = Plaid `date` | `dateKind` per format; ±3 days pairing; Plaid's `authorized_date` wins when present |
| Pairing quality on real data | WS card 51/51 and chequing 39/39 already-received rows paired exactly | Exact amount ±3 days is enough; the 25% tolerance only applies when one side is pending |
| Place names | Raw bank text matched the saved place for 32 of 78 reviewed rows; with learned places and the existing-place prefix, 57 of 78 | Inbox place suggestions (shipped in 1.21.1, a first step towards 5.2) |
| Plaid Dashboard limits on Trial | The Institution Status page isn't available on the Trial plan | 2.6 uses the API (`/item/get`, `/institutions/get_by_id`) |
| CIBC login fetches are unreliable | Nov 7 14:45: the Log in again flow ran as designed (refresh refused → login) but Plaid didn't fetch; Nov 7 02:37, the same sequence did. The login still renewed the session, so the daily "login required" came later | Don't rely on 2.8 for CIBC data; the file import is the dependable path (Q15) |
| **RBC can't be connected** | Nov 8: Link reported RBC's sign-in verification (MFA) as incompatible. No Item was created, Trial counter unchanged (3) | 2.9: file import into a payment method without Plaid |
| **Wealthsimple's Plaid `date` is mostly the purchase date** (Nov 7) | WS VISA: 45 of 58 rows have no `authorized_date`, 19 fall on a Saturday or Sunday, no `pending_transaction_id` ever; CIBC: 25 of 30 posted a day after authorization, none on a weekend | 1.24.1: a same-day date is evidence only from a bank whose dates are posting dates (`bankReportsPostingDates`: some later than the authorization date, at most 1 in 10 on a weekend) |
| **Plaid taking over a file row didn't update the posted date** (Nov 7 spot check) | Dollarama, added from a WS file dated Nov 5; Plaid took the row over with Nov 6, but the expense kept no posted date (only pending file rows passed dates on) | Fixed: a settled, linked file row passes Plaid's later date on (`postedDateOnly` settlement, `posted_date` log action) |

---

# Roadmap

| Phase | Goal | Depends on |
|---|---|---|
| **2** Foundation | Keep what Plaid sends; reconnect without new Trial slots; data freshness, bank file fallback, login-only banks (2.6–2.8, built); bank files without Plaid (2.9); inbox badge; refactors and hygiene | — |
| **3** Money that isn't spending | Classify and record card payments, contributions, loan payments, refunds, transfers | 2.1, 2.4 |
| **4** Balances | Investment and loan values from bank balances; credit card balance check; bank balances shown for debit accounts (4.3) | 2.1 (3.2 makes 4.2 sharper) |
| **5** Less typing | Plaid categories, merchant rules, bulk actions | 2.1, 3.1 |
| **6** Extra Plaid products | CIBC statements and due dates (Liabilities); Wealthsimple contributions and holdings (Investments); fresh-data button | 2.2, 4.2 / 3.3 |
| **7** Webhooks (optional) | Near-instant sync for installs with a public hostname | 2.2 |

**Delivery:** one PR per numbered item. Release (`gh workflow run release.yml`, MINOR) after each phase, or after any item the owner wants in production sooner. Before each production deploy, take a DB backup (`VACUUM INTO`), and run full-suite validation with `.\scripts\run-test-summary.ps1`.

## Phase 2: Foundation

### 2.1 Keep everything Plaid already sends

> **Status: built** (with 3.1, one PR). As built:
> - Migration `plaid_capture_v1` adds `merchant_entity_id`, `logo_url`, `website`, `original_description`, `payment_channel` to `plaid_transactions` (plus 3.1's `review_bucket` / `bucket_overridden`) and creates `idx_plaid_transactions_merchant_entity`; same end state in `schema.js` (the index only in the migration). No `plaid_accounts` columns (balances were done with 4.2).
> - `plaidSql` `CAPTURE_COLUMNS` / `captureValues` / `CAPTURE_SET_FIELDS`, next to the `pfc_*` ones: every insert and update path of `applySyncBatch` (insert, update, settle in place, replace pending, file takeover, re-attach) writes them, with `COALESCE` so a sync without them never clears them. `/transactions/sync` is called with `options: { include_original_description: true }`.
> - **Backfill (built, with 2.5):** `plaidBackfillService.backfillCapture` runs after the first sync following the upgrade, once per bank (setting `plaid_capture_backfill_done`, a JSON list of bank ids). For Plaid rows still to review or ignored that lack the category or payment channel, it reads `/transactions/get` (read-only, from the oldest such row, at most 90 days back, include original description) and fills only the empty fields, then reclassifies the Inbox tab of rows still to review. A bank with no such row is not asked about; a failed lookup is retried after a restart. Reviewed rows are left as they are. Checked against production data before building: 5 Plaid rows to review and 19 ignored ones lacked the fields.
> - **Dropped (owner, this PR):** showing the merchant logo in Inbox rows (requirement 3). The Content-Security-Policy only allows the app's own images, and loading Plaid's CDN images would make every browser that opens the Inbox contact Plaid, which doesn't fit a self-hosted LAN install. The `logo_url` stays stored. Nothing else reads the new columns yet.

**Why first:** Phases 3–5 all need data we receive on every sync and currently discard.

**Requirements**
1. Store, for every staged transaction:
   - `personal_finance_category` primary, detailed and confidence (**done with 3.2's groundwork**: migration `plaid_transactions_pfc_v1`, written on insert and every update path, `COALESCE` so a sync without it never clears it);
   - `merchant_entity_id`, `logo_url`, `website`, `original_description`;
   - `payment_channel`.
2. Store, for every account on every sync: `current`, `available`, `limit`, currency, and the time received. **Done with 4.2** (`plaid_account_balances_v1`); drop the `plaid_accounts` columns from `plaid_capture_v1`.
3. No behaviour change in this PR beyond showing a merchant logo (when present) in inbox rows. **Logo dropped; see the status above.**

**Design**
- **Migration `plaid_capture_v1`:**
  - `plaid_transactions` + `merchant_entity_id`, `logo_url`, `website`, `original_description`, `payment_channel` (all TEXT). The `pfc_*` columns already exist (`plaid_transactions_pfc_v1`).
  - `plaid_accounts` + `current_balance`, `available_balance`, `credit_limit` (REAL), `balance_currency`, `balance_as_of` (TEXT).
  - Same end state in `schema.js`.
  - Index `idx_plaid_transactions_merchant_entity` in the migration, because the column is migration-added.
- **Sync:**
  - `_fetchAllPages` already receives the accounts; `upsertAccount` writes their balances.
  - `applySyncBatch` writes the new transaction columns on insert and on update of `new` rows.
  - Request `include_original_description: true` via `options` on `/transactions/sync`.
- **Existing rows:** `pfc_*` stays NULL for rows staged before the migration (Q4: new rows only). A one-off backfill for **unreviewed** rows via `/transactions/get` (read-only, last 30 days) runs on the first sync after the migration. It is gated by setting `plaid_capture_backfill_done`. **Built** (per bank rather than global, up to 90 days; see the status above).

**Tests:** capture on insert/update; reviewed rows unchanged; balance capture; backfill runs once.
**Docs:** DATABASE_SCHEMA, DATABASE_MIGRATIONS, PLAID_INTEGRATION (data section).

### 2.2 Reconnect expired logins (update mode) and item status

> **Status: mostly built (v1.18.0)**, after the 2026-11-03 CIBC incident (an expired login noticed only on the Connections tab, then fixed with disconnect, which cost a slot and left orphaned rows). Built without a migration:
> - `connectionStatus(item)` derives `ok` / `needs_login` / `gone` / `error` from `last_error` (`LOGIN_CODES`, `GONE_ITEM_CODES`); items carry `status`, `/status` returns `needsAttention`.
> - `createLinkToken({ itemId })` (update mode), `markReconnected(id)` + `POST /items/:id/reconnected`, `plaid_item_updated`.
> - Header attention dot (opens Connections), main-screen `BankAttentionBanner`, status chips + Reconnect, shared `usePlaidStatus` hook, `openBankImport(tab)` event.
> - Not in the original design, added for the incident: **re-attach on reconnect.** A disconnect + new connection re-sends ~30 days under new transaction ids; `applySyncBatch` re-attaches kept rows (`plaid_account_id IS NULL`, added/matched) by exact match, or a posted txn to a kept pending one (purchase date, name, amount ±25%), instead of inserting duplicates. `bankLink.disconnected` explains a pending pill that can't settle.
>
> **Still open:** `consent_expiring` / `/item/get` consent refresh (req. 1, 5; no current bank has an expiry, so low value), the `institution_down` split from `error` (2.6 shows Plaid's institution status instead), and the status column migration (only needed if status must survive something other than `last_error`, e.g. webhooks in Phase 7).
>
> **Verified in production** instead of the Sandbox `reset_login` check: CIBC went to `ITEM_LOGIN_REQUIRED` daily (Nov 3–6) and Reconnect repaired it each time on the same Item (Trial counter unchanged, sync cursor kept, no duplicates).

**Problem:** a password change or MFA reset makes the Item fail with `ITEM_LOGIN_REQUIRED`. Today the only fix is disconnect + reconnect, which costs a Trial slot and the cursor.

**Requirements**
1. Item health is tracked:
   - `ok`;
   - `needs_reauth` (`ITEM_LOGIN_REQUIRED`, `INVALID_CREDENTIALS`, `INVALID_MFA`, `USER_SETUP_REQUIRED`, `PENDING_DISCONNECT`);
   - `consent_expiring` (consent ends within 14 days; neither current bank has an expiry);
   - `error` (other item errors);
   - `institution_down` (transient, no user action).
2. Connections shows a status chip and **Reconnect** for `needs_reauth` / `consent_expiring`. It opens Link in **update mode** for the same Item: no new slot, cursor kept.
3. After a successful reconnect: status `ok`, `last_error` cleared, immediate sync.
4. The header icon shows an attention dot when any Item needs the user.
5. Consent expiry is refreshed from `/item/get` after connect, after reconnect and daily (first scheduler tick of the day).

**Design**
- **Migration `plaid_item_status_v1`:** `plaid_items` + `status TEXT NOT NULL DEFAULT 'ok'` (CHECK), `consent_expires_at`, `status_changed_at`. Backfill: rows with `last_error` → `error` or `needs_reauth` by code.
- **`plaidService`:**
  - `createLinkToken({ itemId })` sends update mode: `access_token`, no `products`.
  - `markReconnected(itemId)`: update mode has no public token to exchange.
  - `_classifyItemError(code)` replaces `setItemError`.
  - `refreshItemStatus(itemId)`.
  - `NEEDS_USER_CODES` in `findStaleItems` becomes `status = 'needs_reauth'`.
- **Routes:** `POST /link-token { itemId? }`, `POST /items/:id/reconnected`.
- **Activity log:** `plaid_item_updated` (reconnected; status changed to needs-reauth).
- **Sandbox path:** `/sandbox/item/reset_login`.

**Tests:** classification table; update-mode token has no products; reconnect doesn't increment the Trial counter; scheduler skips `needs_reauth`.
**Docs:** PLAID_INTEGRATION (Connections, Limitations), API, ACTIVITY_LOG, DATABASE_SCHEMA/MIGRATIONS.

### 2.3 Inbox count badge

> **Status: built.** As built:
> - `GET /status` adds `toReview` (`needsAttention` already existed): `plaidRepository.countToReview()` counts exactly what the To review tab lists, i.e. `new` rows on accounts mapped to a payment method (the same join as `findInbox`, pending ones included) plus pending charges the bank dropped that wait for a decision (they are `added`/`matched` rows shown at the top, so "not pending-cancelled" in the original wording would have left them out). Later it counts only `review_bucket = 'spending'`.
> - `BankImportButton` shows it bottom right of the icon (the warning dot stays top right), capped at **99+**, and in the button's label.
> - It reloads on `plaid` sync events and on `refreshTrigger` / `currentMonthExpenseCount` changes in the expense context (the server sends a tab no event for its own changes: deleting a linked expense returns its bank row to the Inbox); after the sync this tab started; after every Inbox decision (`onInboxChanged`); and when the modal closes. `usePlaidStatus` now returns a `reload` and ignores out-of-order responses.

**Requirements:** the header bank icon shows the number to review (status `new`, mapped accounts, not pending-cancelled; later only `review_bucket = 'spending'`), next to 2.2's attention dot (built; the count must not hide it).

**Design:**
- `GET /status` adds `toReview` and `needsAttention` (one indexed `COUNT(*)`).
- `BankImportButton` reloads them on the `plaid` / `expense` sync events.

**Tests:** counts; badge updates on `syncEvent`.
**Docs:** PLAID_INTEGRATION, USER_GUIDE.

### 2.4 Refactoring and cleanup

Planned now, because Phase 3 adds five more inbox actions and three more link tables. Each item is a separate commit with tests unchanged or extended.

| # | Item | Acceptance |
|---|---|---|
| R1 | **Built.** Split `plaidInboxService` (652 lines) into: `plaidInboxService` (listing, candidates, suggestions; 242 lines), `plaidReviewService` (the decisions; 297) and `plaidSettlementService` (`applySettlements`, `resolveCancelled`; 131). The shared helpers, including `postedDateChange` / `postedDateFor`, live in `plaidInboxSupport`. The controller, `plaidService` and `plaidFileImportService` call the new modules; the old private `_requireNew` / `_exclusive` / `_logReview` wrappers are gone | Same behaviour (the Plaid suites pass unchanged apart from the module names); each file under ~300 lines |
| R2 | **Built.** `plaidRepository` 1,008 → 585 lines. Link tables in `plaidLinkRepository` (fixed expenses, income), with one `linkTransaction(conn, kind, …)` (row must still be `new`; marks it reviewed and inserts the link, both or neither) and `unlinkTransaction(kind, …)`; table and column names come only from its `LINKS` map. `plaidCardPaymentRepository.link` uses the same helper. `applySyncBatch` moved to `plaidSyncRepository` and split into one handler per case (`_replacePending`, `_takeOverFileRow`, `_reattachOrphan`, `_insert`, `_settleInPlace`, `_update`, `_applyRemoval`) sharing a per-batch context. Shared SQL fragments in `plaidSql`. Each handler is mutation-checked (disabling it fails tests); the "still `new`" guard got its own tests | New link tables need no copy-paste: add an entry to `LINKS` |
| R3 | **Built.** `ImportInbox.jsx` 482 → 160 lines: `inbox/InboxRow`, `AddExpenseForm`, `AddIncomeForm`, `MatchPicker`, `IncomeCandidates`, `CancelledRow`, `inboxFormat`; the action `if/else` chain is `inbox/inboxActions` (`INBOX_ACTIONS`: `run` plus `changesData`, which decides whether expenses and the Inbox reload). `BankConnections.jsx` 400 → 174: `connections/BankConnectionCard`, `BankFreshness`, `connectionStatus`, and `usePlaidLinkFlow` (Plaid Link state and the connect / reconnect / log-in-again flows). Largest new file 114 lines. The 156 bank-import tests pass unchanged; the action map, reload-after-action, Trial confirm and both update-mode paths are mutation-checked | Same tests pass; adding an action is one map entry plus one component |
| R4 | **Built.** `plaidMatching` holds the shared ranking helpers: `nameTokens`, `descriptionKey(txn)` (merchant name, else bank name, trimmed and lower-cased: the key learned names are stored under), `monthIndex` / `monthIndexOfDate` / `monthWindow(dates, margin)` (the planned-month search window), and `PENDING_AMOUNT_TOLERANCE` (the $0.25 a pending charge may move by when it posts, used by settlement, sync re-attach and the file merge). Income ranking uses them; contributions and loans will in 3.3 / 3.4. New unit tests cover each helper | Income ranking PBT unchanged (passes as is) |
| R5 | **Built.** Add as expense creates the expense and marks the bank row added in one transaction (`dbHelper.runInTransaction`): `expenseService.createExpenseInTransaction` validates and inserts on the open transaction and returns `logCreated()`, so `expense_added` is logged only after the commit. If a sync changed the row meanwhile the expense rolls back and the user gets the same 409 as before; the interim delete-after-the-fact is gone. Mutation-checked: without the transaction the rollback test fails | No orphan expense if linking fails |
| R6 | **Built.** `backend/test/plaidFixtures.js`: `sqlHelpers(getDb)` (the `run`/`get`/`all` wrappers every Plaid integration test repeated), `insertItem`, and the Plaid API builders `account`, `txn`, `page`, `plaidError`. Used by all eight Plaid integration test files. `stage()` stays per file: each stages different columns with its own defaults, and the local helper keeps the test data readable | Duplicated helpers removed from the Plaid test files |
| R7 | **Built (Q14: retired).** Card balances are always computed as of today. Nothing writes `payment_methods.current_balance` any more (expense create/update/delete, payments, `recalculate-balance`) and nothing reads it: the payment reminder for a card without a statement (no billing cycle day) uses `paymentMethodBalanceService.calculateCurrentBalance`, like the Financial page. The New card form's Initial Balance is gone (it was saved but never part of a shown balance). The column stays (no migration). Recalculating on every change was rejected: a future-dated expense joins the balance on its date, when nothing writes | Reminder fallback equals the computed as-of-today balance; a future-dated expense counts only from its date (`paymentMethodBalanceService.computed.integration.test.js`) |
| R8 | **Built.** One `fail(message, statusCode, extra)` in `utils/httpError` (was defined in 6 Plaid files); `toCents` / `round2` in `utils/money`; `PENDING_AMOUNT_TOLERANCE` (plaidMatching) and `FILE_ID_PREFIX` replace the `0.25` / `'file:%'` literals; the misplaced `plaidRepository` JSDoc moved. `getPlaidStatus` shares one request between callers in the same tick (the header badge, Financial page and balance hooks each asked on every `plaid` event); an aborted caller only rejects itself. No `PoC` wording was left in user-facing text | No `PoC` in user-facing text |

### 2.5 Data hygiene

> **Status: built (this PR), except 2.5.4, which is obsolete.** As built:
> - **2.5.1:** `plaidRetentionService.run`, a daily cron (02:30 UTC, `server.js`), deletes `ignored` rows with no expense link whose purchase date (else posted date) is before today minus `plaid_retention_months` (default 2, whole months 1–120). Only ignored rows: a `not_expense` row still in the Inbox is unreviewed and stays, and every reviewed row (added, matched, linked to a payment) is never touched. It does nothing while Plaid isn't configured (principle 1) and logs `plaid_transactions_cleaned` when it removed rows. **No screen for the setting yet.** Production had no ignored row older than 2 months when this was built. Consequence (documented): a bank file imported from an earlier start date brings deleted ignored rows back to the Inbox once, since the duplicate check needs the row.
> - **2.5.2:** `countNewUnmapped` counts only rows of an account Plaid listed that has no payment method; `countNewUnknownAccount` counts rows with no account at all. `GET /inbox` returns `hiddenUnknown` next to `hiddenUnmapped`, and the Inbox says so without a Map accounts link. Those rows aren't repaired by a later sync (the account id Plaid sent isn't stored); they stay hidden.
> - **2.5.3:** `useDataSync` routes `settings` (the entity of every `settings_updated` event) to the window event `plaid-settings-changed`, also after a reconnect from a hidden tab. The event is fired for any settings change, not only Plaid's: the status re-check it causes is one cheap request.
> - **2.5.4: obsolete (owner, this PR).** The v1.17.0 upgrade is long past and production got the one-off fix by hand; a sync only sends changes, so a backfill now would find nothing missing and only add a Plaid call. Not built.
> - **2.5.5 (R10):** `plaidSyncRepository._followModifiedAmount`: a *modified* amount on a reviewed, settled row linked to an **expense** takes the new amount on the row (nothing else) and goes through `applySettlements`, so the expense follows when it still has the previous bank amount (not reimbursed or insurance-tracked) and the change is logged (`amount_changed`). Rows linked to a fixed expense, income source or card payment aren't followed: their amounts aren't tied to the bank's.
> - **2.5.6** was done in 1.24.6; **2.5.7**'s backfill is `plaidBackfillService.backfillPostedDates`: after the first sync following the upgrade (setting `plaid_posted_date_backfill_done`) every credit card expense without a posted date that is linked to a settled bank row gets the bank's date where the bank reports real posting dates (CIBC), else the form's estimate capped at today. A posted date already set is never replaced; one summary `plaid_posted_dates_backfilled` is logged. Production had 33 such expenses, all Wealthsimple Visa (oldest Oct 4); none of the estimates moves a charge across a statement close (the card closes on the 14th). **Exception to principle 5 (deliberate):** the dates are written directly (`plaidBackfillRepository.fillPostedDates`) rather than through `expenseService`, so 33 `expense_updated` entries become one summary event; nothing else depends on the write, since card balances are computed and billing cycles recompute their balances when read. Both backfills run after the sync outside the request's tab context (like settlements), so the tab that started the sync refreshes too; each step fails independently and is retried after a restart. **2.5.8** is superseded (#520); **2.5.9** and **2.5.10** are built (1.27.0, 1.28.0).

1. **Retention (Q9):** the daily scheduler deletes `ignored` (and Phase 3 `not_expense` reviewed) rows older than 2 months by transaction date. Never linked rows. Setting `plaid_retention_months`. **Built.**
2. **Unknown accounts:** the "hidden, map accounts" count covers only existing unmapped accounts; rows from accounts Plaid never listed are counted separately. **Built.**
3. **Settings across tabs:** `plaid-settings-changed` also reaches other tabs (log `settings_updated` → route `settings` to that window event). **Built.**
4. ~~**Pending backfill on upgrade (R9):** the v1.17.0 upgrade didn't show charges already pending (the sync cursor had passed them). Productize the one-off fix: on the first sync after `plaid_transactions_pending_v1`, call `/transactions/get` (last 21 days) per Item once and insert missing pending rows. Gated by `plaid_pending_backfill_done`.~~ **Obsolete** (see above).
5. **Modified amounts on reviewed rows (R10):** Wealthsimple sends still-pending charges as settled, so a later amount change arrives as *modified* on an added/matched row, which is ignored today. Apply the `pending_changed` rule to any linked row: follow the bank if the expense still has the previous bank amount; log it. **Partly done (1.21.0):** a linked row still pending (e.g. from a Wealthsimple file) follows a *modified* that settles it, amount included. **Built (this PR):** a *modified* amount on a row that is already settled follows the same rule, for rows linked to an expense.
6. **Refresh events (from the 1.21.4 audit):** ~~a sync whose only changes are re-attached rows or refreshed balances logs no `plaid_sync_completed`~~ **Done (1.24.6):** `syncItem` logs one `plaid_sync_completed` per bank whenever a sync brought transactions, re-attached rows or a changed balance of a mapped account (also the sync after a login, which used to be silent). Balances of unmapped investment/loan accounts are left for 4.1a (investments) and 4.1b (loans).
7. **Posted date on every bank-reported card transaction (owner, 2026-11-08):** any credit card expense linked to a settled bank transaction should have a `posted_date`.
   - **Already done (1.24.0–1.24.1):** Match and settlements set the posted date from the settled bank transaction (`postedDateChange`; a bank posting date replaces an estimate). A same-day date only clears a posted date where the bank reports real posting dates (CIBC, `bankReportsPostingDates`).
   - **Still missing (Wealthsimple):** no source has a real posting date. Plaid's single date is the purchase day or the next day, the file has only the purchase date, and a balance settlement only says "posted before this sync" (`settleFromBalance` passes no date). So Sobeys and First Choice (added while pending, settled from the balance) have none, while hand-entered charges have the form's estimate. Proposed: when a Wealthsimple charge settles without a posting date, use the form's rule (next business day after purchase, `utils/businessDays`), capped at the date the settlement was seen; never replace a posted date already set.
     **Built (this PR):** `settleFromBalance` marks its settlements `estimatePostedDate`, and `applySettlements` gives an expense without a posted date the next business day after its purchase, capped at today (`estimatedPostedDate`; a cap landing on the purchase day stores none). `backend/utils/businessDays.js` ports the frontend calendar; both now move Boxing Day to Dec 27 when Christmas is a Sunday (2022, 2033), which the frontend missed.
   - **Also:** older recurring entries linked later have none; backfill linked settled rows once. **Built (this PR):** see the status above.
   - **Why it matters:** the card balance as of today and the statement a charge lands on are both computed from the posted date, and the next-statement marker only works with one.
8. **Balance check: hand-entered charges posting after today (CIBC):** a hand-entered card expense gets the next business day as its posted date, so the tracker's balance as of today leaves it out. CIBC's balance includes pending charges, so with fresh bank data the check would show the amount as unexplained until the posted date (seen 2026-11-08: three Nov 7 charges posting Nov 9; it matched only because CIBC's data was stale). For banks whose balance includes pending, list tracker entries purchased by today but posting later as a known cause ("pending at the bank, posts Nov 9") instead. **Superseded (#520):** the current balance now counts by purchase date, so those charges are in it and the `posts_later` cause is gone.
9. **Bank balance "as of" is when we asked Plaid, not when Plaid last heard from the bank (owner, 2026-11-11):** both balance labels (card balance check `bankBalanceLabel`, Financial page `bankBalanceUtils`) show `balance_as_of`, our sync time. Plaid's balance is only as new as its last fetch from the bank (`bank_updated_at`), and the "out of date" warning waits 12 hours (`isBankDataStale`), so a few-hours-old snapshot looks current.
   - **Seen:** WS VISA at 8:45 pm said "Bank: $2,436.72 (as of 8:45 PM)", tracker $2,467.22, cause "probably still pending: Canadian Tire $30.50". Plaid's data was from its 3:51 pm fetch (balance unchanged since Nov 10, so the charge, sent to Plaid as posted on Nov 10 like every Wealthsimple charge, was still pending at Wealthsimple then). It settled at Wealthsimple after that fetch; its site showed $2,467.22, the tracker's figure, while the check still showed the old snapshot as current.
   - **Proposed:** "as of" = the earlier of `balance_as_of` and `bank_updated_at` (per account; the oldest across a card's accounts). When that is a few hours older than the newest tracker entry the cause explains, the `likely_pending` / `settling` lines add "the bank's balance is from 3:51 PM; it may have settled since". Display only: no numbers or data change.
   - **Tests:** label uses `bank_updated_at` when earlier; cause wording with an old snapshot; Financial page balance label.
   - **Built (this PR):** the card check's `bank.asOf` (backend) and the Financial page's `asOf` are the earliest of min(`balance_as_of`, `bank_updated_at`) over the accounts; both also return `receivedAt` (our sync). Hover text: "Bank's figures from 3:51 PM", plus "Received 8:45 PM (Plaid hadn't fetched newer figures from the bank)" when they differ. `settling` / `likely_pending` causes add "(the bank's balance is from 3:51 PM; it may have settled since)" when the snapshot is at least an hour older than our sync (`bankLagNote`).
10. **Expense marker for Wealthsimple charges Plaid sent as posted (owner, 2026-11-11). Built (derived):** a recent linked charge the balance check lists as `likely_pending` gets `probablyPending: true` on its bank link in `GET /expenses` (`plaidCardBalanceService.probablyPendingIds`, called by `expenseService._markProbablyPending` only when the list has a settled link from the last `LIKELY_PENDING_DAYS`; ~8 ms on production data; a failure leaves the list as is). The pill is yellow ("Probably pending at bank … Confirmed once its balance includes it") and the charge gets the "→ next?" marker near a statement close. Nothing is stored, so it turns green as soon as a balance includes it; the expense list now reloads on `plaid` sync events. The stored variant was rejected: setting `pending = 1` on Plaid rows would make `bankReportsPending` true for Wealthsimple and change the file merge rules.
    - **Problem it fixes:** the flow (balance doesn't match → the charges causing it show pending → green once the balance includes them) existed only for rows the tracker holds as pending (`settling`: Wealthsimple CSV rows; `settleFromBalance`, 1.21.3 / 1.24.5). Wealthsimple sends every charge to Plaid as posted, so Plaid's own rows were green ("Confirmed by bank") while still pending at Wealthsimple. Seen: Canadian Tire $30.50, green from Nov 10 while the balance check said "probably still pending".
    - **Item 9 still applies:** "included in the balance" is judged against Plaid's snapshot, which can be hours old; the charge stays yellow until Plaid fetches a balance that includes it.

**Tests:** retention keeps linked and reviewed rows; unknown-account count; settings event across tabs; modified linked row follows the bank only when untouched; both backfills (fill only empty values, run once).
**Docs:** PLAID_INTEGRATION (Inbox, Pending transactions, Data, Limitations), ACTIVITY_LOG, REAL_TIME_SYNC, API (`hiddenUnknown`).

### 2.6 Data freshness ("Not updating")

> **Status: built.** Added after the 2026-11-04 Wealthsimple outage: Plaid couldn't fetch from Wealthsimple for 20+ hours (institution status DOWN, `error_plaid: 1`) while our syncs kept succeeding with nothing new, so the app looked healthy.

- **Why:** a sync only proves our side works. Plaid's own fetch from the bank is separate and invisible without asking.
- **Capture:** after each sync, `_refreshHealth` calls `/item/get` (`status.transactions.last_successful_update` / `last_failed_update`) and `/institutions/get_by_id` with `include_status` (`transactions_updates.status` / `last_status_change`). Both free. Stored by migration `plaid_item_freshness_v1`; failures keep the previous values and never fail the sync.
- **Status:** `connectionStatus` returns `stale` when there is no `last_error` and `bank_updated_at` is over 12 hours old (`STALE_AFTER_HOURS`). Plaid's institution rating is shown but never used to flag: it showed CIBC DOWN for weeks while CIBC worked.
- **UI:** `/status` adds `staleData`; amber header dot (red `needsAttention` wins); Connections shows a "Not updating" chip, "Bank data updated by Plaid: <time>" for every bank, and Plaid's rating when it's down or degraded. Stale banks keep syncing automatically.
- **Not here:** the Dashboard's Institution Status page isn't available on the Trial plan, which is why this uses the API.

### 2.7 Bank file import (fallback)

> **Status: built.** Added during the Nov 2026 Wealthsimple outage at Plaid (classic connection, 0% success) and CIBC's daily login prompts: both banks are Classic (credential-based) at Plaid, with no OAuth option in Canada yet, so outages will recur.

- **Formats** (`utils/bankFileImport.js`, detected from content):
  - Wealthsimple credit card (`transaction_date, transaction_type, status, merchant, amount, …`) and Wealthsimple chequing (`…, transaction_time, account_number, …, payee, amount`). `dateKind: purchase`. `status = Pending` → `pending = 1` (better than Plaid for Wealthsimple).
  - CIBC credit card: headerless `date, description, debit, credit, masked card`. Debit → +, credit → −. `dateKind: posted`, never pending. Can list several cards (second cardholder); one must end with the account mask.
  - Amounts are converted to Plaid's sign.
- **Identity:** `transaction_id = file:<sha256>` of format, account, date, amount cents, the row's identifying fields and its occurrence among identical rows; status excluded, so pending → completed updates in place.
- **Same transaction** (`sameTransaction`): exact amount with dates within ±3 days; or, if either is pending, the same sign, amount within 25% and similar names (first meaningful word). **Posting lag (this PR):** beyond 3 days, a pending charge pairs with a *settled* row dated 4–10 days after it when the amount is exact, the names are similar and the settled row has no purchase date of its own (`postingLagMatch`: a posting-dated CIBC file row against Plaid's pending charge). `pairRows` pairs one-to-one, globally: exact amounts first, then the smallest date gap, then the smallest amount difference.
- **Merge rules** (both directions, `mergeFileIntoRow` / `mergePlaidIntoFileRow`): Plaid's id wins. Pending → settled is one-way; settled evidence is a file's settled row, or Plaid's settled flag only for items that report pending at all (`bankReportsPending`; Wealthsimple never does, so a file's pending row stays pending after takeover until Plaid sends a `modified`, a newer file shows it Completed, or the balance shows it posted: after each sync whose `/accounts/get` succeeded, `plaidCardBalanceService.settleFromBalance` settles the `settling` rows left out of the "still pending" set when exactly one subset of them explains the card difference to the cent; cards whose balance includes pending, stale/erroring banks and ambiguous fits are skipped). Amount: the settled version's. `authorized_date`: Plaid's, else a purchase-dated file's. `date` (posted): Plaid's, or a posted-dated file's when the file settled the row. `merchant_name`: Plaid's, else the file's. Review status and expense link never change. A row settled by a file keeps Plaid's pending id, so Plaid's posted version (with `pending_transaction_id`) still replaces it in place.
- **File import** (`planFileImport`, one DB transaction in `applyFileImport`): same key → unchanged / update; else paired existing row (Plaid or older file row) → merged (counted `updated` if anything changed, else `alreadyFromBank` / `unchanged`); else insert. A settle on a row linked to an expense produces a settlement (`applySettlements`: amount, card posted date).
- **Takeover:** `applySyncBatch` → `_takeOverFileRow` (`plaidSyncRepository`): a new Plaid transaction that is the same transaction as an unclaimed file row on the account takes it over via `mergePlaidIntoFileRow`. Counted as `fromFile` (and `updated`). Plaid pending for an already settled row is ignored (one-way).
- **Default start date:** the first date Plaid sent for the account (older history is already in the tracker), else 30 days back. Verified on production data: WS card 51/51 and chequing 39/39 rows already from Plaid paired exactly (dates 0-1 day apart); the leftovers were exactly the transactions missing since the outage. CIBC: the file settled Shoppers (pending at Plaid) keeping Plaid's purchase date.
- **API/UI:** `POST /accounts/:id/import-file { csv, fromDate?, dryRun? }` (JSON, 2 MB limit on that route and on 2.9's `/payment-methods/:id/import-file` only: `config/requestLimits.js`); Connections → Import file (mapped accounts) with a preview; Inbox "From file" tag; `plaid_file_imported` event. In the card balance check an added/matched row that exists only in a file is a `from_file` cause (Plaid's balance doesn't include it yet); unreviewed or ignored file rows aren't causes. The check warns when the bank's balance is stale (`utils/plaidFreshness.js`, shared with `connectionStatus`).
- **Validation (1.21.4):** a row with an empty amount, or a CIBC row with neither debit nor credit, is rejected (line number in the error), not imported as $0.00. The start date in the preview applies on Enter / leaving the field; older preview responses are ignored.
- **Not handled:** removing rows that disappear from a later export.

### 2.8 Banks that only update during a login ("Log in again")

> **Status: built** (1.21.4 button; #462 refresh request). From the CIBC findings above.

- **Problem:** CIBC lets Plaid fetch only during a login, and only when the connection is marked as needing one. Scheduled syncs find nothing between logins; the login expires after ~24 h. A login through update mode on a connection Plaid still considers healthy fetched nothing (tried Nov 6).
- **Button:** **Log in again** on a bank with status `stale` (Not updating). Reconnect stays for `needs_login`.
- **Flow:** `POST /items/:id/refresh` → `requestRefresh` calls `/transactions/refresh`.
  - Accepted → `{ status: 'refreshing' }`: Plaid fetches in the background; new rows arrive with the next sync.
  - `LOGIN_CODES` (CIBC, always) → the item's `last_error` is set (no activity log entry; the login that follows logs `plaid_item_updated`) → `{ status: 'needs_login' }` → the frontend opens Link update mode at once → `markReconnected` syncs and reports what came in. Verified in production: the login then brought the missing CIBC transactions.
  - Other Plaid errors → 502, the bank is left as it was.
- **Cost:** `/transactions/refresh` works on the Trial plan; on paid plans it may be billed per call. It's only ever called from the button, never automatically.
- **Fallback:** the file import (2.7) works whatever the bank's login state.

### 2.9 Bank files without Plaid (banks Plaid can't connect)

> **Status: built for RBC credit cards (this PR); RBC chequing waits for a sample** (owner, 2026-11-08; scoped 2026-11-28: "for RBC we rarely use our chequing account, the RBC VISA gets a bit of action"). RBC can't be connected: Plaid reports its sign-in verification (MFA) as unsupported for a classic connection. RBC lets you download transactions as CSV, but 2.7 imports files only into a Plaid account, so there was no way in for them. As built, where it differs from the text below:
> - **Format `rbc_credit_card`** (`utils/bankFileFormats.js`), from the owner's real sample: `Account Type, Account Number (in full), Transaction Date (M/D/YYYY), Cheque Number, Description 1, Description 2, CAD$, USD$`; a purchase is a negative `CAD$`, a payment positive. Name = Description 1 + 2; no pending rows. The date is read as the **purchase** date (`dateKind: 'purchase'`): the sample can't tell, so check it on the first real import against a charge's posted date on the statement. A row with no `CAD$` amount is refused (never guessed from `USD$`). The header is shared with RBC's chequing and savings exports, so a format may now carry `accepts(firstRecord)`; those files are refused with their own message until a sample arrives.
> - **Storage (Q17, decided 2026-11-28: rebuild):** migration `plaid_accounts_file_source_v1` makes `plaid_item_id` nullable and adds `source` (`plaid` / `file`). A payment method imported from files only gets a stand-in `file` account (`account_id = file:pm:<id>`) on its first import, with the last four digits of the card number from the first file as `mask` (a later file for another card is refused). Every Inbox / balance-check / takeover query keeps joining `plaid_accounts`; the ones that join `plaid_items` (balance check, auto payment logger) leave file accounts out, so a file-only card has no bank balance and keeps its automatic fixed-expense payments. A preview writes nothing, not even the account (rows are keyed by `pm<payment method id>`).
> - **API:** `POST /payment-methods/:id/import-file` and `GET /file-accounts`; `/status` carries `fileAccounts` (and `toReview` without keys). Credit cards only for now; refused for a card a Plaid account imports into (409) and for cash. Default start date 30 days back (no Plaid history to start from).
> - **UI:** Connections → **Bank files without Plaid**: pick a card no Plaid account imports into, then the same preview / start date / Import panel as 2.7. The Financial-page entry is not built.
> - **Without Plaid keys (requirement 4):** the Inbox and file-import routes no longer sit behind the 503 gate (they never contact Plaid), and the header icon shows when a file account exists. **Not built:** an entry point before the first file import with no keys at all (Q24). `autoLink` and the 2-month retention cleanup also run without keys once a file account exists. **Known limit:** the card number's last four digits from the first file are kept to catch a file for another card, and there is no screen to change them, so a card reissued with a new number refuses its new files (fix when it happens: update `plaid_accounts.mask` for `file:pm:<id>`, or add a reset to Connections).
> - **Takeover:** mapping a Plaid account to a payment method that has a file account moves the file rows to the Plaid account and deletes the stand-in (logged as `plaid_account_updated`); `_takeOverFileRow` then works as in 2.7. Tested at repository and service level only: RBC can't connect today.

**Requirements**
1. Import a bank CSV into a **payment method** directly, with no Plaid connection: Financial page (or Bank Import) → payment method → **Import file**. Same preview / start date / Import flow as 2.7.
2. Rows go to the same Inbox (Add, Match, Ignore, pending, place and category suggestions) with the "From file" tag, and count in the card balance check where a balance is known (none for a file-only card; the check shows "no bank balance").
3. The file ↔ file merge rules of 2.7 apply (same key → update, pending → completed in place). If the bank is connected through Plaid later, Plaid takes the file rows over as in 2.7.
4. Works with Plaid not configured at all (principle 1): Inbox and file import available without keys.
5. New formats per bank as samples arrive: **RBC** first (chequing and Visa exports); the format set stays in `utils/bankFileImport.js`.

**Design (sketch)**
- A synthetic "file-only" account per payment method instead of a Plaid account: either `plaid_accounts` rows with no item (`plaid_item_id` NULL, `source = 'file'`, `payment_method_id` set; needs a table rebuild because `plaid_item_id` is NOT NULL), or a new table. See Q17; the inbox, balance-check and takeover queries already join through `plaid_accounts`.
- `importFile` takes `{ paymentMethodId }` or `{ plaidAccountId }`; the environment check applies only to Plaid accounts. Account-number checks use the payment method's last four digits when set.
- Takeover when the bank is connected later: `_findFileRow` already matches by account; map the new Plaid account to the same payment method and move the file-only account's rows (or match across both accounts for that payment method).
- Bank Import UI is currently hidden without Plaid: show the Inbox (and Import file) whenever file-only accounts exist.

**Open:** Q24 (first import without Plaid keys). Q17 decided.

### Phase 2 exit criteria
- [x] 2.1 capture and backfill in production; PFC and balances visible in the DB for new rows. *(Verified 2026-11-21: both one-off backfills ran after 1.29.0 (`plaid_capture_backfill_done` and `plaid_posted_date_backfill_done` are set), 81 of 181 staged rows carry Plaid's category and 16 a merchant id (reviewed rows from before 1.28.0 are not backfilled, by design), and every account has a stored balance. The merchant logo is dropped.)*
- [x] 2.2 an expired login repaired with Reconnect, without a new Trial slot. *(Verified in production on CIBC instead of a Sandbox `reset_login`; consent expiry still open, low value.)*
- [x] 2.3 badge counts match the inbox. *(`countToReview` mirrors `findInbox` plus the dropped pending charges; tested against both.)*
- [x] R1–R8 merged; no Plaid source file over ~350 lines. *(Released in 1.25.4.Splits with R4–R8: `plaidService` 666 → 346 (+ `plaidSyncService` 314, `plaidConnectionSupport` 53), `plaidRepository` 585 → 357 (+ `plaidFileImportRepository` 84, `plaidBalanceCheckRepository` 165), `plaidCardBalanceService` 398 → 290 (+ `utils/plaidCardBalanceMath` 120), `bankFileImport` 403 → 219 (+ `utils/bankFileFormats` 194). Ticked when this PR merges.)*
- [x] 2.6 a stalled bank shows Not updating, from Plaid's own fetch time.
- [x] 2.7 Wealthsimple and CIBC files imported in production, merged with Plaid in either order without duplicates.
- [x] 2.8 Log in again brings CIBC transactions without a new Trial slot. *(Verified 2026-11-21: since Nov 13 the daily CIBC login brings the day's transactions on the same connection (Nov 14: 4 new, 3 updated; Nov 15: 4 new, 2 updated; Nov 16 and 17: new rows and balance changes); CIBC is still item 3 and the Trial counter is still 3. #462 shipped in 1.22.0; the Nov 6 hand check and the Nov 7 login that brought nothing are in Production findings.)*
- [ ] 2.9 an RBC CSV imported into a payment method with no Plaid connection, reviewed in the Inbox. *(Built; tick after the first real RBC Visa import in production, including checking that the file's date is the purchase date.)*
- [x] 2.5 items merged. *(2.5.1–3, 2.5.5 and the 2.5.7 backfill built in this PR, 2.5.4 retired as obsolete; 2.5.6 done in 1.24.6; 2.5.8 superseded by #520; 2.5.9–10 done in 1.27.0–1.28.0. Ticked when this PR merges.)*
- [ ] Docs per the [matrix](#documentation-matrix); full-suite validation.

## Phase 3: Money that isn't spending

About 30% of Wealthsimple rows are transfers, card payments, income or loan payments. Today they can only be ignored, and the money movement goes unrecorded.

### 3.1 Classification: To review / Not expenses

> **Status: built** (with 2.1, one PR). **Owner decisions** that override the requirements below:
> - **Not expenses** holds only money **out** of an account that isn't a card with Plaid primary category `TRANSFER_OUT` (except Interac e-Transfers) or detailed `LOAN_PAYMENTS_CREDIT_CARD_PAYMENT`, and credits on a card that `kindFor` calls a `card_payment`. **Changed after checking production data (owner, 2026-11-13):** Plaid files e-Transfers to people as `TRANSFER_OUT_ACCOUNT_TRANSFER`, and most of the household's are spending (babysitter, contractor, school committee); other `LOAN_PAYMENTS` (the Pine Canada mortgage debit) are usually confirmed as fixed expenses. Both stay in To review; `kindFor` still names `loan_payment` for 3.4. **To review** keeps everything else: **all deposits** (`TRANSFER_IN` and `INCOME` included: insurer payouts arrive as `TRANSFER_IN` and the income/insurance actions must stay in To review), refunds on a card, bank fees and interest, and rows without a category (staged before it was stored).
> - Not expenses rows keep **all** their actions (record/link card payment, add, match, income, insurance, ignore) plus **Move to To review**; To review rows get a small **Not an expense**.
> - **Changed (owner, 2026-11-27, workflow polish):** **Not an expense means done.** Marking a row not an expense (from either tab) finishes it: `plaidBucketRepository.markNotExpense` sets status `ignored` with bucket `not_expense` and `bucket_overridden = 1` (no new status, so no table rebuild; it is deleted with the ignored rows after the retention period). Not expenses rows get **Done** instead of Ignore and the tab gets **Mark all done** (`POST /inbox/not-expenses/done`, `markAllNotExpensesDone`). The Ignored filter is **Done & ignored**; a done row shows a *Not an expense* badge and **Undo not an expense**, which returns it to To review (`restoreToReview`: status `new`, bucket `spending`, overridden). Before, a row moved to Not expenses stayed there with nothing to do, and transfers piled up.
>
> As built:
> - `plaidClassification`: `kindFor` also returns `transfer` (`TRANSFER_OUT`) and `loan_payment` (other `LOAN_PAYMENTS`) for money out of a non-card account; the `card_payment` rules are unchanged. `bucketFor({ pfcPrimary, pfcDetailed, amount, isCard, name, merchantName })` (pure) = `not_expense` for `card_payment` and `transfer` (an e-Transfer is never a `transfer`), else `spending`.
> - Columns `review_bucket TEXT NOT NULL DEFAULT 'spending'` (CHECK) and `bucket_overridden INTEGER NOT NULL DEFAULT 0` in `plaid_capture_v1`, which also classifies the rows already staged with a category (`new` and `ignored`) in JS with `bucketFor`.
> - `plaidBucketRepository.classify` recomputes the bucket of `new`, not overridden rows: at the end of every sync batch (for the item), after a bank file import (the account) and when an account's payment method mapping changes (a card and a chequing account classify the same row differently). An override survives *modified* syncs.
> - `GET /inbox?status=new&bucket=spending|not_expense` (default `spending`; `ignored` lists both); rows carry `bucket` and `kind`, the response `counts: { toReview, notExpenses }`; dropped pending charges are listed with To review only. Card payment pairing still looks at both tabs. `countToReview` (header badge) counts `spending` only, plus the dropped pending charges.
> - `POST /inbox/:id/bucket { bucket }` → `plaidReviewService.setBucket`: sets the bucket and `bucket_overridden = 1` while the row is `new` (409 otherwise, 400 bad bucket), under the per-row lock; logs `plaid_transaction_updated` (`action: 'bucket'`).
> - Inbox filters **To review (n)**, **Not expenses (n)**, **Ignored**; a *Card payment* / *Transfer* / *Loan payment* badge on Not expenses rows.
> - **Not built:** `ignore_reason` / `markReviewed(id, reason)` and `link_type` (not needed yet), `income` / `fee` kinds.

**Requirements**
1. Each staged row gets a bucket:
   - **Not expenses:** `TRANSFER_IN`, `TRANSFER_OUT`, `INCOME`, `LOAN_PAYMENTS` (incl. `…_CREDIT_CARD_PAYMENT`), `BANK_FEES` interest, and credits on credit card accounts;
   - **To review:** everything else.
2. Inbox filters: **To review** (spending), **Not expenses**, **Ignored**. The badge (2.3) counts To review only.
3. Rows can be moved between buckets (an override that survives *modified* syncs).
4. **Deposits keep working as today:** confirm income / add income (2.0 of the old numbering).

**Design**
- **Migration:** `plaid_transactions` + `review_bucket TEXT NOT NULL DEFAULT 'spending'` (CHECK), `bucket_overridden INTEGER DEFAULT 0`, `ignore_reason TEXT`, `link_type TEXT` (`expense|fixed|income|card_payment|contribution|loan_payment|refund`).
- **Pure `plaidClassification.js`:** `bucketFor({ pfcPrimary, pfcDetailed, amount, accountType })` and `kindFor(...)` (`card_payment` / `transfer` / `income` / `loan_payment` / `fee`). Computed on insert and on update of `new` rows unless overridden. **`kindFor` exists with `card_payment` only** (built for 3.2): the category on either side; on a card, a credit whose text says payment/paiement/pmt; never text alone off the card (every Wealthsimple bill payment reads "<payee> - Bill payment"). `looksLikeCardPayment` is a weaker, hint-only version for chequing debits.
- **Review service:** `markReviewed(id, reason)` (ignore with a reason) and `setBucket(id, bucket)`.

**Tests:** classification table (PBT over sign × account type × PFC); override survives modified.

### 3.2 Card payments

> **Status: built** (#466); **changed (this PR, owner, 2026-11-27)**: the debit no longer waits for the card's credit. Recording from the funding side was refused for a connected card so a payment couldn't be recorded twice; with a slow card (CIBC not updating) that left the debit with nothing to do, filed in Not expenses where it was overlooked. Now:
> - **Buckets:** `NOT_EXPENSE_KINDS` is `transfer` only; card payments (both sides) are To review and count in the badge. Existing rows follow on the next sync (`classify` recomputes `new`, not-overridden rows).
> - **Record from the debit** (`recordFromFunding`) for any active card; `POST /inbox/:id/card-payment` on a debit also takes `{ alsoLinkId }` (its card credit), recorded through `record(credit, { alsoLinkId: debit })`. `GET /inbox` carries `creditCards` [{ id, name, connected }] (was `unconnectedCards`) and, on debits, `suggestedCardId`: the card of its only card-credit pair, else the only card whose name shares the most words with the debit's text.
> - **`autoLink()`** (no-op without Plaid, never throws): `new`, settled card-payment-side rows that are card payments by `kindFor` or `looksLikeCardPayment`, each with exactly one `findPaymentCandidates` payment, which no other row of that side fits → `link(…, { automatic: true })`, logged "Automatically linked…" with `automatic: true`. Called after each sync (`plaidSyncService`), after a bank file import and after `POST /api/payment-methods/:id/payments` (a payment entered by hand), outside the request's tab.
> - **Frontend:** the debit's **Record payment** opens a card picker (suggested card preselected; "Its credit … is linked too" when it is already here, "Its credit links to it when it arrives" for a connected card); the "record it from the card's credit when it arrives" hint is gone.
>
> As built in #466, where it differs from the design below:
> - Data access is in its own `plaidCardPaymentRepository` and the helpers shared with the inbox (per-row lock, errors, review log) are in `plaidInboxSupport`, so neither `plaidRepository` nor `plaidInboxService` grew. One entry point, `plaidCardPaymentService.act(id, body)`, dispatches by the row's side.
> - The card view gets `bankLinks` per payment from `GET /api/payment-methods/:id/credit-card-detail` (the endpoint it loads), not from `getPaymentHistory`.
> - `GET /inbox` rows carry `cardPayment` (`side`, `kind`, `looksLikeCardPayment`, `pairCandidates`, `paymentCandidates`) and the response carries `unconnectedCards`.

A payment leaves chequing as a debit and arrives on the card as a credit. Both bank rows resolve to **one** `credit_card_payments` row. Real rows (Oct 2026):

| Side | Account | Bank text | Amount |
|---|---|---|---|
| Card | WS VISA | "Credit Card Payment - From: Cash" | −$3,471.31 |
| Chequing | WS chequing | "Credit Card Payment" | +$3,471.31 |
| Card | CIBC MC | "PAYMENT THANK YOU/PAIEMEN T MERCI" | −$4,104.59 |
| Chequing | WS chequing | place "CIBC", raw "CIBC MASTERCARD - Bill payment" | +$4,104.59 |

The chequing text never reliably names the card, and Wealthsimple writes every bill payment as "<payee> - Bill payment". So the link between the two sides is **same cents, opposite sides, ±5 days**; category and text only label rows.

Terms: a **card row** is on an account mapped to a `credit_card` payment method; a **funding row** is on any other mapped account.

**Requirements**
1. **Card side records** (Q3). **Every** settled credit on a card row offers **Record payment**; `kindFor = card_payment` only adds the "Card payment" badge and makes it the primary action. It creates a `credit_card_payments` row (bank amount, card row's posted date) through `creditCardPaymentService.recordPayment`, so the balance, statement and activity log behave as for manual entry.
2. **Both sides at once:** when one funding debit pairs with the card credit, Record payment offers "Also mark the <account> debit on <date> as this payment", checked only when there is exactly one pair. Several pairs: listed, none preselected.
3. **Already recorded by hand** (same card, same cents, ±5 days, no card-side link): Record payment warns and offers **Match**.
4. **Funding side links:** a debit with a payment candidate (same cents, ±5 days, no funding-side link) offers **Link to card payment**. It never creates a payment, except:
5. **Card not connected:** when a credit card payment method has no bank account mapped, a funding debit can **Record payment to…** that card (no card-side row will ever arrive).
6. **Hints, not actions:** a funding debit that pairs with a card credit, or looks like a card payment, says where to record it. **Add** stays, but its form warns that adding a card payment as an expense counts the spending twice.
7. **Never twice:** at most one card-side and one funding-side link per payment.
8. **Undo:** deleting the payment returns its bank rows to the inbox. The card view marks bank-linked payments and its delete dialog says so.
9. **Pending** rows can't be recorded or linked until they settle.
10. **Balance check:** a payment with a card-side link is not a `tracker_only` cause; its card row is no longer unreviewed.

**Design:**
- `plaid_card_payment_links(plaid_transaction_id UNIQUE → CASCADE, credit_card_payment_id → CASCADE, side CHECK IN ('card','funding'), created_at, UNIQUE(credit_card_payment_id, side))`, in `schema.js` only (new tables need no migration).
- Trigger `plaid_transactions_unlink_on_card_payment_delete` (BEFORE DELETE ON `credit_card_payments`) sets linked rows back to `new`; it also fires when a card's payment method is deleted and its payments cascade. Linked rows are `matched` with `expense_id = NULL`, like fixed and income links.
- Pure rules in `plaidMatching`: `pairCardPayments(rows)` (symmetric, no auto-pick) and `findPaymentCandidates(row, payments)` (side rules).
- `plaidCardPaymentService` (not in the inbox services): `record`, `recordFromFunding`, `link`. Payment, links and row statuses commit in one transaction through a hook inside `creditCardPaymentService.recordPayment` (`runInTransaction` can't nest). Shares the inbox's per-row lock.
- `POST /inbox/:id/card-payment { alsoLinkId? | paymentMethodId? | creditCardPaymentId? }`. The row's side decides which action; mismatched bodies are 400.
- Events: `credit_card_payment_added` (existing), plus `plaid_transaction_updated` (`action: 'card_payment'`) per linked bank row.
- `getPaymentHistory` adds `bankLinks` for the card view badge.

**Limitations:** one debit paying two cards, or one card paid from two debits, isn't paired; exact cents only.

**Tests:**
- The four rows above as fixtures.
- Record creates exactly one payment, updates the balance and links one or both rows; a conflicting second row rolls the payment back.
- Match; funding Link; second link on either side 409; Record payment to… refused for a connected card.
- Delete trigger, including the payment-method cascade.
- Balance check has no cause for a card-linked payment.
- PBT for pairing symmetry and the window.

### 3.3 Contributions close the loop on planned savings

> **Status: built per investment (this PR); allocations not used** (owner, 2026-12-09). Production had **no budget allocations, ever**, so a contribution recorded against an allocation (the design below) would have had nothing to attach to. The owner's contributions are two identical Wealthsimple debits, "Transfer out" $75.00 on the 27th each month, for the Joliet and Amara RESPs (in Not expenses, marked done until now), and the investment accounts send no transactions through Plaid (balances only), so only the chequing side shows them. Owner's choice: **track contributions per investment, no allocation needed**. As built:
> - **Data:** `investment_contributions` (`investment_id` CASCADE, `date`, `amount > 0`, `notes`) and `plaid_contribution_links` (`plaid_transaction_id` UNIQUE, `investment_contribution_id` UNIQUE); trigger `plaid_transactions_unlink_on_contribution_delete` returns the transfer to the Inbox when the contribution (or its investment) is deleted. New tables only, so no migration (created at startup by `schema.js`).
> - **By hand (principle 1):** `GET /api/investment-contributions/:investmentId` (list and totals: this year in the business timezone, all time), `POST /api/investment-contributions`, `DELETE /api/investment-contributions/:id`; events `investment_contribution_added|deleted` (entity `investment_contribution`, routed to `investment`). The investment's View has a **Contributions** section (`InvestmentContributions.jsx`).
> - **From the Inbox:** `POST /api/plaid/inbox/:id/contribution { investmentId }` records a settled debit from a non-card account at the bank's amount and posted date and links it in one transaction (`linkTransaction` kind `contribution`, status `matched`). **Record contribution** is offered (`plaidContributionService.describeRows`) on settled debits of kind `transfer` (Plaid TRANSFER_OUT, not an e-Transfer) and on debits whose description was recorded before; the Inbox response adds `investments`.
> - **Suggestion (replaces the ranking in requirement 1):** the description and amount of earlier bank contributions decide (same amount first); since two RESPs share one description and amount, the first learned investment **without a contribution of that amount in the row's month** (counting rows suggested earlier in the same listing) is suggested, so the two November rows get one RESP each. Without history, a description naming exactly one investment (name or type words). Never automatic.
> - **Unlink from bank** refuses a contribution and points to deleting it.
> - **Not built:** allocations (`contributed` next to `allocated`, range views): revisit if allocations come into use. Requirement 5 holds: contributions are never spending.
> - **Tests:** `investmentContribution.integration.test.js` (hand entry, validation, totals, cascade; offer, record, the two-RESP suggestion, learned description without a transfer category, name-word fallback, no offer on e-Transfers / cards / pending, refusals change nothing, delete and investment delete return the row, Unlink refused), `InvestmentContributions.test.jsx`, the Inbox rows in `ImportInbox.test.jsx`.

The budget plan already has monthly allocations ("RRSP $300", optionally linked to an investment via `budget_allocations.investment_id`). Range views already compare planned savings with "saved" (income − fixed − variable). What's missing is whether the contribution **happened**.

**Requirements**
1. A debit of kind `transfer` offers **Record contribution**, with the month's allocations ranked by:
   - learned description;
   - investment or allocation name tokens ("RRSP", "TFSA");
   - exact amount;
   - month window (±3 days at the boundary).

   Several contributions can count towards one allocation.
2. **Without Plaid:** **Mark contributed** on an allocation in the Plan tab (principle 1).
3. **Plan tab:** "Planned $300 · Contributed $300 ✓" or "$150 of $300". `contributed` next to `allocated`.
4. **Range views** (`/budgets/history`, `period-summary`, `annual-summary`) add `contributed`.
5. **Contributions are never spending.**

**Design:**
- `investment_contributions`:

  | Column | Notes |
  |---|---|
  | `id`, `year`, `month` | |
  | `allocation_id` | SET NULL |
  | `investment_id` | SET NULL |
  | `date`, `amount > 0` | |
  | `source` | `manual` \| `bank` |
  | `plaid_transaction_id` | UNIQUE, SET NULL |
  | `notes`, `created_at` | |

  A delete trigger returns the bank row to the inbox.
- Carried-forward allocations (no `id`) are persisted first.
- Endpoints `POST /inbox/:id/contribution`, `GET|POST|DELETE /api/budgets/contributions`.
- Events `investment_contribution_added|deleted` (entity `budget`).

**Tests:** ranking; partial sums; carry-forward persisted; range totals.

### 3.4 Bank confirmation on loan payments (was 3.4 Loan and line-of-credit payments, and 3.5 Loan payments from confirmed fixed expenses)

> **Status: built** (owner, 2026-11-24; replaces 3.4 and 3.5, which were merged and narrowed). The owner noticed that a fixed expense linked to a loan turns green when the bank payment lands, but the loan's own Payment History showed nothing about the bank. Checking production data showed why the original two items mostly weren't needed: every active loan (Green Homes, Pine Mortgage, Pine HELOC) already has a fixed expense linked to it, `autoPaymentLoggerService` already logs the payment on the due day (31 of the 49 payments), and no staged bank row carried Plaid's `LOAN_PAYMENTS` category. What was missing was the **link between the bank payment and the loan payment**, so that is what was built.
>
> **Dropped:** the original 3.4 (**Record loan payment** from a bank row with *no* fixed expense; `plaid_loan_payment_links`; `POST /inbox/:id/loan-payment`). It would serve only extra or lump-sum payments, which can be logged by hand; reopen it if such payments become common. `kindFor` still names `loan_payment`, and those rows stay in To review. **Not built from 3.5:** the **Always** setting (record without asking); the choice is asked each time, preselected.

**Requirements (as built)**
1. **Confirming a fixed expense linked to a loan** (Inbox → Match → Confirm) asks what the bank payment is to the loan's Payment History, once per confirmation:
   - **It is the payment already logged** (preselected when there is one): an unclaimed payment of that loan dated within 5 days of the day the bank payment landed. An exact amount wins, then the closest date, then the newest (`utils/loanPaymentOffer.pickExistingPayment`). The payment is left exactly as it is (principle 3).
   - **Record a payment** (preselected when nothing is logged): at the bank's posted date and amount, through `loanPaymentService.createPayment` (validation, a mortgage's balance rebuild, `loan_payment_added`), note "Recorded from bank: <fixed expense>".
   - **Leave the payment history alone**: what confirming did before.
   Nothing is offered for a fixed expense without a loan or for a paid-off loan. The API default is no loan payment (`loanPayment` omitted or `'none'`), so existing callers are unchanged.
2. **The link:** `plaid_fixed_expense_links.loan_payment_id` (REFERENCES `loan_payments` ON DELETE SET NULL; a partial unique index, so one payment is named by at most one bank payment). Migration `plaid_fixed_expense_links_loan_payment_v1` adds it and backfills earlier confirmations of loan-linked fixed expenses to the loan's payment in the fixed expense's month **only when that month holds exactly one unclaimed payment of the loan**; anything less certain stays unlinked rather than guessed.
3. **Display:** `GET /api/loans/:loanId/loan-payments` adds `bankConfirmation` (`{ landedDate, amount, plannedAmount, name, fixedExpenseName }` | `null`) to each payment; `LoanPaymentHistory` shows a bank icon next to the date (green: the payment's amount is what the bank paid; amber: it differs; hover: bank description, landing date, amount, fixed expense). The suggestion to log a due-day payment (`getPendingAutoLogSuggestions`) already skips a month that has a payment, so it needs no change.
4. **Deleting:** the payment → the link is cleared and the fixed expense stays confirmed (the delete confirmation says so); the fixed expense → its link goes with it, the bank row returns to the Inbox and the loan payment stays.
5. **Failure:** every check that can fail (no loan, paid-off loan, a payment of another loan, a payment too far from the landing, a payment another bank payment names) is made before anything changes. If naming the payment still fails, a payment just recorded is deleted again and the confirmation is undone; a planned amount that was already updated to the bank amount stays updated.
6. **Without Plaid** (principle 1): loan payments are logged by hand or from the due-day suggestion exactly as before; nothing appears without a bank confirmation.

**As built:** `utils/loanPaymentOffer.js` (window, `pickExistingPayment`); `plaidLoanPaymentService` (`attachOffers` adds `loanPayment: { loanId, loanName, existing }` to the Inbox's `fixedCandidates`; `plan` validates the request; `apply` records or links); `plaidLinkRepository` (`setLoanPayment`, `findLoanPaymentOffers`, `findUnclaimedLoanPayment`, `findConfirmationsForLoanPayments`; `findFixedExpenseForMatching` now carries `linkedLoanId`); `plaidReviewService.matchToFixedExpense(id, fixedExpenseId, tabId, { loanPayment, loanPaymentId })`; `POST /inbox/:id/match-fixed` takes `loanPayment` (`'log'` | `'link'` | `'none'`) and `loanPaymentId`; activity `plaid_transaction_updated` (`match_fixed`, with `loanPaymentId` and `loanPaymentCreated`) plus `loan_payment_added` when recorded. Frontend: `FixedCandidate` (the choice under Confirm) and `LoanPaymentBankIndicator`.

**Tests:** offer ranking (unit); the Inbox offer, recording, linking, no choice, every refusal changing nothing, rollback when naming the payment fails, deleting the payment and the fixed expense (integration); the migration (adds the column, links only a one-payment month, idempotent, unique, SET NULL); the picker's choices, the indicator and the delete confirmation (frontend).

### 3.6 Refunds as reimbursements

> **Status: built (#528), together with 3.8, which shares its machinery.** As built, where it differs from the requirements below:
> - **One table for both kinds** instead of `plaid_refund_links`: `plaid_reimbursement_links` (`kind` `'refund'` \| `'deposit'`; `credit_card_payment_id` set only for a refund), because an expense can have both a merchant refund and a person's repayment, and its amount must come from every one of them. See 3.8 for its columns and triggers.
> - **Full refund (owner, 2026-11-17): keep at $0.00 only.** There is no "delete the expense" choice (requirement 3 below, and Q5, are amended). Deleting the expense and recording the credit would count the refund twice in the card balance (the charge gone, the credit still lowering it), and deleting the expense by hand later undoes the refund through the triggers anyway.
> - **Expense writes** go through one SQL `UPDATE` on the transaction connection (as 3.7 does), plus an `expense_updated` log entry per expense, not `expenseService.updateExpense` (it can't join the outer transaction and rebuilds the whole row). Out-of-pocket is `amount − applied` (what is left, not "charged − everything refunded"), so a reimbursement already entered earlier by hand for another reason is respected.
> - **The Payments tab label** comes from the link (the payment list carries `refund: { expenseId, place, date }`, from `plaid_reimbursement_links`), not a `source` column on `credit_card_payments`: "Refund: <place>" replaces the note, and the delete dialog says the purchase goes back. The payment's `notes` also say "Refund: <place>".
> - **Non-card refunds** (requirement 6) are a *deposit* into the account: handled by 3.8 (the merchant name ranks the expense by shared name; any payment method).
> - **Candidates** need the *bank row's* merchant id: `plaid_transactions.merchant_entity_id` of the bank row linked to the expense (expenses store none). Merchant match = the same id, the place the Inbox suggests for the description (spaces ignored), or the same first word. Never offered: insurance-tracked expenses and expenses split between people (their per-person shares wouldn't add up; change the reimbursement in the form). **Show purchases at other merchants** (`all=true`) lists every purchase charged at least the refund.
> - **"Entered by hand" is a flag the server checks**: the client sends `alreadyEntered: true` and the server requires a hand-entered reimbursement no bank row accounts for yet (original cost − out-of-pocket − the amounts of every bank row linked to the expense) at least that large; the link then has `applied_amount = 0` and nothing about the expense changes, on apply or undo. Each link uses up its amount, so one hand-entered reimbursement can't be claimed by two bank rows (found in the #528 audit: the first version subtracted only `applied_amount`, which is 0 for such a link, so the expense stayed tagged **Entered by hand** and accepted a second deposit of the same amount without lowering anything).
> - **Undo is additive**: each link stores `applied_amount`; undoing adds it back, and restores `original_cost` to `previous_original_cost` (copied from the first link) when no other bank row remains. A hand edit made in between is therefore kept, not overwritten.
> - **The refund payment is not a "tracker-only" card activity:** the balance check skips payments behind a refund link (the bank's own credit is in its balance), the statement check pairs it with its credit, and it isn't offered as a payment another credit can link to.
> - **Verified on a copy of production data?** Not yet: tick the exit criterion below after the first real refund (the HomeSense $13.74 on CIBC MC) is applied.

**Why (2026-11-14):** a HomeSense charge on CIBC MC with $13.74 of it returned. Spending should drop by the refund in the purchase's month, and the card balance by the credit when the bank posts it. The reimbursement fields alone can't do both: the card balance counts `COALESCE(original_cost, amount)`, so a refund recorded only as a reimbursement leaves the tracker's card balance $13.74 above the bank once the credit posts. ~~**Workaround until built:** set the reimbursement by hand (Original Cost = the charge, Amount = net), then **Record payment** on the refund credit when it reaches the Inbox (3.2).~~ No longer needed: apply the refund to the purchase.

**Requirements**
1. A refund (a settled credit on a card, bucket spending) offers **Apply to an expense**. Candidates: same payment method, same merchant (place or `merchant_entity_id`), within 90 days before, with charged amount (`COALESCE(original_cost, amount)`) ≥ refund. A refund already entered by hand as a reimbursement on a candidate (net amount = charged − refund to the cent, no refund link yet) ranks first and is pre-selected.
2. **Applying does both, in one transaction:**
   - **Spending:** the expense becomes a reimbursement: `original_cost` = the charge (kept when already set), `amount` = what it cost out of pocket less the refund. Already entered by hand: unchanged.
   - **Card balance:** the credit is recorded on the card on its posted date, so the tracker's balance and the statement it lands on match the bank. Recorded as a `credit_card_payments` row through `creditCardPaymentService.recordPayment` (the balance, statement and reminder logic already handle it), so the card's Payments tab says **Refund: <place>** instead of Payment.
   - Link: a `plaid_reimbursement_links` row (kind `refund`) with the payment id. A partial refund and later ones on the same expense each get a link.
3. **Full refund:** the expense stays at **$0.00** out of pocket (allowed since 3.7) and the credit is recorded. ~~Ask each time whether to delete the expense (Q5).~~ Amended by the owner, see the status above.
4. **Undo:** removes the credit and restores the expense's amount and original cost; the refund returns to the Inbox. Deleting the expense or the credit does the same for the other side.
5. Insurance-tracked medical expenses are excluded (their reimbursements come from deposits, 3.7).
6. **Non-card refunds** (a debit refund into chequing): only the spending side; there is no card balance to correct. Built as 3.8.

**Tests (all built):** partial refund (spending net, card payment recorded on the posted date, the charge unchanged); refund entered by hand first then applied (no double reduction, undo leaves it); two partial refunds undone in either order; full refund and undo; a reimbursement entered earlier for another reason; deleting the payment and deleting the purchase; deleting the card with its payments; refusals (insurance, other card, charged less, split between people, a claim of "entered by hand" with nothing entered, pending, a charge, more than one purchase, amounts not adding up) with nothing created; other merchants on request; no balance-check cause and no card-payment link candidate for the refund's payment.

### 3.7 Insurance reimbursements close the claim

> **Status: built** (1.27.0, #512). As built, on top of the requirements below: a claim already *Paid* before its first deposit counts original cost − its out-of-pocket as reimbursed outside the bank, so a second plan paying the co-pay leaves $0.00 (not the original cost minus the bank amount); candidates carry `unreimbursed` (what may still be applied); apply and undo also log `insurance_status_changed`; people whose original amounts don't add up to the claim's get only the part of the reimbursement they cover. Checked on a copy of production data: the DSF deposit is suggested, Carp Chiro ranks exact, apply leaves $11.70 (Amara $6.10 / Joliet $5.60) and Paid, undo restores In progress.
>
> **Fix (this PR), claims marked Paid by hand before the insurer's deposit:** seen after 1.27.0 when Carp Chiro had been set Paid before the DSF deposit arrived: the picker expected $11.70 (the co-pay) and refused $105.30. Marking Paid by hand doesn't mean the money arrived, so with no deposit linked yet a Paid claim expects original − out-of-pocket, like an open one (`paidWithoutBank`), and is offered by default when it fits the deposit exactly. Its first deposit decides what was paid outside the bank (`outsideBankForFirstDeposit`): one that fits the co-pay (≤ out-of-pocket and not the payout) is a second plan, so the first plan's share was paid outside the bank; anything else is the payout, so nothing was. That choice is stored on the link (`plaid_insurance_links.outside_bank`, migration `plaid_insurance_links_outside_bank_v1`), handed on with the snapshot, and used by every later recompute; older links without it keep the previous derivation.

Closes the loop on medical insurance claims (see [`MEDICAL_INSURANCE_TRACKING.md`](../../../docs/features/MEDICAL_INSURANCE_TRACKING.md)): today a claim is marked Paid by hand, with nothing showing the money arrived. The insurer pays into the Wealthsimple chequing (Shared) account, and **one deposit can pay several claims**. Claims are often split across family members.

**Real data (2026-11-12):** "DSF - Direct deposit" (Desjardins), $105.30 into Shared ••5070, Plaid category `TRANSFER_IN` (not `INCOME`), no merchant name. It pays the In progress Carp Chiro claim of Nov 10 exactly: original $117.00, out-of-pocket $11.70, split Amara $6.10 / Joliet $5.60 (of $61 / $56). The owner **enters the expected out-of-pocket (the 10% co-pay) when recording the claim**, not after payment: every open claim already has it (3 Not claimed, 1 In progress), and the 46 Paid claims of the last year keep a co-pay above $0. A full reimbursement was stored as $0.01 (CHEO, $20.00) because expenses had to be above $0.

**Requirements**
1. A deposit (money into a mapped chequing or savings account) offers **Apply to insurance claims** next to the income actions (Confirm income / Add income stay as they are). It is the primary action when the deposit's description was used for insurance before (learned, like income) or a claim's expected payout matches it exactly.
2. **Candidates:** insurance-eligible expenses (`insurance_eligible = 1`) with claim status *In progress* or *Not claimed* from the 180 days before the deposit, on any payment method. *Paid* claims with an out-of-pocket amount above $0 (a second plan paying the co-pay), and Paid claims entered by hand down to $0.00 with an original cost and no deposit applied yet (the payout still to come), are behind **Show paid claims** unless the deposit fits them exactly: listing them by default would bury the open ones, since every Paid claim keeps a co-pay. A Paid claim a deposit already settled to $0.00 is done and not offered.
   - **Expected payout:** original cost − out-of-pocket − already reimbursed by the bank for an open claim (the owner's estimate; $105.30 above); the out-of-pocket amount for a Paid claim.
   - **Ranking:** a claim whose expected payout equals the deposit; then the claims of the unique combination whose payouts add up to the deposit, when exactly one exists (as in `postedFromBalance`, at most 12 claims); then In progress before Not claimed, oldest first.
3. **Several claims per deposit:** pick one or more claims and enter the reimbursed amount for each. Pre-filled: the deposit when one claim is picked; otherwise each claim's expected payout when they add up to the deposit, else split in proportion to the original costs (cents to the largest). **The amounts must add up to the deposit to the cent** before applying; each must be above $0 and at most what is still unreimbursed (original cost − already reimbursed).
4. **Applying, per claim** (one DB transaction for the whole deposit; validation as in the expense form; `expense_updated` logged per claim after the commit so other tabs refresh):
   - **out-of-pocket = original cost − everything reimbursed by the bank so far.** The DSF deposit leaves $11.70 unchanged and just marks the claim Paid; an insurer paying less raises the out-of-pocket to match; a claim entered at full cost drops to the co-pay.
   - `claim_status` = *Paid*;
   - `original_cost` unchanged, so the card balance (which counts the original cost) is unaffected;
   - **people allocations:** each person's out-of-pocket = their original amount − their share of the total reimbursed, shares in proportion to the original amounts (cents to the largest, so they add up to the claim's total). Amara $6.10 / Joliet $5.60 above. The picker previews each person's result.
5. **Full reimbursement:** an out-of-pocket of **$0.00** is allowed for any reimbursed expense (insurance-eligible, or a generic reimbursement with an original cost), in the expense form too; per-person shares may be $0.00. Expenses without an original cost still need an amount above $0. Existing $0.01 placeholders are left as they are.
6. The deposit is handled (`matched`, leaves the Inbox). The expense shows each reimbursement: "Reimbursed $X on <date> (bank)" in the claim status hover in the expense list and in the edit form, one line per deposit, with **Undo** in the form.
7. **Undo:** removes the deposit's links and returns it to the Inbox. Each claim recomputes out-of-pocket from the deposits still linked; with none left it goes back to exactly what it was before the first deposit (out-of-pocket, claim status and people amounts, saved on the link). Deleting the expense removes its link; a deposit left without links returns to the Inbox.
8. **Without Plaid** nothing changes: claim status and out-of-pocket are still set by hand (principle 1).

**Design**
- `plaid_insurance_links(id, plaid_transaction_id → plaid_transactions CASCADE, expense_id → expenses CASCADE, amount REAL NOT NULL CHECK(amount > 0), previous_amount REAL NOT NULL, previous_status TEXT, previous_people TEXT (JSON [{personId, amount}]), created_at, UNIQUE(plaid_transaction_id, expense_id))`: many claims per deposit, several deposits per claim. The earliest remaining link of a claim always holds the before-the-bank snapshot (undoing it hands the snapshot to the next one). In `schema.js` only (new table, no migration). Trigger `plaid_transactions_unlink_on_insurance_claim_delete` (BEFORE DELETE ON `expenses`) returns a deposit to the Inbox when its last link goes.
- `utils/insuranceReimbursement.js` (pure, unit + PBT): `expectedPayout`, `rankClaims`, `prefillSplit`, `outOfPocketAfter` (claim and people). The frontend mirrors `prefillSplit` / people shares for the picker.
- `plaidInsuranceRepository` (claims, links, writes on the transaction connection) and `plaidInsuranceService` (per-row lock and helpers from `plaidInboxSupport`): `candidates(id, { includePaid })`, `apply(id, claims: [{ expenseId, amount }])`, `unlink(id)`. The listing adds `insurance: { suggested }` to deposits.
- Endpoints: `GET /api/plaid/inbox/:id/insurance-candidates?includePaid=true`, `POST /api/plaid/inbox/:id/insurance { claims }`, `DELETE /api/plaid/inbox/:id/insurance`. `GET /api/expenses` adds `insuranceReimbursements: [{ plaidTransactionId, amount, date, name }]` to reimbursed claims.
- Activity log: `plaid_transaction_updated` with action `insurance` / `insurance_undone` (deposit, claims and amounts), plus `expense_updated` per claim.
- Insurance claim reminders (`INSURANCE_CLAIM_REMINDERS.md`) clear as usual once the status is Paid.
- **For 3.1:** insurer deposits arrive as `TRANSFER_IN`, so "Not expenses" must not hide transfers in.

**Tests:** ranking and split (unit + PBT: amounts add up to the deposit; people shares add up to the claim); the DSF deposit as a fixture; apply/undo round trip restores amount, status and people; undoing the earlier of two deposits; one deposit over three claims across two people; second-plan deposit on a Paid claim; amounts not adding up or over-reimbursing rejected; deleting a claim returns the deposit only when no link is left; $0.00 out-of-pocket accepted with an original cost and refused without; Plaid not configured.

### 3.8 General reimbursements (someone pays you back)

> **Status: built (#528), with 3.6** (owner, 2026-11-17: "where in the spec are general reimbursements covered?"). Not covered before this item: 3.7 closes insurance claims and 3.6 applies a *merchant's* refund to a card purchase. A friend e-Transferring their share of a dinner, a relative repaying a purchase or an employer reimbursing an expense is neither. As built, where it differs from the requirements below:
> - **Shared machinery with 3.6:** `plaid_reimbursement_links(id, plaid_transaction_id → plaid_transactions CASCADE, expense_id → expenses CASCADE, kind CHECK in ('refund','deposit'), amount > 0, applied_amount ≥ 0, previous_original_cost, previous_amount, credit_card_payment_id → credit_card_payments CASCADE, created_at, UNIQUE(plaid_transaction_id, expense_id))`, in `schema.js` only (no migration), with indexes on `expense_id` and `credit_card_payment_id`. `applied_amount` is what the link took off the expense (0 when the reimbursement was entered by hand). Pure rules in `utils/reimbursement.js` (`planApply`, `rankDeposit`, `rankRefund`, `WINDOW_DAYS = 90`), data access in `plaidReimbursementRepository`, logic in `plaidReimbursementService` (`candidates`, `describeRows`, `apply`, `unlink`).
> - **Triggers:** deleting a refund's payment restores the expense and returns the credit to the Inbox (`plaid_reimbursement_undo_on_payment_delete`); deleting an expense removes its links, its refund payment, and returns a deposit once it repays no other expense (`plaid_reimbursement_unlink_on_expense_delete`). The service's `unlink` deletes the links first so the payment trigger does nothing.
> - **Endpoints:** `GET /api/plaid/inbox/:id/reimbursement-candidates?all=`, `POST` and `DELETE /api/plaid/inbox/:id/reimbursement`. The inbox row carries `reimbursement: { kind, suggested }`; expenses carry `bankReimbursements`; activity `plaid_transaction_updated` with `action` `reimbursement` / `reimbursement_undone`.
> - **Ranking:** learned sender (an earlier deposit with the same description applied to it) → entered by hand (the entered reimbursement covers the deposit, in whole or in part: see 1.32.2 below) → exact amount or half → shared name → newest. The list shows 40 (300 with **Show all**). Pre-selected: the learned sender, an entered-by-hand expense, or an exact amount (when one fits the deposit).
> - **Part payments against an entered reimbursement (1.32.2, #552; owner, 2026-11-24).** Found on production: a $75.00 e-Transfer against an expected $375.00 reimbursement (group purchase of Nov 14) could not be counted against it, only lower the out-of-pocket amount. The "entered by hand" pool is `original_cost − amount − repaid by bank rows` (`enteredPoolCents`); a deposit is tagged `entered` when the pool is **at least** the deposit (`coversBankRow`, before: exactly equal), and each candidate carries `enteredPool` (dollars). Counting against it is `alreadyEntered: true` on the apply request: the expense is left as it is, the link is recorded with `applied_amount` 0, and the pool shrinks by the deposit, so the next deposit (the other $300.00) can claim the rest. The picker shows, per expense with a pool, **Count against the $375.00 reimbursement I entered** (checked when the pool covers the deposit): unchecked, the deposit lowers the out-of-pocket amount as before. The pre-filled amount is capped at what is left of the pool and an amount over it is refused (server: `notEntered`). Applies to refunds on a card too (the purchase's entered reimbursement only has to be at least the refund). Undo returns the amount to the pool. Not changed: an expense at $0.00 out of pocket with no reimbursement recorded still has "nothing left" and is not offered. **Revisited (owner, 2026-12-11, found on production):** a fully reimbursed expense entered by hand (Calabogie Brewing, original cost $223.78, out of pocket $0.00) was offered to the employer's $223.78 deposit at $0.01 but vanished at $0.00. "Something left" is now out-of-pocket above $0 **or** an unclaimed entered pool (`rankDeposit`), so the deposit counts against the entered reimbursement (`alreadyEntered`, the expense unchanged) and the pool is used up (a second deposit is not offered it). Before, the workaround was to remove the entered reimbursement and apply the deposit from the Inbox.
> - **Amounts must add up to the deposit to the cent;** none can exceed the expense's remaining out-of-pocket. Never offered for a pending row.
> - **Q19 decided (primary action):** **Apply to an expense** is the primary button when `reimbursement.suggested` (learned sender, or an expense entered by hand, or exact amount) and the row isn't an insurance suggestion; otherwise **Add income** stays the default. It is learned per bank description (the ranking above), never an automatic choice.
> - **Not offered for insurance-tracked expenses or expenses split between people** (Q20 aside: their shares wouldn't add up). A deposit repaying one of those is still ignored or added as income.
> - **A card keeps the full charge** for a deposit: no payment record is made, and the row is `status = 'matched'` with no `expense_id`.
> - **Used on production (2026-11-21):** a $25.00 e-Transfer was applied through the **entered by hand** path (see the exit criteria). The path that lowers the out-of-pocket amount has not been used yet.

**Why:** such a deposit goes through **Add income** or **Ignore** today. Neither lowers the original expense, so spending stays overstated (or income is). The expense form already supports a hand-entered reimbursement (original cost plus out of pocket, $0.00 allowed since 3.7); nothing links a bank deposit to it.

**Requirements**
1. A deposit into a mapped bank account offers **Apply to an expense**, next to Add income and Apply to insurance. Candidates are expenses on **any** payment method (the money arrives in a different account from the one that paid), from the 90 days before the deposit, that still have an unreimbursed amount (`COALESCE(original_cost, amount)` − already reimbursed), insurance-tracked expenses excluded (3.7).
2. **Ranking:** a description learned from earlier applications (same sender) → name words matching the place or notes → exact unreimbursed amount, or exactly half of it (a split bill) → most recent.
3. **Applying** (one transaction, like 3.7): the expense becomes a reimbursement: `original_cost` = what was charged (kept when already set), `amount` = out of pocket = charged − everything reimbursed; $0.00 allowed. One deposit may cover several expenses (amounts add up to the deposit to the cent, pre-filled and editable) and an expense may be reimbursed by several deposits.
4. **Not income, not a card payment:** the deposit is marked `matched` and counts as neither. The card (when the expense was on one) is unaffected, because the card was charged the full original cost.
5. **Undo:** restores the expense's amount and original cost and returns the deposit to the Inbox; deleting the expense returns the deposit too (a delete trigger, as for insurance).
6. **Without Plaid** (principle 1): the expense form's reimbursement fields, as today.

**Design (sketch)**
- `plaid_reimbursement_links(plaid_transaction_id → CASCADE, expense_id → CASCADE, amount > 0, previous_original_cost, previous_amount, UNIQUE (plaid_transaction_id, expense_id))`; the earliest link of an expense holds its before-the-bank snapshot, as in 3.7.
- Pure rules in `utils/reimbursement.js` (cents math, ranking, split pre-fill; shares code with `insuranceReimbursement`'s split where possible); `plaidReimbursementService` (candidates, apply, unlink); endpoints `GET /inbox/:id/reimbursement-candidates`, `POST|DELETE /inbox/:id/reimbursement`; activity `plaid_transaction_updated` (`action: 'reimbursement'`) plus `expense_updated` per expense.
- Expense writes: raw SQL in the apply transaction plus an `expense_updated` log entry, as 3.7 does (see the status above).

**Open:** none (Q19 decided). **Tests (all built, including PBT):** ranking and split (unit + PBT: amounts add up to the deposit; out of pocket = charged − reimbursed); apply/undo round trip; two deposits on one expense, undoing the earlier; one deposit over two expenses; insurance-tracked expense refused; deleting the expense returns the deposit; card balance unchanged; Plaid not configured.

### 3.9 Split charges: one bank row, several expenses

> **Status: built (#535; steps 1 to 4, step 5, Add as split, is not).** As built, where it differs from the text below:
> - **Where the actions are:** the Inbox row's **Match** button is shown whenever the row has the split offer (at least two unlinked expenses that could be parts), and its panel has **Match several expenses…** (primary when a combination adds up, with an **Adds up: several expenses** badge on the row). The expense side is a section above the **Edit Expense** form (`BankSplit`), shown only for an expense linked to a settled bank charge that its expenses don't cover yet, or that belongs to a split. Both use one picker (`SplitPicker`).
> - **Endpoints:** `GET /api/plaid/transactions/:id/split-candidates`, `POST /api/plaid/transactions/:id/split { expenseIds }`, `DELETE /api/plaid/transactions/:id/split/:expenseId`. One service call covers both entry points: a charge to review needs a complete set (≥ 2, exact total); a reviewed charge takes ≥ 1 within what is left (`mode` `match` / `complete` in the candidates response, which also returns `partsTotal`, `remaining`, the linked `parts` and the `suggestion`).
> - **Order of parts:** the largest charged amount is the row's expense (`expense_id`); the others are linked largest first (the link id is the order the next primary is taken in).
> - **Pill text:** the hover says *Split across 2 expenses: $244.02 of $326.49*; every expense of the split carries `bankLink.split = { parts, total }` and the same row link (`bankTransactionId`, `amount`).
> - **Reconciliation:** `findUnlinkedExpenses` and `findUnlinkedCardActivity` skip parts; the cycle check's bank rows carry `splitAmount` (the parts' total) and its tracker query links a part to its bank row (a complete split shows no cause; the production case before matching showed `amount_differs` +$82.47 and `tracker_only` −$82.47).
> - **Pending charges (owner, 2026-11-27, workflow polish):** can now be split; Requirement 8's refusal is lifted. A pending row settles in place (same row id) so its split links follow; `_followSplitParts` gives the parts the posted date. A pending row Plaid replaces with a new id moves its split links with it (`plaidRepository.transferPendingLink`). If it settles for another amount the pill shows the difference and **Add another expense to this charge** / **Remove from this charge** correct it; **Delete expense** in Cancelled at bank deletes every part.
> - **Not built:** Add as split (5); the cycle check when the parts of one charge land in different statement cycles (the same posted date is applied to each part, so this needs an edit by hand).
> - **Found on production (read-only):** the Brio case above, bank row 184 linked to expense 25443 ($244.02) with 25447 ($82.47) unlinked. The WS card also showed orange at the time for an unrelated reason: Wealthsimple reported the card balance as $0.00 at the 22:55 UTC sync (from $4,403.17, with no payment credit), so the check differed by the whole tracker balance. Not caused by the split, and not changed here.
> - **Used on production (2026-11-21):** the Brio charge was matched to its two expenses with **Add another expense to this charge**.

**The problem (found on production, 2026-11-20):** one card charge is sometimes entered as several expenses because its items clearly belong to different categories. Before Plaid this worked: the card balance is the sum of the expenses. A Wealthsimple charge at Brio for **$326.49** was entered as **$244.02** (Recreation Activities) and **$82.47** (Gifts): the first was added from the Inbox and edited down, the second was entered by hand. Plaid's link is **one bank row ↔ one expense** (`plaid_transactions.expense_id`, with a unique index), so:
- the bank row is linked to the $244.02 expense, whose pill is orange (*Amount differs from bank: $326.49*), and nothing can ever link the $82.47 expense: **Match** offers only one expense, within max($1.00, 1%) of the bank's amount;
- the $82.47 expense has no bank link, so the card balance check lists it as *In the tracker, not at the bank* (`tracker_only`), and the billing cycle check calls the linked one `amount_differs`, although both sides add up to the cent;
- the only ways out were to fake the amounts (making the categories wrong) or to leave a permanent orange pill and a false cause.

**Requirements**
1. **A bank charge can be linked to several expenses** on the same payment method. Together they must add up to the charge: the bank row is *complete* when the **charged amounts** (`COALESCE(original_cost, amount)`, as in matching) add up to the bank's amount to the cent. A charge can also be partly linked (the sum is lower) while parts are still being added; it can never be linked for more than the bank charged.
2. **Pill:** each linked expense compares **the sum of all its parts** with the bank's amount: green when they add up, orange when not. The hover text says it is a split and shows how many expenses and the total.
3. **Inbox, Match several** (a settled charge on a mapped card or account, still to review): the **Match** panel offers **Match several expenses…** whenever at least two unlinked expenses on that payment method, dated like a normal match (±3 days, up to 10 days earlier for a posting-dated row) and charged less than the bank's amount, exist. It lists them, pre-selects the combination of 2 to 4 that adds up to the charge when exactly one does, shows *Selected $X of $Y ($Z left)*, and **Match** stays disabled until the selection adds up to the charge to the cent (and is at least two expenses). A row where such a combination exists gets a **Possible match** badge and the **Match several** button is primary. Nothing changes on the expenses (amounts, categories, notes); like a normal match, a settled credit card charge gives each expense the bank's posted date.
4. **From an expense** (Edit expense): an expense linked to a settled bank charge that isn't fully accounted for shows **Add another expense to this charge**: the same list, now of expenses that fit in what is left, pre-selecting the one (or the combination) that completes it. Here a partial selection is allowed (a charge in three parts can be completed one at a time), never more than what is left. Parts can be taken out again with **Remove from this charge** (the expense becomes unlinked again; its bank row stays linked to the others).
5. **Add as split (later):** the Inbox **Add** form takes several lines (amount, category, notes) that must total the bank amount and creates all the expenses at once.
6. **Reconciliation understands splits:** the card balance check and the billing cycle check treat every part as linked, and compare the sum of the parts with the bank's amount, so a complete split causes nothing and a partial one shows one `amount_differs` for the missing amount.
7. **Deleting:** deleting a part removes it from the split. Deleting the expense the row is linked to (the *primary*) lets another part take over; the bank row returns to the Inbox only when the last expense is gone.
8. **Limits:** only a **settled charge** (pending rows can't be split: it settles for a different amount often enough that the parts would go stale; do it once it settles), only on a payment method that matches the expenses, an expense is part of one bank row at most, and an expense that is also a refund or deposit target keeps working as before. Credits and deposits are never split (a refund repays one purchase: 3.6).

**Design**
- **Data:** the bank row keeps `plaid_transactions.expense_id` for the *primary* part, so every existing consumer (the expense pill, learned places, pending/settle logic, the balance check) keeps working. The other parts are rows of the new `plaid_split_links(id, plaid_transaction_id → plaid_transactions CASCADE, expense_id → expenses CASCADE UNIQUE, created_at)` (in `schema.js`, no migration for the table; an index on `plaid_transaction_id`). The primary is the largest part (ties: the lowest id) when a row is matched, and whichever remains when it is removed.
- **Exclusivity, in the database:** triggers abort an insert into `plaid_split_links` of an expense that is some row's primary, and an insert or update of `plaid_transactions.expense_id` to an expense that is another row's part, with a `UNIQUE constraint failed` message so the existing match error handling answers 409. The unlinked-expense queries (Match candidates, balance check) skip parts.
- **Trigger and migration:** `plaid_transactions_unlink_on_expense_delete` is replaced (migration `plaid_transactions_split_links_v1` drops and recreates it; `schema.js` has the new definition): when the deleted expense is a primary and the row has other parts, the first part (lowest link id) is promoted (`expense_id` set, its link row deleted) instead of returning the row to the Inbox.
- **Service** `plaidSplitService`: `candidates(id)` (works for a row to review and for a reviewed row), `describeRows(rows)` (the Inbox listing's `split: { suggested }`, null when fewer than two candidates), `apply(id, expenseIds)` (to review: at least two, exact total, status → `matched`; reviewed: at least one, total ≤ what is left), `remove(id, expenseId)`. One transaction per action; the bank row is locked like every Inbox action (`exclusive`); posted dates come from `postedDateFor` for each expense, best effort, as in a normal match.
- **Endpoints:** `GET /api/plaid/transactions/:id/split-candidates`, `POST /api/plaid/transactions/:id/split { expenseIds }`, `DELETE /api/plaid/transactions/:id/split/:expenseId`. The expense list's `bankLink` carries `split: { parts, total }` (also on the parts that are not the primary, whose `bankLink` is the row's) and the Inbox listing's rows carry `split: { suggested } | null`. Activity: `plaid_transaction_updated` with `action` `match_split`, `split_added` or `split_removed`; no expense changes, so no `expense_updated`.
- **Reconciliation:** `findUnlinkedCardActivity` and the cycle check's tracker query treat parts as linked; the cycle check's bank rows carry the parts' total so the gap is *bank − all parts*.
- **Out of scope:** Add as split (5), splitting credits, changing a part's amount from the bank side, splitting across payment methods, and insurance-tracked or person-split expenses as a special case (they are offered like any other, by charged amount).

**Open:** Q22. **Tests:** apply to a row to review (exact total, primary = largest, status, all links); refusals (under or over the total, one expense, another payment method, an expense already linked or already a part, a pending row, a credit, a row already reviewed) change nothing; completing a reviewed row one expense at a time and never over; removing a part, and the primary with others left; deleting a part, and the primary with others left (promotion) and the last one (row returns to the Inbox); the exclusivity triggers; Match candidates and the balance check skip parts; the cycle check with a complete and a partial split; `bankLink.split` on the list; posted dates; routes; mutation check of the sum rule.

#### Related corner case: one expense, several bank charges (not built; workaround accepted)

> **Status: not planned** (owner, 2026-11-21: "the w/a is just to log them individually which is fine but we should note this corner case in the spec"). The mirror image of the split above: **one** expense entered for what the bank shows as **several** charges, typically an Amazon order whose items ship from different vendors and are charged separately.

**Seen on production (October 2026, WS VISA):**

| Expense | Amount | Bank charges (all `Amazon`) | Bank rows |
|---|---|---|---|
| 25368 Amazon.ca, Oct 21 | $20.60 | $8.40 + $12.20 (both Oct 21) | 56, 57, both **ignored** |
| 25367 Amazon.ca, Oct 24 | $68.58 | $51.64 (Oct 24) + $16.94 (Oct 25) | 47, 46, both **ignored** |

**Why it isn't linkable:** a bank row links to one expense (`plaid_transactions.expense_id`, unique index `idx_plaid_transactions_expense`), and an expense to **one** bank row, which is also how every reader of the link (the expense pill, the balance and cycle checks, the delete trigger, settlement) finds its bank row. **Match** therefore offers an expense only against a charge of about the same amount, so neither $8.40 nor $12.20 can match $20.60.

**What happens today (acceptable):**
- The bank rows stay in the Inbox, and the owner **ignores** them, as above. The expense has no bank link and keeps the grey pill.
- Nothing reconciles wrongly: the card balance check already pairs one tracker entry with **two bank rows that add up to it**, ignored ones included (4.2, `splitCharges`: "split Amazon charges"), so there is no false cause. The billing cycle check does the same (`pairUp`).
- Ignored rows are deleted after 2 months (2.5.1, by purchase date), after which the expense is just an unlinked entry older than the bank history the checks look at.

**Workaround:** log each bank charge as its own expense (**Add** from the Inbox, one per charge, each with its own category and notes), and keep a combined expense out of it. That makes every charge link and show green, and it is the more precise record when the vendors differ.

**If it is ever built** (open: Q23): the link is the hard part. The symmetrical design is a table of extra bank rows per expense (like `plaid_split_links` the other way round) with the first row staying in `plaid_transactions.expense_id`, but a bank row can then belong to an expense that is not its `expense_id`, which every reader above would have to learn, and a pill compares the expense's amount with the **sum** of its bank rows (the mirror of 3.9's pill rule). A lighter alternative is a pairing-only mark: **Ignore as part of expense N** keeps the rows out of the Inbox and records which expense they paid, without changing the links or the pill. Neither is needed while the workaround is fine.

### 3.10 Lender deposits explain a manual balance change (HELOC draws)

> **Status: built (this PR)** (owner, 2026-12-11, after the Oct 6 "Pine Canada Len - Direct deposit" $4,000 came back to the Inbox: "it maps to a HELOC withdrawal which is indirectly tracked today through manual, monthly balance updates"; "I would allow a direct deposit to map to a manual balance change, at least to start, nothing fancy"; "a draw complements the manual balance (1-1 or 1-to-many)"). As built, where it differs from the design below:
> - **Only lines of credit** (`loan_type = 'line_of_credit'`, not paid off) are offered; other loans' draws aren't a thing yet. Without such a loan the action doesn't appear.
> - **Inbox:** `loanBalance: { suggested }` on a settled deposit into a mapped account (`suggested` = the same description was linked before), the button **Link to loan balance** (main action when suggested, else under **More…**) and a picker (`GET /inbox/:id/loan-balance-candidates`) of each line of credit's last 12 entries with their increase over the entry before and the draws already linked. The pre-selected entry is `suggestEntry` (`utils/loanDraw.js`): within the deposit's month to two months later, one whose increase **less the linked draws** equals the deposit (`exact`), else the first with room for it (`room`), else the first entry after the deposit's month (`next`). The loan is the one an earlier draw with the same description went to, else the only one.
> - **Link:** `POST /inbox/:id/loan-balance { loanBalanceId }` → `plaid_loan_balance_links` (`plaid_transaction_id` UNIQUE, `loan_balance_id` not unique: 1-to-1 or 1-to-many), the deposit `matched`. **Nothing in `loan_balances` is written.**
> - **Shown and undone in the loan's balance history** (not in the Inbox: a linked row has left it): `GET /plaid/loans/:id/draws` feeds `useLoanBankDraws` and `LoanDrawsIndicator` in the Balance Change cell: bank icon, **Draws $X**, each draw with **Unlink** (`DELETE /inbox/:id/loan-balance`). The icon is amber when the draws don't equal the entry's change. **Unlink from bank** refuses and points there.
> - **Returns to the Inbox** on Unlink, when the entry is deleted and when its loan is (trigger `plaid_transactions_unlink_on_loan_balance_delete`); editing the typed balance keeps the entry's id, so the links stay. The balance-entry delete confirmation says its deposits return.
> - Verified against the production numbers (Sept 4,300 → Oct 4,575 → Nov 8,575 → Dec 9,225): the Oct 6 $4,000 draw is suggested for November (`exact`), and the Nov 20 $650 for December once November's is linked.

**Why:** the Pine HELOC is not reachable through Plaid (4.1b, loans), so its balance is typed in once a month. Its draws do reach the bank, as deposits into Shared from the lender, and they line up with the typed balances (production, 2026-12-11: the Oct 6 $4,000 is the jump from $4,575 to $8,575 on the November entry; the Nov 20 $650 is the jump to $9,225 on December's). Today such a deposit has nowhere to go: Add income and Apply to an expense don't fit, so it is ignored (the Nov 20 one was) or sits in the Inbox.

**Idea:** the same shape as 3.4 (bank confirmation on loan payments): a link, not a calculation.
1. **Link to a balance entry.** A deposit into a mapped account gets **Link to a loan balance**: choose the loan (line of credit) and the balance entry (`loan_balances` row, a month) it explains. The deposit leaves the Inbox as matched. **The typed balance is never changed**: it stays the source of truth, and a draw only complements it.
2. **1-to-1 or 1-to-many:** one deposit explains one entry, and several deposits may explain the same entry (two draws in a month). A deposit links to one entry.
3. **Suggestion:** the entries of the loan within about two months after the deposit, best first: the one whose increase over the previous entry equals the sum of the deposits linked to it plus this one (exact), then the next entry after the deposit. A deposit whose description was linked to a loan before is suggested (learned, like insurance and income).
4. **Shown** in the loan's balance history as a bank icon on the entry, with the linked deposits (date, amount) on hover, and the entry's increase beside the draws' sum so a difference (interest, a missed draw) is visible. Undo from the Inbox's linked row, and deleting the balance entry returns the deposits to the Inbox.
5. **Out of scope (for now):** writing the draw into the balance, creating the entry, repayments (principal payments from the chequing account are 3.4's loan payments), and any rate or interest.

**Data (sketch):** `plaid_loan_balance_links (id, plaid_transaction_id UNIQUE → plaid_transactions, loan_balance_id → loan_balances ON DELETE CASCADE, created_at)` and a trigger returning the deposit to the Inbox on cascade, like the other link tables; the deposit's status `matched`.

**Open:** none (Q25 decided).

### Phase 3 exit criteria
- [x] Inbox shows To review / Not expenses. *(Verified 2026-11-21: in use since Nov 15; five rows were moved to Not expenses by hand with **Not an expense**.)*
- [x] A real card payment recorded from the card side, with the chequing side linked. *(WS VISA $3,471.31 and CIBC MC $4,104.59 on Oct 30, both sides linked.)*
- [ ] A contribution recorded from a real bank transfer, shown in the investment's Contributions (as built, per investment: see 3.3). *(Tick after the Dec 27 RESP transfers are recorded with **Record contribution**, each suggested RESP checked.)*
- [ ] A real HELOC draw linked to the balance entry it explains (3.10). *(Tick after the Pine Canada Len deposits are linked on production: the Oct 6 $4,000 to November's entry and any later draw, with the draws and **Unlink** in the Pine HELOC's balance history.)*
- [x] A real loan payment tied to its bank payment (3.4): the Green Homes / Pine Mortgage / Pine HELOC Payment History shows the bank icon after the next confirmation, and the earlier months that the migration linked (one payment in the month) show it too. *(Verified on production 2026-12-09: the Dec 2 payments of Pine Mortgage ($2,847.13), Green Homes ($135.29) and Pine HELOC ($37.73) were each linked to their bank payment when the fixed expense was confirmed that morning. Dry run of the migration on a copy of the production database, 2026-11-24: the 3 confirmed loan fixed expenses of November (Green Energy Loan, Pine Mortgage, HELOC Interest) each linked to their month's single payment; the 4th confirmation is not a loan.)*
- [x] A real insurance deposit applied to its claims (3.7), with the claims Paid and the out-of-pocket amounts updated. *(Verified 2026-11-21: the DSF direct deposit of $105.30 (Nov 12) applied to the Carp Chiro claim: Paid, $11.70 out of pocket on a $117.00 original cost.)*
- [x] A real card refund applied to its purchase (3.6), with the purchase's out-of-pocket lowered and the refund shown as a payment on the card. *(Verified on production 2026-12-09: the Old Navy refund of Dec 4 ($56.48, WS VISA) was applied to the Nov 29 purchase, lowering it from $84.72 to $28.24, and recorded as the card payment "Refund: Old Navy". Earlier, the HomeSense refund of Nov 13 ($13.54 on production, not the $13.74 first noted) was recorded before 3.6 shipped, as a card payment with the reimbursement entered by hand on the $46.27 purchase: the documented workaround. The next refund will be the test.)*
- [x] A person's deposit applied to the expense it repays (3.8), with the out-of-pocket amount updated. *(Verified 2026-11-21 for the **entered by hand** path: the $25.00 e-Transfer from Amara Cutler (Nov 18) is linked to the Brown's Independent expense ($259.18 original cost, $234.18 out of pocket), recognised as already reimbursed and left unchanged. The path that **lowers** the out-of-pocket amount has not been used on production yet. The 1.32.2 part-payment path is: three $75.00 deposits were counted against the reimbursement entered by hand on the Nov 14 Canadian Tire purchase ($451.99 original cost, $76.99 out of pocket), leaving the expense unchanged.)*
- [x] A real split charge matched to its expenses (3.9, e.g. Brio $326.49 = $244.02 + $82.47 on the WS card): green pill on both, no false balance-check cause. *(Verified 2026-11-21: expense 25447 added to bank row 184 with **Add another expense to this charge** on the day 1.31.0 was deployed.)*
- [ ] Docs per the matrix; full-suite validation.

## Phase 4: Balances

### 4.1 Linked balances: investments, loans, lines of credit

> **Status: split (owner, 2026-11-20).** The first slice is **4.1a**, a small, information-only addition: link a bank account to an investment (RRSP, TFSA) and show the bank's balance on the Financial page and the investment's view, exactly as 4.3 does for bank accounts. It writes nothing into `investment_values`. Everything else in this item (monthly values from the bank, loans and lines of credit, reminders) is **4.1b**, planned and unchanged. The display-only 4.3 reuses the balances 4.2 stores. **4.1a is built (#531; #530 was the spec split only). 4.1b is built for investments (this PR); its loan part is deferred.**

#### 4.1a Investment accounts and their bank balance (display only)

> **Status: built (#531).** As built, where it differs from the design below:
> - **Service:** `plaidService.linkAccountInvestment(accountId, investmentId)` is a separate method; `updateAccountMapping(accountId, paymentMethodId)` keeps its signature. `PUT /accounts/:id` dispatches on the key: `investmentId` present (null unlinks) → the investment path, else the payment-method path as before. `plaidRepository.updateAccountInvestment` / `updateAccountPaymentMethod` each clear the other target in the same `UPDATE` (a null never touches the other one), so an account always has one target.
> - **Hooks:** `useBankLinks(key)` is the shared loader (status, items, grouping by `paymentMethodId` or `investmentId`, refresh on settings and `plaid` events); `useBankAccountLinks` and the new `useInvestmentBankLinks` wrap it, with `utils/bankAccountLink.js` holding the link shape. `BankBalance` and `bankBalanceUtils` treat `depository` and `investment` accounts as assets (a card or loan is still hidden); `BankLinkedBadge` takes `balanceOnly` so an investment's hover text doesn't say transactions are imported.
> - **Connections:** an `investment` account's dropdown lists the investments as "name (type)", *Don't link* first; an account with subtype `resp` shows "Can't be linked yet" instead. Investments are loaded with the connections, and a failure there leaves the dropdown empty rather than hiding the connections.
> - **Balance changes:** `findMappedAccountBalances` also returns accounts with an `investment_id`, so a changed balance of a linked investment account is in `plaid_sync_completed` (and open views refresh); unlinked ones stay unlogged.
> - **Verified on production data (read-only, 2026-11-20):** Wealthsimple sends `current` only (no `available`) in CAD for every investment account, unrounded (e.g. 186331.54567054, rounded to cents for display): RRSP ••3B49 $186,331.55, ••3K48 $40,235.89, ••C649 $0.00, Spousal RRSP ••X140 $92,280.32, three RESPs. The likely links are 3B49 → Kevin Managed RRSP, 3K48 → Kevin Self Directed RRSP, X140 → Spousal RRSP (WealthSimple); the entered monthly values differ from the bank by 0.7% to 3%, which the display makes visible without changing them. The iA investments and the TFSA aren't on Plaid and stay manual.
> - **Used on production (2026-11-20):** the three Wealthsimple RRSP accounts were linked and their balances show on the Financial page.
**Why:** Wealthsimple's RRSP accounts already send a balance on every sync (4.2 stores it for every account), but nothing shows it: an account has to be mapped to a payment method to show a balance, and an investment isn't one. The owner wants the bank's figure next to each investment first, without the automatic monthly values (4.1b) that change what the app records.

**Requirements**
1. **Mapping (Connections):** an account of Plaid type `investment` can be linked to an investment or left as *Don't link*. The dropdown for such an account lists the investments (TFSA / RRSP, not RESP: Q13); other account types keep their payment-method dropdown. An account has at most one target: linking an investment clears its payment method and the other way round.
2. **Several accounts per investment** are summed (an RRSP split across accounts). Mixed currencies, or an account that hasn't received a balance, show nothing (as in 4.3). An account can't link to two investments.
3. **Financial page:** a linked investment's row shows **Bank: $X · as of 3:20 pm**, with the linked icon (the bank badge the payment methods use) and the same "may be out of date" handling and reasons as 4.3 (`login`, `error`, `plaid`, `old`). It sits next to the investment's own value and **doesn't replace it**: the monthly value stays what was entered, and no difference or reconciliation is shown.
4. **Investment view** (`InvestmentDetailView`): the same line, at the top.
5. **Nothing is written:** no `investment_values` row, no reminder change. Deleting the investment only unlinks the account.
6. **Refresh:** on the `plaid` sync event, like 4.3. A changed balance of a linked investment account is logged (`plaid_sync_completed` counts it as `balancesChanged`) so open views refresh; today only accounts mapped to a payment method are compared.
7. **Without Plaid** nothing changes (principle 1): no calls, no badge, no line.

**Design**
- **Migration** `plaid_accounts_investment_v1` (and `schema.js`): `plaid_accounts.investment_id INTEGER REFERENCES investments(id) ON DELETE SET NULL`.
- **Mapping API:** `PUT /api/plaid/accounts/:id` accepts `{ paymentMethodId }` as today or `{ investmentId }`. `plaidService.updateAccountMapping` (now payment-method only) checks the target exists, that an investment target is on a `type = 'investment'` account, and that it isn't also a payment method; the `plaid_account_updated` event says which. `GET /api/plaid/items` accounts carry `investmentId`.
- **Balance change log:** `plaidRepository.findMappedAccountBalances` also returns accounts with an `investment_id`.
- **Frontend:** `useBankAccountLinks` also returns the accounts by investment (with `type`, balance and the connection status it already passes on). `BankBalance` and `bankBalanceUtils.js` treat an `investment` account as an asset like a deposit account (a card or loan balance stays hidden); `InvestmentRow` and `InvestmentDetailView` render it. The Connections dropdown for an investment account lists investments.
- **Out of scope:** writing values, loans and lines of credit, reminders, RESPs, history, contribution detection (3.3), per-holding detail.

**Tests:** mapping (type check, one target, clearing the other, unknown investment, `null` unlinks); deleting an investment unlinks; summing, a missing balance, mixed currencies and stale reasons; a balance change of a linked investment account is logged and an unlinked one isn't; the row and the view show the bank line only when linked; nothing without Plaid.

#### 4.1b Monthly values from the bank, loans and lines of credit

> **Status: built for investments (this PR); loans deferred** (owner, 2026-11-27: "for RRSPs and loans that are linked, it will simply month end/month start handling"). On production none of the active loans (Pine Mortgage, Pine HELOC, Green Homes) is reachable through Plaid: the only `loan` account is a Wealthsimple line of credit at $0.00 that matches no tracked loan, so the loan part (requirements 1 `loan`, 2 Loans, the `loan_id` column, `loan_balances.source`) waits for a loan account to link. As built, where it differs from the text below:
> - **Month handling:** the current month in the business timezone (`timeBoundaryService`) is written after each sync whose `/accounts/get` succeeded (`plaidSyncService._applyInvestmentValues`, after `_settleFromBalance`, outside the request's tab context, never fails the sync). It stops changing when the month ends, so a past month keeps its month-end balance; the first sync of a month starts it.
> - **Write:** `investmentValueRepository.upsertFromBank`, one `INSERT … ON CONFLICT(investment_id, year, month) DO UPDATE … WHERE source = 'bank' AND value <> excluded.value`, so a manual row is never touched and an unchanged value writes nothing. It does not go through `investmentValueService` (no per-row events); `plaidInvestmentValueService.applyLinkedBalances` logs one `plaid_balances_updated` (entity `investment_value`, so the Financial page and reminders refresh in every tab) per sync that changed a value.
> - **Hand edits:** `investmentValueRepository.update` and `upsert` (every hand path) set `source = 'manual'`. Deleting a bank or manual row lets the next sync fill the month again.
> - **Sum and partial data:** `findInvestmentAccountsSharingItem` returns every account linked to an investment the synced bank holds an account of, with its bank's environment and error. The investment is skipped when any of them isn't an `investment` account, belongs to another Plaid environment or a bank whose last sync failed, has no balance, or the currencies differ (the 4.1a display rules); the total is rounded to cents and must be ≥ 0.
> - **Reminders:** unchanged code; `getInvestmentsWithValueStatus` counts any row, so a bank row satisfies the month.
> - **Frontend:** a bank icon on bank-written months in the investment's Value History, with hover text saying editing keeps your value and deleting lets the bank fill it again. Nothing else changes; 4.1a's display is reused.
> - **Loan payment prompt (owner, same day: "will this remove the pop ups at month start that ask to log the payment to the loans?"):** not part of 4.1b (it is about payments, not balances), built with it. `autoPaymentLoggerService.getPendingAutoLogSuggestions` holds back a suggestion whose fixed expense's payment method imports from a bank of the configured environment (`plaidRepository.findImportingPaymentMethodIds`) until 5 days after the due date (`BANK_WAIT_DAYS`), since confirming the bank payment in the Inbox records the loan payment (3.4). Without Plaid, for other payment methods, or when the lookup fails, it asks on the due day as before. On production this covers all three loans (paid from Debit - WS, due on the 1st).
> - **Discord (owner, same day: "add the unconfirmed loan payment notification"):** `loanPaymentBankCheckService.check` runs hourly (`server.js`, minute 20 UTC) and only from 8 am to 10 pm business time. Per loan paid from a bank-imported account, it takes the latest payment of the previous or current month whose wait is over and reports whether that month has a loan payment to `notificationService.reportLoanPayment`, a `_transition` with state `unconfirmed:YYYY-MM` or `ok` under `loan:<id>`: **Loan Payment Not Recorded** (amber, pings) once per loan and month, **Loan Payment Recorded** (`loan_payment_recorded`, follows the same switch) when it is, naming a different month still missing. New event `loan_payment_unconfirmed`, default on; `notifications_events_known` (saved with the selection) lets a default-on event added later start switched on for a selection saved before it (a selection saved earlier knew the first seven events). Nothing without Plaid.
> - **Not built:** loans and lines of credit (above).
> - **Tests:** `plaidInvestmentValueService.integration.test.js` (write, rounding, one event, update while bank, no event when unchanged, month rollover, business-timezone month, manual never overwritten and a deleted row refilled, summing across banks, the four skip cases, no linked accounts), `autoPaymentLoggerService.bankWait.test.js`, `loanPaymentBankCheckService.test.js`, the loan messages and transitions in the notification tests, the Value History icon.

**Decisions (owner):**
- The bank fills empty months and keeps the current month updated; it never overwrites a hand-entered value (Q8).
- Several bank accounts can sum into one item.
- RESPs stay unlinked (the `investments.type` CHECK allows TFSA/RRSP only; Q13). *Superseded by 4.1c.*

**Requirements** (the investment mapping in 1 comes from 4.1a; 4.1b adds loans and the monthly values)
1. Connections: each account links to what it represents, by Plaid type:
   - `depository` / `credit` → payment method;
   - `investment` → investment;
   - `loan` → active loan;
   - or *Don't link*.
2. After each successful sync, for each linked item, the current business month's row is created, or updated if bank-sourced:
   - **Investments** (`investment_values`): the sum of `current`.
   - **Loans** (`loan_balances.remaining_balance`): `rate` is carried from the latest row. With no earlier row, nothing is written and the loan shows "Enter a balance and rate once to start automatic updates".
3. **Hand edits:** a hand-edited row becomes manual; deleting it lets the bank fill it again.
4. **Partial data:** if one bank of a summed item failed or has no balance, skip the update.
5. **No backfill:** the first sync in a new month starts that month; earlier months are never backfilled.
6. **Financial page:** bank badge and "Bank: $X · as of 3:20 pm" on linked investments and loans.
7. **Reminders:** the monthly value reminders are satisfied by bank rows (verify `reminderService`).

**Design:**
- **Migration:**
  - `plaid_accounts` + `investment_id`, `loan_id` (SET NULL; at most one target per account, enforced in the service);
  - `investment_values` and `loan_balances` + `source TEXT NOT NULL DEFAULT 'manual'`.
- **`plaidBalanceService.applyLinkedBalances(itemId)`** after `syncItem`. Writes go through `investmentValueService` / `loanBalanceService` with `source: 'bank'`, and their per-row events are suppressed. One `plaid_balances_updated` summary per changing sync (entities `investment_value` / `loan_balance`, so the Financial page refreshes).
- **Mapping API:** `PUT /accounts/:id { paymentMethodId? | investmentId? | loanId? }`, validated against the account type.
- **Frontend:** a grouped dropdown, and `useBankAccountLinks` extended to investments and loans.

**Tests:** summing; partial skip; never-overwrite-manual (PBT over sequences); rate carry-forward; month rollover; one summary event; nothing without Plaid.

#### 4.1c RESP accounts

> **Status: built (#572, shipped in 1.37.0).** The smallest slice that settles Q13: RESP becomes an investment type, and everything built for RRSP and TFSA (4.1a display, 4.1b monthly values, reminders, allocations) applies unchanged.

**Why:** Wealthsimple sends three RESP accounts with a balance on every sync, and the app could neither hold one (the `investments.type` CHECK allowed TFSA and RRSP) nor link one ("Can't be linked yet").

**Requirements**
1. **Type:** `investments.type` accepts `RESP`. The Financial page's Add form and the investment's Edit offer it; the backend validation accepts it ("Type must be TFSA, RRSP or RESP").
2. **Linking:** every `investment` account, whatever its subtype, shows the investment dropdown in Connections. The "Can't be linked yet" notice is gone. Linking, the bank balance line, monthly values from the bank, Value History icons and reminders behave as for an RRSP.
3. **Existing data:** the migration keeps every investment's id, values, allocations and bank links.
4. **Net worth (owner, 2026-11-30):** an RESP is money for the children, so it is **not** part of net worth for now: the Financial Overview header (Assets) and the Annual Summary (year-end `totalAssets`, `netWorth`) leave it out. It is still listed, with its own subtotal and a "Not in net worth" note, and the list's total excludes it. `GET /api/expenses/summary`'s `totalInvestmentValue` is unchanged (no screen shows it). One list per side: `EXCLUDED_FROM_NET_WORTH` in `investmentService.js`, `utils/investmentGroups.js`.

**Design**
- **Migration** `investments_resp_type_v1` (and `schema.js`): SQLite can't alter a CHECK, so `investments` is rebuilt with `PRAGMA foreign_keys = OFF` around the swap (the CASCADE from `investment_values` and the SET NULL from `budget_allocations` and `plaid_accounts` would otherwise fire on `DROP TABLE`); `idx_investments_type` is recreated. Skipped when the table already allows `RESP`.
- **Backend:** `VALID_INVESTMENT_TYPES` in `investmentService.js` gains `RESP` (the update path uses the same list).
- **Frontend:** `FinancialOverviewModal` and `InvestmentDetailView` offer and validate `RESP`; `BankConnectionCard` drops the `subtype === 'resp'` branch.
- **Grouped list (owner, 2026-11-30: the flat list should be friendlier):** the Investments section shows a summary strip (total and each type's amount) and one block per type in the order RRSP, TFSA, RESP, each with its subtotal, its rows and a "+ Add <type>" button that opens the form with the type chosen (`InvestmentGroups`, `utils/investmentGroups.js`). Types with no investment are left out. Amounts are the entered current values, so nothing depends on Plaid; a linked RESP (or any linked row) shows the bank balance beside it through the existing `BankBalance`.
- **Out of scope** (separate slices if wanted): the beneficiary, government grants (CESG) and contribution room, and a link between an RESP account and a subscriber's contributions (3.3).

**Tests:** the migration keeps values, allocations and bank links, and rejects an unknown type afterwards (`schema.test.js`); the service accepts `RESP` and its message names it; Connections offers the dropdown for an RESP account.

### 4.2 Credit card balance check, utilization, limit

> **Status: built ahead of Phase 2** (see the order change under Status). As built:
> - `plaid_account_balances_v1` stores balances on every sync: `syncItem` calls `/accounts/get` (free; Plaid's cached balances) after the batch, because `/transactions/sync` only lists accounts that had transactions in the response. Found in production right after 1.19.0, where quiet syncs left the balances empty.
> - `plaidCardBalanceService.getCardBalances()` → `GET /api/plaid/card-balances`; `POST /card-balances/:id/use-bank-limit`.
> - Causes come from pairing bank rows (`new` **and `ignored`**: an ignored refund is a classic cause) with unlinked tracker expenses and card payments since the bank's first date: same signed amount within 5 days, then one tracker entry against two bank rows (split Amazon charges). Leftovers are `bank_only` / `tracker_only` / `settling` causes with their effect, plus `likely_pending` (on a bank whose balance leaves pending out and that sends every charge as posted, recent linked charges from the last 7 days that are the only combination adding up to what is otherwise unexplained), `from_file` (in the tracker from a file-only row Plaid hasn't sent, so not in Plaid's balance; unlinked file rows aren't causes but still pair with tracker entries), `cancelled` (linked pending charge the bank dropped), `fixed_expense` (charge confirmed as a fixed expense; fixed expenses aren't in the card balance) and `credit_balance` (tracker balance is clamped at $0); the rest is `unexplained`. With a user-entered statement as the balance anchor, only activity posted after its cycle end is considered, plus linked charges still pending at the bank (#520: not on the statement, and in the current balance).
> - UI: the Financial page card table colours a linked card's Current balance with the expense list's bank pill classes (`cardBalanceProps`: `bank-pill-confirmed` / `bank-pill-differs`, details in the hover text). In the card detail view (`CardBankBalance.jsx`) the check is folded into the existing cards: a bank line in Current Balance, causes only when it differs, Use bank limit in the Credit Limit card. Utilization stays on the existing Credit Limit card (one figure, from the tracker balance).
> - Verified on production data: CIBC and Wealthsimple both matched to the cent.
> - **Stale bank data (1.21.0):** `bankError` warns when the bank isn't syncing or Plaid hasn't had new data for over 12 hours, because the bank side is then older than the tracker side.
> - **Settling from the balance (1.21.3):** for a card whose bank leaves pending out of its balance (Wealthsimple: `includesPending` false), after each sync whose `/accounts/get` succeeded, `settleFromBalance` marks posted the `settling` charges outside the one subset that explains the difference to the cent (≤ 12 charges; ambiguous or no exact fit → nothing; stale or erroring bank → nothing). A $0 difference counts too (the empty subset: all of them posted); until 1.24.5 it was skipped because the card status was `match` (Sobeys stayed pending after Wealthsimple posted it). Settlements go through `applySettlements`. On production data it settled the two Wealthsimple charges that had posted and kept the one still pending.
>
> **As built vs the requirements below:** "settling" means a linked pending charge on a bank whose balance excludes pending (not "linked in the last 2 days"); unrecorded card payments show as `bank_only` credits until recorded (3.2, built: a payment recorded from the inbox is linked to its bank credit and is no longer a cause). The response is `{ paymentMethodId, name, accounts, itemIds, status, bank: { owed, includesPending, asOf, currency }, tracker, difference, futureDated, causes, unexplained, awaitingMatch, splitCharges, limit, bankError }`.

**Requirements**
1. **Tracker side:** the balance as of today (business date), including pending since #520, as the Financial page already computes it (`paymentMethodService.calculateCurrentBalance`). Never the stored `current_balance` (2.4 R7).
2. **Bank side:**
   - owed including pending = `limit − available` when both are present (CIBC);
   - otherwise `current`, labelled "may exclude charges still pending" (Wealthsimple).
3. **Show three numbers:** bank, tracker as of today, and future-dated entries ("+ $1,250.33 dated after today").
4. **Classify the difference:**
   - within expenses linked in the last 2 days → "settling";
   - otherwise list likely causes: unreviewed inbox rows on that card, and unrecorded card payments (3.2).
5. **Utilization** (owed ÷ limit) on the card row.
6. **Limit:** offer to fill `credit_limit` from the bank when it's empty or different. Never silently.

**Design:**
- `GET /api/plaid/card-balances` → per mapped card `{ bank, bankIncludesPending, tracker, futureDated, settling }`.
- Shown on the Financial page card row and the credit card detail view.

**Tests:** both bank styles; future-dated separation; settling window.

### 4.3 Bank balances on the Financial page (information only)

> **Status: built** (1.25.0; the owner's 2026-11-08 plan was: "Plaid already stores a balance for every account on every sync (`/accounts/get`), e.g. WS Shared ••5070 $712.52 (current only; Wealthsimple sends no available balance). Since 1.24.6 a change is logged for mapped accounts, but it isn't shown anywhere outside the credit card check."). As built:
> - **No new endpoint:** `GET /api/plaid/items` accounts now carry `currentBalance`, `availableBalance`, `balanceCurrency` and `balanceAsOf` (`ACCOUNT_COLUMNS`), and `useBankAccountLinks` passes them on with the account `type` and the connection's `status` / `bankUpdatedAt`. It already refreshes on the `plaid` sync event, so requirement 4 needed no new wiring.
> - **`BankBalance`** (with `bankBalanceUtils.js`) renders in the **Other Payment Methods** rows: **Bank $700.52 · as of 12:10 pm**, plus "$650.00 available" when the bank sends it and it differs. Several accounts on one method are summed (oldest time), mixed currencies and **non-deposit accounts** (a card or loan balance is owed, not held) show nothing, and so does a method whose accounts haven't all received a balance.
> - **"May be out of date"** (requirement 3) follows the connection, not just our own clock: `login` (needs a login / removed), `error` (last sync failed), `plaid` (Plaid has no new data, the 2.6 status; our sync still succeeds and stores the old balance, so `balance_as_of` alone would look fresh) or `old` (stored balance over 12 hours). Dimmed, marked inline, with the reason in the hover text.
> - **Not done:** `Property Tax ••7943` and other accounts that aren't mapped to a payment method have nothing to show a balance on (map one in Connections, or wait for 4.1a); investments are 4.1a, loans and lines of credit 4.1b.

**Requirements**
1. For a **debit / chequing** payment method mapped to a bank account, the Financial page shows the bank's balance: "Bank: $712.52 · as of 6:40 am" (available balance too when the bank sends it). Several accounts mapped to one payment method are summed.
2. **Information only:** no reconciliation, no difference, no causes (the tracker keeps no running balance for debit methods). Credit cards keep the 4.2 check.
3. Shown only when Plaid is configured and the bank has sent a balance; stale bank data (2.6) is flagged ("may be out of date"). Without Plaid nothing changes (principle 1).
4. Refreshes on the `plaid` sync event, like the card check.

**Design (sketch):** extend `GET /api/plaid/card-balances` (or a sibling `GET /api/plaid/account-balances`) with mapped non-credit accounts `{ paymentMethodId, bank: { current, available, asOf, currency }, bankError }`; render it next to the payment method row (reuse `useCardBalanceChecks` / `BankLinkedBadge`).

**Later, optional:** cash on hand in the Budget Plan, or a low-balance warning before a fixed expense is due. Not part of 4.3.

### 4.4 Savings accounts: show the balance, count it in net worth

> **Status: built (this PR)** (owner, 2026-12-11: "WS provides a balance for a 'savings' account. It's not currently managed or tracked, it's not a valid payment type but seeing the balance would be useful"). Owner decisions: the balance shows only for accounts ticked **Show balance** in Connections (not every unmapped deposit account), and it **counts in net worth**. As built:
> - **Column:** `plaid_accounts.show_balance` (0/1, migration `plaid_accounts_show_balance_v1`). `PUT /api/plaid/accounts/:id { showBalance }` sets it, only for a `depository` account, or an `investment` account no investment is linked to (Wealthsimple reports a savings account as `investment` / `brokerage`, found on production when it was first added), with no payment method (400 otherwise; 404 for a file account); mapping the account to a payment method or linking an investment resets it. Logged as `plaid_account_updated`.
> - **Balance changes are logged** like a mapped account's (`findMappedAccountBalances` includes `show_balance = 1`), so the sync event refreshes open screens.
> - **Display:** `useTrackedBankAccounts` (the `useBankLinks` machinery with a different grouping) feeds the Financial Overview. The Overview tab lists each tracked account under **Bank accounts** (institution, balance, "as of", the same stale marking and shared-time note); clicking it opens Bank Import → Connections. The header's **Assets** and **Net Worth** include the balances (a "Savings" part of the Assets bar).
> - **Not changed:** the Annual Summary's year-end net worth (it comes from `investment_values` and `loan_balances`, and a bank balance has no history; storing monthly balances would be a separate item). A mapped chequing account (Shared) still shows its balance but is not in net worth.
> - **A new account:** Plaid only returns the accounts shared at link time, so a newly opened savings account needs a Link update with account selection. Connections has **Add accounts** on a bank that doesn't need a login (`POST /link-token { itemId, selectAccounts: true }` adds `update.account_selection_enabled`; same connection, no Trial slot; `markReconnected` then syncs, and the balance refresh stores any new account). The checkbox appears on the account once it is listed. (Before 4.4 only Reconnect existed, and only for a bank needing a login.)

### Phase 4 exit criteria
- [x] 4.1a An RRSP linked to its Wealthsimple account shows the bank balance on the Financial page and in the investment view, flagged when stale; nothing changes with Plaid not configured. *(Verified 2026-11-21: ••3B49, ••3K48 and ••X140 were linked on Nov 20 to Kevin Managed RRSP, Kevin Self Directed RRSP and Spousal RRSP (WealthSimple); the balances show on the Financial page. The right alignment was adjusted in 1.30.1.)*
- [x] 4.1b Production RRSP and LOC values update from bank balances without overwriting a hand-entered month. *(Investments verified on production 2026-12-05: the linked RESPs (Amara, Joliet, Linden) had no December value and the bank wrote and keeps updating it (`source = 'bank'`); the linked RRSPs (Kevin Managed, Kevin Self Directed, Spousal WS) had December entered by hand on Dec 1 and kept it while the bank balance moved. LOC part deferred with the loans (no loan account to link, see 4.1b status). Month-end rollover of a bank month is first observable on Jan 1.)*
- [x] Card balance check matches the Phase 0 manual result. *(Both cards matched to the cent in 1.19.0; differences since then are fully explained by causes.)*
- [x] 4.3 the WS Shared bank balance shows on the Financial page; nothing changes with Plaid not configured. *(Checked in the browser on a copy of production data: Debit - WS shows Bank $700.52; with Plaid off the hook makes no bank calls and `BankBalance` renders nothing.)*
- [ ] 4.4 the Wealthsimple savings account shows its balance on the Financial Overview and in net worth. *(Built; tick after the account is added with **Add accounts** on production and ticked **Show balance**.)*
- [ ] Docs per the matrix.

## Phase 5: Less typing

### Phase 5 audit of production data (2026-11-28)

Measured on a read-only copy of the production database (162 reviewed spending rows linked to an expense: 57 CIBC, 105 Wealthsimple; 187 rows were added or matched in all, the other 25 have no expense linked, e.g. fixed expense, income or card payment links). "History" is the category most used for the same place among earlier expenses, the lookup the Inbox already does; it uses the place finally chosen, so it is an upper bound on the real suggestion. Plaid's category is stored on 76 of the 162 rows (reviewed before 1.28.0 have none), and the map is the 5.1 draft below, `HIGH` / `VERY_HIGH` only. Small samples: read the percentages as direction, not precision.

| Measure | CIBC | Wealthsimple | All |
|---|---|---|---|
| Place history suggests a category | 54/57 (95%) | 94/105 (90%) | 148/162 (91%) |
| …and is right | 44/54 (81%) | 74/94 (79%) | 118/148 (80%) |
| Rows with a stored Plaid category | 35 | 41 | 76 |
| Draft map gives a suggestion (of those) | 9 (26%) | 12 (29%) | 21 (28%) |
| …and is right | 6/9 | 9/12 | 15/21 (71%) |
| Rows with a Plaid category and no history | 3 (map covers 0) | 5 (map covers 3, right on 2) | 8 (covers 3, right on 2) |
| Description seen before, same place chosen | 16/17 | 31/33 | 94% |
| Row has a `merchant_entity_id` | 10/57 (18%) | 9/105 (9%) | |
| Entity id seen on an earlier reviewed row | 3 | 1 | 4 |

**Findings**
1. **Place history already covers the common case.** Where history and the map both speak, history was right 18 of 18 times and the map 13 of 18. Only 14 of 162 rows had no history for their place, and the map rescued 2 of them. The map's mistakes are the owner's own conventions that Plaid can't know: YouTube Premium is Subscriptions (map: Entertainment), Brio is Recreation Activities (map: Clothing), a parking charge and a scone are Other.
2. **The real misses are places filed under several categories**, about 20% of history suggestions: Canadian Tire (Gifts 3, Automotive 1, Housing 1), Dollarama (Other 4, Housing 2), Amazon.ca (Other 2, Housing 1, Personal Care 1), Walmart, Sobeys and Shoppers (two each). A rule "this place → this category" can't fix them; they need an amount range, the payment method or the Plaid detailed category to tell the cases apart.
3. **Entity-id matching is worth little here.** `merchant_entity_id` is on 18% of CIBC and 9% of Wealthsimple rows and recurred on 4 reviewed rows in total; no entity id spans several descriptions. Text matching on the cleaned description already repeats on about 30% of rows with the same place 94% of the time.
4. **The banks differ in the Plaid data, not in the result.** CIBC's category is more often `HIGH`+ (22 of 61 staged rows against 35 of 160 for Wealthsimple) but the map covers about the same share of each bank's rows with a category, and history is as good for both.

**Consequences (owner to confirm)**
- **5.3 comes first.** With 91% coverage and 80% accuracy, bulk **Add** of rows that already carry a place and category clears most of an Inbox; the rest stay manual.
- **5.2 narrows** to learned rules ("Always use …" after a changed place or category) with optional scoping by amount range or payment method, for the mixed-category places. Entity-id matching is dropped from the first version (the column stays stored); rules matching on description text only.
- **5.1 narrows** to a tiebreaker: used only when the place has no history, or has been filed under several categories. It is not shown ahead of history. The map needs the owner's conventions (Subscriptions, Recreation Activities, Other for parking) through the override table before it is useful.
- Rows from file imports (2.7, 2.9) carry no Plaid category, so 5.1 never applies to them; 5.2 and 5.3 work for every source.

### 5.1 Plaid categories as suggestions

> **Status: planned, narrowed by the audit above** (tiebreaker only, after 5.3).

1. Map PFC (detailed first, then primary) to `CATEGORIES`, used after place history. Only `HIGH` / `VERY_HIGH` confidence.
2. The map lives in code (`plaidCategoryMap.js`), plus overrides in `plaid_category_overrides(pfc_detailed PRIMARY KEY, category)`.
3. Initial map (verify against the taxonomy):

   | Plaid category | Tracker category |
   |---|---|
   | `FOOD_AND_DRINK_GROCERIES` | Groceries |
   | other `FOOD_AND_DRINK_*` | Dining Out |
   | `TRANSPORTATION_GAS` | Gas |
   | other `TRANSPORTATION_*` | Automotive |
   | `RENT_AND_UTILITIES_RENT` | Housing |
   | other `RENT_AND_UTILITIES_*` | Utilities |
   | `GENERAL_SERVICES_INSURANCE` | Insurance |
   | `PERSONAL_CARE_*` | Personal Care |
   | `…CLOTHING_AND_ACCESSORIES` | Clothing |
   | `ENTERTAINMENT_*` | Entertainment |
   | `…PET_SUPPLIES` | Pet Care |
   | `…DONATIONS` | Tax - Donation (suggestion only) |
   | `MEDICAL_*` | none |

### 5.2 Merchant rules

> **Status: planned, narrowed by the audit above** (after 5.3): learned rules with optional amount / payment-method scoping, matching on description text; entity-id matching dropped from the first version.

0. **Built first step (1.21.1):** the Inbox pre-fills the place chosen before for the same cleaned bank description (store numbers, `- Purchase`-style suffixes and province removed), else the longest existing place the description starts with, else the bank's text (`utils/placeSuggestion.js`). Rules below add explicit, editable mappings and categories on top.
1. **Match on:** `merchant_entity_id` when present (stable across description variants), else description text (equals / starts with / contains). Optionally limited by payment method and amount range.
2. **A rule sets:** place, category, notes, action (`suggest` or `not_expense`).
3. **Learned:** after Add with a changed place or category, offer "Always use …".
4. **Managed** in Settings → Bank Import → Rules (list, edit, test against recent rows). Rule places respect place-name standardization.
5. **Design:**
   - Table `plaid_merchant_rules` (match fields, targets, action, priority, enabled).
   - Pure `applyRules(txn, rules)`: most specific first (entity id > equals > starts with > contains; scoped before global; priority; longest text). PBT for determinism and precedence.
   - Events `plaid_rule_added|updated|deleted`.

### 5.3 Bulk actions

> **Status: planned, first in Phase 5** (see the audit above: 91% of reviewed rows had a history suggestion).

- Select rows (all in filter).
- Bulk **Add** (pre-filled; rows without a category are skipped and reported), **Ignore** and **Mark reviewed**.
- `POST /inbox/bulk { action, ids, overrides? }` returns per-row results, with one event per row.

**Not building:** auto-add (Q6).

## Phase 6: Extra Plaid products (per bank, after 2.2)

Each needs a one-time update-mode consent for that bank (`additional_consented_products`, no new slot; Q7) and is offered only where the bank supports it.

### 6.1 Liabilities (CIBC)
1. **Data:** last statement balance and date, minimum payment, next due date, APR, last payment.
2. **Statement:** for the matching billing cycle (end date ±2 days), "Bank: $X vs calculated $Y". **Use bank amount** sets `actual_statement_balance` (`balance_source = 'bank'`); a user-entered value is never overwritten.
3. **Reminders:** due date and minimum payment feed the payment reminders when no user value exists.
4. **Storage:** `plaid_liability_snapshots` (13 months); `credit_card_billing_cycles` + `balance_source`.
5. **Wealthsimple** isn't supported: its cards stay manual.

### 6.2 Investments (Wealthsimple)
- **Contributions inside the brokerage** (they never touch chequing) come from investment transactions and feed 3.3's `investment_contributions` with `source = 'bank'`.
- **Holdings and cost basis:** optional, display only.

### 6.3 Ask the bank for fresh data
- **Partly built as 2.8:** `requestRefresh` (`/transactions/refresh`) behind Log in again on a stale bank; never automatic.
- **Still open:** a Sync now option for banks that accept the refresh without a login, with a cooldown of 1 per Item per hour (billed per call on paid plans).
- **History:** tried 2026-11-03 (Trial): Wealthsimple returned `INTERNAL_SERVER_ERROR` (Plaid's Wealthsimple connection was going down), CIBC `ITEM_LOGIN_REQUIRED`. On Nov 6, CIBC returned `ITEM_LOGIN_REQUIRED` minutes after a login; that's what 2.8 builds on. Not yet seen accepted by a healthy Item.

## Phase 7: Webhooks (optional)

For installs with a public HTTPS hostname. The owner's install sits behind a Cloudflare Tunnel.

1. **Settings → Bank Import → Webhooks:**
   - off by default;
   - a URL `https://<host>/api/plaid/webhook/<random-path>`, with **Generate path**;
   - **Send test** (Sandbox `fire_webhook`).
2. **Registering the URL:** new and reconnected Items register it; existing Items use `/item/webhook/update`.
3. **Handled webhooks:**

   | Webhook | Action |
   |---|---|
   | `SYNC_UPDATES_AVAILABLE` | `syncItem`, debounced 30 s |
   | `ITEM` errors, expiration, `LOGIN_REPAIRED`, `USER_PERMISSION_REVOKED` | Item status (2.2) |
   | `LIABILITIES` default update | Refresh the snapshot |
   | Anything else | Logged at debug |

4. **Verification:** every webhook's `Plaid-Verification` JWT (ES256, key cached by `kid`), `iat` ≤ 5 min, and body SHA-256. On failure: 401, logging the IP, never the body. Only `webhook_type`, `webhook_code` and `item_id` are trusted.
5. **Response:** within 10 s; the sync runs asynchronously. Scheduled sync stays as the backup.
6. **Exposure:**
   - A Cloudflare Access **Bypass** for `POST /api/plaid/webhook/*` only (Plaid can't send service-token headers), optionally with a WAF rule for Plaid's IPs.
   - The route is mounted before `authMiddleware`, with its own rate limit and a raw-body parser.

---

# Cross-cutting

## Documentation matrix

Every PR updates the docs its change touches. Recheck after each phase.

| Doc | 2.1 | 2.2 | 2.3 | 2.4–2.5 | 3.x | 4.x | 5.x | 6.x | 7 |
|---|---|---|---|---|---|---|---|---|---|
| `docs/features/PLAID_INTEGRATION.md` (behaviour, Staging rules, How banks differ, Limitations) | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| `docs/guides/USER_GUIDE.md` (Bank Import section) | | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `docs/API_DOCUMENTATION.md` (Endpoint Reference) | | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ | ✓ |
| `docs/DATABASE_SCHEMA.md`, `docs/DATABASE_MIGRATIONS.md` | ✓ | ✓ | | ✓ | ✓ | ✓ | ✓ | ✓ | |
| `docs/features/ACTIVITY_LOG.md`, `REAL_TIME_SYNC.md` | | ✓ | | ✓ | ✓ | ✓ | ✓ | | |
| `docs/features/BUDGET*` / Budget Plan API (contributions) | | | | | 3.3 | | | 6.2 | |
| `docs/features/CREDIT_CARD_*` (balance check, statements) | | | | R7 | 3.2 | 4.2 | | 6.1 | |
| `docs/features/MEDICAL_INSURANCE_TRACKING.md` (reimbursements from the bank) | | | | | 3.7 | | | | |
| `docs/deployment/*` (webhook exposure) | | | | | | | | | ✓ |
| README / `docs/features/README.md` (one-line summary) | | | | | ✓ | ✓ | | | |

## Testing rules
- **Test types:** unit tests for pure rules (`plaidMatching`, `plaidClassification`, `applyRules`); PBT for windows, ranking, classification and never-overwrite sequences.
- **Integration tests** use a mocked Plaid client and real SQLite (no network in CI).
- **Frontend tests** mock `plaidApi`.
- **Without Plaid:** every slice includes a "Plaid not configured" test (no calls, no UI).

## Cleanup found but out of scope
- Non-Plaid copies of the R8 helpers stay where they are: `round2` in `allocationService`, `budgetPlanService` and `periodSummaryService` (that one also maps `null`), `fail` in `allocationService`. Move them to `utils/money` / `utils/httpError` when those files are next touched.
- `payment_methods.current_balance` (unused since R7) could be dropped in a future table rebuild of `payment_methods`; not worth a rebuild on its own.

---

# Open questions

| # | Question | Decision / default |
|---|---|---|
| Q1 | OAuth redirect needed? | **Decided:** no; both banks use credentials |
| Q2 | Sync schedule | **Decided:** every 30 min 06:00–23:00 + on open |
| Q3 | Card payments, which side records? | **Decided (2026-11-07):** card side records, funding side links (3.2); exception: a funding debit can record for a card with no bank account connected |
| Q4 | Classify rows staged before capture? | **Decided:** new rows only, plus the 2.1 backfill of unreviewed rows |
| Q5 | Full refunds | **Decided:** ask each time. **Amended (owner, 2026-11-17):** keep the expense at $0.00 only, no delete option (see 3.6) |
| Q6 | Auto-add | **Decided:** not building |
| Q7 | Prompt for Liabilities/Investments consent per bank? | Yes, when the feature is turned on (Phase 6); balances need no consent |
| Q8 | Bank values overwrite hand-entered ones? | **Decided:** never |
| Q9 | Retention of ignored / not-expense rows | **Decided:** 2 months |
| Q10 | Usage/cost panel for paid plans | No; document plan limits |
| Q11 | Plaid IP allow-list for webhooks | Optional, documented |
| Q12 | One PR per numbered item | **Decided:** yes |
| Q13 | Add RESP as an investment type (table rebuild)? | Yes (owner, 2026-11-30): 4.1c |
| Q14 | R7: recalculate `current_balance` on every change, or retire it as a stored balance? | **Decided (2.4):** retired. Balances are computed; the column stays unused |
| Q15 | CIBC only updates during a login: keep scheduled syncs for it, or treat it as "log in to update" (no scheduled syncs, no daily Needs login alert)? | Open; scheduled syncs kept for now (cheap, and they detect the expired login) |
| Q16 | Webhooks (Phase 7) now that both banks are Classic connections with Plaid-side fetch limits? | Open; low value until a bank fetches in the background reliably |
| Q17 | 2.9: where file-only accounts live (`plaid_accounts` without an item, after a table rebuild, vs a separate table), and whether a file-only card should take a balance from the file or a statement for the balance check | **Decided (owner, 2026-11-28; built with 2.9):** `plaid_accounts` rows with `source = 'file'`, after a table rebuild; no balance (a file has none; a statement balance can come later if wanted) |
| Q18 | 3.7: when one deposit pays several claims, pre-fill the split (remaining amounts / proportional) or always ask for each amount from the insurer's statement? | Open; pre-fill, editable, must add up to the deposit |
| Q19 | 3.8: which action is primary for an e-Transfer deposit from a person (Add income, Apply to an expense, Apply to insurance)? Learn it per sender, or always ask? | **Decided (built with 3.8):** learn per bank description, like insurance's `suggested`; Apply to an expense is primary only when a suggestion exists, otherwise Add income stays the default |
| Q20 | Near-miss Match tolerance (this PR): is max($1.00, 1%) right, or should a typo like a transposed digit ($43.00 vs $34.00) be offered too? | **Decided (2026-11-17):** max($1.00, 1%); bigger differences stay out (too many false candidates); revisit with real examples |
| Q21 | 4.1: write the bank balance into the monthly investment values straight away, or first only show it? | **Decided (owner, 2026-11-20):** show it first (4.1a), as a smaller and less intrusive addition; writing values is 4.1b |
| Q22 | 3.9: must a split add up to the bank charge to the cent, or may it be partial? | **Decided:** a charge to review must be matched with a complete set (to the cent, at least two expenses); a reviewed one may be completed one expense at a time, never above the charge. Same-cent rule as deposits (3.8) |
| Q23 | 3.9, reverse case: should one expense be linkable to several bank charges (an Amazon order charged per vendor)? | **Open; not planned (owner, 2026-11-21).** Workaround: log each bank charge as its own expense, or ignore the extra rows (the balance and cycle checks already pair them). See "one expense, several bank charges" under 3.9 |
| Q24 | 2.9: how does someone with no Plaid keys at all reach the first file import? Today the header icon appears only when a file account exists or Plaid is configured | **Open.** Options: an "Import a bank file" link in Settings → Bank Import, or always show the icon. Not needed for the owner's install (Plaid is configured) |
| Q25 | 3.10: link a lender deposit (a HELOC draw) to a manual `loan_balances` entry, or write the draw into the balance? | **Decided (owner, 2026-12-11; built with 3.10):** link only, "a draw complements the manual balance", 1-to-1 or 1-to-many; the typed balance is never changed |
| Q26 | Ignored rows deleted by the 2-month retention (2.5.1) came back as new after a login: **Add accounts** on Wealthsimple (Plaid update mode with account selection, 2026-12-11 21:47) synced "3 new", the Oct 5, 6 and 8 deposits that retention had deleted on Dec 7, 8 and 10 (ids 28, 32, 33 of the Nov 2 sync are the gap). Plaid evidently re-sent history after the login; the app stages any transaction id it doesn't have | **Open; soaking** (owner, 2026-12-11: "maybe we soak it and see the behaviour, WS seems to need a login every 2-3 weeks"). Watch the next Wealthsimple login for old ignored rows in the Inbox. If it repeats: keep a minimal record of each purged transaction id (`plaid_purged_transactions`) and stage a re-delivered one as ignored |
