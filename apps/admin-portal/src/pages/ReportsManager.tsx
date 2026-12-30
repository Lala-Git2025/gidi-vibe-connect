import { useCallback, useEffect, useState } from 'react';
import { Flag, Loader2, EyeOff, Eye, Check, X, ImageOff, ExternalLink } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { supabase } from '../lib/supabase';
import { logAdminAction } from '../lib/audit';
import { expectChanged } from '../lib/write';

/**
 * The moderation queue over `post_reports` (posts and comments) and
 * `user_reports` (vibes and profiles, audit REL-04), merged into one list.
 *
 * The table has existed since the Play UGC work in August and nothing in the
 * product could read it: the sidebar linked to /reports, no such route existed,
 * and the catch-all bounced the click back to Overview. Reports arrived and
 * were invisible.
 *
 * Hiding is the only destructive action available here and it is reversible —
 * `is_hidden` is a soft flag the consumer feed respects through RLS. Deleting
 * a post is deliberately NOT offered: that is irreversible and belongs behind
 * the agent_proposals review path, per the action-tiering rule in CLAUDE.md.
 * A reported vibe can be taken down (admin_take_down_story ends it now; it
 * would have expired within a day anyway). A profile report has no action
 * beyond review here: a ban is a role change on the Users page.
 */

type ReportStatus = 'pending' | 'reviewed' | 'actioned' | 'dismissed';

type ReportKind = 'post' | 'comment' | 'story' | 'profile';

interface ReportRow {
  id: string;
  table: 'post_reports' | 'user_reports';
  kind: ReportKind;
  post_id: string | null;
  story_id: string | null;
  reported_user_id: string | null;
  reporter_id: string;
  reason: string;
  details: string | null;
  status: ReportStatus;
  created_at: string;
  reporterName?: string;
  /** Who made the reported thing: the post's or vibe's author, or the profile. */
  targetName?: string | null;
  postContent?: string | null;
  postHidden?: boolean;
  storyMediaUrl?: string | null;
  storyCaption?: string | null;
  /** The vibe is still up (its row exists and has not expired). */
  storyLive?: boolean;
}

const KIND_LABEL: Record<ReportKind, string> = {
  post: 'post',
  comment: 'comment',
  story: 'vibe',
  profile: 'profile',
};

const REASON_LABEL: Record<string, string> = {
  spam: 'Spam',
  harassment: 'Harassment',
  inappropriate: 'Inappropriate',
  other: 'Other',
};

const STATUS_STYLE: Record<ReportStatus, string> = {
  pending: 'bg-yellow-100 text-yellow-800',
  reviewed: 'bg-blue-100 text-blue-800',
  actioned: 'bg-red-100 text-red-800',
  dismissed: 'bg-muted text-muted-foreground',
};

const FILTERS: Array<{ key: 'open' | ReportStatus | 'all'; label: string }> = [
  { key: 'open', label: 'Needs review' },
  { key: 'actioned', label: 'Actioned' },
  { key: 'dismissed', label: 'Dismissed' },
  { key: 'all', label: 'All' },
];

