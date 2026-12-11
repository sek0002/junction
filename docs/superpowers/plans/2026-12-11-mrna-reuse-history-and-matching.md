# mRNA Reuse — History and Matching Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Show, on any mRNA input, which regions are already covered by a donor fragment the user has optimised before, with the method and species it was optimised under.

**Architecture:** A per-worksheet donor index is computed from the worksheet's own payload the first time it is read and persisted to a new `saved_worksheets.donor_index` column. A pure extraction and matching module derives each donor's interior protein and finds it as a substring of a new input's translated CDS. One endpoint serves lookups; the mRNA page renders states on fragment chips and as a band under pasted sequences. This phase is advisory: it writes nothing to the fragment library and changes no optimiser behaviour.

**Tech Stack:** Python 3.13, FastAPI, Pydantic v2, SQLite; vanilla ES modules in `app/static`; `unittest` + `fastapi.testclient` for Python, `node --test` for browser modules.

**Spec:** `docs/superpowers/specs/2026-12-11-mrna-fragment-reuse-design.md`

This plan covers **part 1 of 3** from the spec's Sequencing section. Parts 2
(reuse and promotion) and 3 (arrival and search) get their own plans once
this one lands and its interfaces are real.

## Global Constraints

- The new module must import only from `app.mrna_fragments` and
  `app.sequence_engine`. `mrnarchitect` is not available in the web process.
- No Biopython dependency in the new module: translation uses its own
  64-entry table. `coding_analysis.py` guards on `BIO_AVAILABLE` because
  `Bio` can be absent.
- Minimum reuse length is **20 codons**, as the named constant
  `MINIMUM_REUSE_CODONS`.
- `donor_index` is **nullable**; NULL means "not computed", distinct from a
  computed index holding no donors.
- Index schema version starts at **1**, as `INDEX_VERSION`.
- Lookups read every `scope='mrna'` worksheet belonging to the requesting
  user **regardless of workbench and regardless of `archived_at`**.
- Interface text says **"reuse"** and **"already optimised"**, never "match"
  — `mrna_matching.py` already owns that word on this screen.
- Extraction never raises into its caller: a failure is recorded as a
  computed index with an empty donor list.
- Do not bump `app/version.py`. Per `AGENTS.md` one minor bump covers the
  whole feature, and it belongs with the last part, not this one.

## Review Focus

- **A worksheet payload from an older release**, missing `fragment_output`,
  `protein` or `assembly` on some rows: those rows are skipped and the rest
  of the worksheet still indexes. Covered in Task 2.
- **A donor whose CDS slice occurs more than once** in the optimised CDS
  (tandem repeats): the offset is ambiguous, so extraction falls back to
  `prepare_assembly` rather than guessing a frame. Covered in Task 2.
- **A pasted CDS that is not whole codons or not ACGT**: the lookup answers
  with no matches and a reason, never a 500. Covered in Task 5.
- **A corrupt or non-JSON `payload`** on one worksheet: that worksheet
  yields an empty index and the other worksheets still return matches.
  Covered in Task 4.
- **Another user's worksheets**: never contribute donors, even when they
  contain the same fragment ids. Covered in Task 5.

---

### Task 1: Translation table

**Files:**
- Create: `app/mrna_history.py`
- Test: `tests/test_mrna_history.py`

**Interfaces:**
- Consumes: nothing.
- Produces: `CODON_TABLE: dict[str, str]`, `translate(dna: str) -> str`,
  `MINIMUM_REUSE_CODONS: int = 20`, `INDEX_VERSION: int = 1`.

- [ ] **Step 1: Write the failing test**

```python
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
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: FAIL — `No module named 'app.mrna_history'`

- [ ] **Step 3: Implement `translate(dna: str) -> str` and `CODON_TABLE` in `app/mrna_history.py`**

Standard genetic code, `*` for the three stops. Uppercase input assumed;
raise `ValueError` for a length not divisible by three or any base outside
`ACGT`.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna_history.py tests/test_mrna_history.py
git commit -m "feat: add genetic code table for mRNA reuse history"
```

---

### Task 2: Donor extraction from a worksheet payload

**Files:**
- Modify: `app/mrna_history.py`
- Test: `tests/test_mrna_history.py`

