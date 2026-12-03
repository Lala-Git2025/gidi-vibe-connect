import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { publishableKey } from '../_shared/keys.ts';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// The only columns an owner may set when creating a venue. Paid and trust
// flags (is_promoted, promoted_until, promotion_label, is_verified, rating)
// are deliberately absent, and trg_guard_venue_flags pins them regardless.
const OWNER_COLUMNS = [
  'name', 'description', 'location', 'address', 'category',
  'contact_phone', 'contact_email', 'website_url', 'instagram_handle',
  'opening_hours', 'price_range', 'tags', 'amenities',
] as const;

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'No authorization header' }, 401);

    // The insert runs as the caller, not the service role, so RLS and the
    // venue guard decide who may create a venue and how many: Business Owners
    // only, up to their plan's max_venues.
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL')!,
      publishableKey()!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user }, error: userError } = await supabase.auth.getUser();
    if (userError || !user) return json({ error: 'Invalid token' }, 401);

    const body = await req.json();
    const venue: Record<string, unknown> = { owner_id: user.id };
    for (const key of OWNER_COLUMNS) {
      if (body?.[key] !== undefined) venue[key] = body[key];
    }

    const { data, error } = await supabase
      .from('venues')
      .insert(venue)
      .select()
      .single();

    if (error) {
      // 42501 is the guard or RLS refusing: wrong role, or plan limit reached.
      return json({ error: error.message, code: error.code }, error.code === '42501' ? 403 : 400);
    }

    return json(data, 201);
  } catch (err) {
    return json({ error: String(err) }, 500);
  }
});