export default function ReportsManager() {
  const [reports, setReports] = useState<ReportRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'open' | ReportStatus | 'all'>('open');

  const [loadError, setLoadError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);

    // The same status filter on both tables.
    const scope = (q: any) =>
      filter === 'open' ? q.in('status', ['pending', 'reviewed'])
        : filter !== 'all' ? q.eq('status', filter)
        : q;

    try {
      const [postRes, userRes] = await Promise.all([
        scope(
          supabase
            .from('post_reports')
            .select('id, post_id, comment_id, reporter_id, reason, details, status, created_at')
            .order('created_at', { ascending: false })
            .limit(100),
        ),
        scope(
          supabase
            .from('user_reports')
            .select('id, target_type, story_id, reported_user_id, story_media_url, story_caption, reporter_id, reason, details, status, created_at')
            .order('created_at', { ascending: false })
            .limit(100),
        ),
      ]);
      // An empty moderation queue must mean nothing is waiting, never that
      // the read failed.
      if (postRes.error) throw postRes.error;
      if (userRes.error) throw userRes.error;

      const rows: ReportRow[] = [
        ...((postRes.data ?? []) as any[]).map(r => ({
          id: r.id, table: 'post_reports' as const, kind: (r.comment_id ? 'comment' : 'post') as ReportKind,
          post_id: r.post_id, story_id: null, reported_user_id: null,
          reporter_id: r.reporter_id, reason: r.reason, details: r.details, status: r.status, created_at: r.created_at,
        })),
        ...((userRes.data ?? []) as any[]).map(r => ({
          id: r.id, table: 'user_reports' as const, kind: r.target_type as ReportKind,
          post_id: null, story_id: r.story_id, reported_user_id: r.reported_user_id,
          reporter_id: r.reporter_id, reason: r.reason, details: r.details, status: r.status, created_at: r.created_at,
          storyMediaUrl: r.story_media_url, storyCaption: r.story_caption,
        })),
      ].sort((a, b) => b.created_at.localeCompare(a.created_at));

      if (rows.length > 0) {
        const postIds = [...new Set(rows.map(r => r.post_id).filter(Boolean))] as string[];
        const storyIds = [...new Set(rows.map(r => r.story_id).filter(Boolean))] as string[];

        const [postsRes, storiesRes] = await Promise.all([
          postIds.length
            ? supabase.from('social_posts').select('id, content, user_id, is_hidden').in('id', postIds)
            : Promise.resolve({ data: [] as any[], error: null }),
          // Admins can read every vibe that has not expired, so a missing row
          // means the vibe is already down.
          storyIds.length
            ? supabase.from('stories').select('id').in('id', storyIds)
            : Promise.resolve({ data: [] as any[], error: null }),
        ]);
        if (postsRes.error) throw postsRes.error;
        if (storiesRes.error) throw storiesRes.error;

        const postMap = new Map((postsRes.data ?? []).map((p: any) => [p.id, p]));
        const liveStories = new Set((storiesRes.data ?? []).map((st: any) => st.id as string));

        const peopleIds = new Set<string>();
        for (const r of rows) {
          peopleIds.add(r.reporter_id);
          if (r.reported_user_id) peopleIds.add(r.reported_user_id);
        }
        for (const p of (postsRes.data ?? []) as any[]) if (p.user_id) peopleIds.add(p.user_id);

        const { data: people, error: peopleError } = await supabase
          .from('profiles').select('user_id, full_name, username').in('user_id', [...peopleIds]);
        if (peopleError) throw peopleError;
        const names = new Map((people ?? []).map((p: any) => [
          p.user_id,
          p.full_name?.trim() || (p.username ? `@${p.username}` : 'Unknown'),
        ]));

        for (const r of rows) {
          r.reporterName = names.get(r.reporter_id) ?? 'Unknown';
          if (r.post_id) {
            const post = postMap.get(r.post_id);
            r.postContent = post?.content ?? null;
            r.targetName = post ? (names.get(post.user_id) ?? 'Unknown') : null;
            r.postHidden = post?.is_hidden ?? false;
          } else {
            r.targetName = r.reported_user_id ? (names.get(r.reported_user_id) ?? 'Unknown') : null;
            r.storyLive = r.story_id ? liveStories.has(r.story_id) : false;
          }
        }
      }

      setReports(rows);
    } catch (err: any) {
      setReports([]);
      setLoadError(err?.message ?? 'unknown error');
    } finally {
      setLoading(false);
    }
  }, [filter]);

  useEffect(() => { load(); }, [load]);

  const setStatus = async (report: ReportRow, status: ReportStatus, action: string) => {
    setBusyId(report.id);
    try {
      const problem = await expectChanged(
        supabase.from(report.table).update({ status }).eq('id', report.id).select('id'),
      );
      if (problem) {
        alert(`Could not mark the report ${status}: ${problem}`);
        return;
      }
      await logAdminAction(action, report.table === 'post_reports' ? 'post_report' : 'user_report', report.id, {
        reason: report.reason,
        status,
        kind: report.kind,
      });
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const toggleHidden = async (report: ReportRow) => {
    if (!report.post_id) return;
    const next = !report.postHidden;
    setBusyId(report.id);
    try {
      // One call hides the post, settles the report and writes the audit row
      // together; admins have no direct UPDATE on social_posts.
      const { error } = await supabase.rpc('admin_set_post_hidden', {
        p_post_id: report.post_id,
        p_hidden: next,
        p_reason: next ? `Report: ${report.reason}` : null,
        p_report_id: report.id,
      });
      if (error) alert(`Could not ${next ? 'hide' : 'restore'} the post: ${error.message}`);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  const takeDownStory = async (report: ReportRow) => {
    if (!report.story_id) return;
    if (!confirm(`Take this vibe by ${report.targetName ?? 'this user'} down now? It leaves the app at once.`)) return;
    setBusyId(report.id);
    try {
      // Ends the vibe, settles the report and writes the audit row in one
      // transaction, and raises when nothing matched.
      const { error } = await supabase.rpc('admin_take_down_story', {
        p_story_id: report.story_id,
        p_report_id: report.id,
      });
      if (error) alert(`Could not take the vibe down: ${error.message}`);
      await load();
    } finally {
      setBusyId(null);
    }
  };

  // Vibe media is in a private bucket (audit SEC-04): open it through a
  // short-lived signed URL. Admins may read any file there.
  const openStoryMedia = async (report: ReportRow) => {
    const path = report.storyMediaUrl?.match(/\/stories\/([^?]+)/)?.[1];
    if (!path) return;
    const { data, error } = await supabase.storage.from('stories').createSignedUrl(decodeURIComponent(path), 300);
    if (error || !data?.signedUrl) {
      alert(`Could not open the vibe's media: ${error?.message ?? 'the file is gone'}`);
      return;
    }
    window.open(data.signedUrl, '_blank', 'noopener');
  };

  const pendingCount = reports.filter(r => r.status === 'pending').length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Reports</h1>
        <p className="text-muted-foreground mt-1">
          Posts, comments, vibes and profiles flagged by users. Hiding a post is reversible; deleting is not offered here.
        </p>
      </div>

      <div className="flex gap-2 flex-wrap">
        {FILTERS.map(f => (
          <Button
            key={f.key}
            size="sm"
            variant={filter === f.key ? 'default' : 'outline'}
            onClick={() => setFilter(f.key)}
          >
            {f.label}
            {f.key === 'open' && pendingCount > 0 && ` (${pendingCount})`}
          </Button>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Flag className="h-5 w-5 text-primary" />
            {loading ? 'Loading…' : `${reports.length} report${reports.length === 1 ? '' : 's'}`}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : loadError ? (
            <div className="text-center py-12">
              <Flag className="h-10 w-10 text-destructive mx-auto mb-3" />
              <p className="text-destructive">Couldn't load reports: {loadError}</p>
              <Button size="sm" variant="outline" className="mt-3" onClick={load}>Try again</Button>
            </div>
          ) : reports.length === 0 ? (
            <div className="text-center py-12">
              <Flag className="h-10 w-10 text-muted-foreground mx-auto mb-3" />
              <p className="text-muted-foreground">
                {filter === 'open'
                  ? 'Nothing waiting on review. Reports from the app land here.'
                  : 'No reports match this filter.'}
              </p>
            </div>
          ) : (
            <div className="divide-y">
              {reports.map(r => (
                <div key={r.id} className="py-4 flex items-start gap-4">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium">{REASON_LABEL[r.reason] ?? r.reason}</span>
                      <span className={`text-xs px-2 py-0.5 rounded-full ${STATUS_STYLE[r.status]}`}>
                        {r.status}
                      </span>
                      {r.postHidden && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 text-red-800">
                          hidden
                        </span>
                      )}
                      <span className="text-xs text-muted-foreground">on a {KIND_LABEL[r.kind]}</span>
                      {r.kind === 'story' && !r.storyLive && (
                        <span className="text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground">
                          vibe no longer up
                        </span>
                      )}
                    </div>

                    {r.postContent != null && (
                      <p className="text-sm mt-1.5 line-clamp-3 bg-muted/50 rounded p-2">
                        {r.postContent || <span className="italic text-muted-foreground">(no text — media only)</span>}
                      </p>
                    )}
                    {r.kind === 'story' && (
                      <div className="text-sm mt-1.5 bg-muted/50 rounded p-2 flex items-center gap-3 flex-wrap">
                        <span className={r.storyCaption ? '' : 'italic text-muted-foreground'}>
                          {r.storyCaption || '(no caption)'}
                        </span>
                        {r.storyMediaUrl && (
                          <button
                            type="button"
                            className="text-xs text-primary inline-flex items-center gap-1 hover:underline"
                            onClick={() => openStoryMedia(r)}
                          >
                            <ExternalLink className="h-3 w-3" /> Open the photo or video
                          </button>
                        )}
                      </div>
                    )}
                    {r.details && (
                      <p className="text-sm text-muted-foreground mt-1.5">“{r.details}”</p>
                    )}

                    <p className="text-xs text-muted-foreground mt-1.5">
                      Reported by {r.reporterName}
                      {r.targetName
                        ? r.kind === 'profile'
                          ? ` · profile of ${r.targetName}`
                          : ` · ${KIND_LABEL[r.kind]} by ${r.targetName}`
                        : ''}
                      {' · '}
                      {new Date(r.created_at).toLocaleString()}
                    </p>
                  </div>

                  <div className="flex flex-col gap-2 flex-shrink-0">
                    {r.post_id && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === r.id}
                        onClick={() => toggleHidden(r)}
                      >
                        {busyId === r.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : r.postHidden ? (
                          <><Eye className="h-3 w-3 mr-1" /> Unhide</>
                        ) : (
                          <><EyeOff className="h-3 w-3 mr-1" /> Hide post</>
                        )}
                      </Button>
                    )}
                    {r.kind === 'story' && r.storyLive && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busyId === r.id}
                        onClick={() => takeDownStory(r)}
                      >
                        {busyId === r.id ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <><ImageOff className="h-3 w-3 mr-1" /> Take vibe down</>
                        )}
                      </Button>
                    )}
                    {r.status !== 'dismissed' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === r.id}
                        onClick={() => setStatus(r, 'dismissed', 'dismiss')}
                      >
                        <X className="h-3 w-3 mr-1" /> Dismiss
                      </Button>
                    )}
                    {r.status === 'pending' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busyId === r.id}
                        onClick={() => setStatus(r, 'reviewed', 'review')}
                      >
                        <Check className="h-3 w-3 mr-1" /> Mark reviewed
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
