/**
 * A person's profile, their followers and who they follow, in one sheet.
 *
 * Tapping Followers or Following on a profile opens that list; tapping a
 * person in a list opens their profile on top; Back walks back down, and Back
 * on the first page closes the sheet. The pages are a stack inside one Modal,
 * so the app never stacks native modals (iOS presents only one at a time from
 * the root), and a page you come back to keeps its rows and scroll position.
 *
 * Social opens it on anyone's profile; the Profile tab opens it straight on
 * your own lists. A follow made in the sheet is reported through
 * onFollowChange, so the screen behind can update its own buttons and counts.
 *
 * Who may see which list is the database's decision (lib/connections.ts).
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Animated,
  FlatList,
  Image,
  Modal,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useTheme } from '../contexts/ThemeContext';
import { Appear, PressScale, Pulse, prefersReducedMotion } from './Motion';
import { LoadError } from './LoadError';
import { PostGrid } from './PostGrid';
import {
  type FollowState,
  type ProfileSummary,
  fetchConnections,
  fetchProfileSummary,
  followUser,
  unfollowUser,
} from '../lib/social';
import {
  CONNECTIONS_PAGE,
  type Connection,
  type ConnectionKind,
  appendPage,
  canSeeConnections,
  displayName,
  followLabel,
  followerDelta,
  mayHaveMore,
  nextFollowState,
} from '../lib/connections';
import { askReportReason, confirmBlock, reportUser } from '../lib/moderation';

export type ProfileSheetStart = {
  userId: string;
  /** Open straight on this list instead of the profile (your own lists). */
  list?: ConnectionKind;
  /** The account's name, the list's title when opening straight on a list. */
  name?: string;
};

type Props = {
  /** What to open. A new object opens a new visit; null closes the sheet. */
  start: ProfileSheetStart | null;
  currentUserId: string | null;
  onClose: () => void;
  /** A follow made in the sheet, once the database has answered. */
  onFollowChange?: (userId: string, state: FollowState) => void;
  /** Someone was blocked from the sheet. The sheet closes itself. */
  onBlocked?: (userId: string) => void;
};

/** Whose lists a list page shows, as known when it was opened. */
type Owner = { userId: string; name: string; isPrivate: boolean; followState: FollowState };

type Page =
  | { id: number; type: 'profile'; userId: string }
  | { id: number; type: 'list'; owner: Owner; list: ConnectionKind };

type FollowTarget = { userId: string; isPrivate: boolean; current: FollowState };

const GOLD = ['#FDE047', '#EAB308'] as const;

const tick = () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); };
const select = () => { Haptics.selectionAsync().catch(() => {}); };

