import { QUERY_INDEX_DDL } from '@/lib/db/query-indexes'
import { SAVE_VISIBILITY_DDL } from '@/lib/bookmarks/visibility-sql'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import * as schema from '@/lib/db/schema'
import { UNDERSTANDING_DDL } from '@/lib/semantic/schema-sql'
import { BOARD_FEATURES_DDL, DIRECT_SEND_DDL } from '@/lib/sends/schema-sql'
import { CHANNEL_VISUAL_DDL } from '@/lib/channels/visual-schema'
import { ADMIN_COUNTS_DDL } from '@/lib/admin/schema-sql'
import { POST_REACTIONS_DDL } from '@/lib/reactions/schema-sql'
import { POST_WATCH_COUNTS_DDL } from '@/lib/watch/schema-sql'

/**
 * Shared test database setup for API tests.
 *
 * Creates an in-memory SQLite database with the complete schema.
 * All API tests should use this to ensure consistent table structure.
 */

export const FULL_SCHEMA_SQL = `
  CREATE TABLE bookmarks (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'twitter',
    author TEXT NOT NULL,
    author_name TEXT,
    author_profile_image_url TEXT,
    text TEXT NOT NULL,
    tweet_url TEXT NOT NULL,
    created_at TEXT,
    processed_at TEXT NOT NULL,
    category TEXT DEFAULT 'tweet',
    is_reply INTEGER DEFAULT 0,
    reply_context TEXT,
    is_quote INTEGER DEFAULT 0,
    quote_context TEXT,
    quoted_tweet_id TEXT,
    is_retweet INTEGER DEFAULT 0,
    retweet_context TEXT,
    summary TEXT,
    source TEXT DEFAULT 'sync',
    is_private INTEGER NOT NULL DEFAULT 0,
    note TEXT,
    raw_json TEXT,
    PRIMARY KEY (user_id, platform, id)
  );
  CREATE INDEX bookmarks_user_id_idx ON bookmarks(user_id);
  CREATE INDEX bookmarks_processed_at_idx ON bookmarks(processed_at);
  CREATE INDEX bookmarks_user_processed_at_idx ON bookmarks(user_id, processed_at);
  CREATE INDEX bookmarks_user_category_idx ON bookmarks(user_id, category);
  CREATE INDEX bookmarks_user_platform_idx ON bookmarks(user_id, platform);
  CREATE INDEX bookmarks_platform_id_idx ON bookmarks(platform, id);
  CREATE INDEX bookmarks_user_quoted_tweet_idx ON bookmarks(user_id, quoted_tweet_id);

  CREATE TABLE bookmark_links (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'twitter',
    bookmark_id TEXT NOT NULL,
    original_url TEXT,
    expanded_url TEXT NOT NULL,
    link_type TEXT,
    domain TEXT,
    content_json TEXT,
    preview_title TEXT,
    preview_description TEXT,
    preview_image_url TEXT
  );
  CREATE INDEX bookmark_links_user_bookmark_idx ON bookmark_links(user_id, platform, bookmark_id);
  CREATE UNIQUE INDEX bookmark_links_identity_idx
    ON bookmark_links(user_id, platform, bookmark_id, expanded_url);

  CREATE TABLE bookmark_tags (
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'twitter',
    bookmark_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    -- When the post was added to THIS tag (what a playlist shows/orders by).
    created_at TEXT,
    PRIMARY KEY (user_id, platform, bookmark_id, tag)
  );
  CREATE INDEX bookmark_tags_user_id_idx ON bookmark_tags(user_id);

  CREATE TABLE bookmark_media (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'twitter',
    bookmark_id TEXT NOT NULL,
    media_type TEXT NOT NULL,
    original_url TEXT NOT NULL,
    preview_url TEXT,
    local_path TEXT,
    thumbnail_path TEXT,
    download_status TEXT DEFAULT 'pending',
    downloaded_at TEXT,
    width INTEGER,
    height INTEGER,
    duration_ms INTEGER,
    file_size_bytes INTEGER,
    alt_text TEXT,
    PRIMARY KEY (user_id, platform, id)
  );
  CREATE INDEX bookmark_media_user_bookmark_idx ON bookmark_media(user_id, platform, bookmark_id);

  CREATE TABLE archived_posts (
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'twitter',
    bookmark_id TEXT NOT NULL,
    archived_at TEXT NOT NULL,
    PRIMARY KEY (user_id, platform, bookmark_id)
  );
  CREATE INDEX archived_posts_user_id_idx ON archived_posts(user_id);

  CREATE TABLE user_preferences (
    user_id TEXT NOT NULL,
    key TEXT NOT NULL,
    value TEXT,
    updated_at TEXT,
    PRIMARY KEY (user_id, key)
  );

  CREATE TABLE oauth_tokens (
    user_id TEXT PRIMARY KEY,
    username TEXT,
    profile_image_url TEXT,
    access_token TEXT NOT NULL,
    refresh_token TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    scopes TEXT,
    created_at TEXT,
    updated_at TEXT,
    refresh_lease_id TEXT,
    refresh_lease_started_at TEXT
  );

  CREATE TABLE oauth_state (
    state TEXT PRIMARY KEY,
    code_verifier TEXT NOT NULL,
    user_id TEXT NOT NULL,
    x_link_version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE sync_logs (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    started_at TEXT NOT NULL,
    heartbeat_at TEXT,
    completed_at TEXT,
    status TEXT NOT NULL,
    total_fetched INTEGER DEFAULT 0,
    new_bookmarks INTEGER DEFAULT 0,
    duplicates_skipped INTEGER DEFAULT 0,
    categorized INTEGER DEFAULT 0,
    error_message TEXT,
    trigger_type TEXT
  );
  CREATE INDEX sync_logs_user_id_idx ON sync_logs(user_id);
  CREATE UNIQUE INDEX sync_logs_one_running_per_user_idx
    ON sync_logs(user_id) WHERE status = 'running';

  CREATE TABLE tag_shares (
    user_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    share_code TEXT NOT NULL UNIQUE,
    is_public INTEGER DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    updated_at TEXT,
    PRIMARY KEY (user_id, tag)
  );
  CREATE INDEX tag_shares_share_code_idx ON tag_shares(share_code);

  CREATE TABLE activity (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'twitter',
    bookmark_id TEXT NOT NULL,
    author TEXT NOT NULL,
    author_name TEXT,
    author_avatar_url TEXT,
    text TEXT,
    thumbnail_url TEXT,
    content_type TEXT,
    text_links TEXT,
    quote_json TEXT,
    url TEXT NOT NULL,
    user_id TEXT,
    created_at TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX activity_created_at_idx ON activity(created_at);
  CREATE INDEX activity_dedupe_idx ON activity(action, platform, bookmark_id, created_at);
  CREATE INDEX activity_platform_bookmark_hidden_idx
    ON activity(platform, bookmark_id, hidden);

  CREATE TABLE collection_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action TEXT NOT NULL,
    owner_user_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    viewer_id TEXT,
    created_at TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX collection_events_collection_idx ON collection_events(owner_user_id, tag, created_at);
  CREATE INDEX collection_events_created_at_idx ON collection_events(created_at);

  CREATE TABLE collection_aggregates (
    owner_user_id TEXT NOT NULL,
    tag TEXT NOT NULL,
    view_count INTEGER NOT NULL DEFAULT 0,
    clone_count INTEGER NOT NULL DEFAULT 0,
    last_event_at TEXT,
    hidden INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (owner_user_id, tag)
  );
  CREATE INDEX collection_aggregates_visibility_recency_idx
    ON collection_aggregates(hidden, last_event_at);

  CREATE TABLE analytics_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    platform TEXT,
    content_type TEXT,
    surface TEXT,
    source TEXT,
    bookmark_id TEXT,
    tag TEXT,
    user_id TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX analytics_events_created_at_idx ON analytics_events(created_at);
  CREATE INDEX analytics_events_name_created_at_idx ON analytics_events(name, created_at);
  CREATE INDEX analytics_events_platform_created_at_idx ON analytics_events(platform, created_at);

  CREATE TABLE moderated_posts (
    platform TEXT NOT NULL,
    bookmark_id TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 1,
    reason TEXT,
    content_type TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL,
    PRIMARY KEY (platform, bookmark_id)
  );

  CREATE TABLE user_bans (
    user_id TEXT PRIMARY KEY,
    reason TEXT,
    created_at TEXT NOT NULL,
    created_by TEXT NOT NULL
  );

  CREATE TABLE admin_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    actor_user_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT,
    created_at TEXT NOT NULL
  );
  CREATE INDEX admin_audit_created_at_idx ON admin_audit(created_at);

  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL DEFAULT 'user',
    display_name TEXT,
    avatar_url TEXT,
    email TEXT,
    username_chosen INTEGER NOT NULL DEFAULT 0,
    username_change_count INTEGER NOT NULL DEFAULT 0,
    x_link_version INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    approval TEXT NOT NULL DEFAULT 'approved',
    approval_snoozed_until INTEGER,
    last_seen_at TEXT,
    inbox_version INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE server_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE username_aliases (
    username TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE user_identities (
    provider TEXT NOT NULL,
    provider_id TEXT NOT NULL,
    user_id TEXT NOT NULL,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (provider, provider_id)
  );
  CREATE INDEX user_identities_user_id_idx ON user_identities(user_id);
  CREATE UNIQUE INDEX user_identities_one_x_per_user_idx
    ON user_identities(user_id) WHERE provider = 'x';

  CREATE TABLE login_tokens (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    intent TEXT NOT NULL,
    user_id TEXT,
    return_to TEXT,
    expires_at INTEGER NOT NULL,
    used_at TEXT,
    attempts INTEGER NOT NULL DEFAULT 0,
    created_at TEXT DEFAULT CURRENT_TIMESTAMP
  );

  CREATE TABLE access_keys (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      hint TEXT NOT NULL,
      created_at TEXT NOT NULL,
      last_used_at TEXT,
      scope TEXT NOT NULL DEFAULT 'search',
      platform TEXT
    );
    CREATE INDEX access_keys_user_id_idx ON access_keys(user_id);
  CREATE TABLE app_pair_codes (
    code_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_at TEXT,
    created_at TEXT NOT NULL
  );
  CREATE TABLE admin_sign_in_links (
    token_hash TEXT PRIMARY KEY,
    email TEXT NOT NULL,
    url TEXT NOT NULL,
    intent TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE invites (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    created_by TEXT NOT NULL,
    created_at TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    used_by TEXT,
    used_at TEXT,
    revoked_at TEXT,
    name_hint TEXT,
    max_uses INTEGER,
    uses INTEGER NOT NULL DEFAULT 0,
    group_id TEXT,
    welcome_picks TEXT
  );
  CREATE INDEX invites_created_by_idx ON invites(created_by);
  CREATE INDEX invites_group_idx ON invites(group_id);
  CREATE TABLE post_views (
    user_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    post_id TEXT NOT NULL,
    seen_at TEXT NOT NULL,
    is_private INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, platform, post_id)
  );
  CREATE INDEX post_views_seen_at_idx ON post_views(seen_at);
  CREATE INDEX post_views_post_seen_idx ON post_views(platform, post_id, seen_at);
  CREATE TABLE keep_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE phone_save_queue (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    request_id TEXT,
    url TEXT NOT NULL,
    status TEXT NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    next_attempt_at TEXT,
    platform TEXT,
    post_id TEXT,
    already_saved INTEGER NOT NULL DEFAULT 0,
    is_private INTEGER NOT NULL DEFAULT 0,
    default_private INTEGER NOT NULL DEFAULT 0,
    private_choice INTEGER,
    publish_pending INTEGER NOT NULL DEFAULT 0,
    privacy_intent_version INTEGER NOT NULL DEFAULT 0,
    recipient_id TEXT,
    recipient_message TEXT,
    note TEXT,
    error_code TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX phone_save_queue_status_idx ON phone_save_queue(status, next_attempt_at);
  CREATE INDEX phone_save_queue_user_id_idx ON phone_save_queue(user_id);
  CREATE UNIQUE INDEX phone_save_queue_request_idx ON phone_save_queue(user_id, request_id);
  CREATE TABLE keep_jobs (
      platform TEXT NOT NULL,
      post_id TEXT NOT NULL,
      status TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_attempt_at TEXT,
      last_error TEXT,
      bytes INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      accepted_at TEXT,
      progress INTEGER,
      PRIMARY KEY (platform, post_id)
    );
    CREATE INDEX keep_jobs_status_idx ON keep_jobs(status, next_attempt_at);
    CREATE TABLE kept_files (
      platform TEXT NOT NULL,
      post_id TEXT NOT NULL,
      slot TEXT NOT NULL,
      path TEXT NOT NULL,
      mime TEXT NOT NULL,
      bytes INTEGER NOT NULL,
      width INTEGER,
      height INTEGER,
      duration_ms INTEGER,
      created_at TEXT NOT NULL,
      PRIMARY KEY (platform, post_id, slot)
    );

${SAVE_VISIBILITY_DDL}
${BOARD_FEATURES_DDL}
${DIRECT_SEND_DDL}
${CHANNEL_VISUAL_DDL}
${ADMIN_COUNTS_DDL}
${POST_REACTIONS_DDL}
${POST_WATCH_COUNTS_DDL}
`

export interface TestDbInstance {
  db: ReturnType<typeof drizzle<typeof schema>>
  sqlite: Database.Database
  close: () => void
}

/**
 * Creates a test database with the full schema.
 */
export function createTestDb(): TestDbInstance {
  const sqlite = new Database(':memory:')
  sqlite.pragma('foreign_keys = ON')
  sqlite.exec(FULL_SCHEMA_SQL)
  sqlite.exec(UNDERSTANDING_DDL)
  sqlite.exec(QUERY_INDEX_DDL)

  const db = drizzle(sqlite, { schema })

  return {
    db,
    sqlite,
    close: () => sqlite.close(),
  }
}

/**
 * Test user IDs
 */
export const USER_A = 'user-a-123'
export const USER_B = 'user-b-456'

/**
 * Create a test bookmark with required fields
 */
export function createTestBookmark(
  userId: string,
  id: string,
  overrides: Partial<schema.NewBookmark> = {},
): schema.NewBookmark {
  return {
    id,
    userId,
    author: 'testauthor',
    authorName: 'Test Author',
    text: `Test content for ${id}`,
    tweetUrl: `https://twitter.com/testauthor/status/${id}`,
    processedAt: new Date().toISOString(),
    category: 'tweet',
    ...overrides,
  }
}
