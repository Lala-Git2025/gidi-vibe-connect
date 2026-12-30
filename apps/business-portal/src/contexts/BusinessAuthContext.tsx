import { createContext, useContext, useEffect, useState, ReactNode } from 'react';
import { User } from '@supabase/supabase-js';
import { supabase } from '../lib/supabase';
import { confirmRedirect } from '../lib/confirmEmail';
import { withTimeout } from '../lib/withTimeout';
import { identifyUser } from '../lib/sentry';
import {
  Profile,
  BusinessSubscription,
  VerificationRequest,
  BusinessSignupData,
  BusinessAuthContextType,
} from '../types/business';

// Named, not '*': anon and authenticated may read only these profile columns
// (phone and location are not granted, migration lock_profile_private_columns),
// and select('*') would then fail outright.
const PROFILE_COLUMNS = 'id, user_id, full_name, avatar_url, bio, role, username, created_at, updated_at';

const BusinessAuthContext = createContext<BusinessAuthContextType | undefined>(undefined);

export function BusinessAuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [subscription, setSubscription] = useState<BusinessSubscription | null>(null);
  const [verification, setVerification] = useState<VerificationRequest | null>(null);
  const [loading, setLoading] = useState(true);
  const [profileLoadFailed, setProfileLoadFailed] = useState(false);
  // Distinguishes "fetch in flight" from "fetch failed" so the UI shows a
  // spinner during the former instead of an error state.
  const [profileFetching, setProfileFetching] = useState(false);

  useEffect(() => {
    let mounted = true;

    // refreshSession() REJECTS when the stored refresh token is expired or has
    // already been rotated (e.g. two tabs, or a long-idle tab). Without a catch
    // the whole chain dies silently, setLoading(false) never runs, and the
    // layout spins forever — so every branch here is wrapped.
    async function init() {
      try {
        let session = null;
        try {
          const res = await supabase.auth.refreshSession();
          session = res.data?.session ?? null;
        } catch {
          session = null;
        }

        // Refresh failed or returned nothing — fall back to whatever is stored.
        if (!session) {
          try {
            const res = await supabase.auth.getSession();
            session = res.data?.session ?? null;
          } catch {
            session = null;
          }
        }

        if (!mounted) return;

        if (session?.user) {
          setUser(session.user);
          await fetchUserData(session.user.id);
        } else {
          setUser(null);
          setLoading(false);
        }
      } catch (error) {
        console.error('Business auth init failed:', error);
        if (mounted) {
          setUser(null);
          setLoading(false);
        }
      }
    }

    init();

    // Last-resort guard, deliberately longer than REQUEST_TIMEOUT_MS so the
    // per-request timeout wins the race and the real error path runs. It clears
    // BOTH flags in the spinner condition — clearing only `loading` still
    // leaves `!profile && profileFetching` true and the layout spinning.
    const timeout = setTimeout(() => {
      if (!mounted) return;
      setLoading(prev => (prev ? false : prev));
      setProfileFetching(prev => (prev ? false : prev));
    }, 12000);

    // Listen for auth changes
    const { data: { subscription: authSubscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        // Synchronous on purpose. supabase-js runs this callback while it
        // holds its auth lock, and every request made from here waits for
        // that same lock. Awaiting one deadlocked until the 8 s request
        // timeout, so reopening the portal showed "Couldn't load your
        // profile" (init's refreshSession fires this callback). The load is
        // started just after the callback returns and the lock is released.
        if (!mounted) return;
        setUser(session?.user ?? null);
        if (session?.user) {
          const userId = session.user.id;
          setTimeout(() => { if (mounted) fetchUserData(userId); }, 0);
        } else {
          setProfile(null);
          setSubscription(null);
          setVerification(null);
          setLoading(false);
        }
      }
    );

    return () => {
      mounted = false;
      clearTimeout(timeout);
      authSubscription.unsubscribe();
    };
  }, []);

  // Tag crash reports with who hit them — id and role only, never email.
  useEffect(() => {
    identifyUser(user ? { id: user.id, role: profile?.role } : null);
  }, [user, profile]);

  const fetchUserData = async (userId: string) => {
    setProfileFetching(true);
    try {
      // Fetch profile. maybeSingle() so a missing row is data, not an error;
      // one retry covers trigger latency right after signup. Every request is
      // wrapped so a stalled connection can't leave this function pending
      // forever — that is what strands profileFetching and spins the layout.
      let { data: profileData, error: profileErr } = await withTimeout(
        supabase.from('profiles').select(PROFILE_COLUMNS).eq('user_id', userId).maybeSingle(),
        'profile',
      );

      if (profileErr || !profileData) {
        await new Promise(r => setTimeout(r, 800));
        ({ data: profileData, error: profileErr } = await withTimeout(
          supabase.from('profiles').select(PROFILE_COLUMNS).eq('user_id', userId).maybeSingle(),
          'profile retry',
        ));
      }

      if (profileData) {
        setProfile(profileData);
        setProfileLoadFailed(false);
      } else {
        console.error('Error fetching profile:', profileErr);
        setProfileLoadFailed(true);
      }

      // Subscription and verification are secondary — the dashboard renders
      // without them, so a failure here must not cost the user the profile
      // that already loaded above.
      try {
        const { data: subscriptionData } = await withTimeout(
          supabase
            .from('business_subscriptions')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          'subscription',
        );
        setSubscription(subscriptionData ?? null);
      } catch (err) {
        console.error('Could not load subscription:', err);
      }

      try {
        const { data: verificationData } = await withTimeout(
          supabase
            .from('verification_requests')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle(),
          'verification',
        );
        setVerification(verificationData ?? null);
      } catch (err) {
        console.error('Could not load verification:', err);
      }
    } catch (error) {
      console.error('Error fetching user data:', error);
      setProfileLoadFailed(true);
    } finally {
      setProfileFetching(false);
      setLoading(false);
    }
  };

  const signUp = async (data: BusinessSignupData) => {
    try {
      // 1. Create auth user with Business Owner role
      const { data: authData, error: authError } = await supabase.auth.signUp({
        email: data.email,
        password: data.password,
        options: {
          // Where the confirmation link lands. detectSessionInUrl picks the
          // session out of the link, and Login forwards to the dashboard.
          emailRedirectTo: confirmRedirect(),
          data: {
            full_name: data.fullName,
            role: 'Business Owner',
            // handle_new_user copies these two onto business_profiles; the
            // portal cannot, because there is no session until the email is
            // confirmed.
            business_name: data.businessName,
            business_phone: data.phone,
            // handle_new_user stamps the time and Terms version when true.
            terms_accepted: data.termsAccepted,
          },
        },
      });

      if (authError) return { error: authError };
      if (!authData.user) return { error: new Error('User creation failed') };

      // With email confirmation on, sign-up creates the account but no
      // session. Setting the user here would send the owner to a dashboard
      // whose every query is refused; they sign in from the emailed link.
      if (!authData.session) return { error: null, needsConfirmation: true };

      // Set user immediately so navigation works before onAuthStateChange fires
      setUser(authData.user);
      setLoading(false);

      // 2. The Free subscription row is created by the database
      // (on_business_owner_created), and plan entitlements are not writable
      // from the client.

      // No auto-approved verification request on signup. Owners now request
      // verification manually via /verification; an admin reviews and approves
      // it via the admin portal. is_verified stays FALSE until that approval.

      return { error: null };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signIn = async (email: string, password: string) => {
    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (!error && data.user) {
        setUser(data.user);
        setLoading(false);
      }

      return { error };
    } catch (error) {
      return { error: error as Error };
    }
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  const refreshSubscription = async () => {
    if (!user) return;

    const { data } = await supabase
      .from('business_subscriptions')
      .select('*')
      .eq('user_id', user.id)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    setSubscription(data ?? null);
  };

  const refreshProfile = async () => {
    if (!user) return;
    setProfileLoadFailed(false);
    setLoading(true);
    await fetchUserData(user.id);
  };

  const value = {
    user,
    profile,
    subscription,
    verification,
    loading,
    profileLoadFailed,
    profileFetching,
    refreshProfile,
    signUp,
    signIn,
    signOut,
    refreshSubscription,
  };

  return (
    <BusinessAuthContext.Provider value={value}>
      {children}
    </BusinessAuthContext.Provider>
  );
}

// The context's hook lives beside its provider, as React's docs show.
// eslint-disable-next-line react-refresh/only-export-components
export function useBusinessAuth() {
  const context = useContext(BusinessAuthContext);
  if (context === undefined) {
    throw new Error('useBusinessAuth must be used within a BusinessAuthProvider');
  }
  return context;
}
