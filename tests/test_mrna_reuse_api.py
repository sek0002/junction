"""Reuse lookup: what a user's own saved worksheets offer for a new input."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

from fastapi.testclient import TestClient

from app import database as store
from app.auth import hash_pin
from app.main import app
from auth_client import bootstrap_pin
from test_mrna_history import PARAMETERS, PLAIN_CDS, assembly, optimised_row, worksheet_payload


def request_for(sequence, **extra):
    return {'inputs': [dict({'name': 'Input 1', 'sequence': sequence}, **extra)],
            'parameters': dict(PARAMETERS)}


class ReuseEndpointTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.previous = os.environ.get('GOLDEN_GATE_DB')
        os.environ['GOLDEN_GATE_DB'] = str(Path(self.folder.name) / 'reuse.sqlite3')
        store.initialize()
        self.client = TestClient(app)
        signed_in = self.client.post('/api/auth/login',
                                     json={'username': 'admin', 'pin': bootstrap_pin()})
        self.assertEqual(signed_in.status_code, 200, signed_in.text)
        with store.connection() as db:
            self.owner = db.execute(
                "SELECT id FROM auth_users WHERE username='admin'").fetchone()['id']
            self.other = db.execute(
                'INSERT INTO auth_users(username,pin_hash,is_admin) VALUES(?,?,0)',
                ('colleague', hash_pin('135790'))).lastrowid

    def tearDown(self):
        self.client.close()
        if self.previous is None:
            os.environ.pop('GOLDEN_GATE_DB', None)
        else:
            os.environ['GOLDEN_GATE_DB'] = self.previous
        self.folder.cleanup()

    def save_worksheet_with_donor(self, owner=None, **row):
        payload = json.dumps(worksheet_payload(rows=[optimised_row(**row)]))
        with store.connection() as db:
            db.execute('INSERT INTO saved_worksheets'
                       '(id,user_id,workbench_id,scope,name,payload,metadata)'
                       " VALUES(?,?,?,'mrna',?,?,'{}')",
                       (uuid4().hex, self.owner if owner is None else owner, 'wb-1',
                        'Spike design', payload))

    def reuse(self, body):
        response = self.client.post('/api/mrna/reuse', json=body)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_returns_reuse_entries_for_a_saved_donor(self):
        self.save_worksheet_with_donor()
        entry = self.reuse(request_for(PLAIN_CDS))['inputs'][0]['reuse'][0]
        self.assertEqual(entry['state'], 'equivalent')
        self.assertEqual(entry['differences'], [])
        self.assertIsNone(entry['promoted'])
        self.assertFalse(entry['source']['archived'])
        self.assertEqual(entry['source']['worksheet_name'], 'Spike design')
        self.assertEqual(entry['organism'], 'homo-sapiens')
        self.assertEqual(entry['codons'], entry['cds_end'] // 3 - entry['cds_start'] // 3)

    def test_marks_differing_settings(self):
        self.save_worksheet_with_donor(organism='mus-musculus')
        entry = self.reuse(request_for(PLAIN_CDS))['inputs'][0]['reuse'][0]
        self.assertEqual(entry['state'], 'differs')
        self.assertIn('organism', entry['differences'])

    def test_unusable_sequence_reports_a_reason_not_an_error(self):
        self.save_worksheet_with_donor()
        first = self.reuse(request_for('ATGN'))['inputs'][0]
        self.assertEqual(first['reuse'], [])
        self.assertTrue(first['reason'])

    def test_one_unusable_input_does_not_silence_the_others(self):
        self.save_worksheet_with_donor()
        body = {'inputs': [{'name': 'Bad', 'sequence': 'ATGN'},
                           {'name': 'Good', 'sequence': PLAIN_CDS}],
                'parameters': dict(PARAMETERS)}
        inputs = self.reuse(body)['inputs']
        self.assertTrue(inputs[0]['reason'])
        self.assertTrue(inputs[1]['reuse'])
        self.assertIsNone(inputs[1]['reason'])

    def test_another_users_worksheets_are_invisible(self):
        self.save_worksheet_with_donor(owner=self.other)
        self.assertEqual(self.reuse(request_for(PLAIN_CDS))['inputs'][0]['reuse'], [])

    def test_no_saved_history_is_an_empty_answer(self):
        self.assertEqual(self.reuse(request_for(PLAIN_CDS))['inputs'][0]['reuse'], [])

    def test_maps_entries_onto_the_inputs_own_fragments(self):
        self.save_worksheet_with_donor()
        body = request_for(PLAIN_CDS, assembly=assembly(PLAIN_CDS))
        entries = self.reuse(body)['inputs'][0]['reuse']
        self.assertTrue(entries)
        self.assertTrue(all(entry['fragment_indexes'] for entry in entries))

    def test_a_pasted_sequence_has_no_fragment_indexes(self):
        self.save_worksheet_with_donor()
        entry = self.reuse(request_for(PLAIN_CDS))['inputs'][0]['reuse'][0]
        self.assertEqual(entry['fragment_indexes'], [])

    def test_a_protein_input_finds_its_own_optimised_donor(self):
        """The one input kind where matching is trivial must not come back empty."""
        self.save_worksheet_with_donor()
        from app.mrna_history import translate
        body = request_for(translate(PLAIN_CDS[:-3]), kind='protein')
        answer = self.reuse(body)['inputs'][0]
        self.assertEqual(answer.get('reason'), None, answer)
        self.assertTrue(answer['reuse'], answer)

    def test_requires_authentication(self):
        with TestClient(app) as anonymous:
            self.assertEqual(anonymous.post('/api/mrna/reuse', json={}).status_code, 401)


if __name__ == '__main__':
    unittest.main()
