/* Reuse states, cards and bands as the mRNA page renders them. */
const test = require('node:test');
const assert = require('node:assert');
const { stateFor, markerFor, cardHtml, bands } = require('../app/static/mrna-reuse.js');

const base = {
  fragment_name: 'eGFP-N', organism: 'homo-sapiens', objective: 'cai',
  state: 'equivalent', differences: [], promoted: null, codons: 42,
  source: { worksheet_name: 'LNP 2', starred: true, archived: false },
};

test('a differing entry outranks an equivalent one for the chip state', () => {
  assert.equal(stateFor([{ state: 'equivalent' }, { state: 'differs' }]), 'differs');
  assert.equal(stateFor([{ state: 'equivalent' }]), 'equivalent');
  assert.equal(stateFor([]), 'none');
});

test('every state has a visible label as well as a glyph', () => {
  for (const state of ['none', 'equivalent', 'differs']) {
    assert.ok(markerFor(state).label.length > 0, state);
    assert.ok(typeof markerFor(state).glyph === 'string');
  }
});

test('the card names the method, species and that it is not yet ordered', () => {
  const html = cardHtml(base);
  assert.match(html, /eGFP-N/);
  assert.match(html, /Human/);
  assert.match(html, /MaxCAI/);
  assert.match(html, /not been ordered/);
});

test('the card names each differing setting', () => {
  const html = cardHtml({ ...base, state: 'differs', differences: ['organism', 'gc_global_max'] });
  assert.match(html, /organism/);
  assert.match(html, /gc_global_max/);
});

test('the card says where a promoted fragment lives', () => {
  const html = cardHtml({ ...base, promoted: { id: 7, plate_id: 'P3', well: 'B4', location: 'Freezer 2' } });
  assert.match(html, /Freezer 2/);
  assert.match(html, /P3/);
  assert.match(html, /B4/);
  assert.doesNotMatch(html, /not been ordered/);
});

test('the card names the worksheet the donor came from', () => {
  assert.match(cardHtml(base), /LNP 2/);
});

test('an archived worksheet is marked as one', () => {
  const html = cardHtml({ ...base, source: { worksheet_name: 'Old run', starred: false, archived: true } });
  assert.match(html, /Archived/i);
});

