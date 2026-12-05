import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function enqueueWebhook(trigger: string, action: string, event: string, condition = '', requesterOnly = false) {
  // Triggers run inside the design write, so a rollback cannot enqueue an event.
  const time = "CAST(unixepoch('subsec') * 1000 AS INTEGER)"
  const subscriptions = `canvas_id = NEW.canvas_id AND enabled = 1 ${requesterOnly ? 'AND account_id = NEW.requester_id' : ''}
    AND EXISTS (SELECT 1 FROM json_each(events) WHERE value = '${event}')`
  const full = `(SELECT count(*) FROM webhook_deliveries WHERE subscription_id = webhook_subscriptions.id AND state = 'queued') >= 64`
  return `CREATE TRIGGER ${trigger} AFTER ${action} ${condition}
  BEGIN
    UPDATE webhook_subscriptions SET dropped = dropped + 1 WHERE ${subscriptions} AND ${full};
    INSERT INTO webhook_deliveries (id, event_id, subscription_id, event, resource_id, occurred_at, available_at)
    SELECT lower(hex(randomblob(16))), lower(hex(randomblob(16))), id, '${event}', CAST(NEW.id AS TEXT), ${time}, ${time}
    FROM webhook_subscriptions WHERE ${subscriptions} AND NOT ${full};
  END;`
}

const nativeTaskMonitorSchema = `CREATE TABLE IF NOT EXISTS native_task_monitors (
    session_digest TEXT NOT NULL REFERENCES native_sessions(token_digest) ON DELETE CASCADE,
    task_id TEXT NOT NULL REFERENCES design_tasks(id) ON DELETE CASCADE,
    terminal_state TEXT CHECK(terminal_state IN ('completed', 'failed', 'stopped')),
    terminal_at INTEGER,
    PRIMARY KEY(session_digest, task_id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS native_task_monitors_task ON native_task_monitors(task_id);
  CREATE TRIGGER IF NOT EXISTS native_task_monitor_terminal AFTER UPDATE OF state ON design_tasks
  WHEN OLD.state IN ('queued', 'running') AND NEW.state IN ('completed', 'failed', 'stopped')
  BEGIN
    UPDATE native_task_monitors SET terminal_state = NEW.state, terminal_at = NEW.updated_at
    WHERE task_id = NEW.id AND terminal_state IS NULL;
  END;`

