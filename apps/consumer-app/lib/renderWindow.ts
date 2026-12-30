import { useCallback, useEffect, useRef, useState } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

/**
 * Long lists, a page at a time (audit PERF-03).
 *
 * The feed, Events and News render inside ScrollViews that also hold their
 * headers, chips and empty states, so every row used to mount at once: 50
 * feed posts meant 50 images decoding together. Moving each screen to a
 * FlatList would mean rebuilding those screens around it. This keeps the
 * ScrollView and renders the first PAGE rows, adding a page whenever the
 * reader gets within NEAR_END_PX of the bottom. Once every loaded row is on
 * screen, `onEnd` runs, which is where a screen fetches older rows.
 */

export const PAGE = 15;
const NEAR_END_PX = 800;

export function isNearEnd(e: NativeScrollEvent, threshold = NEAR_END_PX): boolean {
  const { layoutMeasurement, contentOffset, contentSize } = e;
  return layoutMeasurement.height + contentOffset.y >= contentSize.height - threshold;
}

/** How many rows to render after the reader reaches the bottom. */
export function grow(count: number, total: number, page = PAGE): number {
  return count < total ? Math.min(count + page, total) : count;
}

/**
 * `resetKey` is anything that makes it a different list (a lane, a chip, a
 * search): when it changes, rendering starts again from the first page.
 */
export function useRenderWindow(
  total: number,
  { page = PAGE, resetKey, onEnd }: { page?: number; resetKey?: unknown; onEnd?: () => void } = {},
) {
  const [count, setCount] = useState(page);
  useEffect(() => setCount(page), [resetKey, page]);

  const state = useRef({ count, total, onEnd });
  state.current = { count, total, onEnd };

  const onScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!isNearEnd(e.nativeEvent)) return;
      const { count: c, total: t, onEnd: end } = state.current;
      if (c < t) setCount(grow(c, t, page));
      else end?.();
    },
    [page],
  );

  return { count, onScroll, scrollEventThrottle: 100 as const };
}
