/**
 * Detection runs share per-run caches on the singleton service, so they must never overlap.
 */
const anomalyDetectionService = require('./anomalyDetectionService');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

afterEach(() => {
  jest.restoreAllMocks();
});

describe('AnomalyDetectionService.detectAnomalies queueing', () => {
  test('overlapping calls run one after another, each with its own options', async () => {
    const events = [];
    jest.spyOn(anomalyDetectionService, '_detectAnomaliesRun').mockImplementation(async (options) => {
      events.push(`start ${options.lookbackDays}`);
      await delay(30);
      events.push(`end ${options.lookbackDays}`);
      return [options.lookbackDays];
    });

    const results = await Promise.all([
      anomalyDetectionService.detectAnomalies({ lookbackDays: 7 }),
      anomalyDetectionService.detectAnomalies({ lookbackDays: 30 }),
      anomalyDetectionService.detectAnomalies({ lookbackDays: 90 })
    ]);

    expect(events).toEqual(['start 7', 'end 7', 'start 30', 'end 30', 'start 90', 'end 90']);
    expect(results).toEqual([[7], [30], [90]]);
  });

  test('a run that fails rejects its caller but does not block the runs behind it', async () => {
    jest.spyOn(anomalyDetectionService, '_detectAnomaliesRun')
      .mockRejectedValueOnce(new Error('first run failed'))
      .mockResolvedValueOnce(['second']);

    const first = anomalyDetectionService.detectAnomalies({});
    const second = anomalyDetectionService.detectAnomalies({});

    await expect(first).rejects.toThrow('first run failed');
    await expect(second).resolves.toEqual(['second']);
  });
});
