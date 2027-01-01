/** Sync types whose changes can alter a figure in the Analytics Hub. */
export const ANALYTICS_SYNC_TYPES = ['expense', 'fixed_expense', 'income', 'budget', 'payment_method', 'people'];

/** Activity Insights describes the whole activity log, so every data change counts. */
export const ACTIVITY_SYNC_TYPES = [...ANALYTICS_SYNC_TYPES, 'loan', 'investment', 'credit_card', 'invoice', 'plaid'];
