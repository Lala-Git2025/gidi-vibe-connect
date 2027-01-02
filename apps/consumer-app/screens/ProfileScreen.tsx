import { StatusBar } from 'expo-status-bar';
import { StyleSheet, Text, View, ScrollView, TouchableOpacity, Modal, TextInput, Alert, ActivityIndicator, KeyboardAvoidingView, Platform, Keyboard, Pressable, Switch, Linking, Image, Animated, Easing, Share } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts, Orbitron_700Bold, Orbitron_900Black } from '@expo-google-fonts/orbitron';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { LinearGradient } from 'expo-linear-gradient';
import * as Application from 'expo-application';
import * as Device from 'expo-device';
import * as Updates from 'expo-updates';
import { supabase } from '../config/supabase';
import { SUPPORT_EMAIL, supportMailto } from '../lib/support';
import { PAUSE_EXPLAINER, announceAccountPaused, signOutEverywhere, type LeavingReason } from '../lib/accountPause';
import { DeleteAccountPage } from '../components/DeleteAccountPage';
import { TERMS_URL } from '../lib/terms';
import { useTabRootBack } from '../lib/useTabRootBack';
import { EMAIL_CONFIRMED_URL, isEmailNotConfirmed, resendConfirmation } from '../lib/confirmEmail';
import * as ImagePicker from 'expo-image-picker';
import { useTheme, polished } from '../contexts/ThemeContext';
import { Feather, Ionicons } from '@expo/vector-icons';
import { PostGrid, GridPost } from '../components/PostGrid';
import { ProfileSheet, type ProfileSheetStart } from '../components/ProfileSheet';
import { useCreatePostModal } from '../contexts/CreatePostModalContext';
import { useStoryCreator } from '../contexts/StoryCreatorContext';
import { setIsPrivate } from '../lib/social';
import { useTabBarSpace } from '../lib/useTabBarSpace';

// Helper function to convert hex color to rgba
const hexToRgba = (hex: string, opacity: number): string => {
  // Remove the '#' if present
  const color = hex.replace('#', '');

  // Convert hex to RGB
  const r = parseInt(color.substring(0, 2), 16);
  const g = parseInt(color.substring(2, 4), 16);
  const b = parseInt(color.substring(4, 6), 16);

  // Return rgba string
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
};

// badge_definitions.requirement_type, as a badge's goal reads on screen.
const REQUIREMENT_LABELS: Record<string, [one: string, many: string]> = {
  checkins: ['venue visit', 'venue visits'],
  events: ['event', 'events'],
  reviews: ['review', 'reviews'],
  photos: ['photo', 'photos'],
  posts: ['post', 'posts'],
};

const requirementLabel = (type: string, count: number) => {
  const label = REQUIREMENT_LABELS[type];
  if (!label) return `${count} ${type.replace(/_/g, ' ')}`;
  return `${count} ${count === 1 ? label[0] : label[1]}`;
};

const PROFILE_TAB_LABELS = {
  posts: 'Posts',
  saved: 'Saved',
  stats: 'Stats',
  badges: 'Badges',
} as const;

// Bios are capped at Instagram's 150 characters: a line or two about yourself,
// and the edit box is sized to show all of it without scrolling.
const BIO_MAX = 150;