const migrations = [
  `CREATE TABLE instance_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE accounts (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    salt TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE sessions (
    token_digest TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_expiry ON sessions(expires_at);
  CREATE TABLE canvases (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    title TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX canvases_owner ON canvases(owner_id, updated_at DESC, id);
  CREATE TABLE pages (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    position INTEGER NOT NULL CHECK(position >= 0),
    UNIQUE(canvas_id, position)
  ) STRICT;`,
  `ALTER TABLE accounts ADD COLUMN email_verified_at INTEGER;
  CREATE TABLE pending_email_verification (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    return_path TEXT NOT NULL,
    token_digest TEXT UNIQUE,
    issued_at INTEGER
  ) STRICT;`,
  `CREATE TABLE canvas_members (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('view', 'comment', 'edit')),
    PRIMARY KEY (canvas_id, account_id)
  ) STRICT;
  CREATE INDEX canvas_members_account ON canvas_members(account_id, canvas_id);`,
  `CREATE TABLE canvas_share_links (
    canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
    token_digest TEXT NOT NULL UNIQUE,
    role TEXT NOT NULL CHECK(role IN ('view', 'comment', 'edit'))
  ) STRICT;`,
  `CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    name TEXT NOT NULL,
    allow_links INTEGER NOT NULL DEFAULT 1 CHECK(allow_links IN (0, 1)),
    library_publishers TEXT NOT NULL DEFAULT 'managers' CHECK(library_publishers IN ('managers', 'members'))
  ) STRICT;
  CREATE INDEX workspaces_owner ON workspaces(owner_id);
  CREATE TABLE workspace_members (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
    PRIMARY KEY (workspace_id, account_id)
  ) STRICT;
  CREATE INDEX workspace_members_account ON workspace_members(account_id, workspace_id);
  CREATE TABLE workspace_invitations (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'member')),
    PRIMARY KEY (workspace_id, email)
  ) STRICT;
  CREATE INDEX workspace_invitations_email ON workspace_invitations(email);
  ALTER TABLE canvases ADD COLUMN workspace_id TEXT REFERENCES workspaces(id) ON DELETE SET NULL;
  CREATE INDEX canvases_workspace ON canvases(workspace_id, updated_at DESC, id);`,
  `CREATE TABLE password_resets (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    token_digest TEXT NOT NULL UNIQUE,
    issued_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX sessions_account ON sessions(account_id);`,
  `CREATE TABLE oidc_flows (
    state_digest TEXT PRIMARY KEY,
    binding TEXT NOT NULL,
    verifier TEXT NOT NULL,
    nonce TEXT NOT NULL,
    next TEXT NOT NULL,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    session_digest TEXT,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE oidc_identities (
    issuer TEXT NOT NULL,
    subject TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    PRIMARY KEY (issuer, subject)
  ) STRICT;`,
  `ALTER TABLE accounts ADD COLUMN avatar BLOB;
  CREATE TABLE pending_email_changes (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    new_email TEXT NOT NULL,
    token_digest TEXT NOT NULL UNIQUE,
    issued_at INTEGER NOT NULL
  ) STRICT;`,
  `CREATE TABLE canvas_comments (
    id INTEGER PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    author_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    body TEXT NOT NULL
  ) STRICT;
  CREATE INDEX canvas_comments_canvas ON canvas_comments(canvas_id, id DESC);`,
  `CREATE TABLE gallery_listings (
    canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
    published_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX gallery_listings_date ON gallery_listings(published_at DESC, canvas_id);`,
  `CREATE TABLE native_challenges (
    proof_digest TEXT PRIMARY KEY,
    code_digest TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    last_polled_at INTEGER
  ) STRICT;
  CREATE INDEX native_challenges_account ON native_challenges(account_id);
  CREATE TABLE native_sessions (
    token_digest TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX native_sessions_account ON native_sessions(account_id);
  CREATE INDEX native_sessions_expiry ON native_sessions(expires_at);`,
  `CREATE TABLE discovery_preferences (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    sort TEXT NOT NULL CHECK(sort IN ('recent', 'title')),
    layout TEXT NOT NULL CHECK(layout IN ('grid', 'list'))
  ) STRICT;`,
  `ALTER TABLE canvases ADD COLUMN pages_revision INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE pages ADD COLUMN background TEXT;
  INSERT INTO pages (id, canvas_id, title, position)
  SELECT lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' ||
    substr(hex(randomblob(2)), 2) || '-8' || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6))),
    c.id, 'Page 1', 0 FROM canvases AS c WHERE NOT EXISTS (SELECT 1 FROM pages WHERE canvas_id = c.id);`,
  `CREATE UNIQUE INDEX pages_canvas_identity ON pages(canvas_id, id);
  CREATE TABLE frames (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    title TEXT NOT NULL,
    x REAL NOT NULL,
    y REAL NOT NULL,
    width REAL NOT NULL CHECK(width > 0),
    height REAL NOT NULL CHECK(height > 0),
    rotation REAL NOT NULL,
    fill TEXT NOT NULL,
    source TEXT NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0 CHECK(hidden IN (0, 1)),
    locked INTEGER NOT NULL DEFAULT 0 CHECK(locked IN (0, 1)),
    locked_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (canvas_id, page_id) REFERENCES pages(canvas_id, id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX frames_page ON frames(canvas_id, page_id);`,
  `ALTER TABLE frames ADD COLUMN approval TEXT NOT NULL DEFAULT 'draft' CHECK(approval IN ('draft', 'approved', 'needs-review'));
  ALTER TABLE frames ADD COLUMN approved_revision INTEGER;
  ALTER TABLE frames ADD COLUMN approved_by TEXT REFERENCES accounts(id) ON DELETE SET NULL;
  CREATE TABLE frame_versions (
    frame_id TEXT NOT NULL REFERENCES frames(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    author_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    timestamp INTEGER NOT NULL,
    operation TEXT NOT NULL,
    source TEXT NOT NULL,
    width REAL NOT NULL,
    height REAL NOT NULL,
    rotation REAL NOT NULL,
    fill TEXT NOT NULL,
    PRIMARY KEY (frame_id, revision)
  ) STRICT;
  INSERT INTO frame_versions (frame_id, revision, timestamp, operation, source, width, height, rotation, fill)
    SELECT id, revision, 0, 'existing', source, width, height, rotation, fill FROM frames;`,
  `ALTER TABLE frame_versions ADD COLUMN title TEXT;
  ALTER TABLE frame_versions ADD COLUMN x REAL;
  ALTER TABLE frame_versions ADD COLUMN y REAL;
  UPDATE frame_versions SET (title, x, y) = (
    SELECT title, x, y FROM frames WHERE id = frame_versions.frame_id AND revision = frame_versions.revision
  ) WHERE EXISTS (SELECT 1 FROM frames WHERE id = frame_versions.frame_id AND revision = frame_versions.revision);`,
  `CREATE TABLE page_guides (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    axis TEXT NOT NULL CHECK(axis IN ('x', 'y')),
    position REAL NOT NULL,
    created_by TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    created_revision INTEGER,
    FOREIGN KEY (canvas_id, page_id) REFERENCES pages(canvas_id, id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX page_guides_page ON page_guides(canvas_id, page_id, axis);`,
  `ALTER TABLE frames ADD COLUMN layer_document TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE frame_versions ADD COLUMN layer_document TEXT NOT NULL DEFAULT '[]';`,
  `ALTER TABLE pages ADD COLUMN layer_document TEXT NOT NULL DEFAULT '[]';
  CREATE TABLE page_layer_changes (
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    author_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    operation TEXT NOT NULL CHECK(operation IN ('edit','undo','redo')),
    before_document TEXT NOT NULL,
    PRIMARY KEY(page_id, revision)
  ) STRICT;`,
  `CREATE TABLE page_edits (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    author_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
    category TEXT NOT NULL CHECK(category IN ('page', 'layer', 'guide')),
    page_id TEXT,
    target TEXT NOT NULL,
    action TEXT NOT NULL CHECK(action IN ('edit', 'undo', 'redo')),
    before_value TEXT NOT NULL,
    after_value TEXT NOT NULL,
    PRIMARY KEY(canvas_id, revision)
  ) STRICT;
  CREATE INDEX page_edits_actor ON page_edits(canvas_id, author_id, category, revision DESC);
  CREATE INDEX page_edits_target ON page_edits(canvas_id, target, revision DESC);
  INSERT INTO page_edits
    SELECT p.canvas_id, e.revision, e.author_id, 'layer', e.page_id, 'layers:' || e.page_id,
      e.operation, json_quote(e.before_document), json_quote(p.layer_document)
    FROM page_layer_changes e JOIN pages p ON p.id = e.page_id;
  INSERT OR IGNORE INTO page_edits
    SELECT g.canvas_id, g.created_revision, g.created_by, 'guide', g.page_id, 'guide:' || g.id,
      'edit', 'null', json_object('id', g.id, 'axis', g.axis, 'position', g.position,
        'created_by', g.created_by, 'created_revision', g.created_revision)
    FROM page_guides g JOIN canvases c ON c.id = g.canvas_id AND c.pages_revision = g.created_revision;
  DROP TABLE page_layer_changes;
  ALTER TABLE frame_versions ADD COLUMN page_id TEXT;
  UPDATE frame_versions SET page_id = (SELECT page_id FROM frames WHERE frames.id = frame_versions.frame_id)
    WHERE revision = (SELECT revision FROM frames WHERE frames.id = frame_versions.frame_id);`,
  `ALTER TABLE pages ADD COLUMN archived INTEGER NOT NULL DEFAULT 0 CHECK(archived IN (0, 1));`,
  `CREATE TABLE canvas_save_receipts (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    author_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    response_json TEXT NOT NULL,
    committed_at INTEGER NOT NULL,
    PRIMARY KEY(canvas_id, author_id, request_id)
  ) STRICT;
  CREATE INDEX canvas_save_receipts_recency ON canvas_save_receipts(canvas_id, committed_at DESC);`,
  `CREATE TABLE frame_streams (
    frame_id TEXT PRIMARY KEY REFERENCES frames(id) ON DELETE CASCADE,
    id TEXT NOT NULL UNIQUE,
    author_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    source TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;`,
  `ALTER TABLE canvases ADD COLUMN comments_revision INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE canvas_comments ADD COLUMN parent_id INTEGER REFERENCES canvas_comments(id) ON DELETE CASCADE;
  ALTER TABLE canvas_comments ADD COLUMN page_id TEXT;
  ALTER TABLE canvas_comments ADD COLUMN frame_id TEXT;
  ALTER TABLE canvas_comments ADD COLUMN layer_id TEXT;
  ALTER TABLE canvas_comments ADD COLUMN mention_id TEXT REFERENCES accounts(id) ON DELETE SET NULL;
  ALTER TABLE canvas_comments ADD COLUMN resolved INTEGER NOT NULL DEFAULT 0 CHECK(resolved IN (0, 1));
  ALTER TABLE canvas_comments ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX canvas_comments_thread ON canvas_comments(parent_id, id);`,
  `CREATE TABLE canvas_prototypes (
    canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    starts TEXT NOT NULL,
    hotspots TEXT NOT NULL
  ) STRICT;`,
  `ALTER TABLE accounts ADD COLUMN comment_digest INTEGER NOT NULL DEFAULT 0 CHECK(comment_digest IN (0, 1));
  CREATE TABLE comment_notifications (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    comment_id INTEGER NOT NULL REFERENCES canvas_comments(id) ON DELETE CASCADE,
    due_at INTEGER NOT NULL,
    PRIMARY KEY(canvas_id, account_id, comment_id)
  ) STRICT;
  CREATE INDEX comment_notifications_due ON comment_notifications(due_at);`,
  `ALTER TABLE frame_streams ADD COLUMN offsets TEXT NOT NULL DEFAULT '[]';
  ALTER TABLE frame_versions ADD COLUMN stream_offsets TEXT NOT NULL DEFAULT '[]';`,
  `ALTER TABLE canvas_comments ADD COLUMN anchor_x REAL;
  ALTER TABLE canvas_comments ADD COLUMN anchor_y REAL;`,
  `ALTER TABLE gallery_listings ADD COLUMN include_content INTEGER NOT NULL DEFAULT 0 CHECK(include_content IN (0, 1));
  ALTER TABLE accounts ADD COLUMN theme TEXT NOT NULL DEFAULT 'system';
  ALTER TABLE accounts ADD COLUMN locale TEXT NOT NULL DEFAULT 'en';
  ALTER TABLE accounts ADD COLUMN welcome_seen INTEGER NOT NULL DEFAULT 0 CHECK(welcome_seen IN (0, 1));
  ALTER TABLE accounts ADD COLUMN starter_canvas_id TEXT REFERENCES canvases(id) ON DELETE SET NULL;
  CREATE TABLE product_feedback (
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    category TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(account_id, request_id)
  ) STRICT;`,
  `CREATE TABLE canvas_design_system (
    canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    document TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE canvas_components (
    canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    document TEXT NOT NULL
  ) STRICT;`,
  `CREATE TABLE workspace_library_releases (
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    source_canvas_id TEXT NOT NULL,
    version INTEGER NOT NULL,
    title TEXT NOT NULL,
    components TEXT NOT NULL,
    active INTEGER NOT NULL CHECK(active IN (0, 1)),
    PRIMARY KEY(workspace_id, source_canvas_id, version)
  ) STRICT;`,
  `CREATE TABLE canvas_media (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('font', 'image')),
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    bytes BLOB NOT NULL,
    checksum TEXT NOT NULL,
    UNIQUE(canvas_id, kind, checksum)
  ) STRICT;
  ALTER TABLE frames ADD COLUMN media_document TEXT NOT NULL DEFAULT '{}';
  ALTER TABLE frame_versions ADD COLUMN media_document TEXT NOT NULL DEFAULT '{}';`,
  `CREATE TABLE canvas_design_memory (
    canvas_id TEXT PRIMARY KEY REFERENCES canvases(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    document TEXT NOT NULL
  ) STRICT;
  CREATE TABLE design_memory_changes (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    actor TEXT,
    action TEXT NOT NULL,
    at INTEGER NOT NULL,
    title TEXT NOT NULL,
    guide TEXT NOT NULL,
    PRIMARY KEY(canvas_id, revision)
  ) STRICT;`,
  `CREATE TABLE canvas_media_tickets (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('font', 'image')),
    size INTEGER NOT NULL CHECK(size > 0),
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX canvas_media_tickets_expiry ON canvas_media_tickets(expires_at);
  CREATE INDEX canvas_media_tickets_account ON canvas_media_tickets(account_id);`,
  `CREATE TABLE agent_grants (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('view', 'edit')),
    token_digest TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX agent_grants_account ON agent_grants(account_id);
  ALTER TABLE frame_versions ADD COLUMN agent_grant_id TEXT;
  ALTER TABLE frame_versions ADD COLUMN agent_label TEXT;`,
  `CREATE TABLE agent_oauth_requests (
    id TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    state TEXT NOT NULL,
    challenge TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('view', 'edit')),
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE agent_oauth_codes (
    digest TEXT PRIMARY KEY,
    client_id TEXT NOT NULL,
    redirect_uri TEXT NOT NULL,
    challenge TEXT NOT NULL,
    scope TEXT NOT NULL CHECK(scope IN ('view', 'edit')),
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE agent_oauth_refresh (
    grant_id TEXT PRIMARY KEY REFERENCES agent_grants(id) ON DELETE CASCADE,
    digest TEXT NOT NULL UNIQUE,
    client_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE agent_oauth_used_refresh (
    digest TEXT PRIMARY KEY,
    grant_id TEXT NOT NULL REFERENCES agent_oauth_refresh(grant_id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX agent_oauth_used_refresh_grant ON agent_oauth_used_refresh(grant_id);`,
  `ALTER TABLE agent_grants ADD COLUMN allow_tasks INTEGER NOT NULL DEFAULT 0 CHECK(allow_tasks IN (0, 1));
  CREATE TABLE design_tasks (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    page_id TEXT NOT NULL,
    requester_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    brief TEXT NOT NULL,
    drafts INTEGER NOT NULL CHECK(drafts BETWEEN 1 AND 3),
    state TEXT NOT NULL CHECK(state IN ('queued', 'running', 'completed', 'failed', 'stopped')),
    attempt INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    lease_agent TEXT,
    lease TEXT,
    lease_until INTEGER,
    output TEXT,
    failure TEXT
  ) STRICT;
  CREATE INDEX design_tasks_requester ON design_tasks(requester_id, canvas_id, created_at);
  CREATE INDEX design_tasks_state ON design_tasks(state, lease_until);`,
  `ALTER TABLE design_tasks ADD COLUMN attachments TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(attachments));`,
  `ALTER TABLE design_tasks ADD COLUMN specialist TEXT NOT NULL DEFAULT 'general'
    CHECK(specialist IN ('general', 'ux', 'copy', 'brand', 'accessibility'));
  ALTER TABLE design_tasks ADD COLUMN include_guidance INTEGER NOT NULL DEFAULT 0 CHECK(include_guidance IN (0, 1));`,
  `CREATE TABLE frame_image_links (
    frame_id TEXT PRIMARY KEY REFERENCES frames(id) ON DELETE CASCADE,
    token_digest TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL
  ) STRICT;`,
  `ALTER TABLE canvas_media ADD COLUMN mime TEXT NOT NULL DEFAULT 'image/png'
    CHECK(mime IN ('image/png', 'image/svg+xml', 'font/woff2'));
  UPDATE canvas_media SET mime = 'font/woff2' WHERE kind = 'font';`,
  `ALTER TABLE design_tasks ADD COLUMN share_progress INTEGER NOT NULL DEFAULT 0 CHECK(share_progress IN (0, 1));
  CREATE TABLE design_task_checkpoints (
    task_id TEXT NOT NULL REFERENCES design_tasks(id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL,
    slot INTEGER NOT NULL CHECK(slot BETWEEN 1 AND 3),
    sequence INTEGER NOT NULL CHECK(sequence BETWEEN 1 AND 64),
    design TEXT NOT NULL CHECK(json_valid(design)),
    stage TEXT NOT NULL CHECK(stage IN ('designing', 'refining', 'reviewing')),
    worker_id TEXT NOT NULL,
    worker_label TEXT NOT NULL,
    recovered_frame TEXT,
    PRIMARY KEY (task_id, attempt, slot)
  ) STRICT;
  CREATE TABLE design_task_feedback (
    task_id TEXT NOT NULL REFERENCES design_tasks(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    claimed_attempt INTEGER,
    answer TEXT,
    PRIMARY KEY (task_id, id)
  ) STRICT;`,
  `CREATE TABLE design_skills (
    id TEXT PRIMARY KEY,
    account_id TEXT REFERENCES accounts(id) ON DELETE CASCADE,
    canvas_id TEXT REFERENCES canvases(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    instructions TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    CHECK((account_id IS NULL) <> (canvas_id IS NULL))
  ) STRICT;
  CREATE UNIQUE INDEX design_skills_account_name ON design_skills(account_id, title COLLATE NOCASE);
  CREATE UNIQUE INDEX design_skills_canvas_name ON design_skills(canvas_id, title COLLATE NOCASE);
  ALTER TABLE design_tasks ADD COLUMN context TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(context));
  ALTER TABLE design_tasks ADD COLUMN pipeline_step INTEGER NOT NULL DEFAULT 0 CHECK(pipeline_step BETWEEN 0 AND 3);
  ALTER TABLE design_tasks ADD COLUMN handoffs TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(handoffs));`,
  `CREATE TABLE model_accounts (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    provider TEXT NOT NULL CHECK(provider IN ('openai', 'anthropic')),
    label TEXT NOT NULL,
    revision INTEGER NOT NULL,
    catalog TEXT NOT NULL CHECK(json_valid(catalog)),
    key_id TEXT NOT NULL,
    encrypted BLOB,
    revoked_at INTEGER
  ) STRICT;
  CREATE INDEX model_accounts_owner ON model_accounts(account_id);
  CREATE TABLE model_account_defaults (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL REFERENCES model_accounts(id) ON DELETE CASCADE,
    model TEXT NOT NULL
  ) STRICT;
  ALTER TABLE design_tasks ADD COLUMN model_connection TEXT;
  ALTER TABLE design_tasks ADD COLUMN model_id TEXT;
  ALTER TABLE design_tasks ADD COLUMN model_revision INTEGER;
  CREATE TABLE model_usage (
    task_id TEXT NOT NULL REFERENCES design_tasks(id) ON DELETE CASCADE,
    attempt INTEGER NOT NULL,
    step INTEGER NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    model TEXT NOT NULL,
    input_tokens INTEGER,
    output_tokens INTEGER,
    created_at INTEGER NOT NULL,
    PRIMARY KEY(task_id, attempt, step)
  ) STRICT;
  CREATE INDEX model_usage_owner ON model_usage(account_id, created_at);`,
  `ALTER TABLE agent_grants ADD COLUMN allow_intake INTEGER NOT NULL DEFAULT 0 CHECK(allow_intake IN (0, 1));
  ALTER TABLE design_tasks ADD COLUMN intake TEXT NOT NULL DEFAULT 'manual' CHECK(intake IN ('manual', 'comment', 'integration'));
  ALTER TABLE design_tasks ADD COLUMN source_thread INTEGER;
  CREATE TABLE design_task_receipts (
    requester_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    request_id TEXT NOT NULL,
    signature TEXT NOT NULL,
    task_id TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    PRIMARY KEY(requester_id, canvas_id, request_id)
  ) STRICT;
  CREATE INDEX design_task_receipt_expiry ON design_task_receipts(expires_at);`,
  `CREATE TABLE media_objects (
    id TEXT PRIMARY KEY,
    bytes BLOB NOT NULL
  ) STRICT;
  INSERT INTO media_objects SELECT id, bytes FROM canvas_media;
  CREATE TABLE canvas_media_next (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('font', 'image')),
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    object_id TEXT NOT NULL REFERENCES media_objects(id),
    checksum TEXT NOT NULL,
    mime TEXT NOT NULL DEFAULT 'image/png' CHECK(mime IN ('image/png', 'image/svg+xml', 'font/woff2')),
    UNIQUE(canvas_id, kind, checksum)
  ) STRICT;
  INSERT INTO canvas_media_next SELECT id, canvas_id, name, kind, width, height, id, checksum, mime FROM canvas_media;
  DROP TABLE canvas_media;
  ALTER TABLE canvas_media_next RENAME TO canvas_media;
  CREATE INDEX canvas_media_object ON canvas_media(object_id);
  CREATE TRIGGER canvas_media_release_object AFTER DELETE ON canvas_media
  BEGIN
    DELETE FROM media_objects WHERE id = OLD.object_id
      AND NOT EXISTS (SELECT 1 FROM canvas_media WHERE object_id = OLD.object_id);
  END;`,
  `CREATE TABLE capture_keys (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    digest TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL,
    window_start INTEGER NOT NULL DEFAULT 0,
    requests INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX capture_keys_canvas ON capture_keys(canvas_id);
  CREATE TABLE capture_screens (
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    route TEXT NOT NULL,
    frame_id TEXT REFERENCES frames(id) ON DELETE SET NULL,
    revision INTEGER NOT NULL,
    digest TEXT NOT NULL,
    PRIMARY KEY (page_id, route)
  ) STRICT;
  CREATE INDEX capture_screens_frame ON capture_screens(frame_id);
  CREATE TABLE capture_navigation (
    page_id TEXT PRIMARY KEY REFERENCES pages(id) ON DELETE CASCADE,
    links TEXT NOT NULL CHECK(json_valid(links))
  ) STRICT;`,
  `CREATE TABLE webhook_subscriptions (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    grant_id TEXT REFERENCES agent_grants(id) ON DELETE CASCADE,
    target TEXT NOT NULL,
    events TEXT NOT NULL CHECK(json_valid(events)),
    secret BLOB NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK(enabled IN (0, 1)),
    dropped INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX webhook_subscriptions_canvas ON webhook_subscriptions(canvas_id);
  CREATE INDEX webhook_subscriptions_grant ON webhook_subscriptions(grant_id);
  CREATE TABLE webhook_deliveries (
    id TEXT PRIMARY KEY,
    event_id TEXT NOT NULL,
    subscription_id TEXT NOT NULL REFERENCES webhook_subscriptions(id) ON DELETE CASCADE,
    event TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    occurred_at INTEGER NOT NULL,
    available_at INTEGER NOT NULL,
    attempts INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued', 'delivered', 'failed', 'cancelled')),
    detail TEXT
  ) STRICT;
  CREATE INDEX webhook_deliveries_subscription ON webhook_deliveries(subscription_id, state);
  CREATE INDEX webhook_deliveries_due ON webhook_deliveries(state, available_at);
  ${enqueueWebhook('webhook_comment_added', 'INSERT ON canvas_comments', 'comment.created', 'WHEN NEW.parent_id IS NULL')}
  ${enqueueWebhook('webhook_reply_added', 'INSERT ON canvas_comments', 'comment.replied', 'WHEN NEW.parent_id IS NOT NULL')}
  ${enqueueWebhook('webhook_comment_resolved', 'UPDATE OF resolved ON canvas_comments', 'comment.resolved', 'WHEN OLD.resolved = 0 AND NEW.resolved = 1')}
  ${enqueueWebhook('webhook_frame_added', 'INSERT ON frames', 'frame.created')}
  ${enqueueWebhook('webhook_task_completed', 'UPDATE OF state ON design_tasks', 'task.completed', "WHEN OLD.state <> NEW.state AND NEW.state = 'completed'", true)}
  ${enqueueWebhook('webhook_task_failed', 'UPDATE OF state ON design_tasks', 'task.failed', "WHEN OLD.state <> NEW.state AND NEW.state = 'failed'", true)}`,
  `CREATE TABLE storybook_components (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    source TEXT NOT NULL,
    story TEXT NOT NULL,
    component TEXT NOT NULL,
    revision INTEGER NOT NULL,
    digest TEXT NOT NULL,
    PRIMARY KEY (canvas_id, source, story)
  ) STRICT;`,
  `CREATE TABLE design_automations (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    revision INTEGER NOT NULL DEFAULT 0,
    enabled INTEGER NOT NULL CHECK(enabled IN (0, 1)),
    trigger TEXT NOT NULL CHECK(trigger IN ('manual', 'schedule', 'approval')),
    definition TEXT NOT NULL CHECK(json_valid(definition)),
    last_occurrence TEXT,
    last_checked INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE INDEX design_automations_canvas ON design_automations(canvas_id);
  CREATE INDEX design_automations_due ON design_automations(enabled, last_checked);
  CREATE TABLE automation_runs (
    id TEXT PRIMARY KEY,
    automation TEXT NOT NULL REFERENCES design_automations(id) ON DELETE CASCADE,
    trigger TEXT NOT NULL,
    definition TEXT NOT NULL CHECK(json_valid(definition)),
    approvals TEXT NOT NULL CHECK(json_valid(approvals)),
    state TEXT NOT NULL CHECK(state IN ('queued', 'running', 'completed', 'failed', 'stopped')),
    step INTEGER NOT NULL DEFAULT 0,
    task TEXT,
    output TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(output)),
    handoff TEXT,
    message TEXT,
    started INTEGER NOT NULL,
    next_at INTEGER NOT NULL
  ) STRICT;
  CREATE UNIQUE INDEX automation_active_run ON automation_runs(automation) WHERE state IN ('queued', 'running');
  CREATE INDEX automation_history ON automation_runs(automation, started DESC);
  CREATE INDEX automation_due ON automation_runs(state, next_at);
  CREATE TABLE automation_approvals (
    automation TEXT NOT NULL REFERENCES design_automations(id) ON DELETE CASCADE,
    frame TEXT NOT NULL,
    revision INTEGER NOT NULL,
    PRIMARY KEY (automation, frame, revision),
    FOREIGN KEY (frame, revision) REFERENCES frame_versions(frame_id, revision) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX automation_approval_frame ON automation_approvals(frame, revision);`,
  `CREATE TABLE local_runner_presence (
    grant_id TEXT PRIMARY KEY REFERENCES agent_grants(id) ON DELETE CASCADE,
    seen_at INTEGER NOT NULL
  ) STRICT;`,
  `CREATE TABLE integration_attempts (
    state TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    binding TEXT NOT NULL,
    verifier TEXT NOT NULL,
    expires_at INTEGER NOT NULL,
    claimed INTEGER NOT NULL DEFAULT 0 CHECK(claimed IN (0, 1)),
    UNIQUE(account_id, provider)
  ) STRICT;
  CREATE INDEX integration_attempt_expiry ON integration_attempts(expires_at);
  CREATE TABLE integration_connections (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    provider TEXT NOT NULL,
    remote_id TEXT NOT NULL,
    display_name TEXT NOT NULL,
    workspace TEXT,
    credential BLOB NOT NULL,
    expires_at INTEGER,
    UNIQUE(account_id, provider)
  ) STRICT;`,
  `CREATE TABLE repository_grants (
    id TEXT PRIMARY KEY,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    repository TEXT NOT NULL,
    remote_id INTEGER NOT NULL,
    credential BLOB NOT NULL,
    UNIQUE(canvas_id, account_id, repository)
  ) STRICT;
  CREATE TABLE repository_cards (
    task_id TEXT PRIMARY KEY REFERENCES design_tasks(id) ON DELETE CASCADE,
    grant_id TEXT REFERENCES repository_grants(id) ON DELETE SET NULL,
    repository TEXT NOT NULL,
    commit_sha TEXT NOT NULL,
    path TEXT NOT NULL
  ) STRICT;
  CREATE INDEX repository_cards_grant ON repository_cards(grant_id);`,
  `CREATE TABLE linear_team_access (
    account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL REFERENCES integration_connections(id) ON DELETE CASCADE,
    organization_id TEXT NOT NULL,
    actor_id TEXT NOT NULL,
    team_id TEXT NOT NULL,
    team_name TEXT NOT NULL,
    UNIQUE(organization_id, actor_id)
  ) STRICT;
  CREATE TABLE linear_delegations (
    organization_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    app_user_id TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    connection_id TEXT NOT NULL,
    team_id TEXT NOT NULL,
    canvas_id TEXT REFERENCES canvases(id) ON DELETE SET NULL,
    task_id TEXT REFERENCES design_tasks(id) ON DELETE SET NULL,
    issue_id TEXT NOT NULL,
    issue_url TEXT NOT NULL,
    identifier TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (organization_id, session_id)
  ) STRICT;
  CREATE INDEX linear_delegation_owner ON linear_delegations(account_id, created_at DESC);
  CREATE TABLE linear_activities (
    id TEXT PRIMARY KEY,
    organization_id TEXT NOT NULL,
    session_id TEXT NOT NULL,
    stage TEXT NOT NULL CHECK(stage IN ('queued', 'finished')),
    type TEXT NOT NULL CHECK(type IN ('thought', 'response', 'error')),
    state TEXT NOT NULL DEFAULT 'pending' CHECK(state IN ('pending', 'unconfirmed', 'sent', 'canceled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    UNIQUE(organization_id, session_id, stage),
    FOREIGN KEY (organization_id, session_id) REFERENCES linear_delegations(organization_id, session_id) ON DELETE CASCADE
  ) STRICT;
  CREATE INDEX linear_activity_due ON linear_activities(state, next_at);`,
  `CREATE TABLE canvas_image_descriptions (
    asset_id TEXT PRIMARY KEY REFERENCES canvas_media(id) ON DELETE CASCADE,
    description TEXT NOT NULL
  ) STRICT;
  CREATE TABLE canvas_image_requests (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    requester_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    signature TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('pending', 'available', 'retryable')),
    output TEXT,
    PRIMARY KEY(canvas_id, requester_id, id)
  ) STRICT;
  CREATE INDEX canvas_image_request_time ON canvas_image_requests(canvas_id, created_at);
  CREATE INDEX canvas_image_request_expiry ON canvas_image_requests(created_at);`,
  `CREATE TABLE slack_mentions (
    team TEXT NOT NULL,
    event TEXT NOT NULL,
    binding TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    thread TEXT NOT NULL,
    task TEXT REFERENCES design_tasks(id) ON DELETE SET NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (team, event)
  ) STRICT;
  CREATE TABLE slack_deliveries (
    id TEXT PRIMARY KEY,
    binding TEXT NOT NULL,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    thread TEXT,
    kind TEXT NOT NULL CHECK(kind IN ('queued', 'finished', 'handoff', 'automation')),
    task TEXT REFERENCES design_tasks(id) ON DELETE CASCADE,
    run TEXT REFERENCES automation_runs(id) ON DELETE CASCADE,
    delivery TEXT NOT NULL DEFAULT 'pending' CHECK(delivery IN ('pending', 'sent', 'unconfirmed', 'rejected', 'canceled')),
    attempts INTEGER NOT NULL DEFAULT 0,
    next_at INTEGER NOT NULL,
    UNIQUE(task, kind), UNIQUE(run)
  ) STRICT;
  CREATE INDEX slack_deliveries_due ON slack_deliveries(delivery, next_at);
  CREATE INDEX slack_deliveries_owner ON slack_deliveries(account_id, binding);`,
  nativeTaskMonitorSchema,
  // Version 59 on the provider review branch already has Meta but lacks native monitors.
  `CREATE TABLE IF NOT EXISTS meta_imports (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    id TEXT NOT NULL,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    state TEXT NOT NULL CHECK(state IN ('pending', 'complete', 'failed')),
    started_at INTEGER NOT NULL,
    summary TEXT,
    error TEXT,
    PRIMARY KEY(canvas_id, id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS meta_import_time ON meta_imports(started_at);
  CREATE TABLE IF NOT EXISTS meta_creative_frames (
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    page_id TEXT NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
    ad_account TEXT NOT NULL,
    id TEXT NOT NULL,
    frame_id TEXT NOT NULL REFERENCES frames(id) ON DELETE CASCADE,
    PRIMARY KEY(canvas_id, page_id, ad_account, id)
  ) STRICT;
  CREATE INDEX IF NOT EXISTS meta_creative_frame ON meta_creative_frames(frame_id);
  ${nativeTaskMonitorSchema}`,
  `ALTER TABLE native_challenges ADD COLUMN scope TEXT NOT NULL DEFAULT 'browse' CHECK(scope IN ('browse', 'read', 'edit'));
  ALTER TABLE native_sessions ADD COLUMN scope TEXT NOT NULL DEFAULT 'browse' CHECK(scope IN ('browse', 'read', 'edit'));`,
  `CREATE TABLE workspace_billing (
    workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
    customer TEXT,
    subscription TEXT UNIQUE,
    subscription_item TEXT,
    state TEXT NOT NULL DEFAULT 'self-hosted',
    seats INTEGER NOT NULL DEFAULT 0 CHECK(seats BETWEEN 0 AND 100),
    checkout_key TEXT UNIQUE,
    checkout_seats INTEGER,
    checkout_at INTEGER,
    checkout_session TEXT UNIQUE,
    revision INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE stripe_billing_receipts (
    event_id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    received_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX stripe_billing_receipts_time ON stripe_billing_receipts(received_at);`,
  `CREATE TABLE instance_support (
    session_digest TEXT PRIMARY KEY REFERENCES sessions(token_digest) ON DELETE CASCADE,
    canvas_id TEXT NOT NULL REFERENCES canvases(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  ) STRICT;
  CREATE TABLE instance_audit (
    id TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL,
    created_at INTEGER NOT NULL
  ) STRICT;
  CREATE INDEX instance_audit_recent ON instance_audit(created_at DESC, id);`,
  `ALTER TABLE oidc_identities ADD COLUMN last_signin_at INTEGER;
  CREATE TABLE instance_settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    password_signup INTEGER NOT NULL CHECK(password_signup IN (0, 1)),
    automatic_oidc INTEGER NOT NULL CHECK(automatic_oidc IN (0, 1)),
    default_workspace TEXT REFERENCES workspaces(id) ON DELETE SET NULL
  ) STRICT;`,
]

