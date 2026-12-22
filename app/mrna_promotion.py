"""Promote an optimised donor from a private worksheet into the shared fragment library.

The library is shared and worksheets are private, so everything written here is a
fact about the DNA itself. Nothing names the worksheet, its workbench or its owner.
"""
import hashlib
import json
from datetime import datetime, timezone
from uuid import uuid4

from . import database as store, restrictions
from .version import VERSION

SPECIES = {'homo-sapiens': 'Human', 'mus-musculus': 'Mouse'}
METHODS = {'cai': 'MaxCAI', 'tai': 'MaxtAI'}
IMPORT_NAME = 'Optimised mRNA donor'


def default_name(donor):
    parameters = donor.get('parameters') or {}
    organism, objective = parameters.get('organism', ''), parameters.get('objective', '')
    setting = ' '.join(part for part in (SPECIES.get(organism, organism), METHODS.get(objective, objective)) if part)
    name = (donor.get('fragment_name') or '').strip() or 'Optimised donor'
    return f'{name} · {setting}' if setting else name


def parameters_digest(parameters):
    return hashlib.sha256(json.dumps(parameters, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def split_dna(db, donor):
    """(sequence, construct_sequence) for the promoted row, split like its source stock."""
    dna = donor['dna']
    original = db.execute('SELECT sequence,construct_sequence FROM fragments WHERE id=?',
                          (donor.get('fragment_id'),)).fetchone()
    if original and original['construct_sequence'] and original['sequence']:
        construct, insert = original['construct_sequence'], original['sequence']
        if construct.count(insert) == 1 and len(construct) == len(dna):
            offset = construct.index(insert)
            return dna[offset:offset + len(insert)], dna
    return dna, ''


def existing(db, dna):
    """An active stock already holding this physical DNA: its construct if it has one, else its sequence.

    Mirrors the reuse lookup's definition of physical DNA and its preference for
    a promoted row, so the row linked here is the row that lookup will find.
    """
    rows = db.execute(
        "SELECT * FROM fragments WHERE "+store.ACTIVE_FRAGMENTS+
        " AND "+store.PHYSICAL_DNA+"=? ORDER BY id",
        (dna,)).fetchall()
    for row in rows:
        try:
            if (json.loads(row['custom_metadata'] or '{}') or {}).get('optimised'):
                return row
        except (ValueError, AttributeError):
            pass
    return rows[0] if rows else None


def promote(db, donor, name):
    """Put the donor's DNA in the library, or link to the stock that already holds it."""
    dna = donor['dna']
    found = existing(db, dna)
    if found:
        return {'id': found['id'], 'created': False, 'name': found['name'],
                'sequence': found['sequence'], 'construct_sequence': found['construct_sequence']}
    sequence, construct = split_dna(db, donor)
    parameters = donor.get('parameters') or {}
    metadata = {'stock_id': str(uuid4()), 'source_filename': '', 'linked_fragment_id': None,
                'linked_fragment_name': '', 'features': [],
                'optimised': {'source_fragment_id': donor.get('fragment_id'),
                              'organism': parameters.get('organism', ''),
                              'objective': parameters.get('objective', ''),
                              'parameters_sha256': parameters_digest(parameters),
                              'app_version': VERSION,
                              'promoted_at': datetime.now(timezone.utc).isoformat(timespec='seconds')}}
    digest = hashlib.sha256(dna.encode()).hexdigest()
    source = db.execute("SELECT id FROM imports WHERE kind='mrna' AND digest=?", (digest,)).fetchone()
    source_id = source['id'] if source else db.execute(
        'INSERT INTO imports(filename,digest,kind,row_count) VALUES(?,?,?,?)',
        (IMPORT_NAME, digest, 'mrna', 1)).lastrowid
    identifier = db.execute('''INSERT INTO fragments(name,plate_id,well,location,sequence,construct_sequence,stock_ng_ul,
        stock_saved,yield_locked,concentration_basis,default_stock_ng_ul,default_concentration_basis,custom_metadata,source_id)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)''',
        (name, '', '', '', sequence, construct, None, 0, 0, 'unknown', None, 'unknown',
         json.dumps(metadata, ensure_ascii=False), source_id)).lastrowid
    restrictions.cache_fragment(db, sequence, construct)
    return {'id': identifier, 'created': True, 'name': name, 'sequence': sequence,
            'construct_sequence': construct}


def family(fragments):
    """Optimisation lineage of the given rows, as a reverse lookup on source_fragment_id.

    Nothing is stored on the original, so archiving either row leaves no dangling
    pointer. Rows in no lineage are absent. A source not among `fragments` (archived
    or deleted) still marks its optimised rows, with name None.
    """
    by_id = {row['id']: row for row in fragments}
    result = {}
    for row in fragments:
        optimised = (row.get('custom_metadata') or {}).get('optimised')
        if not isinstance(optimised, dict):
            continue
        source = optimised.get('source_fragment_id')
        if source is None:
            continue  # nothing to point at, so no lineage to show
        original = by_id.get(source)
        result.setdefault(source, {'optimised_versions': 0, 'optimised_from': None})['optimised_versions'] += 1
        result.setdefault(row['id'], {'optimised_versions': 0, 'optimised_from': None})['optimised_from'] = {
            'id': source, 'name': original['name'] if original else None,
            'organism': optimised.get('organism', ''), 'objective': optimised.get('objective', '')}
    return result
