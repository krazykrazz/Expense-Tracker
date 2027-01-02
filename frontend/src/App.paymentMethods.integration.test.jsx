import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('./utils/fetchProvider', () => ({
  getFetchFn: () => (...args) => globalThis.fetch(...args),
  authAwareFetch: (...args) => globalThis.fetch(...args),
  getNativeFetch: () => globalThis.fetch,
  setFetchFn: vi.fn(),
}));

import { render, screen, waitFor, within, act, fireEvent } from '@testing-library/react';
import App from './App';

const CASH = { id: 1, type: 'cash', display_name: 'Cash', is_active: 1, expense_count: 4, total_expense_count: 4 };
const CARD = {
  id: 2, type: 'credit_card', display_name: 'Maple Card', full_name: 'Maple Rewards Card', is_active: 1,
  credit_limit: 2000, current_balance: 120, payment_due_day: 21, billing_cycle_day: 28, expense_count: 3, total_expense_count: 3
};
const OLD_DEBIT = { id: 3, type: 'debit', display_name: 'Old Debit', is_active: 0, expense_count: 0, total_expense_count: 9 };

/** A server that keeps its payment methods between requests, as the screens here read them from several endpoints. */
function createServer() {
  const server = { methods: [CASH, CARD, OLD_DEBIT], passwordRequired: false, loggedIn: false, failMethods: false, requests: [], expenses: [] };

  const respond = (body, status = 200) => ({ ok: status < 400, status, headers: new Headers(), json: async () => body, text: async () => JSON.stringify(body) });

  const paymentMethods = (path, options) => {
    if (server.passwordRequired && !server.loggedIn) return respond({ error: 'Authentication required' }, 401);
    if (server.failMethods) return respond({ error: 'Invalid request' }, 400);
    const id = Number(path.match(/payment-methods\/(\d+)/)?.[1]);
    const method = server.methods.find((m) => m.id === id);
    if (options.method === 'PUT' || options.method === 'PATCH') {
      const { isActive, ...changes } = JSON.parse(options.body);
      const updated = { ...method, ...changes, ...(isActive === undefined ? {} : { is_active: isActive ? 1 : 0 }) };
      server.methods = server.methods.map((m) => (m.id === id ? updated : m));
      return respond({ paymentMethod: updated });
    }
    if (path.endsWith('/active')) return respond({ paymentMethods: server.methods.filter((m) => m.is_active) });
    if (path.endsWith('/display-names')) return respond({ displayNames: server.methods.map(({ id: methodId, display_name }) => ({ id: methodId, display_name })) });
    if (id && /\/\d+$/.test(path)) return respond({ paymentMethod: method });
    return respond({ paymentMethods: server.methods });
  };

  globalThis.fetch = vi.fn(async (url, options = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '').split('?')[0];
    server.requests.push(`${options.method ?? 'GET'} ${path}`);
    if (/^\/api\/payment-methods(\/active|\/display-names|\/\d+|\/\d+\/active)?$/.test(path)) return paymentMethods(path, options);
    if (path === '/api/auth/status') return respond({ passwordRequired: server.passwordRequired });
    if (path === '/api/auth/refresh') return respond({ error: 'No session' }, 401);
    if (path === '/api/auth/login') { server.loggedIn = true; return respond({ accessToken: 'test-token' }); }
    if (path === '/api/auth/logout') { server.loggedIn = false; return respond({}); }
    if (path === '/api/expenses') return respond(server.expenses);
    if (path === '/api/categories') return respond({ categories: ['Groceries', 'Gas'] });
    if (path === '/api/version') return respond({ version: '1.0.0' });
    if (path === '/api/loans/current-debt-total') return respond({ totalOutstandingDebt: 0 });
    return respond([]);
  });
  return server;
}

const LIST = 'GET /api/payment-methods';
const ACTIVE = 'GET /api/payment-methods/active';
const count = (server, request) => server.requests.filter((r) => r === request).length;
const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 100)));

const filterOptions = () => within(screen.getByLabelText('Filter by payment method')).getAllByRole('option').map((o) => o.textContent);

/** A change made in another browser tab; useDataSync waits 500ms for a burst of the same type to end. */
const changeElsewhere = (entityType) => act(async () => {
  const stream = globalThis.EventSource.instances.at(-1);
  stream.onmessage({ data: JSON.stringify({ entityType, tabId: 'another-tab' }) });
  await new Promise((resolve) => setTimeout(resolve, 600));
});

