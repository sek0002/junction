"""Topology-aware restriction maps, independent of Golden Gate validation."""
from contextvars import ContextVar
from functools import lru_cache
import hashlib
import json
import re
from threading import Lock
import zlib

try:
    import Bio
    from Bio.Restriction import AllEnzymes
    from Bio.Restriction.Restriction import FormattedSeq
    from Bio.Seq import Seq
except ImportError:  # Keep the existing degraded, translation-free mode usable.
    AllEnzymes = None
    FormattedSeq = object

VERSION = '2:' + Bio.__version__ if AllEnzymes is not None else None
_search_lock = Lock()  # Bio.Restriction stores DNA and results on enzyme classes.


def _scan(sequence, circular):
    """Keep only enzymes with one to three distinct predicted cuts.

    Bio reports the first base after cleavage. Locate the corresponding
    recognition intervals separately, since cleavage can be outside the motif
    and one motif can give two cuts. Signed starts encode strand, 1-based.
    """
    length = len(sequence)
    dna = Seq(sequence)
    formatted = FormattedSeq(dna, linear=not circular)
    enzymes = {}
    with _search_lock:
        results = AllEnzymes.search(dna, linear=not circular)
    for enzyme, positions in results.items():
        # Enzymes with unknown cleavage return motif positions instead of cuts.
        if not positions or enzyme.is_unknown() or enzyme.size > length:
            continue
        cuts = set((p - 1) % length + 1 if circular else p for p in positions)
        if not 1 <= len(cuts) <= 3:
            continue
        name = str(enzyme)
        starts = []
        for start, group in formatted.finditer(enzyme.compsite, enzyme.size):
            forward = bool(group(name))
            offsets = (enzyme.fst5, enzyme.scd5) if forward else (enzyme.fst3, enzyme.scd3)
            # A complete motif at a linear end may have no in-range cut.
            if circular or any((start + d if forward else start - d) in cuts
                               for d in offsets if d is not None):
                starts.append(start if forward else -start)
        enzymes[name] = dict(motif=enzyme.site, size=enzyme.size, starts=starts, cuts=sorted(cuts))
    return dict(biopython=Bio.__version__, linear=not circular, enzymes=enzymes)


@lru_cache(maxsize=1024)
def _packed(sequence, circular):
    data = json.dumps(_scan(sequence, circular), sort_keys=True, separators=(',', ':'))
    return zlib.compress(data.encode(), level=1)


def _key(sequence, circular):
    return hashlib.sha256(bytes([bool(circular)]) + sequence.encode()).digest()


def cache(db, sequence, circular=False):
    if VERSION is None or not sequence:
        return
    sequence = sequence.upper()
    key = _key(sequence, circular)
    if not db.execute('SELECT 1 FROM restriction_maps WHERE digest=?', (key,)).fetchone():
        db.execute('INSERT OR IGNORE INTO restriction_maps VALUES(?,?)',
                   (key, _packed(sequence, bool(circular))))


def cache_fragment(db, sequence, construct):
    cache(db, sequence)
    if construct and construct != sequence:
        cache(db, construct)


def initialize(db):
    """Backfill all stocks, including archived rows. Rebuild after Bio upgrades."""
    db.execute('CREATE TABLE IF NOT EXISTS restriction_maps(digest BLOB PRIMARY KEY, data BLOB NOT NULL)')
    if VERSION is None:
        return
    version = db.execute("SELECT value FROM settings WHERE key='restriction_map_version'").fetchone()
    if not version or version[0] != VERSION:
        db.execute('DELETE FROM restriction_maps')
        db.execute("INSERT OR REPLACE INTO settings VALUES('restriction_map_version',?)", (VERSION,))
    for row in db.execute('SELECT sequence,construct_sequence FROM fragments'):
        cache_fragment(db, *row)
    for row in db.execute('SELECT sequence,circular FROM plasmids'):
        cache(db, *row)


