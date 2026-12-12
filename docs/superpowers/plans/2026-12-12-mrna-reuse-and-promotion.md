# mRNA Reuse — Reuse and Promotion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a user drop an already-optimised donor's DNA into a new mRNA input, lock that region so the optimiser leaves it alone, promote the donor into the fragment library as a real row, and see on the Fragments page which rows are optimised versions of which.

**Architecture:** The donor index gains the matched region's DNA in CDS orientation, so a reuse answer carries everything a substitution needs. Pure fit rules in `app/mrna_history.py` decide whether a donor can replace a given assembly chip, and the lookup endpoint reports that decision with a named reason when it cannot. A new `app/mrna_promotion.py` owns the one write this feature makes to the shared library — insert-or-link a location-less fragment row carrying `optimised` metadata — and the reverse lookup on `source_fragment_id` that marks a family. On the page, the chips and band open a reuse panel listing each region with its state and its actions; substitution is done client-side and re-prepared through the existing assembly preview.

**Tech Stack:** Python 3.13, FastAPI, Pydantic v2, SQLite; vanilla ES modules in `app/static`; `unittest` + `fastapi.testclient` for Python, `node --test` for browser modules.

**Spec:** `docs/superpowers/specs/2026-12-11-mrna-fragment-reuse-design.md`

This plan covers **part 2 of 3** from the spec's Sequencing section. Part 1
(`docs/superpowers/plans/2026-12-11-mrna-reuse-history-and-matching.md`) is
merged at `8ecc585`. Part 3 — absorption in the upload preview and the family
in fragment searches — gets its own plan.

**Carried to part 3, deliberately.** The spec's *Add to build list* action
needs a whole `AssemblyRequest`, so it belongs with part 3's Assembly-search
work rather than here; *Add to assemble* is on the mRNA page and is built in
Task 7. `FragmentSearch.badge()`, which the Assembly and mRNA assemble
searches render, is untouched: part 2 marks the family on the Fragments page
only, which is what the spec's sequencing assigns it.

## Global Constraints

- `app/mrna_history.py` must keep importing only from `app.mrna_fragments`
  and `app.sequence_engine`. `mrnarchitect` is not available in the web
  process; `app/mrna_promotion.py` may import `app.database` and
  `app.version` and nothing scientific.
- No Biopython dependency in either module. `app/mrna_restrictions.py`
  imports `Bio` lazily and `check_cds_exclusions` needs `mrnarchitect` only
  when `avoid_manufacture_restriction_sites` is set; Task 8 must degrade,
  not raise, when either is absent.
- Interface text says **"reuse"**, **"already optimised"** and
  **"optimised version"**, never "match" — `mrna_matching.py` owns that word
  on this screen.
- Minimum reuse length stays **20 codons** (`MINIMUM_REUSE_CODONS`).
- `INDEX_VERSION` becomes **2** in Task 1. `stored_donors` already rebuilds
  any index below `INDEX_VERSION`; nothing else may trigger a rebuild.
- Promotion writes `plate_id=''` and `well=''`. It must never copy the
  original fragment's plate, well or location onto the promoted row.
- Promotion records only facts about the DNA —
  `{source_fragment_id, organism, objective, parameters_sha256, app_version,
  promoted_at}` under `custom_metadata.optimised`. It must never record the
  worksheet's id, name or workbench.
- Promotion requires `can_upload`. `auth.write_permission` returns `None`
  for everything under `/api/mrna/`, so the new rule must be added **above**
  that line or the endpoint is unguarded.
- Reuse itself requires no permission: a user without `can_upload` sees
  every state, every card and can substitute, and only promotion is refused.
- Do not bump `app/version.py`. Per `AGENTS.md` one minor bump covers the
  whole feature and belongs with part 3. Static `?v=` cache tokens in
  `app/static/index.html` are not the app version and **are** bumped for
  each file this plan changes.

## Review Focus

- **A worksheet indexed by part 1** carries `version: 1` and no `cds_slice`.
  The first lookup after this release rebuilds it rather than offering a
  substitution with no DNA behind it. Covered in Task 1.
- **A donor that encodes the right protein but does not fit** — different
  fusion overhangs, a different length, or a span that covers only part of
  the chip. The entry is still shown, its substitute action is withheld, and
  the card names which of the two reasons applies. Covered in Task 2.
- **A promoted donor whose source library row has been archived or deleted.**
  Promotion still succeeds, keeps `source_fragment_id` for the record, and
  falls back to storing the whole optimised DNA as `sequence` with an empty
  `construct_sequence`. Covered in Task 4.
- **The same optimised DNA promoted twice**, from a second worksheet or by a
  colleague. The second promotion returns the existing row instead of
  inserting a location-less duplicate, and does not overwrite the first
  row's `optimised` metadata. Covered in Task 4.
- **A user without `can_upload`** reaching the promotion endpoint directly.
  It answers 403 and writes nothing, and the page's promote buttons are
  disabled rather than hidden. Covered in Tasks 4 and 7.
- **A worksheet holding several optimised candidates of one fragment** —
  the ordinary case, since a batch runs up to three candidates per record.
  They collapse into one entry whose versions the user can tell apart,
  never into several cards that render identically. Covered in Task 3,
  found in live use against part 1. Part 1's fixtures were all single-row
  worksheets, so no existing test exercises it.

---

### Task 1: The matched region's DNA in the index

**Files:**
- Modify: `app/mrna_history.py`
- Test: `tests/test_mrna_history.py`

**Interfaces:**
- Consumes: `translate`, `_row_donors`, `build_index` as part 1 left them.
- Produces: `INDEX_VERSION = 2`; every donor entry gains
  `'cds_slice': str`, the donor's interior whole-codon DNA **in CDS
  orientation** — `len(cds_slice) == 3 * len(protein)` and
  `translate(cds_slice) == protein`.

`dna` is the physical donor strand, which for a reverse-orientation donor is
the reverse complement of its CDS contribution. Substituting into a pasted
CDS splices codons in CDS orientation, so the slice is stored rather than
recomputed from `dna` at lookup time, where the frame is no longer known.

- [ ] **Step 1: Write the failing test**

