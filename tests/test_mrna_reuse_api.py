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
from test_mrna_history import (
    OPENING, PARAMETERS, PLAIN_CDS, SYNONYMOUS_CDS, assembly, donor, optimised_row, worksheet_payload)
from app.mrna_history import build_index


DONOR_DNA = build_index(worksheet_payload(rows=[optimised_row()]))['donors'][0]['dna']


def single_donor_assembly(cds):
    """The whole CDS as one donor, so no chip matches a stored half."""
    dna = 'TTTG' + cds + 'CGAA'
    return {'fragments': [{'id': 1, 'name': 'Whole', 'sequence': donor(dna[:4], dna[4:-4], dna[-4:])}],
            'enzyme': 'BsaI', 'frame': 'auto'}


def three_donor_assembly(cds):
    """Three donors, so the stored first half straddles the first two chips."""
    dna = 'TTTG' + cds + 'CGAA'
    cuts = [34, len(OPENING) + 4]
    parts = [(dna[:4], dna[4:cuts[0]], dna[cuts[0]:cuts[0]+4]),
             (dna[cuts[0]:cuts[0]+4], dna[cuts[0]+4:cuts[1]], dna[cuts[1]:cuts[1]+4]),
             (dna[cuts[1]:cuts[1]+4], dna[cuts[1]+4:-4], dna[-4:])]
    return {'fragments': [{'id': index+1, 'name': f'Part {index+1}', 'sequence': donor(*part)}
                          for index, part in enumerate(parts)],
            'enzyme': 'BsaI', 'frame': 'auto'}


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
        self.save_worksheet(worksheet_payload(rows=[optimised_row(**row)]), owner)

    def save_worksheet(self, payload, owner=None):
        payload = json.dumps(payload)
        with store.connection() as db:
            db.execute('INSERT INTO saved_worksheets'
                       '(id,user_id,workbench_id,scope,name,payload,metadata)'
                       " VALUES(?,?,?,'mrna',?,?,'{}')",
                       (uuid4().hex, self.owner if owner is None else owner, 'wb-1',
                        'Spike design', payload))

    def insert_fragment(self, sequence, name='Stock', custom_metadata=None, **columns):
        columns = dict(columns, name=name, sequence=sequence,
                       custom_metadata=json.dumps(custom_metadata or {}))
        with store.connection() as db:
            return db.execute(
                f'INSERT INTO fragments({",".join(columns)}) VALUES({",".join("?"*len(columns))})',
                list(columns.values())).lastrowid

    def archive_plate(self, plate_id):
        with store.connection() as db:
            db.execute("INSERT OR REPLACE INTO plates(plate_id,archived_at) VALUES(?,'2026-01-01')",
                       (plate_id,))

    def lookup(self, sequence, **extra):
        return self.reuse(request_for(sequence, **extra))['inputs'][0]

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


class SubstitutionTests(ReuseEndpointTests):
    def test_an_assembly_input_can_substitute_its_own_donor(self):
        self.save_worksheet_with_donor()
        entry = self.lookup(PLAIN_CDS, assembly=assembly(PLAIN_CDS))['reuse'][0]
        self.assertEqual(entry['substitute']['kind'], 'assembly')
        self.assertIsNone(entry['substitute_blocked'])
        self.assertIsNotNone(entry['worksheet_id'])
        version = entry['versions'][0]
        self.assertEqual(len(version['cds_slice']), entry['cds_end']-entry['cds_start']+1)
        self.assertIn(version['cds_slice'], PLAIN_CDS)
        self.assertTrue(version['dna'])

    def test_a_pasted_cds_always_substitutes(self):
        self.save_worksheet_with_donor()
        entry = self.lookup(PLAIN_CDS)['reuse'][0]
        self.assertEqual(entry['substitute'], {'kind': 'sequence', 'fragment_index': None})
        self.assertIsNone(entry['substitute_blocked'])

    def test_a_protein_input_is_offered_nothing_to_substitute(self):
        # An optimised version is DNA and the reuse coordinates count nucleotides,
        # so there is nothing here a protein record could honestly be given.
        from app.mrna import BLOCK_PROTEIN_INPUT
        from app.mrna_history import translate
        self.save_worksheet_with_donor()
        answer = self.lookup(translate(PLAIN_CDS[:-3]), kind='protein')
        self.assertTrue(answer['reuse'], answer)
        for entry in answer['reuse']:
            self.assertIsNone(entry['substitute'])
            self.assertEqual(entry['substitute_blocked'], BLOCK_PROTEIN_INPUT)

    def test_an_incompatible_chip_is_blocked_with_a_reason(self):
        self.save_worksheet_with_donor()
        entry = self.lookup(PLAIN_CDS, assembly=single_donor_assembly(PLAIN_CDS))['reuse'][0]
        self.assertIsNone(entry['substitute'])
        self.assertTrue(entry['substitute_blocked'])

    def test_a_match_spanning_several_chips_is_blocked(self):
        from app.mrna import BLOCK_SEVERAL_CHIPS
        self.save_worksheet_with_donor()
        entries = self.lookup(PLAIN_CDS, assembly=three_donor_assembly(PLAIN_CDS))['reuse']
        first = [e for e in entries if e['fragment_id'] == 1][0]
        self.assertGreater(len(first['fragment_indexes']), 1)
        self.assertIsNone(first['substitute'])
        self.assertEqual(first['substitute_blocked'], BLOCK_SEVERAL_CHIPS)


