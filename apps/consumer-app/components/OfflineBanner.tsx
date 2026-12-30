import { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../contexts/ThemeContext';
import { useOnline } from '../lib/useConnectivity';

/**
 * A strip under the status bar while the app cannot reach the backend
 * (audit PERF-06). Without it a dropped connection looked like empty screens:
 * every list fell back to its "nothing here yet" state. When the connection
 * returns it says so for a moment, while screens registered with
 * useOnReconnect reload.
 */
export function OfflineBanner() {
  const online = useOnline();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [showBack, setShowBack] = useState(false);
  const wasOffline = useRef(false);
  const opacity = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!online) {
      wasOffline.current = true;
      setShowBack(false);
    } else if (wasOffline.current) {
      wasOffline.current = false;
      setShowBack(true);
      const t = setTimeout(() => setShowBack(false), 2500);
      return () => clearTimeout(t);
    }
  }, [online]);

  const visible = !online || showBack;

  useEffect(() => {
    Animated.timing(opacity, { toValue: visible ? 1 : 0, duration: 200, useNativeDriver: true }).start();
  }, [visible, opacity]);

  if (!visible) return null;

  return (
    <Animated.View
      pointerEvents="none"
      style={[styles.wrap, { top: insets.top + 4, opacity }]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
    >
      <View style={[styles.pill, { backgroundColor: online ? colors.success : colors.surfaceRaised, borderColor: colors.border }]}>
        <Ionicons
          name={online ? 'cloud-done-outline' : 'cloud-offline-outline'}
          size={14}
          color={online ? colors.onAccent : colors.text}
        />
        <Text style={[styles.text, { color: online ? colors.onAccent : colors.text }]}>
          {online ? 'Back online' : "You're offline. Gidi will reload when you're back."}
        </Text>
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, alignItems: 'center', zIndex: 1000 },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: StyleSheet.hairlineWidth,
    maxWidth: '92%',
  },
  text: { fontSize: 12, fontWeight: '600' },
});