```python
class SliceTests(unittest.TestCase):
    def test_slice_translates_to_the_stored_protein(self):
        for donor in build_index(worksheet_payload(rows=[optimised_row()]))['donors']:
            self.assertEqual(translate(donor['cds_slice']), donor['protein'])

    def test_slice_is_the_cds_orientation_of_the_donor_dna(self):
        for donor in build_index(worksheet_payload(rows=[optimised_row()]))['donors']:
            physical = donor['dna']
            self.assertTrue(donor['cds_slice'] in physical
                            or reverse_complement(donor['cds_slice']) in physical)

    def test_reverse_frame_donors_store_a_cds_sense_slice(self):
        # ReverseFrameTests already builds a negative-frame worksheet; reuse it.
        index = build_index(worksheet_payload(rows=[reverse_frame_row()]))
        for donor in index['donors']:
            self.assertEqual(translate(donor['cds_slice']), donor['protein'])

    def test_index_version_is_two(self):
        self.assertEqual(INDEX_VERSION, 2)
        self.assertEqual(build_index({'workspace': {}})['version'], 2)
```

Add `reverse_frame_row()` beside `distinct_cds()` by lifting the row that
`ReverseFrameTests` builds inline, so both classes use one fixture.

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: FAIL — `KeyError: 'cds_slice'`

- [ ] **Step 3: Add `cds_slice` to each donor and set `INDEX_VERSION = 2`**

In `_row_donors`, `cds[first * 3:last * 3]` is already computed to produce
`protein`; store that same string as `cds_slice`.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: PASS

- [ ] **Step 5: Add the stale-index test and verify it passes**

```python
    def test_part_one_indexes_are_rebuilt(self):
        identifier = self.save_worksheet(worksheet_payload(rows=[optimised_row()]))
        self.write_index(identifier, {'version': 1, 'donors': [{'protein': 'M' * 25}]})
        self.assertTrue(all('cds_slice' in d for d in stored_donors(self.db, self.owner)))
```

in `StoredDonorTests`, using its existing helpers.

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/mrna_history.py tests/test_mrna_history.py
git commit -m "feat: store each reusable donor's CDS-sense DNA"
```

---

### Task 2: Whether a donor can replace a chip

**Files:**
- Modify: `app/mrna_history.py`
- Test: `tests/test_mrna_history.py`

**Interfaces:**
- Consumes: nothing beyond Task 1.
- Produces, both pure:
  - `interior_codons(span: tuple[int, int] | None) -> tuple[int, int] | None`
    — the whole-codon sub-range of a 1-based inclusive CDS span, or `None`
    when the span holds no whole codon.
  - `substitution_block(donor: dict, hit: dict, chip: dict) -> str | None`
    — why this donor cannot replace that assembly fragment, or `None` when
    it can. `hit` is a `match()` result; `chip` is
    `{'span': tuple | None, 'left_overhang': str, 'right_overhang': str,
    'length': int}` describing the fragment in the input being looked up.

The reasons are user-facing sentences and are fixed here so the endpoint and
the browser module do not each invent their own:

| Condition | Reason |
|---|---|
| `chip['span']` is `None`, or `interior_codons` is `None` | `'This donor contributes no whole codons to the coding sequence.'` |
| the hit's `(cds_start, cds_end)` is not exactly the chip's interior codons | `'The optimised fragment covers a different span of this donor.'` |
| either overhang differs from the donor's stored overhang | `'The optimised fragment has different fusion overhangs.'` |
| `len(donor['dna']) != chip['length']` | `'The optimised fragment is a different length.'` |

Overhangs are checked before length so a genuinely incompatible fragment is
named as incompatible rather than as the wrong size.

- [ ] **Step 1: Write the failing test**

```python
class FitTests(unittest.TestCase):
    def test_interior_codons_trims_to_whole_codons(self):
        self.assertEqual(interior_codons((2, 10)), (4, 9))
        self.assertEqual(interior_codons((1, 9)), (1, 9))
        self.assertIsNone(interior_codons((2, 3)))
        self.assertIsNone(interior_codons(None))

    def test_a_matching_donor_fits_its_own_chip(self):
        donor = build_index(worksheet_payload(rows=[optimised_row()]))['donors'][0]
        hit = match(translate(PLAIN_CDS), [donor])[0]
        self.assertIsNone(substitution_block(donor, hit, chip_for(donor, hit)))

    def test_different_overhangs_are_named(self):
        donor = build_index(worksheet_payload(rows=[optimised_row()]))['donors'][0]
        hit = match(translate(PLAIN_CDS), [donor])[0]
        chip = chip_for(donor, hit) | {'left_overhang': 'AAAA'}
        self.assertIn('fusion overhangs', substitution_block(donor, hit, chip))

    def test_a_different_length_is_named(self):
        donor = build_index(worksheet_payload(rows=[optimised_row()]))['donors'][0]
        hit = match(translate(PLAIN_CDS), [donor])[0]
        chip = chip_for(donor, hit) | {'length': 1}
        self.assertIn('different length', substitution_block(donor, hit, chip))

    def test_a_partial_span_is_named(self):
        donor = build_index(worksheet_payload(rows=[optimised_row()]))['donors'][0]
        hit = match(translate(PLAIN_CDS), [donor])[0]
        chip = chip_for(donor, hit) | {'span': (1, len(PLAIN_CDS))}
        self.assertIn('different span', substitution_block(donor, hit, chip))

    def test_a_chip_with_no_whole_codons_is_named(self):
        donor = build_index(worksheet_payload(rows=[optimised_row()]))['donors'][0]
        hit = match(translate(PLAIN_CDS), [donor])[0]
        chip = chip_for(donor, hit) | {'span': None}
        self.assertIn('no whole codons', substitution_block(donor, hit, chip))
```

`chip_for(donor, hit)` is a module-level helper in the test file returning
`{'span': (hit['cds_start'], hit['cds_end']), 'left_overhang':
donor['left_overhang'], 'right_overhang': donor['right_overhang'],
'length': len(donor['dna'])}` — the chip a donor was taken from.

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: FAIL — `interior_codons` not defined

- [ ] **Step 3: Implement `interior_codons` and `substitution_block` in `app/mrna_history.py`**

Reasons are returned in the table's order. Module-level constants for the
four sentences, so Task 8 and the browser module can cite them rather than
restate them.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna_history.py tests/test_mrna_history.py
git commit -m "feat: decide whether an optimised donor fits an assembly chip"
```

---

### Task 3: Reuse answers carry what a substitution needs

**Files:**
- Modify: `app/mrna.py` (`input_coding`, `promoted_rows`, `reuse_lookup`)
- Test: `tests/test_mrna_reuse_api.py`

**Interfaces:**
- Consumes: `interior_codons`, `substitution_block` from Task 2;
  `cds_slice` from Task 1.
- Produces: each `reuse` entry in the `POST /api/mrna/reuse` response gains
  - `'worksheet_id': int | None` — from the entry's `source`, so a promotion
    request can name the donor without the client reassembling it;
  - `'substitute': {'kind': 'assembly', 'fragment_index': int}
    | {'kind': 'sequence', 'fragment_index': None} | None`;
  - `'substitute_blocked': str | None` — one of Task 2's reasons, or
    `'This region spans more than one donor fragment.'` when the match
    overlaps several chips;
  - `'versions': [{'dna': str, 'cds_slice': str, 'changed_nt': int,
    'input_name': str, 'candidate_name': str, 'promoted': object | None}]`
    — never empty, ordered by `input_name`, then `candidate_name`, then
    `changed_nt`.

