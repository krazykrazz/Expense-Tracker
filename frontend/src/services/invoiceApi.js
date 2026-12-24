/**
 * Invoice API Service
 * Handles API calls related to invoice management for medical expenses
 * Supports multiple invoices per expense with optional person linking
 */

import { API_ENDPOINTS } from '../config.js';
import { createLogger } from '../utils/logger';
import { apiGet, apiDelete, apiPatch, ApiError } from '../utils/apiClient';
import { apiGetWithRetry } from '../utils/fetchWithRetry';
import { TAB_ID } from '../utils/tabId';
import { getFetchFn } from '../utils/fetchProvider';
import { uploadWithProgress } from '../utils/fileTransfer';

const logger = createLogger('InvoiceApi');

/**
 * Get invoice metadata for an expense (backward compatible - returns first invoice)
 * @param {number} expenseId - Expense ID
 * @returns {Promise<Object|null>} Invoice metadata or null if not found
 */
export const getInvoiceMetadata = async (expenseId) => {
  try {
    const data = await apiGetWithRetry(
      apiGet,
      API_ENDPOINTS.INVOICE_METADATA(expenseId),
      'fetch invoice metadata'
    );
    return data.invoice;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return null; // No invoice found
    }
    logger.error('Failed to fetch invoice metadata:', error);
    throw new Error(`Unable to load invoice information: ${error.message}`);
  }
};

/**
 * Get all invoices for an expense
 * @param {number} expenseId - Expense ID
 * @returns {Promise<Array>} Array of invoice metadata with person info
 */
export const getInvoicesForExpense = async (expenseId) => {
  try {
    const data = await apiGetWithRetry(
      apiGet,
      API_ENDPOINTS.INVOICES_FOR_EXPENSE(expenseId),
      'fetch invoices'
    );
    return data.invoices || [];
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) {
      return []; // No invoices found
    }
    logger.error('Failed to fetch invoices for expense:', error);
    throw new Error(`Unable to load invoices: ${error.message}`);
  }
};

/**
 * Delete all invoices for an expense (backward compatible)
 * @param {number} expenseId - Expense ID
 * @returns {Promise<Object>} Success response
 */
export const deleteInvoice = async (expenseId) => {
  try {
    return await apiDelete(API_ENDPOINTS.INVOICE_DELETE_ALL(expenseId), 'delete invoice');
  } catch (error) {
    logger.error('Failed to delete invoice:', error);
    throw new Error(`Unable to delete invoice: ${error.message}`);
  }
};

/**
 * Delete a specific invoice by ID
 * @param {number} invoiceId - Invoice ID
 * @returns {Promise<Object>} Success response
 */
export const deleteInvoiceById = async (invoiceId) => {
  try {
    return await apiDelete(API_ENDPOINTS.INVOICE_BY_ID(invoiceId), 'delete invoice');
  } catch (error) {
    logger.error('Failed to delete invoice by ID:', error);
    throw new Error(`Unable to delete invoice: ${error.message}`);
  }
};

/**
 * Update person association for an invoice
 * @param {number} invoiceId - Invoice ID
 * @param {number|null} personId - Person ID to link, or null to unlink
 * @returns {Promise<Object>} Updated invoice data
 */
export const updateInvoicePersonLink = async (invoiceId, personId) => {
  try {
    return await apiPatch(
      API_ENDPOINTS.INVOICE_BY_ID(invoiceId),
      { personId },
      'update invoice person link'
    );
  } catch (error) {
    logger.error('Failed to update invoice person link:', error);
    throw new Error(`Unable to update invoice: ${error.message}`);
  }
};

/**
 * Upload invoice for an expense with progress tracking
 * @param {number} expenseId - Expense ID
 * @param {File} file - Invoice file to upload
 * @param {Object} options - Upload options
 * @param {number|null} options.personId - Optional person ID to link invoice to
 * @param {Function} options.onProgress - Progress callback (optional)
 * @returns {Promise<Object>} Upload response with invoice data
 */
// Not through apiClient, which only sends JSON
export const uploadInvoice = async (expenseId, file, options = {}) => {
  const { personId = null, onProgress = null } = options;

  try {
    const formData = new FormData();
    formData.append('invoice', file);
    formData.append('expenseId', expenseId.toString());

    // Add personId if provided
    if (personId !== null && personId !== undefined) {
      formData.append('personId', personId.toString());
    }

    if (typeof onProgress === 'function') {
      return await uploadWithProgress(API_ENDPOINTS.INVOICE_UPLOAD, formData, { onProgress });
    }

    // Fallback to regular fetch for simpler uploads
    const fn = getFetchFn();
    const response = await fn(API_ENDPOINTS.INVOICE_UPLOAD, {
      method: 'POST',
      headers: {
        'X-Tab-ID': TAB_ID,
      },
      body: formData,
    });

    if (!response.ok) {
      const errorData = await response.json().catch(() => ({}));
      throw new Error(errorData.error || `Invoice upload failed (${response.status})`);
    }

    return await response.json();
  } catch (error) {
    logger.error('Failed to upload invoice:', error);
    throw new Error(`Unable to upload invoice: ${error.message}`);
  }
};

/**
 * Get URL for viewing a specific invoice file
 * @param {number} expenseId - Expense ID
 * @param {number} invoiceId - Invoice ID
 * @returns {string} URL to fetch the invoice file
 */
export const getInvoiceFileUrl = (expenseId, invoiceId) => {
  return API_ENDPOINTS.INVOICE_FILE(expenseId, invoiceId);
};

/**
 * Get URL for viewing the first invoice file (backward compatible)
 * @param {number} expenseId - Expense ID
 * @returns {string} URL to fetch the invoice file
 */
export const getInvoiceUrl = (expenseId) => {
  return `${API_ENDPOINTS.INVOICES_FOR_EXPENSE(expenseId)}/file`;
};