def restriction_map(sequence, circular=False, db=None):
    """Return a fresh map, without writing even on a read-only cache miss."""
    if VERSION is None:
        return None
    sequence = sequence.upper()
    row = db.execute('SELECT data FROM restriction_maps WHERE digest=?',
                     (_key(sequence, circular),)).fetchone() if db is not None else None
    data = row[0] if row else _packed(sequence, bool(circular))
    return json.loads(zlib.decompress(data))


def fragment_maps(db, part):
    result = {'restriction_map': restriction_map(part['sequence'], db=db)}
    construct = part.get('construct_sequence')
    if construct and construct != part['sequence']:
        result['construct_restriction_map'] = restriction_map(construct, db=db)
    return result


GENERATED = 'Junction Bio.Restriction'
CATALOG = {str(e).lower(): str(e) for e in (AllEnzymes or ()) if not e.is_unknown()}
export_selection = ContextVar('export_selection', default=None)


def selection_for(db, user_id):
    row = db.execute('SELECT names FROM user_enzyme_selection WHERE user_id=?', (user_id,)).fetchone()
    if row:
        return frozenset(json.loads(row[0])).intersection(CATALOG.values())
    # Before the first explicit save, retain named choices from both old viewers.
    rows = db.execute('SELECT enzyme FROM user_enzyme_preferences WHERE user_id=?', (user_id,))
    return frozenset(CATALOG[name.lower()] for row in rows for name in row[0].split(' + ') if name.lower() in CATALOG)


def selected_items(mapping):
    resolve = export_selection.get()
    selected = resolve() if resolve else None
    for name, entry in (mapping or {}).get('enzymes', {}).items():
        if (selected is None or name in selected) and 1 <= len(entry.get('cuts') or []) <= 3:
            yield name, entry


def export_features(features):
    """Replace imported enzyme annotations with selected, rescanned sites."""
    if export_selection.get() is None:
        yield from features
        return
    for feature in features:
        kind = str(feature.get('type', '')).lower()
        if kind in ('restriction_site', 'restriction site'):
            continue
        if kind in ('misc_feature', 'misc_binding', 'protein_bind'):
            tags = feature.get('qualifiers') or {}
            if feature.get('enzyme') or tags.get('enzyme'):
                continue
            bound = tags.get('bound_moiety') or []
            label = (bound[0] if isinstance(bound, list) and bound else bound) or feature.get('label')
            if re.sub(r'\s+(?:(?:recognition|restriction|cut) )?site$', '', str(label).strip().lower()) in CATALOG:
                continue
        yield feature


def genbank_sites(mapping, length):
    """Keep origin joins intact and preserve the orientation of each site."""
    for name, data in selected_items(mapping):
        cuts = ', '.join(map(str, data['cuts']))
        notes = [f"{GENERATED} {mapping['biopython']} {data['motif']}",
                 f"First bases after cuts (1-based) {cuts}"]
        for position in data['starts']:
            start = abs(position)
            end = start + data['size'] - 1
            location = str(start) if end == start else f'{start}..{end}'
            if end > length:
                location = f'join({start}..{length},1..{end-length})'
            if position < 0:
                location = f'complement({location})'
            yield dict(type='misc_binding', raw_location=location, label=name,
                       qualifiers={'bound_moiety': [name], 'note': notes})


def summary(mapping):
    return ', '.join(f"{name} ({len(data['cuts'])})" for name, data in selected_items(mapping))


def restriction_rows(mapping):
    """Group positions by enzyme and strand for tabular interchange."""
    for name, data in selected_items(mapping):
        starts = data['starts']
        cuts = data['cuts']
        yield [name, len(cuts), data['motif'], ', '.join(str(p) for p in starts if p > 0),
               ', '.join(str(-p) for p in starts if p < 0), ', '.join(map(str, cuts))]


HEADERS = ['Enzyme', 'Cuts', 'Recognition motif', 'Forward starts (1-based)',
           'Reverse starts (1-based)', 'First bases after cuts (1-based)']