**Why `versions` is a list, and the defect it fixes.** A saved worksheet
holds several optimised *candidates* of the same fragment. `build_index`
deduplicates on `(fragment_id, dna)` — correctly, they are different DNA —
so one fragment yields several donors with the same `protein`, and `match()`
returns a hit for each. Every field the hover card renders
(`fragment_name`, `organism`, `objective`, `codons`, `state`, `differences`,
`source`, `promoted`) is identical across them, so the user sees a stack of
byte-identical cards and cannot tell why there are several or which one they
would get. On the deployed server one fragment shows four. The fields that
*do* differ — `dna`, `changed_nt`, `candidate_name` — are stored by the
index and reach nothing.

So the endpoint collapses hits that would render identically into one entry
carrying its candidates. The collapse key is **every entry-level field**:
`(fragment_id, fragment_name, cds_start, cds_end, organism, objective,
state, tuple(differences), source['worksheet_id'], substitute,
substitute_blocked)`. Keying on all of them, rather than a chosen subset, is
what makes the user-visible rule true by construction: **no two entries can
differ only in something the card does not show.** Two candidates optimised
under different settings, or fitting the assembly differently, still get
their own entries — those are distinctions the user must see.

`substitute` and `substitute_blocked` stay entry-level because optimisation
preserves a donor's length and overhangs, so every candidate of one fragment
fits identically; a pathological worksheet where they do not simply forms a
second entry, with no special case anywhere. `promoted` is per candidate,
since it resolves on that candidate's `dna`.

**What actually distinguishes two candidates**, measured on the deployed
server's own worksheets — 14 fragment groups, every one of them with more
than one candidate — is not the nucleotide count. Those cluster tightly (48,
50, 51, 51 for one fragment) and are near-interchangeable. Two axes hide
inside the row's name instead:

- **which parent construct** it was optimised in. The same donor is
  routinely optimised as part of several different constructs, and someone
  reusing it in a new design wants the version from the nearest relative.
- **which strategy** produced it — an individual optimisation, or the joint
  matched-fragment search, whose output was chosen to suit its siblings.

So `versions` is ordered by `input_name` then `candidate_name`, with
`changed_nt` only as a tiebreaker, and `input_name` is carried explicitly
rather than left to be parsed out of `candidate_name`. The row-naming
convention that puts one inside the other is a display habit, not a
contract, and a label that silently degrades when it changes is worse than
one extra field. Across those same 14 groups every
`(candidate_name, changed_nt)` pair is already unique, so this is about
making the choice *meaningful*, not about breaking ties.
- Also produces: `input_coding` returns a third value, `ends`, a list
  parallel to `spans` holding `{'left_overhang', 'right_overhang',
  'length'}` per fragment from `prepare_assembly`'s `_result['fragments']`
  edges, and `[]` for a pasted CDS input. `input_protein` returns
  `(protein, spans, ends)` to match; `reuse_lookup` and Task 8's endpoint
  are its only callers.

An input with no assembly always substitutes: splicing equal-length codons
into a pasted CDS cannot break a chain. So `substitute` is
`{'kind': 'sequence', 'fragment_index': None}` and `substitute_blocked` is
`None` there.

**`promoted_rows`, two findings deferred from part 1's review.** The query
has no `ORDER BY`, and each row is indexed under both its `sequence` and its
`construct_sequence`, so which stock a hover card names depends on SQLite's
row order. Give it `ORDER BY id` and one key per row — its physical DNA,
`construct_sequence` when non-empty, otherwise `sequence` — and prefer a row
carrying `custom_metadata.optimised` over one that does not. Once Task 4
exists, the hover card then names the promoted row rather than whichever
unrelated stock happens to hold the same DNA, which is the spec's
*wrong tube* anti-goal.

- [ ] **Step 1: Write the failing test**

```python
class SubstitutionTests(ReuseEndpointTests):
    def test_an_assembly_input_can_substitute_its_own_donor(self):
        self.save_worksheet_with_donor()
        entry = self.lookup(PLAIN_CDS, assembly=assembly(PLAIN_CDS))['reuse'][0]
        self.assertEqual(entry['substitute']['kind'], 'assembly')
        self.assertIsNone(entry['substitute_blocked'])
        version = entry['versions'][0]
        self.assertEqual(len(version['cds_slice']), entry['cds_end']-entry['cds_start']+1)
        self.assertIn(version['cds_slice'], PLAIN_CDS)
        self.assertTrue(version['dna'])

    def test_a_pasted_cds_always_substitutes(self):
        self.save_worksheet_with_donor()
        entry = self.lookup(PLAIN_CDS)['reuse'][0]
        self.assertEqual(entry['substitute'], {'kind': 'sequence', 'fragment_index': None})

    def test_an_incompatible_chip_is_blocked_with_a_reason(self):
        self.save_worksheet_with_donor()
        # The same CDS assembled as one donor, so no chip matches the stored span.
        entry = self.lookup(PLAIN_CDS, assembly=single_donor_assembly(PLAIN_CDS))['reuse'][0]
        self.assertIsNone(entry['substitute'])
        self.assertTrue(entry['substitute_blocked'])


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
        shown = [(e['fragment_name'], e['cds_start'], e['cds_end'], e['organism'],
                  e['objective'], e['state'], tuple(e['differences']),
                  e['source']['worksheet_id']) for e in self.lookup(PLAIN_CDS)['reuse']]
        self.assertEqual(len(shown), len(set(shown)))


class PromotedRowTests(ReuseEndpointTests):
    def test_one_stock_is_named_whatever_the_row_order(self):
        first = self.insert_fragment(sequence=DONOR_DNA, plate_id='P1', well='A1')
        self.insert_fragment(sequence=DONOR_DNA, plate_id='P2', well='B2')
        self.save_worksheet_with_donor()
        self.assertEqual(self.lookup(PLAIN_CDS)['reuse'][0]['promoted']['id'], first)

    def test_a_promoted_row_outranks_a_plain_stock_of_the_same_dna(self):
        self.insert_fragment(sequence=DONOR_DNA, plate_id='P1', well='A1')
        promoted = self.insert_fragment(sequence=DONOR_DNA,
                                        custom_metadata={'optimised': {'source_fragment_id': 1}})
        self.save_worksheet_with_donor()
        self.assertEqual(self.lookup(PLAIN_CDS)['reuse'][0]['promoted']['id'], promoted)
```