export function writeTransaction<T>(database: DatabaseSync, work: () => T) {
  const nested = database.isTransaction
  database.exec(nested ? 'SAVEPOINT design_write' : 'BEGIN IMMEDIATE')
  try {
    const result = work()
    database.exec(nested ? 'RELEASE design_write' : 'COMMIT')
    return result
  } catch (failure) {
    database.exec(nested ? 'ROLLBACK TO design_write; RELEASE design_write' : 'ROLLBACK')
    throw failure
  }
}

export function openDatabase(path: string) {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const database = new DatabaseSync(path, { enableForeignKeyConstraints: true })
  try {
    database.exec('PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;')
    database.exec('BEGIN IMMEDIATE')
    const version = Number(database.prepare('PRAGMA user_version').get()?.user_version)
    if (!Number.isInteger(version) || version < 0 || version > migrations.length) {
      throw new Error('Unsupported database schema version')
    }
    for (const [index, migration] of migrations.entries()) {
      if (index >= version) {
        database.exec(migration)
        database.exec(`PRAGMA user_version = ${index + 1}`)
      }
    }
    database.exec('COMMIT')
    return database
  } catch (error) {
    // Closing releases locks and rolls back any open transaction.
    database.close()
    throw error
  }
}

export function verifyWritable(database: DatabaseSync) {
  database.exec('BEGIN IMMEDIATE')
  try {
    database.prepare('INSERT OR REPLACE INTO instance_metadata VALUES (?, ?)').run('readiness', 'ok')
  } finally {
    database.exec('ROLLBACK')
  }
}