class CandidateTests(ReuseEndpointTests):
    def test_candidates_of_one_fragment_become_one_entry(self):
        self.save_worksheet(worksheet_payload(rows=[
            optimised_row(PLAIN_CDS, name='Design 1'),
            optimised_row(SYNONYMOUS_CDS, name='Design 2')]))
        [entry] = [e for e in self.lookup(PLAIN_CDS)['reuse'] if e['fragment_id'] == 1]
        self.assertEqual(len(entry['versions']), 2)
        self.assertEqual(len({v['dna'] for v in entry['versions']}), 2)
        self.assertEqual([v['candidate_name'] for v in entry['versions']],
                         sorted(v['candidate_name'] for v in entry['versions']))

    def test_versions_are_ordered_by_construct_then_strategy_then_changes(self):
        third = SYNONYMOUS_CDS[:18] + 'GGG' + SYNONYMOUS_CDS[21:]   # a third DNA, same protein
        self.assertEqual(len({PLAIN_CDS, SYNONYMOUS_CDS, third}), 3)
        self.save_worksheet(worksheet_payload(rows=[
            optimised_row(SYNONYMOUS_CDS, name='B', input_name='Zeta'),
            optimised_row(PLAIN_CDS, name='B', input_name='Alpha'),
            optimised_row(third, name='A', input_name='Alpha')]))
        [entry] = [e for e in self.lookup(PLAIN_CDS)['reuse'] if e['fragment_id'] == 1]
        self.assertEqual([(v['input_name'], v['candidate_name']) for v in entry['versions']],
                         [('Alpha', 'A'), ('Alpha', 'B'), ('Zeta', 'B')])

    def test_differing_settings_stay_separate_entries(self):
        self.save_worksheet(worksheet_payload(rows=[
            optimised_row(PLAIN_CDS, organism='homo-sapiens'),
            optimised_row(SYNONYMOUS_CDS, organism='mus-musculus')]))
        entries = [e for e in self.lookup(PLAIN_CDS)['reuse'] if e['fragment_id'] == 1]
        self.assertEqual(len(entries), 2)

    def test_no_two_entries_are_indistinguishable_on_the_card(self):
        self.save_worksheet(worksheet_payload(rows=[
            optimised_row(PLAIN_CDS, name='Design 1'),
            optimised_row(SYNONYMOUS_CDS, name='Design 2')]))
        reuse = self.lookup(PLAIN_CDS)['reuse']
        self.assertGreaterEqual(len(reuse), 2)
        shown = [(e['fragment_name'], e['cds_start'], e['cds_end'], e['organism'],
                  e['objective'], e['state'], tuple(e['differences']),
                  e['source']['worksheet_id']) for e in reuse]
        self.assertEqual(len(shown), len(set(shown)))