**Interfaces:**
- Consumes: `translate` from Task 1; `prepare_assembly` from
  `app.mrna_fragments`.
- Produces: `build_index(payload: dict) -> dict` returning
  `{'version': INDEX_VERSION, 'donors': [donor]}`, where each donor is
  `{'fragment_id': int | None, 'fragment_name': str, 'protein': str,
  'dna': str, 'left_overhang': str, 'right_overhang': str,
  'parameters': dict, 'input_name': str, 'candidate_name': str,
  'changed_nt': int}`.

Build fixtures on `fixture()` in `tests/test_mrna_fragments.py`, which
already produces a two-donor BsaI assembly and its CDS. A worksheet payload
for these tests is `{'workspace': {'mrna': {'result': {'rows': [...]}}}}`.

- [ ] **Step 1: Write the failing test**

```python
class ExtractionTests(unittest.TestCase):
    def test_extracts_interior_protein_and_optimised_dna(self):
        index = build_index(worksheet_payload(rows=[optimised_row()]))
        donor = index['donors'][0]
        self.assertEqual(index['version'], INDEX_VERSION)
        self.assertIn(donor['protein'], translate(optimised_row()['cds']))
        self.assertEqual(donor['fragment_id'], 1)
        self.assertEqual(donor['parameters']['organism'], 'homo-sapiens')

    def test_skips_input_strategy_rows(self):
        index = build_index(worksheet_payload(rows=[input_row()]))
        self.assertEqual(index['donors'], [])

    def test_skips_rows_missing_fragment_output(self):
        row = optimised_row() | {'fragment_output': None}
        self.assertEqual(build_index(worksheet_payload(rows=[row]))['donors'], [])

    def test_tolerates_rows_from_older_releases(self):
        rows = [{'strategy': 'design'}, optimised_row()]
        self.assertEqual(len(build_index(worksheet_payload(rows=rows))['donors']), 2)

    def test_drops_donors_below_the_minimum(self):
        index = build_index(worksheet_payload(rows=[optimised_row()]))
        self.assertTrue(all(len(d['protein']) >= MINIMUM_REUSE_CODONS
                            for d in index['donors']))

    def test_deduplicates_identical_donors(self):
        rows = [optimised_row(), optimised_row(name='candidate 2')]
        index = build_index(worksheet_payload(rows=rows))
        self.assertEqual(len({(d['fragment_id'], d['dna']) for d in index['donors']}),
                         len(index['donors']))

    def test_non_mrna_payload_yields_empty_donors(self):
        self.assertEqual(build_index({'workspace': {}})['donors'], [])

    def test_repeated_donor_slice_falls_back_to_the_assembly(self):
        # A CDS built so the first donor's slice occurs twice: str.find is
        # ambiguous, so the offset must come from prepare_assembly instead.
        index = build_index(worksheet_payload(rows=[tandem_repeat_row()]))
        donor = index['donors'][0]
        self.assertEqual(donor['protein'], expected_interior_protein())
```

The fixture's donors are shorter than 20 codons, so
`test_drops_donors_below_the_minimum` passes vacuously unless the fixture CDS
is lengthened — extend `CDS` in the fixture helper to at least 25 codons per
donor so both that test and Task 3's have real data.

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: FAIL — `build_index` not defined

- [ ] **Step 3: Implement `build_index(payload: dict) -> dict` in `app/mrna_history.py`**

