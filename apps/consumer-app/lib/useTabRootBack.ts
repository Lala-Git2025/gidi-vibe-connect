import { useCallback } from 'react';
import { BackHandler, Platform } from 'react-native';
import { useFocusEffect, useNavigation, useRoute } from '@react-navigation/native';
import { tabBackAction } from './tabBack';

/**
 * Back on a tab screen; the rule and its reasons are in lib/tabBack.ts. Call it
 * from each of the five tab screens, before any early return.
 *
 * Returns whether to show an on-screen back arrow (only when another screen
 * opened this one) and what the arrow does.
 *
 * Android's back button is handled while the screen is focused. A listener
 * added on focus runs before React Navigation's own (BackHandler calls the
 * newest first); returning false hands the press to it, which goes back
 * through the navigator's history. A Modal open on the screen (a venue sheet,
 * a profile) gets the press first, as before.
 */
export function useTabRootBack(): { showBackArrow: boolean; goBack: () => void } {
  const navigation = useNavigation<any>();
  const route = useRoute();
  const action = tabBackAction(route.name, route.params);

  useFocusEffect(
    useCallback(() => {
      if (Platform.OS !== 'android') return undefined;
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        if (action === 'leave-app') {
          BackHandler.exitApp();
          return true;
        }
        if (action === 'home') {
          navigation.navigate('Home');
          return true;
        }
        return false;
      });
      return () => sub.remove();
    }, [action, navigation]),
  );

  const goBack = useCallback(() => navigation.goBack(), [navigation]);
  return { showBackArrow: action === 'previous', goBack };
}
