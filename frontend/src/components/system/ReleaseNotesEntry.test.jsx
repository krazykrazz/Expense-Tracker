import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import ReleaseNotesEntry from './ReleaseNotesEntry';

const entry = {
  version: '1.41.0',
  date: 'December 12, 2026',
  added: ['Export to CSV'],
  changed: [],
  fixed: ['Rounding fix', 'Timezone fix'],
  security: ['Stricter backup paths'],
  removed: [],
};

describe('ReleaseNotesEntry', () => {
  it('shows the version, date and each non-empty section in order, including security', () => {
    render(<ReleaseNotesEntry entry={entry} />);

    expect(screen.getByText('v1.41.0')).toBeInTheDocument();
    expect(screen.getByText('December 12, 2026')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 4 }).map((h) => h.textContent)).toEqual([
      'Added',
      'Fixed',
      'Security',
    ]);
    expect(
      within(screen.getByRole('region', { name: 'Fixed' }))
        .getAllByRole('listitem')
        .map((li) => li.textContent)
    ).toEqual(['Rounding fix', 'Timezone fix']);
    expect(
      within(screen.getByRole('region', { name: 'Security' })).getByText('Stricter backup paths')
    ).toBeInTheDocument();
  });

  it('shows a badge next to the version', () => {
    render(<ReleaseNotesEntry entry={entry} badge={<span>Current Version</span>} />);

    expect(screen.getByText('Current Version').closest('.changelog-version')).toHaveTextContent(
      'v1.41.0'
    );
  });
});
