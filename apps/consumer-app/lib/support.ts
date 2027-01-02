// Contact Support. Pure (no react-native imports) so it can be tested.
//
// The address is support@gidiconnect.com, which Cloudflare Email Routing
// forwards to the team. The Settings row used to hand a bare mailto: link to
// Linking.openURL without waiting for it, so on a phone with no email app set
// up (an iPhone without Mail, an Android phone with no account in Gmail) the
// tap did nothing at all. ProfileScreen now catches that and shows the
// address instead.

export const SUPPORT_EMAIL = 'support@gidiconnect.com';

export type SupportDetails = {
  /** Store version, e.g. 1.0.0. */
  appVersion?: string | null;
  /** The over-the-air update the app is running, if any. */
  updateId?: string | null;
  /** Platform.OS. */
  platform: string;
  /** Platform.Version: a string on iOS, the API level (a number) on Android. */
  osVersion?: string | number | null;
  /** Device model, e.g. "iPhone 15". */
  device?: string | null;
  /** The signed-in account, so support can find it. */
  accountId?: string | null;
};

const platformName = (platform: string, osVersion?: string | number | null): string => {
  if (platform === 'ios') return osVersion ? `iOS ${osVersion}` : 'iOS';
  if (platform === 'android') return osVersion ? `Android (API ${osVersion})` : 'Android';
  return platform;
};

/** The lines under the message: which build and phone it came from. */
export function supportDetailLines(d: SupportDetails): string[] {
  const app = ['Gidi Connect', d.appVersion || 'unknown version'].join(' ');
  const update = d.updateId ? ` (update ${d.updateId.slice(0, 8)})` : '';
  const phone = [d.device, platformName(d.platform, d.osVersion)].filter(Boolean).join(', ');
  return [
    `App: ${app}${update}`,
    `Phone: ${phone}`,
    ...(d.accountId ? [`Account ID: ${d.accountId}`] : []),
  ];
}

/**
 * A mailto: link with a subject, room for the message, and the details above.
 * Every part is percent-encoded: a raw space or line break isn't valid in a
 * URL, and some mail apps drop whatever follows one.
 */
export function supportMailto(d: SupportDetails): string {
  const body = [
    '',
    '',
    '',
    'Please keep the details below. They help us look into it.',
    ...supportDetailLines(d),
  ].join('\n');
  return (
    `mailto:${SUPPORT_EMAIL}` +
    `?subject=${encodeURIComponent('Gidi Connect support')}` +
    `&body=${encodeURIComponent(body)}`
  );
}