Read `payload['workspace']['mrna']['result']['rows']`. Skip rows whose
`strategy` is `'input'`, rows carrying a `benchmark`, and rows whose
`fragment_output` is absent or whose `junctions_preserved` is not true. For
each entry in `fragment_output['fragments']`, take the donor's CDS slice
using its `cds_regions`, locate that slice in `row['cds']` with `str.find`
in both orientations to get the reading offset, and from the offset take the
interior whole codons as a slice of `row['protein']`. When `find` reports
zero or more than one occurrence, fall back to
`prepare_assembly(row['assembly'])` for the donor's assembled span. Carry
`row['parameters']` verbatim. Drop donors whose protein is shorter than
`MINIMUM_REUSE_CODONS`; deduplicate on `(fragment_id, dna)`. Catch
`(ValueError, KeyError, TypeError, IndexError)` around the whole body and
return `{'version': INDEX_VERSION, 'donors': []}`.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna_history.py tests/test_mrna_history.py tests/test_mrna_fragments.py
git commit -m "feat: extract optimised donors from mRNA worksheet payloads"
```

---

### Task 3: Matching and settings comparison

**Files:**
- Modify: `app/mrna_history.py`
- Test: `tests/test_mrna_history.py`

**Interfaces:**
- Consumes: `translate`, `MINIMUM_REUSE_CODONS` from Task 1.
- Produces:
  - `match(protein: str, donors: list[dict], *, minimum_codons: int = MINIMUM_REUSE_CODONS) -> list[dict]`
    returning `[{'donor': dict, 'codon_start': int, 'codon_end': int,
    'cds_start': int, 'cds_end': int}]`, all 1-based inclusive, `cds_*` in
    nucleotides, ordered longest protein first then by `cds_start`.
  - `settings_differences(stored: dict, current: dict) -> list[str]`
    returning the names of parameters that can change output DNA and differ.

- [ ] **Step 1: Write the failing test**

```python
class MatchingTests(unittest.TestCase):
    def test_finds_donor_protein_and_maps_to_cds_nucleotides(self):
        donor = {'protein': 'M' * 25, 'fragment_id': 1}
        [found] = match('AAA' + 'M' * 25, [donor])
        self.assertEqual((found['codon_start'], found['codon_end']), (4, 28))
        self.assertEqual((found['cds_start'], found['cds_end']), (10, 84))

    def test_ignores_matches_below_the_minimum(self):
        self.assertEqual(match('AAMMMAA', [{'protein': 'MMM'}]), [])

    def test_orders_longest_first(self):
        donors = [{'protein': 'M' * 20}, {'protein': 'M' * 30}]
        self.assertEqual([len(m['donor']['protein']) for m in match('M' * 30, donors)],
                         [30, 20])

    def test_reports_every_overlapping_donor(self):
        donors = [{'protein': 'M' * 20}, {'protein': 'M' * 21}]
        self.assertEqual(len(match('M' * 25, donors)), 2)


class SettingsTests(unittest.TestCase):
    def test_identical_parameters_have_no_differences(self):
        self.assertEqual(settings_differences(PARAMETERS, dict(PARAMETERS)), [])

    def test_species_difference_is_reported(self):
        other = dict(PARAMETERS, organism='mus-musculus')
        self.assertEqual(settings_differences(PARAMETERS, other), ['organism'])

    def test_constraint_differences_are_reported(self):
        other = dict(PARAMETERS, gc_global_max=0.6)
        self.assertEqual(settings_differences(PARAMETERS, other), ['gc_global_max'])

    def test_ignores_parameters_that_cannot_change_dna(self):
        self.assertEqual(settings_differences(PARAMETERS, dict(PARAMETERS)), [])
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: FAIL — `match` not defined

- [ ] **Step 3: Implement `match` and `settings_differences` in `app/mrna_history.py`**

`match` scans each donor's protein with `str.find` from successive offsets so
repeated occurrences are all reported. `cds_start = codon_start * 3 - 2`,
`cds_end = codon_end * 3`.

