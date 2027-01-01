import { describe, it, expect, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useReloadTracker } from './useReloadTracker';

describe('useReloadTracker', () => {
  const tracker = () => renderHook(() => useReloadTracker()).result.current;

  it('is quiet only for a background load that follows a successful one', () => {
    const track = tracker();
    expect(track(true).quiet).toBe(false);

    track().loaded();

    expect(track(true).quiet).toBe(true);
    expect(track().quiet).toBe(false);
  });

  it('treats a click event passed to a loader as a normal load', () => {
    const track = tracker();
    track().loaded();

    expect(track({ type: 'click' }).quiet).toBe(false);
  });

  it('stays loud until the newest normal load succeeds', () => {
    const track = tracker();
    track().loaded();
    track();

    expect(track(true).quiet).toBe(false);
  });

  it('lets only the newest load apply its result', () => {
    const track = tracker();
    const first = track();
    const second = track();

    expect(first.isLatest()).toBe(false);
    expect(second.isLatest()).toBe(true);
  });
});
