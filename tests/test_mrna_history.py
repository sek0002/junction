"""Optimised donor history: translation, extraction, matching and storage."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from uuid import uuid4

from app import database as store
from app.mrna_fragments import prepare_assembly, project_fragments
from app.mrna_history import (
    CODON_TABLE, INDEX_VERSION, MINIMUM_REUSE_CODONS, build_index, interior_codons,
    match, settings_differences, stored_donors, substitution_block, translate)

# Twenty-four varied codons, so a donor's protein is long enough to reuse and
# distinctive enough that the fixtures below control where it repeats.
UNIT = ''.join(['GCT', 'TGC', 'GAT', 'GAA', 'TTT', 'GGA', 'CAT', 'ATT',
                'AAA', 'CTT', 'ATC', 'AAT', 'CCT', 'CAA', 'CGT', 'TCT',
                'ACT', 'GTT', 'TGG', 'TAT', 'GCA', 'TGT', 'GAC', 'GAG'])
OPENING = 'ATG' + UNIT                      # 25 codons, the first donor's share
PLAIN_CDS = OPENING + UNIT + 'ATTTAA'       # distinct halves
TANDEM_CDS = OPENING + OPENING + 'ATTTAA'   # the first donor's slice, twice


def _synonymous(cds):
    """The same protein with third positions swapped in interior codons only.

    The first and last codons of each donor's share, and the codons the
    fixture's overhang cuts through (25 and 26), are left alone so the
    overhangs and detected frame stay those of PLAIN_CDS.
    """
    codons = [cds[i:i+3] for i in range(0, len(cds), 3)]
    keep = {0, 24, 25, 26, len(codons)-2, len(codons)-1}
    for index, codon in enumerate(codons):
        if index in keep:
            continue
        for base in 'ACGT':
            if base != codon[2] and CODON_TABLE[codon[:2]+base] == CODON_TABLE[codon]:
                codons[index] = codon[:2]+base
                break
    return ''.join(codons)


SYNONYMOUS_CDS = _synonymous(PLAIN_CDS)     # same protein, different DNA
PARAMETERS = {'organism': 'homo-sapiens', 'objective': 'cai',
              'gc_global_min': .4, 'gc_global_max': .7,
              'avoid_restriction_sites': [], 'avoid_sequences': [],
              'enable_uridine_depletion': False}


def donor(left, target, right):
    return 'GCGTGGTCTCA' + left + target + right + 'CGAGACCACGCA'


def assembly(cds):
    """Two BsaI donors meeting inside the CDS, as the mRNA page builds them."""
    dna = 'TTTG' + cds + 'CGAA'
    cut = len(OPENING) + 4
    return {'fragments': [
        {'id': 1, 'name': 'Part A', 'sequence': donor(dna[:4], dna[4:cut], dna[cut:cut + 4])},
        {'id': 2, 'name': 'Part B', 'sequence': donor(dna[cut:cut + 4], dna[cut + 4:-4], dna[-4:])}],
        'enzyme': 'BsaI', 'frame': 'auto'}


def optimised_row(cds=PLAIN_CDS, name='Design 1', organism='homo-sapiens', **extra):
    snapshot = assembly(cds)
    prepared = prepare_assembly(snapshot)
    coding = prepared['sequence']
    return {'strategy': 'design', 'name': name, 'input_name': 'Construct',
            'cds': coding, 'protein': translate(coding),
            'parameters': dict(PARAMETERS, organism=organism),
            'assembly': prepared['assembly'],
            'fragment_output': project_fragments(prepared['assembly'], coding)} | extra


def input_row():
    return optimised_row() | {'strategy': 'input'}


def worksheet_payload(rows):
    return {'workspace': {'mrna': {'result': {'rows': rows}}}}


class ExtractionTests(unittest.TestCase):
    def test_extracts_interior_protein_and_optimised_dna(self):
        row = optimised_row()
        index = build_index(worksheet_payload(rows=[row]))
        first = index['donors'][0]
        self.assertEqual(index['version'], INDEX_VERSION)
        self.assertIn(first['protein'], translate(row['cds']))
        self.assertEqual(first['fragment_id'], 1)
        self.assertEqual(first['fragment_name'], 'Part A')
        self.assertEqual(first['parameters']['organism'], 'homo-sapiens')
        self.assertIn(first['dna'], [f['sequence'] for f in row['fragment_output']['fragments']])

    def test_skips_input_strategy_rows(self):
        self.assertEqual(build_index(worksheet_payload(rows=[input_row()]))['donors'], [])

    def test_skips_rows_missing_fragment_output(self):
        row = optimised_row() | {'fragment_output': None}
        self.assertEqual(build_index(worksheet_payload(rows=[row]))['donors'], [])

    def test_tolerates_rows_from_older_releases(self):
        rows = [{'strategy': 'design'}, optimised_row()]
        self.assertEqual(len(build_index(worksheet_payload(rows=rows))['donors']), 2)

    def test_drops_donors_below_the_minimum(self):
        index = build_index(worksheet_payload(rows=[optimised_row()]))
        self.assertTrue(index['donors'])
        self.assertTrue(all(len(d['protein']) >= MINIMUM_REUSE_CODONS
                            for d in index['donors']))

    def test_deduplicates_identical_donors(self):
        rows = [optimised_row(), optimised_row(name='Design 2')]
        donors = build_index(worksheet_payload(rows=rows))['donors']
        self.assertEqual(len({(d['fragment_id'], d['dna']) for d in donors}), len(donors))

    def test_non_mrna_payload_yields_empty_donors(self):
        self.assertEqual(build_index({'workspace': {}})['donors'], [])

    def test_repeated_donor_slice_still_extracts_the_right_protein(self):
        # The first donor's CDS slice occurs twice, so locating it by search
        # would be ambiguous. Donors tile the CDS in order, so the offset is
        # known without searching.
        index = build_index(worksheet_payload(rows=[optimised_row(cds=TANDEM_CDS)]))
        first = next(d for d in index['donors'] if d['fragment_id'] == 1)
        self.assertEqual(first['protein'], translate(OPENING))


class TranslationTests(unittest.TestCase):
    def test_the_synonymous_fixture_keeps_the_protein_and_changes_the_dna(self):
        self.assertEqual(translate(SYNONYMOUS_CDS), translate(PLAIN_CDS))
        self.assertNotEqual(SYNONYMOUS_CDS, PLAIN_CDS)

    def test_translates_whole_codons_with_stop(self):
        self.assertEqual(translate('ATGGCTTAA'), 'MA*')

    def test_table_covers_every_codon(self):
        self.assertEqual(len(CODON_TABLE), 64)

    def test_rejects_partial_codons(self):
        with self.assertRaises(ValueError):
            translate('ATGG')

    def test_rejects_non_acgt(self):
        with self.assertRaises(ValueError):
            translate('ATGNNN')

    def test_constants_match_the_specification(self):
        self.assertEqual(MINIMUM_REUSE_CODONS, 20)
        self.assertEqual(INDEX_VERSION, 2)


if __name__ == '__main__':
    unittest.main()


class MatchingTests(unittest.TestCase):
    def test_finds_donor_protein_and_maps_to_cds_nucleotides(self):
        donor = {'protein': 'M' * 25, 'fragment_id': 1}
        [found] = match('AAA' + 'M' * 25, [donor])
        self.assertEqual((found['codon_start'], found['codon_end']), (4, 28))
        self.assertEqual((found['cds_start'], found['cds_end']), (10, 84))

    def test_ignores_matches_below_the_minimum(self):
        self.assertEqual(match('AA' + 'M' * 3 + 'AA', [{'protein': 'M' * 3}]), [])

    def test_orders_longest_first(self):
        donors = [{'protein': 'M' * 20}, {'protein': 'M' * 30}]
        self.assertEqual([len(m['donor']['protein']) for m in match('M' * 30, donors)],
                         [30, 20])

    def test_reports_every_overlapping_donor(self):
        donors = [{'protein': 'M' * 20}, {'protein': 'M' * 21}]
        self.assertEqual(len(match('M' * 25, donors)), 2)

    def test_reports_a_donor_that_recurs_further_along(self):
        donor = {'protein': 'M' * 20}
        found = match('M' * 20 + 'A' + 'M' * 20, [donor])
        self.assertEqual([m['codon_start'] for m in found], [1, 22])

    def test_absent_donor_is_not_matched(self):
        self.assertEqual(match('A' * 40, [{'protein': 'M' * 20}]), [])


class SettingsTests(unittest.TestCase):
    def test_identical_parameters_have_no_differences(self):
        self.assertEqual(settings_differences(PARAMETERS, dict(PARAMETERS)), [])

    def test_species_difference_is_reported(self):
        other = dict(PARAMETERS, organism='mus-musculus')
        self.assertEqual(settings_differences(PARAMETERS, other), ['organism'])

    def test_constraint_differences_are_reported(self):
        other = dict(PARAMETERS, gc_global_max=0.6)
        self.assertEqual(settings_differences(PARAMETERS, other), ['gc_global_max'])

    def test_ignores_keys_that_are_not_optimisation_parameters(self):
        other = dict(PARAMETERS, cds='ATGAAA', name='Design 2')
        self.assertEqual(settings_differences(PARAMETERS, other), [])

    def test_a_parameter_left_out_falls_back_to_its_default(self):
        stored = {key: value for key, value in PARAMETERS.items() if key != 'objective'}
        self.assertEqual(settings_differences(stored, dict(PARAMETERS)), [])

    def test_differences_are_sorted(self):
        other = dict(PARAMETERS, organism='mus-musculus', gc_global_max=0.6)
        self.assertEqual(settings_differences(PARAMETERS, other),
                         ['gc_global_max', 'organism'])


class StoredDonorTests(unittest.TestCase):
    """Donors recovered from the worksheets one user has saved."""

    def setUp(self):
        self.folder = tempfile.TemporaryDirectory()
        self.previous = os.environ.get('GOLDEN_GATE_DB')
        os.environ['GOLDEN_GATE_DB'] = str(Path(self.folder.name) / 'history.sqlite3')
        store.initialize()
        with store.connection() as db:
            self.owner = db.execute(
                'SELECT id FROM auth_users ORDER BY id LIMIT 1').fetchone()['id']

    def tearDown(self):
        if self.previous is None:
            os.environ.pop('GOLDEN_GATE_DB', None)
        else:
            os.environ['GOLDEN_GATE_DB'] = self.previous
        self.folder.cleanup()

    def save(self, payload=None, *, owner=None, scope='mrna', starred=0, name='mRNA worksheet'):
        body = json.dumps(worksheet_payload(rows=[optimised_row()])) if payload is None else payload
        identifier = uuid4().hex
        with store.connection() as db:
            db.execute('INSERT INTO saved_worksheets'
                       '(id,user_id,workbench_id,scope,name,payload,metadata,starred)'
                       ' VALUES(?,?,?,?,?,?,?,?)',
                       (identifier, self.owner if owner is None else owner, 'wb-1', scope,
                        name, body, '{}', starred))
        return identifier

    def donors(self, owner=None):
        with store.connection() as db:
            return stored_donors(db, self.owner if owner is None else owner)

    def column(self, identifier, field):
        with store.connection() as db:
            return db.execute(f'SELECT {field} AS value FROM saved_worksheets WHERE id=?',
                              (identifier,)).fetchone()['value']

    def write(self, identifier, field, value):
        with store.connection() as db:
            db.execute(f'UPDATE saved_worksheets SET {field}=? WHERE id=?', (value, identifier))

    def test_computes_and_persists_on_first_read(self):
        identifier = self.save()
        self.assertTrue(self.donors())
        self.assertIsNotNone(self.column(identifier, 'donor_index'))

    def test_second_read_uses_the_stored_index(self):
        identifier = self.save()
        first = len(self.donors())
        self.write(identifier, 'payload', 'not json at all')
        self.assertEqual(len(self.donors()), first)

    def test_part_one_indexes_are_rebuilt(self):
        identifier = self.save(json.dumps(worksheet_payload(rows=[optimised_row()])))
        self.write(identifier, 'donor_index',
                   json.dumps({'version': 1, 'donors': [{'protein': 'M' * 25}]}))
        self.assertTrue(all('cds_slice' in d for d in self.donors()))
        self.assertTrue(self.donors())

    def test_stale_version_is_rebuilt(self):
        identifier = self.save()
        self.write(identifier, 'donor_index', json.dumps({'version': 0, 'donors': []}))
        self.assertTrue(self.donors())

    def test_corrupt_payload_yields_no_donors_without_raising(self):
        self.save(payload='not json at all')
        good = self.save()
        self.assertTrue(self.donors())
        self.assertEqual({d['source']['worksheet_id'] for d in self.donors()}, {good})

    def test_includes_archived_worksheets_marked_as_such(self):
        identifier = self.save()
        self.write(identifier, 'archived_at', '2026-12-01T00:00:00.000Z')
        self.assertTrue(self.donors()[0]['source']['archived'])

    def test_excludes_other_owners(self):
        self.save()
        self.assertEqual(self.donors(owner=self.owner + 1000), [])

    def test_excludes_worksheets_from_other_pages(self):
        self.save(scope='build')
        self.assertEqual(self.donors(), [])

    def test_starred_worksheets_come_first(self):
        self.save(name='Plain')
        self.save(name='Starred', starred=1)
        self.assertEqual(self.donors()[0]['source']['worksheet_name'], 'Starred')

    def test_source_carries_the_worksheet_it_came_from(self):
        identifier = self.save(name='Spike design')
        source = self.donors()[0]['source']
        self.assertEqual(source['worksheet_id'], identifier)
        self.assertEqual(source['worksheet_name'], 'Spike design')
        self.assertEqual(source['workbench_id'], 'wb-1')
        self.assertFalse(source['starred'])
        self.assertFalse(source['archived'])

    def test_a_computed_index_is_read_without_its_payload(self):
        """Worksheet payloads are heavy; a lookup that rebuilds nothing must not read them."""
        class Spy:
            def __init__(self, db):
                self.db, self.statements = db, []

            def execute(self, sql, *args):
                self.statements.append(sql)
                return self.db.execute(sql, *args)

        self.save()
        self.donors()
        with store.connection() as db:
            spy = Spy(db)
            found = stored_donors(spy, self.owner)
        self.assertTrue(found)
        read = [sql for sql in spy.statements if 'payload' in sql.lower()]
        self.assertEqual(read, [], read)


def reverse_complement(dna):
    return dna.translate(str.maketrans('ACGT', 'TGCA'))[::-1]


def distinct_cds(codons=46):
    """A CDS whose codons are all different, so a protein slice has one home."""
    pool = [codon for codon, amino in sorted(CODON_TABLE.items())
            if amino != '*' and codon != 'ATG']
    return 'ATG' + ''.join(pool[:codons]) + 'TAA'


def reverse_frame_row():
    """An optimised row whose CDS sits on the minus strand of the assembled molecule.

    Returns the row with the prepared assembly it came from.
    """
    forward = assembly(distinct_cds())
    flipped = dict(forward, fragments=[
        dict(fragment, sequence=reverse_complement(fragment['sequence']))
        for fragment in reversed(forward['fragments'])])
    prepared = prepare_assembly(flipped)
    coding = prepared['sequence']
    row = {'strategy': 'design', 'name': 'Reverse design',
           'input_name': 'Construct', 'cds': coding, 'protein': translate(coding),
           'parameters': dict(PARAMETERS), 'assembly': prepared['assembly'],
           'fragment_output': project_fragments(prepared['assembly'], coding)}
    return row, prepared


class ReverseFrameTests(unittest.TestCase):
    """A worksheet whose CDS sits on the minus strand of the assembled molecule."""

    def setUp(self):
        self.row, self.prepared = reverse_frame_row()
        self.protein = self.row['protein']

    def test_the_fixture_really_is_reversed(self):
        self.assertLess(self.prepared['frame'], 0)

    def test_each_donor_covers_the_protein_region_it_actually_encodes(self):
        donors = {found['fragment_name']: found
                  for found in build_index(worksheet_payload([self.row]))['donors']}
        self.assertEqual(sorted(donors), ['Part A', 'Part B'])
        # Part A holds the start of the CDS whichever strand it ends up on, so
        # reading the reverse frame as if it were forward swaps the two.
        places = {}
        for name, found in donors.items():
            self.assertIn(found['protein'], self.protein)
            start = self.protein.index(found['protein'])
            places[name] = (start, start + len(found['protein']))
        self.assertLess(places['Part A'][0], places['Part B'][0])
        self.assertLessEqual(places['Part A'][1], places['Part B'][0])
        covered = sum(end - start for start, end in places.values())
        self.assertGreater(covered, len(self.protein) * 0.9)


class SliceTests(unittest.TestCase):
    def test_slice_translates_to_the_stored_protein(self):
        donors = build_index(worksheet_payload(rows=[optimised_row()]))['donors']
        self.assertTrue(donors)
        for donor in donors:
            self.assertEqual(translate(donor['cds_slice']), donor['protein'])

    def test_slice_is_the_cds_orientation_of_the_donor_dna(self):
        for donor in build_index(worksheet_payload(rows=[optimised_row()]))['donors']:
            physical = donor['dna']
            self.assertTrue(donor['cds_slice'] in physical
                            or reverse_complement(donor['cds_slice']) in physical)

    def test_reverse_frame_donors_store_a_cds_sense_slice(self):
        row, _ = reverse_frame_row()
        donors = build_index(worksheet_payload(rows=[row]))['donors']
        self.assertTrue(donors)
        for donor in donors:
            self.assertEqual(translate(donor['cds_slice']), donor['protein'])
            self.assertIn(reverse_complement(donor['cds_slice']), donor['dna'])

    def test_index_version_is_two(self):
        self.assertEqual(INDEX_VERSION, 2)
        self.assertEqual(build_index({'workspace': {}})['version'], 2)


def chip_for(donor, hit):
    """The chip a donor was taken from."""
    return {'span': (hit['cds_start'], hit['cds_end']),
            'left_overhang': donor['left_overhang'],
            'right_overhang': donor['right_overhang'],
            'length': len(donor['dna'])}


class FitTests(unittest.TestCase):
    def fixture(self):
        donor = build_index(worksheet_payload(rows=[optimised_row()]))['donors'][0]
        hit = match(translate(PLAIN_CDS), [donor])[0]
        return donor, hit

    def test_interior_codons_trims_to_whole_codons(self):
        self.assertEqual(interior_codons((2, 10)), (4, 9))
        self.assertEqual(interior_codons((1, 9)), (1, 9))
        self.assertIsNone(interior_codons((2, 3)))
        self.assertIsNone(interior_codons(None))

    def test_a_matching_donor_fits_its_own_chip(self):
        donor, hit = self.fixture()
        self.assertIsNone(substitution_block(donor, hit, chip_for(donor, hit)))

    def test_different_overhangs_are_named(self):
        donor, hit = self.fixture()
        chip = chip_for(donor, hit) | {'left_overhang': 'AAAA'}
        self.assertIn('fusion overhangs', substitution_block(donor, hit, chip))

    def test_a_different_length_is_named(self):
        donor, hit = self.fixture()
        chip = chip_for(donor, hit) | {'length': 1}
        self.assertIn('different length', substitution_block(donor, hit, chip))

    def test_overhangs_are_named_before_length(self):
        donor, hit = self.fixture()
        chip = chip_for(donor, hit) | {'right_overhang': 'AAAA', 'length': 1}
        self.assertIn('fusion overhangs', substitution_block(donor, hit, chip))

    def test_a_partial_span_is_named(self):
        donor, hit = self.fixture()
        chip = chip_for(donor, hit) | {'span': (1, len(PLAIN_CDS))}
        self.assertIn('different span', substitution_block(donor, hit, chip))

    def test_a_chip_with_no_whole_codons_is_named(self):
        donor, hit = self.fixture()
        for span in (None, (2, 3)):
            chip = chip_for(donor, hit) | {'span': span}
            self.assertIn('no whole codons', substitution_block(donor, hit, chip))
