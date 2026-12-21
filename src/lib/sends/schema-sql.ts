/**
 * Tables for "Send straight to your people" and "Tell me when it's live"
 * (docs/specs/friends-feed.md). Shared by `migrate.ts` and the test DDL, so
 * both stay the same. Every statement is idempotent. All three are
 * user-linked: account guards cover each user column, and account delete /
 * clear remove the rows.
 */
export const BOARD_FEATURES_DDL = `
  CREATE TABLE IF NOT EXISTS post_sends (
    from_user_id TEXT NOT NULL,
    to_user_id TEXT NOT NULL,
    platform TEXT NOT NULL,
    post_id TEXT NOT NULL,
    note TEXT,
    direct INTEGER NOT NULL DEFAULT 0,
    welcome_position INTEGER,
    created_at TEXT NOT NULL,
    seen_at TEXT,
    PRIMARY KEY (from_user_id, to_user_id, platform, post_id)
  );
  CREATE INDEX IF NOT EXISTS post_sends_inbox_idx ON post_sends(to_user_id, seen_at, created_at DESC);
  CREATE TABLE IF NOT EXISTS moment_alert_subs (
    user_id TEXT NOT NULL,
    forming_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (user_id, forming_id)
  );
  CREATE INDEX IF NOT EXISTS moment_alert_subs_forming_idx ON moment_alert_subs(forming_id);
  CREATE TABLE IF NOT EXISTS moment_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    slug TEXT NOT NULL,
    title TEXT NOT NULL,
    created_at TEXT NOT NULL,
    seen_at TEXT
  );
  CREATE INDEX IF NOT EXISTS moment_alerts_user_idx ON moment_alerts(user_id, created_at);
`

// Install only after upgrading older post_sends tables. Re-saving a post
// later must never resurrect a grant issued for the deleted copy.
export const DIRECT_SEND_DDL = `
  -- A removal can concern a seen delivery, absent from the unread list.
  -- A recipient-only counter survives reconnects and author deletions.
  CREATE TRIGGER IF NOT EXISTS invalidate_removed_delivery AFTER DELETE ON post_sends
  WHEN OLD.direct = 1 OR OLD.welcome_position IS NOT NULL
  BEGIN
    UPDATE users SET inbox_version = inbox_version + 1 WHERE id = OLD.to_user_id;
  END;
  CREATE TRIGGER IF NOT EXISTS revoke_deleted_sends AFTER DELETE ON bookmarks
  BEGIN
    DELETE FROM post_sends WHERE from_user_id = OLD.user_id AND platform = OLD.platform
      AND post_id = OLD.id AND (direct = 1 OR welcome_position IS NOT NULL);
  END;
  CREATE TRIGGER IF NOT EXISTS revoke_changed_sends AFTER UPDATE OF source, user_id, platform, id ON bookmarks
  WHEN NEW.source = 'quoted' OR NEW.user_id IS NOT OLD.user_id OR NEW.id IS NOT OLD.id OR NEW.platform IS NOT OLD.platform
  BEGIN
    DELETE FROM post_sends WHERE from_user_id = OLD.user_id AND platform = OLD.platform
      AND post_id = OLD.id AND (direct = 1 OR welcome_position IS NOT NULL);
  END;
  CREATE TRIGGER IF NOT EXISTS withdraw_welcome AFTER UPDATE OF is_private ON bookmarks
  WHEN NEW.is_private = 1 AND OLD.is_private = 0
  BEGIN
    DELETE FROM post_sends WHERE from_user_id=OLD.user_id AND platform=OLD.platform
      AND post_id=OLD.id AND welcome_position IS NOT NULL;
  END;
  CREATE TRIGGER IF NOT EXISTS forget_queued_recipient AFTER DELETE ON users
  BEGIN
    UPDATE phone_save_queue SET recipient_id = NULL, recipient_message = NULL, private_choice = 1, is_private = 1,
      status = CASE WHEN status IN ('waiting','working') THEN 'failed' ELSE status END,
      error_code = 'cancelled', error = 'This share was cancelled.'
      WHERE recipient_id = OLD.id;
  END;
`
