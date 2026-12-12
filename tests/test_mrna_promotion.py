"""Promoting an optimised donor from a private worksheet into the shared library."""
import json
import os
from pathlib import Path
import tempfile
import unittest

from fastapi.testclient import TestClient

from app import database as store
from app.main import app
from app.mrna_promotion import default_name, promote
from app.version import VERSION
from test_mrna_history import PLAIN_CDS, SYNONYMOUS_CDS, assembly, optimised_row, worksheet_payload
import test_mrna_reuse_api as reuse_api

# What the stock holds before optimisation: same length and sites, different codons.
ORIGINAL = assembly(SYNONYMOUS_CDS)['fragments'][0]['sequence']


class PromotionTests(unittest.TestCase):
    # The reuse suite's fixtures, borrowed rather than inherited so its tests do not run twice.
    tearDown = reuse_api.ReuseEndpointTests.tearDown
    save_worksheet = reuse_api.ReuseEndpointTests.save_worksheet
    insert_fragment = reuse_api.ReuseEndpointTests.insert_fragment
    archive_plate = reuse_api.ReuseEndpointTests.archive_plate
    lookup = reuse_api.ReuseEndpointTests.lookup
    reuse = reuse_api.ReuseEndpointTests.reuse

    def setUp(self):
        reuse_api.ReuseEndpointTests.setUp(self)
        self.save_worksheet(worksheet_payload(rows=[optimised_row()]))
        with store.connection() as db:
            db.execute("UPDATE saved_worksheets SET name='LNP worksheet'")
            self.worksheet = db.execute('SELECT id FROM saved_worksheets').fetchone()['id']
        self.insert_fragment(ORIGINAL, name='Part A')
        self.donor = self.donors()[0]
        other = self.save_other_worksheet()
        self.other_worksheet = other

    def donors(self):
        from app.mrna_history import stored_donors
        with store.connection() as db:
            return stored_donors(db, self.owner)

    def save_other_worksheet(self):
        self.save_worksheet(worksheet_payload(rows=[optimised_row()]), self.other)
        with store.connection() as db:
            return db.execute('SELECT id FROM saved_worksheets WHERE user_id=?',
                              (self.other,)).fetchone()['id']

    def promote(self, client=None, **overrides):
        body = {'worksheet_id': self.worksheet, 'fragment_id': self.donor['fragment_id'],
                'dna': self.donor['dna']} | overrides
        return (client or self.client).post('/api/mrna/promote', json=body)

    def count_fragments(self):
        with store.connection() as db:
            return db.execute('SELECT COUNT(*) AS n FROM fragments WHERE id!=1').fetchone()['n']

    def archive_fragment(self, identifier):
        with store.connection() as db:
            db.execute("UPDATE fragments SET archived_at='2026-01-01' WHERE id=?", (identifier,))

    def imports_kinds(self):
        with store.connection() as db:
            return [row['kind'] for row in db.execute('SELECT kind FROM imports ORDER BY id')]

    def row(self, identifier):
        with store.connection() as db:
            row = dict(db.execute('SELECT * FROM fragments WHERE id=?', (identifier,)).fetchone())
        row['custom_metadata'] = json.loads(row['custom_metadata'])
        return row

    def reader(self):
        self.client.post('/api/auth/users', json={
            'username': 'reader', 'pin': '654321', 'can_upload': False, 'can_edit': False,
            'can_archive': False, 'can_manage_rules': False})
        reader = TestClient(app)
        self.addCleanup(reader.close)
        self.assertEqual(reader.post('/api/auth/login',
                                     json={'username': 'reader', 'pin': '654321'}).status_code, 200)
        with store.connection() as db:
            reader_id = db.execute("SELECT id FROM auth_users WHERE username='reader'").fetchone()['id']
        self.save_worksheet(worksheet_payload(rows=[optimised_row()]), reader_id)
        with store.connection() as db:
            return reader, db.execute('SELECT id FROM saved_worksheets WHERE user_id=?',
                                      (reader_id,)).fetchone()['id']

    def test_promotes_a_donor_as_a_location_less_fragment(self):
        response = self.promote()
        self.assertEqual(response.status_code, 200, response.text)
        body = response.json()['fragment']
        row = self.row(body['id'])
        self.assertTrue(body['created'])
        self.assertEqual((row['plate_id'], row['well'], row['location']), ('', '', ''))
        self.assertEqual(row['sequence'], self.donor['dna'])
        self.assertEqual(row['custom_metadata']['optimised']['organism'], 'homo-sapiens')
        self.assertEqual(row['custom_metadata']['optimised']['app_version'], VERSION)

    def test_the_library_never_learns_which_worksheet_it_came_from(self):
        row = self.row(self.promote().json()['fragment']['id'])
        text = json.dumps(row)
        for private in (self.worksheet, 'LNP worksheet', 'wb-1', 'Spike design'):
            self.assertNotIn(private, text)
        self.assertEqual(set(row['custom_metadata']['optimised']),
                         {'source_fragment_id', 'organism', 'objective', 'parameters_sha256',
                          'app_version', 'promoted_at'})

    def test_the_default_name_shows_species_and_method_not_the_worksheet(self):
        name = self.promote().json()['fragment']['name']
        self.assertIn('Human', name)
        self.assertIn('MaxCAI', name)
        self.assertNotIn('LNP worksheet', name)

    def test_a_supplied_name_is_used(self):
        self.assertEqual(self.promote(name='eGFP v2').json()['fragment']['name'], 'eGFP v2')

    def test_identical_dna_is_linked_not_duplicated(self):
        first = self.promote().json()['fragment']
        second = self.promote().json()['fragment']
        self.assertEqual(second['id'], first['id'])
        self.assertFalse(second['created'])
        self.assertEqual(self.count_fragments(), 1)

    def test_dna_already_in_the_library_is_linked_whatever_column_holds_it(self):
        held = self.insert_fragment('ACGT', name='Held', construct_sequence=self.donor['dna'])
        body = self.promote().json()['fragment']
        self.assertEqual((body['id'], body['created']), (held, False))
        self.assertEqual(self.count_fragments(), 1)

    def test_a_stock_whose_insert_alone_matches_is_not_the_same_dna(self):
        # Its physical DNA is the construct, so the donor is not on this shelf.
        self.insert_fragment(self.donor['dna'], name='Insert only', construct_sequence='AA'+self.donor['dna'])
        self.assertTrue(self.promote().json()['fragment']['created'])

    def test_an_archived_copy_does_not_stand_in_for_the_donor(self):
        held = self.insert_fragment(self.donor['dna'], name='Binned')
        self.archive_fragment(held)
        body = self.promote().json()['fragment']
        self.assertTrue(body['created'])
        self.assertNotEqual(body['id'], held)

    def test_a_stock_on_an_archived_plate_neither_places_nor_links(self):
        # The lookup and the promotion must agree on what is still in the library:
        # if one sees this row and the other does not, the card names a tube on an
        # archived plate while promotion quietly writes a second row beside it.
        held = self.insert_fragment(self.donor['dna'], name='On a dead plate',
                                    plate_id='P7', well='C02')
        self.archive_plate('P7')
        self.assertIsNone(store.get_fragment(held), 'the fixture must really be off the shelf')
        self.assertIsNone(self.lookup(PLAIN_CDS)['reuse'][0]['promoted'])
        body = self.promote().json()['fragment']
        self.assertTrue(body['created'])
        self.assertNotEqual(body['id'], held)
        entry = self.lookup(PLAIN_CDS)['reuse'][0]
        self.assertEqual(entry['promoted']['id'], body['id'])

    def test_a_construct_source_is_split_at_the_same_offsets(self):
        self.archive_fragment(1)
        with store.connection() as db:
            db.execute('UPDATE fragments SET archived_at=NULL,sequence=?,construct_sequence=? WHERE id=1',
                       (ORIGINAL[11:-12], ORIGINAL))
        row = self.row(self.promote().json()['fragment']['id'])
        self.assertEqual(row['construct_sequence'], self.donor['dna'])
        self.assertEqual(row['sequence'], self.donor['dna'][11:-12])

    def test_an_archived_source_still_promotes(self):
        # A genuinely archived source: its plate is gone, and it holds a construct,
        # so the split is exercised rather than skipped for want of one.
        with store.connection() as db:
            db.execute('UPDATE fragments SET plate_id=?,well=?,sequence=?,construct_sequence=?'
                       ' WHERE id=1', ('P7', 'C02', ORIGINAL[11:-12], ORIGINAL))
        self.archive_plate('P7')
        self.assertIsNone(store.get_fragment(1), 'the fixture must really be off the shelf')
        row = self.row(self.promote().json()['fragment']['id'])
        self.assertEqual(row['construct_sequence'], self.donor['dna'])
        self.assertEqual(row['sequence'], self.donor['dna'][11:-12])
        self.assertEqual(row['custom_metadata']['optimised']['source_fragment_id'], 1)

    def test_promotion_appears_in_the_uploads_history(self):
        self.promote()
        self.assertEqual(self.imports_kinds(), ['mrna'])

    def test_promoting_twice_reuses_the_import_row(self):
        # The second promotion only writes a row because the first was archived;
        # otherwise it would link to it and never reach the uploads history.
        first = self.promote().json()['fragment']['id']
        self.archive_fragment(first)
        second = self.promote().json()['fragment']
        self.assertTrue(second['created'])
        self.assertNotEqual(second['id'], first)
        self.assertEqual(self.count_fragments(), 2)
        self.assertEqual(self.imports_kinds(), ['mrna'])
        self.assertEqual(self.row(first)['source_id'], self.row(second['id'])['source_id'])

    def test_another_users_worksheet_is_not_promotable(self):
        self.assertEqual(self.promote(worksheet_id=self.other_worksheet).status_code, 404)
        self.assertEqual(self.count_fragments(), 0)

    def test_promotion_takes_its_dna_from_the_worksheet_not_the_request(self):
        self.assertEqual(self.promote(dna='ACGT'*30).status_code, 404)
        self.assertEqual(self.count_fragments(), 0)

    def test_promotion_needs_can_upload(self):
        reader, worksheet = self.reader()
        response = self.promote(client=reader, worksheet_id=worksheet)
        self.assertEqual(response.status_code, 403, response.text)
        self.assertEqual(self.count_fragments(), 0)

    def test_promotion_requires_authentication(self):
        self.assertEqual(TestClient(app).post('/api/mrna/promote', json={}).status_code, 401)

    def test_a_promoted_donor_is_resolved_by_the_reuse_lookup(self):
        promoted = self.promote().json()['fragment']
        entry = self.lookup(PLAIN_CDS)['reuse'][0]
        self.assertEqual(entry['promoted']['id'], promoted['id'])
        self.assertEqual(entry['promoted']['plate_id'], '')