`settings_differences` compares every key of `Parameters` except those that
cannot change output DNA, and returns differing key names sorted. Define the
excluded set as a module constant rather than inline, so part 2 can cite it.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna_history.py tests/test_mrna_history.py
git commit -m "feat: match optimised donor proteins against an input CDS"
```

---

### Task 4: The `donor_index` column and lazy persistence

**Files:**
- Modify: `app/database.py` (migration, beside the other `ALTER TABLE` steps)
- Modify: `app/mrna_history.py`
- Test: `tests/test_mrna_history.py`

**Interfaces:**
- Consumes: `build_index`, `INDEX_VERSION` from Tasks 1–2.
- Produces: `stored_donors(db, owner: int) -> list[dict]` — every donor from
  every `scope='mrna'` worksheet owned by `owner`, each annotated with
  `'source': {'worksheet_id', 'worksheet_name', 'workbench_id', 'starred',
  'archived', 'updated_at'}`, computing and writing `donor_index` for rows
  where it is NULL or below `INDEX_VERSION`.

- [ ] **Step 1: Write the failing test**

```python
class StoredDonorTests(unittest.TestCase):
    def test_computes_and_persists_on_first_read(self):
        identifier = save_mrna_worksheet(payload_with_one_donor())
        self.assertTrue(stored_donors(db, owner))
        self.assertIsNotNone(column(db, identifier, 'donor_index'))

    def test_second_read_uses_the_stored_index(self):
        identifier = save_mrna_worksheet(payload_with_one_donor())
        stored_donors(db, owner)
        corrupt_payload(db, identifier)
        self.assertEqual(len(stored_donors(db, owner)), 1)

    def test_stale_version_is_rebuilt(self):
        identifier = save_mrna_worksheet(payload_with_one_donor())
        write_index(db, identifier, {'version': 0, 'donors': []})
        self.assertEqual(len(stored_donors(db, owner)), 1)

    def test_corrupt_payload_yields_no_donors_without_raising(self):
        corrupt = save_mrna_worksheet_raw('not json')
        good = save_mrna_worksheet(payload_with_one_donor())
        self.assertEqual(len(stored_donors(db, owner)), 1)

    def test_includes_archived_worksheets_marked_as_such(self):
        identifier = save_mrna_worksheet(payload_with_one_donor())
        archive(db, identifier)
        self.assertTrue(stored_donors(db, owner)[0]['source']['archived'])

    def test_excludes_other_owners(self):
        save_mrna_worksheet(payload_with_one_donor(), owner=other_owner)
        self.assertEqual(stored_donors(db, owner), [])
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: FAIL — no such column `donor_index`

- [ ] **Step 3: Add the migration and implement `stored_donors(db, owner)`**

Migration, beside the existing `saved_worksheets` column checks in
`app/auth.py`'s `initialize()` where `pdf_history_id` and `starred` are
added: `ALTER TABLE saved_worksheets ADD COLUMN donor_index TEXT`. Nullable;
no default.

`stored_donors` selects `id, name, workbench_id, starred, archived_at,
updated_at, payload, donor_index` for `user_id=? AND scope='mrna'`, with no
`archived_at` or `workbench_id` filter. For each row, parse `donor_index`;
when it is NULL, unparseable, or its `version` is below `INDEX_VERSION`,
call `build_index` on the decoded payload and `UPDATE` the row. Flatten to
donors with the `source` annotation. Order live worksheets before archived
ones, and starred before unstarred, so the endpoint can present them in that
order without re-sorting.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_history.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/database.py app/auth.py app/mrna_history.py tests/test_mrna_history.py
git commit -m "feat: persist a donor index per saved mRNA worksheet"
```

---

### Task 5: The reuse lookup endpoint

**Files:**
- Modify: `app/mrna.py`
- Test: `tests/test_mrna_reuse_api.py`

**Interfaces:**
- Consumes: `stored_donors`, `match`, `settings_differences`, `translate`.
- Produces: `POST /api/mrna/reuse`.
  Request: `{'inputs': [{'name': str, 'sequence': str, 'parameters': Parameters | None}], 'parameters': Parameters}`,
  1–32 inputs, each sequence at most 24000 nt.
  Response: `{'inputs': [{'name': str, 'reason': str | None, 'reuse': [entry]}]}`
  where entry is `{'fragment_id', 'fragment_name', 'cds_start', 'cds_end',
  'codons', 'organism', 'objective', 'state', 'differences', 'source',
  'promoted'}`; `state` is `'equivalent'` or `'differs'`; `promoted` is
  `{'id', 'plate_id', 'well', 'location'}` or `null`.

`promoted` resolves the donor's `dna` against active fragments by exact
`construct_sequence` or `sequence`, per the spec's *Resolving a reused
fragment to its promoted row*. In this phase nothing promotes, so it is
`null` in practice; implementing it now means part 2 adds no lookup code.

- [ ] **Step 1: Write the failing test**

```python
class ReuseEndpointTests(unittest.TestCase):
    def test_returns_reuse_entries_for_a_saved_donor(self):
        save_worksheet_with_donor(client)
        body = client.post('/api/mrna/reuse', json=request_for(CDS_CONTAINING_DONOR)).json()
        entry = body['inputs'][0]['reuse'][0]
        self.assertEqual(entry['state'], 'equivalent')
        self.assertIsNone(entry['promoted'])
        self.assertFalse(entry['source']['archived'])

    def test_marks_differing_settings(self):
        save_worksheet_with_donor(client, organism='mus-musculus')
        body = client.post('/api/mrna/reuse', json=request_for(CDS_CONTAINING_DONOR)).json()
        entry = body['inputs'][0]['reuse'][0]
        self.assertEqual(entry['state'], 'differs')
        self.assertIn('organism', entry['differences'])

    def test_unusable_sequence_reports_a_reason_not_an_error(self):
        response = client.post('/api/mrna/reuse', json=request_for('ATGN'))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()['inputs'][0]['reuse'], [])
        self.assertTrue(response.json()['inputs'][0]['reason'])

    def test_another_users_worksheets_are_invisible(self):
        save_worksheet_with_donor(other_client)
        body = client.post('/api/mrna/reuse', json=request_for(CDS_CONTAINING_DONOR)).json()
        self.assertEqual(body['inputs'][0]['reuse'], [])

    def test_requires_authentication(self):
        self.assertEqual(TestClient(app).post('/api/mrna/reuse', json={}).status_code, 401)
