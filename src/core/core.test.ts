import { describe, expect, it, vi } from 'vitest';
import { EventBus } from './EventBus';
import { angleDiff, damp, wrapAngle } from './math';
import { AdaptiveQuality, QUALITY_LEVELS } from './Quality';
import { StateMachine } from './StateMachine';

describe('math', () => {
  it('wraps angles into (-π, π]', () => {
    expect(wrapAngle(3 * Math.PI)).toBeCloseTo(Math.PI);
    expect(wrapAngle(-Math.PI / 2)).toBeCloseTo(-Math.PI / 2);
    expect(angleDiff(170 * (Math.PI / 180), -170 * (Math.PI / 180))).toBeCloseTo(20 * (Math.PI / 180));
  });

  it('damp is frame-rate independent', () => {
    let a = 0;
    for (let i = 0; i < 60; i++) a = damp(a, 1, 3, 1 / 60);
    let b = 0;
    for (let i = 0; i < 144; i++) b = damp(b, 1, 3, 1 / 144);
    expect(a).toBeCloseTo(b, 5);
  });
});

describe('EventBus', () => {
  it('delivers typed events and unsubscribes', () => {
    const bus = new EventBus<{ ping: { n: number } }>();
    const fn = vi.fn();
    const off = bus.on('ping', fn);
    bus.emit('ping', { n: 1 });
    off();
    bus.emit('ping', { n: 2 });
    expect(fn).toHaveBeenCalledOnce();
    expect(fn).toHaveBeenCalledWith({ n: 1 });
  });

  it('isolates a throwing listener', () => {
    const bus = new EventBus<{ ping: null }>();
    const ok = vi.fn();
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    bus.on('ping', () => {
      throw new Error('boom');
    });
    bus.on('ping', ok);
    bus.emit('ping', null);
    expect(ok).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe('StateMachine', () => {
  it('allows legal and rejects illegal transitions', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const sm = new StateMachine();
    expect(sm.transition('SAILING')).toBe(true);
    expect(sm.transition('ON_FOOT')).toBe(false);
    expect(sm.state).toBe('SAILING');
    expect(sm.transition('DOCKING')).toBe(true);
    expect(sm.transition('ON_FOOT')).toBe(true);
    warn.mockRestore();
  });

  it('runs enter/exit hooks', () => {
    const sm = new StateMachine();
    const calls: string[] = [];
    sm.register('SAILING', { enter: () => calls.push('enter'), exit: () => calls.push('exit') });
    sm.transition('SAILING');
    sm.transition('UI_OPEN');
    expect(calls).toEqual(['enter', 'exit']);
  });
});

describe('AdaptiveQuality', () => {
  it('degrades after sustained slow frames and never re-selects that level automatically', () => {
    const q = new AdaptiveQuality(2, { settleS: 0 });
    let changed = null;
    for (let i = 0; i < 300 && !changed; i++) changed = q.sample(1 / 25);
    expect(changed?.name).toBe(QUALITY_LEVELS[1]!.name);
    for (let i = 0; i < 2000; i++) q.sample(1 / 120);
    expect(q.levelIndex).toBe(1);
  });

  it('upgrades after sustained fast frames', () => {
    const q = new AdaptiveQuality(0, { settleS: 0 });
    for (let i = 0; i < 2000; i++) q.sample(1 / 120);
    expect(q.levelIndex).toBeGreaterThan(0);
  });

  it('does nothing when locked', () => {
    const q = new AdaptiveQuality(2, { settleS: 0 });
    q.locked = true;
    for (let i = 0; i < 500; i++) q.sample(1 / 10);
    expect(q.levelIndex).toBe(2);
  });
});
