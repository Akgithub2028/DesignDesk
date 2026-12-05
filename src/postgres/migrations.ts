import { createHash } from 'node:crypto'
import type { Sql } from 'postgres'

const migrations = [
  {
    name: 'identity-workspaces-and-canvas-foundation',
    sql: `
      CREATE TABLE designdesk.accounts (
        id uuid PRIMARY KEY,
        email text NOT NULL UNIQUE,
        name text NOT NULL,
        salt text NOT NULL,
        password_hash text NOT NULL,
        created_at bigint NOT NULL,
        email_verified_at bigint
      );

      CREATE TABLE designdesk.sessions (
        token_digest text PRIMARY KEY,
        account_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        expires_at bigint NOT NULL
      );
      CREATE INDEX sessions_account ON designdesk.sessions(account_id);
      CREATE INDEX sessions_expiry ON designdesk.sessions(expires_at);

      CREATE TABLE designdesk.pending_email_verification (
        account_id uuid PRIMARY KEY REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        return_path text NOT NULL,
        token_digest text UNIQUE,
        issued_at bigint
      );

      CREATE TABLE designdesk.password_resets (
        account_id uuid PRIMARY KEY REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        token_digest text NOT NULL UNIQUE,
        issued_at bigint NOT NULL
      );

      CREATE TABLE designdesk.workspaces (
        id uuid PRIMARY KEY,
        owner_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE RESTRICT,
        name text NOT NULL,
        allow_links boolean NOT NULL DEFAULT true,
        library_publishers text NOT NULL DEFAULT 'managers' CHECK (library_publishers IN ('managers', 'members'))
      );
      CREATE INDEX workspaces_owner ON designdesk.workspaces(owner_id);

      CREATE TABLE designdesk.workspace_members (
        workspace_id uuid NOT NULL REFERENCES designdesk.workspaces(id) ON DELETE CASCADE,
        account_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        role text NOT NULL CHECK (role IN ('admin', 'member')),
        PRIMARY KEY (workspace_id, account_id)
      );
      CREATE INDEX workspace_members_account ON designdesk.workspace_members(account_id, workspace_id);

      CREATE TABLE designdesk.workspace_invitations (
        workspace_id uuid NOT NULL REFERENCES designdesk.workspaces(id) ON DELETE CASCADE,
        email text NOT NULL,
        role text NOT NULL CHECK (role IN ('admin', 'member')),
        PRIMARY KEY (workspace_id, email)
      );
      CREATE INDEX workspace_invitations_email ON designdesk.workspace_invitations(email);

      CREATE TABLE designdesk.canvases (
        id uuid PRIMARY KEY,
        owner_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE RESTRICT,
        workspace_id uuid REFERENCES designdesk.workspaces(id) ON DELETE SET NULL,
        title text NOT NULL,
        updated_at bigint NOT NULL,
        pages_revision integer NOT NULL DEFAULT 0,
        comments_revision integer NOT NULL DEFAULT 0
      );
      CREATE INDEX canvases_owner ON designdesk.canvases(owner_id, updated_at DESC, id);
      CREATE INDEX canvases_workspace ON designdesk.canvases(workspace_id, updated_at DESC, id);

      CREATE TABLE designdesk.canvas_members (
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        account_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        role text NOT NULL CHECK (role IN ('view', 'comment', 'edit')),
        PRIMARY KEY (canvas_id, account_id)
      );
      CREATE INDEX canvas_members_account ON designdesk.canvas_members(account_id, canvas_id);

      CREATE TABLE designdesk.pages (
        id uuid PRIMARY KEY,
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        title text NOT NULL,
        position integer NOT NULL CHECK (position >= 0),
        background text,
        layer_document jsonb NOT NULL DEFAULT '[]',
        archived boolean NOT NULL DEFAULT false,
        UNIQUE (canvas_id, id),
        UNIQUE (canvas_id, position)
      );

      CREATE TABLE designdesk.frames (
        id uuid PRIMARY KEY,
        canvas_id uuid NOT NULL,
        page_id uuid NOT NULL,
        title text NOT NULL,
        x double precision NOT NULL,
        y double precision NOT NULL,
        width double precision NOT NULL CHECK (width > 0 AND width < 'Infinity'),
        height double precision NOT NULL CHECK (height > 0 AND height < 'Infinity'),
        rotation double precision NOT NULL,
        fill text NOT NULL,
        source text NOT NULL,
        hidden boolean NOT NULL DEFAULT false,
        locked boolean NOT NULL DEFAULT false,
        locked_by uuid REFERENCES designdesk.accounts(id) ON DELETE SET NULL,
        revision integer NOT NULL DEFAULT 0,
        approval text NOT NULL DEFAULT 'draft' CHECK (approval IN ('draft', 'approved', 'needs-review')),
        approved_revision integer,
        approved_by uuid REFERENCES designdesk.accounts(id) ON DELETE SET NULL,
        layer_document jsonb NOT NULL DEFAULT '[]',
        media_document jsonb NOT NULL DEFAULT '{}',
        FOREIGN KEY (canvas_id, page_id) REFERENCES designdesk.pages(canvas_id, id) ON DELETE CASCADE
      );
      CREATE INDEX frames_page ON designdesk.frames(canvas_id, page_id);
    `,
  },
  {
    name: 'pilot-signup-invitations',
    sql: `
      CREATE TABLE designdesk.signup_invitations (
        email text PRIMARY KEY,
        token_digest text NOT NULL UNIQUE,
        expires_at bigint NOT NULL
      );
      CREATE INDEX signup_invitations_expiry ON designdesk.signup_invitations(expires_at);
    `,
  },
  {
    name: 'editor-revision-history',
    sql: `
      CREATE TABLE designdesk.frame_versions (
        frame_id uuid NOT NULL REFERENCES designdesk.frames(id) ON DELETE CASCADE,
        revision integer NOT NULL,
        author_id uuid REFERENCES designdesk.accounts(id) ON DELETE SET NULL,
        timestamp bigint NOT NULL,
        operation text NOT NULL,
        snapshot jsonb NOT NULL,
        PRIMARY KEY (frame_id, revision)
      );
      ALTER TABLE designdesk.frames ADD COLUMN created_order bigint GENERATED ALWAYS AS IDENTITY;
      CREATE TABLE designdesk.page_versions (
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        revision integer NOT NULL,
        author_id uuid REFERENCES designdesk.accounts(id) ON DELETE SET NULL,
        action text NOT NULL,
        before_state jsonb NOT NULL,
        after_state jsonb NOT NULL,
        PRIMARY KEY (canvas_id, revision)
      );
    `,
  },
  {
    name: 'durable-canvas-media',
    sql: `
      UPDATE designdesk.pages SET layer_document = (layer_document #>> '{}')::jsonb
        WHERE jsonb_typeof(layer_document) = 'string';
      UPDATE designdesk.frames SET layer_document = (layer_document #>> '{}')::jsonb
        WHERE jsonb_typeof(layer_document) = 'string';
      UPDATE designdesk.frames SET media_document = (media_document #>> '{}')::jsonb
        WHERE jsonb_typeof(media_document) = 'string';
      UPDATE designdesk.frame_versions SET snapshot = jsonb_set(snapshot, '{layer_document}',
        to_jsonb((snapshot->>'layer_document')::jsonb #>> '{}'))
        WHERE jsonb_typeof((snapshot->>'layer_document')::jsonb) = 'string';
      UPDATE designdesk.frame_versions SET snapshot = jsonb_set(snapshot, '{media_document}',
        to_jsonb((snapshot->>'media_document')::jsonb #>> '{}'))
        WHERE jsonb_typeof((snapshot->>'media_document')::jsonb) = 'string';
      CREATE TABLE designdesk.canvas_media (
        id uuid PRIMARY KEY,
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        name text NOT NULL,
        kind text NOT NULL CHECK (kind IN ('font', 'image')),
        mime text NOT NULL CHECK (mime IN ('font/woff2', 'image/png', 'image/svg+xml')),
        width integer NOT NULL,
        height integer NOT NULL,
        bytes bytea NOT NULL CHECK (octet_length(bytes) BETWEEN 1 AND 5242880),
        checksum text NOT NULL,
        UNIQUE (canvas_id, kind, checksum)
      );
      CREATE TABLE designdesk.canvas_media_tickets (
        id uuid PRIMARY KEY,
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        account_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        kind text NOT NULL CHECK (kind IN ('font', 'image')),
        size integer NOT NULL CHECK (size BETWEEN 1 AND 5242880),
        expires_at bigint NOT NULL
      );
      CREATE INDEX canvas_media_tickets_account ON designdesk.canvas_media_tickets(account_id, expires_at);
    `,
  },
  {
    name: 'durable-page-guides-and-enclosure-reversal',
    sql: `
      ALTER TABLE designdesk.frames ADD COLUMN archived boolean NOT NULL DEFAULT false;
      CREATE TABLE designdesk.page_guides (
        id uuid PRIMARY KEY,
        canvas_id uuid NOT NULL,
        page_id uuid NOT NULL,
        axis text NOT NULL CHECK (axis IN ('x', 'y')),
        position double precision NOT NULL CHECK (position BETWEEN -8192 AND 8192),
        FOREIGN KEY (canvas_id, page_id) REFERENCES designdesk.pages(canvas_id, id) ON DELETE CASCADE
      );
      CREATE INDEX page_guides_page ON designdesk.page_guides(canvas_id, page_id);
    `,
  },
  {
    name: 'canvas-collaboration',
    sql: `
      CREATE TABLE designdesk.canvas_save_receipts (
        sequence bigint GENERATED ALWAYS AS IDENTITY,
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        author_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        request_id uuid NOT NULL,
        fingerprint text NOT NULL,
        response_json jsonb NOT NULL,
        committed_at bigint NOT NULL,
        PRIMARY KEY (canvas_id, author_id, request_id)
      );
      CREATE INDEX canvas_save_receipts_recent ON designdesk.canvas_save_receipts(canvas_id, sequence DESC);
      CREATE TABLE designdesk.canvas_share_links (
        canvas_id uuid PRIMARY KEY REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        token_digest text NOT NULL UNIQUE,
        role text NOT NULL CHECK (role IN ('view', 'comment', 'edit'))
      );
      CREATE TABLE designdesk.canvas_comments (
        id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        author_id uuid REFERENCES designdesk.accounts(id) ON DELETE SET NULL,
        body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
        parent_id integer,
        page_id uuid,
        frame_id uuid,
        layer_id uuid,
        mention_id uuid REFERENCES designdesk.accounts(id) ON DELETE SET NULL,
        created_at bigint NOT NULL,
        resolved boolean NOT NULL DEFAULT false,
        anchor_x double precision,
        anchor_y double precision,
        UNIQUE (canvas_id, id),
        FOREIGN KEY (canvas_id, parent_id) REFERENCES designdesk.canvas_comments(canvas_id, id) ON DELETE CASCADE
      );
      CREATE INDEX canvas_comments_recent ON designdesk.canvas_comments(canvas_id, parent_id, id DESC);
    `,
  },
  {
    name: 'live-canvas-presence',
    sql: `
      CREATE TABLE designdesk.canvas_presence (
        canvas_id uuid NOT NULL REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        account_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        session_digest text NOT NULL REFERENCES designdesk.sessions(token_digest) ON DELETE CASCADE,
        page_id uuid NOT NULL,
        display jsonb NOT NULL,
        expires_at bigint NOT NULL,
        PRIMARY KEY (canvas_id, account_id),
        FOREIGN KEY (canvas_id, page_id) REFERENCES designdesk.pages(canvas_id, id) ON DELETE CASCADE
      );
      CREATE INDEX canvas_presence_expiration ON designdesk.canvas_presence(expires_at);
    `,
  },
  {
    name: 'revision-bound-frame-streams',
    sql: `
      ALTER TABLE designdesk.frame_versions ADD COLUMN stream_offsets jsonb NOT NULL DEFAULT '[]';
      CREATE TABLE designdesk.frame_streams (
        frame_id uuid PRIMARY KEY REFERENCES designdesk.frames(id) ON DELETE CASCADE,
        id uuid NOT NULL UNIQUE,
        author_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        revision integer NOT NULL,
        source text NOT NULL DEFAULT '',
        offsets jsonb NOT NULL DEFAULT '[]',
        expires_at bigint NOT NULL
      );
      CREATE INDEX frame_streams_expiration ON designdesk.frame_streams(expires_at);
    `,
  },
  {
    name: 'canvas-comment-digests',
    sql: `
      ALTER TABLE designdesk.accounts ADD COLUMN comment_digest boolean NOT NULL DEFAULT false;
      CREATE TABLE designdesk.comment_notifications (
        canvas_id uuid NOT NULL,
        account_id uuid NOT NULL REFERENCES designdesk.accounts(id) ON DELETE CASCADE,
        comment_id integer NOT NULL,
        due_at bigint NOT NULL,
        PRIMARY KEY (canvas_id, account_id, comment_id),
        FOREIGN KEY (canvas_id, comment_id) REFERENCES designdesk.canvas_comments(canvas_id, id) ON DELETE CASCADE
      );
      CREATE INDEX comment_notifications_due ON designdesk.comment_notifications(due_at);
      CREATE INDEX comment_notifications_account ON designdesk.comment_notifications(account_id);
    `,
  },
  {
    name: 'revocable-canvas-gallery',
    sql: `
      CREATE TABLE designdesk.gallery_listings (
        canvas_id uuid PRIMARY KEY REFERENCES designdesk.canvases(id) ON DELETE CASCADE,
        published_at bigint NOT NULL,
        include_content boolean NOT NULL DEFAULT false
      );
    `,
  },
]