`lookup(sequence, **extra)`, `save_worksheet(payload)`,
`save_worksheet_with_donor()`, `insert_fragment(**columns)` and
`single_donor_assembly(cds)` are helpers on the existing
`ReuseEndpointTests`; `DONOR_DNA` is the first donor's `dna` from
`build_index(worksheet_payload(rows=[optimised_row()]))`.

`SYNONYMOUS_CDS` goes in `tests/test_mrna_history.py` beside `PLAIN_CDS`:
the same protein, different DNA, built by swapping third codon positions in
`UNIT`'s **interior** codons only. Leave the first and last codon of each
donor's share alone — the fixture's `assembly()` cuts its overhangs out of
the CDS itself, so a swap near a junction would change the overhangs and
the frame `prepare_assembly` detects, and the test would then be measuring
the fixture rather than the collapse. Assert
`translate(SYNONYMOUS_CDS) == translate(PLAIN_CDS)` and
`SYNONYMOUS_CDS != PLAIN_CDS` in the fixture's own test, so a later edit
cannot quietly break the premise.

Every part-1 test used a single-row worksheet, which is why none of them
caught the duplicate cards. Any test for this behaviour must build a
payload with two or more optimised rows for the same input.

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_reuse_api.py -v`
Expected: FAIL — `KeyError: 'substitute'`

- [ ] **Step 3: Implement the response fields, `ends`, and the `promoted_rows` fix**

In `reuse_lookup`, build each entry's `chip` from `spans[index]` and
`ends[index]` for the single index in `fragment_indexes`, then call
`substitution_block`. More than one index is blocked before that call.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_reuse_api.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna.py tests/test_mrna_reuse_api.py
git commit -m "feat: report whether a reusable donor can be substituted"
```

---

### Task 4: Promoting an optimised donor into the library

**Files:**
- Create: `app/mrna_promotion.py`
- Modify: `app/mrna.py` (models and one route), `app/auth.py:179` (the
  `can_upload` list, above the `/api/mrna/` line at `:178`)
- Test: `tests/test_mrna_promotion.py`

**Interfaces:**
- Consumes: `stored_donors` from `app.mrna_history`; `app.database`;
  `app.version.VERSION`.
- Produces, in `app/mrna_promotion.py`:
  - `default_name(donor: dict) -> str` — `'<fragment name> · <Species>
    <Method>'`, e.g. `'Part A · Human MaxCAI'`, falling back to the stored
    value for an unknown organism or objective and to `'Optimised donor'`
    for a nameless fragment. It must never contain the worksheet's name.
  - `parameters_digest(parameters: dict) -> str` — sha256 hex of
    `json.dumps(parameters, sort_keys=True, separators=(',', ':'))`.
  - `promote(db, donor: dict, name: str) -> dict` returning
    `{'id': int, 'created': bool, 'name': str, 'sequence': str,
    'construct_sequence': str}`.
- Produces, in `app/mrna.py`: `POST /api/mrna/promote`.
  Request: `{'worksheet_id': int, 'dna': str, 'fragment_id': int | None,
  'name': str}` — `name` optional, at most 1000 characters.
  Response: `{'fragment': {'id', 'name', 'created', 'plate_id', 'well',
  'location'}}`. 404 when no donor of the requesting user's own worksheets
  matches `worksheet_id` and `dna`; 403 without `can_upload`.

The server never takes the promoted DNA or its provenance from the request:
it re-reads `stored_donors(db, user_id())` and promotes the donor it finds
there. A request naming another user's worksheet finds nothing and gets 404.

`promote` does, in order:

1. **Split the DNA.** Look up `donor['fragment_id']` in `fragments`,
   including archived rows. When that row has a non-empty
   `construct_sequence` that contains its `sequence` exactly once and whose
   length equals `len(donor['dna'])`, take the insert at the same offsets:
   `construct_sequence = donor['dna']` and `sequence =
   donor['dna'][offset:offset + len(original['sequence'])]`. Otherwise
   `sequence = donor['dna']` and `construct_sequence = ''`.
2. **Deduplicate.** If an active fragment already holds this physical DNA —
   `construct_sequence = donor['dna']`, or an empty `construct_sequence`
   with `sequence = donor['dna']` — return it with `created: False` and
   change nothing about it.
3. **Insert**, with `plate_id=''`, `well=''`, `location=''`,
   `concentration_basis='unknown'`, `stock_saved=0`, `yield_locked=0`, and
   `custom_metadata = {'stock_id': uuid4(), 'source_filename': '',
   'linked_fragment_id': None, 'linked_fragment_name': '', 'features': [],
   'optimised': {'source_fragment_id', 'organism', 'objective',
   'parameters_sha256', 'app_version', 'promoted_at'}}`, following
   `custom_uploads.upload`'s insert. `promoted_at` is
   `datetime.now(timezone.utc).isoformat(timespec='seconds')`.
4. **Record the import.** An `imports` row of kind `'mrna'`, filename
   `'Optimised mRNA donor'`, digest `sha256(donor['dna'])`, reused when one
   already exists — `imports` is `UNIQUE(digest, kind)`.

- [ ] **Step 1: Write the failing test**

```python
class PromotionTests(unittest.TestCase):
    def test_promotes_a_donor_as_a_location_less_fragment(self):
        body = self.promote().json()['fragment']
        row = store.get_fragment(body['id'])
        self.assertTrue(body['created'])
        self.assertEqual((row['plate_id'], row['well'], row['location']), ('', '', ''))
        self.assertEqual(row['custom_metadata']['optimised']['organism'], 'homo-sapiens')
        self.assertEqual(row['custom_metadata']['optimised']['app_version'], VERSION)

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

    def test_an_archived_source_still_promotes(self):
        self.archive_fragment(1)
        row = store.get_fragment(self.promote().json()['fragment']['id'])
        self.assertEqual(row['construct_sequence'], '')
        self.assertEqual(row['custom_metadata']['optimised']['source_fragment_id'], 1)

    def test_promotion_appears_in_the_uploads_history(self):
        self.promote()
        self.assertEqual(self.imports_kinds(), ['mrna'])

    def test_another_users_worksheet_is_not_promotable(self):
        self.assertEqual(self.promote(worksheet_id=self.other_worksheet).status_code, 404)

    def test_promotion_needs_can_upload(self):
        self.revoke('can_upload')
        self.assertEqual(self.promote().status_code, 403)
        self.assertEqual(self.count_fragments(), 0)

    def test_promotion_requires_authentication(self):
        self.assertEqual(TestClient(app).post('/api/mrna/promote', json={}).status_code, 401)


class NamingTests(unittest.TestCase):
    def test_unknown_settings_are_shown_as_stored(self):
        donor = {'fragment_name': 'Part A',
                 'parameters': {'organism': 'rattus-norvegicus', 'objective': 'cai'}}
        self.assertEqual(default_name(donor), 'Part A · rattus-norvegicus MaxCAI')

    def test_a_nameless_fragment_still_gets_a_name(self):
        self.assertTrue(default_name({'fragment_name': '', 'parameters': {}}))
```

