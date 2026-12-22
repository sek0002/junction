"""Read-only admin sessions and delivery of private saved copies."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from app import messages

from fastapi.testclient import TestClient
from app import database as store
from app.main import app
from auth_client import bootstrap_pin


class CollaborationTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.addCleanup(self.folder.cleanup)
        old = os.environ.get('GOLDEN_GATE_DB')
        def restore():
            if old is None:
                os.environ.pop('GOLDEN_GATE_DB', None)
            else:
                os.environ['GOLDEN_GATE_DB'] = old
        self.addCleanup(restore)
        path = Path(self.folder.name) / 'test.sqlite3'
        path.with_suffix('.sources.json').write_text(json.dumps({'plate_files': [], 'genbank_files': []}))
        os.environ['GOLDEN_GATE_DB'] = str(path)
        self.admin = TestClient(app)
        self.admin.__enter__()
        self.addCleanup(self.admin.__exit__, None, None, None)
        self.admin_id = self.admin.post('/api/auth/login', json={'username':'admin','pin':bootstrap_pin()}).json()['user']['id']
        for name in ('alex', 'sam', 'pat'):
            credentials = {'username': name, 'pin': '654321'}
            account = self.admin.post('/api/auth/users', json=credentials | {'can_upload':False, 'can_edit':False})
            client = TestClient(app)
            self.addCleanup(client.close)
            self.assertEqual(client.post('/api/auth/login', json=credentials).status_code, 200)
            setattr(self, name, client)
            setattr(self, name+'_id', account.json()['id'])
        self.view = {'X-Junction-View-As': str(self.alex_id)}
        self.alex.put('/api/workspace', json={'data':{'view':'build','draft':{'name':'Private project'}}})
        self.sheet = self.alex.post('/api/worksheets', json={'name':'First sheet','scope':'build'}).json()
        self.bench = self.alex.post('/api/workbenches', json={'name':'My workbench'}).json()
        self.send = '/api/messages/thread/'+str(self.sam_id)
        self.reply = '/api/messages/thread/'+str(self.alex_id)

    def test_view_is_temporary_scoped_read_only_and_audited(self):
        original = self.alex.get('/api/workspace').json()
        self.assertEqual(self.admin.get('/api/workspace', headers=self.view).json(), original)
        user = self.admin.get('/api/auth/session',headers=self.view).json()['user']
        self.assertTrue(user['read_only'])
        self.assertFalse(user['is_admin'] or user['can_upload'])
        self.assertEqual(user['viewed_by'], 'admin')
        self.assertEqual(self.admin.get('/api/auth/session').json()['user']['id'], self.admin_id)
        for path in ('/api/worksheets/library','/api/workbenches','/api/worksheets?scope=build',
                     '/api/workspace/comparisons','/api/build-list','/api/build-list/exports',
                     '/api/mrna/jobs','/api/mrna/parameter-presets','/api/summary'):
            response = self.admin.get(path,headers=self.view)
            self.assertEqual(response.status_code,200,(path,response.text[:100]))
        for verb,path in [('get','/api/auth/users'),('get','/api/messages/contacts'),
                          ('post','/api/auth/pin'),('post','/api/worksheets/new'),
                          ('post','/api/workbenches/new'),('put','/api/workspace'),
                          ('patch','/api/fragments/1'),('post','/api/compare'),('post',self.send),
                          ('post','/api/auth/logout'),('delete','/api/worksheets/'+self.sheet['id'])]:
            self.assertEqual(self.admin.request(verb,path,headers=self.view,json={}).status_code,403,path)
        self.assertEqual(self.alex.get('/api/workspace').json(),original)
        events = self.admin.get('/api/auth/activity').json()['items']
        self.assertTrue(any(e['action']=='VIEW AS' and e['target'].startswith('alex · ') and e['user_id']==self.admin_id for e in events))

    def test_limited_to_current_admin_and_active_target(self):
        for path in ['/api/auth/session','/api/workspace','/api/view/snapshot','/api/worksheets/library']:
            self.assertEqual(self.sam.get(path,headers=self.view).status_code,403)
        for target in ['0','abc',str(self.admin_id),'9'*50]:
            self.assertEqual(self.admin.get('/api/workspace',headers={'X-Junction-View-As':target}).status_code,403)
        self.admin.patch('/api/auth/users/'+str(self.alex_id),json={'active':False})
        self.assertEqual(self.admin.get('/api/workspace',headers=self.view).status_code,403)
        self.assertEqual(self.sam.post(self.reply,json={'body':'x'}).status_code,404)
        self.assertNotIn('alex',self.sam.get('/api/messages/contacts').text)

    def test_inspect_without_opening_or_overwriting(self):
        self.alex.post('/api/worksheets/new',json={'scope':'build'})
        original = self.alex.get('/api/workspace').json()
        for key,identifier in [('workbench',self.bench['id']),('sheet',self.sheet['id'])]:
            url = '/api/view/snapshot?'+key+'='+identifier
            self.assertEqual(self.admin.get(url).status_code,403)
            result = self.admin.get(url,headers=self.view)
            self.assertEqual(result.status_code,200,result.text[:100])
            self.assertEqual(result.json()['workspace']['draft']['name'],'Private project')
            self.assertEqual(self.admin.get(url,headers={'X-Junction-View-As':str(self.sam_id)}).status_code,404)
        self.assertEqual(self.alex.get('/api/workspace').json(),original)

    def test_release_highlights_exclude_legacy_reminder(self):
        reminder = "Read release notes in Messages under System. Dismissing this banner marks the update as read."
        self.assertNotIn(reminder, messages.RELEASE_NOTES)
        notes = ['First change', reminder, 'Second change']
        with store.connection() as db:
            db.execute('UPDATE release_posts SET notes=? WHERE version=?',
                       (json.dumps(notes), messages.VERSION))
        banner = self.sam.get('/api/messages/unread').json()['release']
        history = self.sam.get('/api/messages/thread/0').json()['items']
        self.assertEqual(banner['notes'], ['First change', 'Second change'])
        self.assertEqual(history[0]['notes'], banner['notes'])
        with store.connection() as db:
            original = db.execute('SELECT notes FROM release_posts WHERE version=?',
                                  (messages.VERSION,)).fetchone()[0]
        self.assertEqual(json.loads(original), notes)

    def test_release_banner_and_system_history_share_account_receipt(self):
        inbox = '/api/messages/unread'
        system = '/api/messages/thread/0'
        before = self.sam.get(inbox).json()
        post = before['release']
        self.assertEqual((before['count'], post['unread']), (1, 1))
        self.assertEqual(post['version'], messages.VERSION)
        with store.connection() as db:
            messages.initialize(db)
        history = self.sam.get(system).json()['items']
        self.assertEqual(len(history), 1)
        self.assertEqual(history[0]['notes'], post['notes'])
        self.assertEqual(self.sam.post(system, json={'body':'fake'}).status_code, 403)
        self.assertEqual(self.admin.get(system, headers=self.view).status_code, 403)
        self.assertEqual(self.admin.post('/api/auth/users', json={'username':'System','pin':'123456'}).status_code, 409)
        contact = self.sam.get('/api/messages/contacts').json()['items'][0]
        self.assertTrue(contact['system'])
        self.assertFalse(contact['available'])
        self.alex.post(self.send, json={'body':'unrelated'})
        self.assertEqual(self.sam.get(inbox).json()['count'], 2)
        for _ in range(2):
            self.assertEqual(self.sam.post('/api/messages/updates/'+str(post['id'])+'/dismiss').status_code, 200)
        after = self.sam.get(inbox).json()
        self.assertEqual((after['count'], after['release']['unread']), (1, 0))
        self.assertEqual(after['latest']['preview'], 'unrelated')
        self.assertEqual(self.alex.get(inbox).json()['release']['unread'], 1)
        self.assertEqual(self.sam.get(system).json()['items'], history)
        with patch.object(messages, 'VERSION', '9.9.9'), patch.object(messages, 'RELEASE_NOTES', ('New filters',)):
            with store.connection() as db:
                messages.initialize(db)
                messages.initialize(db)
            current = self.sam.get(inbox).json()['release']
            self.assertEqual((current['version'], current['notes'], current['unread']), ('9.9.9', ['New filters'], 1))
            self.assertEqual(self.sam.get(system+'?after='+str(post['id'])).json()['items'][0]['id'], current['id'])
            self.assertEqual(self.sam.get(system+'?before='+str(current['id'])).json()['items'], history)
            # Dismissing a new banner must not consume previous unread posts.
            old_count = self.alex.get(inbox).json()['release']['unread']
            self.alex.post('/api/messages/updates/'+str(current['id'])+'/dismiss')
            remaining = self.alex.get(inbox).json()['release']
            self.assertEqual(remaining['unread'], old_count-1)
            self.assertFalse(remaining['show_banner'])
            for through in (current['id'],post['id']):
                self.sam.post(system+'/read',json={'through':through})
            self.assertEqual(self.sam.get(inbox).json()['release']['unread'], 0)
            self.assertEqual(len(self.sam.get(system).json()['items']), 2)

    def test_conversation_privacy_read_receipts_and_paging(self):
        self.assertEqual(self.alex.post(self.send,json={'body':'   '}).status_code,422)
        self.assertEqual(self.alex.post(self.reply,json={'body':'test'}).status_code,422)
        self.assertEqual(self.alex.post(self.send,json={'body':'a'*4001}).status_code,422)
        for i in range(42):
            result = self.alex.post(self.send,json={'body':f'private-{i}'})
            self.assertEqual(result.status_code,201,result.text)
        latest = self.sam.get(self.reply).json()
        self.assertTrue(latest['more'])
        self.assertEqual(latest['items'][0]['body'],'private-2')
        self.assertEqual(self.sam.get(self.reply+'?before='+str(latest['items'][0]['id'])).json()['items'][0]['body'],'private-0')
        self.assertEqual(self.pat.get(self.reply).json()['items'],[])
        self.assertNotIn('private-', self.admin.get('/api/auth/activity').text)
        self.assertEqual(self.sam.get('/api/messages/unread').json()['count'],43)
        self.sam.post(self.reply+'/read',json={'through':latest['items'][-2]['id']})
        self.assertEqual(self.sam.get('/api/messages/unread').json()['count'],2)
        self.sam.post(self.reply,json={'body':'reply'})
        self.assertEqual(self.alex.get(self.send+'?after='+str(latest['items'][-1]['id'])).json()['items'][0]['body'],'reply')

    def test_unread_preview_is_private_and_tracks_latest_unread(self):
        path = '/api/messages/unread'
        release = self.sam.get(path).json()['release']
        empty = {'count': 1, 'latest': None, 'release': release}
        first = self.alex.post(self.send, json={'worksheet_id': self.sheet['id']}).json()['id']
        expected = {'count': 2, 'release': release, 'latest': {'id': first, 'sender_id': self.alex_id,
                                           'username': 'alex', 'preview': 'First sheet'}}
        self.assertEqual(self.sam.get(path).json(), expected)
        self.assertEqual(self.sam.get('/api/messages/contacts').json()['inbox'], expected)
        self.assertEqual(self.pat.get(path).json(), empty)
        self.assertEqual(self.alex.get(path).json(), empty)
        second = self.pat.post(self.send, json={'body': '🎉' * 100}).json()['id']
        latest = self.sam.get(path).json()
        self.assertEqual(latest['count'], 3)
        self.assertEqual(latest['latest']['preview'], '🎉' * 90)
        self.sam.post('/api/messages/thread/'+str(self.pat_id)+'/read', json={'through': second})
        self.assertEqual(self.sam.get(path).json(), expected)
        self.sam.post(self.reply+'/read', json={'through': first})
        self.assertEqual(self.sam.get(path).json(), empty)

    def test_emoji_messages_and_attachment_round_trip(self):
        for body in ('👍🏽❤️', 'Updated worksheet 🧬 👩‍🔬'):
            sent = self.alex.post(self.send, json={'body': body, 'worksheet_id': self.sheet['id']})
            self.assertEqual(sent.status_code, 201)
            item = self.sam.get(self.reply).json()['items'][-1]
            self.assertEqual(item['body'], body)
            self.assertEqual(item['attachment_name'], 'First sheet')
            people = self.sam.get('/api/messages/contacts').json()['items']
            self.assertEqual(next(p['preview'] for p in people if p['id']==self.alex_id), body)

    def test_immutable_private_attachment_and_idempotent_save(self):
        for kind,source,table in [('worksheet',self.sheet,'saved_worksheets'),('workbench',self.bench,'saved_workbenches')]:
            attachment = {kind+'_id':source['id']}
            self.assertEqual(self.pat.post(self.send,json=attachment).status_code,404)
            sent = self.alex.post(self.send,json=attachment)
            self.assertEqual(sent.status_code,201,sent.text)
            url='/api/messages/'+str(sent.json()['id'])+'/save'
            self.assertEqual(self.pat.post(url).status_code,404)
            self.assertEqual(self.alex.post(url).status_code,404)
            with store.connection() as db:
                db.execute(f"UPDATE {table} SET name='Changed',payload='{{}}' WHERE id=?",(source['id'],))
            original=self.sam.get('/api/workspace').json()
            copy=self.sam.post(url)
            self.assertEqual(copy.status_code,200,copy.text)
            self.assertNotEqual(copy.json()['id'],source['id'])
            self.assertEqual(self.sam.post(url).json(),copy.json())
            self.assertEqual(self.sam.get('/api/workspace').json(),original)
            with store.connection() as db:
                row=db.execute(f'SELECT * FROM {table} WHERE user_id=? AND id=?',(self.sam_id,copy.json()['id'])).fetchone()
                self.assertEqual(row['name'],source['name'])
                self.assertEqual(json.loads(row['payload'])['workspace']['draft']['name'],'Private project')
