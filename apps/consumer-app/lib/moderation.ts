import { Alert, Platform } from 'react-native';
import { supabase } from '../config/supabase';

/**
 * Reporting and blocking, shared by every surface that shows something a
 * person made: feed posts and comments (SocialScreen), vibes (StoryViewer)
 * and profiles (the People-tab profile sheet).
 *
 * Posts and comments are filed in `post_reports`; vibes and profiles in
 * `user_reports` (audit REL-04). Apple guideline 1.2 and Play's UGC policy
 * both ask for a report option on user content and on users, plus a block.
 * Blocking is enforced server-side: every content table's SELECT policy calls
 * `is_blocked_between`, so a block hides posts, comments and vibes in both
 * directions without any client filtering.
 */

export type ReportReason = 'spam' | 'harassment' | 'inappropriate' | 'other';

/**
 * Asks why, then calls `onPick`. An Android alert shows at most three buttons
 * and silently drops the rest, so a five-button alert lost "Other" and
 * "Cancel" there and every tap filed a report (audit SOC-05). Android gets
 * two steps of three, and both can be dismissed with Back or a tap outside.
 */
export function askReportReason(title: string, onPick: (reason: ReportReason) => void, onCancel?: () => void) {
  const pick = (reason: ReportReason) => () => onPick(reason);

  if (Platform.OS === 'android') {
    Alert.alert(
      title,
      'Why are you reporting this?',
      [
        { text: 'Cancel', style: 'cancel', onPress: onCancel },
        { text: 'Spam', onPress: pick('spam') },
        {
          text: 'Something else',
          onPress: () =>
            Alert.alert(
              title,
              'Which fits best?',
              [
                { text: 'Harassment', onPress: pick('harassment') },
                { text: 'Inappropriate content', onPress: pick('inappropriate') },
                { text: 'Other', onPress: pick('other') },
              ],
              { cancelable: true, onDismiss: onCancel },
            ),
        },
      ],
      { cancelable: true, onDismiss: onCancel },
    );
    return;
  }

  Alert.alert(title, 'Why are you reporting this?', [
    { text: 'Spam', onPress: pick('spam') },
    { text: 'Harassment', onPress: pick('harassment') },
    { text: 'Inappropriate content', onPress: pick('inappropriate') },
    { text: 'Other', onPress: pick('other') },
    { text: 'Cancel', style: 'cancel', onPress: onCancel },
  ]);
}

/** 23505: this person already reported this. Saying "thanks" again is right. */
const alreadyReported = (error: { code?: string } | null) => error?.code === '23505';

function thank() {
  Alert.alert('Report Submitted', 'Thanks for letting us know. Our team will review it.');
}

function failed() {
  Alert.alert('Error', 'Could not submit the report. Please try again.');
}

export async function reportPost(reporterId: string, postId: string, reason: ReportReason, commentId?: string) {
  const { error } = await supabase.from('post_reports').insert({
    post_id: postId,
    comment_id: commentId ?? null,
    reporter_id: reporterId,
    reason,
  });
  if (error && !alreadyReported(error)) {
    console.error('Report error:', error);
    failed();
    return;
  }
  thank();
}

/**
 * A vibe or a profile. The database fills in whose it is from the story row
 * (a trigger), and keeps a copy of the vibe's media and caption, because a
 * vibe expires in 24 hours and the moderator may get to it after that.
 */
export async function reportUser(
  reporterId: string,
  target: { kind: 'story'; storyId: string } | { kind: 'profile'; userId: string },
  reason: ReportReason,
) {
  const { error } = await supabase.from('user_reports').insert(
    target.kind === 'story'
      ? { target_type: 'story', story_id: target.storyId, reporter_id: reporterId, reason }
      : { target_type: 'profile', reported_user_id: target.userId, reporter_id: reporterId, reason },
  );
  if (error && !alreadyReported(error)) {
    console.error('Report error:', error);
    failed();
    return;
  }
  thank();
}

/**
 * Confirms, then blocks and unfollows. RLS lets us delete only our own
 * follow, so their follow of us stays as a row, but the block hides
 * everything either way. Resolves true when the block went through.
 */
export function confirmBlock(blockerId: string, userId: string, name: string): Promise<boolean> {
  return new Promise(resolve => {
    Alert.alert(
      'Block User',
      `Block ${name}? You won't see their posts, comments or vibes anymore, and they won't see yours.`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => resolve(false) },
        {
          text: 'Block',
          style: 'destructive',
          onPress: async () => {
            const { error } = await supabase
              .from('blocked_users')
              .upsert({ blocker_id: blockerId, blocked_id: userId }, { onConflict: 'blocker_id,blocked_id' });
            if (error) {
              console.error('Block error:', error);
              Alert.alert('Error', 'Could not block this user. Please try again.');
              resolve(false);
              return;
            }
            await supabase.from('follows').delete().eq('follower_id', blockerId).eq('following_id', userId);
            Alert.alert('Blocked', `You won't see anything from ${name} anymore.`);
            resolve(true);
          },
        },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    );
  });
}
