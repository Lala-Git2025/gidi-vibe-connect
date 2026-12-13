import { Platform } from 'react-native';
import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import { supabase } from '../config/supabase';

// Notifications shown in-foreground get a banner so the user notices them
// instead of silently appearing only in the bell badge.
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

// Register the device's Expo push token and store it on push_tokens for the
// signed-in user. Idempotent — re-registering the same device on the same
// account is a no-op (UNIQUE(user_id, expo_token)).
//
// This never ASKS for notification permission (audit REL-06). Push does not
// work yet: iOS builds carry no aps-environment entitlement (a free Apple team
// cannot have one), Android has no Firebase config, and nothing sends a push.
// It used to call requestPermissionsAsync on every sign-in, so people were
// asked, with no context, for notifications that could never arrive. iOS shows
// that dialog only once: anyone who said no then could never be asked again
// once push did work. It now registers only where permission was already
// given. When push ships, ask from a screen where the reason is obvious (a
// follow request, an RSVP), behind a pre-prompt, then call this.
export async function registerForPushNotifications(userId: string): Promise<void> {
  if (!Device.isDevice) return; // emulators/simulators don't get real tokens

  try {
    const { status } = await Notifications.getPermissionsAsync();
    if (status !== 'granted') return;

    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'default',
        importance: Notifications.AndroidImportance.DEFAULT,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: '#EAB308',
      });
    }

    const tokenResp = await Notifications.getExpoPushTokenAsync();
    const token = tokenResp.data;
    if (!token) return;

    await supabase
      .from('push_tokens')
      .upsert(
        { user_id: userId, expo_token: token, platform: Platform.OS },
        { onConflict: 'user_id,expo_token' },
      );
  } catch (err) {
    console.log('[push] register failed:', err);
  }
}
