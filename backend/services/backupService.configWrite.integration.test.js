/**
 * Backup config is written atomically: a failed write leaves the previous file untouched.
 */
const fs = require('fs');
const backupService = require('./backupService');
const path = require('path');
const { getBackupConfigPath, getBackupPath, getConfigDir } = require('../config/paths');

describe('BackupService.loadConfig', () => {
  const configPath = getBackupConfigPath();

  test('ignores a backup folder outside the configuration directory, as a crafted backup could contain', () => {
    backupService.saveConfig();
    const original = fs.readFileSync(configPath, 'utf8');
    try {
      fs.writeFileSync(configPath, JSON.stringify({ ...JSON.parse(original), keepLastN: 3, targetPath: path.join(getConfigDir(), '..', 'frontend', 'dist') }));

      backupService.loadConfig();

      expect(backupService.getConfig()).toMatchObject({ keepLastN: 3, targetPath: getBackupPath() });
    } finally {
      fs.writeFileSync(configPath, original);
      backupService.loadConfig();
    }
  });
});

describe('BackupService.saveConfig', () => {
  const configPath = getBackupConfigPath();
  let original;

  beforeAll(() => {
    backupService.saveConfig();
    original = fs.readFileSync(configPath, 'utf8');
  });

  afterEach(() => {
    jest.restoreAllMocks();
    fs.writeFileSync(configPath, original);
    backupService.loadConfig();
  });

  test('writes the config and leaves no temp file behind', () => {
    backupService.config.keepLastN = 11;

    backupService.saveConfig();

    expect(JSON.parse(fs.readFileSync(configPath, 'utf8')).keepLastN).toBe(11);
    expect(fs.existsSync(`${configPath}.tmp`)).toBe(false);
  });

  test('a write that fails midway keeps the previous config on disk', () => {
    backupService.config.keepLastN = 99;
    // The failure point of a crash after the temp file is written but before it replaces the config
    jest.spyOn(fs, 'renameSync').mockImplementation(() => { throw new Error('disk error'); });

    expect(() => backupService.saveConfig()).toThrow('disk error');

    expect(fs.readFileSync(configPath, 'utf8')).toBe(original);
  });
});
