# Reusing already-optimised donor fragments in the mRNA workbench

Design document — 11 December 2026

## Intent

A Junction user optimising a new mRNA construct often has, somewhere in
their saved worksheets, an already-optimised version of part of what they
are about to optimise again. Today nothing tells them so. They re-optimise
the region, get a different codon choice for the same protein, and end up
ordering a second physical fragment that does the same job as one already
designed.

This feature makes that history visible and actionable. While an mRNA input
is on screen, Junction shows which parts of it correspond to donor fragments
the user has already optimised, says how each was optimised and where the
related physical fragment lives, and lets the user reuse it instead of
optimising it again. The user can then run the optimiser over only the
remaining sections.

The matching is at the protein level, deliberately. Finding only identical
DNA would find almost nothing worth finding: the interesting case is "this
region encodes the same protein as a fragment I already optimised", because
that is the case where reuse replaces work and saves a synthesis order.

## Goals

- Show, for any mRNA input, which regions are already covered by an
  optimised donor fragment from the user's saved worksheets.
- On each match, show the method and species it was optimised with, and
  where the related physical fragment lives (plate, well, free-text location).
- Distinguish a match optimised under settings equivalent to the current
  batch's from one optimised under different settings.
- Let the user optimise only chosen sections of a CDS, leaving the rest
  untouched.
- Replace a reusable region's DNA with the already-optimised version, and
  lock it, so the optimiser works only on the rest.
- Let an optimised donor become a fragment in the library, so it can be
  ordered, shelved, and imported by id into the Assembly build list and the
  mRNA assemble section.
- Mark the original fragment on the Fragments page when an optimised version
  of it exists, and the optimised one with what it came from.
- Reconcile a promoted fragment with the physical stock when it is ordered
  and uploaded, so there is one coherent record with the right well.
- Offer the family — original and optimised versions, each with its own
  location — in fragment searches.

## Non-goals

- Sharing worksheets between users, the notifications panel and the
  messaging overlay. These were requested in the same conversation and are
  three separate projects with their own designs. This feature is built so
  that sharing widens it later without rework (see Privacy).
- Changing the optimisation engine, its constraints or its scoring.
- Any new scientific dependency, or any work in the isolated mRNA runtime.
  Everything here runs in the ordinary web process.
- Automatic reuse. Junction proposes; the user decides.

## Anti-goals

Things that would make this a failure even if it worked:

- **Silently inconsistent constructs.** Reusing a fragment optimised under
  different settings, without that being obvious, is worse than not having
  the feature. Mismatched provenance must be visible without hovering.
- **Pointing at the wrong tube.** A location that does not hold the DNA the
  card describes is a worse error than showing no location at all.
- **A history that disagrees with the worksheets it came from.** If a deleted
  worksheet keeps offering its fragments, or an edited one keeps offering
  stale DNA, users stop trusting every badge on the page.
- **Leaking one user's work to another.** Worksheets are private. The
  fragment library is common to everyone. This feature must not use the
  second to publish the first.
- **Noise.** A chip on every fragment, or matches so short they are
  coincidental, trains users to ignore the state.

## Constraints

These are facts about the codebase that shape the work; each was verified.

- **Worksheets are per-user; the fragment library is not.** `saved_worksheets`
  rows are scoped by `user_id`. `fragments` rows are global, as is the
  `imports` table behind the Uploads history.
- **A fragment may exist with no plate or well.** The unique constraint on
  `(plate_id, well)` was migrated to a partial index that applies only when
  both are non-empty, explicitly to allow stocks without physical wells.
- **Writing to the library needs `can_upload`**, per `auth.write_permission`.
- **Two rows may deliberately hold the same DNA.** The library already models
  this as a *link*, not a duplicate: `custom_metadata.linked_fragment_id`
  marks a row as sharing DNA with another while keeping its own stock and
  volume, surfaced as the "Linked stock" badge. Identical DNA therefore must
  never be treated as an error, and merging must not fight this.
- **`FragmentSearch.location()` already renders a missing location** as
  "Location not set", so a fragment without a plate displays sensibly in
  every existing search.
- **Plate and custom uploads already have a preview step**, which gives a
  natural place to show and confirm a reconciliation before it happens.
- **`archived_at` does not mean deleted.** `worksheets.restore_registry()`
  archives every worksheet of the current workbench when a workbench is
  opened. Past projects are therefore archived, not live — so a lookup
  restricted to live worksheets would miss exactly the history this feature
  exists to surface.
- **Junction codons straddle fragments.** Donors meet at 4-nt overhangs, so a
  donor's CDS portion usually begins and ends mid-codon, and those straddling
  codons are fixed by the overhangs. Only a donor's interior whole codons are
  reusable.
