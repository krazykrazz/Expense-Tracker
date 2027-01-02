import { useState } from 'react';
import BankFileImport from '../BankFileImport';

const FILE_IMPORT_TYPES = ['credit_card'];

/**
 * Connections tab section for banks Plaid can't connect (RBC): pick a payment method that no Plaid account imports
 * into and import the bank's CSV into it (spec 2.9). Payment methods already imported from files are listed with
 * their row counts; their rows are reviewed in the Inbox like any other.
 * @param {{paymentMethods: Array, mappedPaymentMethodIds: Set<number>, fileAccounts: Array, onImported: (message: string) => void}} props
 */
const FileImports = ({ paymentMethods, mappedPaymentMethodIds, fileAccounts, onImported }) => {
  const [chosenId, setChosenId] = useState('');
  const [importing, setImporting] = useState(null);
  const importedIds = new Set(fileAccounts.map(account => account.paymentMethodId));
  const newChoices = paymentMethods.filter(method =>
    FILE_IMPORT_TYPES.includes(method.type) && !mappedPaymentMethodIds.has(method.id) && !importedIds.has(method.id));
  // Undefined when the chosen card stops being offered, for example because it was deactivated in another tab
  const chosen = newChoices.find(method => String(method.id) === chosenId);
  const methodOf = (id) => paymentMethods.find(method => method.id === id);

  // An open import keeps its file and dates even when its card was the last one offered
  if (newChoices.length === 0 && fileAccounts.length === 0 && !importing) return null;

  return (
    <section className="bank-connection" data-testid="file-imports">
      <div className="bank-connection-header">
        <div>
          <strong>Bank files without Plaid</strong>
          <div className="bank-import-muted">
            For a bank Plaid can&apos;t connect, such as RBC: download its CSV and import it into the card. The rows land
            in the Inbox like any others.
          </div>
        </div>
      </div>
      <ul className="bank-account-list">
        {fileAccounts.map(account => (
          <li className="bank-account" key={account.id}>
            <span>
              {account.name}{account.mask ? ` ••${account.mask}` : ''}
              <span className="bank-import-muted"> {account.rowCount} imported transaction{account.rowCount === 1 ? '' : 's'}</span>
            </span>
            <span className="bank-account-controls">
              <button
                type="button"
                className="bank-import-link"
                onClick={() => setImporting(methodOf(account.paymentMethodId))}
                disabled={importing !== null || !methodOf(account.paymentMethodId)}
              >
                Import file
              </button>
            </span>
          </li>
        ))}
        {newChoices.length > 0 && (
          <li className="bank-account">
            <select
              className="bank-account-mapping"
              value={chosen ? chosenId : ''}
              onChange={(event) => setChosenId(event.target.value)}
              aria-label="Card to import a bank file into"
            >
              <option value="">Choose a card…</option>
              {newChoices.map(method => (
                <option key={method.id} value={method.id}>{method.display_name}</option>
              ))}
            </select>
            <button
              type="button"
              className="bank-import-secondary"
              disabled={!chosen || importing !== null}
              onClick={() => setImporting(chosen)}
            >
              Import file
            </button>
          </li>
        )}
        {importing && (
          <li className="bank-account-import">
            <BankFileImport
              paymentMethod={importing}
              onClose={() => setImporting(null)}
              onImported={(text) => {
                setImporting(null);
                setChosenId('');
                onImported(text);
              }}
            />
          </li>
        )}
      </ul>
    </section>
  );
};

export default FileImports;
