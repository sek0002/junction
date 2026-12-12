"""Reuse history: optimised donors recovered from the user's saved mRNA worksheets.

Pure Python by design. The scientific runtime is unavailable in the web
process, so the genetic code lives here rather than coming from Biopython,
which `coding_analysis` shows may be absent.
"""
from __future__ import annotations

import json
from itertools import product

# Standard genetic code, NCBI translation table 1, in TCAG codon order.
_AMINO_ACIDS = ('FFLLSSSSYY**CC*WLLLLPPPPHHQQRRRRIIIMTTTTNNKKSSRRVVVVAAAADDEEGGGG')
CODON_TABLE = {''.join(codon): amino_acid
               for codon, amino_acid in zip(product('TCAG', repeat=3), _AMINO_ACIDS)}

# Shorter reuse proposals are common by chance and would make the states noise.
MINIMUM_REUSE_CODONS = 20

# Version 2 added each donor's CDS-sense DNA (`cds_slice`).
# Bump when extraction changes; stored indexes below this are rebuilt on read.
INDEX_VERSION = 2


def translate(dna):
    """Translate whole codons of an upper-case ACGT coding sequence."""
    if len(dna) % 3:
        raise ValueError('Coding sequence length must be a multiple of three.')
    if set(dna) - set('ACGT'):
        raise ValueError('Coding sequence must contain only A, C, G and T.')
    return ''.join(CODON_TABLE[dna[i:i+3]] for i in range(0, len(dna), 3))