class FamilyTests(PromotionTests):
    # Inherits the fixtures, not the promotion tests' own runs: they are removed below.
    def promote_second(self):
        donor = dict(self.donor, dna=self.donor['dna'][::-1], fragment_name='Part A')
        with store.connection() as db:
            return promote(db, donor, 'Part A second')['id']

    def rows(self):
        return {row['id']: row for row in self.client.get('/api/fragments?limit=1000').json()}

    def test_the_original_is_marked_with_its_optimised_count(self):
        self.promote()
        self.promote_second()
        self.assertEqual(self.rows()[1]['optimised_versions'], 2)
        self.assertIsNone(self.rows()[1]['optimised_from'])

    def test_the_optimised_row_names_what_it_came_from(self):
        promoted = self.promote().json()['fragment']
        row = self.rows()[promoted['id']]
        self.assertEqual(row['optimised_from']['id'], 1)
        self.assertEqual(row['optimised_from']['name'], 'Part A')
        self.assertEqual(row['optimised_from']['organism'], 'homo-sapiens')
        self.assertEqual(row['optimised_versions'], 0)

    def test_an_archived_original_leaves_the_mark_without_a_name(self):
        promoted = self.promote().json()['fragment']
        self.archive_fragment(1)
        origin = self.rows()[promoted['id']]['optimised_from']
        self.assertIsNone(origin['name'])
        self.assertEqual(origin['id'], 1)

    def test_an_ordinary_fragment_carries_no_family(self):
        other = self.insert_fragment('ACGT' * 30, name='Bystander')
        self.promote()
        row = [r for r in self.rows().values() if r['name'] == 'Bystander'][0]
        self.assertEqual(row['optimised_versions'], 0)
        self.assertIsNone(row['optimised_from'])

    def test_a_row_sharing_dna_without_promotion_joins_no_family(self):
        self.promote()
        self.promote()
        self.assertEqual(self.rows()[1]['optimised_versions'], 1)

    def test_a_source_less_promotion_does_not_break_the_lookup(self):
        donor = dict(self.donor, dna=self.donor['dna'][::-1], fragment_id=None)
        with store.connection() as db:
            promote(db, donor, 'Orphan')
        rows = self.rows()
        orphan = [r for r in rows.values() if r['name'] == 'Orphan'][0]
        self.assertIsNone(orphan['optimised_from'])
        self.assertEqual(orphan['optimised_versions'], 0)
        self.assertEqual(rows[1]['optimised_versions'], 0)


for _name in [n for n in dir(PromotionTests) if n.startswith('test_')]:
    setattr(FamilyTests, _name, None)


class NamingTests(unittest.TestCase):
    def test_unknown_settings_are_shown_as_stored(self):
        donor = {'fragment_name': 'Part A',
                 'parameters': {'organism': 'rattus-norvegicus', 'objective': 'cai'}}
        self.assertEqual(default_name(donor), 'Part A · rattus-norvegicus MaxCAI')

    def test_known_settings_are_named(self):
        donor = {'fragment_name': 'Part A',
                 'parameters': {'organism': 'mus-musculus', 'objective': 'tai'}}
        self.assertEqual(default_name(donor), 'Part A · Mouse MaxtAI')

    def test_a_nameless_fragment_still_gets_a_name(self):
        self.assertTrue(default_name({'fragment_name': '', 'parameters': {}}))


if __name__ == '__main__':
    unittest.main()
