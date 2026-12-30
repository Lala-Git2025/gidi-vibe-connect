import { useState, useEffect, useRef, useCallback, type ReactNode, useMemo } from 'react';
import {
  StyleSheet, Text, View, ScrollView, TouchableOpacity, TextInput,
  ActivityIndicator, Alert, Modal, KeyboardAvoidingView, Platform,
  Image, Animated, Easing, Dimensions, Share, Pressable, RefreshControl,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFonts, Orbitron_700Bold, Orbitron_900Black } from '@expo-google-fonts/orbitron';
import { StatusBar } from 'expo-status-bar';
import { LinearGradient } from 'expo-linear-gradient';
import { useNavigation, useRoute, useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useBottomTabBarHeight } from '@react-navigation/bottom-tabs';
import * as Haptics from 'expo-haptics';
import { useTheme, polished } from '../contexts/ThemeContext';
import { NotificationsBell } from '../components/NotificationsBell';
import { supabase } from '../config/supabase';
import { resolveMediaUrl, useMediaUrl } from '../lib/media';
import { Ionicons } from '@expo/vector-icons';
import * as Sharing from 'expo-sharing';
import { File, Paths } from 'expo-file-system';
import { PostGrid } from '../components/PostGrid';
import { EditingPost } from '../components/CreatePostModal';
import { useCreatePostModal } from '../contexts/CreatePostModalContext';
import { PollCard } from '../components/PollCard';
import { COMMUNITY_ICON_MAP } from '../constants/communityIcons';
import { ensureTermsAccepted } from '../lib/terms';
import { SocialDrawer, DrawerView } from '../components/SocialDrawer';
import { Appear, PressScale, Pulse, RotatingText, prefersReducedMotion } from '../components/Motion';
import { CommunityIcon } from '../components/CommunityIcon';
import { useTabBarSpace } from '../lib/useTabBarSpace';
import { useRenderWindow } from '../lib/renderWindow';
import {
  FeedLane,
  FeedPost,
  FollowRequest,
  FollowState,
  PostVisibility,
  approveFollowRequest,
  declineFollowRequest,
  fetchDiscoverFeed,
  FEED_LIMIT,
  fetchFollowRequests,
  fetchFollowStates,
  fetchFollowingFeed,
  followUser,
  pickLane,
  unfollowUser,
} from '../lib/social';
import { useOnReconnect } from '../lib/useConnectivity';

const { width: SCREEN_WIDTH } = Dimensions.get('window');

// Curated emoji library organized by Lagos-relevant categories
const COMMUNITY_EMOJIS = [
  // Nightlife
  '\u{1F319}', '\u{1F378}', '\u{1F3B5}', '\u{1F389}', '\u{1F57A}', '\u{1F483}', '\u{1F3A4}', '\u{1F3B6}',
  // Food & Drink
  '\u{1F37D}', '\u{1F355}', '\u{1F32E}', '\u{2615}', '\u{1F958}', '\u{1F969}', '\u{1F35C}', '\u{1F377}',
  // Sports & Fitness
  '\u{26BD}', '\u{1F3C0}', '\u{1F3BE}', '\u{1F3CB}', '\u{1F3C6}', '\u{1F3AF}', '\u{1F3CA}', '\u{1F938}',
  // Culture & Arts
  '\u{1F3A8}', '\u{1F3AD}', '\u{1F4DA}', '\u{1F3AC}', '\u{1F4F8}', '\u{1F3AA}', '\u{1F3B8}', '\u{1F5BC}',
  // Lagos Neighbourhoods
  '\u{1F3DD}', '\u{1F30A}', '\u{1F3E2}', '\u{1F306}', '\u{1F303}', '\u{2708}', '\u{1F3D8}', '\u{1F5FA}',
  // Business & Social
  '\u{1F4BC}', '\u{1F4B0}', '\u{1F4C8}', '\u{1F4A1}', '\u{1F91D}', '\u{1F465}', '\u{2764}', '\u{1F31F}',
];

const COLOR_PALETTE = [
  { label: 'Indigo',  color: '#4338CA' },
  { label: 'Blue',   color: '#1D4ED8' },
  { label: 'Teal',   color: '#0891B2' },
  { label: 'Green',  color: '#059669' },
  { label: 'Gold',   color: '#D97706' },
  { label: 'Orange', color: '#EA580C' },
  { label: 'Red',    color: '#DC2626' },
  { label: 'Pink',   color: '#DB2777' },
  { label: 'Purple', color: '#7C3AED' },
  { label: 'Slate',  color: '#475569' },
];

interface Community {
  id: string;
  name: string;
  description: string;
  icon: string;
  color?: string;
  member_count: number;
  is_joined?: boolean;
}

interface Post {
  id: string;
  content: string;
  location: string | null;
  media_urls: string[] | null;
  created_at: string;
  user_id: string;
  community_id: string | null;
  likes_count: number;
  comments_count: number;
  post_type?: 'standard' | 'poll';
  /**
   * Carried so the editor can show the post's real audience. Without it the
   * composer falls back to 'public' and saving a Friends-only post widens it.
   */
  visibility?: PostVisibility;
  profiles?: {
    full_name: string;
    username?: string | null;
    avatar_url?: string | null;
  };
  communities?: {
    name: string;
  };
}

/**
 * Follow-button label. "Requested" is not "Following" — the request is with
 * the other person, and saying otherwise is the lie the old boolean told.
 */
const followLabel = (state: FollowState): string =>
  state === 'accepted' ? 'Following' : state === 'pending' ? 'Requested' : 'Follow';

/**
 * lib/social's FeedPost carries the audience columns this screen doesn't
 * render, and allows a null body — a post can be an image with no caption.
 * The screen's Post predates both, so the two are bridged here rather than
 * cast past the type checker.
 */
const toScreenPosts = (posts: FeedPost[]): Post[] =>
  posts.map((p) => ({
    id: p.id,
    content: p.content ?? '',
    location: p.location,
    media_urls: p.media_urls,
    created_at: p.created_at,
    user_id: p.user_id,
    community_id: p.community_id,
    likes_count: p.likes_count ?? 0,
    comments_count: p.comments_count ?? 0,
    post_type: p.post_type,
    visibility: p.visibility,
    profiles: p.profiles
      ? {
          full_name: p.profiles.full_name ?? 'User',
          username: p.profiles.username,
          avatar_url: p.profiles.avatar_url,
        }
      : undefined,
    communities: p.communities ?? undefined,
  }));

interface Comment {
  id: string;
  post_id: string;
  user_id: string;
  content: string;
  created_at: string;
  parent_comment_id: string | null;
  profiles?: {
    full_name: string;
    avatar_url?: string | null;
  };
}

interface PeopleProfile {
  user_id: string;
  full_name: string;
  avatar_url?: string | null;
  bio?: string | null;
  /**
   * Three states, not a boolean. A request to a private account is outstanding
   * rather than complete, and a button reading "Following" over a pending
   * request is a lie the old boolean could not help telling.
   */
  follow_state: FollowState;
  is_private: boolean;
  followers_count: number;
  following_count: number;
}

// Collapses to nothing if the remote image fails to load
// Post media is private (lib/media.ts): the stored URL is swapped for a signed
// one, and a viewer who may not see the file gets nothing rather than a
// broken frame.
function PostImage({ uri, style }: { uri: string; style: any }) {
  const { colors } = useTheme();
  const src = useMediaUrl(uri);
  const [failed, setFailed] = useState(false);
  if (failed || src === null) return null;
  if (src === undefined) return <View style={[style, { backgroundColor: colors.cardBackground }]} />;
  return (
    <Image
      source={{ uri: src }}
      style={style}
      resizeMode="cover"
      onError={() => setFailed(true)}
    />
  );
}

const LIKE_RED = '#E11D48';

/** A light tap under the thumb. Haptics are a nicety: never let one throw. */
const tick = () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); };
const select = () => { Haptics.selectionAsync().catch(() => {}); };

/**
 * The heart, with a pop when a like lands. Its own component so each post
 * keeps its own animation value.
 */
function LikeButton({
  liked, count, onPress, idleColor, style, textStyle,
}: {
  liked: boolean;
  count: number;
  onPress: () => void;
  idleColor: string;
  style?: any;
  textStyle?: any;
}) {
  const scale = useRef(new Animated.Value(1)).current;
  const press = () => {
    if (!liked && !prefersReducedMotion()) {
      scale.setValue(0.55);
      Animated.spring(scale, { toValue: 1, friction: 3, tension: 220, useNativeDriver: true }).start();
    }
    onPress();
  };
  return (
    <TouchableOpacity
      style={style}
      onPress={press}
      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
      accessibilityRole="button"
      accessibilityLabel={`${liked ? 'Unlike' : 'Like'}, ${count} ${count === 1 ? 'like' : 'likes'}`}
      accessibilityState={{ selected: liked }}
    >
      <Animated.View style={{ transform: [{ scale }] }}>
        <Ionicons name={liked ? 'heart' : 'heart-outline'} size={20} color={liked ? LIKE_RED : idleColor} />
      </Animated.View>
      <Text style={[textStyle, liked && { color: LIKE_RED }]}>{count}</Text>
    </TouchableOpacity>
  );
}

/**
 * Double-tap a post to like it, with a heart that blooms over it. Only ever
 * likes, never unlikes: a second double-tap on a post you already like
 * should not quietly take the like back. Taps on a mention or hashtag inside
 * still go to that link.
 */
function DoubleTapLike({ onDoubleTap, children }: { onDoubleTap: () => void; children: ReactNode }) {
  const lastTap = useRef(0);
  const bloom = useRef(new Animated.Value(0)).current;

  const onPress = () => {
    const now = Date.now();
    if (now - lastTap.current > 280) {
      lastTap.current = now;
      return;
    }
    lastTap.current = 0;
    onDoubleTap();
    if (prefersReducedMotion()) return;
    bloom.setValue(0);
    Animated.sequence([
      Animated.spring(bloom, { toValue: 1, friction: 4, tension: 160, useNativeDriver: true }),
      Animated.timing(bloom, { toValue: 2, duration: 240, delay: 260, useNativeDriver: true }),
    ]).start();
  };

  const scale = bloom.interpolate({ inputRange: [0, 1, 2], outputRange: [0.3, 1, 1.2] });
  const opacity = bloom.interpolate({ inputRange: [0, 0.15, 1, 2], outputRange: [0, 1, 1, 0] });

  return (
    <Pressable onPress={onPress} accessible={false}>
      {children}
      <Animated.View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', opacity, transform: [{ scale }] }]}
      >
        <Ionicons
          name="heart"
          size={88}
          color={LIKE_RED}
          style={{ textShadowColor: 'rgba(0,0,0,0.35)', textShadowRadius: 12, textShadowOffset: { width: 0, height: 2 } }}
        />
      </Animated.View>
    </Pressable>
  );
}

/** Lines the composer cycles through: something to answer, not a form label. */
const COMPOSER_PROMPTS = [
  'Share a vibe with Lagos…',
  'What’s the move tonight?',
  'Found a spot worth the traffic?',
  'Who’s playing this weekend?',
  'Best small chops you’ve had lately?',
];

/** The comment box under the comments sheet. See the note where it is used. */
function CommentComposer({
  placeholder,
  submitting,
  onSubmit,
  styles,
  colors,
}: {
  placeholder: string;
  submitting: boolean;
  onSubmit: (text: string) => Promise<boolean>;
  styles: any;
  colors: any;
}) {
  const [text, setText] = useState('');
  const empty = !text.trim();
  const send = async () => {
    if (empty || submitting) return;
    if (await onSubmit(text)) setText('');
  };
  return (
    <View style={styles.commentInputRow}>
      <TextInput
        style={styles.commentInput}
        placeholder={placeholder}
        placeholderTextColor={colors.textSecondary}
        value={text}
        onChangeText={setText}
        multiline
        maxLength={500}
      />
      <TouchableOpacity
        style={[styles.commentSendBtn, (empty || submitting) && styles.commentSendBtnDisabled]}
        onPress={send}
        disabled={empty || submitting}
        accessibilityRole="button"
        accessibilityLabel="Send comment"
      >
        {submitting ? (
          <ActivityIndicator size="small" color="#000" />
        ) : (
          <Ionicons name="send" size={18} color="#000" />
        )}
      </TouchableOpacity>
    </View>
  );
}