const reviewed = migrations.map(({ name, sql }) => ({
  name, sql, checksum: createHash('sha256').update(sql).digest('hex'),
}))

export async function migratePostgres(pool: Sql) {
  return pool.begin(async transaction => {
    await transaction`SET LOCAL lock_timeout = '5s'`
    await transaction`SELECT pg_catalog.pg_advisory_xact_lock(1482534691, 8)`
    await transaction.unsafe(`
      CREATE SCHEMA IF NOT EXISTS designdesk;
      CREATE TABLE IF NOT EXISTS designdesk.schema_migrations (
        version integer PRIMARY KEY CHECK (version > 0),
        name text NOT NULL,
        checksum text NOT NULL,
        applied_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `)
    const existing = await transaction<{ version: number, name: string, checksum: string }[]>`
      SELECT version, name, checksum FROM designdesk.schema_migrations ORDER BY version
    `
    if (existing.some((row, index) =>
      row.version !== index + 1 || row.name !== reviewed[index]?.name || row.checksum !== reviewed[index]?.checksum)) {
      throw new Error('PostgreSQL migration history differs from the reviewed migrations.')
    }
    for (const [index, migration] of reviewed.entries()) {
      if (index < existing.length) continue
      await transaction.unsafe(migration.sql)
      await transaction`
        INSERT INTO designdesk.schema_migrations (version, name, checksum)
        VALUES (${index + 1}, ${migration.name}, ${migration.checksum})
      `
    }
    return { version: reviewed.length, applied: reviewed.length - existing.length }
  })
}
