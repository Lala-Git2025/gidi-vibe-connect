import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';

/**
 * Bottom padding for a tab screen's main scroller.
 *
 * The tab bar floats over the screens (so its Liquid Glass has content to
 * show through), which means it covers the bottom of every screen. A scroller
 * padded by this much lets its last row scroll clear of the bar. The height is
 * measured from the bar itself (App.tsx reports it on layout), so it stays
 * right across devices and text sizes.
 */
export function useTabBarSpace(extra = 16): number {
  return useBottomTabBarHeight() + extra;
}
