"""Check the inventory, file and export boundaries against Biopython."""
import csv
import io
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile

from Bio import SeqIO
from Bio.Restriction import BsaI, EcoRI, BcgI
from Bio.Seq import Seq
from openpyxl import load_workbook

from app import database as store, restrictions
from app.exports import genbank_bytes, parse_genbank
from app.imports import import_plate, parse_plate
from app.main import app
from auth_client import AuthenticatedClient


class RestrictionTests(unittest.TestCase):
    def test_recognition_starts_are_not_cuts(self):
        sequence = 'AAAAAAGAGACCGAATTCGGTCTC'
        enzymes = restrictions.restriction_map(sequence)['enzymes']
        self.assertEqual(enzymes['BsaI']['starts'], [-7])
        self.assertEqual(enzymes['BsaI']['cuts'], BsaI.search(Seq(sequence), linear=True))
        self.assertEqual(enzymes['EcoRI']['starts'], [13])
        self.assertEqual(enzymes['EcoRI']['cuts'], [14])
        self.assertEqual(enzymes['BsaI']['cuts'], [2])
        sequence = 'A'*30+'CGA'+'A'*6+'TGC'+'A'*30
        sites = restrictions.restriction_map(sequence)['enzymes']['BcgI']
        self.assertEqual(sites['starts'], [31])
        self.assertEqual(sites['cuts'], BcgI.search(Seq(sequence)))
        self.assertEqual(len(sites['cuts']), 2)

    def test_only_one_to_three_cutters_survive_in_maps_and_exports(self):
        for n in range(5):
            seq = 'AAAA' + 'GAATTCAAAA' * n
            mapping = restrictions.restriction_map(seq)
            for entry in mapping['enzymes'].values():
                self.assertIn(len(entry['cuts']), [1, 2, 3])
                self.assertTrue(entry['starts'])
            keep = 1 <= n <= 3
            self.assertEqual('EcoRI' in mapping['enzymes'], keep)
            self.assertEqual('EcoRI' in restrictions.summary(mapping), keep)
            self.assertEqual(b'/label="EcoRI"' in genbank_bytes('test',seq,circular=False), keep)
        self.assertNotIn('BsaI', restrictions.restriction_map('GGTCTC')['enzymes'])

    def test_origin_and_strand_round_trip(self):
        dna = 'AATTC' + 'A'*12 + 'GAGACC' + 'G'
        self.assertNotIn('EcoRI', restrictions.restriction_map(dna)['enzymes'])
        mapping = restrictions.restriction_map(dna, True)
        self.assertEqual(mapping['enzymes']['EcoRI']['starts'], [len(dna)])
        self.assertEqual(mapping['enzymes']['EcoRI']['cuts'], EcoRI.search(Seq(dna), linear=False))
        data = genbank_bytes('circle', dna, [dict(type='gene', label='Kept', start=0, end=4)])
        record = SeqIO.read(io.StringIO(data.decode()), 'genbank')
        by_name = {f.qualifiers['label'][0]:f for f in record.features if 'label' in f.qualifiers}
        self.assertEqual(str(by_name['EcoRI'].extract(record.seq)), 'GAATTC')
        self.assertEqual(str(by_name['BsaI'].extract(record.seq)), 'GGTCTC')
        self.assertEqual(by_name['BsaI'].location.strand, -1)
        parsed = parse_genbank(data.decode())[0]
        self.assertEqual([f['label'] for f in parsed['features']], ['source', 'Kept'])
        self.assertEqual(genbank_bytes('circle', dna, parsed['features']).count(b'/label="EcoRI"'), 1)
        self.assertNotIn(b'/label="EcoRI"', genbank_bytes('line', dna, parsed['features'], False))


class InventoryRestrictionTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        env = patch.dict(os.environ, GOLDEN_GATE_DB=str(Path(folder.name)/'test.sqlite3'))
        env.start()
        self.addCleanup(env.stop)
        store.initialize()
        self.client = AuthenticatedClient(app)
        self.addCleanup(self.client.close)

    def test_existing_archived_inventory_and_cache_reuse(self):
        with store.connection() as db:
            db.execute("INSERT INTO fragments(name,sequence,archived_at) VALUES('old','GAATTC','yesterday')")
            db.execute("INSERT INTO plasmids(name,sequence,circular) VALUES('circle','GAATTC',1)")
        store.initialize()
        with patch.object(restrictions, '_packed', side_effect=AssertionError('unexpected rescan')):
            store.initialize()
            with store.connection() as db:
                self.assertEqual(db.execute('SELECT count(*) FROM restriction_maps').fetchone()[0], 2)
                self.assertTrue(restrictions.restriction_map('GAATTC', db=db)['linear'])
                self.assertFalse(restrictions.restriction_map('GAATTC', True, db)['linear'])

    def test_multirecord_topology_changes_and_fragment_import(self):
        response = self.client.post('/api/uploads/plasmid?topology=circular',
            files={'file':('test.fa','>first\nAATTCAAAAG\n>second\nAAAAAAA\n')})
        self.assertEqual(response.status_code, 200, response.text)
        one, two = response.json()['ids']
        path = f'/api/plasmids/{one}'
        self.assertIn('EcoRI', self.client.get(path).json()['restriction_map']['enzymes'])
        self.assertNotIn('EcoRI', self.client.get(f'/api/plasmids/{two}').json()['restriction_map']['enzymes'])
        changed = self.client.patch(path, json={'circular':False}).json()['restriction_map']
        self.assertTrue(changed['linear'])
        self.assertNotIn('EcoRI', changed['enzymes'])
        self.assertNotIn(b'/label="EcoRI"', self.client.get(path+'/genbank').content)
        result = self.client.post('/api/uploads/custom', json={'rows':[{'name':'test','sequence':'AATTCAAAAG'}]})
        fragment = self.client.get('/api/fragments/'+str(result.json()['ids'][0])).json()
        self.assertEqual(fragment['restriction_map'], changed)

    def test_imported_sites_cannot_bypass_selection_or_hide_genes(self):
        with store.connection() as db:
            import json
            features = [
                dict(type='misc_binding', label='BamHI site', start=0, end=6),
                dict(type='restriction_site', label='EcoRI', start=6, end=12),
                dict(type='gene', label='BamHI', start=0, end=14)]
            pid = db.execute("INSERT INTO plasmids(name,sequence,circular,features) VALUES(?,?,?,?)",
                             ('test','GGATCCGAATTCAAAAA',1,json.dumps(features))).lastrowid
        self.client.put('/api/workspace/restriction-selection', json={'names':['EcoRI']})
        gb = self.client.get(f'/api/plasmids/{pid}/genbank').content
        self.assertNotIn(b'BamHI site', gb)
        self.assertIn(b'/label="BamHI"', gb)
        self.assertEqual(gb.count(b'/label="EcoRI"'), 1)

    def test_plate_exports_keep_construct_separate(self):
        self.assertEqual(self.client.put('/api/workspace/restriction-selection', json={'names':['EcoRI']}).status_code, 200)
        content = b'Name,Plate ID,Well,Sequence,Construct sequence\nPart,Test,A1,AAAAAA,GAATTCAAAAAA\n'
        import_plate(content, 'test.csv')
        with store.connection() as db:
            self.assertEqual(db.execute('SELECT count(*) FROM restriction_maps').fetchone()[0], 2)
        path = '/api/fragments/1'
        part = self.client.get(path+'/details').json()
        self.assertNotIn('EcoRI', part['restriction_map']['enzymes'])
        self.assertIn('EcoRI', part['construct_restriction_map']['enzymes'])
        self.assertNotIn(b'/label="EcoRI"', self.client.get(path+'/genbank').content)
        gb = self.client.get(path+'/genbank?kind=construct_sequence').content
        self.assertIn(b'/label="EcoRI"', gb)
        self.assertIn(b'linear', gb.splitlines()[0])
        raw = self.client.get('/api/plates/export?plate_id=Test').content
        self.assertIn(b'EcoRI (1)', raw)
        self.assertEqual(parse_plate(raw, 'test.csv')[0]['sequence'], 'AAAAAA')
        url = '/api/plates/well-list?plate_id=Test&format='
        with ZipFile(io.BytesIO(self.client.get(url+'csv').content)) as archive:
            rows = list(csv.reader(io.StringIO(archive.read('restriction-sites.csv').decode('utf-8-sig'))))
        self.assertEqual([r[4] for r in rows[1:]], ['EcoRI'])
        self.assertIn(['Test','A1','Part','Construct','EcoRI','1','GAATTC','1','','2'], rows)
        book = load_workbook(io.BytesIO(self.client.get(url+'xlsx').content))
        self.assertIn(('Test','A1','Part','Construct','EcoRI',1,'GAATTC','1',None,'2'),
                      list(book['Restriction sites'].values))
