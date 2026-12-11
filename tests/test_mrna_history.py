"""Optimised donor history: translation, extraction, matching and storage."""
import unittest

from app.mrna_history import CODON_TABLE, INDEX_VERSION, MINIMUM_REUSE_CODONS, translate


class TranslationTests(unittest.TestCase):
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
        self.assertEqual(INDEX_VERSION, 1)


if __name__ == '__main__':
    unittest.main()
