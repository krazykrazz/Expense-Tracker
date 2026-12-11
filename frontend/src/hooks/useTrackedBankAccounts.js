import { useBankLinks } from './useBankLinks';
import { listTrackedBankAccounts } from '../utils/bankAccountLink';

/**
 * The deposit accounts (savings) set to show their balance in Bank Import → Connections, with no payment method.
 * Empty without Plaid, like useBankAccountLinks.
 *
 * @returns {Array<{accountId: number, institutionName: string, accountName: string, mask: (string|null),
 *   accountType: (string|null), currentBalance: (number|null), availableBalance: (number|null),
 *   balanceCurrency: (string|null), balanceAsOf: (string|null), bankStatus: string, bankUpdatedAt: (string|null)}>}
 */
export function useTrackedBankAccounts() {
  return useBankLinks('showBalance', listTrackedBankAccounts);
}

export default useTrackedBankAccounts;