class PromotedRowTests(ReuseEndpointTests):
    def test_one_stock_is_named_whatever_the_row_order(self):
        first = self.insert_fragment(sequence=DONOR_DNA, plate_id='P1', well='A1')
        self.insert_fragment(sequence=DONOR_DNA, plate_id='P2', well='B2')
        self.save_worksheet_with_donor()
        entry = [e for e in self.lookup(PLAIN_CDS)['reuse'] if e['fragment_id'] == 1][0]
        self.assertEqual(entry['promoted']['id'], first)
        self.assertEqual(entry['versions'][0]['promoted']['id'], first)

    def test_a_promoted_row_outranks_a_plain_stock_of_the_same_dna(self):
        self.insert_fragment(sequence=DONOR_DNA, plate_id='P1', well='A1')
        promoted = self.insert_fragment(sequence=DONOR_DNA,
                                        custom_metadata={'optimised': {'source_fragment_id': 1}})
        self.save_worksheet_with_donor()
        entry = [e for e in self.lookup(PLAIN_CDS)['reuse'] if e['fragment_id'] == 1][0]
        self.assertEqual(entry['promoted']['id'], promoted)
        self.assertEqual(entry['versions'][0]['promoted']['id'], promoted)

    def versions_in(self, *stocked):
        """Save two candidates of fragment 1; stock the DNA of those indexed in `stocked`."""
        rows = [optimised_row(PLAIN_CDS, name='Design 1'),
                optimised_row(SYNONYMOUS_CDS, name='Design 2')]
        dnas = [build_index(worksheet_payload(rows=[row]))['donors'][0]['dna'] for row in rows]
        ids = {i: self.insert_fragment(sequence=dnas[i], plate_id=f'P{i}', well='A1')
               for i in stocked}
        self.save_worksheet(worksheet_payload(rows=rows))
        [entry] = [e for e in self.lookup(PLAIN_CDS)['reuse'] if e['fragment_id'] == 1]
        self.assertEqual(len(entry['versions']), 2)
        return entry, dnas, ids

    def test_versions_in_different_wells_leave_the_entry_unplaced(self):
        entry, dnas, ids = self.versions_in(0, 1)
        self.assertIsNone(entry['promoted'])
        for version in entry['versions']:
            self.assertEqual(version['promoted']['id'], ids[dnas.index(version['dna'])])

    def test_one_promoted_version_does_not_place_the_entry(self):
        entry, dnas, ids = self.versions_in(0)
        self.assertIsNone(entry['promoted'])
        self.assertEqual(sorted(v['promoted'] is None for v in entry['versions']), [False, True])

    def test_a_stock_on_an_archived_plate_names_no_place(self):
        # Archiving a plate takes its wells off the Fragments page. A card that
        # still named the well would send someone to a tube that is not there.
        held = self.insert_fragment(sequence=DONOR_DNA, plate_id='P7', well='C02')
        self.archive_plate('P7')
        self.assertIsNone(store.get_fragment(held), 'the fixture must really be off the shelf')
        self.save_worksheet_with_donor()
        entry = [e for e in self.lookup(PLAIN_CDS)['reuse'] if e['fragment_id'] == 1][0]
        self.assertIsNone(entry['promoted'])
        self.assertTrue(all(v['promoted'] is None for v in entry['versions']))

    def test_unplaced_versions_give_an_unplaced_entry(self):
        entry, _, _ = self.versions_in()
        self.assertIsNone(entry['promoted'])
        self.assertTrue(all(v['promoted'] is None for v in entry['versions']))


# Whole codons (36 nt, a multiple of 3) carrying the BsaI site GGTCTC in frame.
CDS_WITH_BSAI = 'ATG' + 'AAA' * 3 + 'GGTCTC' + 'AAA' * 6 + 'TAA'


# The site sits at CDS bases 13-18; locking it is what makes it a problem.
BSAI_SITE = (13, 18)