```

- [ ] **Step 2: Run test to verify it fails**

Run: `python3 -m unittest discover -s tests -p test_mrna_reuse_api.py -v`
Expected: FAIL — 404 on `/api/mrna/reuse`

- [ ] **Step 3: Implement the endpoint and its models in `app/mrna.py`**

Add `ReuseInput` and `ReuseRequest` beside the existing models and a handler
on the existing router. Call `user_id()` for scoping. Translate each input
with `translate`, catching `ValueError` into `reason` and an empty `reuse`
list rather than raising. Resolve each input's effective parameters as the
page does — input parameters when present, otherwise the batch's — before
calling `settings_differences`.

`auth.write_permission` already returns `None` for paths under `/api/mrna/`,
so no permission change is needed; confirm by the authentication test above.

- [ ] **Step 4: Run test to verify it passes**

Run: `python3 -m unittest discover -s tests -p test_mrna_reuse_api.py -v`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/mrna.py tests/test_mrna_reuse_api.py
git commit -m "feat: add the mRNA reuse lookup endpoint"
```

---

### Task 6: Browser reuse module

**Files:**
- Create: `app/static/mrna-reuse.js`
- Test: `tests/test_mrna_reuse.cjs`

**Interfaces:**
- Consumes: the response shape from Task 5.
- Produces `window.JunctionMRNAReuse` / CommonJS exports, following the
  wrapper style of `app/static/mrna-fragments.js`:
  - `stateFor(entries: object[]) -> 'none' | 'equivalent' | 'differs'`
  - `markerFor(state) -> {label: string, glyph: string}`
  - `cardHtml(entry) -> string`
  - `bands(entries, cdsLength) -> [{start, end, state, percent_start, percent_width}]`

- [ ] **Step 1: Write the failing test**

```js
test('a differing entry outranks an equivalent one for the chip state',()=>{
  assert.equal(stateFor([{state:'equivalent'},{state:'differs'}]),'differs');
  assert.equal(stateFor([]),'none');
});
test('every state has a visible label as well as a glyph',()=>{
  for(const state of ['none','equivalent','differs']){
    assert.ok(markerFor(state).label.length>0);
  }
});
test('the card names the method, species and that it is not yet ordered',()=>{
  const html=cardHtml({fragment_name:'eGFP-N',organism:'homo-sapiens',objective:'cai',
    state:'equivalent',differences:[],promoted:null,source:{worksheet_name:'LNP 2',starred:true,archived:false}});
  assert.match(html,/eGFP-N/);assert.match(html,/Human/);assert.match(html,/MaxCAI/);
  assert.match(html,/not been ordered/);
});
test('the card names each differing setting',()=>{
  const html=cardHtml({...base,state:'differs',differences:['organism','gc_global_max']});
  assert.match(html,/organism/);assert.match(html,/gc_global_max/);
});
test('card markup escapes hostile names',()=>{
  assert.doesNotMatch(cardHtml({...base,fragment_name:'<script>'}),/<script>/);
});
test('bands map CDS coordinates onto percentages',()=>{
  const [band]=bands([{cds_start:1,cds_end:30,state:'equivalent'}],300);
  assert.equal(band.percent_start,0);assert.equal(band.percent_width,10);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test_mrna_reuse.cjs`