def _row_donors(row):
    """The reusable donors of one optimised result row.

    Donors tile the coding sequence in assembly order, so each one's reading
    offset is the running total of its predecessors' shares — exact, and
    without searching for a slice that may occur more than once.
    """
    output = row.get('fragment_output')
    if not output or not output.get('junctions_preserved'):
        return []
    cds = row['cds']
    fragments = output['fragments']
    shares = [sum(end - start + 1 for start, end in fragment.get('cds_regions') or [])
              for fragment in fragments]
    # Donors meet at an overhang that belongs to neither span: it is the
    # junction codons' territory, preserved rather than reused. Its width comes
    # from the donor itself, so this holds for any enzyme's overhang length.
    offsets, running, started = [], 0, False
    for fragment, share in zip(fragments, shares):
        if share and started:
            running += len(fragment.get('left_overhang') or '')
        offsets.append(running)
        running += share
        started = started or bool(share)
    if running != len(cds):
        raise ValueError('Donor coding spans do not account for the whole sequence.')
    reverse = output.get('frame', 1) < 0
    donors = []
    for fragment, share, placed in zip(fragments, shares, offsets):
        offset = len(cds) - placed - share if reverse else placed
        first = -(-offset // 3)             # first codon wholly inside the donor
        last = (offset + share) // 3        # one past the last such codon
        if last <= first:
            continue
        cds_slice = cds[first * 3:last * 3]
        protein = translate(cds_slice)
        if len(protein) < MINIMUM_REUSE_CODONS:
            continue
        donors.append({
            'fragment_id': fragment.get('id'), 'fragment_name': fragment.get('name', ''),
            'protein': protein, 'cds_slice': cds_slice, 'dna': fragment['sequence'],
            'left_overhang': fragment.get('left_overhang', ''),
            'right_overhang': fragment.get('right_overhang', ''),
            'parameters': row.get('parameters') or {},
            'input_name': row.get('input_name', ''),
            'candidate_name': row.get('name', ''),
            'changed_nt': fragment.get('changed_nt', 0)})
    return donors


def build_index(payload):
    """The reusable donors of a saved worksheet, newest row order preserved.

    Never raises: an unreadable worksheet is an empty index, because this runs
    while answering a request and a bad row must not cost the user the rest.
    """
    try:
        rows = payload['workspace']['mrna']['result']['rows'] or []
    except (AttributeError, KeyError, TypeError):
        rows = []
    donors, seen = [], set()
    for row in rows:
        try:
            if not isinstance(row, dict) or row.get('strategy') == 'input' or row.get('benchmark'):
                continue
            for donor in _row_donors(row):
                key = (donor['fragment_id'], donor['dna'])
                if key not in seen:
                    seen.add(key)
                    donors.append(donor)
        except (ValueError, KeyError, TypeError, IndexError):
            continue
    return {'version': INDEX_VERSION, 'donors': donors}


# Parameters whose value cannot change the optimised DNA. Every parameter the
# optimiser takes today can, so this is empty; a future one that only affects
# presentation belongs here, and reuse decisions cite this set rather than
# re-deciding what counts as a meaningful difference.
NON_DNA_PARAMETERS = frozenset()


def match(protein, donors, *, minimum_codons=MINIMUM_REUSE_CODONS):
    """Where each donor's protein region occurs in this input's protein.

    Occurrences of one donor are non-overlapping: a donor that tiles a
    repetitive protein would otherwise be proposed at every offset, which is
    noise rather than a choice. A region that genuinely recurs is still
    reported at each place it recurs.
    """
    found = []
    for donor in donors:
        region = donor.get('protein') or ''
        if len(region) < minimum_codons:
            continue
        at = protein.find(region)
        while at >= 0:
            start, end = at + 1, at + len(region)
            found.append({'donor': donor, 'codon_start': start, 'codon_end': end,
                          'cds_start': start * 3 - 2, 'cds_end': end * 3})
            at = protein.find(region, at + len(region))
    found.sort(key=lambda hit: (-len(hit['donor']['protein']), hit['cds_start']))
    return found


# Why a donor cannot replace an assembly fragment. User-facing and consumed
# verbatim by the browser, so later code cites these rather than restating them.
BLOCK_NO_CODONS = 'This donor contributes no whole codons to the coding sequence.'
BLOCK_DIFFERENT_SPAN = 'The optimised fragment covers a different span of this donor.'
BLOCK_DIFFERENT_OVERHANGS = 'The optimised fragment has different fusion overhangs.'
BLOCK_DIFFERENT_LENGTH = 'The optimised fragment is a different length.'


def interior_codons(span):
    """The whole-codon sub-range of a 1-based inclusive CDS span, or None."""
    if span is None:
        return None
    start, end = span
    first = start + (-(start - 1)) % 3      # first nucleotide opening a codon
    last = end - end % 3                    # last nucleotide closing a codon
    return (first, last) if last > first else None


def substitution_block(donor, hit, chip):
    """Why this donor cannot replace that assembly fragment, or None when it can.

    Overhangs are checked before length so a genuinely incompatible fragment is
    named as incompatible rather than as the wrong size.
    """
    interior = interior_codons(chip.get('span'))
    if interior is None:
        return BLOCK_NO_CODONS
    if (hit['cds_start'], hit['cds_end']) != interior:
        return BLOCK_DIFFERENT_SPAN
    if (chip['left_overhang'] != donor['left_overhang']
            or chip['right_overhang'] != donor['right_overhang']):
        return BLOCK_DIFFERENT_OVERHANGS
    if len(donor['dna']) != chip['length']:
        return BLOCK_DIFFERENT_LENGTH
    return None


def settings_differences(stored, current):
    """Named optimisation parameters that differ and could change the DNA.

    Compared field by field against the optimiser's own defaults, so a
    worksheet saved before a parameter existed reads as agreeing with it
    rather than as a difference the user cannot act on.
    """
    from app.mrna import Parameters  # late: app.mrna imports this module.
    defaults = Parameters().model_dump()
    stored, current = stored or {}, current or {}
    return sorted(name for name, default in defaults.items()
                  if name not in NON_DNA_PARAMETERS
                  and stored.get(name, default) != current.get(name, default))


def stored_donors(db, owner):
    """Every reusable donor from this user's saved mRNA worksheets.

    The index is computed on first read rather than at save time: saving is on
    the user's critical path and most worksheets are never looked up for reuse.
    Live worksheets come before archived ones and starred before the rest, so a
    caller can present them in that order without sorting again.
    """
    rows = db.execute(
        'SELECT id,name,workbench_id,starred,archived_at,updated_at,donor_index'
        " FROM saved_worksheets WHERE user_id=? AND scope='mrna'"
        ' ORDER BY archived_at IS NOT NULL,starred DESC,updated_at DESC', (owner,)).fetchall()
    indexes, stale = {}, []
    for row in rows:
        index = None
        if row['donor_index']:
            try:
                index = json.loads(row['donor_index'])
            except ValueError:
                index = None
        if isinstance(index, dict) and index.get('version', 0) >= INDEX_VERSION:
            indexes[row['id']] = index
        else:
            stale.append(row['id'])
    # Payloads are heavy — up to 160 result rows each — so they are read only for
    # the worksheets that actually need rebuilding, which on the usual lookup is
    # none of them. Reading them all would undo the point of storing an index.
    for position in range(0, len(stale), 200):
        chunk = stale[position:position+200]
        marks = ','.join('?'*len(chunk))
        for row in db.execute(
                f'SELECT id,payload FROM saved_worksheets WHERE id IN ({marks})', chunk).fetchall():
            try:
                payload = json.loads(row['payload'])
            except ValueError:
                payload = {}
            indexes[row['id']] = index = build_index(payload)
            db.execute('UPDATE saved_worksheets SET donor_index=? WHERE id=?',
                       (json.dumps(index), row['id']))
    donors = []
    for row in rows:
        index = indexes.get(row['id'])
        if not index:
            continue
        source = {'worksheet_id': row['id'], 'worksheet_name': row['name'],
                  'workbench_id': row['workbench_id'], 'starred': bool(row['starred']),
                  'archived': row['archived_at'] is not None,
                  'updated_at': row['updated_at']}
        for donor in index.get('donors') or []:
            donors.append(dict(donor, source=source))
    return donors
