/**
 * QueryClient wrappers for tests of anything that reads server state: a fresh cache for each render, and no retries so
 * a mocked failure shows at once. Import `render` / `renderHook` from here instead of Testing Library.
 */
import React from 'react';
import { render as baseRender, renderHook as baseRenderHook } from '@testing-library/react';
import { QueryProvider } from '../queries/QueryProvider';
import { createQueryClient } from '../queries/queryClient';
import { announceSyncChange } from '../queries/announceSyncChange';

let latestClient;

export const createTestQueryClient = () => createQueryClient({ retry: false });

export const createQueryWrapper = (client = createTestQueryClient()) =>
  ({ children }) => <QueryProvider client={client}>{children}</QueryProvider>;

const withQuery = ({ wrapper: Inner, client = createTestQueryClient(), ...options } = {}) => {
  latestClient = client;
  const Query = createQueryWrapper(latestClient);
  const wrapper = Inner
    ? ({ children }) => <Query><Inner>{children}</Inner></Query>
    : Query;
  return { ...options, wrapper };
};

/** Testing Library's render / renderHook. Pass `client` to share a cache, for example with connectDataSync. */
export const render = (ui, options) => baseRender(ui, withQuery(options));

export const renderHook = (hook, options) => baseRenderHook(hook, withQuery(options));

/** What useDataSync does when another tab changes data, for the latest render / renderHook. */
export const announceSync = (entityType) => announceSyncChange(latestClient, entityType);
