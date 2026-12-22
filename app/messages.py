"""Private conversations and immutable copies of saved Junction records."""
import json
from fastapi import APIRouter, HTTPException, Query
from pydantic import BaseModel, Field

from . import database as store, workbenches, worksheets
from .auth import user_id
from .version import VERSION, RELEASE_NOTES

router = APIRouter(prefix='/api/messages')
PAGE = 40
SYSTEM = 0  # Virtual, read-only conversation. Never an auth account.


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS direct_messages (
            id INTEGER PRIMARY KEY,
            sender_id INTEGER NOT NULL REFERENCES auth_users(id),
            recipient_id INTEGER NOT NULL REFERENCES auth_users(id),
            body TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
            read_at TEXT, attachment_scope TEXT, attachment_name TEXT, saved_id TEXT,
            CHECK (sender_id <> recipient_id)
        );
        CREATE INDEX IF NOT EXISTS messages_in ON direct_messages(recipient_id,sender_id,id);
        CREATE INDEX IF NOT EXISTS messages_out ON direct_messages(sender_id,recipient_id,id);
        CREATE INDEX IF NOT EXISTS messages_unread ON direct_messages(recipient_id,id) WHERE read_at IS NULL;
        CREATE TABLE IF NOT EXISTS message_attachments (
            message_id INTEGER PRIMARY KEY REFERENCES direct_messages(id),
            notes TEXT NOT NULL, payload TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS release_posts (
            id INTEGER PRIMARY KEY, version TEXT NOT NULL UNIQUE, notes TEXT NOT NULL,
            created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
        );
        CREATE TABLE IF NOT EXISTS release_reads (
            user_id INTEGER NOT NULL REFERENCES auth_users(id),
            post_id INTEGER NOT NULL REFERENCES release_posts(id),
            PRIMARY KEY (user_id,post_id)
        );
    """)
    # Every account sees the same post. Restarts and multiple workers are idempotent.
    db.execute("INSERT OR IGNORE INTO release_posts(version, notes) VALUES(?,?)",
               (VERSION, json.dumps(RELEASE_NOTES)))


def _visible_notes(notes):
    """Omit the old navigation reminder without rewriting historical posts."""
    reminder = "Read release notes in Messages under System. Dismissing this banner marks the update as read."
    return [note for note in json.loads(notes) if note != reminder]


def release_summary(db, me):
    # Only count releases since sign-up, always including the current release.
    row = db.execute("""
        SELECT current.*, r.post_id IS NULL AS show_banner, (
            SELECT count(*) FROM release_posts p
            WHERE p.id <= current.id
            AND NOT EXISTS (SELECT 1 FROM release_reads WHERE user_id=u.id AND post_id=p.id)
            AND (p.id = current.id OR datetime(p.created_at) >= u.created_at)
        ) AS unread
        FROM release_posts current JOIN auth_users u ON u.id=?
        LEFT JOIN release_reads r ON r.user_id=u.id AND r.post_id=current.id WHERE current.version=?
    """, (me, VERSION)).fetchone()
    summary = dict(row)
    summary['show_banner'] = bool(row['show_banner'])
    summary['notes'] = _visible_notes(row['notes']) if summary['show_banner'] else []
    return summary


def release_thread(db, before, after):
    order = 'ASC' if after is not None else 'DESC'
    rows = db.execute(f"""
        SELECT id,version,notes,created_at FROM release_posts
        WHERE id <= (SELECT id FROM release_posts WHERE version=:version)
        AND (:before IS NULL OR id<:before) AND (:after IS NULL OR id>:after)
        ORDER BY id {order} LIMIT :size
    """, dict(version=VERSION, before=before, after=after, size=PAGE+1)).fetchall()
    items = [dict(row) | {'sender_id': SYSTEM, 'notes': _visible_notes(row['notes'])}
             for row in rows[:PAGE]]
    if after is None:
        items.reverse()
    return {'items': items, 'more': len(rows)>PAGE}


class Message(BaseModel):
    body: str = Field(default='', max_length=4000)
    worksheet_id: str | None = Field(default=None, min_length=1, max_length=36)
    workbench_id: str | None = Field(default=None, min_length=1, max_length=36)


class Receipt(BaseModel):
    through: int = Field(gt=0)


def unread_summary(db, me):
    # Use the message ID as the notification cursor. Counts can stay unchanged
    # when a new message arrives while another tab marks older messages read.
    row = db.execute("""
        SELECT inbox.total, m.id, m.sender_id, u.username,
               coalesce(nullif(substr(m.body,1,90),''),m.attachment_name) AS preview
        FROM (SELECT count(*) AS total, max(id) AS latest FROM direct_messages
              WHERE recipient_id=? AND read_at IS NULL) AS inbox
        LEFT JOIN direct_messages m ON m.id=inbox.latest
        LEFT JOIN auth_users u ON u.id=m.sender_id
    """, (me,)).fetchone()
    latest = {k:row[k] for k in ('id','sender_id','username','preview')} if row['id'] else None
    release = release_summary(db, me)
    return {'count': row['total'] + release['unread'], 'latest': latest, 'release': release}


@router.get('/unread')
def unread():
    with store.connection() as db:
        return unread_summary(db, user_id())


@router.get('/contacts')
def contacts():
    me = user_id()
    with store.connection() as db:
        rows = db.execute("""
            WITH history AS (
                SELECT sender_id AS peer,id,read_at IS NULL AS unread FROM direct_messages WHERE recipient_id=:me
                UNION ALL
                SELECT recipient_id,id,0 FROM direct_messages WHERE sender_id=:me
            ), threads AS (
                SELECT peer,max(id) AS latest,sum(unread) AS unread FROM history GROUP BY peer
            )
            SELECT u.id,u.username,(u.active AND u.deleted_at IS NULL) AS available,
                   coalesce(t.unread,0) AS unread,t.latest,m.created_at,
                   coalesce(nullif(substr(m.body,1,90),''),m.attachment_name) AS preview
            FROM auth_users u LEFT JOIN threads t ON t.peer=u.id
            LEFT JOIN direct_messages m ON m.id=t.latest
            WHERE u.id<>:me AND ((u.active=1 AND u.deleted_at IS NULL) OR t.peer IS NOT NULL)
            ORDER BY t.latest DESC,u.username COLLATE NOCASE
        """, {'me': me})
        inbox = unread_summary(db, me)
        release = inbox['release']
        system = dict(id=SYSTEM, username='System', system=True, available=False,
                      preview='Junction v'+release['version'], unread=release['unread'],
                      created_at=release['created_at'])
        items = [dict(r) for r in rows]
        # Distinguish pre-existing accounts that used the now-reserved name.
        for item in items:
            if item['username'].lower() == 'system':
                item['username'] += ' (user)'
        items.insert(0, system)
        return {'items': items, 'inbox': inbox}


@router.get('/thread/{peer}')
def thread(peer: int, before: int | None = Query(None, gt=0), after: int | None = Query(None, ge=0)):
    if before is not None and after is not None:
        raise HTTPException(422, 'Choose one direction.')
    # Never select attachment payloads in the inbox or thread listing.
    order = 'ASC' if after is not None else 'DESC'
    with store.connection() as db:
        if peer == SYSTEM:
            return release_thread(db, before, after)
        rows = db.execute(f"""
            SELECT id,sender_id,recipient_id,body,created_at,read_at,attachment_scope,attachment_name,saved_id
            FROM direct_messages WHERE ((sender_id=:me AND recipient_id=:peer)
                OR (recipient_id=:me AND sender_id=:peer))
                AND (:before IS NULL OR id<:before) AND (:after IS NULL OR id>:after)
            ORDER BY id {order} LIMIT :size
        """, dict(me=user_id(), peer=peer, before=before, after=after, size=PAGE+1)).fetchall()
    items = [dict(row) for row in rows[:PAGE]]
    if after is None:
        items.reverse()
    return {'items': items, 'more': len(rows) > PAGE}


@router.post('/thread/{peer}', status_code=201)
def send(peer: int, message: Message):
    me = user_id()
    if peer == SYSTEM:
        raise HTTPException(403, 'System updates are read-only.')
    body = message.body.strip()
    if peer == me or not (body or message.worksheet_id or message.workbench_id):
        raise HTTPException(422, 'Select another user and enter a message or attach a saved item.')
    if message.worksheet_id and message.workbench_id:
        raise HTTPException(422, 'Attach one saved item per message.')
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE')
        if not db.execute('SELECT 1 FROM auth_users WHERE id=? AND active=1 AND deleted_at IS NULL', (peer,)).fetchone():
            raise HTTPException(404, 'Recipient unavailable.')
        item = scope = None
        if message.worksheet_id:
            item = worksheets.owned(db, message.worksheet_id)
            scope = item['scope']
        elif message.workbench_id:
            item = workbenches.owned(db, message.workbench_id)
            scope = 'workbench'
        identifier = db.execute("""INSERT INTO direct_messages
            (sender_id,recipient_id,body,attachment_scope,attachment_name) VALUES(?,?,?,?,?)""",
            (me, peer, body, scope, item['name'] if item else None)).lastrowid
        if item:
            db.execute('INSERT INTO message_attachments(message_id,notes,payload) VALUES(?,?,?)',
                       (identifier, item['notes'], item['payload']))
    return {'id': identifier}


@router.post('/updates/{post_id}/dismiss')
def dismiss_update(post_id: int):
    # Dismiss only the displayed post, even if a newer version arrived meanwhile.
    with store.connection() as db:
        db.execute("""INSERT OR IGNORE INTO release_reads(user_id,post_id)
            SELECT ?, id FROM release_posts WHERE id=?
            AND id <= (SELECT id FROM release_posts WHERE version=?)""",
            (user_id(), post_id, VERSION))
    return {'ok': True}


@router.post('/thread/{peer}/read')
def mark_read(peer: int, receipt: Receipt):
    with store.connection() as db:
        if peer == SYSTEM:
            db.execute("""INSERT OR IGNORE INTO release_reads(user_id, post_id)
                SELECT ?, id FROM release_posts
                WHERE id<=? AND id <= (SELECT id FROM release_posts WHERE version=?)""",
                (user_id(), receipt.through, VERSION))
            return {'ok': True}
        db.execute("""UPDATE direct_messages SET read_at=CURRENT_TIMESTAMP WHERE sender_id=?
                   AND recipient_id=? AND id<=? AND read_at IS NULL""", (peer, user_id(), receipt.through))
    return {'ok': True}


@router.post('/{identifier}/save')
def save_attachment(identifier: int):
    """Store a private copy without changing the recipient's active worksheet or library."""
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE')
        row = db.execute("""SELECT m.attachment_scope,m.attachment_name,m.saved_id,a.notes,a.payload
            FROM direct_messages m JOIN message_attachments a ON m.id=a.message_id
            WHERE m.id=? AND m.recipient_id=?""", (identifier, user_id())).fetchone()
        if not row:
            raise HTTPException(404, 'Attachment unavailable.')
        scope = row['attachment_scope']
        saved_id = row['saved_id']
        if not saved_id:
            data = workbenches.checked(json.loads(row['payload']))
            if scope == 'workbench':
                saved = workbenches.save_record(db, row['attachment_name'], row['notes'], data)
            else:
                saved = worksheets.save_record(db, row['attachment_name'], row['notes'], scope, data)
            saved_id = saved['id']
            db.execute('UPDATE direct_messages SET saved_id=? WHERE id=?', (saved_id, identifier))
        return {'id': saved_id, 'scope': scope}
