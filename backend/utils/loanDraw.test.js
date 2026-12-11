const { withIncreases, suggestEntry } = require('./loanDraw');

// Poplar HELOC, production 2026-12-11: the typed balances and the two lender deposits that explain the jumps
const entry = (id, year, month, balance, drawn = 0) => ({ id, year, month, balance, drawn });
const HELOC = [
  entry(1, 2026, 9, 4300),
  entry(2, 2026, 10, 4575),
  entry(3, 2026, 11, 8575),
  entry(4, 2026, 12, 9225)
];

describe('withIncreases', () => {
  test('each entry carries its increase over the one before it, and what linked deposits leave unexplained', () => {
    const [dec, nov, oct, sep] = withIncreases([...HELOC].reverse().map(e => (e.id === 3 ? { ...e, drawn: 4000 } : e)));

    expect(sep).toMatchObject({ increase: null, remaining: null });
    expect(oct).toMatchObject({ increase: 275, remaining: 275 });
    expect(nov).toMatchObject({ increase: 4000, remaining: 0 });
    expect(dec).toMatchObject({ increase: 650, remaining: 650 });
  });

  test('keeps the order it was given and works in cents (no float drift)', () => {
    const result = withIncreases([entry(2, 2026, 11, 100.3), entry(1, 2026, 10, 100.1)]);

    expect(result.map(e => e.id)).toEqual([2, 1]);
    expect(result[0].increase).toBe(0.2);
  });
});

describe('suggestEntry', () => {
  const entries = withIncreases(HELOC);

  test('the Oct 6 $4,000 draw is the November entry (its increase equals the draw), not October', () => {
    expect(suggestEntry(entries, { date: '2026-10-06', amount: 4000 })).toEqual({ entryId: 3, reason: 'exact' });
  });

  test('the Nov 20 $650 draw is December once November is already explained by the first draw', () => {
    const linked = withIncreases(HELOC.map(e => (e.id === 3 ? { ...e, drawn: 4000 } : e)));

    expect(suggestEntry(linked, { date: '2026-11-20', amount: 650 })).toEqual({ entryId: 4, reason: 'exact' });
  });

  test('a draw smaller than an entry\'s unexplained increase fits it with room; one that fits nowhere gets the next entry', () => {
    expect(suggestEntry(entries, { date: '2026-10-06', amount: 1000 })).toEqual({ entryId: 3, reason: 'room' });
    expect(suggestEntry(entries, { date: '2026-10-06', amount: 9999 })).toEqual({ entryId: 3, reason: 'next' });
  });

  test('entries before the deposit\'s month, or more than two months after it, are never suggested', () => {
    expect(suggestEntry(entries, { date: '2026-12-05', amount: 650 })).toEqual({ entryId: 4, reason: 'exact' });
    expect(suggestEntry(entries, { date: '2026-12-20', amount: 100 })).toEqual({ entryId: 4, reason: 'room' });
    expect(suggestEntry(entries, { date: '2027-03-01', amount: 100 })).toBeNull();
    expect(suggestEntry([], { date: '2026-10-06', amount: 100 })).toBeNull();
  });

  test('the first entry of a loan has no earlier entry to compare with, so it is only a "next" candidate', () => {
    expect(suggestEntry(withIncreases([entry(1, 2026, 11, 500)]), { date: '2026-10-06', amount: 500 })).toEqual({ entryId: 1, reason: 'next' });
  });
});
