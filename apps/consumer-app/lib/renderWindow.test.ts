import { describe, expect, it } from 'vitest';
import { grow, isNearEnd } from './renderWindow';

const at = (offsetY: number, viewport = 800, content = 3000) => ({
  layoutMeasurement: { height: viewport, width: 390 },
  contentOffset: { x: 0, y: offsetY },
  contentSize: { height: content, width: 390 },
}) as any;

describe('render window', () => {
  it('adds a page at a time and stops at the total', () => {
    expect(grow(15, 50)).toBe(30);
    expect(grow(45, 50)).toBe(50);
    expect(grow(50, 50)).toBe(50);
    expect(grow(15, 8)).toBe(15);
  });

  it('counts the bottom 800 px as the end', () => {
    expect(isNearEnd(at(0))).toBe(false);
    expect(isNearEnd(at(1399))).toBe(false);
    expect(isNearEnd(at(1400))).toBe(true);
    expect(isNearEnd(at(2200))).toBe(true);
  });
});