- **`preserve_regions` locks the input's own codons.** It is implemented as
  `enforce_sequence=True` over the sequence being optimised
  (`mrna_optimization.py`), and `mrna_worker.py` re-asserts that locked
  ranges are unchanged. Locking a region does not import anything into it.
- **mRNA worksheet payloads are heavy**, and a worksheet may hold up to 160
  result rows. They must not be parsed on every lookup, nor synchronously
  inside a save request.
- **No scientific runtime in the web process.** `mrna_fragments.py` and
  `sequence_engine.py` are pure Python and already used there; `mrnarchitect`
  is not. Biopython is present but explicitly optional
  (`coding_analysis.py` guards on `BIO_AVAILABLE`).
- **`check_cds_exclusions` needs `mrnarchitect` only** for the manufacture
  site list, and only when `avoid_manufacture_restriction_sites` is set.
  Everything else in it works in the web process.
- **A joint fragment-matching feature already exists** (`mrna_matching.py`,
  `mrna-matches.js`) and already owns the words "match" and "matches" in
  this interface.
- **Request volume is being actively reduced.** Recent commits trimmed
  startup requests and payload sizes.
- `AGENTS.md` requires one version bump before publication: **minor**.

## Approaches

Three ways were considered. All produce the same user-visible behaviour and
differ only in where the record of "this donor was optimised" lives.

1. **Read saved worksheets on demand.** No schema change; parse payloads at
   lookup time with an in-memory cache. Rejected: a cold lookup parses
   megabytes, and that cost returns after every restart.
2. **An index column on `saved_worksheets`.** Chosen.
3. **A separate `optimised_donors` table** with a protein hash and real
   indexes. Rejected: the largest sync surface — every save, delete, archive,
   restore, `.junc` import and workbench open must write or clean up rows,
   across two modules. At a lab's scale its indexes buy little.

**Chosen: 2**, with the index **computed lazily on first read and then
persisted**, not written at save time.

The original draft of this document had extraction hang off
`worksheets.save_record()`, claiming that function also runs on `.junc`
import and workbench open. It does not: those paths go through
`restore_registry()`, which inserts rows directly, and `workbenches.capture()`
is a third site. Writing eagerly would therefore have needed three call
sites — the very sync surface that disqualified approach 3 — and would have
put up to 160 row extractions inside a save request.

Computing on first read fixes both. There is one code path. Every way a
worksheet row can appear — save, restore, workbench open, `.junc` import —
lands with a NULL index that the next lookup fills in. A version stamp
triggers the same path when extraction logic changes. Each worksheet is
parsed once, ever, and never while the user is waiting on a save.

Also considered and dropped: stamping provenance onto
`fragments.custom_metadata`. The library is common to every user, so that
would publish one user's worksheet activity to everyone. It also conflates
two things — the library row holds the *original* DNA, and one fragment may
be optimised many different ways.

## Data model

One new column, added by migration alongside the existing ones in
`app/database.py`:

```sql
ALTER TABLE saved_worksheets ADD COLUMN donor_index TEXT
```

Nullable on purpose: **NULL means "not yet computed"**, which is distinct
from a computed index that found no donors. A non-mRNA worksheet is examined
once and then stores `{"version": 1, "donors": []}`, so it is never
re-examined.

```json
{"version": 1, "donors": [ ... ]}
```

Each donor entry carries what matching, display and import need:

| Field | Purpose |
|---|---|
| `fragment_id`, `fragment_name` | the library row this donor was built from |
| `protein` | the donor's interior whole-codon protein segment — the match key |
| `dna` | the full optimised physical donor DNA |
| `left_overhang`, `right_overhang` | compatibility checking at import |
| `parameters` | the **complete** parameter block from the result row |
| `input_name`, `candidate_name` | which input and candidate produced it |
| `changed_nt` | how much the optimiser altered it |

Storing the whole `parameters` block, rather than just organism and
objective, is deliberate. Whether reuse is safe depends on GC bounds, the
avoided-enzyme set and uridine depletion as well as species and method, and
per-input overrides mean "the batch's settings" are themselves per-input.
The block is small, and storing it whole means widening the comparison later
never needs a version bump and a rebuild.

Worksheet name, workbench, starred flag, `archived_at` and `updated_at` come
from the row itself and are not duplicated into the blob.

Reverse-orientation donors and negative CDS frames are eligible. `protein` is
the interior protein either way, and `dna` is the physical donor strand as
`project_fragments` returns it.

## Extraction