class ExclusionTests(ReuseEndpointTests):
    def request_for(self, sequence, preserve_regions=(BSAI_SITE,), **parameters):
        body = request_for(sequence, preserve_regions=[list(r) for r in preserve_regions])
        body['parameters'].update(parameters)
        return body

    def exclusions(self, sequence, **parameters):
        response = self.client.post('/api/mrna/exclusions',
                                    json=self.request_for(sequence, **parameters))
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()['inputs'][0]

    def test_the_fixture_is_whole_codons_with_a_bsai_site(self):
        self.assertEqual(len(CDS_WITH_BSAI) % 3, 0)
        start, end = BSAI_SITE
        self.assertEqual(CDS_WITH_BSAI[start-1:end], 'GGTCTC')

    def test_a_site_inside_a_locked_region_is_reported(self):
        answer = self.exclusions(CDS_WITH_BSAI, avoid_restriction_sites=['BsaI'])
        self.assertTrue(answer['problems'])
        self.assertIn('BsaI', answer['problems'][0])
        self.assertIn('BsaI', answer['checked'])
        self.assertEqual(answer['removable'], [])

    def test_a_site_outside_every_locked_region_is_not_a_problem(self):
        # The run removes this one, so warning about it would train the user to
        # ignore the warnings that matter.
        answer = self.exclusions(CDS_WITH_BSAI, preserve_regions=[[1, 9]],
                                 avoid_restriction_sites=['BsaI'])
        self.assertEqual(answer['problems'], [])
        self.assertEqual(answer['checked'], ['BsaI'])
        self.assertEqual(len(answer['removable']), 1)
        self.assertIn('BsaI', answer['removable'][0])

    def test_a_site_only_half_inside_a_locked_region_is_not_a_problem(self):
        # Half of it is the run's to change, which is enough to take it out.
        answer = self.exclusions(CDS_WITH_BSAI, preserve_regions=[[1, 15]],
                                 avoid_restriction_sites=['BsaI'])
        self.assertEqual(answer['problems'], [])
        self.assertEqual(len(answer['removable']), 1)

    def test_touching_locked_regions_together_hold_a_site(self):
        answer = self.exclusions(CDS_WITH_BSAI, preserve_regions=[[1, 15], [16, 20]],
                                 avoid_restriction_sites=['BsaI'])
        self.assertTrue(answer['problems'])
        self.assertEqual(answer['removable'], [])

    def test_nothing_locked_leaves_nothing_to_report_as_a_problem(self):
        answer = self.exclusions(CDS_WITH_BSAI, preserve_regions=[],
                                 avoid_restriction_sites=['BsaI'])
        self.assertEqual(answer['problems'], [])
        self.assertEqual(len(answer['removable']), 1)

    def test_a_locked_site_does_not_silence_what_could_not_be_checked(self):
        from app.mrna import MANUFACTURE_NOT_CHECKED, MOTIFS_NOT_CHECKED, SEED_SITES_NOT_CHECKED
        answer = self.exclusions(CDS_WITH_BSAI, avoid_restriction_sites=['BsaI'],
                                 avoid_manufacture_restriction_sites=True,
                                 avoid_sequences=['GAATTC'], avoid_micro_rna_seed_sites=True)
        self.assertTrue(answer['problems'])
        self.assertEqual(answer['skipped'], [MANUFACTURE_NOT_CHECKED, MOTIFS_NOT_CHECKED,
                                             SEED_SITES_NOT_CHECKED])

    def test_a_clean_cds_reports_what_was_checked(self):
        answer = self.exclusions(PLAIN_CDS, avoid_restriction_sites=['BsaI'])
        self.assertEqual(answer['problems'], [])
        self.assertEqual(answer['checked'], ['BsaI'])
        self.assertEqual(answer['removable'], [])
        self.assertEqual(answer['skipped'], [])

    def test_only_the_offending_enzyme_is_named_in_a_problem(self):
        answer = self.exclusions(CDS_WITH_BSAI, avoid_restriction_sites=['BsaI', 'EcoRI'])
        self.assertEqual(len(answer['problems']), 1)
        self.assertIn('BsaI', answer['problems'][0])
        self.assertEqual(answer['checked'], ['BsaI', 'EcoRI'])

    def test_manufacture_sites_are_named_as_not_checked_here(self):
        answer = self.exclusions(PLAIN_CDS, avoid_manufacture_restriction_sites=True)
        self.assertEqual(answer['skipped'],
                         ['Manufacture restriction sites · checked during the run'])
        self.assertEqual(answer['checked'], [])

    def test_the_web_process_never_loads_the_optimiser(self):
        # A None entry makes any import of the package raise, so this fails
        # if the endpoint reaches for it however it was loaded before.
        from unittest import mock
        import sys
        with mock.patch.dict(sys.modules, {'mrnarchitect': None}):
            answer = self.exclusions(PLAIN_CDS, avoid_manufacture_restriction_sites=True)
        self.assertEqual(answer['problems'], [])

    def test_avoided_motifs_and_seed_sites_are_named_as_not_checked_here(self):
        answer = self.exclusions(PLAIN_CDS, avoid_sequences=['GAATTC'],
                                 avoid_micro_rna_seed_sites=True)
        self.assertIn('Avoided sequences · checked during the run', answer['skipped'])
        self.assertIn('microRNA seed sites · checked during the run', answer['skipped'])

    def test_nothing_is_skipped_when_those_settings_are_empty(self):
        answer = self.exclusions(PLAIN_CDS, avoid_sequences=[],
                                 avoid_micro_rna_seed_sites=False)
        self.assertEqual(answer['skipped'], [])

    def test_without_biopython_over_http_every_named_enzyme_is_skipped(self):
        from unittest import mock
        with mock.patch('app.mrna_restrictions.enzyme_catalog',
                        side_effect=ModuleNotFoundError(name='Bio')):
            answer = self.exclusions(PLAIN_CDS, avoid_restriction_sites=['BsaI'])
        self.assertEqual(answer['problems'], [])
        self.assertEqual(answer['checked'], [])
        self.assertEqual(answer['skipped'], ['BsaI'])

    def test_without_biopython_every_named_enzyme_is_skipped(self):
        # Called directly, below the HTTP route's own test.
        from unittest import mock
        from app import mrna
        item = mrna.ReuseInput(name='Input 1', sequence=PLAIN_CDS, preserve_regions=[(1, 60)])
        settings = dict(PARAMETERS, avoid_restriction_sites=['BsaI', 'EcoRI'],
                        avoid_manufacture_restriction_sites=False,
                        avoid_sequences=[], avoid_micro_rna_seed_sites=False)
        with mock.patch('app.mrna.canonical_names', side_effect=ModuleNotFoundError('Bio')):
            answer = mrna.exclusion_answer(item, settings)
        self.assertEqual(answer['problems'], [])
        self.assertEqual(answer['checked'], [])
        self.assertEqual(answer['skipped'], ['BsaI', 'EcoRI'])

    def test_an_unusable_sequence_reports_a_reason_not_an_error(self):
        response = self.client.post('/api/mrna/exclusions', json=self.request_for('ATGN'))
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()['inputs'][0]['problems'])

    def test_a_protein_input_has_no_dna_to_check_and_says_so(self):
        body = self.request_for('MKKKGLKKKKKKK')
        body['inputs'][0]['kind'] = 'protein'
        body['parameters']['avoid_restriction_sites'] = ['BsaI']
        answer = self.client.post('/api/mrna/exclusions', json=body).json()['inputs'][0]
        self.assertEqual(answer['problems'], [])
        self.assertEqual(answer['checked'], [])
        self.assertTrue(answer['skipped'])

    def test_an_input_that_does_not_say_what_it_locks_is_refused(self):
        # An older page sends no locked set. Answering it would mean answering
        # "nothing is locked", and that page prints a clean answer as an
        # all-clear beside a CDS whose locked DNA holds the site.
        body = self.request_for(CDS_WITH_BSAI, avoid_restriction_sites=['BsaI'])
        body['inputs'][0].pop('preserve_regions')
        response = self.client.post('/api/mrna/exclusions', json=body)
        self.assertEqual(response.status_code, 422, response.text)

    def test_one_input_without_a_locked_set_refuses_the_whole_batch(self):
        body = self.request_for(CDS_WITH_BSAI, avoid_restriction_sites=['BsaI'])
        body['inputs'].append(dict(body['inputs'][0]))
        body['inputs'][1].pop('preserve_regions')
        self.assertEqual(self.client.post('/api/mrna/exclusions', json=body).status_code, 422)

    def test_the_reuse_lookup_still_answers_without_a_locked_set(self):
        # Only the exclusion check needs it; the lookup never reads it.
        self.save_worksheet_with_donor()
        self.assertTrue(self.lookup(PLAIN_CDS)['reuse'])

    def test_exclusions_require_authentication(self):
        self.assertEqual(TestClient(app).post('/api/mrna/exclusions', json={}).status_code, 401)


if __name__ == '__main__':
    unittest.main()
