import { supabase } from './supabase';

/**
 * Reports waiting on review, across both report tables: post_reports (posts
 * and comments) and user_reports (vibes and profiles). The sidebar badge and
 * the header bell both show this, so neither can count one table and miss
 * the other. Throws on a failed read; callers decide how to show that.
 */
export async function pendingReportCount(): Promise<number> {
  const [posts, users] = await Promise.all([
    supabase.from('post_reports').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('user_reports').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
  ]);
  if (posts.error) throw posts.error;
  if (users.error) throw users.error;
  return (posts.count ?? 0) + (users.count ?? 0);
}