export function ProfileSheet({ start, currentUserId, onClose, onFollowChange, onBlocked }: Props) {
  const { colors } = useTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const nextId = useRef(1);

  const firstPage = (s: ProfileSheetStart): Page =>
    s.list
      ? {
          id: nextId.current++,
          type: 'list',
          list: s.list,
          owner: { userId: s.userId, name: s.name ?? 'User', isPrivate: false, followState: 'none' },
        }
      : { id: nextId.current++, type: 'profile', userId: s.userId };

  const [shownStart, setShownStart] = useState<ProfileSheetStart | null>(start);
  const [stack, setStack] = useState<Page[]>(() => (start ? [firstPage(start)] : []));
  // Follows made during this visit, by user id. Every page reads through
  // this, so following someone in a list shows on their profile too.
  const [follows, setFollows] = useState<Map<string, FollowState>>(() => new Map());
  const inFlight = useRef(new Set<string>());

  // A new `start` is a new visit. Reset while rendering, so the sheet never
  // shows the last visit for a frame. Closing (null) keeps the pages, so the
  // sheet doesn't go blank while it slides away.
  if (start !== shownStart) {
    setShownStart(start);
    if (start) {
      setStack([firstPage(start)]);
      setFollows(new Map());
    }
  }

  const stateOf = (userId: string, fallback: FollowState): FollowState => follows.get(userId) ?? fallback;

  const push = (page: Page) => setStack((s) => [...s, page]);

  const back = () => {
    if (stack.length > 1) setStack((s) => s.slice(0, -1));
    else onClose();
  };

  const openProfile = (userId: string) => {
    // Your own row in someone's list is not a link: your profile is a tab.
    if (userId === currentUserId) return;
    push({ id: nextId.current++, type: 'profile', userId });
  };

  const openList = (owner: Owner, list: ConnectionKind) => {
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to see followers and following.');
      return;
    }
    push({ id: nextId.current++, type: 'list', owner, list });
  };

  /** Follows or undoes, and resolves once the database has answered. */
  const toggleFollow = async (target: FollowTarget) => {
    if (!currentUserId) {
      Alert.alert('Sign In Required', 'Please sign in to follow people.');
      return;
    }
    if (inFlight.current.has(target.userId)) return;
    inFlight.current.add(target.userId);
    tick();

    const set = (state: FollowState) =>
      setFollows((prev) => new Map(prev).set(target.userId, state));
    const guess = nextFollowState(target.current, target.isPrivate);
    set(guess);

    try {
      let actual = guess;
      if (guess === 'none') {
        await unfollowUser(target.userId);
      } else {
        // The status is set by the database (trg_set_follow_status) from the
        // other account's privacy, so the real answer comes back from here.
        actual = await followUser(target.userId);
        if (actual !== guess) set(actual);
      }
      onFollowChange?.(target.userId, actual);
    } catch (err) {
      console.error('Follow toggle error:', err);
      set(target.current);
    } finally {
      inFlight.current.delete(target.userId);
    }
  };

  const openMenu = (userId: string, name: string) => {
    if (!currentUserId) return;
    const me = currentUserId;
    Alert.alert(name, undefined, [
      {
        text: 'Report Profile',
        onPress: () =>
          askReportReason('Report Profile', (reason) => reportUser(me, { kind: 'profile', userId }, reason)),
      },
      {
        text: `Block ${name}`,
        style: 'destructive',
        onPress: async () => {
          const blocked = await confirmBlock(me, userId, name);
          if (!blocked) return;
          onBlocked?.(userId);
          onClose();
        },
      },
      { text: 'Cancel', style: 'cancel' },
    ]);
  };

  const top = stack[stack.length - 1];

  return (
    <Modal visible={start !== null} animationType="slide" transparent={false} onRequestClose={back}>
      {/* A Modal is its own native window, so it needs its own provider for
          SafeAreaView to pad anything (CLAUDE.md, Conventions). */}
      <SafeAreaProvider>
        <SafeAreaView style={styles.container}>
          <View style={styles.header}>
            <TouchableOpacity
              onPress={back}
              style={styles.backBtn}
              hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
              accessibilityRole="button"
              accessibilityLabel={stack.length > 1 ? 'Back' : 'Close'}
            >
              <Ionicons name="arrow-back" size={24} color={colors.text} />
            </TouchableOpacity>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {top?.type === 'list' ? top.owner.name : ''}
            </Text>
          </View>

          {/* Pages under the top one stay mounted, hidden, so going back
              finds them as they were left. */}
          {stack.map((page) => (
            <View key={page.id} style={page === top ? styles.page : styles.hiddenPage}>
              {page.type === 'profile' ? (
                <ProfilePage
                  userId={page.userId}
                  currentUserId={currentUserId}
                  stateOf={stateOf}
                  onToggleFollow={toggleFollow}
                  onOpenList={openList}
                  onMenu={openMenu}
                  styles={styles}
                  colors={colors}
                />
              ) : (
                <ListPage
                  owner={page.owner}
                  initialList={page.list}
                  currentUserId={currentUserId}
                  stateOf={stateOf}
                  onToggleFollow={toggleFollow}
                  onOpenProfile={openProfile}
                  styles={styles}
                  colors={colors}
                />
              )}
            </View>
          ))}
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

// ── Profile page ────────────────────────────────────────────────────────────

type Styles = ReturnType<typeof getStyles>;
type Colors = ReturnType<typeof useTheme>['colors'];

function ProfilePage({
  userId,
  currentUserId,
  stateOf,
  onToggleFollow,
  onOpenList,
  onMenu,
  styles,
  colors,
}: {
  userId: string;
  currentUserId: string | null;
  stateOf: (userId: string, fallback: FollowState) => FollowState;
  onToggleFollow: (target: FollowTarget) => Promise<void>;
  onOpenList: (owner: Owner, list: ConnectionKind) => void;
  onMenu: (userId: string, name: string) => void;
  styles: Styles;
  colors: Colors;
}) {
  const [summary, setSummary] = useState<ProfileSummary | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'missing' | 'error'>('loading');
  const scrollRef = useRef<ScrollView>(null);
  const postsY = useRef(0);

  /** `quiet` keeps what's on screen and stays silent if it fails. */
  const load = async (quiet = false) => {
    if (!quiet) setStatus('loading');
    try {
      const next = await fetchProfileSummary(userId, currentUserId);
      if (!next) {
        if (!quiet) setStatus('missing');
        return;
      }
      setSummary(next);
      setStatus('ready');
    } catch (err) {
      console.log('Error loading profile:', err);
      if (!quiet) setStatus('error');
    }
  };

  useEffect(() => {
    load();
    // A page is one person's, for as long as it exists.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  if (status === 'loading') {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }
  if (status === 'error') {
    return <LoadError message="Couldn't load this profile" onRetry={() => load()} />;
  }
  if (status === 'missing' || !summary) {
    return (
      <View style={styles.centered}>
        <Ionicons name="person-outline" size={44} color={colors.textSecondary} />
        <Text style={styles.noticeTitle}>This account isn't available</Text>
      </View>
    );
  }

  const name = displayName(summary);
  const isSelf = userId === currentUserId;
  const followState = stateOf(userId, summary.follow_state);
  // The cached count, moved by whatever the viewer has done since it loaded.
  const followers = Math.max(summary.followers_count + followerDelta(summary.follow_state, followState), 0);
  const locked = !isSelf && summary.is_private && followState !== 'accepted';
  const owner: Owner = { userId, name, isPrivate: summary.is_private, followState };

  const onFollowPress = async () => {
    await onToggleFollow({ userId, isPrivate: summary.is_private, current: followState });
    // A follow changes which posts this viewer may see (an audience of
    // Followers, or a private account), so the grid and count reload.
    load(true);
  };

  return (
    <ScrollView ref={scrollRef} style={styles.page} showsVerticalScrollIndicator={false}>
      <View style={styles.profileInfo}>
        <Avatar uri={summary.avatar_url} name={name} size={88} styles={styles} ringed />
        <Text style={styles.profileName}>{name}</Text>
        {summary.full_name?.trim() && summary.username ? (
          <Text style={styles.profileHandle}>@{summary.username}</Text>
        ) : null}
        {summary.bio ? <Text style={styles.profileBio}>{summary.bio}</Text> : null}

        <View style={styles.stats}>
          <Stat
            value={locked ? null : summary.visible_posts}
            label="Posts"
            hint="Scrolls to their posts"
            onPress={() => scrollRef.current?.scrollTo({ y: postsY.current, animated: true })}
            styles={styles}
            colors={colors}
          />
          <View style={styles.statDivider} />
          <Stat
            value={followers}
            label="Followers"
            hint="Shows who follows them"
            onPress={() => onOpenList(owner, 'followers')}
            styles={styles}
            colors={colors}
          />
          <View style={styles.statDivider} />
          <Stat
            value={summary.following_count}
            label="Following"
            hint="Shows who they follow"
            onPress={() => onOpenList(owner, 'following')}
            styles={styles}
            colors={colors}
          />
        </View>

        {currentUserId && !isSelf ? (
          <View style={styles.actionRow}>
            <TouchableOpacity
              style={[styles.bigFollowBtn, followState !== 'none' && styles.bigFollowingBtn]}
              onPress={onFollowPress}
              activeOpacity={0.85}
              accessibilityRole="button"
            >
              <Text style={[styles.bigFollowText, followState !== 'none' && styles.bigFollowingText]}>
                {followLabel(followState)}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.menuBtn}
              onPress={() => onMenu(userId, name)}
              hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              accessibilityRole="button"
              accessibilityLabel={`More options for ${name}: report or block`}
            >
              <Ionicons name="ellipsis-horizontal" size={18} color={colors.text} />
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      <View onLayout={(e) => { postsY.current = e.nativeEvent.layout.y; }}>
        {locked ? (
          <Locked
            text={
              followState === 'pending'
                ? `Your request is with ${name}. Once they approve it, you'll see their posts.`
                : `Follow ${name} to see their posts and who they follow.`
            }
            styles={styles}
            colors={colors}
          />
        ) : (
          <PostGrid posts={summary.posts} emptyMessage="No posts yet" />
        )}
      </View>
      <View style={{ height: 32 }} />
    </ScrollView>
  );
}

function Stat({
  value,
  label,
  hint,
  onPress,
  styles,
  colors,
}: {
  /** Null hides the number (a private account's posts). */
  value: number | null;
  label: string;
  hint: string;
  onPress: () => void;
  styles: Styles;
  colors: Colors;
}) {
  return (
    <TouchableOpacity
      style={styles.stat}
      onPress={onPress}
      activeOpacity={0.6}
      hitSlop={{ top: 8, bottom: 8 }}
      accessibilityRole="button"
      accessibilityLabel={value === null ? `${label}, hidden` : `${value} ${label}`}
      accessibilityHint={hint}
    >
      {value === null ? (
        <Ionicons name="lock-closed" size={18} color={colors.textSecondary} style={styles.statLock} />
      ) : (
        <Text style={styles.statNum}>{value.toLocaleString()}</Text>
      )}
      <Text style={styles.statLabel}>{label}</Text>
    </TouchableOpacity>
  );
}

// ── List page ───────────────────────────────────────────────────────────────

type ListState = {
  rows: Connection[];
  status: 'idle' | 'loading' | 'ready' | 'error';
  hasMore: boolean;
  loadingMore: boolean;
};

const UNLOADED: ListState = { rows: [], status: 'idle', hasMore: false, loadingMore: false };

function ListPage({
  owner,
  initialList,
  currentUserId,
  stateOf,
  onToggleFollow,
  onOpenProfile,
  styles,
  colors,
}: {
  owner: Owner;
  initialList: ConnectionKind;
  currentUserId: string | null;
  stateOf: (userId: string, fallback: FollowState) => FollowState;
  onToggleFollow: (target: FollowTarget) => Promise<void>;
  onOpenProfile: (userId: string) => void;
  styles: Styles;
  colors: Colors;
}) {
  const [list, setList] = useState<ConnectionKind>(initialList);
  const [lists, setLists] = useState<Record<ConnectionKind, ListState>>({
    followers: UNLOADED,
    following: UNLOADED,
  });
  const [refreshing, setRefreshing] = useState(false);
  // Only the newest load of each list may land.
  const runs = useRef<Record<ConnectionKind, number>>({ followers: 0, following: 0 });

  const isSelf = owner.userId === currentUserId;
  const allowed = canSeeConnections({
    signedIn: !!currentUserId,
    isSelf,
    isPrivate: owner.isPrivate,
    followState: stateOf(owner.userId, owner.followState),
  });
  const current = lists[list];

  const patch = (kind: ConnectionKind, change: Partial<ListState>) =>
    setLists((prev) => ({ ...prev, [kind]: { ...prev[kind], ...change } }));

  const loadFirst = async (kind: ConnectionKind, mode: 'initial' | 'refresh') => {
    const run = ++runs.current[kind];
    if (mode === 'initial') patch(kind, { status: 'loading' });
    try {
      const page = await fetchConnections(owner.userId, kind);
      if (run !== runs.current[kind]) return;
      patch(kind, { rows: page, status: 'ready', hasMore: mayHaveMore(page.length), loadingMore: false });
    } catch (err) {
      console.log('Error loading connections:', err);
      if (run !== runs.current[kind]) return;
      // A refresh that fails leaves the list it had on screen.
      if (mode === 'initial') patch(kind, { status: 'error' });
    }
  };

  const loadMore = async () => {
    const kind = list;
    const held = lists[kind];
    if (held.status !== 'ready' || !held.hasMore || held.loadingMore || held.rows.length === 0) return;
    const run = runs.current[kind];
    patch(kind, { loadingMore: true });
    try {
      const page = await fetchConnections(owner.userId, kind, held.rows[held.rows.length - 1].connected_at);
      if (run !== runs.current[kind]) return;
      setLists((prev) => ({
        ...prev,
        [kind]: {
          ...prev[kind],
          rows: appendPage(prev[kind].rows, page),
          hasMore: mayHaveMore(page.length),
          loadingMore: false,
        },
      }));
    } catch (err) {
      console.log('Error loading more connections:', err);
      if (run === runs.current[kind]) patch(kind, { loadingMore: false });
    }
  };

  useEffect(() => {
    if (allowed && lists[list].status === 'idle') loadFirst(list, 'initial');
    // Each list loads the first time it is shown.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, allowed]);

  const onRefresh = async () => {
    setRefreshing(true);
    try {
      await loadFirst(list, 'refresh');
    } finally {
      setRefreshing(false);
    }
  };

  const empty =
    list === 'followers'
      ? {
          title: 'No followers yet',
          body: isSelf
            ? "When people follow you, they'll show up here."
            : `When people follow ${owner.name}, they'll show up here.`,
        }
      : {
          title: isSelf ? "You're not following anyone yet" : 'Not following anyone yet',
          body: isSelf
            ? "Follow people from Social's People tab and they'll show up here."
            : `When ${owner.name} follows people, they'll show up here.`,
        };

  return (
    <View style={styles.page}>
      <ListTabs
        value={list}
        onChange={(k) => {
          if (k === list) return;
          select();
          setList(k);
        }}
        styles={styles}
      />

      {!allowed ? (
        <Locked
          text={
            !currentUserId
              ? 'Sign in to see followers and following.'
              : stateOf(owner.userId, owner.followState) === 'pending'
                ? `Your request is with ${owner.name}. Once they approve it, you'll see who follows them and who they follow.`
                : `Follow ${owner.name} to see who follows them and who they follow.`
          }
          styles={styles}
          colors={colors}
        />
      ) : current.status === 'error' ? (
        <LoadError
          message={list === 'followers' ? "Couldn't load followers" : "Couldn't load who they follow"}
          onRetry={() => loadFirst(list, 'initial')}
        />
      ) : current.status !== 'ready' ? (
        <SkeletonRows styles={styles} />
      ) : (
        <FlatList
          // Its own list per tab, so each starts at the top and cascades in.
          key={list}
          data={current.rows}
          keyExtractor={(r) => r.user_id}
          renderItem={({ item, index }) => (
            <Appear index={index % CONNECTIONS_PAGE}>
              <PersonRow
                person={item}
                isSelf={item.user_id === currentUserId}
                signedIn={!!currentUserId}
                state={stateOf(item.user_id, item.follow_state)}
                // Everyone in your own Followers list follows you.
                followBack={isSelf && list === 'followers'}
                onPress={() => onOpenProfile(item.user_id)}
                onToggle={() =>
                  onToggleFollow({
                    userId: item.user_id,
                    isPrivate: item.is_private,
                    current: stateOf(item.user_id, item.follow_state),
                  })
                }
                styles={styles}
                colors={colors}
              />
            </Appear>
          )}
          onEndReached={loadMore}
          onEndReachedThreshold={0.4}
          ListEmptyComponent={
            <View style={styles.emptyState}>
              <Ionicons name="people-outline" size={44} color={colors.textSecondary} />
              <Text style={styles.noticeTitle}>{empty.title}</Text>
              <Text style={styles.noticeText}>{empty.body}</Text>
            </View>
          }
          ListFooterComponent={
            current.loadingMore ? <ActivityIndicator style={styles.listFooter} color={colors.primary} /> : null
          }
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={onRefresh}
              tintColor={colors.primary}
              colors={[colors.primary]}
            />
          }
          contentContainerStyle={styles.listContent}
        />
      )}
    </View>
  );
}

/** Followers | Following, with the gold pill that slides between them. */
function ListTabs({
  value,
  onChange,
  styles,
}: {
  value: ConnectionKind;
  onChange: (kind: ConnectionKind) => void;
  styles: Styles;
}) {
  const index = value === 'followers' ? 0 : 1;
  const [width, setWidth] = useState(0);
  const anim = useRef(new Animated.Value(index)).current;

  useEffect(() => {
    if (prefersReducedMotion()) {
      anim.setValue(index);
      return;
    }
    Animated.spring(anim, { toValue: index, speed: 16, bounciness: 7, useNativeDriver: true }).start();
  }, [index, anim]);

  // Two equal tabs: 1px border and 5px padding each side, 6px gap between.
  const tabWidth = Math.max(0, (width - 2 - 10 - 6) / 2);
  const shift = anim.interpolate({ inputRange: [0, 1], outputRange: [0, tabWidth + 6] });

  return (
    <View
      style={styles.tabsRow}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessibilityRole="tablist"
    >
      {width > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[styles.tabIndicator, { width: tabWidth, transform: [{ translateX: shift }] }]}
        >
          <LinearGradient colors={GOLD} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={styles.tabIndicatorFill} />
        </Animated.View>
      )}
      {(['followers', 'following'] as const).map((k) => {
        const active = k === value;
        return (
          <TouchableOpacity
            key={k}
            style={styles.tabBtn}
            onPress={() => onChange(k)}
            activeOpacity={0.7}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
          >
            <Text style={[styles.tabText, active && styles.tabTextActive]}>
              {k === 'followers' ? 'Followers' : 'Following'}
            </Text>
          </TouchableOpacity>
        );
      })}
    </View>
  );
}

function PersonRow({
  person,
  isSelf,
  signedIn,
  state,
  followBack,
  onPress,
  onToggle,
  styles,
  colors,
}: {
  person: Connection;
  isSelf: boolean;
  signedIn: boolean;
  state: FollowState;
  followBack: boolean;
  onPress: () => void;
  onToggle: () => void;
  styles: Styles;
  colors: Colors;
}) {
  const name = displayName(person);
  const label = state === 'none' && followBack ? 'Follow back' : followLabel(state);
  const buttonA11y =
    state === 'accepted'
      ? `Following ${name}. Tap to unfollow`
      : state === 'pending'
        ? `Request sent to ${name}. Tap to withdraw it`
        : `${label} ${name}`;

  return (
    <PressScale
      style={styles.row}
      onPress={isSelf ? undefined : onPress}
      disabled={isSelf}
      accessibilityRole={isSelf ? undefined : 'button'}
      accessibilityLabel={isSelf ? `${name}, you` : `${name}, open profile`}
    >
      <Avatar uri={person.avatar_url} name={name} size={48} styles={styles} />
      <View style={styles.rowText}>
        <View style={styles.rowNameLine}>
          <Text style={styles.rowName} numberOfLines={1}>{name}</Text>
          {person.is_private ? (
            <Ionicons name="lock-closed" size={12} color={colors.textSecondary} accessibilityLabel="Private account" />
          ) : null}
        </View>
        {person.full_name?.trim() && person.username ? (
          <Text style={styles.rowHandle} numberOfLines={1}>@{person.username}</Text>
        ) : null}
      </View>
      {isSelf ? (
        <Text style={styles.youLabel}>You</Text>
      ) : signedIn ? (
        <TouchableOpacity
          onPress={onToggle}
          activeOpacity={0.85}
          hitSlop={{ top: 6, bottom: 6, left: 6, right: 6 }}
          accessibilityRole="button"
          accessibilityLabel={buttonA11y}
        >
          {state === 'none' ? (
            <LinearGradient colors={GOLD} start={{ x: 0, y: 0 }} end={{ x: 0, y: 1 }} style={styles.followBtn}>
              <Text style={styles.followBtnText}>{label}</Text>
            </LinearGradient>
          ) : (
            <View style={styles.followingBtn}>
              <Text style={styles.followingBtnText}>{label}</Text>
            </View>
          )}
        </TouchableOpacity>
      ) : null}
    </PressScale>
  );
}

function SkeletonRows({ styles }: { styles: Styles }) {
  return (
    <View style={styles.listContent}>
      {[0, 1, 2, 3].map((n) => (
        <View key={n} style={styles.row}>
          <Pulse style={styles.skeletonAvatar} />
          <View style={styles.rowText}>
            <Pulse style={[styles.skeletonLine, { width: n % 2 ? '55%' : '40%' }]} />
            <Pulse style={[styles.skeletonLine, styles.skeletonLineShort]} />
          </View>
        </View>
      ))}
    </View>
  );
}

// ── Shared pieces ───────────────────────────────────────────────────────────

function Avatar({
  uri,
  name,
  size,
  styles,
  ringed = false,
}: {
  uri: string | null;
  name: string;
  size: number;
  styles: Styles;
  ringed?: boolean;
}) {
  const initials =
    name
      .replace(/^@/, '')
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => w[0])
      .join('')
      .slice(0, 2)
      .toUpperCase() || '?';
  const round = { width: size, height: size, borderRadius: size / 2 };
  return (
    <View style={[styles.avatar, round, ringed && styles.avatarRinged]}>
      {uri ? (
        <Image source={{ uri }} style={round} />
      ) : (
        <Text style={[styles.avatarText, { fontSize: Math.round(size * 0.32) }]}>{initials}</Text>
      )}
    </View>
  );
}

function Locked({ text, styles, colors }: { text: string; styles: Styles; colors: Colors }) {
  return (
    <View style={styles.emptyState}>
      <View style={styles.lockBadge}>
        <Ionicons name="lock-closed-outline" size={26} color={colors.text} />
      </View>
      <Text style={styles.noticeTitle}>This account is private</Text>
      <Text style={styles.noticeText}>{text}</Text>
    </View>
  );
}

const getStyles = (colors: any) =>
  StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 16,
      paddingVertical: 12,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    backBtn: {
      paddingVertical: 4,
      paddingRight: 16,
    },
    headerTitle: {
      flex: 1,
      fontSize: 17,
      fontWeight: '700',
      color: colors.text,
      marginRight: 40,
      textAlign: 'center',
    },
    page: {
      flex: 1,
    },
    hiddenPage: {
      display: 'none',
    },
    centered: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      padding: 24,
    },

    // Profile
    profileInfo: {
      alignItems: 'center',
      paddingHorizontal: 24,
      paddingVertical: 28,
      borderBottomWidth: 1,
      borderBottomColor: colors.border,
    },
    avatar: {
      backgroundColor: colors.primary,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    avatarRinged: {
      marginBottom: 14,
      borderWidth: 3,
      borderColor: colors.primary,
    },
    avatarText: {
      fontWeight: '700',
      color: '#fff',
    },
    profileName: {
      fontSize: 22,
      fontWeight: '700',
      color: colors.text,
      textAlign: 'center',
    },
    profileHandle: {
      fontSize: 14,
      color: colors.textSecondary,
      marginTop: 2,
    },
    profileBio: {
      fontSize: 14,
      color: colors.textSecondary,
      textAlign: 'center',
      marginTop: 8,
      maxWidth: 280,
      lineHeight: 20,
    },
    stats: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 18,
      marginBottom: 20,
    },
    stat: {
      alignItems: 'center',
      paddingHorizontal: 22,
      paddingVertical: 4,
      minWidth: 84,
    },
    statNum: {
      fontSize: 20,
      fontWeight: '700',
      color: colors.text,
    },
    statLock: {
      marginVertical: 3,
    },
    statLabel: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 2,
    },
    statDivider: {
      width: 1,
      height: 32,
      backgroundColor: colors.border,
    },
    actionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    bigFollowBtn: {
      paddingHorizontal: 40,
      paddingVertical: 12,
      borderRadius: 24,
      backgroundColor: colors.primary,
    },
    bigFollowingBtn: {
      backgroundColor: 'transparent',
      borderWidth: 1.5,
      borderColor: colors.primary,
    },
    bigFollowText: {
      fontSize: 15,
      fontWeight: '700',
      color: '#fff',
    },
    bigFollowingText: {
      color: colors.primary,
    },
    menuBtn: {
      width: 44,
      height: 44,
      borderRadius: 22,
      borderWidth: 1.5,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },

    // Lists
    tabsRow: {
      flexDirection: 'row',
      gap: 6,
      marginHorizontal: 16,
      marginTop: 12,
      marginBottom: 4,
      padding: 5,
      backgroundColor: colors.cardBackground,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: colors.border,
    },
    tabIndicator: {
      position: 'absolute',
      left: 5,
      top: 5,
      bottom: 5,
      borderRadius: 10,
      backgroundColor: '#EAB308',
    },
    tabIndicatorFill: {
      flex: 1,
      borderRadius: 10,
    },
    tabBtn: {
      flex: 1,
      paddingVertical: 9,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 10,
    },
    tabText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.textSecondary,
      letterSpacing: 0.2,
    },
    tabTextActive: {
      color: '#18181B',
      fontWeight: '800',
    },
    listContent: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 32,
      flexGrow: 1,
    },
    listFooter: {
      marginVertical: 16,
    },
    row: {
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
    rowText: {
      flex: 1,
    },
    rowNameLine: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    rowName: {
      flexShrink: 1,
      fontSize: 15,
      fontWeight: '600',
      color: colors.text,
    },
    rowHandle: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: 2,
    },
    youLabel: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.textSecondary,
      paddingHorizontal: 8,
    },
    followBtn: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 999,
    },
    followBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: '#18181B',
      letterSpacing: 0.2,
    },
    followingBtn: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      borderRadius: 999,
      borderWidth: 1.5,
      borderColor: colors.border,
    },
    followingBtnText: {
      fontSize: 12,
      fontWeight: '800',
      color: colors.textSecondary,
      letterSpacing: 0.2,
    },
    skeletonAvatar: {
      width: 48,
      height: 48,
      borderRadius: 24,
      backgroundColor: colors.border,
    },
    skeletonLine: {
      height: 12,
      borderRadius: 6,
      backgroundColor: colors.border,
    },
    skeletonLineShort: {
      width: '28%',
      marginTop: 8,
    },

    // Empty, locked and missing states
    emptyState: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 56,
      paddingHorizontal: 32,
    },
    lockBadge: {
      width: 60,
      height: 60,
      borderRadius: 30,
      borderWidth: 1.5,
      borderColor: colors.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    noticeTitle: {
      fontSize: 17,
      fontWeight: '600',
      color: colors.text,
      marginTop: 12,
      marginBottom: 6,
      textAlign: 'center',
    },
    noticeText: {
      fontSize: 14,
      color: colors.textSecondary,
      textAlign: 'center',
      maxWidth: 300,
      lineHeight: 20,
    },
  });
