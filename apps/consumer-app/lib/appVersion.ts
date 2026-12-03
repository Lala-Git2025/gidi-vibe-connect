import { Platform } from 'react-native';
import * as Application from 'expo-application';
import { supabase } from '../config/supabase';
import { compareVersions } from './version';

// Whether this build is too old to keep using. An admin sets a minimum version
// per platform (feature flag `app.min_version`, read through the
// app_requirements() function; see migration 20261203032218), which lets old
// store builds be retired, for example after a key change they can't follow.

export type UpdateCheck =
  | { required: false }
  | { required: true; storeUrl: string | null; message: string | null };

const NOT_REQUIRED: UpdateCheck = { required: false };

type Requirements = Partial<Record<
  'ios_min' | 'android_min' | 'ios_store_url' | 'android_store_url' | 'message',
  string | null
>>;

/**
 * Fails open: no setting, an error, a timeout or an unknown version all mean
 * "carry on". An outage or a slow network must never lock people out.
 */
export async function checkForRequiredUpdate(): Promise<UpdateCheck> {
  try {
    if (Platform.OS !== 'ios' && Platform.OS !== 'android') return NOT_REQUIRED;
    // The store version (CFBundleShortVersionString / versionName). An
    // over-the-air update does not change it, which is what we want: only a
    // store install can deliver a new native build.
    const current = Application.nativeApplicationVersion;
    if (!current) return NOT_REQUIRED;

    const { data, error } = await supabase.rpc('app_requirements');
    if (error || !data) return NOT_REQUIRED;

    const req = data as Requirements;
    const min = Platform.OS === 'ios' ? req.ios_min : req.android_min;
    if (!min || compareVersions(current, min) >= 0) return NOT_REQUIRED;

    return {
      required: true,
      storeUrl: (Platform.OS === 'ios' ? req.ios_store_url : req.android_store_url) || null,
      message: req.message || null,
    };
  } catch {
    return NOT_REQUIRED;
  }
}
