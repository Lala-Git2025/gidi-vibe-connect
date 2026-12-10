import type { ReactNode } from 'react';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { useTheme } from '../contexts/ThemeContext';

/**
 * Apple's Liquid Glass (iOS 26 and later) for anything that floats over
 * content. Today that is the tab bar.
 *
 * Where it isn't available (Android, older iOS) the same shape is painted
 * with the theme's `glassFallback`, a nearly opaque surface, so the layout
 * never depends on the effect.
 *
 * The glass is a background layer and the children sit on top of it, in an
 * ordinary View. On the old architecture (this app runs `newArchEnabled:
 * false`) GlassView only places children inside its effect on Fabric, so
 * nesting content inside it would depend on how Paper orders subviews.
 *
 * Glass only reads as glass when something moves underneath it: put it over
 * scrolling content, not over a flat page.
 */

/** Fixed for the life of the process, so asked once. */
export const hasLiquidGlass: boolean = (() => {
  if (Platform.OS !== 'ios') return false;
  try {
    // The second check: some iOS 26 betas crash constructing the effect
    // (expo/expo#40911).
    return isLiquidGlassAvailable() && isGlassEffectAPIAvailable();
  } catch {
    return false;
  }
})();

type Props = {
  style?: StyleProp<ViewStyle>;
  children?: ReactNode;
  /** 'regular' frosts what is behind it; 'clear' is more see-through and
   *  suits small controls over photos. */
  variant?: 'regular' | 'clear';
  /** A colour washed into the glass, e.g. the brand gold for a primary button. */
  tint?: string;
  /** Overrides the fallback colour where glass isn't available. */
  fallbackColor?: string;
};

export function Glass({ style, children, variant = 'regular', tint, fallbackColor }: Props) {
  const { colors, activeTheme } = useTheme();

  if (!hasLiquidGlass) {
    return (
      <View style={[{ backgroundColor: fallbackColor ?? colors.glassFallback }, style]}>
        {children}
      </View>
    );
  }

  const flat = StyleSheet.flatten(style) ?? {};
  return (
    <View style={[style, styles.clear]}>
      <GlassView
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { borderRadius: flat.borderRadius ?? 0 }]}
        glassEffectStyle={variant}
        tintColor={tint}
        // Follow the app's own theme toggle, not the phone's setting: someone
        // using the app in light mode on a dark-mode phone gets light glass.
        colorScheme={activeTheme === 'dark' ? 'dark' : 'light'}
      />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  // A background colour on the wrapper would sit under the glass and stop it
  // from showing what is behind.
  clear: { backgroundColor: 'transparent' },
});
