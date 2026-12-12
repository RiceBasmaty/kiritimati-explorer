import { describe, expect, it } from 'vitest';
import { DEFAULTS, Settings } from './Settings';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k: string) => data[k] ?? null,
    setItem: (k: string, v: string) => {
      data[k] = v;
    },
  };
}

describe('Settings', () => {
  it('starts from defaults and works without storage', () => {
    const s = new Settings(null);
    expect(s.get('invertLookX')).toBe(DEFAULTS.invertLookX);
    s.set('invertLookX', true);
    expect(s.get('invertLookX')).toBe(true);
  });

  it('persists and reloads', () => {
    const store = memoryStorage();
    new Settings(store).set('invertLookY', true);
    expect(new Settings(store).get('invertLookY')).toBe(true);
  });

  it('ignores corrupt or mistyped stored data', () => {
    const bad = new Settings(memoryStorage({ 'pacific-passage:settings:v1': '{not json' }));
    expect(bad.get('invertLookX')).toBe(false);
    const wrongType = new Settings(memoryStorage({ 'pacific-passage:settings:v1': '{"invertLookX":"yes"}' }));
    expect(wrongType.get('invertLookX')).toBe(false);
  });

  it('notifies listeners only on real changes', () => {
    const s = new Settings(null);
    let calls = 0;
    const off = s.onChange(() => calls++);
    s.set('invertLookX', false);
    s.set('invertLookX', true);
    off();
    s.set('invertLookX', false);
    expect(calls).toBe(1);
  });
});