export default function ProfileScreen() {
  // Android's back button: Home after a tab-bar tap, else back to the opener.
  useTabRootBack();
  // Load Orbitron font
  const [fontsLoaded] = useFonts({
    Orbitron_700Bold,
    Orbitron_900Black,
  });

  // Get theme context
  const { themeMode, setThemeMode, colors, activeTheme } = useTheme();
  const tabBarSpace = useTabBarSpace();
  const insets = useSafeAreaInsets();

  // Auth state
  const [isGuest, setIsGuest] = useState(true);
  const [user, setUser] = useState<any>(null);
  const [authReady, setAuthReady] = useState(false);
  const [authModalVisible, setAuthModalVisible] = useState(false);
  const [authMode, setAuthMode] = useState<'signin' | 'signup' | 'forgot'>('signin');
  const [loading, setLoading] = useState(false);

  // Form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [username, setUsername] = useState('');
  const [agreedToTerms, setAgreedToTerms] = useState(false);

  // Settings state
  const [settingsModalVisible, setSettingsModalVisible] = useState(false);
  // Delete Account is a page inside the Settings sheet, not a second Modal:
  // iOS shows one Modal at a time from the root.
  const [settingsPage, setSettingsPage] = useState<'main' | 'delete'>('main');
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [isPrivate, setIsPrivateState] = useState(false);

  // Keyboard state for auth modal
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  useEffect(() => {
    const showSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow',
      (e) => setKeyboardHeight(e.endCoordinates.height)
    );
    const hideSub = Keyboard.addListener(
      Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide',
      () => setKeyboardHeight(0)
    );
    return () => { showSub.remove(); hideSub.remove(); };
  }, []);

  // Edit profile state
  const [editProfileModalVisible, setEditProfileModalVisible] = useState(false);
  const [editName, setEditName] = useState('');
  const [editBio, setEditBio] = useState('');
  const bioInputRef = useRef<TextInput>(null);

  // Avatar + profile data state
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [profileName, setProfileName] = useState('');
  const [profileBio, setProfileBio] = useState('');
  const [profileUsername, setProfileUsername] = useState('');

  // Gamification state
  const [userStats, setUserStats] = useState({
    venues_visited: 0,
    events_attended: 0,
    reviews_written: 0,
    photos_uploaded: 0,
    posts_created: 0,
    xp: 0,
    level: 1,
  });
  const [userBadges, setUserBadges] = useState<Array<{
    id: string;
    name: string;
    description: string;
    icon: string;
    category: string;
    earned_at: string;
  }>>([]);
  // Posts & follower stats for profile grid
  const [userPosts, setUserPosts] = useState<GridPost[]>([]);
  const [savedPosts, setSavedPosts] = useState<GridPost[]>([]);
  const [followerCount, setFollowerCount] = useState(0);
  const [followingCount, setFollowingCount] = useState(0);
  const [profileTab, setProfileTab] = useState<'posts' | 'saved' | 'stats' | 'badges'>('posts');
  // Your followers or following, opened from the counts. Null while closed.
  const [profileSheet, setProfileSheet] = useState<ProfileSheetStart | null>(null);
  // Tapping Posts scrolls down to the tab row above the grid.
  const scrollRef = useRef<ScrollView>(null);
  const tabsY = useRef(0);
  const { open: openComposer } = useCreatePostModal();
  const { open: openStoryCreator } = useStoryCreator();

  // Open the app-level composer with this screen's refresh callback wired in.
  const handleOpenComposer = () =>
    openComposer({
      onPostCreated: () => {
        if (user) {
          fetchUserPosts(user.id);
          fetchUserStats(user.id);
        }
      },
    });

  // "New Vibe" launches the story creator. The new story shows up in My Vibe
  // on Home (StorySection refetches on focus).
  const handleOpenVibeCreator = () => openStoryCreator();

  const [allBadges, setAllBadges] = useState<Array<{
    id: string;
    name: string;
    description: string;
    icon: string;
    category: string;
    requirement_type: string;
    requirement_value: number;
  }>>([]);

  // Check authentication status — single source of truth
  useEffect(() => {
    // Get initial session first, then listen for changes
    supabase.auth.getSession().then(({ data: { session } }) => {
      const currentUser = session?.user ?? null;
      setUser(currentUser);
      setIsGuest(!currentUser);
      setAuthReady(true);

      if (currentUser) {
        fetchAvatar(currentUser.id);
        fetchUserStats(currentUser.id);
        fetchUserBadges(currentUser.id);
        fetchUserPosts(currentUser.id);
        fetchFollowCounts(currentUser.id);
      }
      fetchAllBadges();
    });

    // Listen for subsequent auth changes (sign in, sign out)
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const currentUser = session?.user ?? null;
      setUser(currentUser);
      setIsGuest(!currentUser);
      setAuthReady(true);

      if (currentUser) {
        fetchAvatar(currentUser.id);
        fetchUserStats(currentUser.id);
        fetchUserBadges(currentUser.id);
        fetchUserPosts(currentUser.id);
        fetchFollowCounts(currentUser.id);
      } else {
        // Clear data on sign out
        setAvatarUrl(null);
        setProfileName('');
        setProfileBio('');
        setProfileUsername('');
        setUserStats({
          venues_visited: 0, events_attended: 0, reviews_written: 0,
          photos_uploaded: 0, posts_created: 0, xp: 0, level: 1,
        });
        setUserBadges([]);
        setUserPosts([]);
        setFollowerCount(0);
        setFollowingCount(0);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  // Re-fetch stats and posts whenever the Profile tab comes into focus
  useFocusEffect(
    useCallback(() => {
      supabase.auth.getSession().then(({ data: { session } }) => {
        const u = session?.user ?? null;
        if (u) {
          fetchUserStats(u.id);
          fetchUserBadges(u.id);
          fetchUserPosts(u.id);
          fetchFollowCounts(u.id);
        }
      });
    }, [])
  );

  const fetchUserStats = async (userId: string) => {
    try {
      // Count posts and photos directly from social_posts (always accurate)
      const [{ count: postsCount }, { count: photosCount }] = await Promise.all([
        supabase
          .from('social_posts')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId),
        supabase
          .from('social_posts')
          .select('*', { count: 'exact', head: true })
          .eq('user_id', userId)
          .not('media_urls', 'is', null),
      ]);

      // Try user_stats for venue/event/review counts (these need manual tracking)
      const { data } = await supabase
        .from('user_stats')
        .select('venues_visited, events_attended, reviews_written, xp, level')
        .eq('user_id', userId)
        .single();

      setUserStats({
        venues_visited: data?.venues_visited || 0,
        events_attended: data?.events_attended || 0,
        reviews_written: data?.reviews_written || 0,
        photos_uploaded: photosCount ?? 0,
        posts_created: postsCount ?? 0,
        xp: data?.xp || 0,
        level: data?.level || 1,
      });
    } catch (error) {
      console.log('Error fetching user stats:', error);
    }
  };

  // badge_definitions is the one badge catalogue: user_badges references it
  // and check_and_award_badges awards from it (audit SCH-001). The app used
  // to try a second table, `badges`, first; that embed failed on every load,
  // and the earned list read `icon`, a column badge_definitions does not have.
  const fetchUserBadges = async (userId: string) => {
    try {
      const { data, error } = await supabase
        .from('user_badges')
        .select('id, earned_at, badge_definitions ( id, name, description, icon_emoji, category )')
        .eq('user_id', userId)
        .order('earned_at', { ascending: false });
      if (error) throw error;

      setUserBadges(
        (data ?? [])
          .filter((ub: any) => ub.badge_definitions)
          .map((ub: any) => ({
            id: ub.badge_definitions.id,
            name: ub.badge_definitions.name,
            description: ub.badge_definitions.description ?? '',
            icon: ub.badge_definitions.icon_emoji ?? '',
            category: ub.badge_definitions.category,
            earned_at: ub.earned_at,
          })),
      );
    } catch (error) {
      console.log('Error fetching user badges:', error);
    }
  };

  const fetchAllBadges = async () => {
    try {
      const { data, error } = await supabase
        .from('badge_definitions')
        .select('id, name, description, icon_emoji, category, requirement_type, requirement_count')
        .eq('is_active', true)
        .not('requirement_count', 'is', null)
        .order('requirement_count', { ascending: true });
      if (error) throw error;

      setAllBadges(
        (data ?? []).map((b: any) => ({
          id: b.id,
          name: b.name,
          description: b.description ?? '',
          icon: b.icon_emoji ?? '',
          category: b.category,
          requirement_type: b.requirement_type,
          requirement_value: b.requirement_count,
        })),
      );
    } catch (error) {
      console.log('Error fetching all badges:', error);
    }
  };

  // Helper function to increment a stat and award XP
  const incrementStat = async (
    statName: 'venues_visited' | 'events_attended' | 'reviews_written' | 'photos_uploaded' | 'posts_created',
    xpAmount: number = 10
  ) => {
    if (!user) return;

    try {
      // Update the stat in the database
      const { error } = await supabase.rpc('increment_user_stat', {
        p_user_id: user.id,
        p_stat_name: statName,
        p_xp_amount: xpAmount,
      });

      if (error) {
        console.log('Error incrementing stat:', error);
        return;
      }

      // Refresh stats
      fetchUserStats(user.id);
      fetchUserBadges(user.id);
    } catch (error) {
      console.log('Error incrementing stat:', error);
    }
  };

  const fetchUserPosts = async (userId: string) => {
    try {
      const { data } = await supabase
        .from('social_posts')
        .select('id, content, media_urls, created_at, likes_count, comments_count, user_id')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(30);
      setUserPosts((data as GridPost[]) ?? []);
    } catch (error) {
      console.log('Error fetching user posts:', error);
    }
  };

  const fetchSavedPosts = async (userId: string) => {
    try {
      // Join straight through the FK so we get the post fields without two trips.
      const { data } = await supabase
        .from('saved_posts')
        .select('created_at, post:social_posts(id, content, media_urls, created_at, likes_count, comments_count, user_id)')
        .eq('user_id', userId)
        .order('created_at', { ascending: false })
        .limit(60);
      const posts = (data ?? [])
        .map((row: any) => row.post)
        .filter(Boolean);
      setSavedPosts(posts as GridPost[]);
    } catch (error) {
      console.log('Error fetching saved posts:', error);
    }
  };

  const fetchFollowCounts = async (userId: string) => {
    try {
      // The cached columns hold accepted follows only, maintained by
      // trg_update_follow_counts. A COUNT over `follows` would include pending
      // requests, so a private account's follower total would climb with every
      // request it had not approved. Privacy loads from the same row.
      const { data } = await supabase
        .from('profiles')
        .select('follower_count, following_count, is_private')
        .eq('user_id', userId)
        .maybeSingle();
      setFollowerCount(data?.follower_count ?? 0);
      setFollowingCount(data?.following_count ?? 0);
      setIsPrivateState(Boolean(data?.is_private));
    } catch (error) {
      console.log('Error fetching follow counts:', error);
    }
  };

  const savePrivacy = async (next: boolean) => {
    if (!user) return;
    setIsPrivateState(next);
    try {
      await setIsPrivate(user.id, next);
    } catch (error) {
      console.log('Error updating account privacy:', error);
      setIsPrivateState(!next);
      Alert.alert('Could not save', 'Your account privacy was not changed. Please try again.');
    }
  };

  // Asks first and says what changes, as Instagram does: a switch alone
  // doesn't tell you what the other setting means. The Switch is controlled
  // by isPrivate, so it springs back if the person cancels.
  const handleTogglePrivate = (next: boolean) => {
    if (!user) return;
    Alert.alert(
      next ? 'Switch to a private account?' : 'Switch to a public account?',
      next
        ? 'Only followers you approve will see your posts, vibes, followers and following. People who already follow you will still see them.'
        : 'Anyone on Gidi Connect will see your posts, vibes, followers and following, and can follow you without asking.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: next ? 'Switch to private' : 'Switch to public', onPress: () => savePrivacy(next) },
      ],
    );
  };

  const fetchAvatar = async (userId: string) => {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('avatar_url, full_name, bio, username')
        .eq('user_id', userId)
        .single();

      if (data?.avatar_url) setAvatarUrl(data.avatar_url);
      if (data?.full_name) setProfileName(data.full_name);
      if (data?.bio) setProfileBio(data.bio);
      if (data?.username) setProfileUsername(data.username);
    } catch (error) {
      console.log('Error fetching profile:', error);
    }
  };

  const pickImage = async () => {
    if (isGuest) {
      Alert.alert('Sign In Required', 'Please sign in to upload a profile picture.');
      return;
    }

    // Android uses the system photo picker, which needs no permission (and
    // app.json blocks READ_MEDIA_*, so asking would always be denied there).
    if (Platform.OS !== 'android') {
      const { status } = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (status !== 'granted') {
        Alert.alert('Permission Required', 'Please allow access to your photo library to upload a profile picture.');
        return;
      }
    }

    // Launch image picker
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.8,
    });

    if (!result.canceled && result.assets[0]) {
      uploadAvatar(result.assets[0].uri);
    }
  };

  const uploadAvatar = async (uri: string) => {
    if (!user) return;

    setUploadingAvatar(true);
    try {
      // Get file extension
      const ext = uri.split('.').pop()?.toLowerCase() || 'jpg';
      const fileName = `${user.id}/avatar.${ext}`;

      // Fetch the image as blob
      const response = await fetch(uri);
      const blob = await response.blob();

      // Convert blob to array buffer
      const arrayBuffer = await new Response(blob).arrayBuffer();

      // Upload to Supabase Storage
      const { error: uploadError } = await supabase.storage
        .from('avatars')
        .upload(fileName, arrayBuffer, {
          contentType: `image/${ext}`,
          upsert: true,
        });

      if (uploadError) throw uploadError;

      // Get public URL
      const { data: { publicUrl } } = supabase.storage
        .from('avatars')
        .getPublicUrl(fileName);

      // Update profile with new avatar URL (upsert ensures it works even if profile row is missing)
      const { error: updateError } = await supabase
        .from('profiles')
        .upsert(
          { user_id: user.id, avatar_url: publicUrl },
          { onConflict: 'user_id' }
        );

      if (updateError) throw updateError;

      // Update local state
      setAvatarUrl(publicUrl + '?t=' + Date.now()); // Add timestamp to bust cache
      Alert.alert('Success', 'Profile picture updated!');
    } catch (error: any) {
      console.error('Upload error:', error);
      Alert.alert('Upload Failed', error.message || 'Failed to upload profile picture');
    } finally {
      setUploadingAvatar(false);
    }
  };

  const userName = isGuest ? "Guest User" : (profileName || user?.user_metadata?.full_name || user?.email || "User");
  const location = "Lagos, Nigeria";

  const stats = [
    { icon: "location-outline", label: "Venues Visited", value: userStats.venues_visited },
    { icon: "calendar-outline", label: "Events Attended", value: userStats.events_attended },
    { icon: "star-outline", label: "Reviews Written", value: userStats.reviews_written },
    { icon: "camera-outline", label: "Photos Uploaded", value: userStats.photos_uploaded },
  ];

  // Calculate XP required for next level
  const calculateXPForLevel = (level: number): number => {
    let xpNeeded = 100;
    for (let i = 1; i < level; i++) {
      xpNeeded += (i + 1) * 75;
    }
    return xpNeeded;
  };

  const calculateXPForPreviousLevel = (level: number): number => {
    if (level <= 1) return 0;
    return calculateXPForLevel(level - 1);
  };

  const currentLevel = userStats.level;
  const currentXP = userStats.xp;
  const xpForCurrentLevel = calculateXPForPreviousLevel(currentLevel);
  const xpForNextLevel = calculateXPForLevel(currentLevel);
  const xpProgress = currentXP - xpForCurrentLevel;
  const xpNeeded = xpForNextLevel - xpForCurrentLevel;
  const xpPercentage = xpNeeded > 0 ? Math.min((xpProgress / xpNeeded) * 100, 100) : 0;

  // Auth handlers
  const handleSignIn = async () => {
    if (!email || !password) {
      Alert.alert('Error', 'Please fill in all fields');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({
        email,
        password,
      });

      if (error) {
        if (isEmailNotConfirmed(error)) {
          Alert.alert(
            'Confirm your email first',
            `Open the link we sent to ${email.trim()} when you signed up, then sign in here.`,
            [
              { text: 'OK', style: 'cancel' },
              { text: 'Send it again', onPress: () => resendConfirmation(email) },
            ],
          );
          return;
        }
        throw error;
      }

      Alert.alert('Success', 'Welcome back!');
      setAuthModalVisible(false);
      setEmail('');
      setPassword('');
    } catch (error: any) {
      Alert.alert('Sign In Failed', error.message || 'Invalid email or password');
    } finally {
      setLoading(false);
    }
  };

  const handleSignUp = async () => {
    if (!email || !password || !fullName || !username) {
      Alert.alert('Error', 'Please fill in all fields');
      return;
    }

    if (password.length < 6) {
      Alert.alert('Error', 'Password must be at least 6 characters');
      return;
    }

    // Validate username format
    if (username.length < 3) {
      Alert.alert('Error', 'Username must be at least 3 characters');
      return;
    }

    if (!/^[a-zA-Z0-9_]+$/.test(username)) {
      Alert.alert('Error', 'Username can only contain letters, numbers, and underscores');
      return;
    }

    if (!agreedToTerms) {
      Alert.alert('One more step', 'Please confirm that you are 18 or older and agree to the Terms of Service.');
      return;
    }

    setLoading(true);
    try {
      console.log('Attempting sign up for:', email);
      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          // A web page, not the app: the link is often opened on another
          // device, and it only has to confirm the address.
          emailRedirectTo: EMAIL_CONFIRMED_URL,
          data: {
            full_name: fullName,
            username: username.toLowerCase(),
            // Recorded server-side by handle_new_user with the time and the
            // current Terms version; see lib/terms.ts.
            terms_accepted: true,
          }
        }
      });

      console.log('Sign up response:', { data, error });

      if (error) {
        console.error('Sign up error:', error);
        throw error;
      }

      // Check if user was created (some Supabase configs auto-confirm)
      if (data?.user) {
        if (data.user.identities && data.user.identities.length === 0) {
          // User already exists
          Alert.alert('Account Exists', 'An account with this email already exists. Please sign in instead.');
        } else if (data.session) {
          // Auto-confirmed, user is signed in
          Alert.alert('Welcome!', 'Your account has been created and you are now signed in.');
          setAuthModalVisible(false);
          setEmail('');
          setPassword('');
          setFullName('');
          setUsername('');
        } else {
          // Email confirmation required. Leave the sheet on Sign In with the
          // address filled in, which is the next thing they will need.
          Alert.alert(
            'Check your email',
            `We sent a confirmation link to ${email.trim()}. Open it, then come back and sign in.`,
          );
          setAuthMode('signin');
          setPassword('');
          setFullName('');
          setUsername('');
          setAgreedToTerms(false);
        }
      }
    } catch (error: any) {
      console.error('Sign up catch error:', error);
      const errorMessage = error.message || 'Failed to create account';
      // Provide more helpful error messages
      if (errorMessage.includes('already registered')) {
        Alert.alert('Account Exists', 'An account with this email already exists. Please sign in instead.');
      } else if (errorMessage.includes('Invalid email')) {
        Alert.alert('Invalid Email', 'Please enter a valid email address.');
      } else if (errorMessage.includes('weak password')) {
        Alert.alert('Weak Password', 'Please use a stronger password with at least 6 characters.');
      } else {
        Alert.alert('Sign Up Failed', errorMessage);
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSignOut = () => {
    Alert.alert('Sign out?', 'You can sign back in any time.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          try {
            // This phone only: the default scope ('global') also signs the
            // account out on every other device.
            const { error } = await supabase.auth.signOut({ scope: 'local' });
            if (error) throw error;
            setSettingsModalVisible(false);
          } catch (error: any) {
            Alert.alert('Error', error.message || 'Failed to sign out');
          }
        },
      },
    ]);
  };

  const handleForgotPassword = async () => {
    if (!email) {
      Alert.alert('Error', 'Please enter your email address');
      return;
    }

    setLoading(true);
    try {
      // Supabase hosts no reset page: without redirectTo the link lands on the
      // project's Site URL. The landing site's page sets the new password.
      // The URL must be listed under Auth → URL Configuration → Redirect URLs.
      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo: 'https://www.gidiconnect.com/reset-password',
      });

      if (error) throw error;

      Alert.alert(
        'Reset Email Sent',
        'If an account with that email exists, you will receive a password reset link shortly. Check your inbox and spam folder.',
        [{ text: 'OK', onPress: () => setAuthMode('signin') }]
      );
    } catch (error: any) {
      console.error('Forgot password error:', error);
      Alert.alert('Error', error.message || 'Failed to send reset email');
    } finally {
      setLoading(false);
    }
  };

  // ── The counts under the profile header ─────────────────────────────
  const showMyPosts = () => {
    setProfileTab('posts');
    scrollRef.current?.scrollTo({ y: Math.max(tabsY.current - 12, 0), animated: true });
  };

  const openMyList = (list: 'followers' | 'following') => {
    if (!user) return;
    setProfileSheet({ userId: user.id, list, name: userName });
  };

  const openAuthModal = (mode: 'signin' | 'signup' | 'forgot') => {
    setAuthMode(mode);
    setAuthModalVisible(true);
  };

  // Settings handlers
  const openSettings = () => {
    setSettingsPage('main');
    setSettingsModalVisible(true);
  };

  const closeSettings = () => {
    setSettingsModalVisible(false);
    setSettingsPage('main');
  };

  const handleEditProfile = () => {
    if (isGuest) {
      Alert.alert('Sign In Required', 'Please sign in to edit your profile.');
      return;
    }
    setEditName(profileName || user?.user_metadata?.full_name || '');
    setEditBio(profileBio);
    setEditProfileModalVisible(true);
    setSettingsModalVisible(false);
  };

  const handleSaveProfile = async () => {
    if (!editName.trim()) {
      Alert.alert('Error', 'Please enter your name');
      return;
    }

    setLoading(true);
    try {
      const { error } = await supabase.auth.updateUser({
        data: { full_name: editName.trim() }
      });

      if (error) throw error;

      // Update profile in profiles table. Its error used to go unchecked, so a
      // bio that failed to save still reported "Profile updated".
      const bio = editBio.trim().slice(0, BIO_MAX);
      const { error: profileError } = await supabase
        .from('profiles')
        .update({ full_name: editName.trim(), bio })
        .eq('user_id', user.id);

      if (profileError) throw profileError;

      setProfileName(editName.trim());
      setProfileBio(bio);
      Alert.alert('Success', 'Profile updated successfully');
      setEditProfileModalVisible(false);
    } catch (error: any) {
      Alert.alert('Error', error.message || 'Failed to update profile');
    } finally {
      setLoading(false);
    }
  };

  // Testers asked for a break that isn't deleting. The database hides a
  // paused account from everyone else (migration
  // account_pause_and_leaving_reasons); signing in again shows
  // AccountPausedGate, which offers Reactivate.
  const handlePauseAccount = () => {
    if (isGuest) return;
    Alert.alert(
      'Pause your account?',
      `${PAUSE_EXPLAINER}\n\nYou'll be signed out on all your devices. To come back, sign in again and tap Reactivate.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Pause account',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase.rpc('pause_account');
              if (error) throw error;
              const signedOut = await signOutEverywhere(supabase.auth);
              closeSettings();
              if (signedOut === 'failed') {
                // Paused, but this phone is still signed in: the paused
                // screen takes over, and its Sign out can try again.
                announceAccountPaused();
                return;
              }
              Alert.alert('Account paused', 'Sign in whenever you want to come back.');
            } catch (error: any) {
              console.log('pause_account failed:', error?.message ?? error);
              Alert.alert("Couldn't pause your account", 'Check your connection and try again.');
            }
          },
        },
      ],
    );
  };

  // Opens the delete page, which offers pausing first.
  const handleDeleteAccount = () => {
    if (isGuest) {
      Alert.alert('No Account', 'You are not signed in.');
      return;
    }
    setSettingsPage('delete');
  };

  const confirmDeleteAccount = (reason: LeavingReason | null) => {
    Alert.alert(
      'Delete your account for good?',
      'Your profile, posts, vibes, comments, follows and photos will be deleted. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            setDeletingAccount(true);
            try {
              // The reason is copied, without the account, into
              // account_deletions when the profile row goes. Null clears one
              // left by an earlier attempt. It must never block the deletion.
              const { error: reasonError } = await supabase.rpc('set_leaving_reason', { p_reason: reason });
              if (reasonError) console.log('leaving reason not saved:', reasonError.message);

              // Calls the delete-account edge function which:
              //   1. Verifies the caller's JWT
              //   2. Removes their files from avatars/social-media/stories buckets
              //   3. Calls supabase.auth.admin.deleteUser → cascades through
              //      profiles + every FK-linked row
              const { data, error } = await supabase.functions.invoke('delete-account', {
                method: 'POST',
              });

              if (error) {
                console.error('delete-account error:', error);
                Alert.alert(
                  'Error',
                  'We couldn\'t delete your account. Please try again, or contact support.',
                );
                return;
              }
              if (data?.error) {
                Alert.alert('Error', data.error);
                return;
              }

              // The auth session is now invalid server-side; force a local sign-out
              // so the app clears state and routes back to the sign-in screen.
              await supabase.auth.signOut();
              closeSettings();
              Alert.alert(
                'Account Deleted',
                'Your account and data have been permanently deleted.',
              );
            } catch (error: any) {
              console.error('delete-account exception:', error);
              Alert.alert('Error', error?.message || 'Failed to delete account');
            } finally {
              setDeletingAccount(false);
            }
          }
        }
      ]
    );
  };

  // The old handler didn't wait for openURL, so on a phone with no email app
  // set up the tap did nothing at all. Now a failure shows the address.
  const handleContactSupport = async () => {
    const url = supportMailto({
      appVersion: Application.nativeApplicationVersion,
      updateId: Updates.updateId,
      platform: Platform.OS,
      osVersion: Platform.Version,
      device: Device.modelName,
      accountId: user?.id ?? null,
    });
    try {
      await Linking.openURL(url);
    } catch (error) {
      console.log('Could not open an email app:', error);
      Alert.alert(
        'No email app found',
        `Write to us at ${SUPPORT_EMAIL} from any email app, and we'll get back to you.`,
        [
          { text: 'Share address', onPress: () => { Share.share({ message: SUPPORT_EMAIL }).catch(() => {}); } },
          { text: 'OK', style: 'cancel' },
        ],
      );
    }
  };

  const handlePrivacyPolicy = () => {
    Linking.openURL('https://gidiconnect.com/privacy');
  };

  const handleTermsOfService = () => {
    Linking.openURL('https://gidiconnect.com/terms');
  };

  // Slow rotating gold ring around the avatar (mirrors polished kit).
  // 10s loop + counter-rotating inner photo so the image doesn't spin.
  // Profile avatar is intentionally static — gold ring + photo, no rotation.

  // Before the early return: a hook that runs only once fonts and auth are
  // ready changes the hook count between renders, and React throws.
  const styles = useMemo(() => getStyles(colors), [colors]);

  if (!fontsLoaded || !authReady) {
    return null;
  }

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style={activeTheme === 'dark' ? 'light' : 'dark'} />
      <ScrollView ref={scrollRef} style={styles.scrollView} contentContainerStyle={{ paddingBottom: tabBarSpace }}>
        {/* Top chrome — settings button floats top-right */}
        <View style={styles.topChrome}>
          <View style={{ width: 36 }} />
          <TouchableOpacity accessibilityRole="button" accessibilityLabel="Settings" style={styles.heroChromeBtn} hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }} onPress={openSettings}>
            <Ionicons name="settings-outline" size={17} color={colors.text} />
          </TouchableOpacity>
        </View>

        {/* Profile Header */}
        <View style={styles.profileHeader}>
          {/* Avatar — static gold gradient ring + still photo (no rotation) */}
          <View style={styles.avatarRingWrap}>
            <View style={styles.avatarRing}>
              <LinearGradient
                colors={polished.creatorRingStops as unknown as readonly [string, string, ...string[]]}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={StyleSheet.absoluteFillObject}
              />
            </View>
            <View style={styles.avatarInnerSpin}>
              <TouchableOpacity
                style={styles.avatar}
                onPress={pickImage}
                disabled={uploadingAvatar}
                activeOpacity={0.85}
              >
                {uploadingAvatar ? (
                  <ActivityIndicator size="large" color={colors.primary} />
                ) : avatarUrl ? (
                  <Image source={{ uri: avatarUrl }} style={styles.avatarImage} />
                ) : (
                  <Ionicons name="person-outline" size={48} color={polished.goldMid} />
                )}
              </TouchableOpacity>
            </View>
            {!isGuest && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Change profile photo"
                onPress={pickImage}
                disabled={uploadingAvatar}
                style={styles.avatarEditBadge}
              >
                <Ionicons name="camera-outline" size={14} color="#18181B" />
              </TouchableOpacity>
            )}
          </View>

          {/* User Info */}
          <Text style={styles.userName}>{userName}</Text>
          {!isGuest && profileUsername ? (
            <Text style={styles.userUsername}>@{profileUsername}</Text>
          ) : null}
          <Text style={styles.userLocation}>{location}</Text>
          {!isGuest && profileBio ? (
            <Text style={styles.userBio}>{profileBio}</Text>
          ) : null}

          {/* Actions — guests get Sign In/Up; signed-in users get Edit Profile + New Vibe */}
          <View style={styles.actionRow}>
            {isGuest ? (
              <>
                <TouchableOpacity
                  style={styles.actionRowGoldBtn}
                  onPress={() => openAuthModal('signin')}
                  activeOpacity={0.85}
                >
                  <LinearGradient
                    colors={['#FDE047', '#EAB308']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0, y: 1 }}
                    style={styles.actionRowGoldGradient}
                  >
                    <Text style={styles.actionRowGoldText}>Sign In</Text>
                  </LinearGradient>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionRowOutlineBtn}
                  onPress={() => openAuthModal('signup')}
                  activeOpacity={0.85}
                >
                  <Text style={styles.actionRowOutlineText}>Sign Up</Text>
                </TouchableOpacity>
              </>
            ) : (
              <>
                <TouchableOpacity
                  style={styles.actionRowGoldBtn}
                  onPress={handleEditProfile}
                  activeOpacity={0.85}
                >
                  <LinearGradient
                    colors={['#FDE047', '#EAB308']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0, y: 1 }}
                    style={styles.actionRowGoldGradient}
                  >
                    <Text style={styles.actionRowGoldText}>Edit Profile</Text>
                  </LinearGradient>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.actionRowOutlineBtn}
                  onPress={handleOpenVibeCreator}
                  activeOpacity={0.85}
                >
                  <Ionicons name="camera-outline" size={16} color="#fff" style={{ marginRight: 6 }} />
                  <Text style={styles.actionRowOutlineText}>New Vibe</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </View>

        {/* Follower Stats Row — gold-tinted bordered card. Each count opens
            what it counts: Posts scrolls to the grid, Followers and Following
            open the lists (components/ProfileSheet.tsx). */}
        {!isGuest && (
          <View style={styles.statsCardWrap}>
            <View style={styles.statsCard}>
              <TouchableOpacity
                style={styles.statsCardItem}
                onPress={showMyPosts}
                activeOpacity={0.6}
                accessibilityRole="button"
                accessibilityLabel={`${userStats.posts_created} posts`}
                accessibilityHint="Scrolls to your posts"
              >
                {/* The real count. The grid below holds the newest 30, so its
                    length stopped at 30. */}
                <Text style={[styles.statsCardNum, styles.statsCardNumGold]}>
                  {userStats.posts_created.toLocaleString()}
                </Text>
                {/* Counts posts; a vibe is a story everywhere else in the app,
                    and another person's profile calls this number Posts. */}
                <Text style={styles.statsCardLabel}>Posts</Text>
              </TouchableOpacity>
              <View style={styles.statsCardDivider} />
              <TouchableOpacity
                style={styles.statsCardItem}
                onPress={() => openMyList('followers')}
                activeOpacity={0.6}
                accessibilityRole="button"
                accessibilityLabel={`${followerCount} followers`}
                accessibilityHint="Shows who follows you"
              >
                <Text style={styles.statsCardNum}>{followerCount.toLocaleString()}</Text>
                <Text style={styles.statsCardLabel}>Followers</Text>
              </TouchableOpacity>
              <View style={styles.statsCardDivider} />
              <TouchableOpacity
                style={styles.statsCardItem}
                onPress={() => openMyList('following')}
                activeOpacity={0.6}
                accessibilityRole="button"
                accessibilityLabel={`${followingCount} following`}
                accessibilityHint="Shows who you follow"
              >
                <Text style={styles.statsCardNum}>{followingCount.toLocaleString()}</Text>
                <Text style={styles.statsCardLabel}>Following</Text>
              </TouchableOpacity>
            </View>
          </View>
        )}

        {/* Profile Tab Switcher: Posts / Saved / Stats / Badges */}
        {!isGuest && (
          <View style={styles.profileTabs} onLayout={(e) => { tabsY.current = e.nativeEvent.layout.y; }}>
            {(['posts', 'saved', 'stats', 'badges'] as const).map((t) => {
              const active = profileTab === t;
              const iconName =
                t === 'posts' ? (active ? 'grid' : 'grid-outline') :
                t === 'saved' ? (active ? 'bookmark' : 'bookmark-outline') :
                t === 'stats' ? (active ? 'bar-chart' : 'bar-chart-outline') :
                                (active ? 'medal' : 'medal-outline');
              const inner = (
                <Ionicons
                  name={iconName as any}
                  size={20}
                  color={active ? '#18181B' : colors.textSecondary}
                />
              );
              const handleTabPress = () => {
                setProfileTab(t);
                if (t === 'saved' && user) fetchSavedPosts(user.id);
              };
              // Icon-only, so a screen reader needs the name and which is open.
              const a11y = {
                accessibilityRole: 'tab' as const,
                accessibilityLabel: PROFILE_TAB_LABELS[t],
                accessibilityState: { selected: active },
              };
              return active ? (
                <TouchableOpacity
                  key={t}
                  {...a11y}
                  onPress={handleTabPress}
                  style={styles.profileTabActiveWrap}
                  activeOpacity={0.85}
                >
                  <LinearGradient
                    colors={['#FDE047', '#EAB308']}
                    start={{ x: 0, y: 0 }}
                    end={{ x: 0, y: 1 }}
                    style={styles.profileTabActiveGradient}
                  >
                    {inner}
                  </LinearGradient>
                </TouchableOpacity>
              ) : (
                <TouchableOpacity
                  key={t}
                  {...a11y}
                  onPress={handleTabPress}
                  style={styles.profileTab}
                  activeOpacity={0.7}
                >
                  {inner}
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Posts Grid (Instagram-style) */}
        {!isGuest && profileTab === 'posts' && (
          <View style={{ marginBottom: 24 }}>
            {/* New Post button */}
            <TouchableOpacity
              style={styles.newPostButton}
              onPress={handleOpenComposer}
              activeOpacity={0.8}
            >
              <View style={styles.newPostIcon}>
                <Ionicons name="add" size={28} color={colors.primary} />
              </View>
              <Text style={styles.newPostText}>New Post</Text>
            </TouchableOpacity>

            <PostGrid
              posts={userPosts}
              emptyMessage="Share your first photo or post"
            />
          </View>
        )}

        {/* Saved Posts Grid */}
        {!isGuest && profileTab === 'saved' && (
          <View style={{ marginBottom: 24 }}>
            <PostGrid
              posts={savedPosts}
              emptyMessage="Posts you bookmark from the feed will show up here."
            />
          </View>
        )}

        {/* Your Stats + Level & Progress — shown on 'stats' tab or for guests */}
        {(isGuest || profileTab === 'stats') && (
        <>
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Your Stats</Text>
          <View style={styles.statsGrid}>
            {stats.map((stat, index) => (
              <View key={index} style={styles.statCard}>
                <View style={styles.statHeader}>
                  <Ionicons name={stat.icon as any} size={20} color={colors.primary} />
                  <Text style={styles.statLabel}>{stat.label}</Text>
                </View>
                <Text style={styles.statValue}>{stat.value}</Text>
              </View>
            ))}
          </View>
        </View>

        {/* Level & Progress */}
        <View style={styles.section}>
          <View style={styles.levelHeader}>
            <Text style={styles.sectionTitle}>Level & Progress</Text>
            <View style={styles.levelBadge}>
              <Text style={styles.levelBadgeText}>LEVEL {currentLevel}</Text>
            </View>
          </View>

          <View style={styles.progressCard}>
            <View style={styles.progressInfo}>
              <Text style={styles.progressText}>{xpProgress} / {xpNeeded} XP</Text>
              <Text style={styles.progressText}>{Math.round(xpPercentage)}%</Text>
            </View>
            <View style={styles.progressBar}>
              <View style={[styles.progressFill, { width: `${xpPercentage}%` }]} />
            </View>
            {isGuest && (
              <Text style={styles.progressMessage}>Sign in to start earning XP</Text>
            )}
          </View>
        </View>
        </>
        )}

        {/* Badges Tab content */}
        {!isGuest && profileTab === 'badges' && (
        <View style={styles.section}>
          <View style={styles.badgesHeader}>
            <Text style={styles.sectionTitle}>Badges</Text>
            <Text style={styles.badgeCount}>
              {userBadges.length} / {allBadges.length}
            </Text>
          </View>

          {userBadges.length > 0 ? (
            <View style={styles.badgesGrid}>
              {userBadges.map((badge) => (
                <View key={badge.id} style={styles.earnedBadgeCard}>
                  <Text style={styles.earnedBadgeIcon}>{badge.icon}</Text>
                  <Text style={styles.earnedBadgeName}>{badge.name}</Text>
                  <Text style={styles.earnedBadgeDesc}>{badge.description}</Text>
                </View>
              ))}
            </View>
          ) : (
            <View style={styles.badgesCard}>
              <View style={styles.badgeIconContainer}>
                <Ionicons name="trophy-outline" size={48} color={colors.textSecondary} />
              </View>
              <Text style={styles.badgeTitle}>No Badges Yet</Text>
              <Text style={styles.badgeMessage}>
                {isGuest
                  ? "Sign in and start exploring to earn badges"
                  : "Visit venues, write reviews, and attend events to earn badges"}
              </Text>
            </View>
          )}

          {/* Available Badges Preview */}
          {!isGuest && userBadges.length === 0 && allBadges.length > 0 && (
            <View style={styles.availableBadgesSection}>
              <Text style={styles.availableBadgesTitle}>Available Badges</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.availableBadgesScroll}>
                {allBadges.slice(0, 6).map((badge) => (
                  <View key={badge.id} style={styles.lockedBadgeCard}>
                    <Text style={styles.lockedBadgeIcon}>{badge.icon}</Text>
                    <Text style={styles.lockedBadgeName}>{badge.name}</Text>
                    <Text style={styles.lockedBadgeReq}>
                      {requirementLabel(badge.requirement_type, badge.requirement_value)}
                    </Text>
                  </View>
                ))}
              </ScrollView>
            </View>
          )}
        </View>
        )}

      </ScrollView>

      {/* Auth Modal */}
      <Modal
        visible={authModalVisible}
        animationType="slide"
        transparent={true}
        statusBarTranslucent
        onRequestClose={() => setAuthModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          {/* Backdrop — tap to dismiss modal */}
          <TouchableOpacity
            style={{ flex: 1 }}
            activeOpacity={1}
            onPress={() => { Keyboard.dismiss(); setAuthModalVisible(false); }}
          />

          <View style={[styles.modalContent, keyboardHeight > 0 && { marginBottom: keyboardHeight }]}>
            {/* Modal Header */}
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {authMode === 'signin' ? 'Welcome Back!' : authMode === 'signup' ? 'Create Account' : 'Reset Password'}
              </Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={() => setAuthModalVisible(false)}
                style={styles.closeButton}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>

            <Text style={styles.modalDescription}>
              {authMode === 'signin'
                ? 'Sign in to your account to continue'
                : authMode === 'signup'
                ? 'Join Gidi Vibe Connect and start exploring Lagos'
                : 'Enter your email to receive a password reset link'}
            </Text>

            {/* Form */}
            <ScrollView
              bounces={false}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="interactive"
              showsVerticalScrollIndicator={false}
              contentContainerStyle={{ paddingBottom: 40 }}
            >
              <View style={styles.form}>
                {authMode === 'signup' && (
                  <>
                    <View style={styles.inputContainer}>
                      <Text style={styles.inputLabel}>Full Name</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="John Doe"
                        placeholderTextColor={colors.textSecondary}
                        value={fullName}
                        onChangeText={setFullName}
                        autoCapitalize="words"
                      />
                    </View>
                    <View style={styles.inputContainer}>
                      <Text style={styles.inputLabel}>Username</Text>
                      <TextInput
                        style={styles.input}
                        placeholder="johndoe"
                        placeholderTextColor={colors.textSecondary}
                        value={username}
                        onChangeText={setUsername}
                        autoCapitalize="none"
                        autoCorrect={false}
                      />
                      <Text style={styles.inputHint}>Letters, numbers, and underscores only</Text>
                    </View>
                  </>
                )}

                <View style={styles.inputContainer}>
                  <Text style={styles.inputLabel}>Email</Text>
                  <TextInput
                    style={styles.input}
                    placeholder="you@example.com"
                    placeholderTextColor={colors.textSecondary}
                    value={email}
                    onChangeText={setEmail}
                    autoCapitalize="none"
                    keyboardType="email-address"
                  />
                </View>

                {authMode !== 'forgot' && (
                  <View style={styles.inputContainer}>
                    <Text style={styles.inputLabel}>Password</Text>
                    <TextInput
                      style={styles.input}
                      placeholder="••••••••"
                      placeholderTextColor={colors.textSecondary}
                      value={password}
                      onChangeText={setPassword}
                      secureTextEntry
                      autoCapitalize="none"
                    />
                  </View>
                )}

                {authMode === 'signin' && (
                  <TouchableOpacity onPress={() => setAuthMode('forgot')}>
                    <Text style={styles.forgotPasswordLink}>Forgot Password?</Text>
                  </TouchableOpacity>
                )}

                {authMode === 'signup' && (
                  <TouchableOpacity
                    style={styles.termsRow}
                    onPress={() => setAgreedToTerms((v) => !v)}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: agreedToTerms }}
                    accessibilityLabel="I'm 18 or older and I agree to the Terms of Service, including the Community rules"
                  >
                    <Ionicons
                      name={agreedToTerms ? 'checkbox' : 'square-outline'}
                      size={22}
                      color={agreedToTerms ? colors.primary : colors.textSecondary}
                    />
                    <Text style={styles.termsText}>
                      I'm 18 or older and I agree to the{' '}
                      <Text style={styles.termsLink} onPress={() => Linking.openURL(TERMS_URL)}>
                        Terms of Service
                      </Text>
                      , including the Community rules.
                    </Text>
                  </TouchableOpacity>
                )}

                <TouchableOpacity
                  style={[styles.submitButton, loading && styles.submitButtonDisabled]}
                  onPress={authMode === 'signin' ? handleSignIn : authMode === 'signup' ? handleSignUp : handleForgotPassword}
                  disabled={loading}
                >
                  {loading ? (
                    <ActivityIndicator color={colors.background} />
                  ) : (
                    <Text style={styles.submitButtonText}>
                      {authMode === 'signin' ? 'Sign In' : authMode === 'signup' ? 'Create Account' : 'Send Reset Link'}
                    </Text>
                  )}
                </TouchableOpacity>

                <View style={styles.switchModeContainer}>
                  {authMode === 'forgot' ? (
                    <>
                      <Text style={styles.switchModeText}>Remember your password? </Text>
                      <TouchableOpacity onPress={() => setAuthMode('signin')}>
                        <Text style={styles.switchModeLink}>Sign In</Text>
                      </TouchableOpacity>
                    </>
                  ) : (
                    <>
                      <Text style={styles.switchModeText}>
                        {authMode === 'signin' ? "Don't have an account? " : "Already have an account? "}
                      </Text>
                      <TouchableOpacity
                        onPress={() => setAuthMode(authMode === 'signin' ? 'signup' : 'signin')}
                      >
                        <Text style={styles.switchModeLink}>
                          {authMode === 'signin' ? 'Sign Up' : 'Sign In'}
                        </Text>
                      </TouchableOpacity>
                    </>
                  )}
                </View>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Settings Modal */}
      <Modal
        visible={settingsModalVisible}
        animationType="slide"
        transparent={true}
        // Android's back button steps back from the delete page first.
        onRequestClose={() => (settingsPage === 'delete' ? setSettingsPage('main') : closeSettings())}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.settingsModalContent}>
            {/* Settings Header */}
            <View style={styles.modalHeader}>
              {settingsPage === 'delete' ? (
                <View style={styles.settingsHeaderLeft}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Back to settings"
                    onPress={() => setSettingsPage('main')}
                    disabled={deletingAccount}
                    hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                    style={styles.settingsBackButton}
                  >
                    <Ionicons name="chevron-back" size={22} color={colors.text} />
                  </TouchableOpacity>
                  <Text style={styles.modalTitle}>Delete Account</Text>
                </View>
              ) : (
                <Text style={styles.modalTitle}>Settings</Text>
              )}
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close settings"
                onPress={closeSettings}
                disabled={deletingAccount}
                style={styles.closeButton}
              >
                <Ionicons name="close" size={20} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.settingsList}>
              {settingsPage === 'delete' && !isGuest ? (
                <DeleteAccountPage
                  onPause={handlePauseAccount}
                  onDelete={confirmDeleteAccount}
                  deleting={deletingAccount}
                />
              ) : (
              <>
              {/* Account Section */}
              {!isGuest && (
                <View style={styles.settingsSection}>
                  <Text style={styles.settingsSectionTitle}>Account</Text>

                  <TouchableOpacity style={styles.settingsItem} onPress={handleEditProfile}>
                    <Feather name="edit-2" size={18} color={colors.text} style={styles.settingsItemIcon} />
                    <Text style={styles.settingsItemText}>Edit Profile</Text>
                    <Text style={styles.settingsItemArrow}>›</Text>
                  </TouchableOpacity>

                  <View style={[styles.settingsItem, styles.settingsItemStack]}>
                    <View style={styles.settingsItemRow}>
                      <Ionicons name="lock-closed-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                      <Text style={styles.settingsItemText}>Private Account</Text>
                      <Switch
                        value={isPrivate}
                        onValueChange={handleTogglePrivate}
                        accessibilityLabel="Private account"
                        trackColor={{ false: colors.border, true: colors.primary }}
                        thumbColor={isPrivate ? colors.text : colors.textSecondary}
                      />
                    </View>
                    {/* Both settings are explained whichever is on, as
                        Instagram does: testers couldn't tell what the other
                        one meant. Keep this in step with can_view_post,
                        can_view_connections and the follows policy. */}
                    <View style={styles.privacyExplainer}>
                      <Text style={styles.privacyExplainerText}>
                        <Text style={styles.privacyExplainerLead}>Public: </Text>
                        anyone on Gidi Connect can see your posts, vibes, followers and following, and can follow you without asking. People browsing without an account can see your posts too.
                      </Text>
                      <Text style={styles.privacyExplainerText}>
                        <Text style={styles.privacyExplainerLead}>Private: </Text>
                        only followers you approve can see your posts, vibes, followers and following. People who already follow you stay.
                      </Text>
                      <Text style={styles.privacyExplainerText}>
                        <Text style={styles.privacyExplainerLead}>Always visible: </Text>
                        your name, username, photo, bio and follower counts, and comments you leave on other people’s public posts.
                      </Text>
                      <Text style={styles.privacyExplainerText}>
                        Either way, you can still choose Everyone, Followers or Friends for each post.
                      </Text>
                    </View>
                  </View>

                  {/* The June 2026 redesign dropped the Sign Out button from
                      the profile, leaving deleting the account as the only
                      way out of it. */}
                  <TouchableOpacity style={styles.settingsItem} onPress={handleSignOut} accessibilityRole="button" accessibilityLabel="Sign Out">
                    <Ionicons name="log-out-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                    <Text style={styles.settingsItemText}>Sign Out</Text>
                    <Text style={styles.settingsItemArrow}>›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.settingsItem}
                    onPress={handlePauseAccount}
                    accessibilityRole="button"
                    accessibilityLabel="Pause Account"
                    accessibilityHint="Hides your profile, posts and vibes until you sign back in. Nothing is deleted."
                  >
                    <Ionicons name="pause-circle-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.settingsItemText}>Pause Account</Text>
                      <Text style={styles.settingsItemHint}>Take a break. Nothing is deleted.</Text>
                    </View>
                    <Text style={styles.settingsItemArrow}>›</Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={styles.settingsItem}
                    onPress={handleDeleteAccount}
                    accessibilityRole="button"
                    accessibilityLabel="Delete Account"
                  >
                    <Ionicons name="trash-outline" size={18} color={colors.error} style={styles.settingsItemIcon} />
                    <Text style={[styles.settingsItemText, { color: colors.error }]}>Delete Account</Text>
                    <Text style={styles.settingsItemArrow}>›</Text>
                  </TouchableOpacity>
                </View>
              )}

              {/* Preferences Section */}
              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionTitle}>Preferences</Text>

                {/* Both old switches here were local state nothing read: the
                    app never uses device location, and notification
                    permission belongs to the phone. This row hands off to the
                    place that actually controls it. */}
                <TouchableOpacity
                  style={styles.settingsItem}
                  onPress={() => Linking.openSettings()}
                  accessibilityRole="button"
                  accessibilityLabel="Notifications. Opens your phone's settings for Gidi Connect."
                >
                  <Ionicons name="notifications-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingsItemText}>Notifications</Text>
                    <Text style={styles.settingsItemHint}>Turn them on or off in your phone's settings.</Text>
                  </View>
                  <Text style={styles.settingsItemArrow}>›</Text>
                </TouchableOpacity>

                {/* Theme Selection */}
                <View style={styles.settingsItem}>
                  <Ionicons name="color-palette-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingsItemText}>Appearance</Text>
                    <View style={styles.themeButtons}>
                      <TouchableOpacity
                        style={[styles.themeButton, themeMode === 'light' && styles.themeButtonActive]}
                        onPress={() => setThemeMode('light')}
                      >
                        <Text style={[styles.themeButtonText, themeMode === 'light' && styles.themeButtonTextActive]}>Light</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.themeButton, themeMode === 'dark' && styles.themeButtonActive]}
                        onPress={() => setThemeMode('dark')}
                      >
                        <Text style={[styles.themeButtonText, themeMode === 'dark' && styles.themeButtonTextActive]}>Dark</Text>
                      </TouchableOpacity>
                      <TouchableOpacity
                        style={[styles.themeButton, themeMode === 'auto' && styles.themeButtonActive]}
                        onPress={() => setThemeMode('auto')}
                      >
                        <Text style={[styles.themeButtonText, themeMode === 'auto' && styles.themeButtonTextActive]}>Auto</Text>
                      </TouchableOpacity>
                    </View>
                  </View>
                </View>
              </View>

              {/* Support Section */}
              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionTitle}>Support</Text>

                <TouchableOpacity
                  style={styles.settingsItem}
                  onPress={handleContactSupport}
                  accessibilityRole="button"
                  accessibilityLabel="Contact Support"
                  accessibilityHint={`Opens your email app to write to ${SUPPORT_EMAIL}`}
                >
                  <Ionicons name="mail-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                  <View style={{ flex: 1 }}>
                    <Text style={styles.settingsItemText}>Contact Support</Text>
                    <Text style={styles.settingsItemHint}>{SUPPORT_EMAIL}</Text>
                  </View>
                  <Text style={styles.settingsItemArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.settingsItem} onPress={handlePrivacyPolicy}>
                  <Ionicons name="lock-closed-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                  <Text style={styles.settingsItemText}>Privacy Policy</Text>
                  <Text style={styles.settingsItemArrow}>›</Text>
                </TouchableOpacity>

                <TouchableOpacity style={styles.settingsItem} onPress={handleTermsOfService}>
                  <Ionicons name="document-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                  <Text style={styles.settingsItemText}>Terms of Service</Text>
                  <Text style={styles.settingsItemArrow}>›</Text>
                </TouchableOpacity>
              </View>

              {/* App Info Section */}
              <View style={styles.settingsSection}>
                <Text style={styles.settingsSectionTitle}>About</Text>

                <View style={styles.settingsItem}>
                  <Ionicons name="phone-portrait-outline" size={18} color={colors.text} style={styles.settingsItemIcon} />
                  <Text style={styles.settingsItemText}>App Version</Text>
                  <Text style={styles.settingsItemValue}>{Application.nativeApplicationVersion ?? '1.0.0'}</Text>
                </View>
              </View>

              {/* Sign In Prompt for Guests */}
              {isGuest && (
                <View style={styles.guestPrompt}>
                  <Text style={styles.guestPromptText}>Sign in to access all features</Text>
                  <TouchableOpacity
                    style={styles.guestPromptButton}
                    onPress={() => {
                      setSettingsModalVisible(false);
                      openAuthModal('signin');
                    }}
                  >
                    <Text style={styles.guestPromptButtonText}>Sign In</Text>
                  </TouchableOpacity>
                </View>
              )}
              </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Edit Profile Modal. The bio box holds a whole bio (BIO_MAX characters)
          at a fixed height, so typing never makes it scroll inside itself or
          resize the sheet. It used to be 100 points tall with
          numberOfLines={3} (which caps Android at three lines), and past that
          every new line jumped the text, which read as the sheet shaking.
          Save is in the header, as in Create Post, where the keyboard can't
          cover it. */}
      <Modal
        visible={editProfileModalVisible}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setEditProfileModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          {/* Backdrop: a tap puts the keyboard away but keeps the sheet, so a
              stray tap can't throw away an edit. Screen readers close with the
              X instead. (A TouchableWithoutFeedback round the whole sheet made
              the form one element to VoiceOver, so its boxes couldn't be
              reached.) */}
          <Pressable style={styles.editBackdrop} onPress={Keyboard.dismiss} accessible={false} />

          <View style={styles.editSheet}>
            <View style={styles.editHeader}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Close"
                onPress={() => setEditProfileModalVisible(false)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={styles.editHeaderSide}
              >
                <Ionicons name="close" size={22} color={colors.text} />
              </TouchableOpacity>
              <Text style={styles.editTitle} accessibilityRole="header">Edit Profile</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Save changes"
                accessibilityState={{ disabled: loading, busy: loading }}
                onPress={handleSaveProfile}
                disabled={loading}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                style={[styles.editHeaderSide, styles.editHeaderSideEnd]}
              >
                {loading ? (
                  <ActivityIndicator color={colors.primary} />
                ) : (
                  <Text style={styles.editSave}>Save</Text>
                )}
              </TouchableOpacity>
            </View>

            <ScrollView
              contentContainerStyle={[styles.editBody, { paddingBottom: 16 + insets.bottom }]}
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
            >
              <View style={styles.inputContainer}>
                <Text style={styles.inputLabel}>Full Name</Text>
                <TextInput
                  style={styles.input}
                  accessibilityLabel="Full name"
                  placeholder="Your name"
                  placeholderTextColor={colors.textSecondary}
                  value={editName}
                  onChangeText={setEditName}
                  autoCapitalize="words"
                  returnKeyType="next"
                  submitBehavior="submit"
                  onSubmitEditing={() => bioInputRef.current?.focus()}
                />
              </View>

              <View style={styles.inputContainer}>
                <Text style={styles.inputLabel}>Bio</Text>
                <TextInput
                  ref={bioInputRef}
                  style={[styles.input, styles.bioInput]}
                  accessibilityLabel="Bio"
                  accessibilityHint={`Up to ${BIO_MAX} characters`}
                  placeholder="Tell us about yourself..."
                  placeholderTextColor={colors.textSecondary}
                  value={editBio}
                  onChangeText={setEditBio}
                  maxLength={BIO_MAX}
                  multiline
                />
                <Text
                  style={styles.bioCount}
                  accessibilityLabel={`${editBio.length} of ${BIO_MAX} characters`}
                >
                  {editBio.length}/{BIO_MAX}
                </Text>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Your followers and following, and the profiles opened from them. A
          follow or block made there changes your own counts. */}
      <ProfileSheet
        start={profileSheet}
        currentUserId={user?.id ?? null}
        onClose={() => setProfileSheet(null)}
        onFollowChange={() => { if (user) fetchFollowCounts(user.id); }}
        onBlocked={() => { if (user) fetchFollowCounts(user.id); }}
      />

      {/* CreatePostModal is mounted once at App.tsx via CreatePostModalProvider.
          Open it via handleOpenComposer / useCreatePostModal().open(). */}
    </SafeAreaView>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  scrollView: {
    flex: 1,
  },
  // Follower Stats Row — polished gold-bordered card with gold-tint numbers
  followerStatsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 14,
    marginHorizontal: 18,
    marginTop: 4,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(234,179,8,0.18)',
    borderRadius: 16,
    backgroundColor: 'rgba(234,179,8,0.04)',
  },
  followerStat: {
    alignItems: 'center',
    flex: 1,
  },
  followerStatNum: {
    fontSize: 22,
    fontWeight: '900',
    color: polished.goldMid,
    letterSpacing: -0.3,
  },
  followerStatLabel: {
    fontSize: 10,
    color: colors.textSecondary,
    marginTop: 4,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    fontWeight: '600',
  },
  followerStatDivider: {
    width: 1,
    height: 28,
    backgroundColor: colors.border,
  },
  // Profile Tabs — polished pill-style toggle
  profileTabs: {
    flexDirection: 'row',
    marginHorizontal: 18,
    marginBottom: 14,
    padding: 4,
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 14,
  },
  profileTab: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 10,
    borderRadius: 10,
  },
  profileTabActive: {
    backgroundColor: polished.goldMid,
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.4,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 0 },
    elevation: 4,
  },
  profileTabActiveWrap: {
    flex: 1,
    borderRadius: 10,
    overflow: 'hidden',
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.45,
    shadowRadius: 12,
    elevation: 4,
  },
  profileTabActiveGradient: {
    paddingVertical: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  // Stats card — gold-tinted bordered container around the 3 stats
  statsCardWrap: {
    marginHorizontal: 18,
    marginTop: 4,
    marginBottom: 14,
  },
  statsCard: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: 'rgba(234,179,8,0.18)',
    borderRadius: 16,
    backgroundColor: 'rgba(234,179,8,0.04)',
  },
  statsCardItem: {
    alignItems: 'center',
    flex: 1,
  },
  statsCardNum: {
    fontSize: 22,
    fontWeight: '900',
    color: colors.text,
    letterSpacing: -0.3,
  },
  statsCardNumGold: {
    color: polished.goldMid,
  },
  statsCardLabel: {
    fontSize: 10,
    color: colors.textSecondary,
    marginTop: 4,
    letterSpacing: 1.4,
    textTransform: 'uppercase',
    fontWeight: '600',
  },
  statsCardDivider: {
    width: 1,
    alignSelf: 'stretch',
    backgroundColor: colors.border,
  },
  // Polished action row — Edit Profile (gold) + New Vibe (outline)
  actionRow: {
    flexDirection: 'row',
    gap: 8,
    width: '100%',
    maxWidth: 420,
    marginTop: 14,
  },
  actionRowGoldBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    overflow: 'hidden',
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.45,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  actionRowGoldGradient: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  actionRowGoldText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#18181B',
    letterSpacing: 0.2,
  },
  actionRowOutlineBtn: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F0F12',
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionRowOutlineText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#fff',
    letterSpacing: 0.2,
  },
  // New Post Button
  newPostButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
    marginHorizontal: 16,
    marginTop: 16,
    marginBottom: 16,
    borderRadius: 12,
    borderWidth: 1.5,
    borderColor: colors.primary,
    borderStyle: 'dashed',
  },
  newPostIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  newPostText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.primary,
  },
  // Header — polished
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(234,179,8,0.08)',
  },
  appName: {
    fontSize: 15,
    fontFamily: 'Orbitron_900Black',
    color: polished.goldMid,
    letterSpacing: 2,
    textShadowColor: 'rgba(234,179,8,0.55)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 0 },
  },
  headerIcon: {
    fontSize: 20,
    fontFamily: '',
  },
  // Top chrome — settings button row above the profile header
  topChrome: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 18,
    paddingTop: 14,
  },
  heroChromeBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // Profile Header
  profileHeader: {
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 8,
  },
  // Outer wrap: positions ring + photo + camera badge
  avatarRingWrap: {
    width: 132,
    height: 132,
    marginBottom: 16,
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.45,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 0 },
    elevation: 8,
  },
  // The rotating gold gradient ring (filled by LinearGradient inside)
  avatarRing: {
    position: 'absolute',
    width: 132,
    height: 132,
    borderRadius: 66,
    overflow: 'hidden',
  },
  // Counter-rotating frame so the photo stays upright
  avatarInnerSpin: {
    width: 120,
    height: 120,
    borderRadius: 60,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatar: {
    width: 116,
    height: 116,
    borderRadius: 58,
    backgroundColor: '#18181B',
    borderWidth: 3,
    borderColor: '#000',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarIcon: {
    fontSize: 64,
    fontFamily: '',
  },
  avatarImage: {
    width: '100%',
    height: '100%',
    borderRadius: 58,
  },
  avatarEditBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    backgroundColor: polished.goldMid,
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderColor: colors.background,
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.6,
    shadowRadius: 6,
    elevation: 6,
  },
  avatarEditIcon: {
    fontSize: 16,
    fontFamily: '',
  },
  userName: {
    fontSize: 22,
    fontWeight: '900',
    color: colors.text,
    marginBottom: 4,
    letterSpacing: -0.3,
  },
  userUsername: {
    fontSize: 13,
    color: polished.goldMid,
    marginBottom: 2,
    fontWeight: '600',
  },
  userLocation: {
    fontSize: 13,
    color: colors.textSecondary,
    marginBottom: 10,
  },
  userBio: {
    fontSize: 13,
    color: colors.text,
    textAlign: 'center',
    maxWidth: 280,
    marginBottom: 16,
    lineHeight: 19,
  },
  // Buttons
  buttonContainer: {
    flexDirection: 'row',
    gap: 12,
    width: '100%',
    maxWidth: 400,
    marginTop: 16,
    marginBottom: 12,
  },
  signInButton: {
    flex: 1,
    height: 48,
    backgroundColor: polished.goldMid,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.5,
    shadowRadius: 14,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
  signInButtonText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#18181B',
    letterSpacing: 0.3,
  },
  signOutButton: {
    flex: 1,
    height: 56,
    backgroundColor: 'transparent',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
  },
  settingsButton: {
    width: 56,
    height: 56,
    backgroundColor: colors.cardBackground,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  settingsButtonText: {
    fontSize: 20,
    color: colors.textSecondary,
  },
  signUpButton: {
    width: '100%',
    maxWidth: 400,
    height: 56,
    backgroundColor: 'transparent',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  signUpButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.text,
  },
  // Section
  section: {
    paddingHorizontal: 16,
    marginBottom: 32,
  },
  sectionTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: colors.text,
    marginBottom: 16,
  },
  // Stats Grid
  statsGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 16,
  },
  statCard: {
    width: '47%',
    backgroundColor: colors.cardBackground,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
  },
  statHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 12,
  },
  statIcon: {
    fontSize: 24,
    fontFamily: '',
  },
  statLabel: {
    fontSize: 12,
    color: colors.textSecondary,
    flex: 1,
  },
  statValue: {
    fontSize: 36,
    fontWeight: 'bold',
    color: colors.text,
  },
  // Level & Progress
  levelHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  levelBadge: {
    backgroundColor: colors.primary,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 4,
  },
  levelBadgeText: {
    fontSize: 12,
    fontWeight: 'bold',
    color: colors.background,
  },
  progressCard: {
    backgroundColor: colors.cardBackground,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 24,
  },
  progressInfo: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  progressText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  progressBar: {
    height: 12,
    backgroundColor: colors.border,
    borderRadius: 6,
    marginBottom: 16,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.primary,
  },
  progressMessage: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  // Badges
  badgesCard: {
    backgroundColor: colors.cardBackground,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 32,
    alignItems: 'center',
  },
  badgeIconContainer: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  badgeIcon: {
    fontSize: 32,
    fontFamily: '',
  },
  badgeTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
    marginBottom: 8,
  },
  badgeMessage: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
  },
  // Modal
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.8)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: colors.cardBackground,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    maxHeight: '85%',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  modalTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    color: colors.text,
  },
  closeButton: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeButtonText: {
    fontSize: 24,
    color: colors.textSecondary,
  },
  modalDescription: {
    fontSize: 14,
    color: colors.textSecondary,
    marginBottom: 24,
  },
  // Form
  form: {
    gap: 16,
  },
  inputContainer: {
    gap: 8,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  input: {
    height: 48,
    backgroundColor: colors.cardBackground,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 16,
    fontSize: 16,
    color: colors.text,
  },
  inputHint: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 4,
  },
  forgotPasswordLink: {
    fontSize: 14,
    color: colors.primary,
    textAlign: 'right',
    marginTop: -8,
  },
  termsRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    marginBottom: 16,
  },
  termsText: {
    flex: 1,
    fontSize: 14,
    lineHeight: 20,
    color: colors.textSecondary,
  },
  termsLink: {
    color: colors.primary,
    fontWeight: '600',
  },
  submitButton: {
    height: 48,
    backgroundColor: colors.primary,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },
  submitButtonDisabled: {
    opacity: 0.6,
  },
  submitButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.background,
  },
  switchModeContainer: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
  },
  switchModeText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  switchModeLink: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primary,
  },
  // Settings Modal Styles
  settingsModalContent: {
    backgroundColor: colors.cardBackground,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 24,
    maxHeight: '90%',
    marginTop: 'auto',
  },
  settingsList: {
    marginTop: 16,
  },
  settingsHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  settingsBackButton: {
    marginLeft: -6,
  },
  settingsSection: {
    marginBottom: 24,
  },
  settingsSectionTitle: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.textSecondary,
    textTransform: 'uppercase',
    letterSpacing: 1,
    marginBottom: 12,
  },
  settingsItem: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardBackground,
    padding: 16,
    borderRadius: 12,
    marginBottom: 8,
  },
  // A card with its switch on top and the explanation under it.
  settingsItemStack: {
    flexDirection: 'column',
    alignItems: 'stretch',
  },
  settingsItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  privacyExplainer: {
    marginTop: 10,
    // Lines the text up under the title: the 18-pt icon plus its margin.
    paddingLeft: 30,
    gap: 6,
  },
  privacyExplainerText: {
    fontSize: 12,
    lineHeight: 17,
    color: colors.textSecondary,
  },
  privacyExplainerLead: {
    fontWeight: '600',
    color: colors.text,
  },
  settingsItemIcon: {
    fontSize: 20,
    marginRight: 12,
    fontFamily: '',
  },
  settingsItemText: {
    flex: 1,
    fontSize: 16,
    color: colors.text,
  },
  settingsItemArrow: {
    fontSize: 20,
    color: colors.textSecondary,
  },
  settingsItemHint: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 16,
    marginTop: 2,
    paddingRight: 8,
  },
  settingsItemValue: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  themeButtons: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  themeButton: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.cardBackground,
    alignItems: 'center',
  },
  themeButtonActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  themeButtonText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  themeButtonTextActive: {
    color: colors.background,
  },
  guestPrompt: {
    backgroundColor: colors.cardBackground,
    padding: 24,
    borderRadius: 12,
    alignItems: 'center',
    marginTop: 16,
  },
  guestPromptText: {
    fontSize: 14,
    color: colors.textSecondary,
    marginBottom: 16,
    textAlign: 'center',
  },
  guestPromptButton: {
    backgroundColor: colors.primary,
    paddingHorizontal: 32,
    paddingVertical: 12,
    borderRadius: 8,
  },
  guestPromptButtonText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.background,
  },
  // Edit Profile Styles
  editBackdrop: {
    flex: 1,
  },
  editSheet: {
    backgroundColor: colors.cardBackground,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
  },
  editHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  // Both sides the same width, so the title stays centred.
  editHeaderSide: {
    width: 64,
    minHeight: 24,
    justifyContent: 'center',
  },
  editHeaderSideEnd: {
    alignItems: 'flex-end',
  },
  editTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.text,
  },
  editSave: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.primary,
  },
  // paddingBottom is set inline: 16 plus the home-indicator inset.
  editBody: {
    paddingHorizontal: 20,
    paddingTop: 16,
    gap: 16,
  },
  // About six lines: a full BIO_MAX bio fits on a narrow Android phone with
  // room to spare, so the box never has to scroll while you type.
  bioInput: {
    height: 144,
    textAlignVertical: 'top',
    paddingTop: 12,
    paddingBottom: 12,
  },
  bioCount: {
    alignSelf: 'flex-end',
    fontSize: 12,
    color: colors.textFaint,
  },
  // Badge styles
  badgesHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  badgeCount: {
    fontSize: 14,
    color: colors.textSecondary,
    backgroundColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 12,
  },
  badgesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  earnedBadgeCard: {
    width: '30%',
    backgroundColor: colors.cardBackground,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.primary,
    padding: 16,
    alignItems: 'center',
  },
  earnedBadgeIcon: {
    fontSize: 32,
    marginBottom: 8,
    fontFamily: '',
  },
  earnedBadgeName: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.text,
    textAlign: 'center',
    marginBottom: 4,
  },
  earnedBadgeDesc: {
    fontSize: 10,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  availableBadgesSection: {
    marginTop: 24,
  },
  availableBadgesTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 12,
  },
  availableBadgesScroll: {
    flexDirection: 'row',
  },
  lockedBadgeCard: {
    width: 100,
    backgroundColor: colors.cardBackground,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    alignItems: 'center',
    marginRight: 12,
    opacity: 0.6,
  },
  lockedBadgeIcon: {
    fontSize: 24,
    marginBottom: 8,
    opacity: 0.5,
    fontFamily: '',
  },
  lockedBadgeName: {
    fontSize: 11,
    fontWeight: '600',
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 4,
  },
  lockedBadgeReq: {
    fontSize: 9,
    color: colors.textSecondary,
    textAlign: 'center',
  },
});
