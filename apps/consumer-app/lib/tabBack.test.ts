import { describe, expect, it } from 'vitest';
import { FROM_TAB_BAR_PARAM, openedFromTabBar, tabBackAction } from './tabBack';

const fromTabBar = { [FROM_TAB_BAR_PARAM]: true };

describe('tabBackAction', () => {
  it('leaves the app from Home, however Home was reached', () => {
    expect(tabBackAction('Home', undefined)).toBe('leave-app');
    expect(tabBackAction('Home', fromTabBar)).toBe('leave-app');
  });

  it('goes to Home from a tab opened with the tab bar', () => {
    for (const tab of ['Explore', 'Events', 'Social', 'Profile']) {
      expect(tabBackAction(tab, fromTabBar)).toBe('home');
    }
  });

  it('returns to the opening screen when a link opened the tab', () => {
    // A Home tile, a search result, Trending's venue link, an area page.
    expect(tabBackAction('Explore', { category: 'Bar' })).toBe('previous');
    expect(tabBackAction('Explore', { venueId: 'v1' })).toBe('previous');
    expect(tabBackAction('Events', { eventId: 'e1' })).toBe('previous');
    expect(tabBackAction('Social', { view: 'people', peopleSearch: 'ada' })).toBe('previous');
    // Trending's "browse all" link passes no params at all.
    expect(tabBackAction('Explore', undefined)).toBe('previous');
  });

  it('still counts as a link once the screen has cleared the params it used', () => {
    // Explore clears venueId with setParams, which merges: no mark appears.
    expect(tabBackAction('Explore', { venueId: undefined })).toBe('previous');
  });
});

describe('openedFromTabBar', () => {
  it('accepts only an explicit true', () => {
    expect(openedFromTabBar(fromTabBar)).toBe(true);
    expect(openedFromTabBar({ [FROM_TAB_BAR_PARAM]: 'true' })).toBe(false);
    expect(openedFromTabBar(null)).toBe(false);
    expect(openedFromTabBar('fromTabBar')).toBe(false);
  });
});
