import { useState, useEffect, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TextInput,
  TouchableOpacity,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  Alert,
  Image,
} from 'react-native';
import {
  POST_IMAGE_ALLOWED_MIME,
  POST_IMAGE_MAX_BYTES,
  uploadMedia,
} from '../lib/uploadFile';
import { supabase } from '../config/supabase';
import { useMediaUrl } from '../lib/media';
import { pickMedia } from '../lib/mediaCapture';
import { useTheme } from '../contexts/ThemeContext';
import { Ionicons } from '@expo/vector-icons';
import { resolveCommunityIcon } from '../constants/communityIcons';
import { PostVisibility } from '../lib/social';

/**
 * The three audiences, in widening-to-narrowing order.
 *
 * 'mutuals' is the connection this product calls a friend — both of you follow
 * each other — and it is derived from the follow graph rather than stored, so
 * it needs no separate friend list to maintain. See lib/social.ts.
 */
const VISIBILITY_CHOICES: ReadonlyArray<{
  value: PostVisibility;
  label: string;
  hint: string;
  icon: keyof typeof Ionicons.glyphMap;
}> = [
  {
    value: 'public',
    label: 'Everyone',
    hint: 'Anyone on Gidi Connect. If your account is private, only your approved followers.',
    icon: 'globe-outline',
  },
  {
    value: 'followers',
    label: 'Followers',
    hint: 'Only people who follow you.',
    icon: 'people-outline',
  },
  {
    value: 'mutuals',
    label: 'Friends',
    hint: 'Only people you follow who follow you back.',
    icon: 'heart-outline',
  },
];

interface Community {
  id: string;
  name: string;
  icon: string;
}

export interface EditingPost {
  id: string;
  content: string;
  location: string | null;
  community_id: string | null;
  media_urls: string[] | null;
  /**
   * Optional because callers that opened an edit before this field existed
   * still compile — but when it is missing the editor cannot show the post's
   * real audience, so it falls back to 'public' and the save would widen it.
   * Pass it wherever an edit is offered.
   */
  visibility?: PostVisibility;
}

interface CreatePostModalProps {
  visible: boolean;
  onClose: () => void;
  onPostCreated: () => void;
  editingPost?: EditingPost | null;
  // When set, the composer destination is fixed — picker is replaced
  // by a 'Posting to X' pill at the top.
  lockedCommunity?: { id: string; name: string; icon?: string | null } | null;
}

