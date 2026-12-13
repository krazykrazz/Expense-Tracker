import { useRef, useState } from 'react';
import { toCents } from '../utils/money';

/**
 * State of the parts of a split receipt: one row per category, each with an amount and an optional note. At least
 * two rows are kept. The split is complete when the parts add up to the total to the cent.
 * @param {string} firstType category of the first row (the others start as Other)
 * @param {string|number} total what the parts must add up to (dollars)
 */
export default function useSplitParts(firstType, total) {
  const nextKey = useRef(2);
  const [parts, setParts] = useState([
    { key: 0, type: firstType, amount: '', notes: '' },
    { key: 1, type: 'Other', amount: '', notes: '' }
  ]);

  const totalCents = toCents(total);
  const leftCents = totalCents - parts.reduce((sum, part) => sum + toCents(part.amount), 0);
  const isComplete = totalCents > 0 && leftCents === 0 && parts.every(part => part.type && toCents(part.amount) > 0);

  const updatePart = (key, field, value) => setParts(prev => prev.map(part => (part.key === key ? { ...part, [field]: value } : part)));
  const addPart = () => {
    const key = nextKey.current++;
    setParts(prev => [...prev, { key, type: 'Other', amount: '', notes: '' }]);
  };
  const removePart = (key) => setParts(prev => prev.filter(part => part.key !== key));

  return { parts, totalCents, leftCents, isComplete, updatePart, addPart, removePart };
}

/** The parts as the API takes them. */
export const splitPartsPayload = (parts) =>
  parts.map(({ type, amount, notes }) => ({ type, amount: parseFloat(amount), notes: notes.trim() }));
