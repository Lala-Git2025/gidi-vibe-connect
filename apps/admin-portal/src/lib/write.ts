/**
 * Check that an admin write actually changed something (audit ADM-05).
 *
 * An UPDATE that RLS filters out is not an error: PostgREST answers it with
 * success and zero rows. So a handler that only looks at `error` reports
 * success for a write the database refused, and then logs it to the audit
 * trail as if it happened. Every admin write therefore asks for the changed
 * rows back with `.select('id')`, passes the query here, and writes its audit
 * row only when this returns null.
 *
 * Returns null when at least one row changed, otherwise a message fit to show
 * the admin.
 */
export async function expectChanged(
  query: PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>,
): Promise<string | null> {
  const { data, error } = await query;
  if (error) return error.message;
  if (!data || data.length === 0) {
    return 'nothing was changed. Your account may not have permission, or the item no longer exists.';
  }
  return null;
}
