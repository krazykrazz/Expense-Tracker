import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { setFetchFn, getNativeFetch } from './fetchProvider';
import { createAuthFetch } from './authFetch';
import { uploadWithProgress, fetchFile } from './fileTransfer';

/** Answers each upload with the next entry of `replies` and records what was sent. */
let replies;
let sent;
class FakeXhr {
  headers = {};
  upload = {
    addEventListener: (type, listener) => {
      this.onProgress = listener;
    },
  };
  open(method, url) {
    Object.assign(this, { method, url });
  }
  setRequestHeader(name, value) {
    this.headers[name] = value;
  }
  send(body) {
    this.body = body;
    sent.push(this);
    const reply = replies.shift();
    queueMicrotask(() => {
      this.onProgress({ lengthComputable: true, loaded: 1, total: 2 });
      if (reply === 'network error') return this.onerror();
      this.status = reply.status;
      this.responseText = JSON.stringify(reply.body);
      this.onload();
    });
  }
}

const upload = (onProgress = () => {}) =>
  uploadWithProgress('/api/invoices/upload', new FormData(), { onProgress });

describe('fileTransfer', () => {
  beforeEach(() => {
    sent = [];
    vi.stubGlobal('XMLHttpRequest', FakeXhr);
  });
  afterEach(() => {
    setFetchFn(getNativeFetch());
    vi.unstubAllGlobals();
  });

  describe('uploadWithProgress with a password set', () => {
    let token;
    const refresh = vi.fn(async () => {
      token = 'new-token';
      return true;
    });
    beforeEach(() => {
      token = 'old-token';
      refresh.mockClear();
      setFetchFn(createAuthFetch(() => token, refresh, vi.fn()));
    });

    it('sends the sign-in token and reports progress', async () => {
      replies = [{ status: 201, body: { success: true } }];
      const onProgress = vi.fn();

      await expect(upload(onProgress)).resolves.toEqual({ success: true });

      expect(sent[0]).toMatchObject({ method: 'POST', url: '/api/invoices/upload' });
      expect(sent[0].headers.Authorization).toBe('Bearer old-token');
      expect(onProgress).toHaveBeenCalledWith(50);
    });

    it('refreshes an expired token and uploads again', async () => {
      replies = [
        { status: 401, body: { code: 'TOKEN_EXPIRED' } },
        { status: 201, body: { success: true } },
      ];

      await expect(upload()).resolves.toEqual({ success: true });

      expect(refresh).toHaveBeenCalledTimes(1);
      expect(sent[1].headers.Authorization).toBe('Bearer new-token');
      expect(sent[1].body).toBe(sent[0].body);
    });

    it("passes on the server's reason when sign-in is refused", async () => {
      replies = [{ status: 401, body: { error: 'Authentication required', code: 'AUTH_REQUIRED' } }];

      await expect(upload()).rejects.toThrow('Authentication required');
    });
  });

  describe('uploadWithProgress without a password', () => {
    it('sends no token, and still reports progress', async () => {
      replies = [{ status: 201, body: { success: true } }];
      const onProgress = vi.fn();

      await upload(onProgress);

      expect(sent[0].headers).not.toHaveProperty('Authorization');
      expect(onProgress).toHaveBeenCalledWith(50);
    });

    it('rejects with the reason the server gives, or that the network failed', async () => {
      replies = [{ status: 400, body: { error: 'File too large' } }, 'network error'];

      await expect(upload()).rejects.toThrow('File too large');
      await expect(upload()).rejects.toThrow('Network error during upload');
    });
  });

  describe('fetchFile', () => {
    it('returns the content and the name the server gave it', async () => {
      setFetchFn(
        async () =>
          new Response('data', {
            headers: { 'content-disposition': 'attachment; filename="backup.tar.gz"' },
          })
      );

      const { blob, filename } = await fetchFile('/api/backup');

      expect(await blob.text()).toBe('data');
      expect(filename).toBe('backup.tar.gz');
    });

    it('rejects with the reason the server gives', async () => {
      setFetchFn(
        async () => new Response(JSON.stringify({ error: 'PDF file not found' }), { status: 404 })
      );

      await expect(fetchFile('/api/x')).rejects.toThrow('PDF file not found');
    });
  });
});