export default function SocialScreen() {
  const navigation = useNavigation();
  const route = useRoute();
  const { colors, activeTheme } = useTheme();
  const insets = useSafeAreaInsets();
  // The tab bar floats over the screen now, so the list is padded to clear
  // it and the compose button sits above it.
  const tabBarHeight = useBottomTabBarHeight();
  const tabBarSpace = useTabBarSpace();
  const isFocused = useIsFocused();

  // ── Drawer state ────────────────────────────────────────────────────
  const [currentView, setCurrentView] = useState<DrawerView>('feed');
  const [selectedCommunityId, setSelectedCommunityId] = useState<string | null>(null);
  const [selectedCommunityName, setSelectedCommunityName] = useState<string>('');
  const [drawerVisible, setDrawerVisible] = useState(false);
  const slideAnim = useRef(new Animated.Value(0)).current;
  const { open: openComposer } = useCreatePostModal();

  // ── Data state ──────────────────────────────────────────────────────
  const [communities, setCommunities] = useState<Community[]>([]);
  const [feedPosts, setFeedPosts] = useState<Post[]>([]);
  // Which feed lane is showing. `laneLocked` records that the user picked one
  // themselves, after which the cold-start rule stops overriding them.
  const [lane, setLane] = useState<FeedLane>('following');
  const [laneLocked, setLaneLocked] = useState(false);
  const [followRequests, setFollowRequests] = useState<FollowRequest[]>([]);
  // The realtime channel is subscribed once per session — its effect depends
  // only on currentUserId, so the handler closure would otherwise capture the
  // lane as it was at subscribe time. Refs keep it current without tearing the
  // channel down on every lane change and every follow.
  const laneRef = useRef<FeedLane>(lane);
  const followingIdsRef = useRef<Set<string>>(new Set());
  // The newest fetchFeedPosts, for callbacks created on an earlier render,
  // and a counter so an older load's answer is dropped.
  const fetchFeedPostsRef = useRef<() => Promise<void>>(async () => {});
  const feedRunRef = useRef(0);
  // Whether the last page came back full, so an older one may exist.
  const [hasOlderPosts, setHasOlderPosts] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const loadingOlderRef = useRef(false);
  const [loading, setLoading] = useState(true);
  // False until the first feed answer: until then the feed shows placeholder
  // cards rather than claiming there is nothing to see.
  const [feedReady, setFeedReady] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  // showCreateModal + editingPost state removed — composer is now app-level
  // (mounted once via CreatePostModalProvider). Opened via openComposer().
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [currentUserAvatar, setCurrentUserAvatar] = useState<string | null>(null);
  const [currentUserName, setCurrentUserName] = useState<string>('');

  // Create community modal state
  const [showCreateCommunityModal, setShowCreateCommunityModal] = useState(false);
  const [newCommunityName, setNewCommunityName] = useState('');
  const [newCommunityDescription, setNewCommunityDescription] = useState('');
  const [newCommunityEmoji, setNewCommunityEmoji] = useState('\u{1F319}');
  const [newCommunityColor, setNewCommunityColor] = useState('#4338CA');
  const [creatingCommunity, setCreatingCommunity] = useState(false);

  // Feed search
  const [feedSearch, setFeedSearch] = useState('');

  // People tab state
  const [people, setPeople] = useState<PeopleProfile[]>([]);
  const [peopleLoading, setPeopleLoading] = useState(false);
  const [followingIds, setFollowingIds] = useState<Set<string>>(new Set());
  const [peopleSearch, setPeopleSearch] = useState('');

  // User profile modal state
  const [viewingProfile, setViewingProfile] = useState<PeopleProfile | null>(null);
  const [viewingProfilePosts, setViewingProfilePosts] = useState<Post[]>([]);
  const [viewingProfileLoading, setViewingProfileLoading] = useState(false);

  // Likes / Comments / Saves state
  const [likedPostIds, setLikedPostIds] = useState<Set<string>>(new Set());
  const [savedPostIds, setSavedPostIds] = useState<Set<string>>(new Set());
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [commentsModalPost, setCommentsModalPost] = useState<Post | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [submittingComment, setSubmittingComment] = useState(false);
  // When set, the input posts a reply to this comment instead of a top-level
  // comment. Replies are 1-level deep — reply-to-reply collapses under the
  // same parent (Twitter-style flat thread).
  const [replyingTo, setReplyingTo] = useState<{ id: string; name: string } | null>(null);

  const styles = useMemo(() => getStyles(colors, insets), [colors, insets]);

  // ── Tabs: the gold pill slides to the tab you pick ──────────────────
  // A community is reached from Communities, so it keeps that tab lit for
  // when the row comes back.
  const tabIndex = currentView === 'people' ? 2 : currentView === 'feed' ? 0 : 1;
  const tabAnim = useRef(new Animated.Value(tabIndex)).current;
  const [tabsRowWidth, setTabsRowWidth] = useState(0);
  useEffect(() => {
    if (prefersReducedMotion()) {
      tabAnim.setValue(tabIndex);
      return;
    }
    Animated.spring(tabAnim, { toValue: tabIndex, speed: 16, bounciness: 7, useNativeDriver: true }).start();
  }, [tabIndex, tabAnim]);
  // The row is three equal tabs: 1px border and 5px padding each side, 6px
  // gaps between.
  const tabWidth = Math.max(0, (tabsRowWidth - 2 - 10 - 12) / 3);
  const tabShift = tabAnim.interpolate({
    inputRange: [0, 1, 2],
    outputRange: [0, tabWidth + 6, 2 * (tabWidth + 6)],
  });

  // ── Compose button: springs in, and gives under the thumb ───────────
  const fabIn = useRef(new Animated.Value(prefersReducedMotion() ? 1 : 0)).current;
  const fabPress = useRef(new Animated.Value(1)).current;
  const showFab = currentView !== 'people';
  useEffect(() => {
    if (!showFab) return;
    if (prefersReducedMotion()) {
      fabIn.setValue(1);
      return;
    }
    fabIn.setValue(0);
    Animated.spring(fabIn, { toValue: 1, friction: 5, tension: 120, delay: 150, useNativeDriver: true }).start();
  }, [showFab, fabIn]);
  const fabSpring = (toValue: number) =>
    Animated.spring(fabPress, { toValue, speed: 40, bounciness: toValue === 1 ? 10 : 0, useNativeDriver: true }).start();

  // ── Pull to refresh ─────────────────────────────────────────────────
  const onRefresh = async () => {
    setRefreshing(true);
    tick();
    try {
      await Promise.all([
        fetchFeedPostsRef.current(),
        fetchCommunities(),
        currentView === 'people' ? fetchPeople() : Promise.resolve(),
      ]);
    } finally {
      setRefreshing(false);
    }
  };

  // Reload when a dropped connection comes back (lib/connectivity.ts).
  useOnReconnect(() => { onRefresh(); });

  // Pulsing green "live" dot — same pattern as HomeScreen's polished header.
  const livePulse = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(livePulse, {
          toValue: 0.4, duration: 800,
          easing: Easing.inOut(Easing.ease), useNativeDriver: true,
        }),
        Animated.timing(livePulse, {
          toValue: 1, duration: 800,
          easing: Easing.inOut(Easing.ease), useNativeDriver: true,
        }),
      ]),
    );
    loop.start();
    return () => loop.stop();
  }, [livePulse]);

  // Returns the stored color or derives a consistent one from the name hash
  const getCommunityColor = (community: Community): string => {
    if (community.color) return community.color;
    const hash = community.name.split('').reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
    return COLOR_PALETTE[hash % COLOR_PALETTE.length].color;
  };

  // Load Orbitron font
  const [fontsLoaded] = useFonts({
    Orbitron_700Bold,
    Orbitron_900Black,
  });

  // ── Drawer animation ───────────────────────────────────────────────
  const openDrawer = () => {
    setDrawerVisible(true);
    Animated.timing(slideAnim, {
      toValue: 1,
      duration: 280,
      useNativeDriver: true,
    }).start();
  };

  const closeDrawer = () => {
    Animated.timing(slideAnim, {
      toValue: 0,
      duration: 220,
      useNativeDriver: true,
    }).start(() => setDrawerVisible(false));
  };

  // ── Drawer navigation handlers ─────────────────────────────────────
  const handleSelectFeed = () => {
    setCurrentView('feed');
    setSelectedCommunityId(null);
    setSelectedCommunityName('');
  };

  const handleSelectCommunities = () => {
    setCurrentView('communities');
    setSelectedCommunityId(null);
    setSelectedCommunityName('');
  };

  const handleSelectCommunity = (community: Community) => {
    setCurrentView('community');
    setSelectedCommunityId(community.id);
    setSelectedCommunityName(community.name);
  };

  const handleSelectPeople = () => {
    setCurrentView('people');
    setSelectedCommunityId(null);
    if (people.length === 0) fetchPeople();
  };

  // Top-level inline tabs replace the hamburger-drawer primary nav.
  const handleTabPress = (tab: 'feed' | 'communities' | 'people') => {
    if (tab !== currentView) select();
    if (tab === 'feed') handleSelectFeed();
    else if (tab === 'communities') handleSelectCommunities();
    else if (tab === 'people') handleSelectPeople();
  };

  // A person matched on the Search screen arrives here as `view: 'people'`
  // plus their name in `peopleSearch`, so the People tab opens already
  // filtered to them. Handing the tab a name rather than a user id keeps the
  // follow-state machinery in one place — this screen's — rather than
  // duplicating it in search.
  useEffect(() => {
    const params = route.params as
      | { view?: DrawerView; peopleSearch?: string }
      | undefined;
    if (!params?.view) return;

    if (params.view === 'people') {
      handleSelectPeople();
      setPeopleSearch(params.peopleSearch ?? '');
    }
    navigation.setParams({ view: undefined, peopleSearch: undefined } as any);
  }, [route.params]);

  // ── Data fetching ──────────────────────────────────────────────────
  // Auth (current user, likes set, etc.) only needs to load once on mount.
  useEffect(() => {
    fetchCurrentUser();
  }, []);

  // Refetch feed posts + communities on every focus so newly-created posts
  // and joined/left communities reflect immediately after navigating back.
  // Through a ref (audit SOC-04): a callback with empty deps keeps the first
  // render's fetchFeedPosts, whose lane is 'following' and whose user is
  // null, so every return to this tab used to load Discover while the chip
  // still read Following.
  useFocusEffect(
    useCallback(() => {
      fetchFeedPostsRef.current();
      fetchCommunities();
    }, []),
  );

  // Refetch when the user flips Hot / New / Top.
  useEffect(() => { fetchFeedPosts(); }, [lane, currentUserId]);

  useEffect(() => { laneRef.current = lane; }, [lane]);
  useEffect(() => { followingIdsRef.current = followingIds; }, [followingIds]);

  // Realtime: stream new posts and likes/comments-count updates straight into
  // the feed so users see activity without pull-to-refresh. RLS still applies —
  // users only receive events for rows they can SELECT.
  useEffect(() => {
    if (!currentUserId) return;

    const channel = supabase
      .channel('social-feed')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'social_posts' },
        async (payload) => {
          const row = payload.new as { id?: string; user_id?: string };
          if (!row?.id || !row?.user_id) return;

          // The lane decides whether a brand-new post belongs on screen.
          // Without this, Following quietly reintroduces exactly the strangers
          // it exists to filter out. A post in a community you joined, by
          // someone you don't follow, waits for the next fetch — the channel
          // payload carries no membership context to test against.
          if (
            laneRef.current === 'following' &&
            row.user_id !== currentUserId &&
            !followingIdsRef.current.has(row.user_id)
          ) {
            return;
          }

          // Fetch the full row with joins; relies on RLS to filter invisible rows.
          const [{ data: full }, { data: prof }] = await Promise.all([
            supabase
              .from('social_posts')
              .select('*, communities(name)')
              .eq('id', row.id)
              .maybeSingle(),
            supabase
              .from('profiles')
              .select('user_id, full_name, username, avatar_url')
              .eq('user_id', row.user_id)
              .maybeSingle(),
          ]);
          if (!full) return;

          const merged = { ...(full as any), profiles: prof ?? null } as Post;
          setFeedPosts(prev => {
            if (prev.some(p => p.id === merged.id)) return prev; // dedup
            return [merged, ...prev];
          });
        },
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'social_posts' },
        (payload) => {
          // Previously this copied likes_count and comments_count and nothing
          // else, so an edit to a post's body never reached the screen — the
          // author only saw it because saving also refetches the feed, and
          // anyone else saw the old text until they reloaded.
          const updated = payload.new as Partial<Post> & { id: string };
          setFeedPosts(prev =>
            prev.map(p => {
              if (p.id !== updated.id) return p;
              return {
                ...p,
                ...updated,
                // The payload is the raw row: it carries no joined author or
                // community, and spreading it would blank both.
                profiles: p.profiles,
                communities: p.communities,
              };
            }),
          );
        },
      )
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [currentUserId]);

  const fetchCurrentUser = async () => {
    const { data: { session }, error: authError } = await supabase.auth.getSession();
    const user = session?.user ?? null;
    if (authError || !user) return;

    setCurrentUserId(user.id);
    fetchUserLikes(user.id);
    fetchUserSaves(user.id);
    fetchBlockedUsers(user.id);

    // maybeSingle, so "no row" comes back as null data rather than an error,
    // and any error left means the read itself failed.
    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('full_name, avatar_url')
      .eq('user_id', user.id)
      .maybeSingle();

    const authFullName = user.user_metadata?.full_name;
    const emailUsername = user.email?.split('@')[0];
    const nameToUse = authFullName || emailUsername || 'User';

    // A failed read says nothing about the row (audit SOC-09). This used to
    // treat a timeout or an offline moment as "no profile" and upsert over
    // the stored name. Show a name for now and leave the row alone.
    if (profileError) {
      console.log('Profile read failed:', profileError.message);
      setCurrentUserName(nameToUse);
      return;
    }

    if (!profile) {
      // handle_new_user creates the row at sign-up, so this is only a
      // backstop. ignoreDuplicates: a row that exists after all is never
      // overwritten from here.
      await supabase.from('profiles').upsert(
        { user_id: user.id, full_name: nameToUse },
        { onConflict: 'user_id', ignoreDuplicates: true }
      );
      setCurrentUserName(nameToUse);
    } else if (!profile.full_name || profile.full_name.trim() === '') {
      await supabase
        .from('profiles')
        .update({ full_name: nameToUse })
        .eq('user_id', user.id);
      setCurrentUserName(nameToUse);
    } else {
      setCurrentUserName(profile.full_name);
      setCurrentUserAvatar(profile.avatar_url ?? null);
    }
  };

  const fetchCommunities = async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const uid = session?.user?.id ?? null;

      const { data, error } = await supabase
        .from('communities')
        .select('*')
        .eq('is_active', true)
        .order('member_count', { ascending: false });

      if (error) throw error;

      if (data) {
        let joinedIds = new Set<string>();
        if (uid) {
          const { data: memberRows } = await supabase
            .from('community_members')
            .select('community_id')
            .eq('user_id', uid);
          joinedIds = new Set((memberRows ?? []).map((r: any) => r.community_id as string));
        }

        setCommunities(data.map(community => ({
          ...community,
          is_joined: joinedIds.has(community.id),
        })));
      }
    } catch (error) {
      console.error('Error fetching communities:', error);
    } finally {
      setLoading(false);
    }
  };

  const fetchFeedPosts = async () => {
    // Focus, a lane change, sign-in and pull-to-refresh can all start a load,
    // and the answers arrive in any order. Only the newest may land, or a slow
    // Discover answer can replace the Following lane after the fact.
    const run = ++feedRunRef.current;
    const isLatest = () => run === feedRunRef.current;
    try {
      // Signed out: there is no graph to follow, so the open pool is the only
      // lane. RLS narrows it to public posts by public accounts.
      if (lane === 'discover' || !currentUserId) {
        const pool = await fetchDiscoverFeed();
        if (isLatest()) {
          setFeedPosts(toScreenPosts(pool));
          setHasOlderPosts(pool.length >= FEED_LIMIT);
          setFeedReady(true);
        }
        return;
      }

      const posts = await fetchFollowingFeed(currentUserId);
      if (!isLatest()) return;

      // Cold start. A follows-only feed on a graph this young is a blank
      // screen, so fall through to Discover rather than show one — but only
      // while the user hasn't picked a lane themselves. The lane change
      // retriggers this effect, which then takes the branch above.
      if (!laneLocked && pickLane(posts.length) === 'discover') {
        setLane('discover');
        return;
      }

      setFeedPosts(toScreenPosts(posts));
      setHasOlderPosts(posts.length >= FEED_LIMIT);
      setFeedReady(true);
    } catch (error) {
      console.error('Error fetching posts:', error);
      if (isLatest()) setFeedReady(true);
    }
  };
  fetchFeedPostsRef.current = fetchFeedPosts;

  /**
   * The next page back, once every loaded post is on screen. Before this the
   * feed was the newest 50 and anything older could not be reached at all
   * (audit PERF-03). Pages from the oldest post held, and is dropped if the
   * feed was reloaded (a lane change, a refresh) while it was on its way.
   */
  const loadOlderPosts = async () => {
    if (!hasOlderPosts || loadingOlderRef.current || feedPosts.length === 0) return;
    const run = feedRunRef.current;
    loadingOlderRef.current = true;
    setLoadingOlder(true);
    try {
      const oldest = feedPosts.reduce(
        (min, p) => (new Date(p.created_at).getTime() < new Date(min).getTime() ? p.created_at : min),
        feedPosts[0].created_at,
      );
      const older = lane === 'discover' || !currentUserId
        ? await fetchDiscoverFeed(oldest)
        : await fetchFollowingFeed(currentUserId, oldest);
      if (run !== feedRunRef.current) return;
      setFeedPosts(prev => {
        const seen = new Set(prev.map(p => p.id));
        return [...prev, ...toScreenPosts(older).filter(p => !seen.has(p.id))];
      });
      setHasOlderPosts(older.length >= FEED_LIMIT);
    } catch (error) {
      console.log('Error loading older posts:', error);
    } finally {
      loadingOlderRef.current = false;
      setLoadingOlder(false);
    }
  };

  const handleJoinCommunity = async (communityId: string) => {
    const { data: { session } } = await supabase.auth.getSession();
    const user = session?.user ?? null;

    if (!user) {
      Alert.alert('Authentication Required', 'Please sign in to join communities');
      return;
    }
    tick();

    const community = communities.find(c => c.id === communityId);
    if (!community) return;
    const isJoined = community.is_joined;

    setCommunities(prev => prev.map(c =>
      c.id === communityId
        ? { ...c, is_joined: !isJoined, member_count: c.member_count + (isJoined ? -1 : 1) }
        : c
    ));

    try {
      if (isJoined) {
        const { error } = await supabase
          .from('community_members')
          .delete()
          .eq('user_id', user.id)
          .eq('community_id', communityId);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('community_members')
          .insert({ user_id: user.id, community_id: communityId, role: 'member' });
        if (error) throw error;
      }
    } catch (error: any) {
      setCommunities(prev => prev.map(c =>
        c.id === communityId
          ? { ...c, is_joined: isJoined, member_count: community.member_count }
          : c
      ));
      console.error('Error joining/leaving community:', error);
      Alert.alert('Error', 'Failed to update community membership');
    }
  };

  const formatTimeAgo = (dateString: string) => {
    const now = new Date();
    const postDate = new Date(dateString);
    const diffInMs = now.getTime() - postDate.getTime();
    const diffInMins = Math.floor(diffInMs / (1000 * 60));
    const diffInHours = Math.floor(diffInMs / (1000 * 60 * 60));
    const diffInDays = Math.floor(diffInMs / (1000 * 60 * 60 * 24));

    if (diffInMins < 60) return `${diffInMins}m ago`;
    if (diffInHours < 24) return `${diffInHours}h ago`;
    return `${diffInDays}d ago`;
  };

  const getInitials = (name: string) => {
    return name.split(' ').map(n => n[0]).join('').toUpperCase();
  };

  const handleEditPost = (post: Post) => {
    // Built field by field rather than cast: a blind `as unknown as` here is
    // what dropped `visibility`, and the composer's save would then have
    // widened the post's audience without saying so.
    const editing: EditingPost = {
      id: post.id,
      content: post.content,
      location: post.location,
      community_id: post.community_id,
      media_urls: post.media_urls,
      visibility: post.visibility,
    };
    openComposer({ editingPost: editing, onPostCreated: fetchFeedPosts });
  };

  // ── Report / Block (Play UGC policy surfaces) ──────────────────────
  const fetchBlockedUsers = async (uid: string) => {
    try {
      const { data } = await supabase
        .from('blocked_users')
        .select('blocked_id')
        .eq('blocker_id', uid);
      setBlockedIds(new Set((data ?? []).map((r: any) => r.blocked_id as string)));
    } catch (err) {
      console.log('Error fetching blocked users:', err);
    }
  };

  const submitReport = async (post: Post, reason: string, commentId?: string) => {
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to report content.');
      return;
    }
    try {
      const { error } = await supabase.from('post_reports').insert({
        post_id: post.id,
        comment_id: commentId ?? null,
        reporter_id: currentUserId,
        reason,
      });
      // 23505 = already reported by this user; treat as success.
      if (error && (error as any).code !== '23505') throw error;
      Alert.alert('Report Submitted', 'Thanks for letting us know. Our team will review it.');
    } catch (err) {
      console.error('Report error:', err);
      Alert.alert('Error', 'Could not submit the report. Please try again.');
    }
  };

  const promptReportReason = (post: Post, commentId?: string) => {
    const title = commentId ? 'Report Comment' : 'Report Post';
    const report = (reason: string) => () => submitReport(post, reason, commentId);

    // An Android alert shows at most three buttons and drops the rest, so the
    // five-button version lost "Other" and "Cancel" there and every tap filed
    // a report (audit SOC-05). Android gets two steps of three, and both can
    // be dismissed with Back or a tap outside.
    if (Platform.OS === 'android') {
      Alert.alert(
        title,
        'Why are you reporting this?',
        [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Spam', onPress: report('spam') },
          {
            text: 'Something else',
            onPress: () =>
              Alert.alert(
                title,
                'Which fits best?',
                [
                  { text: 'Harassment', onPress: report('harassment') },
                  { text: 'Inappropriate content', onPress: report('inappropriate') },
                  { text: 'Other', onPress: report('other') },
                ],
                { cancelable: true },
              ),
          },
        ],
        { cancelable: true },
      );
      return;
    }

    Alert.alert(
      title,
      'Why are you reporting this?',
      [
        { text: 'Spam', onPress: report('spam') },
        { text: 'Harassment', onPress: report('harassment') },
        { text: 'Inappropriate content', onPress: report('inappropriate') },
        { text: 'Other', onPress: report('other') },
        { text: 'Cancel', style: 'cancel' },
      ],
    );
  };

  const handleBlockUser = (userId: string, name: string) => {
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to block users.');
      return;
    }
    Alert.alert(
      'Block User',
      `Block ${name}? You won't see their posts or comments anymore.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase.from('blocked_users').upsert(
                { blocker_id: currentUserId, blocked_id: userId },
                { onConflict: 'blocker_id,blocked_id' },
              );
              if (error) throw error;
              // Blocking also unfollows them (RLS only lets us delete our own follow).
              await supabase
                .from('follows')
                .delete()
                .eq('follower_id', currentUserId)
                .eq('following_id', userId);
              setBlockedIds(prev => new Set(prev).add(userId));
              setFollowingIds(prev => {
                const next = new Set(prev);
                next.delete(userId);
                return next;
              });
              setViewingProfile(null);
              Alert.alert('Blocked', `You won't see posts from ${name} anymore.`);
            } catch (err) {
              console.error('Block error:', err);
              Alert.alert('Error', 'Could not block this user. Please try again.');
            }
          },
        },
      ],
    );
  };

  const handlePostMenu = (post: Post) => {
    const name =
      post.profiles?.full_name?.trim() ||
      (post.profiles?.username ? `@${post.profiles.username}` : 'this user');
    Alert.alert('Post Options', undefined, [
      { text: 'Report Post', onPress: () => promptReportReason(post) },
      { text: `Block ${name}`, style: 'destructive', onPress: () => handleBlockUser(post.user_id, name) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleCommentMenu = (comment: Comment) => {
    if (!commentsModalPost || comment.user_id === currentUserId) return;
    const name = comment.profiles?.full_name || 'this user';
    Alert.alert('Comment Options', undefined, [
      { text: 'Report Comment', onPress: () => promptReportReason(commentsModalPost, comment.id) },
      { text: `Block ${name}`, style: 'destructive', onPress: () => handleBlockUser(comment.user_id, name) },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const handleDeletePost = (postId: string) => {
    Alert.alert(
      'Delete Post',
      'Are you sure you want to delete this post? This action cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('social_posts')
                .delete()
                .eq('id', postId);
              if (error) throw error;
              Alert.alert('Success', 'Post deleted successfully');
              fetchFeedPosts();
            } catch (error) {
              console.error('Error deleting post:', error);
              Alert.alert('Error', 'Failed to delete post. Please try again.');
            }
          },
        },
      ]
    );
  };

  const handleOpenCreateModal = () => {
    // If the user is currently inside a community feed, lock the composer
    // destination so they can't accidentally cross-post.
    if (currentView === 'community' && selectedCommunityId) {
      const comm = communities.find(c => c.id === selectedCommunityId);
      openComposer({
        onPostCreated: fetchFeedPosts,
        lockedCommunity: comm
          ? { id: comm.id, name: comm.name, icon: comm.icon }
          : { id: selectedCommunityId, name: selectedCommunityName || 'Community' },
      });
      return;
    }
    openComposer({ onPostCreated: fetchFeedPosts });
  };

  const handleOpenCreateCommunityModal = () => {
    setNewCommunityName('');
    setNewCommunityDescription('');
    setNewCommunityEmoji('\u{1F319}');
    setNewCommunityColor('#4338CA');
    setShowCreateCommunityModal(true);
  };

  const handleCreateCommunity = async () => {
    if (!newCommunityName.trim()) {
      Alert.alert('Name Required', 'Please enter a community name');
      return;
    }

    setCreatingCommunity(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user ?? null;
      if (!user) {
        Alert.alert('Authentication Required', 'Please sign in to create a community');
        return;
      }
      if (!(await ensureTermsAccepted(user.id))) return;

      const { error } = await supabase.from('communities').insert({
        name: newCommunityName.trim(),
        description: newCommunityDescription.trim() || null,
        icon: newCommunityEmoji,
        color: newCommunityColor,
        created_by: user.id,
        is_public: true,
        is_active: true,
      });

      if (error) {
        if (error.code === '23505') {
          Alert.alert('Name Taken', 'A community with this name already exists. Try a different name.');
        } else {
          throw error;
        }
        return;
      }

      Alert.alert('Community Created!', `"${newCommunityName.trim()}" is now live.`);
      setShowCreateCommunityModal(false);
      fetchCommunities();
    } catch (error) {
      console.error('Error creating community:', error);
      Alert.alert('Error', 'Failed to create community. Please try again.');
    } finally {
      setCreatingCommunity(false);
    }
  };

  // ── People / Follow helpers ─────────────────────────────────────────
  const fetchPeople = async () => {
    if (!currentUserId) return;
    setPeopleLoading(true);
    try {
      // follower_count / following_count are cached on profiles and kept in
      // sync by trg_update_follow_counts, which counts accepted edges only.
      // This used to pull every follow row in the table and tally them in JS,
      // which duplicated the trigger and would now count pending requests as
      // followers.
      const { data: profiles } = await supabase
        .from('profiles')
        .select('user_id, full_name, avatar_url, bio, is_private, follower_count, following_count')
        .neq('user_id', currentUserId)
        .order('full_name');

      const rows = profiles ?? [];
      const [states, requests] = await Promise.all([
        fetchFollowStates(currentUserId, rows.map((p: any) => p.user_id as string)),
        fetchFollowRequests(currentUserId),
      ]);

      setFollowingIds(
        new Set([...states.entries()].filter(([, s]) => s === 'accepted').map(([id]) => id)),
      );
      setFollowRequests(requests);

      setPeople(
        rows.map((p: any) => ({
          user_id: p.user_id,
          full_name: p.full_name || 'User',
          avatar_url: p.avatar_url,
          bio: p.bio,
          follow_state: states.get(p.user_id) ?? 'none',
          is_private: Boolean(p.is_private),
          followers_count: p.follower_count ?? 0,
          following_count: p.following_count ?? 0,
        }))
      );
    } catch (err) {
      console.error('Error fetching people:', err);
    } finally {
      setPeopleLoading(false);
    }
  };

  const handleFollowToggle = async (targetUserId: string) => {
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to follow people.');
      return;
    }
    tick();

    const person =
      people.find(p => p.user_id === targetUserId) ??
      (viewingProfile?.user_id === targetUserId ? viewingProfile : undefined);
    const previous: FollowState = person?.follow_state
      ?? (followingIds.has(targetUserId) ? 'accepted' : 'none');

    // 'pending' toggles off like a follow does — tapping "Requested" withdraws
    // the request, which is the only other thing that button could mean.
    const undoing = previous !== 'none';

    // Optimistic, but only as far as we can honestly predict: a follow of a
    // private account lands as a request, and which it is depends on the
    // target's privacy, so the count only moves when it will actually change.
    const optimistic: FollowState = undoing
      ? 'none'
      : person?.is_private ? 'pending' : 'accepted';
    const countDelta =
      (previous === 'accepted' ? -1 : 0) + (optimistic === 'accepted' ? 1 : 0);

    const applyState = (state: FollowState, delta: number) => {
      setFollowingIds(prev => {
        const next = new Set(prev);
        if (state === 'accepted') next.add(targetUserId);
        else next.delete(targetUserId);
        return next;
      });
      setPeople(prev =>
        prev.map(p =>
          p.user_id === targetUserId
            ? { ...p, follow_state: state, followers_count: Math.max(p.followers_count + delta, 0) }
            : p
        )
      );
      if (viewingProfile?.user_id === targetUserId) {
        setViewingProfile(prev =>
          prev
            ? { ...prev, follow_state: state, followers_count: Math.max(prev.followers_count + delta, 0) }
            : null
        );
      }
    };

    applyState(optimistic, countDelta);

    try {
      if (undoing) {
        await unfollowUser(targetUserId);
      } else {
        // The database decides: status is set by trg_set_follow_status, not by
        // the client, so the real answer comes back from the insert.
        const actual = await followUser(targetUserId);
        if (actual !== optimistic) {
          applyState(actual, (actual === 'accepted' ? 1 : 0) - (optimistic === 'accepted' ? 1 : 0));
        }
      }
    } catch (err) {
      console.error('Follow toggle error:', err);
      applyState(previous, -countDelta);
    }
  };

  // Approving is an UPDATE the followed account is allowed to make; declining
  // is a DELETE. Both are optimistic — the row leaves the list immediately and
  // comes back only if the write failed.
  const handleApproveRequest = async (req: FollowRequest) => {
    setFollowRequests(prev => prev.filter(r => r.follow_id !== req.follow_id));
    try {
      await approveFollowRequest(req.follow_id);
    } catch (err) {
      console.error('Approve follow request error:', err);
      setFollowRequests(prev => [req, ...prev]);
      Alert.alert('Could not approve', 'Please try again.');
    }
  };

  const handleDeclineRequest = async (req: FollowRequest) => {
    setFollowRequests(prev => prev.filter(r => r.follow_id !== req.follow_id));
    try {
      await declineFollowRequest(req.follow_id);
    } catch (err) {
      console.error('Decline follow request error:', err);
      setFollowRequests(prev => [req, ...prev]);
      Alert.alert('Could not decline', 'Please try again.');
    }
  };

  // Resolve a @username string to a user_id and open their profile modal.
  // Silently does nothing for handles that don't match a known profile.
  const openMention = async (handle: string) => {
    const username = handle.replace(/^@/, '');
    if (!username) return;
    const { data } = await supabase
      .from('profiles')
      .select('user_id')
      .eq('username', username)
      .maybeSingle();
    if (data?.user_id) openUserProfile(data.user_id);
  };

  const openUserProfile = async (userId: string) => {
    if (userId === currentUserId) return;

    setViewingProfileLoading(true);
    setViewingProfile({
      user_id: userId,
      full_name: '',
      follow_state: followingIds.has(userId) ? 'accepted' : 'none',
      is_private: false,
      followers_count: 0,
      following_count: 0,
    });

    try {
      const [{ data: profile }, states, { data: posts }] = await Promise.all([
        supabase
          .from('profiles')
          .select('user_id, full_name, avatar_url, bio, is_private, follower_count, following_count')
          .eq('user_id', userId)
          .single(),
        // A COUNT over follows would now include pending requests. The cached
        // columns on profiles hold the accepted totals and are maintained by
        // trg_update_follow_counts.
        currentUserId
          ? fetchFollowStates(currentUserId, [userId])
          : Promise.resolve(new Map<string, FollowState>()),
        supabase
          .from('social_posts')
          .select('id, content, media_urls, created_at, user_id, likes_count, comments_count, post_type')
          .eq('user_id', userId)
          .order('created_at', { ascending: false })
          .limit(12),
      ]);

      setViewingProfile({
        user_id: userId,
        full_name: profile?.full_name || 'User',
        avatar_url: profile?.avatar_url,
        bio: profile?.bio,
        follow_state: states.get(userId) ?? 'none',
        is_private: Boolean(profile?.is_private),
        followers_count: profile?.follower_count ?? 0,
        following_count: profile?.following_count ?? 0,
      });
      setViewingProfilePosts((posts ?? []) as Post[]);
    } catch (err) {
      console.error('Error loading profile:', err);
    } finally {
      setViewingProfileLoading(false);
    }
  };

  // ── Likes / Comments / Saves / Share ───────────────────────────────
  const fetchUserLikes = async (uid: string) => {
    const { data } = await supabase
      .from('post_likes')
      .select('post_id')
      .eq('user_id', uid);
    if (data) setLikedPostIds(new Set(data.map((r: any) => r.post_id as string)));
  };

  const fetchUserSaves = async (uid: string) => {
    const { data } = await supabase
      .from('saved_posts')
      .select('post_id')
      .eq('user_id', uid);
    if (data) setSavedPostIds(new Set(data.map((r: any) => r.post_id as string)));
  };

  const handleSaveToggle = async (post: Post) => {
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to save posts.');
      return;
    }

    const isSaved = savedPostIds.has(post.id);

    // Optimistic
    const next = new Set(savedPostIds);
    if (isSaved) next.delete(post.id); else next.add(post.id);
    setSavedPostIds(next);

    try {
      if (isSaved) {
        const { error } = await supabase
          .from('saved_posts')
          .delete()
          .eq('user_id', currentUserId)
          .eq('post_id', post.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('saved_posts')
          .insert({ user_id: currentUserId, post_id: post.id });
        // UNIQUE constraint → already saved is harmless; ignore
        if (error && !/duplicate key/i.test(error.message)) throw error;
      }
    } catch (err) {
      // Roll back optimistic state
      setSavedPostIds(savedPostIds);
      Alert.alert('Save failed', 'Could not update saved posts. Try again.');
    }
  };

  const handleLikeToggle = async (post: Post) => {
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to like posts.');
      return;
    }

    const isLiked = likedPostIds.has(post.id);
    if (!isLiked) tick();

    // Optimistic update
    const newLiked = new Set(likedPostIds);
    if (isLiked) newLiked.delete(post.id);
    else newLiked.add(post.id);
    setLikedPostIds(newLiked);

    setFeedPosts(prev => prev.map(p =>
      p.id === post.id
        ? { ...p, likes_count: (p.likes_count || 0) + (isLiked ? -1 : 1) }
        : p
    ));

    try {
      // supabase-js returns errors rather than throwing them, so without these
      // checks a failed like stayed lit and counted until the next reload.
      if (isLiked) {
        const { error } = await supabase
          .from('post_likes')
          .delete()
          .eq('post_id', post.id)
          .eq('user_id', currentUserId);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('post_likes')
          .insert({ post_id: post.id, user_id: currentUserId });
        // Already liked (a double-tap racing the heart) is the state we wanted.
        if (error && error.code !== '23505') throw error;
      }
      // social_posts.likes_count is updated by the trg_update_post_likes_count
      // trigger — no manual sync needed.
    } catch (err) {
      // Revert on error
      console.error('Like toggle error:', err);
      setLikedPostIds(likedPostIds);
      setFeedPosts(prev => prev.map(p =>
        p.id === post.id ? { ...p, likes_count: post.likes_count } : p
      ));
    }
  };

  const handleShare = async (post: Post) => {
    const authorName = post.profiles?.full_name?.trim() || 'someone on Gidi Connect';
    const message = `"${post.content}"\n\n— ${authorName} on Gidi Connect`;
    const hasImage = !!(post.media_urls && post.media_urls.length > 0);

    // Text-only post → use the platform Share sheet
    if (!hasImage) {
      try {
        await Share.share({ message, title: 'Post from Gidi Connect' });
      } catch (err) {
        console.error('Share error:', err);
      }
      return;
    }

    // Image post → download to cache and share the file as an attachment
    try {
      const available = await Sharing.isAvailableAsync();
      if (!available) {
        await Share.share({ message, title: 'Post from Gidi Connect' });
        return;
      }

      const stored = post.media_urls![0];
      // The file is private; download it through a signed URL. If it can't be
      // signed (deleted, or no longer visible), share the text alone.
      const url = await resolveMediaUrl(stored);
      if (!url) {
        await Share.share({ message, title: 'Post from Gidi Connect' });
        return;
      }
      const ext = (stored.split('.').pop()?.split('?')[0] || 'jpg').toLowerCase();
      const safeExt = ['jpg', 'jpeg', 'png', 'webp', 'gif'].includes(ext) ? ext : 'jpg';
      const filename = `gidi-share-${post.id}.${safeExt}`;
      const mimeType = safeExt === 'png' ? 'image/png'
        : safeExt === 'webp' ? 'image/webp'
        : safeExt === 'gif' ? 'image/gif'
        : 'image/jpeg';

      const file = await File.downloadFileAsync(
        url,
        new File(Paths.cache, filename),
        { idempotent: true }
      );

      await Sharing.shareAsync(file.uri, {
        mimeType,
        dialogTitle: 'Share post',
        UTI: safeExt === 'png' ? 'public.png' : 'public.jpeg',
      });
    } catch (err) {
      console.error('Image share failed, falling back to text:', err);
      try {
        await Share.share({ message, title: 'Post from Gidi Connect' });
      } catch {}
    }
  };

  const openComments = async (post: Post) => {
    setCommentsModalPost(post);
    setComments([]);
    setCommentsLoading(true);
    try {
      const { data: fetched, error } = await supabase
        .from('comments')
        .select('*')
        .eq('post_id', post.id)
        .order('created_at', { ascending: true });
      if (error) throw error;
      const rows = (fetched ?? []).filter((r: any) => !blockedIds.has(r.user_id));
      if (rows.length === 0) { setComments([]); return; }

      const userIds = [...new Set(rows.map((r: any) => r.user_id as string))];
      const { data: profs } = await supabase
        .from('profiles')
        .select('user_id, full_name, avatar_url')
        .in('user_id', userIds);

      const profMap = new Map((profs ?? []).map((p: any) => [p.user_id, p]));
      setComments(rows.map((r: any) => ({ ...r, profiles: profMap.get(r.user_id) ?? null })));
    } catch (err) {
      console.error('Error loading comments:', err);
    } finally {
      setCommentsLoading(false);
    }
  };

  /** Resolves true when the comment was posted, so the composer can clear. */
  const submitComment = async (text: string): Promise<boolean> => {
    if (!commentsModalPost || !text.trim()) return false;
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to comment.');
      return false;
    }
    if (!(await ensureTermsAccepted(currentUserId))) return false;

    setSubmittingComment(true);
    const content = text.trim();
    // When replying-to-a-reply, attach to the same top-level parent so threads
    // stay 1-level deep (Twitter-style). Find the root of the reply chain.
    let parentId: string | null = null;
    if (replyingTo) {
      const target = comments.find(c => c.id === replyingTo.id);
      parentId = target?.parent_comment_id ?? replyingTo.id;
    }
    try {
      const { data: inserted, error } = await supabase
        .from('comments')
        .insert({
          post_id: commentsModalPost.id,
          user_id: currentUserId,
          content,
          parent_comment_id: parentId,
        })
        .select()
        .single();
      if (error) throw error;

      // Append to list with current user's profile
      const myProfile = {
        full_name: currentUserName || 'You',
        avatar_url: currentUserAvatar,
      };
      setComments(prev => [...prev, { ...(inserted as any), profiles: myProfile }]);
      setReplyingTo(null);

      // Optimistically reflect the new count locally. The authoritative
      // social_posts.comments_count is updated by the
      // trg_update_post_comments_count trigger — no manual sync needed.
      const newCount = (commentsModalPost.comments_count || 0) + 1;
      setFeedPosts(prev => prev.map(p =>
        p.id === commentsModalPost.id ? { ...p, comments_count: newCount } : p
      ));
      setCommentsModalPost(prev => prev ? { ...prev, comments_count: newCount } : null);
      return true;
    } catch (err) {
      console.error('Submit comment error:', err);
      Alert.alert('Error', 'Failed to post comment. Please try again.');
      return false;
    } finally {
      setSubmittingComment(false);
    }
  };

  // ── Derived data ───────────────────────────────────────────────────
  const joinedCommunities = communities.filter(c => c.is_joined);

  const getHeaderTitle = (): string => {
    if (currentView === 'people') return 'People';
    if (currentView === 'communities') return 'Communities';
    if (currentView === 'community' && selectedCommunityName) return selectedCommunityName;
    return 'Home Feed';
  };

  // Filter posts based on current view
  const getVisiblePosts = (): Post[] => {
    let posts = feedPosts;

    // Never show content from blocked users (also covers realtime inserts,
    // since this runs on every render).
    if (blockedIds.size > 0) {
      posts = posts.filter(p => !blockedIds.has(p.user_id));
    }

    // Community-specific filter
    if (currentView === 'community' && selectedCommunityId) {
      posts = posts.filter(p => p.community_id === selectedCommunityId);
    }

    // Search filter
    if (feedSearch.trim()) {
      const q = feedSearch.toLowerCase();
      posts = posts.filter(post =>
        post.content.toLowerCase().includes(q) ||
        (post.profiles?.full_name ?? '').toLowerCase().includes(q) ||
        (post.communities?.name ?? '').toLowerCase().includes(q)
      );
    }

    return posts;
  };

  const visiblePosts = getVisiblePosts();
  // Hooks before the early return below.
  const feedWindow = useRenderWindow(visiblePosts.length, {
    resetKey: `${lane}|${currentView}|${selectedCommunityId}|${feedSearch}`,
    onEnd: loadOlderPosts,
  });

  if (!fontsLoaded) return null;

  return (
    <SafeAreaView style={styles.container} edges={['top']}>
      <StatusBar style={activeTheme === 'dark' ? 'light' : 'dark'} />

      {/* ── Header ─────────────────────────────────────────────────── */}
      <View style={styles.header}>
        <TouchableOpacity
          onPress={openDrawer}
          style={styles.hamburgerBtn}
          accessibilityLabel="Open menu"
          accessibilityRole="button"
        >
          <Ionicons name="menu" size={22} color={colors.text} />
        </TouchableOpacity>

        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>{getHeaderTitle()}</Text>
          {currentView === 'feed' && (
            <Animated.View style={[styles.headerLiveDot, { opacity: livePulse }]} />
          )}
        </View>

        <View style={styles.headerRight}>
          <NotificationsBell />
        </View>
      </View>

      {/* ── Polished segmented tabs (Feed | Communities | People) ── */}
      {currentView !== 'community' && (
        <View
          style={styles.tabsRow}
          onLayout={(e) => setTabsRowWidth(e.nativeEvent.layout.width)}
          accessibilityRole="tablist"
        >
          {/* One gold pill that slides between the tabs, rather than a new
              one appearing under each. Drawn first so the labels sit on it. */}
          {tabsRowWidth > 0 && (
            <Animated.View
              pointerEvents="none"
              style={[styles.tabIndicator, { width: tabWidth, transform: [{ translateX: tabShift }] }]}
            >
              <LinearGradient
                colors={['#FDE047', '#EAB308']}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={styles.tabIndicatorFill}
              />
            </Animated.View>
          )}
          {(['feed', 'communities', 'people'] as const).map((t, i) => {
            const active = tabIndex === i;
            const label = t === 'feed' ? 'Feed' : t === 'communities' ? 'Communities' : 'People';
            return (
              <TouchableOpacity
                key={t}
                onPress={() => handleTabPress(t)}
                style={styles.tabBtn}
                activeOpacity={0.7}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.tabBtnText, active && styles.tabBtnTextActive]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
      )}

      {/* ── Search Bar (feed / community views) ────────────────────── */}
      {(currentView === 'feed' || currentView === 'community') && (
        <View style={styles.searchContainer}>
          <Ionicons name="search" size={18} color={colors.textSecondary} />
          <TextInput
            style={styles.searchInput}
            placeholder={currentView === 'community' ? `Search in ${selectedCommunityName}...` : 'Search posts...'}
            placeholderTextColor={colors.textSecondary}
            value={feedSearch}
            onChangeText={setFeedSearch}
            autoCapitalize="none"
            returnKeyType="search"
          />
          {feedSearch.length > 0 && (
            <TouchableOpacity onPress={() => setFeedSearch('')}>
              <Ionicons name="close" size={16} color={colors.textSecondary} />
            </TouchableOpacity>
          )}
        </View>
      )}

      {/* ── Community Info Bar ─────────────────────────────────────── */}
      {currentView === 'community' && selectedCommunityId && (() => {
        const comm = communities.find(c => c.id === selectedCommunityId);
        if (!comm) return null;
        return (
          <View style={styles.communityInfoBar}>
            <CommunityIcon
              emoji={COMMUNITY_ICON_MAP[comm.name] ?? comm.icon}
              color={getCommunityColor(comm)}
              size={40}
            />
            <View style={styles.communityInfoText}>
              <Text style={styles.communityInfoName}>{comm.name}</Text>
              <Text style={styles.communityInfoMembers}>
                {comm.member_count} {comm.member_count === 1 ? 'member' : 'members'}
              </Text>
            </View>
            <TouchableOpacity
              style={[styles.communityJoinBtn, comm.is_joined && styles.communityJoinedBtn]}
              onPress={() => handleJoinCommunity(comm.id)}
            >
              <Text style={[styles.communityJoinBtnText, comm.is_joined && styles.communityJoinedBtnText]}>
                {comm.is_joined ? 'Joined' : 'Join'}
              </Text>
            </TouchableOpacity>
          </View>
        );
      })()}

      {/* ── Main Content ───────────────────────────────────────────── */}
      <ScrollView
        style={styles.content}
        contentContainerStyle={{ paddingBottom: tabBarSpace + (showFab ? 64 : 0) }}
        showsVerticalScrollIndicator={false}
        onScroll={currentView === 'feed' || currentView === 'community' ? feedWindow.onScroll : undefined}
        scrollEventThrottle={feedWindow.scrollEventThrottle}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.cardBackground}
          />
        }
      >
        {/* Composer card — available on Feed AND inside a community.
            In community view the composer locks destination to that community. */}
        {(currentView === 'feed' || currentView === 'community') && currentUserId && (
          <View style={styles.composerCard}>
            <View style={styles.composerAvatar}>
              {currentUserAvatar ? (
                <Image source={{ uri: currentUserAvatar }} style={styles.composerAvatarImg} />
              ) : (
                <Text style={styles.composerAvatarText}>{getInitials(currentUserName || 'You')}</Text>
              )}
            </View>
            <TouchableOpacity
              style={styles.composerInputBtn}
              onPress={handleOpenCreateModal}
              activeOpacity={0.85}
              accessibilityRole="button"
              accessibilityLabel="Write a post"
            >
              {currentView === 'community' && selectedCommunityName ? (
                <Text style={styles.composerPlaceholder}>
                  {`Share something with ${selectedCommunityName}…`}
                </Text>
              ) : (
                <RotatingText
                  items={COMPOSER_PROMPTS}
                  active={isFocused && currentView === 'feed'}
                  style={styles.composerPlaceholder}
                />
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.composerCameraBtn}
              onPress={handleOpenCreateModal}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={['#FDE047', '#EAB308']}
                start={{ x: 0, y: 0 }}
                end={{ x: 0, y: 1 }}
                style={styles.composerCameraGradient}
              >
                <Ionicons name="camera" size={18} color="#18181B" />
              </LinearGradient>
            </TouchableOpacity>
          </View>
        )}

        {/* Feed lane: Following / Discover. Not shown inside a single
            community, where the community already is the audience. */}
        {currentView === 'feed' && (
          <View style={styles.sortRow}>
            {(['following', 'discover'] as const).map((l) => {
              const active = lane === l;
              return (
                <TouchableOpacity
                  key={l}
                  style={[styles.sortChip, active && styles.sortChipActive]}
                  // Choosing a lane stops the cold-start rule from moving it
                  // back on the next fetch.
                  onPress={() => { if (lane !== l) select(); setLaneLocked(true); setLane(l); }}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={l === 'following' ? 'Following feed' : 'Discover feed'}
                >
                  <Ionicons
                    name={l === 'following' ? 'people-outline' : 'compass-outline'}
                    size={14}
                    color={active ? '#18181B' : colors.textSecondary}
                  />
                  <Text style={[styles.sortChipLabel, active && styles.sortChipLabelActive]}>
                    {l === 'following' ? 'Following' : 'Discover'}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Feed / Community Feed View */}
        {(currentView === 'feed' || currentView === 'community') && (
          <>
            {!feedReady ? (
              // Placeholder cards in the shape of posts, breathing while the
              // feed loads.
              [0, 1, 2].map((n) => (
                <View key={n} style={[styles.postCard, styles.skeletonCard]}>
                  <View style={styles.skeletonHeader}>
                    <Pulse style={styles.skeletonAvatar} />
                    <View style={styles.skeletonLines}>
                      <Pulse style={[styles.skeletonLine, { width: '45%' }]} />
                      <Pulse style={[styles.skeletonLine, { width: '25%' }]} />
                    </View>
                  </View>
                  <Pulse style={[styles.skeletonLine, { width: '90%' }]} />
                  <Pulse style={[styles.skeletonLine, { width: n === 1 ? '60%' : '75%' }]} />
                  {n === 0 && <Pulse style={styles.skeletonMedia} />}
                </View>
              ))
            ) : visiblePosts.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons
                  name={currentView === 'community' ? 'people-outline' : 'chatbubble-outline'}
                  size={48}
                  color={colors.textSecondary}
                />
                <Text style={styles.emptyStateTitle}>
                  {currentView === 'community'
                    ? 'No Posts in This Community'
                    : lane === 'following'
                      ? 'Nothing from your circle yet'
                      : 'No Posts Yet'}
                </Text>
                <Text style={styles.emptyStateText}>
                  {currentView === 'community'
                    ? 'Be the first to post in this community!'
                    : lane === 'following'
                      // Says what the lane holds, so an empty one reads as
                      // "follow some people" rather than "the app is broken".
                      ? 'This feed shows people you follow and communities you have joined.'
                      : 'Be the first to share something with the community!'}
                </Text>
                {currentView === 'feed' && lane === 'following' && (
                  <TouchableOpacity
                    style={styles.emptyStateAction}
                    onPress={() => { setLaneLocked(true); setLane('discover'); }}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel="Browse Discover"
                  >
                    <Ionicons name="compass-outline" size={16} color="#18181B" />
                    <Text style={styles.emptyStateActionText}>Browse Lagos</Text>
                  </TouchableOpacity>
                )}
              </View>
            ) : (
              visiblePosts.slice(0, feedWindow.count).map((post: Post, index: number) => (
                <Appear key={post.id} index={index} style={styles.postCard}>
                  {/* Post Header */}
                  <View style={styles.postHeader}>
                    <TouchableOpacity onPress={() => openUserProfile(post.user_id)}>
                      <View style={styles.avatar}>
                        {post.profiles?.avatar_url ? (
                          <Image source={{ uri: post.profiles.avatar_url }} style={styles.avatarImg} />
                        ) : (
                          <Text style={styles.avatarText}>
                            {getInitials(
                              post.profiles?.full_name?.trim() ||
                              post.profiles?.username?.trim() ||
                              'A'
                            )}
                          </Text>
                        )}
                      </View>
                    </TouchableOpacity>
                    <View style={styles.postAuthorInfo}>
                      <TouchableOpacity onPress={() => openUserProfile(post.user_id)}>
                        <Text style={styles.postAuthor}>
                          {post.profiles?.full_name?.trim() ||
                           (post.profiles?.username ? `@${post.profiles.username}` : 'Anonymous User')}
                        </Text>
                      </TouchableOpacity>
                      <View style={styles.postMeta}>
                        {post.communities?.name && currentView !== 'community' && (
                          <>
                            <Text style={styles.postCommunityTag}>{post.communities.name}</Text>
                            <Text style={styles.postMetaText}> · </Text>
                          </>
                        )}
                        <Text style={styles.postMetaText}>{formatTimeAgo(post.created_at)}</Text>
                      </View>
                    </View>
                    {currentUserId === post.user_id ? (
                      <View style={styles.postMenu}>
                        <TouchableOpacity
                          style={styles.menuButton}
                          onPress={() => handleEditPost(post)}
                        >
                          <Ionicons name="pencil-outline" size={16} color={colors.textSecondary} />
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={[styles.menuButton, styles.menuButtonDelete]}
                          onPress={() => handleDeletePost(post.id)}
                        >
                          <Ionicons name="trash-outline" size={16} color={colors.error} />
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <View style={styles.postMenu}>
                        <TouchableOpacity
                          style={styles.menuButton}
                          onPress={() => handlePostMenu(post)}
                          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                        >
                          <Ionicons name="ellipsis-horizontal" size={16} color={colors.textSecondary} />
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>

                  {/* Post Content — double-tap to like */}
                  <DoubleTapLike
                    onDoubleTap={() => {
                      if (!likedPostIds.has(post.id)) handleLikeToggle(post);
                      else tick();
                    }}
                  >
                  <View style={styles.postContent}>
                    <Text style={styles.postContentText}>
                      {post.content.split(/(@\w+|#\w+)/g).map((chunk, i) => {
                        if (chunk.startsWith('@')) {
                          return (
                            <Text
                              key={i}
                              style={styles.mentionInline}
                              onPress={() => openMention(chunk)}
                            >
                              {chunk}
                            </Text>
                          );
                        }
                        if (chunk.startsWith('#')) {
                          return (
                            <Text
                              key={i}
                              style={styles.hashtagInline}
                              onPress={() => setFeedSearch(chunk)}
                            >
                              {chunk}
                            </Text>
                          );
                        }
                        return <Text key={i}>{chunk}</Text>;
                      })}
                    </Text>
                    {post.media_urls && post.media_urls.length > 0 && (
                      <PostImage uri={post.media_urls[0]} style={styles.postImage} />
                    )}
                  </View>
                  </DoubleTapLike>

                  {/* Poll widget — only for post_type='poll' */}
                  {post.post_type === 'poll' && (
                    <PollCard postId={post.id} currentUserId={currentUserId} />
                  )}

                  {/* Post Actions */}
                  <View style={styles.postActions}>
                    <LikeButton
                      liked={likedPostIds.has(post.id)}
                      count={post.likes_count || 0}
                      onPress={() => handleLikeToggle(post)}
                      idleColor={colors.textSecondary}
                      style={styles.actionButton}
                      textStyle={styles.actionText}
                    />
                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={() => openComments(post)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="chatbubble-outline" size={18} color={colors.textSecondary} />
                      <Text style={styles.actionText}>{post.comments_count || 0}</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.actionButton}
                      onPress={() => handleShare(post)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="share-outline" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.actionButton, { marginLeft: 'auto' }]}
                      onPress={() => handleSaveToggle(post)}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons
                        name={savedPostIds.has(post.id) ? 'bookmark' : 'bookmark-outline'}
                        size={18}
                        color={savedPostIds.has(post.id) ? colors.primary : colors.textSecondary}
                      />
                    </TouchableOpacity>
                  </View>
                </Appear>
              ))
            )}
            {feedReady && visiblePosts.length > 0 && feedWindow.count >= visiblePosts.length && (
              loadingOlder ? (
                <ActivityIndicator style={styles.feedFooter} color={colors.primary} />
              ) : !hasOlderPosts ? (
                <Text style={styles.feedFooterText}>You're all caught up</Text>
              ) : null
            )}
          </>
        )}

        {/* Communities View — polished gradient-emoji cards */}
        {currentView === 'communities' && (
          <>
            {/* Create community CTA */}
            <TouchableOpacity
              style={styles.createCommunityRow}
              onPress={handleOpenCreateCommunityModal}
              activeOpacity={0.85}
            >
              <LinearGradient
                colors={['#FDE047', '#EAB308']}
                start={{ x: 0, y: 0 }}
                end={{ x: 1, y: 1 }}
                style={styles.createCommunityIcon}
              >
                <Ionicons name="add" size={20} color="#18181B" />
              </LinearGradient>
              <Text style={styles.createCommunityText}>Start a community</Text>
              <Ionicons name="chevron-forward" size={18} color={colors.textSecondary} />
            </TouchableOpacity>

            {communities.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name="people-circle-outline" size={48} color={colors.textSecondary} />
                <Text style={styles.emptyStateTitle}>No Communities Yet</Text>
                <Text style={styles.emptyStateText}>Be the first to start one for your part of Lagos.</Text>
              </View>
            ) : (
              communities.map((comm, index) => {
                const color = getCommunityColor(comm);
                const icon = COMMUNITY_ICON_MAP[comm.name] ?? comm.icon;
                return (
                  <Appear key={comm.id} index={index}>
                  <PressScale
                    style={styles.communityCard}
                    onPress={() => handleSelectCommunity(comm)}
                    accessibilityRole="button"
                    accessibilityLabel={`${comm.name}, ${comm.member_count} ${comm.member_count === 1 ? 'member' : 'members'}`}
                  >
                    {/* Staggered so the list glints one tile at a time. */}
                    <CommunityIcon emoji={icon} color={color} size={54} delay={index * 600} />
                    <View style={styles.communityCardInfo}>
                      <Text style={styles.communityCardName} numberOfLines={1}>{comm.name}</Text>
                      <Text style={styles.communityCardMeta}>
                        <Text style={styles.communityCardMembers}>{comm.member_count}</Text>
                        {comm.member_count === 1 ? ' member' : ' members'}
                      </Text>
                    </View>
                    <TouchableOpacity
                      onPress={(e) => { e.stopPropagation?.(); handleJoinCommunity(comm.id); }}
                      activeOpacity={0.85}
                    >
                      {comm.is_joined ? (
                        <View style={styles.communityCardJoinedBtn}>
                          <Text style={styles.communityCardJoinedText}>Joined</Text>
                        </View>
                      ) : (
                        <LinearGradient
                          colors={['#FDE047', '#EAB308']}
                          start={{ x: 0, y: 0 }}
                          end={{ x: 0, y: 1 }}
                          style={styles.communityCardJoinBtn}
                        >
                          <Text style={styles.communityCardJoinText}>Join</Text>
                        </LinearGradient>
                      )}
                    </TouchableOpacity>
                  </PressScale>
                  </Appear>
                );
              })
            )}
          </>
        )}

        {/* People View */}
        {currentView === 'people' && (
          <>
            <View style={styles.peopleSearchBar}>
              <Ionicons name="search" size={18} color={colors.textSecondary} />
              <TextInput
                style={styles.searchInput}
                placeholder="Search people..."
                placeholderTextColor={colors.textSecondary}
                value={peopleSearch}
                onChangeText={setPeopleSearch}
                autoCapitalize="none"
              />
            </View>

            {/* Only a private account ever has these: following a public
                account is accepted on arrival. */}
            {followRequests.length > 0 && (
              <View style={styles.requestsBlock}>
                <Text style={styles.requestsTitle}>
                  {followRequests.length === 1
                    ? '1 follow request'
                    : `${followRequests.length} follow requests`}
                </Text>
                {followRequests.map(req => (
                  <View key={req.follow_id} style={styles.requestRow}>
                    <View style={styles.requestAvatar}>
                      {req.avatar_url ? (
                        <Image source={{ uri: req.avatar_url }} style={styles.requestAvatarImg} />
                      ) : (
                        <Text style={styles.requestAvatarText}>{getInitials(req.full_name)}</Text>
                      )}
                    </View>
                    <Text style={styles.requestName} numberOfLines={1}>{req.full_name}</Text>
                    <TouchableOpacity
                      style={styles.requestApprove}
                      onPress={() => handleApproveRequest(req)}
                      activeOpacity={0.85}
                      accessibilityRole="button"
                      accessibilityLabel={`Approve ${req.full_name}`}
                    >
                      <Text style={styles.requestApproveText}>Approve</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleDeclineRequest(req)}
                      activeOpacity={0.85}
                      accessibilityRole="button"
                      accessibilityLabel={`Decline ${req.full_name}`}
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="close" size={18} color={colors.textSecondary} />
                    </TouchableOpacity>
                  </View>
                ))}
              </View>
            )}

            {peopleLoading ? (
              <View style={styles.emptyState}>
                <ActivityIndicator size="large" color={colors.primary} />
                <Text style={styles.emptyStateText}>Finding people...</Text>
              </View>
            ) : people.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name="person-outline" size={48} color={colors.textSecondary} />
                <Text style={styles.emptyStateTitle}>No People Yet</Text>
                <Text style={styles.emptyStateText}>
                  Be the first to join the GIDI community!
                </Text>
              </View>
            ) : (
              people
                .filter(p => !blockedIds.has(p.user_id))
                .filter(p =>
                  !peopleSearch.trim() ||
                  p.full_name.toLowerCase().includes(peopleSearch.toLowerCase())
                )
                .map((person, index) => {
                  // "HOT" badge for people who have meaningful audience — matches the V2 polish.
                  const isHot = person.followers_count >= 1000;
                  return (
                    <Appear key={person.user_id} index={index}>
                    <PressScale
                      style={styles.personCard}
                      onPress={() => openUserProfile(person.user_id)}
                      accessibilityRole="button"
                      accessibilityLabel={`${person.full_name}, open profile`}
                    >
                      <View style={styles.personAvatarOuter}>
                        <View style={styles.personAvatarWrap}>
                          {person.avatar_url ? (
                            <Image source={{ uri: person.avatar_url }} style={styles.personAvatarImg} />
                          ) : (
                            <Text style={styles.personAvatarText}>
                              {getInitials(person.full_name)}
                            </Text>
                          )}
                        </View>
                        {isHot && (
                          <LinearGradient
                            colors={['#FDE047', '#EAB308']}
                            start={{ x: 0, y: 0 }}
                            end={{ x: 1, y: 1 }}
                            style={styles.personHotBadge}
                          >
                            <Text style={styles.personHotBadgeText}>HOT</Text>
                          </LinearGradient>
                        )}
                      </View>
                      <View style={styles.personInfo}>
                        <Text style={styles.personName}>{person.full_name}</Text>
                        {person.bio ? (
                          <Text style={styles.personBio} numberOfLines={1}>{person.bio}</Text>
                        ) : null}
                        <Text style={styles.personFollowers}>
                          <Text style={styles.personFollowersNum}>{person.followers_count.toLocaleString()}</Text>
                          {person.followers_count === 1 ? ' follower' : ' followers'}
                        </Text>
                      </View>
                      {currentUserId ? (
                        <TouchableOpacity
                          onPress={() => handleFollowToggle(person.user_id)}
                          activeOpacity={0.85}
                        >
                          {person.follow_state !== 'none' ? (
                            <View style={styles.followingBtn}>
                              <Text style={styles.followingBtnText}>
                                {followLabel(person.follow_state)}
                              </Text>
                            </View>
                          ) : (
                            <LinearGradient
                              colors={['#FDE047', '#EAB308']}
                              start={{ x: 0, y: 0 }}
                              end={{ x: 0, y: 1 }}
                              style={styles.followBtn}
                            >
                              <Text style={styles.followBtnText}>Follow</Text>
                            </LinearGradient>
                          )}
                        </TouchableOpacity>
                      ) : null}
                    </PressScale>
                    </Appear>
                  );
                })
            )}
          </>
        )}
      </ScrollView>

      {/* ── Floating Action Button ─────────────────────────────────── */}
      {showFab && (
        <Animated.View
          style={[
            styles.fab,
            // Above the floating tab bar, which the old inset no longer cleared.
            { bottom: tabBarHeight + 14, transform: [{ scale: Animated.multiply(fabIn, fabPress) }] },
          ]}
        >
          {/* The same gold as the tab pill and the Join/Follow buttons, in
              both themes. colors.primary is a darker gold in light mode. */}
          <LinearGradient
            colors={['#FDE047', '#EAB308']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.fabFill}
          />
          <TouchableOpacity
            style={styles.fabHit}
            onPress={() => { tick(); handleOpenCreateModal(); }}
            onPressIn={() => fabSpring(0.88)}
            onPressOut={() => fabSpring(1)}
            activeOpacity={1}
            accessibilityRole="button"
            accessibilityLabel="Create a post"
          >
            <Ionicons name="add" size={28} color="#000" />
          </TouchableOpacity>
        </Animated.View>
      )}

      {/* ── Slide-out Drawer ───────────────────────────────────────── */}
      <SocialDrawer
        visible={drawerVisible}
        onClose={closeDrawer}
        communities={communities}
        joinedCommunities={joinedCommunities}
        onSelectFeed={handleSelectFeed}
        onSelectCommunity={handleSelectCommunity}
        onSelectPeople={handleSelectPeople}
        onCreateCommunity={handleOpenCreateCommunityModal}
        currentView={currentView}
        selectedCommunityId={selectedCommunityId}
        avatarUrl={currentUserAvatar}
        userName={currentUserName}
        slideAnim={slideAnim}
      />

      {/* CreatePostModal is mounted once at App.tsx via CreatePostModalProvider.
          Open it via handleOpenCreateModal / handleEditPost above. */}

      {/* ── Create Community Modal ─────────────────────────────────── */}
      <Modal
        visible={showCreateCommunityModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setShowCreateCommunityModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalContainer}
        >
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <TouchableOpacity onPress={() => setShowCreateCommunityModal(false)}>
                <Ionicons name="close" size={20} color={colors.text} />
              </TouchableOpacity>
              <Text style={styles.modalTitle}>New Community</Text>
              <TouchableOpacity
                onPress={handleCreateCommunity}
                disabled={creatingCommunity || !newCommunityName.trim()}
              >
                <Text style={[
                  styles.modalSubmit,
                  (!newCommunityName.trim() || creatingCommunity) && styles.modalSubmitDisabled
                ]}>
                  {creatingCommunity ? 'Creating...' : 'Create'}
                </Text>
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.modalBody} keyboardShouldPersistTaps="handled">
              {/* Live Preview */}
              <View style={styles.ccPreviewRow}>
                {/* The real badge, so the preview is what the community will
                    look like; keyed so a new pick re-renders it fresh. */}
                <CommunityIcon
                  key={`${newCommunityEmoji}${newCommunityColor}`}
                  emoji={newCommunityEmoji}
                  color={newCommunityColor}
                  size={56}
                />
                <View style={styles.ccPreviewText}>
                  <Text style={styles.ccPreviewName} numberOfLines={1}>
                    {newCommunityName.trim() || 'Community name'}
                  </Text>
                  <Text style={styles.ccPreviewMeta}>0 members</Text>
                </View>
              </View>

              {/* Name Input */}
              <View style={styles.modalInputGroup}>
                <Text style={styles.modalInputLabel}>Community Name *</Text>
                <TextInput
                  style={styles.modalInput}
                  placeholder="e.g. Lekki Foodies"
                  placeholderTextColor={colors.textSecondary}
                  value={newCommunityName}
                  onChangeText={setNewCommunityName}
                  maxLength={50}
                  autoCapitalize="words"
                />
              </View>

              {/* Description Input */}
              <View style={styles.modalInputGroup}>
                <Text style={styles.modalInputLabel}>Description (Optional)</Text>
                <TextInput
                  style={[styles.modalInput, { minHeight: 72, textAlignVertical: 'top' }]}
                  placeholder="What is this community about?"
                  placeholderTextColor={colors.textSecondary}
                  value={newCommunityDescription}
                  onChangeText={setNewCommunityDescription}
                  maxLength={200}
                  multiline
                />
              </View>

              {/* Emoji Picker */}
              <View style={styles.modalInputGroup}>
                <Text style={styles.modalInputLabel}>Choose Icon</Text>
                <View style={styles.emojiGrid}>
                  {COMMUNITY_EMOJIS.map((emoji, i) => (
                    <TouchableOpacity
                      key={i}
                      style={[
                        styles.emojiCell,
                        newCommunityEmoji === emoji && { backgroundColor: newCommunityColor, borderColor: newCommunityColor },
                      ]}
                      onPress={() => setNewCommunityEmoji(emoji)}
                    >
                      <Text style={styles.emojiCellText}>{emoji}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              </View>

              {/* Color Picker */}
              <View style={[styles.modalInputGroup, { marginBottom: 32 }]}>
                <Text style={styles.modalInputLabel}>Choose Color</Text>
                <View style={styles.colorRow}>
                  {COLOR_PALETTE.map((item) => (
                    <TouchableOpacity
                      key={item.color}
                      style={[
                        styles.colorSwatch,
                        { backgroundColor: item.color },
                        newCommunityColor === item.color && styles.colorSwatchSelected,
                      ]}
                      onPress={() => setNewCommunityColor(item.color)}
                    />
                  ))}
                </View>
              </View>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* ── User Profile Modal ─────────────────────────────────────── */}
      <Modal
        visible={!!viewingProfile}
        animationType="slide"
        transparent={false}
        onRequestClose={() => setViewingProfile(null)}
      >
        {/* A Modal is its own native window, so SafeAreaView inside it can't reach
            the app's SafeAreaProvider and pads nothing: the header slid under
            the status bar, where iOS takes the taps, and the back button by the
            clock did nothing. Each full-screen Modal needs its own provider. */}
        <SafeAreaProvider>
        <SafeAreaView style={styles.container}>
          <View style={styles.profileModalHeader}>
            <TouchableOpacity
              onPress={() => setViewingProfile(null)}
              style={styles.profileModalBack}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel="Back"
            >
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </TouchableOpacity>
          </View>

          {viewingProfileLoading || !viewingProfile?.full_name ? (
            <View style={styles.emptyState}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : (
            <ScrollView style={styles.content} showsVerticalScrollIndicator={false}>
              <View style={styles.profileModalInfo}>
                <View style={styles.profileModalAvatar}>
                  {viewingProfile.avatar_url ? (
                    <Image source={{ uri: viewingProfile.avatar_url }} style={styles.profileModalAvatarImg} />
                  ) : (
                    <Text style={styles.profileModalAvatarText}>
                      {getInitials(viewingProfile.full_name)}
                    </Text>
                  )}
                </View>
                <Text style={styles.profileModalName}>{viewingProfile.full_name}</Text>
                {viewingProfile.bio ? (
                  <Text style={styles.profileModalBio}>{viewingProfile.bio}</Text>
                ) : null}

                <View style={styles.profileModalStats}>
                  <View style={styles.profileModalStat}>
                    <Text style={styles.profileModalStatNum}>{viewingProfilePosts.length}</Text>
                    <Text style={styles.profileModalStatLabel}>Posts</Text>
                  </View>
                  <View style={styles.profileModalStatDivider} />
                  <View style={styles.profileModalStat}>
                    <Text style={styles.profileModalStatNum}>{viewingProfile.followers_count}</Text>
                    <Text style={styles.profileModalStatLabel}>Followers</Text>
                  </View>
                  <View style={styles.profileModalStatDivider} />
                  <View style={styles.profileModalStat}>
                    <Text style={styles.profileModalStatNum}>{viewingProfile.following_count}</Text>
                    <Text style={styles.profileModalStatLabel}>Following</Text>
                  </View>
                </View>

                {currentUserId && currentUserId !== viewingProfile.user_id ? (
                  <View style={styles.profileModalActionRow}>
                    <TouchableOpacity
                      style={[
                        styles.profileModalFollowBtn,
                        viewingProfile.follow_state !== 'none' && styles.profileModalFollowingBtn,
                      ]}
                      onPress={() => handleFollowToggle(viewingProfile.user_id)}
                    >
                      <Text style={[
                        styles.profileModalFollowBtnText,
                        viewingProfile.follow_state !== 'none' && styles.profileModalFollowingBtnText,
                      ]}>
                        {followLabel(viewingProfile.follow_state)}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.profileModalBlockBtn}
                      onPress={() =>
                        handleBlockUser(
                          viewingProfile.user_id,
                          viewingProfile.full_name?.trim() || 'this user',
                        )
                      }
                      hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    >
                      <Ionicons name="ban-outline" size={18} color={colors.error} />
                    </TouchableOpacity>
                  </View>
                ) : currentUserId ? (
                  <TouchableOpacity
                    style={[
                      styles.profileModalFollowBtn,
                      viewingProfile.follow_state !== 'none' && styles.profileModalFollowingBtn,
                    ]}
                    onPress={() => handleFollowToggle(viewingProfile.user_id)}
                  >
                    <Text style={[
                      styles.profileModalFollowBtnText,
                      viewingProfile.follow_state !== 'none' && styles.profileModalFollowingBtnText,
                    ]}>
                      {followLabel(viewingProfile.follow_state)}
                    </Text>
                  </TouchableOpacity>
                ) : null}
              </View>

              <PostGrid posts={viewingProfilePosts} emptyMessage="No posts yet" />
              <View style={{ height: 32 }} />
            </ScrollView>
          )}
        </SafeAreaView>
        </SafeAreaProvider>
      </Modal>

      {/* ── Comments Modal ─────────────────────────────────────────── */}
      <Modal
        visible={!!commentsModalPost}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setCommentsModalPost(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalContainer}
        >
          <View style={styles.commentsSheet}>
            {/* Header */}
            <View style={styles.modalHeader}>
              <TouchableOpacity onPress={() => setCommentsModalPost(null)}>
                <Ionicons name="close" size={22} color={colors.text} />
              </TouchableOpacity>
              <Text style={styles.modalTitle}>
                {comments.length} {comments.length === 1 ? 'Comment' : 'Comments'}
              </Text>
              <View style={{ width: 22 }} />
            </View>

            {/* Comments list */}
            <ScrollView
              style={styles.commentsList}
              contentContainerStyle={{ paddingVertical: 12 }}
              keyboardShouldPersistTaps="handled"
            >
              {commentsLoading ? (
                <ActivityIndicator size="small" color={colors.primary} style={{ marginTop: 24 }} />
              ) : comments.length === 0 ? (
                <View style={styles.emptyComments}>
                  <Ionicons name="chatbubble-outline" size={36} color={colors.textSecondary} />
                  <Text style={styles.emptyCommentsText}>Be the first to comment</Text>
                </View>
              ) : (
                (() => {
                  // Group: top-level comments and their replies (1-level deep).
                  const topLevel = comments.filter(c => !c.parent_comment_id);
                  const repliesByParent = new Map<string, Comment[]>();
                  for (const c of comments) {
                    if (!c.parent_comment_id) continue;
                    const list = repliesByParent.get(c.parent_comment_id) ?? [];
                    list.push(c);
                    repliesByParent.set(c.parent_comment_id, list);
                  }

                  const renderRow = (c: Comment, indent: boolean) => (
                    <View
                      key={c.id}
                      style={[styles.commentRow, indent && styles.commentRowReply]}
                    >
                      <View style={styles.commentAvatar}>
                        {c.profiles?.avatar_url ? (
                          <Image source={{ uri: c.profiles.avatar_url }} style={styles.commentAvatarImg} />
                        ) : (
                          <Text style={styles.commentAvatarText}>
                            {getInitials(c.profiles?.full_name || 'A')}
                          </Text>
                        )}
                      </View>
                      <View style={styles.commentBody}>
                        {/* Long-press a comment (not your own) to report or block */}
                        <TouchableOpacity
                          activeOpacity={0.8}
                          onLongPress={() => handleCommentMenu(c)}
                          disabled={c.user_id === currentUserId}
                        >
                          <View style={styles.commentBubble}>
                            <Text style={styles.commentName}>{c.profiles?.full_name || 'User'}</Text>
                            <Text style={styles.commentText}>{c.content}</Text>
                          </View>
                        </TouchableOpacity>
                        <View style={styles.commentMetaRow}>
                          <Text style={styles.commentTime}>{formatTimeAgo(c.created_at)}</Text>
                          <TouchableOpacity
                            onPress={() => setReplyingTo({ id: c.id, name: c.profiles?.full_name || 'User' })}
                            hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
                          >
                            <Text style={styles.commentReplyBtn}>Reply</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    </View>
                  );

                  return topLevel.map((parent) => (
                    <View key={parent.id}>
                      {renderRow(parent, false)}
                      {(repliesByParent.get(parent.id) ?? []).map((r) => renderRow(r, true))}
                    </View>
                  ));
                })()
              )}
            </ScrollView>

            {/* "Replying to X" banner — visible only when a reply target is set */}
            {replyingTo && (
              <View style={styles.replyBanner}>
                <Text style={styles.replyBannerText}>
                  Replying to <Text style={styles.replyBannerName}>{replyingTo.name}</Text>
                </Text>
                <TouchableOpacity
                  onPress={() => setReplyingTo(null)}
                  hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                >
                  <Ionicons name="close" size={16} color={colors.textSecondary} />
                </TouchableOpacity>
              </View>
            )}

            {/* Input. Its text lives in CommentComposer, so typing redraws the
                box and not this whole screen and its feed (audit PERF-03). */}
            <CommentComposer
              placeholder={replyingTo ? `Reply to ${replyingTo.name}...` : 'Add a comment...'}
              submitting={submittingComment}
              onSubmit={submitComment}
              styles={styles}
              colors={colors}
            />
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const getStyles = (colors: any, insets: any) => StyleSheet.create({
  feedFooter: { marginVertical: 20 },
  feedFooterText: {
    textAlign: 'center',
    color: colors.textSecondary,
    fontSize: 13,
    marginVertical: 20,
  },
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  // ── Header — polished ──────────────────────────────────────────────
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(234,179,8,0.08)',
    gap: 10,
  },
  hamburgerBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(255,255,255,0.04)',
  },
  headerTitleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerTitle: {
    fontSize: 15,
    fontFamily: 'Orbitron_900Black',
    color: polished.goldMid,
    letterSpacing: 2,
    textShadowColor: 'rgba(234,179,8,0.55)',
    textShadowRadius: 8,
    textShadowOffset: { width: 0, height: 0 },
  },
  headerLiveDot: {
    width: 9,
    height: 9,
    borderRadius: 4.5,
    backgroundColor: '#22C55E',
    shadowColor: '#22C55E',
    shadowOpacity: 0.9,
    shadowRadius: 6,
    elevation: 4,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  headerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  // ── Search ──────────────────────────────────────────────────────────
  searchContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    marginHorizontal: 16,
    marginTop: 12,
    marginBottom: 4,
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: colors.text,
    marginLeft: 8,
  },
  // ── Community Info Bar ──────────────────────────────────────────────
  communityInfoBar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
    gap: 12,
  },
  communityInfoText: {
    flex: 1,
  },
  communityInfoName: {
    fontSize: 15,
    fontWeight: '700',
    color: colors.text,
  },
  communityInfoMembers: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  communityJoinBtn: {
    paddingHorizontal: 18,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: polished.goldDeep,
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.5,
    shadowRadius: 10,
    elevation: 4,
  },
  communityJoinedBtn: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: colors.border,
    shadowOpacity: 0,
    elevation: 0,
  },
  communityJoinBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#18181B',
    letterSpacing: 0.2,
  },
  communityJoinedBtnText: {
    color: colors.textSecondary,
  },
  // ── Content ─────────────────────────────────────────────────────────
  content: {
    flex: 1,
    paddingHorizontal: 16,
    paddingTop: 12,
  },
  // ── Post Cards — polished ──────────────────────────────────────────
  postCard: {
    backgroundColor: colors.cardBackground,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 0,
    marginBottom: 12,
    overflow: 'hidden',
  },
  postHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    padding: 14,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#27272A',
    borderWidth: 2,
    borderColor: polished.goldDeep,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  avatarImg: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  avatarText: {
    fontSize: 14,
    fontWeight: '900',
    color: polished.goldMid,
  },
  postAuthorInfo: {
    flex: 1,
  },
  postAuthor: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
    marginBottom: 2,
  },
  postMeta: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  postMetaText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  postCommunityTag: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.primary,
  },
  postMenu: {
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
  },
  menuButton: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.border,
  },
  menuButtonDelete: {
    backgroundColor: colors.error + '18',
  },
  postContent: {
    paddingHorizontal: 14,
    paddingBottom: 12,
  },
  postContentText: {
    fontSize: 14,
    color: colors.text,
    lineHeight: 20,
  },
  mentionInline: {
    color: colors.primary,
    fontWeight: '700',
  },
  hashtagInline: {
    color: '#3B82F6',
    fontWeight: '700',
  },
  postImage: {
    width: '100%',
    height: 220,
    borderRadius: 14,
    marginTop: 10,
  },
  postActions: {
    flexDirection: 'row',
    gap: 18,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 14,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: 'rgba(255,255,255,0.06)',
  },
  actionButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  actionText: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  // ── Loading placeholders ────────────────────────────────────────────
  skeletonCard: {
    padding: 14,
    gap: 10,
  },
  skeletonHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 2,
  },
  skeletonAvatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surfaceRaised,
  },
  skeletonLines: {
    flex: 1,
    gap: 8,
  },
  skeletonLine: {
    height: 10,
    borderRadius: 5,
    backgroundColor: colors.surfaceRaised,
  },
  skeletonMedia: {
    height: 160,
    marginTop: 4,
    borderRadius: 14,
    backgroundColor: colors.surfaceRaised,
  },
  // ── FAB ─────────────────────────────────────────────────────────────
  fabHit: {
    width: '100%',
    height: '100%',
    borderRadius: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fabFill: {
    ...StyleSheet.absoluteFillObject,
    borderRadius: 28,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: insets.bottom + 20,
    width: 56,
    height: 56,
    borderRadius: 28,
    // Solid under the gradient so iOS can draw the glow from the shape.
    backgroundColor: '#EAB308',
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
    shadowColor: polished.goldDeep,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.45,
    shadowRadius: 10,
  },
  // ── Follow requests ─────────────────────────────────────────────────
  requestsBlock: {
    backgroundColor: colors.cardBackground,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginBottom: 16,
    gap: 10,
  },
  requestsTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    letterSpacing: 0.3,
  },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  requestAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surfaceRaised ?? colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  requestAvatarImg: {
    width: '100%',
    height: '100%',
  },
  requestAvatarText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  requestName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
  requestApprove: {
    paddingHorizontal: 14,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  requestApproveText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#18181B',
  },
  // ── People ──────────────────────────────────────────────────────────
  peopleSearchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardBackground,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    marginBottom: 16,
    height: 44,
  },
  personCard: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.cardBackground,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginBottom: 10,
    gap: 12,
  },
  personAvatarWrap: {
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  personAvatarImg: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },
  personAvatarText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#fff',
  },
  personInfo: {
    flex: 1,
  },
  personName: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.text,
    marginBottom: 2,
  },
  personFollowers: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 2,
  },
  personBio: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  followBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
  },
  followingBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  followBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#18181B',
    letterSpacing: 0.2,
  },
  followingBtnText: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 0.2,
  },
  personAvatarOuter: {
    position: 'relative',
  },
  personHotBadge: {
    position: 'absolute',
    bottom: -3,
    right: -3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 5,
    shadowColor: '#EAB308',
    shadowOpacity: 0.65,
    shadowRadius: 6,
    elevation: 4,
  },
  personHotBadgeText: {
    fontSize: 9,
    fontWeight: '900',
    color: '#18181B',
    letterSpacing: 0.5,
  },
  personFollowersNum: {
    color: polished.goldMid,
    fontWeight: '800',
  },
  // ── Tabs row (Feed | Communities | People) ──────────────────────────
  tabsRow: {
    flexDirection: 'row',
    gap: 6,
    marginHorizontal: 16,
    marginTop: 12,
    padding: 5,
    backgroundColor: '#0F0F12',
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  tabBtn: {
    flex: 1,
    paddingVertical: 9,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 10,
  },
  tabIndicator: {
    position: 'absolute',
    left: 5,
    top: 5,
    bottom: 5,
    borderRadius: 10,
    // Solid under the gradient, so iOS can draw the glow from the shape
    // instead of rendering the layer offscreen to find its edges.
    backgroundColor: '#EAB308',
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.45,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 2 },
    elevation: 5,
  },
  tabIndicatorFill: {
    flex: 1,
    borderRadius: 10,
  },
  tabBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    letterSpacing: 0.2,
  },
  tabBtnTextActive: {
    color: '#18181B',
    fontWeight: '800',
  },
  // ── Composer card ───────────────────────────────────────────────────
  sortRow: {
    flexDirection: 'row',
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 4,
    paddingBottom: 12,
  },
  sortChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sortChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  sortChipLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  sortChipLabelActive: {
    color: '#18181B',
  },
  composerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    backgroundColor: colors.cardBackground,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 14,
  },
  composerAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#27272A',
    borderWidth: 2,
    borderColor: polished.goldDeep,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  composerAvatarImg: {
    width: 40,
    height: 40,
    borderRadius: 20,
  },
  composerAvatarText: {
    fontSize: 15,
    fontWeight: '900',
    color: polished.goldMid,
  },
  composerInputBtn: {
    flex: 1,
    height: 44,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: '#0F0F12',
    justifyContent: 'center',
  },
  composerPlaceholder: {
    fontSize: 13,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  composerCameraBtn: {
    width: 44,
    height: 44,
    borderRadius: 12,
    overflow: 'hidden',
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.5,
    shadowRadius: 10,
    elevation: 4,
  },
  composerCameraGradient: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // ── Communities tab cards ───────────────────────────────────────────
  createCommunityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 12,
    borderRadius: 14,
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 12,
  },
  createCommunityIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  createCommunityText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  communityCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 14,
    backgroundColor: colors.cardBackground,
    borderRadius: 18,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 10,
  },
  communityCardInfo: {
    flex: 1,
    minWidth: 0,
  },
  communityCardName: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.text,
  },
  communityCardMeta: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 3,
  },
  communityCardMembers: {
    color: polished.goldMid,
    fontWeight: '800',
  },
  communityCardJoinBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    shadowColor: polished.goldDeep,
    shadowOpacity: 0.4,
    shadowRadius: 8,
    elevation: 4,
  },
  communityCardJoinText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#18181B',
    letterSpacing: 0.2,
  },
  communityCardJoinedBtn: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: 'transparent',
  },
  communityCardJoinedText: {
    fontSize: 12,
    fontWeight: '800',
    color: colors.textSecondary,
    letterSpacing: 0.2,
  },
  // ── Empty State ─────────────────────────────────────────────────────
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
  },
  emptyStateTitle: {
    fontSize: 18,
    fontWeight: '600',
    color: colors.text,
    marginTop: 12,
    marginBottom: 8,
  },
  emptyStateText: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    maxWidth: 300,
    lineHeight: 20,
  },
  emptyStateAction: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 16,
    paddingHorizontal: 16,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.primary,
  },
  emptyStateActionText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#18181B',
  },
  // ── Create Community Modal ──────────────────────────────────────────
  modalContainer: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.9)',
    justifyContent: 'flex-end',
  },
  modalContent: {
    backgroundColor: colors.cardBackground,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  modalTitle: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.text,
  },
  modalSubmit: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.primary,
    width: 80,
    textAlign: 'right',
  },
  modalSubmitDisabled: {
    color: colors.textSecondary,
  },
  modalBody: {
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  modalInputGroup: {
    marginBottom: 20,
  },
  modalInputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 8,
  },
  modalInput: {
    backgroundColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.border,
  },
  // Preview row
  ccPreviewRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    backgroundColor: colors.border,
    borderRadius: 14,
    padding: 14,
    marginBottom: 20,
  },
  ccPreviewText: {
    flex: 1,
  },
  ccPreviewName: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 2,
  },
  ccPreviewMeta: {
    fontSize: 13,
    color: colors.textSecondary,
  },
  // Emoji grid
  emojiGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  emojiCell: {
    width: 48,
    height: 48,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.border,
    borderWidth: 2,
    borderColor: 'transparent',
  },
  emojiCellText: {
    fontSize: 22,
    fontFamily: '',
  },
  // Color palette
  colorRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  colorSwatch: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    borderColor: 'transparent',
  },
  colorSwatchSelected: {
    borderColor: colors.text,
    transform: [{ scale: 1.15 }],
  },
  // ── User Profile Modal ──────────────────────────────────────────────
  profileModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  profileModalBack: {
    paddingVertical: 4,
    paddingRight: 16,
  },
  profileModalInfo: {
    alignItems: 'center',
    paddingHorizontal: 24,
    paddingVertical: 28,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  profileModalAvatar: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    marginBottom: 14,
    borderWidth: 3,
    borderColor: colors.primary,
  },
  profileModalAvatarImg: {
    width: 88,
    height: 88,
    borderRadius: 44,
  },
  profileModalAvatarText: {
    fontSize: 28,
    fontWeight: '700',
    color: '#fff',
  },
  profileModalName: {
    fontSize: 22,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 6,
    textAlign: 'center',
  },
  profileModalBio: {
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    marginBottom: 16,
    maxWidth: 280,
    lineHeight: 20,
  },
  profileModalStats: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 0,
    marginBottom: 20,
  },
  profileModalStat: {
    alignItems: 'center',
    paddingHorizontal: 24,
  },
  profileModalStatNum: {
    fontSize: 20,
    fontWeight: '700',
    color: colors.text,
  },
  profileModalStatLabel: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  profileModalStatDivider: {
    width: 1,
    height: 32,
    backgroundColor: colors.border,
  },
  profileModalActionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  profileModalBlockBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1.5,
    borderColor: colors.error,
    alignItems: 'center',
    justifyContent: 'center',
  },
  profileModalFollowBtn: {
    paddingHorizontal: 40,
    paddingVertical: 12,
    borderRadius: 24,
    backgroundColor: colors.primary,
  },
  profileModalFollowingBtn: {
    backgroundColor: 'transparent',
    borderWidth: 1.5,
    borderColor: colors.primary,
  },
  profileModalFollowBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#fff',
  },
  profileModalFollowingBtnText: {
    color: colors.primary,
  },
  // ── Comments Modal ──────────────────────────────────────────────────
  commentsSheet: {
    backgroundColor: colors.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    height: '80%',
  },
  commentsList: {
    flex: 1,
    paddingHorizontal: 16,
  },
  emptyComments: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 60,
    gap: 8,
  },
  emptyCommentsText: {
    fontSize: 14,
    color: colors.textSecondary,
  },
  commentRow: {
    flexDirection: 'row',
    gap: 10,
    marginBottom: 14,
  },
  commentAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  commentAvatarImg: {
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  commentAvatarText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#000',
  },
  commentBody: {
    flex: 1,
  },
  commentBubble: {
    backgroundColor: colors.cardBackground,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: colors.border,
  },
  commentName: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.text,
    marginBottom: 2,
  },
  commentText: {
    fontSize: 14,
    color: colors.text,
    lineHeight: 19,
  },
  commentTime: {
    fontSize: 11,
    color: colors.textSecondary,
    marginLeft: 12,
  },
  commentMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 4,
  },
  commentReplyBtn: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  commentRowReply: {
    paddingLeft: 40, // indent under the parent's avatar gutter
  },
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 8,
    backgroundColor: colors.cardBackground,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  replyBannerText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  replyBannerName: {
    color: colors.text,
    fontWeight: '700',
  },
  commentInputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: insets.bottom + 10,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    gap: 10,
    backgroundColor: colors.background,
  },
  commentInput: {
    flex: 1,
    backgroundColor: colors.cardBackground,
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: Platform.OS === 'ios' ? 10 : 8,
    fontSize: 15,
    color: colors.text,
    maxHeight: 100,
    borderWidth: 1,
    borderColor: colors.border,
  },
  commentSendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  commentSendBtnDisabled: {
    opacity: 0.4,
  },
});