Build the client and a saved worksheet as `tests/test_mrna_reuse_api.py`
does, naming the worksheet `'LNP worksheet'` so the naming test can assert
the name does not leak; `self.promote(**overrides)` posts
`/api/mrna/promote` with the first donor's `worksheet_id`, `fragment_id`
and `dna`. `self.insert_fragment` seeds library row 1 as `'Part A'` with the
fixture donor's original DNA, since promotion splits against it.

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_promotion.py -v`
Expected: FAIL — 404 on `/api/mrna/promote`

- [ ] **Step 3: Implement `app/mrna_promotion.py`, the route, and the permission rule**

In `app/auth.py`, add `if path=='/api/mrna/promote':return 'can_upload'`
**above** the line that returns `None` for `/api/mrna/`.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_promotion.py -v`
Expected: PASS

- [ ] **Step 5: Add the resolution test and verify it passes**

Part 1 left `promoted` always `null` because nothing promoted. Pin that it
is now filled:

```python
    def test_a_promoted_donor_is_resolved_by_the_reuse_lookup(self):
        promoted = self.promote().json()['fragment']
        entry = self.lookup(PLAIN_CDS)['reuse'][0]
        self.assertEqual(entry['promoted']['id'], promoted['id'])
        self.assertEqual(entry['promoted']['plate_id'], '')
```

Run: `python3 -m unittest discover -s tests -p test_mrna_promotion.py -v`
Expected: PASS

- [ ] **Step 6: Commit**

```bash
git add app/mrna_promotion.py app/mrna.py app/auth.py tests/test_mrna_promotion.py
git commit -m "feat: promote an optimised mRNA donor into the fragment library"
```

---

### Task 5: The family on the Fragments page

**Files:**
- Modify: `app/mrna_promotion.py`, `app/main.py:244-257` (`/api/fragments`)
- Modify: `app/static/fragment-search.js`, `app/static/app.js` (the
  inventory row, beside `FragmentSearch.stockBadge(f)`)
- Modify: `app/static/fragments.css`, `app/static/index.html` (`?v=` tokens
  for `fragment-search.js` and `app.js`)
- Test: `tests/test_mrna_promotion.py`, `tests/test_fragment_search.cjs`

**Interfaces:**
- Consumes: `custom_metadata.optimised.source_fragment_id` written by Task 4.
- Produces, in `app/mrna_promotion.py`:
  `family(fragments: list[dict]) -> dict[int, dict]` — for every row in an
  optimisation lineage, `{'optimised_versions': int, 'optimised_from':
  {'id': int, 'name': str | None, 'organism': str, 'objective': str} | None}`.
  `name` is `None` when the source row is not among `fragments`, which is
  what an archived or deleted original looks like. Rows in no lineage are
  absent from the mapping.
- Produces: `/api/fragments` entries gain `optimised_versions: int` (0 for
  most rows) and `optimised_from: object | null`.
- Produces, in `app/static/fragment-search.js`:
  `familyBadge(fragment) -> string` on the existing `FragmentSearch`
  export — `''` for a row in no lineage.

Nothing is written to the original row: the mark is a reverse lookup on
`source_fragment_id`, so archiving either row leaves no dangling pointer.

- [ ] **Step 1: Write the failing tests**

```python
class FamilyTests(unittest.TestCase):
    def test_the_original_is_marked_with_its_optimised_count(self):
        self.promote(); self.promote(dna=self.second_donor_dna)
        rows = {row['id']: row for row in self.client.get('/api/fragments?limit=1000').json()}
        self.assertEqual(rows[1]['optimised_versions'], 1)
        self.assertIsNone(rows[1]['optimised_from'])

    def test_the_optimised_row_names_what_it_came_from(self):
        promoted = self.promote().json()['fragment']
        rows = {row['id']: row for row in self.client.get('/api/fragments?limit=1000').json()}
        self.assertEqual(rows[promoted['id']]['optimised_from']['id'], 1)
        self.assertEqual(rows[promoted['id']]['optimised_from']['name'], 'Part A')
        self.assertEqual(rows[promoted['id']]['optimised_from']['organism'], 'homo-sapiens')

    def test_an_archived_original_leaves_the_mark_without_a_name(self):
        promoted = self.promote().json()['fragment']
        self.archive_fragment(1)
        rows = {row['id']: row for row in self.client.get('/api/fragments?limit=1000').json()}
        self.assertIsNone(rows[promoted['id']]['optimised_from']['name'])

    def test_an_ordinary_fragment_carries_no_family(self):
        row = self.client.get('/api/fragments?limit=1000').json()[0]
        self.assertEqual(row['optimised_versions'], 0)
        self.assertIsNone(row['optimised_from'])
```

```js
test('the original says how many optimised versions exist', () => {
  const html = familyBadge({ optimised_versions: 2, optimised_from: null });
  assert.match(html, /2 optimised versions/);
});
test('one optimised version reads in the singular', () => {
  assert.match(familyBadge({ optimised_versions: 1, optimised_from: null }),
               /1 optimised version[^s]/);
});
test('the optimised row names its original, species and method', () => {
  const html = familyBadge({ optimised_versions: 0, optimised_from:
    { id: 7, name: 'Part A', organism: 'homo-sapiens', objective: 'cai' } });
  assert.match(html, /Part A/); assert.match(html, /Human/); assert.match(html, /MaxCAI/);
});
test('a lost original is named as no longer in the library', () => {
  const html = familyBadge({ optimised_versions: 0, optimised_from:
    { id: 7, name: null, organism: 'homo-sapiens', objective: 'cai' } });
  assert.match(html, /no longer in the library/);
});
test('a fragment in no lineage carries no badge', () => {
  assert.equal(familyBadge({ optimised_versions: 0, optimised_from: null }), '');
  assert.equal(familyBadge({}), '');
});
test('the badge escapes hostile names', () => {
  const html = familyBadge({ optimised_versions: 0, optimised_from:
    { id: 7, name: '<script>', organism: 'homo-sapiens', objective: 'cai' } });
  assert.doesNotMatch(html, /<script>/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python3 -m unittest discover -s tests -p test_mrna_promotion.py -v` and
