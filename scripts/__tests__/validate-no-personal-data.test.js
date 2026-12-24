const { findProblem, buildWordPattern, findPrivateWordLines } = require('../validate-no-personal-data');

const text = Buffer.from('module.exports = {};\n');

describe('private words', () => {
  const pattern = buildWordPattern('# family\nZelda\nAcme Lending (2020)\n\n1999-01-02\n');

  test('finds listed words in any case, and reports only the line numbers', () => {
    const lines = ['const a = 1;', "payer: 'ZELDA'", 'from Acme Lending (2020) today', 'born 1999-01-02', 'zelda_id'];

    expect(findPrivateWordLines(lines.join('\n'), pattern)).toEqual([2, 3, 4, 5]);
  });

  test('does not match inside a longer word', () => {
    expect(findPrivateWordLines('Zeldas grizelda', pattern)).toEqual([]);
  });

  test('an empty or comment-only list checks nothing', () => {
    expect(buildWordPattern('# nothing yet\n\n')).toBeNull();
    expect(findPrivateWordLines('Zelda', null)).toEqual([]);
  });
});

describe('validate-no-personal-data', () => {
  test.each([
    'backend/config/backups/expense-tracker-auto-migration-2025-11-24.db',
    'backend/config/database/expenses.db.corrupted',
    'test-data/expense-tracker-backup-2026-01-29.tar.gz',
    'all_expenses.csv',
    'backend/config/backupConfig.json',
    'config/config/backupConfig.json',
    'staging-data/check-balance.js',
    'backend/.env',
    'frontend/.env.local',
    'deploy/server.pem'
  ])('refuses %s', (file) => {
    expect(findProblem(file, text)).not.toBeNull();
  });

  test.each([
    ['SQLite database', Buffer.from('SQLite format 3\0rest')],
    ['PDF document', Buffer.from('%PDF-1.4 statement')],
    ['gzip archive', Buffer.from([0x1f, 0x8b, 0x08, 0x00])],
    ['zip archive', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14])]
  ])('refuses a renamed %s by its content', (label, content) => {
    expect(findProblem('docs/notes.txt', content)).toBe(`is a ${label}`);
  });

  test.each([
    'backend/config/paths.js',
    'backend/database/db.js',
    'backend/database/schema.js',
    'frontend/.env.example',
    'frontend/public/notification-icon.png',
    'docs/guides/RESTORE_BACKUP_GUIDE.md',
    'backend/services/backupService.js'
  ])('accepts %s', (file) => {
    expect(findProblem(file, text)).toBeNull();
  });
});