A new module, `app/mrna_history.py`, owns extraction and matching. It depends
only on `mrna_fragments` and `sequence_engine`, both pure Python.

`build_index(payload)` reads `payload['workspace']['mrna']['result']['rows']`
and, for each row:

- Skips rows with `strategy == 'input'` (the un-optimised input) and
  benchmark reference rows. Only optimised output becomes history.
- Skips rows without `fragment_output`, or whose `junctions_preserved` is
  not true.
- For each donor, locates that donor's CDS slice within the row's optimised
  `cds` by string search, in both orientations. That offset gives the frame,
  hence the interior whole codons, hence the slice of `row['protein']` to
  store. `row['protein']` is already the translated optimised CDS.
- Falls back to `prepare_assembly(row['assembly'])` only when the search is
  ambiguous or fails.

The fallback matters for cost. `prepare_assembly` runs a full `assemble()`
over up to 32 fragments, and calling it per row would mean up to 160
re-assemblies for one worksheet. The string search gives the same offsets at
a fraction of the cost, and `fragment_output` already carries each donor's
`cds_regions`, overhangs and `changed_nt`.

Entries are deduplicated on (`fragment_id`, `dna`).

Extraction must never raise into a request that was doing something else.
Failures are caught and recorded as a computed-but-empty index with a reason,
so one malformed worksheet cannot break lookups or saves.

## Which worksheets are read

All of the requesting user's worksheets with `scope = 'mrna'`, **regardless
of workbench and regardless of `archived_at`**, excluding only hard-deleted
rows.

This follows from the constraint above: opening a workbench archives the
previous one's worksheets, so restricting to live rows would surface only the
current workbench and miss the older projects this feature is for. The hover
card therefore names the worksheet's workbench, says whether it is archived,
and ranks live and starred worksheets above archived ones.

Drafts (`worksheet_drafts`) are not indexed. They are unsaved working state,
they have no row to hang an index on, and "saved worksheet" was the agreed
source.