`node --test tests/test_fragment_search.cjs`
Expected: FAIL — `KeyError: 'optimised_versions'`; `familyBadge` is not a function

- [ ] **Step 3: Implement `family`, the endpoint fields, and the badge**

`/api/fragments` already iterates `store.fragments()`; call `family()` once
on that list and merge each row's entry, defaulting to
`{'optimised_versions': 0, 'optimised_from': None}`.

`familyBadge` reuses the species and method words `mrna-reuse.js` uses —
Human, Mouse, MaxCAI, MaxtAI — duplicated rather than imported, because
`fragment-search.js` loads on every page and `mrna-reuse.js` only inside the
mRNA template. Render as a `<span class="fragment-search-match
optimised-family-flag">` with a `title`, matching `stockBadge`.

In `app/static/app.js`, append `FragmentSearch.familyBadge(f)` after
`FragmentSearch.stockBadge(f)` in the inventory row's name cell. Add
`.optimised-family-flag` to `app/static/fragments.css` with a dark-theme
variant, beside `.fragment-search-match`.

- [ ] **Step 4: Run tests to verify they pass**

Run: `python3 -m unittest discover -s tests -p test_mrna_promotion.py -v` and
`node --test tests/test_fragment_search.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna_promotion.py app/main.py app/static/fragment-search.js app/static/app.js app/static/fragments.css app/static/index.html tests/test_mrna_promotion.py tests/test_fragment_search.cjs
git commit -m "feat: mark optimised fragment families on the Fragments page"
```

---

### Task 6: Reuse actions in the browser module

**Files:**
- Modify: `app/static/mrna-reuse.js`
- Test: `tests/test_mrna_reuse.cjs`

**Interfaces:**
- Consumes: the entry shape from Task 3.
- Produces, added to the existing `JunctionMRNAReuse` export, all pure:
  - `panelHtml(entries, {canPromote}) -> string` — one `<li>` per entry
    carrying `data-reuse-index`, the existing `cardHtml(entry)`, and the
    actions; when the entry holds more than one version, a `<select>`
    carrying `data-reuse-version` with one option per version, labelled by
    its `candidate_name` and `changed_nt`.
  - `versionLabel(version) -> string` — `'<candidate name> · <n> nt changed'`,
    falling back to `input_name` and then to `'Optimised version'` when the
    candidate has no name. The candidate name carries both the parent
    construct and the strategy, so it leads and is never truncated;
    `changed_nt` trails as the tiebreaker it is.
  - `substituteSequence(sequence, entry, version) -> string` — splices
    `version.cds_slice` into `[entry.cds_start, entry.cds_end]`, 1-based
    inclusive; throws `Error('This region no longer matches the sequence.')`
    when the lengths disagree or the range falls outside.
  - `substituteAssembly(assembly, entry, version) -> object` — a copy whose
    `fragments[entry.substitute.fragment_index].sequence` is `version.dna`;
    throws the same way when there is no assembly substitution.
  - `parseRanges(text) -> [[start, end], ...]` — the "Preserve CDS regions"
    field, throwing `Error('Preserved regions must look like 1-60, 301-360.')`,
    moved verbatim from `mrna.js`'s `payload()` so it can be tested.
  - `formatRanges(ranges) -> string` — the inverse, `'1-60, 301-360'`.
  - `addRange(ranges, [start, end]) -> ranges` — sorted and merged.
  - `complementRanges(ranges, length) -> ranges` — for the
    *optimise only these regions* mode.

The actions are a substitute button, present only when `entry.substitute` is
set and carrying `data-reuse-apply`, and a promote button carrying
`data-reuse-promote` — always rendered, `disabled` when `canPromote` is
false, so a user without `can_upload` sees the action and why it is closed
rather than a silently shorter panel. When `entry.promoted` is set the
promote button is replaced by a line naming the library row. When
`entry.substitute` is absent the panel states `entry.substitute_blocked` in
place of the button.

Beside the promote button, and only there, the panel states that promotion
adds the sequence to the library everyone shares — the spec's Privacy
section requires that to be said at the point of promotion, since reuse
itself is private and promotion is the one action that is not.

- [ ] **Step 1: Write the failing test**

```js
const version = { dna: 'AAACCCGGGTTTAAA', cds_slice: 'CCCGGGTTT', changed_nt: 6,
  input_name: 'mB7H3-mCD28z', candidate_name: 'mB7H3-mCD28z / CAI 1', promoted: null };
const entry = { ...base, cds_start: 4, cds_end: 12, versions: [version],
  substitute: { kind: 'sequence', fragment_index: null }, substitute_blocked: null };

test('splicing replaces exactly the matched codons', () => {
  assert.equal(substituteSequence('ATGAAAAAAAAATAA', entry, version), 'ATGCCCGGGTTTTAA');
});
test('a region that no longer fits is refused, not silently moved', () => {
  assert.throws(() => substituteSequence('ATGAAA', entry, version), /no longer matches/);
});
test('an assembly substitution replaces only its own donor', () => {
  const made = substituteAssembly({ fragments: [{ sequence: 'AAA' }, { sequence: 'TTT' }] },
    { ...entry, substitute: { kind: 'assembly', fragment_index: 1 } }, version);
  assert.deepEqual(made.fragments.map(f => f.sequence), ['AAA', version.dna]);
});
test('several candidates are offered as a choice, not as identical cards', () => {
  const second = { ...version, dna: 'AAACCAGGGTTTAAA', cds_slice: 'CCAGGGTTT',
    changed_nt: 9, input_name: 'hHER2-mCD28z', candidate_name: 'hHER2-mCD28z / CAI 1' };
  const html = panelHtml([{ ...entry, versions: [version, second] }], { canPromote: true });
  assert.match(html, /data-reuse-version/);
  assert.match(html, /mB7H3-mCD28z/); assert.match(html, /hHER2-mCD28z/);
  assert.notEqual(versionLabel(version), versionLabel(second));
});
test('the label leads with the construct and strategy, not the nt count', () => {
  const matched = { ...version, candidate_name: 'mB7H3-mCD28z / Matched CAI 1' };
  assert.match(versionLabel(matched), /^mB7H3-mCD28z \/ Matched CAI 1/);
  assert.match(versionLabel(matched), /6 nt changed$/);
  assert.equal(versionLabel({ changed_nt: 0, input_name: '', candidate_name: '' }),
               'Optimised version');
});
test('a single candidate needs no chooser', () => {
  assert.doesNotMatch(panelHtml([entry], { canPromote: true }), /data-reuse-version/);
});
test('ranges round-trip and merge', () => {
  assert.deepEqual(parseRanges('1-60, 301-360'), [[1, 60], [301, 360]]);
  assert.equal(formatRanges([[1, 60], [301, 360]]), '1-60, 301-360');
  assert.deepEqual(addRange([[1, 60]], [55, 90]), [[1, 90]]);
  assert.throws(() => parseRanges('rubbish'), /1-60, 301-360/);
});
test('the complement is what the optimiser may change', () => {
  assert.deepEqual(complementRanges([[10, 30]], 60), [[1, 9], [31, 60]]);
  assert.deepEqual(complementRanges([], 60), [[1, 60]]);
  assert.deepEqual(complementRanges([[1, 60]], 60), []);
});
test('the panel offers substitution only where it is possible', () => {
  assert.match(panelHtml([entry], { canPromote: true }), /data-reuse-apply/);
  const blocked = { ...entry, substitute: null, substitute_blocked: 'Different overhangs.' };
  const html = panelHtml([blocked], { canPromote: true });
  assert.doesNotMatch(html, /data-reuse-apply/);
  assert.match(html, /Different overhangs\./);
});
test('promotion is shown and disabled without the upload right', () => {
  assert.match(panelHtml([entry], { canPromote: false }), /data-reuse-promote[^>]*disabled/);
  assert.match(panelHtml([entry], { canPromote: true }), /data-reuse-promote/);
});
test('promotion says the library is shared with everyone', () => {
  assert.match(panelHtml([entry], { canPromote: true }), /library everyone shares/);
  const promoted = { ...entry, promoted: { id: 7, plate_id: '', well: '', location: '' } };
  assert.doesNotMatch(panelHtml([promoted], { canPromote: true }), /library everyone shares/);
});
test('an already promoted donor names its library row instead', () => {
  const html = panelHtml([{ ...entry, promoted: { id: 7, plate_id: '', well: '', location: '' } }],
    { canPromote: true });
  assert.doesNotMatch(html, /data-reuse-promote/);
  assert.match(html, /Location not set/);
});
test('panel markup escapes hostile text', () => {
  const html = panelHtml([{ ...entry, substitute: null, substitute_blocked: '<script>' }],
    { canPromote: true });
  assert.doesNotMatch(html, /<script>/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test_mrna_reuse.cjs`
