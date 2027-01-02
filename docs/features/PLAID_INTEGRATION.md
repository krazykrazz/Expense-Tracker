# Plaid Bank Import

Connect bank and credit card accounts through [Plaid](https://plaid.com/docs/), pull their transactions automatically, and review them in an **Import Inbox**:
- add each one as a new expense, or match it to an expense you already entered;
- confirm a planned fixed expense or expected income with it;
- or ignore it.

Nothing becomes an expense without an explicit action. The feature is optional: without Plaid keys the tracker works exactly as before, and none of this appears.

Only the Plaid **Transactions** product is used (balances come with it). See [Limitations](#limitations).

Spec: [Phase 1](../../specs/archive/plaid-integration/spec.md) (archived).

## Setup

### 1. Plaid account

1. Create a Plaid Dashboard account and apply for the free **Trial plan** (US/Canada accounts created on or after 15 April 2026). It gives real bank data for up to **10 Production connections, ever**. Disconnecting a bank does **not** give the slot back.
2. Under Developers → Keys, copy the `client_id`, the **Sandbox** secret and the **Production** secret.
3. Build and test with Sandbox first: it has fake banks, unlimited connections, and the test login `user_good` / `pass_good`.

### 2. Configuration (in the app)

Open **Settings → Bank Import**:

1. Choose **Sandbox** or **Production**. Each environment has its own secret.
2. Paste the **Client ID** and the **Secret** for that environment.
3. Click **Test connection**. This asks Plaid for a Link token with those keys and shows whether Plaid accepted them, without saving anything.
4. Click **Save**. The bank icon appears in the header straight away.

How the settings form behaves:
- After saving, the form shows only masked hints (`••••1234`). The secret is never sent back to the browser.
- To change only some values, leave the other fields blank: a blank field keeps the saved value.
- Switching Sandbox ↔ Production is refused while banks from the other environment are connected, because a bank's connection only works in the environment it was made in. Disconnect them first (Bank Import → Connections).
- **Remove keys** turns the feature off. It is refused while any bank is connected.
- If Production is enabled and the app has no password, the screen recommends setting one (Settings → Security), since anyone on the network could otherwise open it.

Until keys are saved, the header button is hidden and every `/api/plaid/*` endpoint except `/status` and `/settings` returns 503. The server log reports `Plaid integration enabled (sandbox, configured via Settings)` on startup. Incomplete configurations are logged as warnings that list what is missing; secrets are never logged.

#### How secrets are stored

- **The encryption key:** generated automatically the first time it is needed, at `<CONFIG_DIR>/secrets/plaid.key` (`/config/secrets/plaid.key` in Docker). The file is readable only by the app user.
- **What it protects:** both the Plaid secret (setting `plaid_secret_enc`) and every bank access token are encrypted with it using AES-256-GCM.
- **Backups:** they contain only the database, invoices, statements and `backupConfig.json`, never the `secrets/` folder. A backup on its own can't be used to reach your bank data.
- **Restoring on another machine** (or after losing `/config/secrets`): the Bank Import tab asks you to re-enter the secret, and each bank must be reconnected. In Production, every reconnection uses another Trial slot. To avoid that when migrating, copy `secrets/plaid.key` to the new `/config` alongside the restore.

#### Optional: environment variables

Container-managed setups can configure Plaid with environment variables instead. If **any** of `PLAID_CLIENT_ID`, `PLAID_SECRET` or `PLAID_ENV` is set, they are the only source used, and the settings screen becomes read-only.

| Variable | Value |
|----------|-------|
| `PLAID_CLIENT_ID` | Your Plaid `client_id` |
| `PLAID_SECRET` | The secret for the chosen environment |
| `PLAID_ENV` | `sandbox` or `production` |
| `PLAID_TOKEN_KEY` | Optional. 32-byte key (base64 or hex) used instead of the generated key file. It works with either configuration method |

- **Docker:** put the values in an untracked `.env` file next to `docker-compose.yml`, then uncomment the `PLAID_*` lines in the `expense-tracker` service. Never commit secrets.
- **Already using `PLAID_TOKEN_KEY`:** keep it set. Your existing bank connections were encrypted with it, and they can't be read without it.

> **Staging and preview:** don't give a container that runs on a *copy* of production data your Production keys or `secrets/plaid.key`. Disconnecting a bank there would remove the real connection at Plaid. Leave them unconfigured, or use Sandbox keys.

### 3. Content Security Policy

Plaid Link loads from `https://cdn.plaid.com`. The helmet CSP in `backend/server.js` allows it in `script-src` and `frame-src`, and allows `https://*.plaid.com` in `connect-src`.

## Using it

The **bank icon** in the header opens the Bank Import modal. It appears as soon as Plaid keys are saved.

- **Count badge:** a small blue number on the icon is how many rows are waiting in the Inbox's **To review** tab: new transactions from accounts mapped to a payment method (pending ones included; **Not expenses** rows aren't counted) plus pending charges the bank dropped that need a decision. Rows from unmapped accounts, ignored rows and rows you already added or matched aren't counted. It shows **99+** above 99 and disappears at zero. The badge sits at the bottom right, so the red or amber warning dot (top right) stays visible. It updates after every sync, every Inbox decision and when expenses change, in any open tab.

### Connections tab

1. **Connect a bank** opens Plaid Link. In Production it first asks you to confirm, showing how many Trial connections you have used.
2. For each account, choose the **payment method** it pays from (debit or credit card payment methods), or *Don't import*. Transactions from unmapped accounts are kept but hidden from the inbox.
   - Mapped payment methods show a small green **bank badge** next to their name on the Financial page (Payment Methods). Hovering it lists the linked bank accounts. Without Plaid configured, the Financial page makes no bank calls and shows no badges.
   - **Bank balance:** a debit or cheque payment method mapped to a chequing or savings account also shows **Bank $700.52 · as of 12:10 pm** (the balance the bank reported, as of Plaid's last fetch from the bank or our last sync, whichever is earlier, with the available amount when the bank sends one and it differs) in its row in **Other Payment Methods**. Hover it for the details. It is dimmed and marked **(may be out of date)** when the bank needs a login, Plaid has had no new data from it for over 12 hours, the last sync failed, or the stored balance is over 12 hours old; the hover text says which. (The dimming is a lower-emphasis text colour, not transparency, so it keeps at least 6:1 contrast in both themes.) Only the bank's balance is shown: nothing is calculated from your own entries, and several accounts mapped to one method are added up. Nothing shows before the first balance arrives, or for accounts that aren't mapped (Don't import). Credit cards have their own [balance check](#credit-card-balance-check); loan accounts aren't shown yet.
   - **Investment accounts** (RRSP, TFSA) have a different dropdown: choose the **investment** the account belongs to (or *Don't link*). The investment then shows the bank icon and **Bank $186,331.55 · as of 6:37 am** on the Financial page (Overview and Investments tabs) and at the top of its **View**, with the same "may be out of date" marking as above. It sits next to the investment's own **Current Value**. Several accounts linked to one investment are added up.
     - **On the Financial Overview's Overview tab** the list is kept quiet, so colour and icons mean something:
       - **The time is said once.** When two or more balances in a card (the investments, or the bank accounts under the credit cards) are from the same minute and are all current, or all possibly old, the card shows **Bank balances as of 5:06 PM** (with **(may be out of date)** when they are) and the rows show only the amount. Balances from different times, or a mix of current and old, keep their own time on each row. An investment still shows **Bank $…** under its own value, so you can compare the two.
       - **The bank icon appears only when the connection has a problem** (a login is needed, the last sync failed, or Plaid has had nothing new from the bank), as an amber icon whose hover says which. A healthy linked row has no icon; the **Bank $…** line already shows it is linked. A debit account that is not linked says **Not linked**; one that is linked but has no balance yet says **No balance yet**.
       - **A credit card's balance keeps the bank check colour, as on the other tabs:** green when it matches the bank, orange when it differs (hover it for how far and the likely causes), no colour when the card isn't linked to a bank or the bank hasn't sent a balance. Nothing is added under the card.
       - **One encoding per figure.** A card's limit use is the bar (the percentage and limit are on hover); a mortgage shows its equity amount under the bar (the percentage is on hover).
       - **An investment's type pill** (RRSP, TFSA) shows only when its name doesn't already say it.
       - **Kids' savings (RESPs) are one collapsed line** ("Kids' savings (3 RESPs) · Not in net worth · $28,847.87") that opens the rows; they stay out of net worth and the investments total.
     - **Monthly values from the bank:** after each sync, the investment's value for the current month (in the business timezone) is set from that balance, rounded to cents: created when the month has none, and kept up to date while it is still the bank's. When the month ends it stops changing, so each past month holds its month-end balance. A month you entered or edited by hand is never overwritten (delete it to let the bank fill it again), earlier months are never filled in, and nothing is written when an account has no balance yet, the currencies differ, or another bank the investment sums failed its last sync. Bank-written months show a bank icon in the investment's Value History and satisfy the monthly investment reminder. An account links to an investment *or* a payment method, not both. An RESP account links like any other investment account, to an investment of type RESP. Nothing is imported from an investment account.
   - **Savings and brokerage accounts** (a deposit account, or an investment account no investment is linked to, that no payment method imports from) have a **Show balance** checkbox. Wealthsimple reports a non-registered savings account as an investment account of kind *brokerage*, which none of the investment types (TFSA, RRSP, RESP) fits, so the checkbox is how it is shown. Ticked, the account is listed under **Bank accounts** on the Financial Overview's Overview tab with its bank balance (same "as of" time and "may be out of date" marking as above), and the balance is **counted in Assets and Net Worth** at the top of the Financial Overview (a "Savings" part of the Assets bar). Nothing is imported from it, and unticking it takes it off again. Mapping the account to a payment method or linking it to an investment clears the box (a mapped chequing account already shows its balance, and is not counted in net worth). The Annual Summary's year-end net worth is unchanged: it comes from the monthly investment values and loan balances, and a bank balance has no history. A newly opened account only appears here after you use **Add accounts** on the bank in Connections (Plaid's update mode with account selection: same connection, no new Trial slot) and choose it; its balance then arrives with the next sync.
3. **Sync now** pulls changes for every connected bank and reports new / updated / removed counts. One failing bank does not stop the others.
   - The first sync covers about 30 days of history. Plaid may need a minute after connecting before history is ready.
   - Each bank shows when it last synced (date and time) and its last error.
4. **Automatic sync** (shown once a bank is connected): on by default, every **30 minutes from 06:00 to 23:00** in the business timezone (Settings), nothing overnight. Choose 30, 60 or 120 minutes and the hours, or turn it off. See [Automatic sync](#automatic-sync).
5. **Disconnect** removes the connection at Plaid and locally. Unreviewed and ignored transactions are deleted. Expenses already added, and their bank-confirmed colours, are kept. For a bank that only needs a new login, the confirmation steers you to **Reconnect** instead.

### When a bank needs you (expired login)

Banks periodically ask for the login again (a changed password, a security check). Until then Plaid returns `ITEM_LOGIN_REQUIRED`, and automatic sync pauses that bank, so new transactions silently stop arriving. The app makes this hard to miss:

- **Header:** the bank icon gets a **red dot**, and its hover text names the bank. Clicking it opens Bank Import on **Connections** instead of the Inbox.
- **Main screen:** a notification in the Notifications panel ("CIBC needs you to log in again: bank transactions stopped syncing"). Clicking it opens Connections. Dismissing hides it until the page is reloaded.
- **Connections:** the bank shows a status chip (**Needs login**, **Connection removed**, or **Sync problem** for temporary bank errors that keep retrying) with a line explaining what to do.
- **Reconnect** (shown for *Needs login*) opens Plaid Link in *update mode*: you log in to the bank again and the same connection is repaired. It uses **no new Trial slot**, keeps the sync position, so nothing is re-imported, and syncs straight away. Logged as `plaid_item_updated` ("Reconnected bank: CIBC").
- **Connection removed** (the bank or Plaid no longer knows the connection) can't be repaired: Disconnect it, then connect the bank again.

The status is worked out from the bank's last sync error, and all of the above refreshes in every open tab as soon as a sync fails or a bank is reconnected.

### When a bank stops updating (at Plaid)

Our syncs only get what Plaid already has. Plaid fetches from each bank on its own schedule (usually 1-4 times a day), and sometimes its connection to a bank breaks for hours or days (Wealthsimple, Nov 2026). Our sync then still succeeds, just with nothing new, so this is checked separately:

- **After every sync**, the app asks Plaid (free) when it last fetched from the bank (`/item/get`) and how Plaid rates that bank right now (`/institutions/get_by_id` with status).
- **Connections:** every bank shows "Bank data updated by Plaid: <time>". When Plaid rates the bank down or degraded, it adds "Plaid reports <bank> updates down since <time>". Plaid's rating isn't always reliable (it showed CIBC down for weeks while it worked), so it's shown as information, not used to flag the bank.
- **Not updating:** when Plaid hasn't fetched new data from a bank for over **12 hours** (and there's no login problem), the bank gets an amber **Not updating** chip and the header bank icon an **amber dot** (hover names the bank). Red still means "you need to act" and takes precedence.
- **What to do:** usually nothing: the bank catches up once Plaid's connection recovers, and nothing is lost (the sync position is kept). Some banks only give Plaid new data while you're logged in (CIBC: transactions arrive only right after a login, and the login expires after about 24 hours), so a **Log in again** button appears on a Not updating bank. It first asks Plaid to fetch now (`/transactions/refresh`). CIBC always refuses that with "login required" (even minutes after a login), and Plaid only fetches during a login when the connection is marked as needing one. So the connection is marked Needs login and Plaid's login opens straight away (update mode: same connection, no new Trial slot), followed by a sync that reports what it brought. For a bank Plaid can fetch from on its own, no login opens and the new transactions arrive with the next sync. On paid Plaid plans `/transactions/refresh` may be billed per call. A [file import](#import-a-bank-file-fallback) is the dependable fallback. Don't disconnect: it uses a Trial slot and doesn't help. Automatic sync keeps running for these banks.

### Import a bank file (fallback)

When Plaid can't get data from a bank, download your recent activity from the bank's website and import it. The rows go into the same Inbox as Plaid's, so Add, Match, Ignore, pending charges and the card balance check all work as usual.

- **Where:** Bank Import → Connections → **Import file** next to an account that imports into a payment method. Choose the CSV; a preview shows what will happen before anything is saved.
- **Supported files:**
  - **Wealthsimple** credit card and chequing CSV exports (Activity → Export).
  - **CIBC** credit card CSV (Download transactions → CSV). The file has no header row; it may list a second cardholder's card, which is fine as long as one card in the file has the account's last four digits.
  - **RBC** Visa and Mastercard CSV (Download Transactions → CSV, in a desktop browser; the mobile app only offers PDFs). Columns `Account Type, Account Number, Transaction Date, Cheque Number, Description 1, Description 2, CAD$, USD$`; dates are month first (`11/17/2026`) and a purchase is a negative `CAD$`. The date is treated as the purchase date; the file lists posted transactions only. A row with no `CAD$` amount (a USD-only row) is refused. RBC chequing and savings files share the header but aren't supported yet. See [Banks Plaid can't connect](#banks-plaid-cant-connect-files-only).
  - Other banks can be added per format. The file must suit the account: a card file into a credit card account, a chequing file into the chequing account with the same last four digits.
- **What's imported:** rows from the first date Plaid has for that account (older history is already in the tracker; change the date in the preview if needed). Transactions Plaid already sent are matched rather than added again: same amount with dates within 3 days, or, when one of them is pending, an amount within 25% and a similar description. A pending charge (which carries its purchase date) also pairs with a settled row dated by its posting date (a CIBC file) up to 10 days later, when the amount is exact and the description similar. Pending charges in a Wealthsimple file come in as **Pending** (Plaid doesn't flag Wealthsimple's pending charges). They turn green when a newer file shows them Completed, when Plaid sends a change for them, or when the card's balance from Plaid shows they posted: Wealthsimple's balance leaves pending charges out, so after each sync whose balance refresh succeeded, if exactly one choice of the still-pending charges explains the balance difference to the cent, the others have posted and are settled (logged as settled). That includes no difference at all: then every one of them has posted. When it's ambiguous (two charges of the same amount, or a tip changed a total), nothing is settled. CIBC's file only lists posted transactions.
- **Either order, best information kept:** a file and Plaid can each be first. Whichever arrives second fills in what the first lacked:
  - **Settled wins over pending.** This goes one way: a settled transaction never goes back to pending. A CIBC file can settle a charge that Plaid still shows as pending; the expense's amount and posted date update and it turns green. The settled amount is the one kept.
  - **Purchase date:** Plaid's when it sends one (CIBC), otherwise the file's (Wealthsimple's file dates are the purchase date; Plaid's are 0-1 day later).
  - **Posted date:** Plaid's, or a CIBC file's when the file settled the charge.
  - **Merchant name:** Plaid's, otherwise the file's.
  - Your review (Added, Matched, Ignored) and the expense link are never changed by either source.
- **Importing again is safe:** rows imported before are recognised (nothing is added twice); a pending charge that has completed in a newer export settles in place, and its expense turns green.
- **When Plaid catches up,** each Plaid transaction that matches a file row takes that row over (Plaid's id from then on). Its review, expense link and colour are kept, so nothing is counted twice. When Plaid settles a pending charge and a file row that nobody has reviewed or linked is the same charge (staged before the two could pair), that file row is removed. An **ignored** file row stays ignored after takeover, and a file row matching an ignored Plaid row stays ignored too. For a card expense added or matched from a settled file row, Plaid's date is the posting date, so it reaches the expense's posted date (same rules as Match; logged as `posted_date`).
- **In the Inbox,** file rows have a **From file** tag. Imports are logged as `plaid_file_imported`.
- **Card balance check:** the bank's balance comes from Plaid, so it doesn't include transactions that are only in a file yet. A file transaction you added or matched is listed as **From a bank file, not in the bank's balance yet**: it explains its part of the difference until Plaid sends it and takes the row over. Unreviewed or ignored file rows are in neither balance, so they aren't causes. When the bank's data is stale (Plaid hasn't had new data for over 12 hours), the check also shows a warning. The card still shows as differing (amber) until the bank's balance catches up, but nothing is unexplained.
- **Limits:** a Wealthsimple file has no posting date, so card expenses from it get none until Plaid sends one (then it is filled in, see above). Rows that disappear from a later export are not removed. Ignored rows older than the retention period (2 months) have been deleted, so a file imported from an earlier start date brings them back to the Inbox once. Added and matched rows are kept, so no expense is ever duplicated.

**Connecting a disconnected bank again:** a new connection gets new transaction ids from Plaid, so the first ~30 days would otherwise arrive as duplicates of transactions you already reviewed. Instead, when a new transaction looks like one kept from the disconnected bank (same amount, description and date; or a settled charge for a kept pending one: same purchase date and description, amount within 25%), the kept row is re-attached to it. Its expense stays linked, a kept pending charge settles as usual (green pill), and nothing reappears in the inbox. Ignored transactions were deleted on disconnect, so they come back to the inbox once. While a bank is disconnected, a pending expense from it stays yellow, and its hover text says it will update once the bank is connected again.

### Banks Plaid can't connect (files only)

Some banks can't be connected through Plaid at all (RBC: Plaid reports its sign-in verification as unsupported for a credential connection). Their cards can still be imported from files, with no Plaid connection and no Plaid keys needed.

- **Where:** Bank Import → Connections → **Bank files without Plaid**. Choose a credit card that no Plaid account imports into, then **Import file** and pick the bank's CSV. The same preview, start date and import as above; the start date defaults to 30 days back (there is no Plaid history to start from), change it in the preview.
- **What happens:** the first import creates a stand-in account for the card and keeps the last four digits of the card number in the file; a later file for another card is refused. The rows land in the Inbox with the **From file** tag and go through Add, Match and Ignore like any others. Importing again is safe: rows already imported are recognised, never added twice.
- **Format:** RBC Visa and Mastercard files (see above). New banks need a sample file to add their format.
- **No bank balance:** without Plaid there is no balance to compare with, so the card's balance check says there is no bank balance. Card payments can be recorded from either side as usual, and the automatic pairing of a payment with its credit or debit runs after each import.
- **Without Plaid keys:** the Inbox and file imports keep working. The header bank icon shows once a card has been imported from a file, and Connections says Plaid isn't configured instead of offering to connect a bank. Before the first file import the icon is hidden, so save Plaid keys (or import with them configured) once to start.
- **If the bank is connected later:** mapping its Plaid account to the same payment method moves the imported rows to that account and removes the stand-in, so Plaid takes them over as it does for any file row.

### Automatic sync

Nobody needs to know about Sync now:

- **On a schedule:** a check runs every 5 minutes and syncs each bank whose last sync is older than the interval (with 3 minutes of slack, so "30 minutes" stays 30), during the active hours only.
- **When the app is opened:** loading the app, coming back to its tab (at most once every 5 minutes) or opening Bank Import syncs, in the background, any bank not synced in the last 30 minutes. This works at any hour, including overnight.
- **What is skipped:** banks waiting for you (expired login, removed at the bank) until they are reconnected (see [When a bank needs you](#when-a-bank-needs-you-expired-login)), banks from another Plaid environment, and a bank that just failed (it is retried at the next interval, not every 5 minutes). Nothing runs while Plaid is not configured.
- **Results:** a sync that brings new, changed or removed transactions refreshes the inbox and connections in every open tab (toast "↻ Bank import updated"). Syncs with nothing new are silent, and the server log records them at debug level (`LOG_LEVEL=debug`); a sync that changed something (transactions, settled charges or a balance of a mapped account) is logged at info.
- **Cost:** Plaid does not charge per sync call (Transactions is billed per connected account per month on paid plans, and is included in the Trial). Plaid itself collects new data from most banks 1 to 4 times a day, so most syncs find nothing new.

### Inbox tab

Lists bank transactions waiting for review, newest first, with the place (Plaid's merchant name, or the raw bank description), the bank's raw description, amount and payment method. Transactions not yet settled at the bank are included with a **Pending** badge (see [Pending transactions](#pending-transactions)).

Three filters:

- **To review (n)**: spending and everything else to decide on, deposits included (income and insurer payouts, which Plaid often labels as transfers in, are confirmed here). The header badge counts this tab.
- **Not expenses (n)**: transfers out of a bank account to another of your accounts, from Plaid's category: nothing to do. Card payments stay in To review until recorded (they update the card's balance; owner, 2026-11-27, after one sat unnoticed here), Interac e-Transfers stay there even though Plaid files them as transfers (most pay a person for something), and so do loan payments (often a fixed expense such as the mortgage). A badge names the kind (*Transfer*). These rows keep their actions (add, match...) with **Done** instead of Ignore, and **Move to To review**. **Mark all done** finishes the whole tab (a row the current rules put in To review, such as a card payment filed here before 1.36, goes back there instead).
- **Done & ignored**: rows marked done (not an expense, with a *Not an expense* badge and **Undo not an expense**, which returns the row to To review) and ignored rows (**Undo ignore**).

Each row in To review has a small **Not an expense** action: it finishes the row the same way as **Done** (it leaves the Inbox and is listed under Done & ignored). A row you move or mark stays as you left it, even when the bank later changes it.

Above the list, a strip names any bank whose new transactions may be missing: one Plaid hasn't had new data from for over 12 hours (**Log in again**, which makes CIBC send its new data), one that needs a login (**Reconnect**) or one whose connection was removed (**Open Connections**). So a payment that hasn't arrived doesn't look like nothing happened. Rows staged before categories were stored, refunds on a card and bank fees stay in To review.

| Action | What happens |
|--------|--------------|
| **Add** | Opens an inline editor pre-filled with place, date and a category suggested from your history for that place. The place is the one you chose before for the same bank description (store numbers, "- Purchase" and city/province ignored, so "Yig Browns 406" gets the "Brown's Independent" you used for "Yig Browns 405"), else an existing place the description starts with ("Sobeys" for "SOBEYS #4123"; the longest match, then the most used), else the bank's text. When editing the place, choose an existing place from the suggestions or enter a new one. The bank's own text stays visible under the place. **Add expense** creates a normal expense (validation, activity log and sync all apply). **Split across categories** (a link in the same editor) adds the charge as one expense per category instead (see [One charge, several expenses](#one-charge-several-expenses)). For credit cards, the bank's posting date is stored as the posted date when it is later than the purchase date. |
| **Match** | Shown when existing expenses could be the same purchase: same payment method, not already linked, and a **charged** amount and date close to the bank's. **Exact amounts are listed first.** An expense entered a little off (a typo: within $1.00 or 1% of the bank's amount, whichever is more) is listed after them, saying "the bank charged $25.50 ($0.03 less)". The date must be within ±3 days of the purchase date; for a settled row dated by its posting date (a CIBC file has no purchase date) the expense may be up to 10 days earlier. For reimbursed or insurance-tracked expenses the charged amount is the original cost (what the card was charged), not the out-of-pocket amount; the picker shows both. **Match** links the transaction to the chosen expense. The expense keeps its purchase date, amount and category, but for a credit card a settled transaction sets its **posted date** to the bank's (replacing an estimate), since statements are built from it; see [Credit Card Posted Date](CREDIT_CARD_POSTED_DATE.md#bank-import). For a near miss on a plain expense, **Match & use $25.50** also changes the expense's amount to the bank's (never offered for a reimbursed or insurance-tracked expense; the plain Match leaves your amount and the expense pill shows the difference). The same picker lists **fixed expenses** the transaction could pay and, for deposits, **expected income** (see below). When two or more unlinked expenses could be parts of a charge, it also offers **Match several expenses…** (see [One charge, several expenses](#one-charge-several-expenses)). |
| **Ignore** | Hides the transaction. The **Done & ignored** filter lists it with **Undo ignore**. |
| **Not an expense** / **Done** / **Move to To review** | Finishes a row as not an expense, or moves a Not expenses row back to To review (see above). |
| **Record payment**, **Link to card payment**, **Record payment to…** | Credit card payments; see [Credit card payments](#credit-card-payments). |
| **Record contribution** | Money put into an investment (an RESP, RRSP or TFSA contribution); see [Contributions](#contributions-money-put-into-an-investment). |
| **Link to loan balance** | A lender's deposit that is a draw on a line of credit: link it to the balance entry it explains (the balance is not changed); see [Line-of-credit draws](#line-of-credit-draws-link-a-lenders-deposit-to-a-loan-balance). |

- Refunds and credits on a credit card (zero or negative amounts) are labelled *Refund / credit*, unless they look like a card payment (*Card payment*). They can be applied to the purchase they refund (see [Refunds and repayments](#refunds-and-repayments-lower-what-the-expense-cost)), recorded as a payment or ignored, never added as an expense. Money coming into a bank account is labelled *Deposit* (see [Income](#income-confirm-a-deposit)).
- **Amounts read as money in or out**: money in (a deposit, a refund, a card payment received) shows in green as **+$13.54**, money out as **$13.54** (Plaid itself sends money in as a negative number).
- **Deposits show one main action:** the best guess (**Apply to insurance** when a claim fits, **Apply to an expense** when a reimbursement fits, **Match** when expected income fits, else **Add income**), with the others behind **More…**. Other rows show all their actions.
- The action whose form or picker is open below a row stays highlighted; selecting it again closes it.
- **Unlink from bank** (a wrong match): in the edit form of an expense added or matched from the bank, and on a confirmed fixed expense or income, **Unlink from bank** sends the bank transaction back to the Inbox and keeps the expense, fixed expense or income as it is (amounts and dates included; a loan payment recorded from the confirmation also stays). Splits, card payments, insurance and reimbursements have their own undo, which the refusal names; so does a pending charge the bank cancelled (**Cancelled at bank → Keep expense**). Logged as `plaid_transaction_updated`, action `unlink`.
- Amounts in a currency other than CAD get a badge; they are not converted.
- Rows that can't be shown say so above the list: **hidden because the account has no payment method** (with a **Map accounts** link), or **hidden because they belong to an account the bank connection never listed** (nothing to map).
- **Ignored rows are deleted after 2 months** (by purchase date), once a day. Rows linked to an expense, income, payment or fixed expense, and rows still to review, are never deleted. The period is the `plaid_retention_months` setting (whole months, 1 to 120; there is no screen for it yet). Nothing runs while Plaid isn't configured.

### Pending transactions

So you can add an expense the day you spend instead of waiting 1-3 days for the charge to settle:

- **Pending charges** appear with a yellow **Pending** badge (for banks that report them to Plaid; in testing CIBC did, Wealthsimple did not). They can be **added** or **matched** to an expense, split across several expenses (see [One charge, several expenses](#one-charge-several-expenses)), or ignored. Fixed-expense and income confirmation wait until they settle, because their point is the date the money actually landed.
- **Expense list:** an expense from a pending charge shows its payment method pill in **yellow**. Hovering it says "Pending at bank … updates when it settles".
- **When it settles**, Plaid sends the settled transaction pointing at its pending one. The sync updates the bank row in place, so the expense stays linked and the pill turns **green**. Nothing needs reviewing again. Then:
  - if the settled amount differs (a tip, a gas pre-authorization), the expense amount follows the bank, but only if it still has the pending amount. An amount you edited by hand, and reimbursed or insurance-tracked expenses, are kept, and the pill turns red-orange ("Amount differs from bank");
  - credit card expenses take the bank's posting date, even over an estimate (the purchase date is never changed). A Wealthsimple charge settled from the card balance (see *Still pending* below) comes with no posting date, so an expense without one gets the next business day after the purchase, but not later than the day it settled;
  - the change is logged (`plaid_transaction_updated`, action `settled`, plus the normal `expense_updated`). If the expense can't be updated, action `settle_failed` names the amount and posted date to set by hand.
- **When a pending charge you added disappears** (a hold that was cancelled, or a charge that settled without Plaid linking the two), it shows at the top of the inbox as **Cancelled at bank**, and the pill turns red-orange. Choose:
  - **Link**, when a settled transaction on the same card within 10 days and 25% of the amount is offered: it takes over the link and the expense follows its amount;
  - **Keep expense**: the expense stays, no longer linked to the bank;
  - **Delete expense**: the charge never happened.
- Unreviewed pending rows simply follow the bank: they turn into the settled transaction in place, or disappear if the bank drops them.
- **A settled charge whose amount the bank changes later** (Wealthsimple sends still-pending charges as settled, so the final amount arrives as a modification) follows the same rule once it is linked to an expense: the expense takes the new amount only if it still has the amount the bank last sent, and the change is logged (`plaid_transaction_updated`, action `amount_changed`). Only the amount is taken; the row's date and description stay as they were. Rows linked to a fixed expense, income or card payment aren't followed.

### Fixed expenses: confirm instead of adding

Fixed expenses (rent, mortgage, utilities, subscriptions) are usually logged ahead, often copied from the previous month. A bank charge that pays one should **confirm** it, not be added as a new expense: adding it would count the bill twice.

- **Which fixed expenses are offered:** for a charge (not a refund), the Match picker lists fixed expenses that:
  - use the **same payment method** (the fixed expense's linked payment method; its name is only a fallback for very old entries);
  - are **due from 3 days before to 10 days after** the date the charge landed (the bank's posted date), with the due day clamped to the month length. A fixed expense without a due day is offered for any charge in its month. The window crosses month ends, so a bill due on the 30th that lands on the 2nd still matches;
  - are **not already confirmed**.

  Exact amounts are listed first. When an amount is exact or within 10%, the row gets a **"Fixed: <name>"** badge.
- **Confirm:** links the transaction to the fixed expense and records when the payment **actually landed**. No expense is created.
- **Different amount:** bills vary, and copied-forward amounts go stale. The picker offers **Update to $X**, pre-checked only when the bank amount is within 5% of the planned one (a far-off amount is more likely a wrong pick). Checked, the planned amount becomes the bank amount through the normal fixed-expense update (validated, logged as `fixed_expense_updated`); unchecked, it stays. If that update fails, the confirmation is undone.
- **Loan payments (a fixed expense linked to a loan that isn't paid off):** under **Confirm** the picker asks what the bank payment is to the loan's payment history. **It is the payment already logged** (preselected when one dated within 5 days of the landing is unclaimed, most often the one logged on the due day; exact amount first, then the closest date) links it as it is. **Record a payment** adds one at the bank's posted date and amount (through the loan payment service, so a mortgage's balances are rebuilt; its note reads "Recorded from bank: <fixed expense>"). **Leave the payment history alone** records nothing. A payment is confirmed by at most one bank payment. The confirmation, the updated amount and the loan payment are saved together: if the payment step fails, including when a mortgage's balances can't be rebuilt, none of them is.
- **In the loan's Payment History**, a payment tied to a bank payment shows a **bank icon next to its date**: green when its amount is what the bank paid, amber when it differs. Hovering shows the bank description, the date it landed, the amount and the fixed expense. Payments confirmed before this existed were linked once, by the migration `plaid_fixed_expense_links_loan_payment_v1`, only where the fixed expense's month held exactly one payment of that loan. Deleting such a payment leaves the fixed expense confirmed (and says so in the delete confirmation); deleting the fixed expense keeps the payment and returns the bank transaction to the Inbox.
- **In Fixed Expenses**, a confirmed item's **payment type pill turns green**. Hovering it shows the bank description, the date it landed and how many days before or after the due date, the bank amount, and the planned amount when it was updated. The pill turns red-orange if the planned amount is later edited away from the bank amount.
- **Each month is separate:** copying fixed expenses forward creates new, unconfirmed items. Deleting a confirmed fixed expense returns its transaction to the inbox.

The monthly suggestion to log a loan payment on the due day (Fixed Expenses) is skipped once the month has a payment, so a payment recorded or linked from the bank also silences it. When the fixed expense is paid from a payment method that imports from the bank, the suggestion also waits 5 days after the due date for that bank payment to be confirmed here; it appears only if the month still has no payment by then.

### Income: confirm a deposit

Expected income (Income Management) is a monthly list of sources: a name, category and amount, with no day or account. A deposit (money into a chequing or savings account; credits on a credit card are refunds, not income) can confirm one of them or create one.

- **Which income is offered:** the Match picker lists income sources that are **not already confirmed** in the deposit's month. In the last 3 days of a month it also lists next month's income (pay due on the 1st that lands early before a weekend), and in the first 3 days the previous month's.
  - Ranking: sources this bank description confirmed before (by name, so next month's copied source is found automatically), then sources whose name words all appear in the description (*JAT* for "JAT - Direct deposit"), then the deposit's own month, then the closest amount.
  - A likely match (name fit or exact amount) gets an **"Income: <name>"** badge.
- **Confirm:** links the deposit to the income source and records when it **landed**. One deposit per income source: log pay that arrives more than once a month as separate sources.
- **Different amount:** the picker offers **Update to $X**, pre-checked when the deposit is within 5% of the income amount. Checked, the income amount becomes the deposit amount through the normal income update (logged as `income_source_updated`); unchecked, the income keeps its amount. If the update fails, the confirmation is undone.
- **Add income:** for a deposit with no expected source (a one-off government payment, a gift), creates an income source in the deposit's month with the deposit amount. The name and category are pre-filled from an earlier confirmation of the same description, else the description and *Other*.
- **In Income Management**, a received income source shows the bank icon (income has no payment method pill) with the description, the date it landed and the deposit amount. It turns amber when the income amount differs from the deposit. Deleting the income source returns the deposit to the inbox.

### Insurance reimbursements: close the claim

A deposit can also be an insurer paying medical claims (see [Medical Insurance Tracking](MEDICAL_INSURANCE_TRACKING.md)). **Apply to insurance** on the deposit opens a picker of the insurance-eligible medical expenses from the 180 days before it: *In progress* and *Not claimed* claims; *Paid* ones (a second plan paying the co-pay) behind **Show paid claims**.

- **Expected payout:** original cost − out-of-pocket (what you entered as your share when recording the claim) − what the bank already reimbursed. A claim whose expected payout equals the deposit is marked **Exact** and pre-selected; otherwise, when exactly one set of open claims adds up to the deposit, those are marked **Adds up** and pre-selected. The button is primary, and the row gets an **Insurance** badge, when that happens or the same bank description was applied to claims before.
- **Several claims per deposit:** tick the claims it pays. The reimbursed amounts are pre-filled (each claim's expected payout when those add up to the deposit, else the deposit split by original cost) and can be edited; **Apply to claims** stays disabled until they add up to the deposit to the cent. Each claim previews its out-of-pocket and each person's share afterwards.
- **Applying** (all claims at once, or none): out-of-pocket becomes **original cost − everything reimbursed by the bank**, the claim becomes *Paid*, and each person's share is their original amount minus their part of the reimbursement (in proportion to their original amounts). The original cost doesn't change, so card balances don't either. An insurer paying exactly your expected share leaves your out-of-pocket as you entered it; paying less raises it. A full reimbursement leaves $0.00.
- **On the expense:** the claim status hover in the expense list and the edit form's Insurance section show "Reimbursed $X on <date> (bank)", one line per deposit. **Undo** in the form returns the deposit to the inbox and restores the claim: to what the remaining deposits leave, or, with none left, exactly to what it was before (out-of-pocket, status and people). Deleting the expense removes its link; a deposit with no claims left returns to the inbox.
- Insurer deposits often arrive as transfers (`TRANSFER_IN`), e.g. "DSF - Direct deposit" from Desjardins.
- **Marked Paid by hand before the deposit arrived:** with no deposit applied yet, a *Paid* claim still expects original cost − out-of-pocket, and is offered without **Show paid claims** when it fits the deposit exactly. Its first deposit decides: one that fits your co-pay is a second plan (the first plan's share was paid outside the bank, so the claim ends at $0.00); anything else is the insurer's payout.

### Refunds and repayments: lower what the expense cost

A merchant refunding a purchase, or a person paying you back for your share of something, shouldn't leave spending overstated. **Apply to an expense** on the row turns the expense into a reimbursement: its **original cost** is what was charged (kept when already set) and its **amount** is what it cost you out of pocket, which is what spending counts. It works on two kinds of row, and never on an insurance claim (use *Apply to insurance*) or an expense split between people (change its reimbursement in the expense form).

- **A refund on a credit card** (a settled credit that isn't a card payment): lists purchases on that card from the 90 days before it, at the same merchant (the place, or the bank's merchant id) and charged at least the refund. **Show purchases at other merchants** lists the rest. A refund repays **one** purchase, for the whole credit. Applying also records the credit as a **payment on the card** on its posted date (the Payments tab says "Refund: <place>"), so the card's balance and statement match the bank; the card was charged the original cost, so the purchase's own cost doesn't move the balance.
- **A deposit into a bank account** (a person's e-Transfer, a business paying back): lists expenses from the 90 days before it on **any** payment method that still cost you something, best first: an expense an earlier deposit with the same description was applied to (**Same sender before**), one you already entered the reimbursement for (**Entered by hand**), one that cost exactly the deposit or twice it (**Exact**, **Half**: a split bill), one sharing a name with the description (**Name**), then the newest. Tick one or more and set what each was repaid; **Apply to expenses** stays disabled until the amounts add up to the deposit to the cent, and no amount can be more than the expense still cost you. A card, if an expense was on one, isn't affected: it was charged the full cost.
- **Already entered by hand:** an expense whose reimbursement you entered yourself (original cost and out-of-pocket) before the bank row arrived is recognised (**Entered by hand**), pre-selected, and left exactly as it is, so nothing is reduced twice. Applying only links it (and records a refund's payment). This includes an expense you entered down to **$0.00** out of pocket (fully reimbursed): a deposit can still claim that reimbursement until a bank row has.
- **Several rows on one expense:** each partial refund or deposit lowers what is left. A **full refund** leaves the expense at **$0.00** out of pocket (it is never deleted). The expense list and form keep the first row's original cost.
- **On the expense:** the edit form's Reimbursement section lists each row ("Refunded $13.74 on Nov 16, 2026 (bank: HomeSense)", "Repaid $40.00 …") with **Undo**. Undo gives the expense back what the row took off it (and its original cost when no other row still reimburses it), deletes a refund's card payment, and returns the row to the inbox. Deleting a refund's payment on the card does the same, and deleting the expense removes the card payment its refund created and returns the bank row (a deposit returns once it repays no other expense).
- **Not offered** for a pending row (it settles first). A refund or deposit you don't want applied can still be ignored; a refund can still be recorded as a plain payment with **Record payment**, which doesn't lower any expense.

### One charge, several expenses

Sometimes one card charge is entered as several expenses because its items belong to different categories (a $326.49 purchase entered as $244.02 Recreation and $82.47 Gifts). A bank charge can be linked to **all** of them, and the card still reconciles to the cent.

- **From the Inbox, when you haven't entered the expenses yet (Add → Split across categories):** on a charge to review, **Add** has a **Split across categories** link. The form shows the bank's amount and pre-fills the place and date; give each category its amount (and an optional note) with **+ Add another category**. **Add N expenses** stays disabled until the parts add up to the charge **to the cent** (at least two; the form shows what is left or too much). It creates one expense per part and links the charge to all of them in one step: the largest is the one the bank row is added from, the rest are linked to it, and a settled credit card charge gives every part the bank's posting date when later than the purchase date. The result is the same split as matching entered expenses, so everything below applies. Pending charges can be added this way too.
- **From the Inbox (Match several expenses…):** on a charge, settled or pending, **Match** offers **Match several expenses…** when at least two unlinked expenses on that payment method, dated like a normal match and charged less than the bank's amount, could be parts of it. They are listed closest date first. When exactly one combination of two to four of them adds up to the charge, it is **pre-selected**, the row gets an **Adds up: several expenses** badge and the button is primary. **Match expenses** stays disabled until the selection adds up to the charge **to the cent** (at least two expenses; the picker shows *Selected $X of $Y*, and what is left or too much). The expenses keep their amounts, categories and notes; a settled credit card charge gives each its posted date, as a plain match does. The largest expense is the one the bank row is matched to; the rest are linked to it.
- **From an expense (Edit expense):** an expense linked to a bank charge that its expenses don't cover yet shows the bank charge, how much this expense covers and what is left, with **Add another expense to this charge**. The picker lists the unlinked expenses that fit in what is left and pre-selects the one that completes it. Here a partial selection is fine (a charge in three parts can be completed one expense at a time), never more than what is left. **Remove from this charge** takes an expense out of a split (it becomes unlinked; the other expenses stay linked).
- **The pill:** every expense of a split has the same bank pill and compares **all of them together** with the bank: green when they add up to the charge, red-orange when not (the hover text says *Split across 2 expenses: $244.02 of $326.49*).
- **Balance checks:** the card balance check and the billing cycle check treat every part as linked, so a complete split causes nothing, and an incomplete one shows one *amount differs* for what is missing.
- **Deleting:** deleting one expense of a split removes it from the charge; deleting the one the bank row is matched to lets another take over. The charge returns to the Inbox only when its last expense is deleted.
- **Pending charges** can be split too (the day you shop, often a Costco run). When the charge settles in place the parts stay linked and get its posted date; if it settles for another amount, the pill turns red-orange and the expense edit form shows what is left or too much. If the bank drops the charge, **Delete expense** in Cancelled at bank deletes every part.
- **Limits:** credits and deposits are never split (a refund repays one purchase: see above); an expense belongs to one bank charge.

### Credit card payments

A card payment shows up twice in the inbox: as a **debit** on the account that paid it (chequing) and as a **credit** on the card. Both resolve to **one** recorded payment (Credit Card Detail → Payments), so the card's balance, statement and reminders update exactly as if you had logged it by hand. **Whichever side arrives first records it; the other links itself** when it arrives. Card payments land in **To review** (counted in the header badge) until recorded.

- **How the two sides are found:** a credit on a card and a debit on another account with the **same amount to the cent**, both settled, posted **within 5 days**. The bank's wording is only a label ("Credit Card Payment", "PAYMENT THANK YOU/PAIEMEN T MERCI", "CIBC MASTERCARD - Bill payment" all differ, and Wealthsimple writes every bill, including your hydro bill, as "<payee> - Bill payment"). When several candidates fit, all are listed and you choose; nothing is picked for you.
- **Record payment** (on the credit on a card, always offered, highlighted when it looks like a payment): creates the payment on that card with the bank's amount and the credit's posted date, and links the credit to it. When exactly one debit could have paid it, **Also mark the <account> debit as this payment** is pre-checked, so one click settles both rows. With several, pick one or none. A pending credit can be recorded once it settles.
- **Match** (same panel): when you already entered that payment by hand (same card, same amount, within 5 days), it is listed so you can match it instead of recording it twice.
- **Record payment** (on the debit): records it on the card you choose (pre-selected when the debit names it, e.g. "CIBC MASTERCARD - Bill payment" → CIBC MC, or when that card's credit is already in the inbox). If the card's credit is already here it is linked too, in the same step.
- **Linked automatically:** after each sync, bank file import, or a payment you enter by hand in the card's Payments tab, a card payment row still to review links itself to a recorded payment when that is certain: exactly one payment fits it (same amount to the cent, within 5 days, that card for a credit, that side not linked yet), it is the only row fitting that payment, and the row is a card payment by category or wording (a same-amount refund is never linked). A debit must also point to that payment's card, through its card credit in the inbox or its text ("CIBC MASTERCARD" → CIBC MC); a debit that names no card, or another one, is left for **Link**, so a same-amount payment to another card never takes it. The Activity Log says "Automatically linked…". So a payment recorded from the debit takes its card credit when it arrives, and a payment entered by hand takes both rows.
- **Link to card payment** (on either side): when that isn't certain (two payments of the same amount, say), the row stays and lists the recorded payments to choose from. It creates nothing.
- **Add** stays on a debit that looks like a card payment, but its form warns that adding it as an expense counts the spending twice (the card already has it).
- **Each payment has at most one bank row per side** (one credit on the card, one debit on the paying account).
- **Undo:** delete the payment in the card's Payments tab. Payments recorded from the bank show a small bank icon there, and the delete dialog says its bank transactions return to the inbox. Both rows go back to the Inbox (To review); nothing is lost. The next sync won't relink them to a payment you deleted.
- **Balance check:** a payment with its credit linked no longer shows as a cause on the card's balance check.
- **Not supported:** one debit paying two cards, one card paid by two debits, and amounts that differ by even a cent between the two sides. Record the card side and ignore (or link) the rest.
- Categories help when Plaid sends one (`LOAN_PAYMENTS_CREDIT_CARD_PAYMENT`, stored since 1.22.0 for new rows); rows staged earlier, and rows from a bank file, are recognised by their wording.

### Contributions: money put into an investment

A transfer out of a bank account that funds an investment (Wealthsimple sends an RESP contribution as "Transfer out", in Not expenses) can be recorded on that investment (spec 3.3):

- **Record contribution** is offered on a settled debit from a bank account (not a card) that Plaid files as a transfer (not an Interac e-Transfer to a person), and on any debit whose description was recorded as a contribution before. Pick the investment; it records a contribution with the bank's amount and posted date (notes "Bank: <description>") and links the row, which leaves the Inbox.
- **The investment is suggested** from earlier contributions recorded from the bank: the same description first with the same amount, and the first of those investments that has no contribution of that amount in the row's month yet. So two identical "Transfer out $75.00" rows on the same day that went to two RESPs last month suggest one RESP each (shown as a *Contribution: <investment>* badge, with the button highlighted). With no history, a description naming exactly one investment ("RRSP contribution" with one RRSP) is suggested. Always a suggestion: you choose.
- A contribution is never spending and doesn't change the investment's value (the value comes from the balance, 4.1b). The investment's **View** lists it under **Contributions** with a bank icon.
- **Undo:** delete the contribution in the investment's Contributions; the transfer returns to the Inbox. Deleting the investment does the same for each of its contributions. **Unlink from bank** points there.
- Rows already marked **Done** in Not expenses: **Undo not an expense** in Done & ignored brings them back to record them.

### Line-of-credit draws: link a lender's deposit to a loan balance

A line of credit that Plaid can't reach (the Poplar HELOC) has its balance typed in once a month, but its draws arrive at the bank as deposits from the lender ("Poplar Canada Len - Direct deposit"). **Link to loan balance** (spec 3.10) ties such a deposit to the balance entry it explains:

- **Offered** on a settled deposit into a mapped bank account when you have a line of credit that isn't paid off, under **More…**. It is the main action, with a **Loan draw** badge, when the same bank description was linked to a loan before.
- **Pick the entry.** The picker lists the loan's last 12 balance entries with their balance and how much each went up or down from the entry before. The entry the deposit most likely explains is pre-selected: one whose increase equals the deposit (less any draws already linked to it, **Exact**), else the first with room for it (**Fits**), else the first entry after the deposit's month (**Next entry**). Entries from the deposit's month up to two months later are considered, because a draw usually shows in the balance you type after it (a draw on Oct 6 is the November entry).
- **Nothing is calculated or changed.** The balance you typed stays exactly as it is; the link is only evidence beside it. One deposit explains one entry, and several deposits can explain the same entry (two draws in a month).
- **In the loan's balance history**, the entry shows a bank icon, **Draws $4,000.00** and each linked deposit with **Unlink**. The icon is green when the draws equal the entry's change, amber when they don't (interest, a repayment, or a draw not linked yet; hover for the figures).
- **Undo:** **Unlink** on the draw returns the deposit to the Inbox. Deleting the balance entry (or the loan) does the same for its deposits, and the delete confirmation says so. Editing the typed balance keeps the links. **Unlink from bank** points to the balance history.
- Without Plaid, or for a loan that isn't a line of credit, nothing changes.

### Bank-confirmed payment method in the expense list

Expenses that were added from, or matched to, a bank transaction colour their **payment method pill**, so no extra icon is needed:

| Colour | Meaning |
|--------|---------|
| Green | Settled at the bank, amount equal |
| Yellow | Still pending at the bank; updates when it settles (or, if its bank was disconnected, once it is connected again). On a bank that doesn't report pending charges (Wealthsimple), also a recent charge its card balance doesn't include yet ("Probably pending at bank", the balance check's *probably still pending*); it turns green once a sync brings a balance that includes it |
| Red-orange | Needs attention: the amount differs from the bank, or the bank dropped the pending charge (review in the inbox) |

- Hovering the pill shows the bank's description, date and amount, and whether the expense was added from or matched to the bank. Screen readers hear the state ("(confirmed by bank)", "(pending at bank)", …) after the method name.
- "Amount differs" means the expense amount no longer equals the bank amount to the cent; the hover text starts with "Amount differs from bank". Reimbursed expenses are compared using their original cost, since that is what the bank charged. An expense that is one of several entered for one charge is compared by what **all** of them add up to (see [One charge, several expenses](#one-charge-several-expenses)).
- Expenses without a link (cash, cheques, or anything not yet reviewed) keep the normal grey pill.

### Credit card balance check

Each sync also stores the balance the bank reports for every account. For credit cards mapped to a bank account, the app compares it with the tracker's own balance, so you can see whether they agree and, if not, why.

- **Financial page → Payment Methods:** a linked card's **Current** balance is coloured like the expense list's payment pill: **green** when it matches the bank to the cent, **red-orange** when it doesn't. Hovering shows both balances and the likely causes. Cards not linked to a bank keep the normal grey.
- **Card details (View):** the check is folded into the existing cards, so it takes no extra space when everything matches:
  - **Current Balance card:** a line such as **Bank $2,160.40 · matches** (green) or **· differs by $50.00** (red-orange). The bank figure is what the bank says is owed: `limit − available` when the bank sends available credit, which includes pending charges (CIBC); otherwise the bank's balance, marked *excl. pending* (Wealthsimple). After a card payment a bank can lower its balance before it frees up the available credit; then its balance is used instead, marked *excl. pending* (see [A payment the available credit hasn't caught up with](#a-payment-the-available-credit-hasnt-caught-up-with)). Its hover text adds when the bank's figures are from (Plaid's last fetch from the bank, which can be hours before our sync; both times are shown when they differ), entries dated after today (which neither balance counts) and Inbox transactions that already have a matching tracker entry (**Match** them to tidy up);
  - **Why it differs from the bank** (only when the balances differ): the likely causes, each with its amount:
    - *At the bank, not in the tracker:* a charge or credit still waiting in the Inbox, or one that was **ignored**, such as a refund that was never recorded. **Open Inbox** goes straight there, on the filter that row is in (To review, else Not expenses, where an unrecorded card payment waits, else Ignored);
    - *In the tracker, not at the bank:* an expense or payment since the bank's history starts (about 30 days before connecting) that no bank transaction is linked to: a typo, the wrong card, a duplicate, or not posted yet;
    - *Still pending:* an expense added from a pending charge, on a bank whose balance leaves pending charges out;
    - *Probably still pending:* on a bank whose balance leaves pending charges out and that sends every charge to Plaid as posted (Wealthsimple), recent charges (last 7 days) that are the only combination adding up, to the cent, to what's otherwise unexplained. When several combinations fit, nothing is guessed. When the bank's figures are an hour or more older than the sync, this and *Still pending* add "the bank's balance is from 3:51 pm; it may have settled since";
    - *Cancelled by the bank:* an expense added from a pending charge the bank then dropped (review it in the Inbox);
    - *Fixed expense:* a charge confirmed as a fixed expense, which the card balance doesn't include;
    - *Credit balance:* the card is in credit at the bank, while the tracker's balance stops at $0;
    - anything left over is shown as not explained by the bank's recent transactions (e.g. an old entry, or a wrong statement balance);
  - **Use bank limit** in the Credit Limit card (or on its own when the card has no limit), only when the bank reports a different limit. Nothing else is ever changed automatically.
- **How causes are found:** bank rows and tracker entries for the same amount within 5 days cancel out (a payment entered by hand pairs with the bank's payment; a payment recorded from the inbox is already linked to its bank credit and isn't a cause at all, see [Credit card payments](#credit-card-payments)). One tracker entry also cancels out two bank charges that add up to it, e.g. an Amazon order shipped and charged in two parts. When the card's latest statement balance was entered from the real statement, only activity posted after that statement is considered: the statement already accounts for everything before it.
- The check refreshes after every sync, payment and expense change. A bank that isn't syncing is flagged, since its balance may be out of date.

#### A payment the available credit hasn't caught up with

Until the bank frees up the credit, `limit − available` is too high by the payment. The bank's balance is used instead only when what `limit − available` has on top of it is, to the cent, the pending charges the bank reports plus one or more card payments from the 5 days up to the bank's figures or since. A payment is a card-payment credit at the bank, or one recorded in the tracker that has no bank credit. For example, with a $5,000 limit, $4,000 available, a balance of $700 and a $300 payment yesterday, the bank figure is $700, not $1,000.

Otherwise `limit − available` stands: when the difference is just the pending charges, isn't explained to the cent, the payment is older, or the card has more than one bank account. A charge that is pending at the bank but not yet sent by Plaid, for exactly the amount of a recent payment, can't be told apart from a lagging payment.

#### Statement check (Billing Cycles tab)

The balance check says whether the card agrees with the bank **today**. The **Compared with the bank** section under a bank-linked card's **Billing Cycles** tab does the same for each of the last (up to) three **closed statements**: what the bank posted in that cycle against what the tracker counts in it, and every entry that explains a difference. That is where the posted-date rule matters: the tracker counts an expense on its posted date, so a charge the bank posted on the 14th but the tracker has on the 18th is on this statement at the bank and next month's in the tracker.

- **Only fully covered cycles** are listed: the bank's history starts about 30 days before connecting, so a cycle that begins before the first transaction the bank sent can't be checked and is left out. Nothing shows for a card without a billing cycle day, for pending charges, or for a card that isn't linked to a bank.
- Each statement shows **Bank $ · Tracker $ · matches / differs by $**. A statement that differs opens to its causes; a matching one stays folded.
- Causes, each with its amount: *At the bank, not in the tracker* (a charge or credit still in the Inbox or ignored; **Open Inbox** goes there, on that row's filter), *In the tracker, not at the bank*, *On another statement* (the same transaction counted in a different cycle by the bank and the tracker: the one to fix by editing the posted date or matching), *Amount differs* (linked, but the amounts aren't the same), *Still pending* or *Cancelled by the bank* (tracker entries whose bank charge isn't posted), and *Fixed expense* (a charge confirmed as a fixed expense, which the card balance doesn't include). The amounts add up to the difference.
- Entries that are the same money on both sides but not matched yet (same amount within 5 days, as in the balance check) cancel out; the Inbox ones are counted as waiting for **Match**.
- It reloads after every sync and credit card change. Nothing is changed automatically.
- Only what the bank says is compared. Plaid has no statement data for Canadian banks (Statements is US only), so a statement balance, due date or minimum payment still comes from you.

## How it works

- **Tokens:** Plaid access tokens are encrypted with AES-256-GCM using the Plaid encryption key (`secrets/plaid.key`, or `PLAID_TOKEN_KEY`) and stored in `plaid_items.access_token_enc`. The key is never written to the database, and the `secrets/` folder is not backed up, so backups never contain a usable token. Tokens are never logged, returned to the browser, or written to the activity log.
- **Environment guard:** a bank connected in one environment is never used against the other. Sync refuses it with "Disconnect it and connect again", and Disconnect removes it locally without calling Plaid.
- **Sync:** each bank is synced with Plaid's `/transactions/sync` from its stored cursor.
  - All pages are fetched first. The staged changes and the new cursor are then saved in one database transaction, so a failure part-way leaves nothing half-applied.
  - If Plaid reports data changed mid-pagination, the sync restarts from the saved cursor (up to 3 times).
  - Two syncs of the same bank never run at once.
  - Afterwards, every account's balance is refreshed from Plaid's `/accounts/get` (free; Plaid's cached balances), because `/transactions/sync` only includes accounts that had transactions in that response. A failure there keeps the previous balances and doesn't fail the sync.
- **Staging rules:**
  - Pending transactions are staged with `pending = 1`. A settled transaction that names its pending version (`pending_transaction_id`) replaces that row in place, keeping its review state and links.
  - New transactions are inserted once (unique `transaction_id`, so re-syncing is safe).
  - Plaid's personal finance category (primary, detailed, confidence) is stored with each transaction. Rows staged before it was stored keep none, and a later sync that omits it never clears it. Nothing uses it yet; it will recognise credit card payments.
  - Modified and removed transactions only affect rows still waiting for review. Anything you have added, matched or ignored is never changed by a sync, except pending charges: they settle in place (see [Pending transactions](#pending-transactions)), and a linked one the bank drops is kept and flagged (`removed_at`) for review.
- **One link per expense:** a unique index on `plaid_transactions.expense_id` ensures an expense is linked to at most one bank transaction.
- **Deleting a linked expense** sends its bank transaction back to the inbox (as "To review"), so it can be re-added, matched to another expense, or ignored. It is never silently lost.
- **Trial counter:** every Production connection increments the `plaid_production_items_created` setting, which is never decremented, matching Plaid's rule.
- **Backups:** see [How secrets are stored](#how-secrets-are-stored). A restore also reloads the saved Plaid settings, so the app immediately reflects the keys (or lack of them) in the restored database.

### Data

Tables `plaid_items`, `plaid_accounts`, `plaid_transactions`, `plaid_fixed_expense_links`, `plaid_income_links`, `plaid_card_payment_links`, `plaid_insurance_links`, `plaid_reimbursement_links` and `plaid_split_links`; see [Database Schema](../DATABASE_SCHEMA.md#plaid-tables). The expense list (`GET /api/expenses`) adds a `bankLink` field to every expense: `{ status, name, rawName, date, amount, pending, removed, disconnected, split? }` or `null` (`disconnected`: its bank was disconnected; `split: { parts, total }` when the charge is split across several expenses, each of which has this link). Fixed expenses and income sources get `bankConfirmation` (`{ landedDate, amount, plannedAmount, name }`) or `null`; so does each payment of a loan (`GET /api/loans/:loanId/loan-payments`, plus `fixedExpenseName`) when a bank payment confirming the loan's fixed expense is that payment. A bank's `status` (`ok`, `needs_login`, `gone`, `error`) is derived from its stored `last_error`; there is no status column.

Each staged transaction keeps what Plaid sends with it: its personal finance category (`pfc_*`), merchant id, logo, website, the bank's original description (requested with `include_original_description`) and payment channel; a later sync without a field never clears it. The first sync after upgrading to the version that added this fills those fields once for rows still to review or ignored that were staged before (a read-only `/transactions/get` per bank, back to the oldest such row and at most 90 days; nothing is asked when a bank has no such row), and moves rows that are card payments or transfers to Not expenses. Reviewed rows aren't backfilled. The same first sync gives credit card expenses linked to a settled bank transaction, and without a posted date, one: the bank's date where the bank reports real posting dates (CIBC), else the expense form's estimate (next business day, never after today). A posted date already set is never replaced. Both run once, gated by the settings `plaid_capture_backfill_done` and `plaid_posted_date_backfill_done`. The merchant logo is stored but not shown. `review_bucket` is the Inbox tab (`spending` = To review, `not_expense` = Not expenses), computed by `utils/plaidClassification` `bucketFor` on every sync, file import and account mapping change while the row is to review, unless the user moved it (`bucket_overridden`).

### API

All under `/api/plaid`; see the [Endpoint Reference](../API_DOCUMENTATION.md#plaid-bank-import--plaidroutesjs).

### Activity log

- `plaid_item_added` and `plaid_item_deleted` (entity `plaid_item`, institution name only). Reconnecting a bank (update mode) logs `plaid_item_updated` with the institution name and the error it cleared.
- Saving or removing Plaid keys logs `settings_updated` (entity `settings`) describing what changed, e.g. "environment: Sandbox → Production, secret changed", never the values.
- Adding a transaction as an expense logs the normal `expense_added`. Confirming income with a different amount logs `income_source_updated`; Add income logs `income_source_added`.
- A sync that brought anything logs `plaid_sync_completed` once per bank (entity `plaid_transaction`): Sync now, scheduled, on opening the app, or the sync right after a login (source `login`). It lists the new / updated / removed / re-attached transaction counts and any changed balance of an account that imports into a payment method or is linked to an investment, so a balance-only change (a Wealthsimple pending charge posting, an RRSP moving) shows in the log and refreshes the card balance check and the investment balances in other tabs. Changing the automatic sync schedule logs `settings_updated` with `section: 'plaid_auto_sync'`.
- Every inbox decision (add, match, confirm fixed expense, confirm income, add income, record or link a card payment, ignore, restore, move between To review and Not expenses (`bucket`)) logs `plaid_transaction_updated` with the action, e.g. "Matched bank transaction "Coffee Shop" ($25.50, 2026-10-12) to an existing expense". Recording a card payment also logs `credit_card_payment_added`; each bank row it linked logs `card_payment` with `creditCardPaymentId` and `side` (`card` or `funding`).
- Changing an account's mapping (payment method, or an investment link) logs `plaid_account_updated`; a bank going into error logs `plaid_sync_failed` once (not on every retry).
- The daily cleanup logs `plaid_transactions_cleaned` when it removed ignored rows; the one-off backfills log `plaid_data_backfilled` (category and details, per bank) and `plaid_posted_dates_backfilled` (entity `expense`) when they changed something.
- All Plaid events refresh open Bank Import modals and Financial page bank badges in other tabs. A `settings_updated` event (saving the keys or the sync schedule) also reaches other tabs, where the header bank icon and the balance hooks re-check Plaid's status.

## How banks differ

What a bank sends Plaid varies. As measured on the first two connected banks:

| | CIBC (credit card) | Wealthsimple (chequing, card) |
|---|---|---|
| Purchase date | Yes: expenses get the day you spent | No: expenses get the posting date (usually 1-2 days later); change it in the Add form if needed |
| Pending charges | Marked pending: yellow pill, green when settled | Sent as already settled. A recent card charge the card balance doesn't include yet shows yellow ("Probably pending"), green once the balance includes it |
| Balance includes pending charges | Yes (via available credit) | No: the balance lags new charges |
| Login | Username and password (no OAuth) | Username and password (no OAuth) |
| Card payment wording | Credit on the card: "PAYMENT THANK YOU/PAIEMEN T MERCI" | Credit on the card: "Credit Card Payment - From: Cash". On chequing the debit reads "Credit Card Payment", or "CIBC MASTERCARD - Bill payment" for a CIBC payment |

## Limitations

These are deferred to later phases:

- **Connection alerts are in-app only:** a bank needing a new login is flagged in the app (header dot, notification), not by email or push, so it is noticed the next time the app is opened.
- **Not-spending rows:** transfers, investment contributions and loan payments can't be recorded from the inbox yet; ignore them. Credit card payments, income, insurance payouts and refunds or repayments of an expense can be recorded or confirmed.
- **Card payments:** one debit paying two cards, or one card paid by two debits, isn't paired; amounts must match to the cent. See [Credit card payments](#credit-card-payments).
- **Bank changes after review:** a settled transaction the bank changes after you reviewed it is followed only for its amount, and only when it is linked to an expense (see [Pending transactions](#pending-transactions)); a changed date, description or category isn't.
- **Categories:** they come only from your own history for the place; Plaid's categories are not used.
- **Inbox conveniences:** no bulk actions.
- **Loan payment prompt:** for a fixed expense linked to a loan and paid from a payment method that imports from the bank, the "log this payment" prompt waits 5 days after the due date: confirming the bank payment in the Inbox records the loan payment (see [Fixed expenses: confirm instead of adding](#fixed-expenses-confirm-instead-of-adding)). If nothing is confirmed by then, the prompt appears as before, and a [Discord notification](NOTIFICATIONS.md) (if set up) says the payment isn't recorded. Without Plaid, or for other payment methods, it appears on the due day.
- **Loans and lines of credit:** loan balances aren't taken from the bank yet (none of the loans in use is reachable through Plaid; spec 4.1b).
- **Medical, donation, insurance and reimbursement details** are not in the inline Add form. Add the expense, then edit it in the expense list to set people, insurance, receipts or a reimbursement. Its bank colour keeps comparing against the original charged amount.
- **Balances:** credit card balances are checked against the bank (see [Credit card balance check](#credit-card-balance-check)) and the bank's balance of a mapped chequing or savings account is shown on the Financial page; a linked investment's balance is shown and becomes its monthly value; loan and line-of-credit balances are received but not shown or used.
- **No webhooks:** new transactions arrive with the next automatic sync, not instantly.
