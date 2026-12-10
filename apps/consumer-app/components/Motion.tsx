import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Pressable,
  type PressableProps,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';

/**
 * Small motion pieces that make a screen feel handled rather than printed:
 * things arrive instead of appearing, and respond when pressed.
 *
 * Every one of them honours the system "Reduce Motion" setting. Read once at
 * startup and kept current, so a component can ask synchronously while it
 * mounts instead of animating first and finding out afterwards.
 */
let reduceMotion = false;
AccessibilityInfo.isReduceMotionEnabled()
  .then((v) => { reduceMotion = v; })
  .catch(() => {});
AccessibilityInfo.addEventListener('reduceMotionChanged', (v) => { reduceMotion = v; });

export const prefersReducedMotion = (): boolean => reduceMotion;

/**
 * Fades and lifts its child into place once, when it mounts. `index` staggers
 * a list so it arrives as a cascade; past the first eight rows the delay
 * stops growing, so a long list never makes anyone wait for the tail.
 */
export function Appear({
  index = 0,
  distance = 14,
  style,
  children,
}: {
  index?: number;
  distance?: number;
  style?: StyleProp<ViewStyle>;
  children: ReactNode;
}) {
  const progress = useRef(new Animated.Value(reduceMotion ? 1 : 0)).current;

  useEffect(() => {
    if (reduceMotion) {
      progress.setValue(1);
      return;
    }
    const anim = Animated.timing(progress, {
      toValue: 1,
      duration: 380,
      delay: Math.min(index, 8) * 55,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    });
    anim.start();
    return () => anim.stop();
    // Mount only: a re-render must not replay the entrance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const translateY = progress.interpolate({ inputRange: [0, 1], outputRange: [distance, 0] });
  return (
    <Animated.View style={[style, { opacity: progress, transform: [{ translateY }] }]}>
      {children}
    </Animated.View>
  );
}

/**
 * A pressable that gives a little under the thumb and springs back. For whole
 * cards; a button inside the card still takes its own presses.
 */
export function PressScale({
  style,
  scaleTo = 0.97,
  children,
  onPressIn,
  onPressOut,
  ...rest
}: Omit<PressableProps, 'style' | 'children'> & {
  style?: StyleProp<ViewStyle>;
  scaleTo?: number;
  children: ReactNode;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const springTo = (toValue: number) =>
    Animated.spring(scale, {
      toValue,
      speed: 40,
      bounciness: toValue === 1 ? 8 : 0,
      useNativeDriver: true,
    }).start();

  return (
    <Pressable
      {...rest}
      onPressIn={(e) => {
        if (!reduceMotion) springTo(scaleTo);
        onPressIn?.(e);
      }}
      onPressOut={(e) => {
        springTo(1);
        onPressOut?.(e);
      }}
    >
      <Animated.View style={[style, { transform: [{ scale }] }]}>{children}</Animated.View>
    </Pressable>
  );
}

/**
 * A placeholder block that breathes while content loads, so a loading screen
 * looks like the thing it is about to become rather than an empty page.
 */
export function Pulse({ style }: { style?: StyleProp<ViewStyle> }) {
  const opacity = useRef(new Animated.Value(reduceMotion ? 0.6 : 0.4)).current;

  useEffect(() => {
    if (reduceMotion) return;
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(opacity, { toValue: 0.9, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
        Animated.timing(opacity, { toValue: 0.4, duration: 700, easing: Easing.inOut(Easing.ease), useNativeDriver: true }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [opacity]);

  return <Animated.View style={[style, { opacity }]} />;
}

/**
 * Cycles through a few lines of text with a soft crossfade. `active` pauses
 * it, e.g. while its screen is out of view.
 */
export function RotatingText({
  items,
  active = true,
  interval = 4200,
  style,
}: {
  items: string[];
  active?: boolean;
  interval?: number;
  style?: StyleProp<TextStyle>;
}) {
  const [i, setI] = useState(0);
  const opacity = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (!active || items.length < 2) return;
    const next = () => setI((n) => (n + 1) % items.length);
    const timer = setInterval(() => {
      if (reduceMotion) {
        next();
        return;
      }
      Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }).start(({ finished }) => {
        if (!finished) return;
        next();
        Animated.timing(opacity, { toValue: 1, duration: 280, useNativeDriver: true }).start();
      });
    }, interval);
    return () => {
      clearInterval(timer);
      opacity.setValue(1);
    };
  }, [active, items.length, interval, opacity]);

  return (
    <Animated.Text style={[style, { opacity }]} numberOfLines={1}>
      {items[i % items.length]}
    </Animated.Text>
  );
}