Expected: FAIL — `substituteSequence` is not a function

- [ ] **Step 3: Implement the ten functions in `app/static/mrna-reuse.js`**

Pure functions only; no DOM access, so the module stays testable under
`node --test`. Escape every interpolated value with the module's existing
`esc`.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test_mrna_reuse.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/static/mrna-reuse.js tests/test_mrna_reuse.cjs
git commit -m "feat: add reuse substitution and promotion to the browser module"
```

---

### Task 7: The reuse panel, region mode and promotion on the page

**Files:**
- Modify: `app/static/index.html` (the panel element; `?v=` tokens for
  `mrna-reuse.js`, `mrna-fragments.js` and `mrna.js`)
- Modify: `app/static/mrna.js` (panel, actions, region mode, `payload()`)
- Modify: `app/static/mrna-fragments.js` (`assemblyCards`, and expose `add`
  on the object `create()` returns)
- Modify: `app/static/mrna.css`, `app/static/permissions.js`
- Test: `tests/test_mrna_reuse.cjs`

**Interfaces:**
- Consumes: `panelHtml`, `versionLabel`, `substituteSequence`,
  `substituteAssembly`, `parseRanges`, `formatRanges`, `addRange`,
  `complementRanges` from Task 6.
- Produces:
  - `assemblyCards(record, reuse)` adds `data-reuse-actionable="true"` to a
    chip holding at least one entry whose `substitute` is set, so the chip
    reads as clickable rather than only informative.
  - `fragmentBuilder.add(fragment)` on the object
    `JunctionMRNAFragments.create()` returns, appending one library fragment
    to the working fragment list — what *Promote and add to assemble* calls.

**The panel, not the tooltip.** `#mrna-assembly-tooltip` hides as soon as
the pointer leaves its anchor, so its buttons cannot be reached. Reuse
actions go in `#mrna-reuse-panel`, a `role="dialog"` popover anchored at the
clicked chip or band segment, following `#fragment-swap` in
`app/static/index.html`: `hidden` class, a heading, a close button, and
`PopupControls` for dismissal. The hover card keeps saying what part 1 made
it say; clicking opens the panel.

**Wiring in `mrna.js`:**

- A click on `[data-fragment-index]` or a band segment opens the panel with
  `panelHtml(entries, {canPromote: win.JunctionAccount.allowed('can_upload')})`.
- `[data-reuse-apply]`: the chosen version is the entry's
  `[data-reuse-version]` selection, or its single version. For a pasted CDS,
  set the record's sequence to `substituteSequence(record.sequence, entry,
  version)`. For an assembly, build `substituteAssembly(record.assembly,
  entry, version)`, POST it to
  `/api/mrna/assembly/preview`, and on success take the returned `assembly`
  and `sequence`; on failure show the endpoint's message in the panel and
  change nothing. Then `record.preserve =
  formatRanges(addRange(parseRanges(record.preserve), [entry.cds_start,
  entry.cds_end]))`, re-render, and `save()`.
- `[data-reuse-promote]`: POST `/api/mrna/promote` with the entry's
  `worksheet_id` and `fragment_id`, the chosen version's `dna`, and the
  name from the panel's
  editable name field, then refresh the reuse lookup so `promoted` fills in.
  *Promote and add to assemble* does the same and then calls
  `fragmentBuilder.add` with the returned fragment.
- A per-input **Optimise** select beside *Preserve CDS regions*, with
  *the whole CDS* (default) and *only these regions*. In the second mode
  `payload()` sends `complementRanges(parseRanges(record.preserve),
  length)`; in the first it sends `parseRanges(record.preserve)` as today.
  The field's label and placeholder change with the mode so it is never
  ambiguous which set the numbers describe.
- A **Lock every reusable region** button on the panel, applying `addRange`
  for each entry whose `substitute` is set.
- `payload()` uses `parseRanges` in place of its inline regular expression.

In `app/static/permissions.js`, add `[data-reuse-promote]` to the
`can_upload` selector list.

- [ ] **Step 1: Write the failing test**

```js
test('a chip with a usable donor is marked actionable', () => {
  const usable = { state: 'equivalent', substitute: { kind: 'assembly', fragment_index: 0 } };
  const html = assemblyCards(recordWithTwoFragments(), { 0: [usable] });
  assert.match(html.split('data-fragment-index="0"')[1], /data-reuse-actionable="true"/);
});
test('a chip whose donors are all blocked is not actionable', () => {
  const blocked = { state: 'differs', substitute: null, substitute_blocked: 'No.' };
  const html = assemblyCards(recordWithTwoFragments(), { 0: [blocked] });
  assert.doesNotMatch(html.split('data-fragment-index="0"')[1], /data-reuse-actionable="true"/);
});
```

`recordWithTwoFragments()` already exists in this file from part 1's Task 7.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test_mrna_reuse.cjs`
Expected: FAIL — chip markup has no `data-reuse-actionable`