test('card markup escapes hostile names', () => {
  const html = cardHtml({ ...base, fragment_name: '<script>alert(1)</script>' });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test('card markup escapes a hostile worksheet name', () => {
  const html = cardHtml({ ...base, source: { worksheet_name: '<img src=x onerror=1>', starred: false, archived: false } });
  assert.doesNotMatch(html, /<img/);
});

test('an unknown species or method is shown as given rather than dropped', () => {
  const html = cardHtml({ ...base, organism: 'rattus-norvegicus', objective: 'bananas' });
  assert.match(html, /rattus-norvegicus/);
  assert.match(html, /bananas/);
});

test('bands map CDS coordinates onto percentages', () => {
  const [band] = bands([{ cds_start: 1, cds_end: 30, state: 'equivalent' }], 300);
  assert.equal(band.percent_start, 0);
  assert.equal(band.percent_width, 10);
});

test('a band in the middle starts where its region starts', () => {
  const [band] = bands([{ cds_start: 151, cds_end: 300, state: 'differs' }], 300);
  assert.equal(band.percent_start, 50);
  assert.equal(band.percent_width, 50);
  assert.equal(band.state, 'differs');
});

test('bands are empty when the CDS length is unknown', () => {
  assert.deepEqual(bands([{ cds_start: 1, cds_end: 30, state: 'equivalent' }], 0), []);
});

test('a band never runs past the end of the CDS', () => {
  const [band] = bands([{ cds_start: 280, cds_end: 400, state: 'equivalent' }], 300);
  assert.ok(band.percent_start + band.percent_width <= 100);
});

/* Chips on an input's donor fragments, and reuse state across a save. */
const { assemblyCards } = require('../app/static/mrna-fragments.js');
const { snapshotReuse, restoreReuse } = require('../app/static/mrna-reuse.js');

const recordWithTwoFragments = () => ({
  id: 'input-1',
  assembly: {
    fragments: [{ name: 'Part A', sequence: 'ACGTACGTAC' }, { name: 'Part B', sequence: 'ACGTACGTAC' }],
    left_overhang: 'TTTG', right_overhang: 'CGAA',
  },
  build_cards: [{ left: 'TTTG', right: 'CGAG' }, { left: 'CGAG', right: 'CGAA' }],
});

test('a chip carries an always-visible marker, not colour alone', () => {
  const html = assemblyCards(recordWithTwoFragments(), { 0: [{ state: 'differs' }] });
  const chip = html.split('data-fragment-index="0"')[1];
  assert.match(chip, /data-reuse-state="differs"/);
  assert.match(chip, /class="mrna-reuse-marker"/);
});

test('a fragment with no reuse carries the none state', () => {
  assert.match(assemblyCards(recordWithTwoFragments(), {}), /data-reuse-state="none"/);
});

test('chips still render when no reuse is known at all', () => {
  assert.match(assemblyCards(recordWithTwoFragments()), /data-reuse-state="none"/);
});

test('reuse state survives a worksheet snapshot and restore', () => {
  const state = snapshotReuse({ 'input-1': { 0: [{ state: 'equivalent' }] } });
  assert.deepEqual(restoreReuse(state), { 'input-1': { 0: [{ state: 'equivalent' }] } });
});

test('a hand-edited worksheet cannot inject an unknown state', () => {
  const restored = restoreReuse({ 'input-1': { 0: [{ state: '<img src=x>' }, { state: 'differs' }] } });
  assert.deepEqual(restored, { 'input-1': { 0: [{ state: 'differs' }] } });
});

test('restoring rubbish yields no reuse rather than throwing', () => {
  assert.deepEqual(restoreReuse(null), {});
  assert.deepEqual(restoreReuse('nonsense'), {});
  assert.deepEqual(restoreReuse({ 'input-1': 'nonsense' }), {});
});

// A restored worksheet remembers only the state word. The card must not dress
// that back up as knowledge of species, settings or stock location.
test('a restored stub renders no card at all', () => {
  assert.equal(cardHtml({ state: 'equivalent' }), '');
  assert.equal(cardHtml({ state: 'differs' }), '');
});

test('a card still renders once the lookup has answered', () => {
  const html = cardHtml(base);
  assert.match(html, /Optimised under these settings/);
});

test('a band says its state in words, not only in colour', () => {
  const [equivalent] = bands([{ cds_start: 1, cds_end: 60, state: 'equivalent' }], 300);
  const [differs] = bands([{ cds_start: 1, cds_end: 60, state: 'differs' }], 300);
  assert.equal(equivalent.label, 'Optimised before · same settings');
  assert.equal(differs.label, 'Optimised before · settings differ');
  assert.equal(differs.glyph, '◈');
  assert.notEqual(equivalent.label, differs.label);
});

/* Reuse actions: substituting a donor, choosing a version, promoting to the library. */
const { panelHtml, versionLabel, substituteSequence, substituteAssembly, parseRanges,
  formatRanges, addRange, complementRanges, promoteConfirmation } = require('../app/static/mrna-reuse.js');

const version = { dna: 'AAACCCGGGTTTAAA', cds_slice: 'CCCGGGTTT', changed_nt: 6,
  input_name: 'mB7H3-mCD28z', candidate_name: 'mB7H3-mCD28z / CAI 1', promoted: null };
const entry = { ...base, cds_start: 4, cds_end: 12, versions: [version],
  substitute: { kind: 'sequence', fragment_index: null }, substitute_blocked: null };
const second = { ...version, dna: 'AAACCAGGGTTTAAA', cds_slice: 'CCAGGGTTT',
  changed_nt: 9, input_name: 'hHER2-mCD28z', candidate_name: 'hHER2-mCD28z / CAI 1' };
const placed = { id: 7, plate_id: '', well: '', location: '' };

test('splicing replaces exactly the matched codons', () => {
  assert.equal(substituteSequence('ATGAAAAAAAAATAA', entry, version), 'ATGCCCGGGTTTTAA');
});
test('a region that no longer fits is refused, not silently moved', () => {
  assert.throws(() => substituteSequence('ATGAAA', entry, version), /no longer matches/);
});
test('a slice of the wrong length is refused', () => {
  assert.throws(() => substituteSequence('ATGAAAAAAAAATAA', entry, { ...version, cds_slice: 'CCC' }),
    /no longer matches/);
});
test('an assembly substitution replaces only its own donor', () => {
  const input = { fragments: [{ sequence: 'AAA' }, { sequence: 'TTT' }] };
  const made = substituteAssembly(input,
    { ...entry, substitute: { kind: 'assembly', fragment_index: 1 } }, version);
  assert.deepEqual(made.fragments.map(f => f.sequence), ['AAA', version.dna]);
  assert.deepEqual(input.fragments.map(f => f.sequence), ['AAA', 'TTT']);
});
test('an assembly substitution needs an assembly substitute', () => {
  assert.throws(() => substituteAssembly({ fragments: [{ sequence: 'AAA' }] }, entry, version),
    /no longer matches/);
  assert.throws(() => substituteAssembly({ fragments: [{ sequence: 'AAA' }] },
    { ...entry, substitute: { kind: 'assembly', fragment_index: 4 } }, version), /no longer matches/);
});
test('several candidates are offered as a choice, not as identical cards', () => {
  const html = panelHtml([{ ...entry, versions: [version, second] }], { canPromote: true });
  assert.match(html, /data-reuse-version/);
  assert.match(html, /mB7H3-mCD28z/); assert.match(html, /hHER2-mCD28z/);
  assert.equal((html.match(/<option/g) || []).length, 2);
  assert.notEqual(versionLabel(version), versionLabel(second));
});
test('the chooser keeps the order it was given', () => {
  const html = panelHtml([{ ...entry, versions: [second, version] }], { canPromote: true });
  assert.ok(html.indexOf('hHER2-mCD28z') < html.indexOf('mB7H3-mCD28z / CAI 1'));
});
test('the chooser reads each version, not the entry, for what is in the library', () => {
  const html = panelHtml([{ ...entry, promoted: null,
    versions: [{ ...version, promoted: placed }, second] }], { canPromote: true });
  const [first, other] = html.split('<option').slice(1);
  assert.match(first, /in the library/);
  assert.doesNotMatch(other, /in the library/);
});
test('the label leads with the construct and strategy, not the nt count', () => {
  const matched = { ...version, candidate_name: 'mB7H3-mCD28z / Matched CAI 1' };
  assert.match(versionLabel(matched), /^mB7H3-mCD28z \/ Matched CAI 1/);
  assert.match(versionLabel(matched), /6 nt changed$/);
  assert.equal(versionLabel({ changed_nt: 0, input_name: '', candidate_name: '' }),
               'Optimised version');
  assert.match(versionLabel({ changed_nt: 3, input_name: 'Parent', candidate_name: '' }), /^Parent · 3 nt changed$/);
});
test('a single candidate needs no chooser', () => {
  assert.doesNotMatch(panelHtml([entry], { canPromote: true }), /data-reuse-version/);
});
test('each entry is one indexed item carrying its card', () => {
  const html = panelHtml([entry, { ...entry, fragment_name: 'Other' }], { canPromote: true });
  assert.equal((html.match(/<li[^>]*data-reuse-index=/g) || []).length, 2);
  assert.match(html, /data-reuse-index="1"/);
  assert.match(html, /mrna-reuse-card/);
  assert.equal(panelHtml([], { canPromote: true }), '');
});
test('ranges round-trip and merge', () => {
  assert.deepEqual(parseRanges('1-60, 301-360'), [[1, 60], [301, 360]]);
  assert.equal(formatRanges([[1, 60], [301, 360]]), '1-60, 301-360');
  assert.deepEqual(addRange([[1, 60]], [55, 90]), [[1, 90]]);
  assert.throws(() => parseRanges('rubbish'), /1-60, 301-360/);
  assert.deepEqual(parseRanges('  '), []);
});
test('a new range is slotted in order and touching ranges join', () => {
  assert.deepEqual(addRange([[301, 360]], [1, 60]), [[1, 60], [301, 360]]);
  assert.deepEqual(addRange([[1, 60]], [61, 90]), [[1, 90]]);
});
test('the complement is what the optimiser may change', () => {
  assert.deepEqual(complementRanges([[10, 30]], 60), [[1, 9], [31, 60]]);
  assert.deepEqual(complementRanges([], 60), [[1, 60]]);
  assert.deepEqual(complementRanges([[1, 60]], 60), []);
  assert.deepEqual(complementRanges([[20, 40], [10, 25]], 60), [[1, 9], [41, 60]]);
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
  assert.doesNotMatch(panelHtml([entry], { canPromote: true }), /data-reuse-promote[^>]*disabled/);
  assert.match(panelHtml([entry], { canPromote: true }), /data-reuse-promote/);
});
test('promotion says the library is shared with everyone', () => {
  assert.match(panelHtml([entry], { canPromote: true }), /library everyone shares/);
  assert.match(panelHtml([entry], { canPromote: false }), /library everyone shares/);
  const promoted = { ...entry, promoted: placed };
  assert.doesNotMatch(panelHtml([promoted], { canPromote: true }), /library everyone shares/);
});
test('an already promoted donor names its library row instead', () => {
  const html = panelHtml([{ ...entry, promoted: placed }], { canPromote: true });
  assert.doesNotMatch(html, /data-reuse-promote/);
  assert.match(html, /Location not set/);
});
test('panel markup escapes hostile text', () => {
  const hostile = '<script>x</script>';
  const html = panelHtml([{ ...entry, substitute: null, substitute_blocked: hostile,
    promoted: { ...placed, location: hostile },
    versions: [{ ...version, candidate_name: hostile }, { ...second, candidate_name: '"><img src=x>' }] }],
    { canPromote: true });
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;script&gt;/);
});
test('the confirmation says the sequence joins the shared library and never names the worksheet', () => {
  const text = promoteConfirmation(entry, version);
  assert.match(text, /library everyone shares/);
  assert.match(text, /eGFP-N/);
  assert.doesNotMatch(text, /LNP 2/);
});

/* A chip only reads as clickable when one of its donors can actually be used. */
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

// Refusing to promote a version that is already in the library has to say where
// it went, in the words the card already uses rather than a second wording.
test('the library place of a stock is readable on its own', () => {
  const { placeOf } = require('../app/static/mrna-reuse.js');
  assert.equal(placeOf({ id: 7, plate_id: 'P3', well: 'B4', location: 'Freezer 2' }), 'Freezer 2 · P3 / B4');
  assert.equal(placeOf(placed), 'Location not set');
});
