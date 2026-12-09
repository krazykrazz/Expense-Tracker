/**
 * Investment contributions (spec 3.3): money put into an investment, entered by hand or recorded from a bank
 * transfer in the Import Inbox.
 */

import { API_ENDPOINTS } from '../config.js';
import { apiGet, apiPost, apiDelete, logApiError } from '../utils/apiClient.js';

const call = async (what, fn) => {
  try {
    return await fn();
  } catch (error) {
    logApiError(what, error);
    throw error;
  }
};

/**
 * @returns {Promise<{contributions: Array<{id: number, investmentId: number, date: string, amount: number,
 *   notes: (string|null), bank: (object|null)}>, totals: {year: number, thisYear: number, allTime: number}}>}
 */
export const getContributions = (investmentId) =>
  call('fetching contributions', () => apiGet(`${API_ENDPOINTS.INVESTMENT_CONTRIBUTIONS}/${investmentId}`, 'fetch contributions'));

/** @param {{investment_id: number, date: string, amount: (number|string), notes?: string}} data */
export const createContribution = (data) =>
  call('adding contribution', () => apiPost(API_ENDPOINTS.INVESTMENT_CONTRIBUTIONS, data, 'add contribution'));

/** One recorded from a bank transfer sends that transfer back to the Import Inbox. */
export const deleteContribution = (id) =>
  call('deleting contribution', () => apiDelete(`${API_ENDPOINTS.INVESTMENT_CONTRIBUTIONS}/${id}`, 'delete contribution'));