*(Builder's call, recorded here.)*

## Matching

`match(protein, entries, *, minimum_codons)` finds each entry whose `protein`
occurs as a substring of the input's translated CDS, and returns the entry
with its nt range in the input's CDS.

- **Exact protein substring only.** A near-match cannot be imported as-is, so
  it would produce a badge the user cannot act on.
- **Minimum match length: 20 codons**, a named constant.
- **Overlapping matches** are all reported, ranked longest first. The user
  chooses; Junction does not silently pick one.
- Translation of a nucleotide input uses a standard genetic-code table
  defined in the new module. *(Builder's call: a 64-entry table rather than a
  Biopython dependency, so the feature does not silently disappear where
  `Bio` is absent, which `coding_analysis.py` shows is a real case.)*

Overhang compatibility is computed separately from protein matching, and the
two are reported as distinct reasons a fragment can or cannot be dropped in.
A fragment may encode the right protein and still not fit the assembly.

**Vocabulary.** The existing joint search owns "match". This feature says
**reuse** and **already optimised** throughout — interface text, identifiers
and endpoints — so that two different ideas do not share a word on one
screen. *(Builder's call.)*

**Interaction with the joint search.** Reused regions are passed into
`mrna_matching` as additional preserved regions, which it already merges.
The joint search may then be unsatisfiable; when it is, the reused regions
are named as a likely cause rather than the failure being reported bare.
Reuse is not silently disabled for inputs taking part in the joint search.
*(Builder's call.)*

## State when the library has moved on

The index is a record of a past optimisation and stays true even when the
library changes underneath it. The lookup therefore outer-joins to
`fragments`, and a match whose source row has been archived, had its plate
archived, or has gone is still shown — with its location replaced by a plain
statement that the fragment is no longer in the library, and its import
actions disabled with that reason. Silently dropping the match would hide
real history; silently offering an import that will fail is worse.
*(Builder's call.)*

## Match states

Three states, shown on the chips and named in words in the hover card.

| State | Meaning |
|---|---|
| **No reuse available** | No optimised donor in the user's worksheets encodes this region |
| **Reusable, settings equivalent** | Every stored parameter that can change the DNA matches this input's effective parameters |
| **Reusable, settings differ** | At least one such parameter differs — allowed, flagged, and the differing settings are named |

The comparison is conservative: any difference in a parameter that can change
the output DNA produces "settings differ". A false "equivalent" is the top
anti-goal; a false "differs" merely asks the user to look.

## What reuse does

Two facts rule out the naive reading, and the mechanism below exists because
of them. Locking a region freezes the codons the new input already has — the
un-optimised ones. Importing a fragment by id pulls the library row's
original DNA. So neither mechanism, on its own, moves optimised DNA anywhere.

Reuse therefore has two steps, and the second is what makes the first
honest.

### Substituting the DNA

- **Assembly-derived input.** The donor's `sequence` in the record's assembly
  snapshot is replaced by the stored optimised DNA, and the assembly is
  re-prepared. `FragmentAssembly` already carries explicit per-fragment DNA,
  so an input may legitimately hold donor sequences that differ from the
  library rows it was built from. Overhangs are unchanged by optimisation, so
  the chain still validates; `Record.sequence_valid` continues to require the
  CDS to equal the assembly's, which it will.
- **Pasted CDS input.** The matched codons are spliced into the CDS directly.

In both cases the region is then added to `preserve_regions`, so the
optimiser leaves it alone and works on the rest.

### Promoting an optimised donor into the library

An optimised donor is DNA that does not exist yet — it has to be ordered.
Promotion gives it a library row so it can be tracked like any other
fragment.

- `construct_sequence` is the optimised full donor DNA; `sequence` is the
  insert within it, taken at the same offsets as the original's insert,
  which is valid because optimisation preserves length and changes only CDS
  codons. When the original had no `construct_sequence`, `sequence` is the
  optimised DNA and `construct_sequence` stays empty.
- `plate_id` and `well` are left empty. The fragment has no tube until it is
  ordered and received, and the schema permits exactly this. The hover card
  then says so plainly rather than naming the original's location, which
  is what keeps it out of the wrong-tube anti-goal.
- **Deduplication by exact sequence.** If an active fragment already holds
  this DNA, it is linked rather than inserted, so promoting the same donor
  from two worksheets does not create two rows.
- `custom_metadata` records `{"optimised": {source_fragment_id, organism,
  objective, parameters_sha256, app_version, promoted_at}}` — the scientific
  facts about the DNA, which a colleague needs in order not to misuse it,
  plus the library row it was optimised from. It does **not** record the
  worksheet's name or id (see Privacy).
- An `imports` row of kind `mrna` is created so promotion appears in the
  Uploads history like every other route into the library, with a neutral
  filename rather than the worksheet's name.
- Requires `can_upload`. The existing audit middleware logs it automatically.

This also supplies the Fragments page with the badge asked for at the start:
a promoted row can show that it is optimised, with its method and species,
from consented data rather than from another user's private worksheet.

### Resolving a reused fragment to its promoted row

The index is derived from worksheet payloads and so cannot know about later
promotions. Rather than mutating it, the lookup resolves each entry's `dna`
against active fragments by exact sequence. If a row holds that DNA, it is
the promoted fragment, and its plate, well and location are shown; otherwise
the card says the fragment has not been ordered yet.

This needs no extra state, works retroactively for donors promoted before
this resolution existed, and handles a colleague having promoted the same
sequence independently.

## The life of a promoted fragment

A promoted fragment starts as a design with no tube and ends as a stock on a
shelf. Three things follow from that, and they are the difference between a
useful record and a library slowly filling with location-less duplicates.

### Marking the family on the Fragments page

The promoted row records `source_fragment_id`, so the relationship is
derived, never duplicated. From it the Fragments page marks:

- the **original**, that an optimised version of it exists, and how many;
- the **optimised** row, which fragment it was optimised from, with its
  species and method.

Nothing is written to the original row. A reverse lookup on
`source_fragment_id` gives the mark, so there is no second copy of the
relationship to drift, and archiving either row cannot leave a dangling
pointer in the other.

### Arrival: absorb once, then link

When the fragment is ordered and its plate is uploaded, an incoming row will
carry DNA identical to the promoted one. The existing linked-stock mechanism
already covers identical DNA in general, so the rule here is deliberately
narrow:

- **A promoted row that has no plate and no well is absorbed by the first
  arriving stock of the same DNA.** The arriving plate, well, location and
  stock figures are written onto the promoted row, which keeps its id and its
  `optimised` metadata. No new row is inserted.
- **Any row that already has a plate and well is never touched.** A second
  tube of the same DNA becomes a linked stock, exactly as it does today.

Absorbing in place rather than inserting-and-archiving matters because every
reference in the app — build lists, assembly snapshots, worksheets — is by
fragment id. Keeping the id keeps all of them working, and leaves one row
holding both the design provenance and the physical location.

The match is on exact DNA, the same rule the hover card uses. Because
identical DNA can be intentional, this is **proposed, not imposed**: the
reconciliation is shown in the upload preview that both upload paths already
have, listing which incoming rows would be absorbed into which promoted
fragments, and the user confirms before anything is written.

### Searches offer the family

`/api/fragments` results gain the family: for a row in an optimisation
lineage, the related rows with their own locations and optimisation details.
Both consumers of that endpoint — the Assembly search and the mRNA assemble
builder — present them as alternatives, so choosing between "the original" and
"the human MaxCAI version in plate P7 well C02" happens at the point of
choosing a fragment, rather than by remembering which is which.

Family members that are archived or have no location are still listed, marked
as such, so the absence of a tube is visible rather than silent.

## Interface

**Fragment chips.** Assembly-derived inputs already render a chain of chips
with a shared tooltip (`mrna-fragments.js`, `assemblyCards`). Each chip gains
an **always-visible state marker** — a small glyph and short label, not
colour alone — because the anti-goals forbid putting the mismatch warning
only in a tooltip, and the shared tooltip is exactly that. This changes chip
markup and layout, not only the palette. *(Builder's call.)*

**Pasted CDS inputs.** These have no chips, so reusable ranges are shown as a
band beneath the sequence field, using the same states and hover card.

**Hover card** shows: fragment name and state; method; species; any differing
settings; where the optimised fragment lives, resolved as described under
*Resolving a reused fragment to its promoted row* — plate, well and the
free-text `location` field once it has been promoted and shelved, and
otherwise a plain statement that it has not been ordered; and the source
worksheet — its name, workbench, starred and archived status, and date.

**Reuse and import actions.** On a reusable region: *Reuse* substitutes the
optimised DNA and locks the region. *Promote to library* creates the library
fragment. *Add to build list* and *Add to assemble* carry the promoted
fragment by id; before promotion they are offered as a single action that
promotes and adds, so the common path is one click. Users without
`can_upload` see everything and can reuse, but cannot promote.

**Region controls.** The per-input "Preserve CDS regions" field stays and
gains a sibling mode: *optimise the whole CDS* (today's behaviour, the
default) or *optimise only these regions*. In the second mode the client
sends the complement as `preserve_regions`; `mutable_regions()` already
computes complements server-side, so no engine change is needed. One action
adds every reused region to the preserved set.

## Failure at the seams

A region optimised under different GC bounds or a different avoided-enzyme
set can create a restriction site or a GC excursion where it meets newly
optimised neighbours. Reuse is therefore not trusted on the strength of its
history:

- **Before a run**, the batch's exclusions are checked across the CDS as it
  would be submitted. This check runs in the web process and so cannot cover
  the `mrnarchitect` manufacture-site list. It therefore states in the
  interface which checks it ran and which it could not, rather than implying
  a clean bill of health. *(Builder's call.)*
- **During a run**, locked regions may make the constraints unsatisfiable.
  The optimiser already raises `NoSolutionError`; the requirement is that the
  message names the locked and reused regions as a likely cause.

## Privacy

The index is read only from worksheets belonging to the requesting user. The
query is written as "worksheets visible to me" from the start, so that when
worksheet sharing is built the same query widens with no change here.

Promotion does write to the shared library, and the line between the two is
deliberate. The history index stays private: nothing about which worksheets
a user holds, what they are called, or what they are working on becomes
visible to anyone else. A promoted fragment is a deliberate publication, like
any other upload, and carries only facts about the DNA itself — species,
method and a parameter checksum — never the worksheet it came from. The
interface says plainly, at the point of promotion, that the sequence is
being added to the library everyone shares.

## Left to the builder

- Module layout beyond `app/mrna_history.py`, and where the lookup endpoint
  belongs (`app/mrna.py` is the obvious home).
- Whether lookups are per input or per batch, and their debounce.
- Exact colours and glyphs, drawn from the existing palette and dark theme,
  and the hover card's markup.
- Test layout, following the existing split between `pytest` and node `.cjs`.
- Whether the lazy rebuild runs inline on read or hands off to a background
  pass when many worksheets need it at once.
- The default name for a promoted fragment, and whether the user may edit it
  before promotion. It should make the species and method evident without
  naming the worksheet.
- How the family is presented in each of the two search surfaces, which have
  different densities.
- Whether absorption is offered in the plate upload preview only, or in the
  custom upload preview as well, on first release.

## Sequencing

The work falls into three parts, and they are worth building in this order
because each is testable before the next exists:

1. **History and matching** — the index column, extraction, the lookup, and
   the reuse states on inputs. Advisory only; nothing is written.
2. **Reuse and promotion** — substituting optimised DNA, locking regions,
   promoting to the library, and the family marks on the Fragments page.
3. **Arrival and search** — absorption in the upload preview, and the family
   in fragment searches.

Part 3 can only be exercised once something has been promoted and physically
ordered, so it is last by necessity as well as by choice.
