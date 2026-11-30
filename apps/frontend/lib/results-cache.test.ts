import { beforeEach, describe, expect, it } from 'vitest';
import { mergeResultRefresh, readResultsCache, resultsCacheKey, writeResultsCache } from './results-cache';
import type { ResultItem } from './results';

const result: ResultItem = {
  kind: 'imaging', id: 'scan-1', patientId: 'patient-1', patientName: 'Achieng Mary', name: 'Abdominal ultrasound',
  summary: 'Cholelithiasis', flagged: 0, verified: true, at: '2026-11-30T09:00:00.000Z',
};

describe('per-user results cache', () => {
  beforeEach(() => sessionStorage.clear());

  it('keeps the last successful list available after a refresh, scoped to the user and clinic', () => {
    const key = resultsCacheKey('clinic-1', 'user-1');
    writeResultsCache(sessionStorage, key, [result], 1000);

    expect(readResultsCache(sessionStorage, key, 2000)).toEqual({ items: [result], cachedAt: 1000 });
    expect(readResultsCache(sessionStorage, resultsCacheKey('clinic-2', 'user-1'), 2000)).toBeNull();
    expect(readResultsCache(sessionStorage, resultsCacheKey('clinic-1', 'user-2'), 2000)).toBeNull();
  });

  it('drops a cached list after one day and ignores invalid storage content', () => {
    const key = resultsCacheKey('clinic-1', 'user-1');
    writeResultsCache(sessionStorage, key, [result], 1000);
    expect(readResultsCache(sessionStorage, key, 1000 + 24 * 60 * 60 * 1000 + 1)).toBeNull();
    sessionStorage.setItem(key, '{bad json');
    expect(readResultsCache(sessionStorage, key)).toBeNull();
  });

  it('replaces a successful source while keeping a source that could not refresh', () => {
    const previousLab = { ...result, kind: 'lab' as const, id: 'lab-old', name: 'Full blood count' };
    const previousImaging = { ...result, id: 'scan-old' };
    const latestLab = { ...previousLab, id: 'lab-new', summary: 'Updated result' };
    expect(mergeResultRefresh([latestLab], null, [previousLab, previousImaging])).toEqual({
      items: [latestLab, previousImaging], failedKinds: ['imaging'],
    });
  });
});
