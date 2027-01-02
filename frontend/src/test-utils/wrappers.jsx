/**
 * Reusable context provider wrapper builders for testing.
 * Reduces boilerplate when rendering hooks/components that need context.
 */
import React, { useContext, useState } from 'react';
import { ModalProvider } from '../contexts/ModalContext';
import FilterContext, { FilterProvider } from '../contexts/FilterContext';
import { ExpenseProvider } from '../contexts/ExpenseContext';
import { SharedDataProvider } from '../contexts/SharedDataContext';
import { queryKeys } from '../queries/keys';
import { createQueryWrapper, createTestQueryClient } from './queryWrapper';

/** FilterProvider with the named payment methods already loaded, for it to validate against. */
const FilterLayer = ({ paymentMethods = [], children }) => {
  const [Query] = useState(() => {
    const client = createTestQueryClient();
    client.setQueryData(queryKeys.paymentMethods.list(), paymentMethods.map((name, index) => ({ id: index + 1, display_name: name })));
    return createQueryWrapper(client);
  });
  return <Query><FilterProvider>{children}</FilterProvider></Query>;
};

/** SharedDataProvider on its own, for a given month. */
export const SharedDataForMonth = ({ selectedYear, selectedMonth, children }) => {
  const filters = useContext(FilterContext);
  return (
    <FilterContext.Provider value={{ ...filters, selectedYear, selectedMonth }}>
      <SharedDataProvider>{children}</SharedDataProvider>
    </FilterContext.Provider>
  );
};
// ── Provider Registry ──

const PROVIDERS = {
  modal: ModalProvider,
  filter: FilterLayer,
  expense: ExpenseProvider,
  sharedData: SharedDataForMonth,
};

// ── Basic Wrappers ──

export const createModalWrapper = (props = {}) =>
  ({ children }) => <ModalProvider {...props}>{children}</ModalProvider>;

export const createFilterWrapper = (props = {}) =>
  ({ children }) => <FilterLayer {...props}>{children}</FilterLayer>;

export const createExpenseWrapper = (props = {}) =>
  ({ children }) => <ExpenseProvider {...props}>{children}</ExpenseProvider>;

export const createSharedDataWrapper = (props = {}) =>
  ({ children }) => <SharedDataForMonth {...props}>{children}</SharedDataForMonth>;

// ── Composite Wrappers ──

export const createFullContextWrapper = (props = {}) =>
  ({ children }) => (
    <FilterLayer {...(props.filter || {})}>
      <SharedDataProvider>
        <ExpenseProvider {...(props.expense || {})}>
          <ModalProvider {...(props.modal || {})}>
            {children}
          </ModalProvider>
        </ExpenseProvider>
      </SharedDataProvider>
    </FilterLayer>
  );

export const createMinimalWrapper = (contexts = []) => {
  if (contexts.length === 0) {
    throw new Error('createMinimalWrapper requires at least one context');
  }

  return ({ children }) => {
    let element = children;
    // Wrap inside-out so first context in array is outermost
    for (let i = contexts.length - 1; i >= 0; i--) {
      const ctx = contexts[i];
      const name = typeof ctx === 'string' ? ctx : ctx.name;
      const props = typeof ctx === 'string' ? {} : (ctx.props || {});
      const Provider = PROVIDERS[name];
      element = <Provider {...props}>{element}</Provider>;
    }
    return element;
  };
};

// ── Fluent Wrapper Builder ──

export const wrapperBuilder = () => {
  const layers = [];

  const builder = {
    withModal(props = {}) {
      layers.push({ name: 'modal', props });
      return builder;
    },
    withFilter(props = {}) {
      layers.push({ name: 'filter', props });
      return builder;
    },
    withExpense(props = {}) {
      layers.push({ name: 'expense', props });
      return builder;
    },
    withSharedData(props = {}) {
      layers.push({ name: 'sharedData', props });
      return builder;
    },
    build() {
      if (layers.length === 0) {
        throw new Error('wrapperBuilder: add at least one context before calling build()');
      }
      return createMinimalWrapper(layers);
    }
  };

  return builder;
};
