import { useState } from 'react';
import ExpenseForm from './ExpenseForm';
import SplitExpenseForm from './SplitExpenseForm';

/**
 * The Add Expense dialog's content: the single-expense form, or the split form once the user chooses to split a
 * receipt across categories. What was already typed carries over to the split form.
 */
const NewExpense = ({ onExpenseAdded, onExpensesAdded, people }) => {
  const [splitStart, setSplitStart] = useState(null);

  if (splitStart) {
    return <SplitExpenseForm initial={splitStart} onBack={() => setSplitStart(null)} onExpensesAdded={onExpensesAdded} />;
  }
  return <ExpenseForm onExpenseAdded={onExpenseAdded} people={people} onSplit={setSplitStart} />;
};

export default NewExpense;
