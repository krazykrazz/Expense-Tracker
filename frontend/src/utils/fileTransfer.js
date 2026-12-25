/**
 * File uploads and downloads that carry the sign-in token. A plain XMLHttpRequest, link, iframe or page navigation to
 * /api doesn't, so it answers 401 "Authentication required" as soon as a password is set.
 */
import { authAwareFetch } from './fetchProvider';

const UPLOAD_TIMEOUT_MS = 60000;

/** A fetch-compatible transport that reports upload progress, which fetch itself can't. */
const xhrTransport =
  (onProgress) =>
  (url, { method, headers = {}, body, credentials }) =>
    new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      });
      xhr.onload = () => resolve(new Response(xhr.responseText || null, { status: xhr.status }));
      xhr.onerror = () => reject(new Error('Network error during upload'));
      xhr.ontimeout = () => reject(new Error('Upload timed out'));

      xhr.open(method, url);
      Object.entries(headers).forEach(([name, value]) => xhr.setRequestHeader(name, value));
      xhr.withCredentials = credentials === 'include';
      xhr.timeout = UPLOAD_TIMEOUT_MS;
      xhr.send(body);
    });

async function assertOk(response, action) {
  if (response.ok) return;
  const body = await response.json().catch(() => ({}));
  throw new Error(body.error || `${action} failed (${response.status})`);
}

/**
 * POST a form with a file and report progress.
 * @param {string} url
 * @param {FormData} formData
 * @param {{onProgress: (percent: number) => void, headers?: Object}} options
 * @returns {Promise<Object>} The JSON response
 */
export async function uploadWithProgress(url, formData, { onProgress, headers = {} }) {
  const response = await authAwareFetch(url, {
    method: 'POST',
    headers,
    body: formData,
    transport: xhrTransport(onProgress),
  });
  await assertOk(response, 'Upload');
  return response.json().catch(() => {
    throw new Error('Invalid server response');
  });
}

/**
 * Download a file into memory.
 * @param {string} url
 * @returns {Promise<{blob: Blob, filename: (string|null)}>} filename as the server named it
 */
export async function fetchFile(url) {
  const response = await authAwareFetch(url);
  await assertOk(response, 'Download');
  const [, filename = null] =
    /filename="?([^";]+)"?/.exec(response.headers.get('content-disposition') || '') || [];
  return { blob: await response.blob(), filename };
}

/** Save a file through the browser's download dialog. */
export function saveFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // The browser reads the URL after click() returns
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