export const CreatePostModal = ({
  visible,
  onClose,
  onPostCreated,
  editingPost = null,
  lockedCommunity = null,
}: CreatePostModalProps) => {
  const { colors } = useTheme();

  const [postContent, setPostContent] = useState('');
  const [postLocation, setPostLocation] = useState('');
  const [selectedCommunity, setSelectedCommunity] = useState<string | null>(null);
  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  // An existing post's photo is private and needs a signed URL to preview; a
  // newly picked one is a local file:// URI and comes back unchanged.
  const previewUri = useMediaUrl(selectedImage);
  const [submitting, setSubmitting] = useState(false);
  const [communities, setCommunities] = useState<Community[]>([]);

  // ── @mention autocomplete state ─────────────────────────────────────────
  const [contentSelection, setContentSelection] = useState<{ start: number; end: number }>({ start: 0, end: 0 });
  const [mentionSuggestions, setMentionSuggestions] = useState<Array<{ username: string; full_name: string }>>([]);
  const [mentionQuery, setMentionQuery] = useState<string | null>(null); // null = not in mention mode

  // ── Poll state ──────────────────────────────────────────────────────────
  const [postType, setPostType] = useState<'standard' | 'poll'>('standard');
  const [visibility, setVisibility] = useState<PostVisibility>('public');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);

  // Load communities for the picker
  useEffect(() => {
    if (visible) {
      fetchCommunities();
    }
  }, [visible]);

  // Pre-fill form when editing, or pre-lock to a community when posting
  // from inside one. Editing always wins (preserves the post's existing
  // community); otherwise we honour lockedCommunity from the caller.
  useEffect(() => {
    if (editingPost) {
      setPostContent(editingPost.content);
      setPostLocation(editingPost.location || '');
      setSelectedCommunity(editingPost.community_id);
      setSelectedImage(editingPost.media_urls?.[0] || null);
      setVisibility(editingPost.visibility ?? 'public');
      // Park the tracked cursor at the end of the loaded text. insertMention
      // slices on contentSelection.end, so leaving it at 0 would splice a
      // mention in before the first character if someone typed @ before
      // tapping into the field.
      const end = editingPost.content.length;
      setContentSelection({ start: end, end });
    } else {
      resetForm();
      if (lockedCommunity) setSelectedCommunity(lockedCommunity.id);
    }
  }, [editingPost, lockedCommunity, visible]);

  const resetForm = () => {
    setPostContent('');
    setPostLocation('');
    setSelectedCommunity(null);
    setSelectedImage(null);
    setPostType('standard');
    setPollOptions(['', '']);
    setVisibility('public');
    setContentSelection({ start: 0, end: 0 });
    setMentionQuery(null);
    setMentionSuggestions([]);
  };

  // Detect if the cursor is currently inside an @mention token. Returns the
  // prefix string after @ (e.g. "fe" for "@fe"), or null if not in one.
  const computeMentionPrefix = (text: string, cursor: number): string | null => {
    if (cursor <= 0) return null;
    // Walk backwards from cursor until whitespace or @ — stop conditions.
    let i = cursor - 1;
    while (i >= 0) {
      const ch = text[i];
      if (ch === '@') {
        // Must be at start of string OR preceded by whitespace
        if (i === 0 || /\s/.test(text[i - 1])) {
          return text.slice(i + 1, cursor);
        }
        return null;
      }
      if (/\s/.test(ch)) return null;
      i--;
    }
    return null;
  };

  // Query profiles when the prefix changes (debounced via the effect's
  // dependency-driven re-run pattern).
  useEffect(() => {
    if (mentionQuery === null || mentionQuery.length < 1) {
      setMentionSuggestions([]);
      return;
    }
    let cancelled = false;
    (async () => {
      const { data } = await supabase
        .from('profiles')
        .select('username, full_name')
        .ilike('username', `${mentionQuery}%`)
        .not('username', 'is', null)
        .limit(5);
      if (!cancelled) setMentionSuggestions((data ?? []) as any);
    })();
    return () => { cancelled = true; };
  }, [mentionQuery]);

  const handleContentChange = (text: string) => {
    setPostContent(text);
    // onSelectionChange fires separately and will re-run this with the real
    // caret, so this is a first pass — but the stored cursor can be past the
    // end of the new text (a deletion, or a prefill), and computeMentionPrefix
    // would then read from beyond the string.
    const cursor = Math.min(contentSelection.end, text.length);
    const prefix = computeMentionPrefix(text, cursor);
    setMentionQuery(prefix);
  };

  const handleContentSelection = (e: any) => {
    const sel = e.nativeEvent.selection;
    setContentSelection(sel);
    const prefix = computeMentionPrefix(postContent, sel.end);
    setMentionQuery(prefix);
  };

  // Replace the current @prefix with @username + space, place cursor after.
  const insertMention = (username: string) => {
    const cursor = contentSelection.end;
    // Find the @ that began this token
    let atIdx = cursor - 1;
    while (atIdx >= 0 && postContent[atIdx] !== '@') atIdx--;
    if (atIdx < 0) return;
    const before = postContent.slice(0, atIdx);
    const after = postContent.slice(cursor);
    const next = `${before}@${username} ${after}`;
    setPostContent(next);
    setMentionQuery(null);
    setMentionSuggestions([]);
  };

  const fetchCommunities = async () => {
    const { data } = await supabase
      .from('communities')
      .select('id, name, icon')
      .eq('is_active', true)
      .order('member_count', { ascending: false })
      .limit(5);
    setCommunities((data as Community[]) ?? []);
  };

  // Camera first: a post about where you are right now is worth more than one
  // assembled from the camera roll afterwards. social_posts carries a single
  // image_url, so this stays photos-only — story video lives in StoryCreator.
  const handlePickImage = async () => {
    const asset = await pickMedia({
      title: 'Add a photo',
      mediaTypes: ['images'],
      quality: 0.8,
      allowsEditing: true,
      aspect: [4, 3],
    });
    if (asset) setSelectedImage(asset.uri);
  };

  const handleSubmit = async () => {
    if (!postContent.trim()) {
      Alert.alert('Content Required', 'Please enter some content for your post');
      return;
    }

    // Polls: validate at least 2 non-empty unique options.
    let validOptions: string[] = [];
    if (postType === 'poll') {
      validOptions = pollOptions.map(o => o.trim()).filter(Boolean);
      if (validOptions.length < 2) {
        Alert.alert('Poll needs options', 'Enter at least 2 options for your poll.');
        return;
      }
      if (new Set(validOptions).size !== validOptions.length) {
        Alert.alert('Duplicate options', 'Each poll option must be unique.');
        return;
      }
    }

    setSubmitting(true);
    try {
      const { data: { session } } = await supabase.auth.getSession();
      const user = session?.user ?? null;
      if (!user) {
        Alert.alert('Authentication Required', 'Please sign in to create posts');
        return;
      }

      // Check profile has a name
      const { data: profile } = await supabase
        .from('profiles')
        .select('full_name')
        .eq('user_id', user.id)
        .single();

      if (!profile?.full_name || profile.full_name.trim() === '') {
        Alert.alert('Profile Incomplete', 'Please set your name in your profile before posting.');
        setSubmitting(false);
        return;
      }

      // Upload image if selected (and it's a local file, not an existing URL)
      let imageUrl = null;
      if (selectedImage && !selectedImage.startsWith('http')) {
        // Streams the file from disk in native code. What this replaces read
        // the photo as base64, atob'd it to a binary string and copied that
        // byte by byte into a Uint8Array — three copies of the image in the JS
        // heap and one loop iteration per byte, which for a phone photo is
        // several million. See lib/uploadFile.ts.
        //
        // The comment that used to justify it was right about one thing worth
        // keeping: XHR with responseType 'arraybuffer' returns 0-byte buffers
        // for the content:// URIs Android's picker hands over. That rules out
        // reading the file in JS at all, which is why native streaming is the
        // answer rather than a different in-JS encoding.
        const uploaded = await uploadMedia({
          bucket: 'social-media',
          pathPrefix: `${user.id}/${Date.now()}`,
          fileUri: selectedImage,
          mediaType: 'image',
          maxBytes: POST_IMAGE_MAX_BYTES,
          allowedMimeTypes: POST_IMAGE_ALLOWED_MIME,
        });
        imageUrl = uploaded.publicUrl;
      } else if (selectedImage?.startsWith('http')) {
        // Keep existing image URL when editing
        imageUrl = selectedImage;
      }

      if (editingPost) {
        const { error } = await supabase
          .from('social_posts')
          .update({
            content: postContent.trim(),
            location: postLocation.trim() || null,
            community_id: selectedCommunity,
            media_urls: imageUrl ? [imageUrl] : (selectedImage ? editingPost.media_urls : null),
            visibility,
          })
          .eq('id', editingPost.id);
        if (error) throw error;
        Alert.alert('Success', 'Your post has been updated!');
      } else {
        const { data: insertedPost, error } = await supabase
          .from('social_posts')
          .insert({
            user_id: user.id,
            content: postContent.trim(),
            location: postLocation.trim() || null,
            community_id: selectedCommunity,
            media_urls: imageUrl ? [imageUrl] : null,
            post_type: postType,
            visibility,
          })
          .select('id')
          .single();
        if (error) throw error;

        // For polls, bulk-insert the options now that we have the post id.
        if (postType === 'poll' && insertedPost) {
          const { error: optErr } = await supabase
            .from('poll_options')
            .insert(validOptions.map((label, i) => ({
              post_id: insertedPost.id,
              label,
              position: i,
            })));
          if (optErr) throw optErr;
        }

        // Track stats
        await supabase.from('user_stats').upsert(
          { user_id: user.id },
          { onConflict: 'user_id', ignoreDuplicates: true }
        );
        await supabase.rpc('increment_user_stat', { p_user_id: user.id, p_stat_name: 'posts_created', p_xp_amount: 10 });
        if (imageUrl) {
          await supabase.rpc('increment_user_stat', { p_user_id: user.id, p_stat_name: 'photos_uploaded', p_xp_amount: 5 });
        }

        Alert.alert('Success', 'Your post has been created!');
      }

      resetForm();
      onClose();
      onPostCreated();
    } catch (error) {
      console.error('Error saving post:', error);
      Alert.alert('Error', 'Failed to save post. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const styles = useMemo(() => getStyles(colors), [colors]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        style={styles.container}
      >
        <View style={styles.content}>
          {/* Header */}
          <View style={styles.header}>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
            >
              <Ionicons name="close" size={20} color={colors.text} />
            </TouchableOpacity>
            <Text style={styles.title}>{editingPost ? 'Edit Post' : 'Create Post'}</Text>
            <TouchableOpacity
              onPress={handleSubmit}
              disabled={submitting || !postContent.trim()}
            >
              <Text style={[
                styles.submitText,
                (!postContent.trim() || submitting) && styles.submitDisabled,
              ]}>
                {submitting
                  ? (editingPost ? 'Updating...' : 'Posting...')
                  : (editingPost ? 'Update' : 'Post')}
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView style={styles.body} keyboardShouldPersistTaps="handled">
            {/* Content */}
            <TextInput
              style={styles.textArea}
              placeholder="What's on your mind?  Use @ to mention, # to tag."
              placeholderTextColor={colors.textSecondary}
              multiline
              numberOfLines={4}
              value={postContent}
              onChangeText={handleContentChange}
              onSelectionChange={handleContentSelection}
              // No `selection` prop on purpose. It used to be controlled from
              // contentSelection, but nothing ever *writes* that state — it is
              // fed by onSelectionChange and read only for @mention detection.
              // Controlling it therefore pinned the caret to whatever stale
              // value the state held, which for an edit is {0,0} against a body
              // that already has text: the cursor sat before the first
              // character and jumped back there on every keystroke, so an
              // existing post could not actually be edited.
              maxLength={500}
              autoFocus={!editingPost}
            />
            <Text style={styles.charCount}>{postContent.length}/500</Text>

            {/* Post type toggle — disabled while editing an existing post */}
            {!editingPost && (
              <View style={styles.typeRow}>
                {(['standard', 'poll'] as const).map(t => (
                  <TouchableOpacity
                    key={t}
                    style={[styles.typeChip, postType === t && styles.typeChipActive]}
                    onPress={() => setPostType(t)}
                  >
                    <Ionicons
                      name={t === 'standard' ? 'document-text-outline' : 'bar-chart-outline'}
                      size={14}
                      color={postType === t ? '#18181B' : colors.textSecondary}
                    />
                    <Text style={[styles.typeChipLabel, postType === t && styles.typeChipLabelActive]}>
                      {t === 'standard' ? 'Post' : 'Poll'}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Poll options editor */}
            {postType === 'poll' && !editingPost && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Options</Text>
                {pollOptions.map((opt, i) => (
                  <View key={i} style={styles.pollOptionRow}>
                    <TextInput
                      style={[styles.input, { flex: 1 }]}
                      placeholder={`Option ${i + 1}`}
                      placeholderTextColor={colors.textSecondary}
                      value={opt}
                      onChangeText={(v) => {
                        const next = [...pollOptions];
                        next[i] = v;
                        setPollOptions(next);
                      }}
                      maxLength={80}
                    />
                    {pollOptions.length > 2 && (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityLabel={`Remove option ${i + 1}`}
                        onPress={() => setPollOptions(pollOptions.filter((_, j) => j !== i))}
                        style={styles.pollOptionRemove}
                      >
                        <Ionicons name="close" size={16} color={colors.textSecondary} />
                      </TouchableOpacity>
                    )}
                  </View>
                ))}
                {pollOptions.length < 4 && (
                  <TouchableOpacity
                    style={styles.pollAddBtn}
                    onPress={() => setPollOptions([...pollOptions, ''])}
                  >
                    <Ionicons name="add" size={16} color={colors.primary} />
                    <Text style={styles.pollAddLabel}>Add option</Text>
                  </TouchableOpacity>
                )}
              </View>
            )}

            {/* @mention suggestions */}
            {mentionQuery !== null && mentionSuggestions.length > 0 && (
              <View style={styles.mentionList}>
                {mentionSuggestions.map((s) => (
                  <TouchableOpacity
                    key={s.username}
                    style={styles.mentionItem}
                    onPress={() => insertMention(s.username)}
                  >
                    <Text style={styles.mentionUsername}>@{s.username}</Text>
                    <Text style={styles.mentionFullName}>{s.full_name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {/* Location */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Location (Optional)</Text>
              <TextInput
                style={styles.input}
                placeholder="Where are you?"
                placeholderTextColor={colors.textSecondary}
                value={postLocation}
                onChangeText={setPostLocation}
              />
            </View>

            {/* Community — when locked (entered the composer from a
                community feed), show a fixed pill instead of the picker. */}
            {lockedCommunity ? (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Posting to</Text>
                <View style={styles.lockedCommunityPill}>
                  <Text style={styles.communityOptionIcon}>
                    {resolveCommunityIcon(lockedCommunity.name, lockedCommunity.icon ?? null)}
                  </Text>
                  <Text style={styles.lockedCommunityName}>{lockedCommunity.name}</Text>
                  <Ionicons name="lock-closed" size={12} color={colors.textSecondary} style={{ marginLeft: 6 }} />
                </View>
              </View>
            ) : communities.length > 0 && (
              <View style={styles.inputGroup}>
                <Text style={styles.inputLabel}>Community (Optional)</Text>
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                  <View style={styles.communityOptions}>
                    <TouchableOpacity
                      style={[styles.communityOption, selectedCommunity === null && styles.communityOptionSelected]}
                      onPress={() => setSelectedCommunity(null)}
                    >
                      <Text style={styles.communityOptionText}>General</Text>
                    </TouchableOpacity>
                    {communities.map((c) => (
                      <TouchableOpacity
                        key={c.id}
                        style={[styles.communityOption, selectedCommunity === c.id && styles.communityOptionSelected]}
                        onPress={() => setSelectedCommunity(c.id)}
                      >
                        <Text style={styles.communityOptionIcon}>{resolveCommunityIcon(c.name, c.icon)}</Text>
                        <Text style={styles.communityOptionText}>{c.name}</Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                </ScrollView>
              </View>
            )}

            {/* Audience. 'Everyone' still respects a private account — a
                private account has no public posts, so the label reads as the
                widest audience available rather than a promise of reach. */}
            <View style={styles.inputGroup}>
              <Text style={styles.inputLabel}>Who can see this</Text>
              <View style={styles.communityOptions}>
                {VISIBILITY_CHOICES.map((choice) => (
                  <TouchableOpacity
                    key={choice.value}
                    style={[
                      styles.communityOption,
                      visibility === choice.value && styles.communityOptionSelected,
                    ]}
                    onPress={() => setVisibility(choice.value)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: visibility === choice.value }}
                    accessibilityLabel={`${choice.label}. ${choice.hint}`}
                  >
                    <Ionicons
                      name={choice.icon}
                      size={14}
                      color={visibility === choice.value ? colors.primary : colors.textSecondary}
                    />
                    <Text style={styles.communityOptionText}>{choice.label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <Text style={styles.visibilityHint}>
                {VISIBILITY_CHOICES.find((c) => c.value === visibility)?.hint}
              </Text>
            </View>

            {/* Image Picker */}
            <TouchableOpacity
              style={styles.imagePickerBtn}
              onPress={handlePickImage}
              accessibilityRole="button"
              accessibilityLabel={selectedImage ? 'Change photo' : 'Add a photo'}
            >
              <Ionicons name="camera" size={24} color={colors.primary} />
              <Text style={styles.imagePickerText}>
                {selectedImage ? 'Change photo' : 'Add a photo'}
              </Text>
            </TouchableOpacity>

            {selectedImage && (
              <View style={styles.imagePreview}>
                <Image
                  source={previewUri ? { uri: previewUri } : undefined}
                  style={styles.imagePreviewThumb}
                  resizeMode="cover"
                />
                <TouchableOpacity accessibilityRole="button" accessibilityLabel="Remove photo" onPress={() => setSelectedImage(null)} style={styles.imageRemoveBtn}>
                  <Ionicons name="close-circle" size={22} color={colors.error} />
                </TouchableOpacity>
              </View>
            )}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
};

const getStyles = (colors: any) => StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.9)',
    justifyContent: 'flex-end',
  },
  content: {
    backgroundColor: colors.cardBackground,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '90%',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: {
    fontSize: 18,
    fontWeight: 'bold',
    color: colors.text,
  },
  submitText: {
    fontSize: 16,
    fontWeight: '600',
    color: colors.primary,
    width: 80,
    textAlign: 'right',
  },
  submitDisabled: {
    color: colors.textSecondary,
  },
  body: {
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  textArea: {
    fontSize: 16,
    color: colors.text,
    minHeight: 120,
    textAlignVertical: 'top',
    marginBottom: 8,
  },
  charCount: {
    fontSize: 12,
    color: colors.textSecondary,
    textAlign: 'right',
    marginBottom: 16,
  },
  inputGroup: {
    marginBottom: 20,
  },
  inputLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.textSecondary,
    marginBottom: 8,
  },
  visibilityHint: {
    fontSize: 12,
    color: colors.textSecondary,
    lineHeight: 16,
    marginTop: 8,
  },
  input: {
    backgroundColor: colors.border,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.text,
    borderWidth: 1,
    borderColor: colors.border,
  },
  communityOptions: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 4,
  },
  typeRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 4,
    marginBottom: 4,
  },
  typeChip: {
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
  typeChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  typeChipLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  typeChipLabelActive: {
    color: '#18181B',
  },
  pollOptionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  pollOptionRemove: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.cardBackground,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pollAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingVertical: 8,
  },
  pollAddLabel: {
    color: colors.primary,
    fontWeight: '700',
    fontSize: 13,
  },
  mentionList: {
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    marginTop: 4,
    overflow: 'hidden',
  },
  mentionItem: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  mentionUsername: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.primary,
  },
  mentionFullName: {
    fontSize: 12,
    color: colors.textSecondary,
    marginTop: 2,
  },
  lockedCommunityPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 20,
    backgroundColor: colors.cardBackground,
    borderWidth: 1,
    borderColor: colors.primary,
  },
  lockedCommunityName: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.text,
  },
  communityOption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: colors.border,
    borderWidth: 1,
    borderColor: colors.border,
  },
  communityOptionSelected: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  communityOptionIcon: {
    fontSize: 16,
  },
  communityOptionText: {
    fontSize: 13,
    fontWeight: '600',
    color: colors.text,
  },
  imagePickerBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: colors.border,
    borderRadius: 12,
    paddingVertical: 14,
    borderWidth: 1,
    borderColor: colors.border,
    marginBottom: 16,
  },
  imagePickerText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  imagePreview: {
    position: 'relative',
    borderRadius: 12,
    overflow: 'hidden',
    marginBottom: 80,
  },
  imagePreviewThumb: {
    width: '100%',
    height: 200,
    borderRadius: 12,
  },
  imageRemoveBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 12,
  },
});