const openFinancial = async () => {
  fireEvent.click(screen.getByRole('button', { name: /Financial/ }));
  fireEvent.click(await screen.findByRole('tab', { name: /Payment Methods/ }, { timeout: 5000 }));
  return screen.findByTestId('payment-methods-section');
};

describe('Payment methods across the app', () => {
  let server;

  beforeEach(() => {
    localStorage.clear();
    server = createServer();
  });

  const startApp = async () => {
    render(<App />);
    await screen.findByLabelText('Filter by payment method');
    await waitFor(() => expect(filterOptions()).toContain('Maple Card'));
    await settle();
  };

  it('offers active and inactive methods in the filter', async () => {
    await startApp();

    expect(filterOptions().slice(1)).toEqual(['Cash', 'Maple Card', 'Old Debit']);
    expect(count(server, LIST)).toBe(1);
  });

  it('leaves the filter without methods when they cannot be loaded, and the rest of the page working', async () => {
    server.failMethods = true;
    render(<App />);
    await screen.findByLabelText('Filter by payment method');
    await settle();

    expect(filterOptions()).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Add new expense' })).toBeEnabled();
  });

  it('requests the methods once more when another tab changes them', async () => {
    await startApp();
    const before = count(server, LIST);

    server.methods = [{ ...CASH, display_name: 'Petty cash' }, CARD, OLD_DEBIT];
    await changeElsewhere('payment_method');

    expect(count(server, LIST) - before).toBe(1);
    expect(filterOptions()).toContain('Petty cash');
  });

  describe('with expenses in the list', () => {
    const today = new Date().toLocaleDateString('en-CA');
    const expense = (id, place, method) => ({
      id, place, date: today, amount: 10, type: 'Groceries', week: 1, method: method.display_name, payment_method_id: method.id
    });
    const shownPlaces = () => ['Corner shop', 'Garden centre'].filter((place) => screen.queryByText(place));

    beforeEach(() => {
      server.expenses = [expense(1, 'Corner shop', CASH), expense(2, 'Garden centre', CARD)];
    });

    /** The server renames the method on its expenses too, without an expense event. */
    const renameCashElsewhere = async () => {
      server.methods = [{ ...CASH, display_name: 'Petty cash' }, CARD, OLD_DEBIT];
      await changeElsewhere('payment_method');
    };

    it('filters by a method renamed in another tab', async () => {
      await startApp();
      await renameCashElsewhere();

      fireEvent.change(screen.getByLabelText('Filter by payment method'), { target: { value: 'Petty cash' } });
      await settle();

      expect(screen.getByLabelText('Filter by payment method')).toHaveValue('Petty cash');
      expect(shownPlaces()).toEqual(['Corner shop']);
    });

    it('keeps filtering by a method that is renamed while selected', async () => {
      await startApp();
      fireEvent.change(screen.getByLabelText('Filter by payment method'), { target: { value: 'Cash' } });
      await settle();
      await renameCashElsewhere();

      expect(screen.getByLabelText('Filter by payment method')).toHaveValue('Petty cash');
      expect(shownPlaces()).toEqual(['Corner shop']);
    });

    it('keeps the list\'s own filter on a method that is renamed while selected', async () => {
      const { container } = render(<App />);
      await screen.findByText('Corner shop');
      const filter = await waitFor(() => {
        const select = container.querySelector('.smart-method-filter');
        expect(within(select).getByRole('option', { name: /Cash$/ })).toBeInTheDocument();
        return select;
      });
      fireEvent.change(filter, { target: { value: within(filter).getByRole('option', { name: /Cash$/ }).value } });
      await renameCashElsewhere();

      expect(filter.selectedOptions[0]).toHaveTextContent('Petty cash');
      expect(shownPlaces()).toEqual(['Corner shop']);
    });

    it('still shows a filter on a type whose only method is renamed to the name of the type', async () => {
      server.methods = [{ ...CASH, display_name: 'Petty cash' }, CARD, OLD_DEBIT];
      const { container } = render(<App />);
      await screen.findByText('Corner shop');
      const filter = container.querySelector('.smart-method-filter');
      await waitFor(() => expect(filter.querySelector('option[value="type:cash"]')).toBeInTheDocument());
      fireEvent.change(filter, { target: { value: 'type:cash' } });
      server.methods = [CASH, CARD, OLD_DEBIT];
      await changeElsewhere('payment_method');

      expect(filter).toHaveValue('type:cash');
      expect(shownPlaces()).toEqual(['Corner shop']);
    });
  });

  it('keeps the selected filter when another tab changes the methods', async () => {
    await startApp();
    fireEvent.change(screen.getByLabelText('Filter by payment method'), { target: { value: 'Maple Card' } });

    server.methods = [CASH, { ...CARD, current_balance: 300 }, OLD_DEBIT];
    await changeElsewhere('payment_method');

    expect(screen.getByLabelText('Filter by payment method')).toHaveValue('Maple Card');
  });

  it('keeps what was typed and selected in the expense form when another tab changes the methods', async () => {
    await startApp();
    fireEvent.click(screen.getByRole('button', { name: 'Add new expense' }));
    const method = await screen.findByLabelText(/^Payment Method/);
    await waitFor(() => expect(method).toHaveValue('1'));
    fireEvent.change(screen.getByLabelText(/^Place/), { target: { value: 'Corner shop' } });
    fireEvent.change(method, { target: { value: '2' } });

    server.methods = [{ ...CASH, display_name: 'Petty cash' }, CARD, OLD_DEBIT];
    await changeElsewhere('payment_method');

    expect(screen.getByLabelText(/^Payment Method/)).toHaveValue('2');
    expect(screen.getByLabelText(/^Place/)).toHaveValue('Corner shop');
    expect(count(server, ACTIVE)).toBe(2);
  });

  it('updates the Financial screen and the filter after a method is renamed there', async () => {
    await startApp();
    const section = await openFinancial();
    await settle();
    fireEvent.click(within(section).getByTitle(/Cash/));
    const name = await screen.findByLabelText(/Display Name/);
    await settle();
    const before = count(server, LIST);

    fireEvent.change(name, { target: { value: 'Petty cash' } });
    fireEvent.click(screen.getByRole('button', { name: /Update|Save/ }));

    expect(await screen.findByTestId('payment-methods-section')).toHaveTextContent('Petty cash');
    await settle();
    expect(filterOptions()).toContain('Petty cash');
    expect(count(server, LIST) - before).toBe(1);
  });

  describe('card balances on the open Financial screen', () => {
    const openOverview = async () => {
      fireEvent.click(screen.getByRole('button', { name: /Financial/ }));
      await screen.findByText('$120.00', undefined, { timeout: 5000 });
      await settle();
    };

    it('follow a card change made in another tab', async () => {
      await startApp();
      await openOverview();
      const before = count(server, LIST);

      server.methods = [CASH, { ...CARD, current_balance: 300 }, OLD_DEBIT];
      await changeElsewhere('credit_card');

      expect(await screen.findByText('$300.00')).toBeInTheDocument();
      expect(count(server, LIST) - before).toBe(1);
    });

    it('follow an expense added in another tab', async () => {
      await startApp();
      await openOverview();
      const before = count(server, LIST);

      server.methods = [CASH, { ...CARD, current_balance: 300 }, OLD_DEBIT];
      await changeElsewhere('expense');

      expect(await screen.findByText('$300.00')).toBeInTheDocument();
      expect(count(server, LIST) - before).toBe(1);
    });

    it('are current when the screen is opened again', async () => {
      await startApp();
      await openOverview();
      fireEvent.click(screen.getByRole('button', { name: 'Close' }));
      server.methods = [CASH, { ...CARD, current_balance: 300 }, OLD_DEBIT];

      fireEvent.click(screen.getByRole('button', { name: /Financial/ }));

      expect(await screen.findByText('$300.00')).toBeInTheDocument();
    });
  });

  describe('behind a password', () => {
    beforeEach(() => { server.passwordRequired = true; });

    const logIn = async () => {
      fireEvent.change(await screen.findByLabelText('Password'), { target: { value: 'made-up-password' } });
      fireEvent.click(screen.getByRole('button', { name: 'Log in' }));
      await screen.findByLabelText('Filter by payment method');
      await settle();
    };

    it('waits for the login before asking for the methods', async () => {
      render(<App />);
      await screen.findByLabelText('Password');
      await settle();

      expect(count(server, LIST)).toBe(0);
    });

    it('shows the methods of the household that logs in next', async () => {
      render(<App />);
      await logIn();
      expect(filterOptions().slice(1)).toEqual(['Cash', 'Maple Card', 'Old Debit']);

      fireEvent.click(screen.getByRole('button', { name: 'User menu' }));
      fireEvent.click(screen.getByRole('menuitem', { name: 'Logout' }));
      await screen.findByLabelText('Password');
      server.methods = [CASH];
      const before = count(server, LIST);
      await logIn();

      expect(filterOptions().slice(1)).toEqual(['Cash']);
      expect(count(server, LIST) - before).toBe(1);
    });
  });
});