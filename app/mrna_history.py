"""Reuse history: optimised donors recovered from the user's saved mRNA worksheets.

Pure Python by design. The scientific runtime is unavailable in the web
process, so the genetic code lives here rather than coming from Biopython,
which `coding_analysis` shows may be absent.
"""
from __future__ import annotations

from itertools import product

# Standard genetic code, NCBI translation table 1, in TCAG codon order.
_AMINO_ACIDS = ('FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG')
CODON_TABLE = {''.join(codon): amino_acid
               for codon, amino_acid in zip(product('TCAG', repeat=3), _AMINO_ACIDS)}

# Shorter reuse proposals are common by chance and would make the states noise.
MINIMUM_REUSE_CODONS = 20

# Bump when extraction changes; stored indexes below this are rebuilt on read.
INDEX_VERSION = 1


def translate(dna):
    """Translate whole codons of an upper-case ACGT coding sequence."""
    if len(dna) % 3:
        raise ValueError('Coding sequence length must be a multiple of three.')
    if set(dna) - set('ACGT'):
        raise ValueError('Coding sequence must contain only A, C, G and T.')
    return ''.join(CODON_TABLE[dna[i:i+3]] for i in range(0, len(dna), 3))
