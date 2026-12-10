import { useEffect, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { prefersReducedMotion } from './Motion';

/**
 * A community's badge: its emoji on a glossy tile built from its own colour.
 *
 * The tile was a flat two-stop fade of one colour, so eight communities read
 * as eight swatches. Each now gets a three-stop gradient that turns its hue a
 * little toward the light corner, a gloss across the top, a glow in its own
 * colour, and every few seconds a light sweep that makes the emoji pop. The
 * sweeps are staggered by `delay`, so a list glints one tile at a time rather
 * than flashing together.
 */

type Hsl = [number, number, number];

function hexToHsl(hex: string): Hsl | null {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h =
    max === r ? ((g - b) / d + (g < b ? 6 : 0)) * 60
    : max === g ? ((b - r) / d + 2) * 60
    : ((r - g) / d + 4) * 60;
  return [h, s, l];
}

function hslToHex([h, s, l]: Hsl): string {
  const hue = ((h % 360) + 360) % 360;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = l - c / 2;
  const [r, g, b] =
    hue < 60 ? [c, x, 0] : hue < 120 ? [x, c, 0] : hue < 180 ? [0, c, x]
    : hue < 240 ? [0, x, c] : hue < 300 ? [x, 0, c] : [c, 0, x];
  const to = (v: number) => Math.round((v + m) * 255).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Light corner, the colour itself, deep corner. */
export function communityGradient(color: string): [string, string, string] {
  const hsl = hexToHsl(color);
  if (!hsl) return [color, color, color];
  const [h, s, l] = hsl;
  return [
    hslToHex([h + 28, clamp(s * 1.05, 0, 1), clamp(l + 0.17, 0, 0.74)]),
    hslToHex([h, s, l]),
    hslToHex([h - 14, clamp(s * 1.1, 0, 1), clamp(l - 0.17, 0.14, 1)]),
  ];
}

type Props = {
  emoji: string;
  color: string;
  size?: number;
  /** The periodic glint. Off for small, dense places such as the drawer. */
  shimmer?: boolean;
  /** Where in the cycle this tile glints, so a list takes turns. */
  delay?: number;
  style?: StyleProp<ViewStyle>;
};

const CYCLE_MS = 4800;
const SWEEP_MS = 900;

export function CommunityIcon({ emoji, color, size = 52, shimmer = true, delay = 0, style }: Props) {
  const radius = Math.round(size * 0.3);
  const [hi, mid, lo] = communityGradient(color);
  const sweep = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!shimmer || prefersReducedMotion()) return;
    const anim = Animated.sequence([
      Animated.delay(delay % CYCLE_MS),
      Animated.loop(
        Animated.sequence([
          Animated.timing(sweep, {
            toValue: 1,
            duration: SWEEP_MS,
            easing: Easing.inOut(Easing.quad),
            useNativeDriver: true,
          }),
          Animated.delay(CYCLE_MS - SWEEP_MS),
        ]),
      ),
    ]);
    anim.start();
    return () => {
      anim.stop();
      sweep.setValue(0);
    };
  }, [shimmer, delay, sweep]);

  // A band of light crossing the tile corner to corner…
  const bandX = sweep.interpolate({ inputRange: [0, 1], outputRange: [-size * 1.1, size * 1.1] });
  // …and the emoji lifting as it passes.
  const emojiScale = sweep.interpolate({ inputRange: [0, 0.45, 0.7, 1], outputRange: [1, 1.14, 0.98, 1] });
  const emojiTurn = sweep.interpolate({ inputRange: [0, 0.45, 0.7, 1], outputRange: ['0deg', '-8deg', '3deg', '0deg'] });

  return (
    <View
      style={[
        {
          width: size,
          height: size,
          borderRadius: radius,
          // Solid under the gradient, so iOS draws the glow from the shape.
          backgroundColor: mid,
          shadowColor: mid,
          shadowOpacity: 0.55,
          shadowRadius: size * 0.22,
          shadowOffset: { width: 0, height: size * 0.08 },
          elevation: 6,
        },
        style,
      ]}
    >
      <View style={[StyleSheet.absoluteFill, { borderRadius: radius, overflow: 'hidden' }]}>
        <LinearGradient colors={[hi, mid, lo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={StyleSheet.absoluteFill} />
        {/* Gloss across the top half */}
        <LinearGradient
          colors={['rgba(255,255,255,0.34)', 'rgba(255,255,255,0)']}
          start={{ x: 0.5, y: 0 }}
          end={{ x: 0.5, y: 1 }}
          style={styles.gloss}
        />
        {shimmer && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.band,
              { width: size * 0.42, height: size * 2, top: -size * 0.5, left: size * 0.29 },
              { transform: [{ translateX: bandX }, { rotate: '22deg' }] },
            ]}
          >
            <LinearGradient
              colors={['rgba(255,255,255,0)', 'rgba(255,255,255,0.5)', 'rgba(255,255,255,0)']}
              start={{ x: 0, y: 0.5 }}
              end={{ x: 1, y: 0.5 }}
              style={StyleSheet.absoluteFill}
            />
          </Animated.View>
        )}
        {/* A hairline of light round the edge, like a lit rim */}
        <View style={[StyleSheet.absoluteFill, styles.rim, { borderRadius: radius }]} />
      </View>
      <View style={styles.center} pointerEvents="none">
        <Animated.Text
          allowFontScaling={false}
          style={[
            styles.emoji,
            { fontSize: Math.round(size * 0.5), transform: [{ scale: emojiScale }, { rotate: emojiTurn }] },
          ]}
        >
          {emoji}
        </Animated.Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  gloss: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: '55%',
  },
  band: {
    position: 'absolute',
  },
  rim: {
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.28)',
  },
  center: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
  emoji: {
    textAlign: 'center',
    textShadowColor: 'rgba(0,0,0,0.28)',
    textShadowRadius: 4,
    textShadowOffset: { width: 0, height: 2 },
  },
});
