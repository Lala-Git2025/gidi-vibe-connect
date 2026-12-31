/**
 * What Back does on the five tab screens (Home, Explore, Events, Social,
 * Profile). The rule itself, kept free of React so it can be tested; the
 * screens use it through useTabRootBack.
 *
 * A tab is a top-level place, so Back depends on how you got there:
 *
 * - **From the tab bar**, there is nowhere to go back to. No arrow on screen,
 *   and Android's back button goes to Home. That is what Android's own
 *   navigation guidance and the big tab-bar apps (Instagram, YouTube) do.
 * - **From a link on another screen** (a Home tile, a search result, an area
 *   page, Trending), the arrow shows and returns there, and so does Android's
 *   back button. Search → a venue → back keeps your search (audit CORE-10).
 * - **On Home**, Android's back button leaves the app.
 *
 * The navigator's backBehavior="history" is what the hidden screens (Search,
 * News, Traffic, Trending, ...) need. Applied to the tabs as well, it walked
 * back through every tab you had opened, which read as random.
 */

/**
 * The tab bar navigates with this param set (GlassTabBar). A tab tap replaces
 * the screen's params (React Navigation 7 doesn't merge them unless asked), and
 * a link brings its own, so the mark never outlives the visit it describes.
 */
export const FROM_TAB_BAR_PARAM = 'fromTabBar';

export type TabBackAction = 'leave-app' | 'home' | 'previous';

export const openedFromTabBar = (params: unknown): boolean =>
  typeof params === 'object' && params !== null &&
  (params as Record<string, unknown>)[FROM_TAB_BAR_PARAM] === true;

export const tabBackAction = (routeName: string, params: unknown): TabBackAction => {
  if (routeName === 'Home') return 'leave-app';
  return openedFromTabBar(params) ? 'home' : 'previous';
};
