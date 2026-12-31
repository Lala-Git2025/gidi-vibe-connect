import { useContext } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import {
  BottomTabBarHeightCallbackContext,
  type BottomTabBarProps,
} from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { LinearGradient } from 'expo-linear-gradient';
import { Glass, hasLiquidGlass } from './Glass';
import { useTheme, polished } from '../contexts/ThemeContext';
import { FROM_TAB_BAR_PARAM } from '../lib/tabBack';

/** Dark ink on the gold pill, as the old bar had it. */
const ON_GOLD = '#18181B';

/**
 * The app's tab bar: a floating Liquid Glass capsule over the screens.
 *
 * It floats (position absolute) so the screens scroll underneath it, which is
 * what makes glass look like glass. Each screen pads its scroller by
 * `useTabBarSpace()`; the height comes from this bar's own layout, reported
 * through BottomTabBarHeightCallbackContext.
 *
 * A route hides itself from the bar by declaring `tabBarButton: () => null`,
 * and the bar filters on that declaration rather than on a list of names.
 * The list was a trap: adding the Traffic screen put a sixth tab in the bar
 * and squeezed every label until "Explore" wrapped onto two lines.
 */
export function GlassTabBar({ state, descriptors, navigation }: BottomTabBarProps) {
  const { colors, activeTheme } = useTheme();
  const insets = useSafeAreaInsets();
  const reportHeight = useContext(BottomTabBarHeightCallbackContext);

  const visibleRoutes = state.routes.filter(
    route => descriptors[route.key].options.tabBarButton === undefined,
  );
  const activeKey = state.routes[state.index]?.key;
  // Glass takes on the colour of whatever is under it, so pale icons vanished
  // whenever a light photo or card scrolled beneath. A tint in the theme's own
  // ground keeps the bar's contrast steady; the glass still shows through.
  const glassTint = activeTheme === 'dark' ? 'rgba(11,10,8,0.6)' : 'rgba(255,255,255,0.62)';

  return (
    <View
      // The transparent margin around the capsule lets taps through to the
      // screen underneath.
      pointerEvents="box-none"
      style={[styles.wrap, { paddingBottom: Math.max(insets.bottom - 6, 12) }]}
      onLayout={e => reportHeight?.(e.nativeEvent.layout.height)}
    >
      <Glass
        tint={glassTint}
        style={[
          styles.capsule,
          // Without glass there is no refracted edge to separate the bar from
          // the page, so draw one.
          !hasLiquidGlass && { borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
        ]}
      >
        {visibleRoutes.map(route => {
          const { options } = descriptors[route.key];
          const focused = route.key === activeKey;
          const label = typeof options.tabBarLabel === 'string' ? options.tabBarLabel : route.name;
          // Full-strength ink for the others: the muted grey was the part
          // that disappeared.
          const tint = focused ? ON_GOLD : colors.text;

          const onPress = () => {
            const event = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
            if (!focused && !event.defaultPrevented) {
              Haptics.selectionAsync().catch(() => {});
              // Marks the visit as a tab-bar jump, so the screen shows no back
              // arrow and Android's back goes Home (lib/tabBack.ts).
              navigation.navigate(route.name, { [FROM_TAB_BAR_PARAM]: true });
            }
          };

          return (
            <Pressable
              key={route.key}
              onPress={onPress}
              onLongPress={() => navigation.emit({ type: 'tabLongPress', target: route.key })}
              accessibilityRole="tab"
              // Without a label the tab announced only "button": the text sits
              // in a nested <Text> the accessibility tree doesn't surface.
              accessibilityLabel={label}
              accessibilityState={{ selected: focused }}
              style={({ pressed }) => [styles.tab, pressed && !focused && styles.pressed]}
            >
              {focused && (
                <LinearGradient
                  colors={[polished.goldHi, polished.goldDeep]}
                  start={{ x: 0, y: 0 }}
                  end={{ x: 0, y: 1 }}
                  style={styles.activePill}
                />
              )}
              {options.tabBarIcon?.({ focused, color: tint, size: 23 })}
              <Text style={[styles.label, { color: tint }, focused && styles.labelFocused]} numberOfLines={1}>
                {label}
              </Text>
            </Pressable>
          );
        })}
      </Glass>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  capsule: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 32,
    padding: 5,
  },
  tab: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingTop: 7,
    paddingBottom: 6,
    borderRadius: 27,
    gap: 2,
  },
  // The old bar's gold pill on the active tab: the brand's one loud colour,
  // and the clearest "you are here" on any background.
  activePill: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 27,
    backgroundColor: '#EAB308',
    shadowColor: '#EAB308',
    shadowOpacity: 0.5,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
  },
  pressed: { opacity: 0.6 },
  label: {
    fontSize: 10,
    fontWeight: '600',
  },
  labelFocused: {
    fontWeight: '800',
  },
});