Expected: FAIL — cannot find module `../app/static/mrna-reuse.js`

- [ ] **Step 3: Implement the four functions in `app/static/mrna-reuse.js`**

Pure functions only; no DOM access, so the module is testable under
`node --test` like `fragment-search.js`. Escape all interpolated text with
the same `escape` helper the other static modules define. Map `organism` and
`objective` to the words the mRNA page already uses — Human, Mouse, MaxCAI,
MaxtAI.

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test tests/test_mrna_reuse.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/static/mrna-reuse.js tests/test_mrna_reuse.cjs
git commit -m "feat: add the browser module for mRNA reuse states"
```

---

### Task 7: Chips, band and page wiring

**Files:**
- Modify: `app/static/mrna-fragments.js` (`assemblyCards`, and the tooltip
  content builder it shares with `createBuildImport`)
- Modify: `app/static/mrna.js` (request lookups when records change; include
  reuse state in `snapshot`/`restore`)
- Modify: `app/static/mrna.css`
- Modify: `app/static/index.html` (script tag for the new module)
- Test: `tests/test_mrna_reuse.cjs`

**Interfaces:**
- Consumes: `stateFor`, `markerFor`, `cardHtml`, `bands` from Task 6.
- Produces:
  - `assemblyCards(record, reuse)` gains a second parameter carrying the
    reuse entries keyed by fragment index.
  - `snapshotReuse(byRecord: object) -> object` and
    `restoreReuse(saved: object) -> object` on `window.JunctionMRNA`, which
    round-trip reuse state through a saved worksheet, discarding anything
    that is not a known state so a hand-edited worksheet cannot inject
    markup.

- [ ] **Step 1: Write the failing test**

```js
test('a chip carries an always-visible marker, not colour alone',()=>{
  const html=assemblyCards(recordWithTwoFragments(),{0:[{state:'differs'}]});
  const chip=html.split('data-fragment-index="0"')[1];
  assert.match(chip,/data-reuse-state="differs"/);
  assert.match(chip,/class="mrna-reuse-marker"/);
});
test('a fragment with no reuse carries the none state',()=>{
  const html=assemblyCards(recordWithTwoFragments(),{});
  assert.match(html,/data-reuse-state="none"/);
});
test('reuse state survives a worksheet snapshot and restore',()=>{
  const state=snapshotReuse({'input-1':{0:[{state:'equivalent'}]}});
  assert.deepEqual(restoreReuse(state),{'input-1':{0:[{state:'equivalent'}]}});
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/test_mrna_reuse.cjs`
Expected: FAIL — chip markup has no `data-reuse-state`

- [ ] **Step 3: Implement the markup and wiring**

In `assemblyCards`, add `data-reuse-state` and a `<span class="mrna-reuse-marker">`
carrying `markerFor(state).glyph` and `.label` to each
`.mrna-fixed-fragment` button. In the shared tooltip builder, append
`cardHtml(entry)` for each entry on the hovered fragment. In `mrna.js`,
POST to `/api/mrna/reuse` when a record's sequence, assembly or effective
parameters change, debounced, with the same request-token pattern
`search()` in `mrna-fragments.js` uses to discard stale responses; render
the band from `bands()` beneath the textarea for records without an
assembly. Add the three state styles to `mrna.css`, including dark-theme
variants, and add the `<script>` tag beside the other mRNA modules.

- [ ] **Step 4: Run the whole suite**

Run: `python3 -m unittest discover -s tests -v` and
`node --test tests/test_mrna_reuse.cjs tests/test_fragment_search.cjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add app/static/mrna-fragments.js app/static/mrna.js app/static/mrna.css app/static/index.html tests/test_mrna_reuse.cjs
git commit -m "feat: show already-optimised regions on mRNA inputs"
```
