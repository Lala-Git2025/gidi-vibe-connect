import { supabase } from './supabase';

/**
 * Append an entry to admin_audit_log. Fire-and-forget: an audit write must
 * never block or fail the admin action that triggered it, so failures are
 * logged to the console and swallowed.
 *
 * `action` should match a key in Overview's AUDIT_STYLE map so the activity
 * feed renders the right icon (promote / unpromote / ban / approve / reject /
 * role_change); unknown actions still record, they just get a neutral icon.
 *
 * Call it only after the change is confirmed (see lib/write.ts), so the log
 * holds what happened, not what was attempted. `resourceId` is a uuid column:
 * pass null for anything that isn't a row id and put the name in `details`,
 * or the insert is refused.
 */
export async function logAdminAction(
  action: string,
  resourceType: string,
  resourceId: string | null,
  details?: Record<string, unknown>,
): Promise<void> {
  try {
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) return;

    // supabase-js returns errors rather than throwing them, so the catch
    // below never saw a refused insert.
    const { error } = await supabase.from('admin_audit_log').insert({
      admin_id: user.id,
      action,
      resource_type: resourceType,
      resource_id: resourceId,
      details: details ?? {},
    });
    if (error) console.log('[audit] failed to record action:', error.message);
  } catch (err) {
    console.log('[audit] failed to record action:', err);
  }
}