- [ ] **Step 3: Implement the panel, the markup and the wiring**

Add the three state styles' actionable variant and the panel's styles to
`app/static/mrna.css`, including dark-theme variants. Bump the `?v=` token
on each static file changed in this task.

- [ ] **Step 4: Run the whole suite**

Run: `python3 -m unittest discover -s tests -v` and
`node --test tests/*.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/static/index.html app/static/mrna.js app/static/mrna-fragments.js app/static/mrna.css app/static/permissions.js tests/test_mrna_reuse.cjs
git commit -m "feat: reuse optimised DNA and promote donors from the mRNA page"
```

---

### Task 8: What the exclusion check could and could not cover

**Files:**
- Modify: `app/mrna.py`, `app/static/mrna-reuse.js`, `app/static/mrna.js`,
  `app/static/mrna.css`, `app/static/index.html` (`?v=` tokens)
- Test: `tests/test_mrna_reuse_api.py`, `tests/test_mrna_reuse.cjs`

**Interfaces:**
- Consumes: `check_cds_exclusions`, `canonical_names` from
  `app.mrna_restrictions`.
- Produces: `POST /api/mrna/exclusions`.
  Request: the same shape as `/api/mrna/reuse` — `{'inputs': [...],
  'parameters': Parameters}`.
  Response: `{'inputs': [{'name': str, 'problems': [str],
  'checked': [str], 'skipped': [str]}]}`, where `checked` and `skipped` name
  the checks that ran and those the web process could not run.
- Produces, in `app/static/mrna-reuse.js`:
  - `exclusionHtml(answer) -> string`
  - `failureNote(error, record) -> string` — appended to a batch error when
    that record has locked regions, naming them as a likely cause.

  Both pure, tested under `node --test`.

A region optimised under a different avoided-enzyme set or different GC
bounds can leave a site where it meets newly optimised neighbours, so the
CDS is checked as it would be submitted. The check runs in the web process
and therefore cannot cover `mrnarchitect`'s manufacture-site list: when
`avoid_manufacture_restriction_sites` is set, that goes in `skipped` with
`'Manufacture restriction sites · checked during the run'` rather than being
reported as clean. `Bio` being absent puts every named enzyme in `skipped`
the same way. The result says which checks ran; it never implies a clean
bill of health.

**During a run.** Locked regions can make the constraints unsatisfiable, and
`mrna_worker.py` already reports the optimiser's `NoSolutionError` message
for that candidate. The spec requires the message to name the locked and
reused regions as a likely cause, and its non-goals forbid work in the
isolated mRNA runtime — so the sentence is added where the batch's errors
are rendered, in the web process, by `failureNote`. `mrna_matching.py:158`
already merges `record['preserve_regions']` into the joint search's
preserved set, so a reused region reaches the joint search with no change
here; the same note covers its failures.

- [ ] **Step 1: Write the failing test**

```python
class ExclusionTests(ReuseEndpointTests):
    def test_a_site_in_the_submitted_cds_is_reported(self):
        answer = self.exclusions(CDS_WITH_BSAI, avoid_restriction_sites=['BsaI'])
        self.assertTrue(answer['problems'])
        self.assertIn('BsaI', answer['checked'])

    def test_a_clean_cds_reports_what_was_checked(self):
        answer = self.exclusions(PLAIN_CDS, avoid_restriction_sites=['BsaI'])
        self.assertEqual(answer['problems'], [])
        self.assertEqual(answer['checked'], ['BsaI'])
        self.assertEqual(answer['skipped'], [])

    def test_manufacture_sites_are_named_as_not_checked_here(self):
        answer = self.exclusions(PLAIN_CDS, avoid_manufacture_restriction_sites=True)
        self.assertTrue(any('Manufacture' in note for note in answer['skipped']))

    def test_an_unusable_sequence_reports_a_reason_not_an_error(self):
        response = self.client.post('/api/mrna/exclusions', json=self.request_for('ATGN'))
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json()['inputs'][0]['problems'])

    def test_exclusions_require_authentication(self):
        self.assertEqual(TestClient(app).post('/api/mrna/exclusions', json={}).status_code, 401)
```

```js
test('the exclusion note says what it could not check', () => {
  const html = exclusionHtml({ name: 'Input 1', problems: [], checked: ['BsaI'],
    skipped: ['Manufacture restriction sites · checked during the run'] });
  assert.match(html, /BsaI/);
  assert.match(html, /Manufacture restriction sites/);
  assert.doesNotMatch(html, /No problems found\./);
});
test('a problem is stated plainly', () => {
  assert.match(exclusionHtml({ name: 'Input 1', problems: ['Excluded BsaI site remains.'],
    checked: ['BsaI'], skipped: [] }), /Excluded BsaI site remains\./);
});
test('a failed run names the locked regions as a likely cause', () => {
  const note = failureNote('No solution found.', { preserve: '1-60, 301-360' });
  assert.match(note, /1-60/); assert.match(note, /301-360/);
});
test('a run with nothing locked gets no such note', () => {
  assert.equal(failureNote('No solution found.', { preserve: '' }), '');
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `python3 -m unittest discover -s tests -p test_mrna_reuse_api.py -v` and
`node --test tests/test_mrna_reuse.cjs`
Expected: FAIL — 404 on `/api/mrna/exclusions`; `exclusionHtml` is not a function

- [ ] **Step 3: Implement the endpoint, the two notes and the wiring**

Reuse `input_protein`/`input_coding` to get the CDS as it would be submitted,
catching `(InvalidAssembly, ValueError)` into `problems`. Call
`check_cds_exclusions` once per named enzyme so a failure names only that
enzyme, catching `ModuleNotFoundError` into `skipped`. In `mrna.js`, request
it alongside the reuse lookup when an input has a locked region and render
`exclusionHtml` beneath the record; append `failureNote` where
`renderResults()` builds `#sequence-errors`, matching each error to its
record by name. Styles and dark-theme variants go in `mrna.css`.

- [ ] **Step 4: Run the whole suite**

Run: `python3 -m unittest discover -s tests -v` and
`node --test tests/*.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna.py app/static/mrna-reuse.js app/static/mrna.js app/static/mrna.css app/static/index.html tests/test_mrna_reuse_api.py tests/test_mrna_reuse.cjs
git commit -m "feat: check a reused CDS against the batch's exclusions before a run"
```
