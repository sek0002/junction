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
  formatRanges, addRange, removeRange, complementRanges, promoteConfirmation } = require('../app/static/mrna-reuse.js');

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
  assert.throws(() => substituteSequence('ATGAAA', entry, version), /no longer lines up/);
});
test('a slice of the wrong length is refused', () => {
  assert.throws(() => substituteSequence('ATGAAAAAAAAATAA', entry, { ...version, cds_slice: 'CCC' }),
    /no longer lines up/);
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
    /no longer lines up/);
  assert.throws(() => substituteAssembly({ fragments: [{ sequence: 'AAA' }] },
    { ...entry, substitute: { kind: 'assembly', fragment_index: 4 } }, version), /no longer lines up/);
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
  assert.match(html, /In the library/);
});
// Until a promoted row is shelved it has no tube, which is every promoted row
// on the day it is made; "In the library at Location not set" reads as a bug.
test('a promoted row nobody has shelved says so rather than naming a place', () => {
  const html = panelHtml([{ ...entry, promoted: placed }], { canPromote: true });
  assert.match(html, /In the library · no tube yet/);
  assert.doesNotMatch(html, /Location not set/);
  assert.doesNotMatch(html, /In the library at/);
});
test('the library line is printed once for one entry, not once per renderer', () => {
  const html = panelHtml([{ ...entry, promoted: { ...placed, plate_id: 'P7', well: 'C02' } }],
    { canPromote: true });
  assert.equal((html.match(/In the library/g) || []).length, 1);
  assert.match(html, /In the library at P7 \/ C02/);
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
  assert.equal(placeOf(placed), 'no tube yet');
});

/* In "only these regions" the field is the optimise list, so reusing a region
   takes it out of that list. The same two buttons write it in both modes. */
test('a range can be taken back out of a set', () => {
  assert.deepEqual(removeRange([[1, 60]], [10, 30]), [[1, 9], [31, 60]]);
  assert.deepEqual(removeRange([[1, 60]], [1, 60]), []);
  assert.deepEqual(removeRange([[1, 60]], [70, 90]), [[1, 60]]);
  assert.deepEqual(removeRange([[5, 20]], [1, 10]), [[11, 20]]);
  assert.deepEqual(removeRange([], [1, 9]), []);
});
test('taking a range out spans every set it overlaps and leaves the rest', () => {
  assert.deepEqual(removeRange([[1, 20], [31, 60]], [15, 40]), [[1, 14], [41, 60]]);
  assert.deepEqual(removeRange([[31, 60], [1, 20]], [100, 120]), [[1, 20], [31, 60]]);
});

const fs = require('node:fs'), vm = require('node:vm');
const mrnaSource = fs.readFileSync('app/static/mrna.js', 'utf8');
// The panel's two write paths, run as the page defines them.
const writePaths = mrnaSource.slice(mrnaSource.indexOf("  const GONE='"),
  mrnaSource.indexOf('  reusePanel.addEventListener('));
const Reuse = require('../app/static/mrna-reuse.js');

function panelActions(record, entries = []) {
  const said = [], closed = [], rendered = [], saved = [];
  const context = vm.createContext({
    reuseApi: () => Reuse,
    normalize: text => String(text).replace(/\s/g, '').toUpperCase().replace(/U/g, 'T'),
    reuseStatus: message => said.push(message),
    chosenVersion: (item, which) => which.versions[0],
    reusePanelRecord: record,
    reuseEntries: { [record.id]: entries },
    closeReusePanel: () => closed.push(true),
    renderRecords: () => rendered.push(true),
    save: () => saved.push(true),
    request: async () => { throw Error('No request belongs on this path.'); },
    post: body => body,
  });
  vm.runInContext(writePaths, context);
  return { context, said, closed, saved };
}

const pasted = extra => ({ id: 'input-1', name: 'Sequence 1', kind: 'nucleotide',
  sequence: 'ATGAAAAAAAAATAA', group: 'Multiplex 1', custom_utrs: false,
  preserve: '', preserve_mode: 'whole', ...extra });
const reusableAt = (start, end) => ({ ...entry, cds_start: start, cds_end: end });

test('reusing a donor preserves its region when the whole CDS is optimised', async () => {
  const record = pasted();
  const { context, saved } = panelActions(record, [entry]);
  await context.applyReuse(entry, {}, {});
  assert.equal(record.sequence, 'ATGCCCGGGTTTTAA');
  assert.equal(record.preserve, '4-12');
  assert.equal(saved.length, 1);
});
test('reusing a donor takes its region out of the optimise list in regions mode', async () => {
  const record = pasted({ preserve: '1-60', preserve_mode: 'regions' });
  const { context, said } = panelActions(record, [entry]);
  await context.applyReuse(entry, {}, {});
  assert.equal(record.sequence, 'ATGCCCGGGTTTTAA');
  // The DNA just reused must not be the next run's to overwrite.
  assert.equal(record.preserve, '1-3, 13-60');
  assert.deepEqual(said, ['']);
});
test('locking every reusable region adds them all when the whole CDS is optimised', () => {
  const record = pasted();
  const { context } = panelActions(record,
    [reusableAt(4, 12), reusableAt(20, 30), { ...reusableAt(40, 50), substitute: null }]);
  context.lockReusableRegions();
  assert.equal(record.preserve, '4-12, 20-30');
});
test('locking every reusable region removes them from the optimise list in regions mode', () => {
  const record = pasted({ preserve: '1-60', preserve_mode: 'regions' });
  const { context } = panelActions(record,
    [reusableAt(4, 12), reusableAt(20, 30), { ...reusableAt(40, 50), substitute: null }]);
  context.lockReusableRegions();
  assert.equal(record.preserve, '1-3, 13-19, 31-60');
});
test('locking says so rather than writing nothing when no region can be reused', () => {
  const record = pasted({ preserve: '7-9' });
  const { context, said, closed } = panelActions(record, [{ ...reusableAt(4, 12), substitute: null }]);
  context.lockReusableRegions();
  assert.equal(record.preserve, '7-9');
  assert.match(said[0], /can be reused/);
  assert.equal(closed.length, 0);
});

/* What the batch is actually sent, in each Optimise mode. */
const batchPayload = mrnaSource.slice(mrnaSource.indexOf('  function payload(mode){'),
  mrnaSource.indexOf('  function switchTab('));

function payloadFor(record) {
  const context = vm.createContext({
    reuseApi: () => Reuse,
    normalize: text => String(text).replace(/\s/g, '').toUpperCase().replace(/U/g, 'T'),
    validateEnzymeInput: () => {},
    parameters: () => ({}),
    recordParameters: () => null,
    value: () => false,
    n: () => null,
    parameterPresets: [],
    presetSelection: '',
    records: [record],
  });
  vm.runInContext(batchPayload, context);
  return () => context.payload('design').records[0];
}

test('the whole-CDS mode sends the regions the field names', () => {
  const sent = payloadFor(pasted({ preserve: '4-12' }))();
  assert.deepEqual(sent.preserve_regions, [[4, 12]]);
});
test('regions mode sends everything the named regions leave out', () => {
  const sent = payloadFor(pasted({ preserve: '4-12', preserve_mode: 'regions' }))();
  assert.deepEqual(sent.preserve_regions, [[1, 3], [13, 15]]);
});
// An empty field there means "optimise nothing", which would run the batch and
// change not one codon, so it is refused rather than run.
test('regions mode refuses an empty field instead of optimising nothing', () => {
  assert.throws(payloadFor(pasted({ preserve: '  ', preserve_mode: 'regions' })),
    /region to optimise/);
  assert.throws(payloadFor(pasted({ preserve: '', preserve_mode: 'regions' })), /Sequence 1/);
});

const { exclusionHtml, failureNote } = require('../app/static/mrna-reuse.js');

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
test('nothing skipped and nothing found says only what was checked', () => {
  const html = exclusionHtml({ name: 'Input 1', problems: [], checked: ['BsaI'], skipped: [] });
  assert.match(html, /No sites found for BsaI/);
});
test('the exclusion note escapes what it was given', () => {
  const html = exclusionHtml({ name: '<b>x</b>', problems: ['<img src=x onerror=1>'],
    checked: ['<i>'], skipped: ['<u>'] });
  assert.doesNotMatch(html, /<img|<i>|<u>|<b>/);
});
test('an answer with nothing in it renders nothing', () => {
  assert.equal(exclusionHtml(null), '');
  assert.equal(exclusionHtml({ problems: [], checked: [], skipped: [] }), '');
});
test('a failed run names the locked regions as a likely cause', () => {
  const note = failureNote('No solution found.', { preserve: '1-60, 301-360' });
  assert.match(note, /1-60/); assert.match(note, /301-360/);
});
test('a run with nothing locked gets no such note', () => {
  assert.equal(failureNote('No solution found.', { preserve: '' }), '');
  assert.equal(failureNote('No solution found.', undefined), '');
});
test('in regions mode the locked regions are the complement of the field', () => {
  const note = failureNote('No solution found.',
    { preserve: '4-12', preserve_mode: 'regions', sequence: 'A'.repeat(30) });
  assert.match(note, /1-3/); assert.match(note, /13-30/);
  assert.doesNotMatch(note, /4-12/);
});
test('regions mode that frees everything locks nothing', () => {
  assert.equal(failureNote('x', { preserve: '1-30', preserve_mode: 'regions',
    sequence: 'A'.repeat(30) }), '');
});
test('an unreadable field gives no note rather than a wrong one', () => {
  assert.equal(failureNote('x', { preserve: 'abc' }), '');
});
test('a protein record measures its locked complement in nucleotides', () => {
  const note = failureNote('x', { preserve: '1-3', preserve_mode: 'regions',
    kind: 'protein', sequence: 'MKK' });
  assert.match(note, /4-9/);
});

/* A protein record's band. Entry coordinates count nucleotides (cds_start is
   codon*3-2) while the record's own text counts residues, so the band has to be
   measured against the CDS the residues stand for. */
const bandSource = mrnaSource.slice(mrnaSource.indexOf('  const reuseKey=entry=>'),
  mrnaSource.indexOf('  // Painted in place rather than re-rendered'));

function bandFor(record, entries) {
  const context = vm.createContext({
    reuseApi: () => Reuse,
    normalize: text => String(text).replace(/\s/g, '').toUpperCase().replace(/U/g, 'T'),
    escape: x => String(x ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;',
      '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    reuseEntries: { [record.id]: entries },
  });
  vm.runInContext(bandSource, context);
  return context.bandInner(record);
}

const protein = extra => ({ id: 'input-1', name: 'Sequence 1', kind: 'protein',
  sequence: 'M'.repeat(100), ...extra });

test('a protein band is measured in the nucleotides its residues stand for', () => {
  // 100 residues are 300 bases: a band over the last third must be drawn, and
  // a band over the first tenth must not be drawn three times too wide.
  const last = bandFor(protein(), [{ cds_start: 271, cds_end: 300, state: 'equivalent' }]);
  assert.match(last, /width:10\.000%/);
  assert.match(last, /left:90\.000%/);
  const first = bandFor(protein(), [{ cds_start: 1, cds_end: 30, state: 'equivalent' }]);
  assert.match(first, /width:10\.000%/);
});
test('a pasted CDS band is still measured in its own bases', () => {
  const html = bandFor(protein({ kind: 'nucleotide', sequence: 'A'.repeat(300) }),
    [{ cds_start: 271, cds_end: 300, state: 'equivalent' }]);
  assert.match(html, /width:10\.000%/);
  assert.match(html, /left:90\.000%/);
});
test('a band segment with nothing to substitute is inert', () => {
  const html = bandFor(protein(), [{ cds_start: 1, cds_end: 30, state: 'equivalent' }]);
  assert.doesNotMatch(html, /data-reuse-actionable/);
  assert.match(html, /^<span /);
});

/* The lock-all button writes nucleotide ranges into the record's preserve field,
   so it has to be disabled — not merely apologised to afterwards — for a record
   no entry can be substituted into. */
const panelRender = mrnaSource.slice(mrnaSource.indexOf('  function renderReusePanel(){'),
  mrnaSource.indexOf('  // A fresh lookup replaces every entry object'));

function lockAllButton(record, entries) {
  const node = () => ({ innerHTML: '', querySelectorAll: () => [], querySelector: () => null });
  const items = node(), lockAll = { disabled: null }, subject = { textContent: '' };
  const context = vm.createContext({
    reuseApi: () => Reuse,
    win: { JunctionAccount: { allowed: () => true } },
    $: id => ({ 'reuse-items': items, 'reuse-lock-all': lockAll,
      'reuse-subject': subject }[id] || node()),
    reusePanelEntries: entries,
    reusePanelRecord: record,
    reuseEntries: { [record.id]: entries },
  });
  vm.runInContext(panelRender, context);
  context.renderReusePanel();
  return lockAll;
}

test('lock-all is disabled when no entry of the record can be substituted', () => {
  const blocked = { ...entry, substitute: null, substitute_blocked: 'An optimised version is DNA.' };
  assert.equal(lockAllButton(protein(), [blocked]).disabled, true);
});
test('lock-all is enabled when a region really can be reused', () => {
  assert.equal(lockAllButton(pasted(), [entry]).disabled, false);
});

/* The locked set the exclusion check is asked about, read from the record's own
   two fields exactly as the batch payload reads them. */
const { lockedRegions } = require('../app/static/mrna-reuse.js');

test('the whole-CDS mode locks the regions the field names', () => {
  assert.deepEqual(lockedRegions(pasted({ preserve: '4-12' })), [[4, 12]]);
  assert.deepEqual(lockedRegions(pasted()), []);
});
// "Only these regions" with nothing named is a run payload() refuses outright,
// so it locks nothing. Reading it as a fully locked CDS would make every native
// excluded site in the input an amber problem the moment the mode is selected.
test('regions mode with nothing named locks nothing, not the whole CDS', () => {
  assert.deepEqual(lockedRegions(pasted({ preserve: '', preserve_mode: 'regions' })), []);
  assert.deepEqual(lockedRegions(pasted({ preserve: '   ', preserve_mode: 'regions' })), []);
});
test('regions mode locks everything the named regions leave out', () => {
  assert.deepEqual(lockedRegions(pasted({ preserve: '4-12', preserve_mode: 'regions' })),
    [[1, 3], [13, 15]]);
});
test('a protein record measures its locked set in nucleotides', () => {
  assert.deepEqual(lockedRegions(protein({ preserve: '4-300', preserve_mode: 'regions' })),
    [[1, 3]]);
});
test('an unreadable field is an error rather than a silent empty set', () => {
  assert.throws(() => lockedRegions(pasted({ preserve: 'the first bit' })), /1-60/);
});

test('the exclusion note separates a locked site from one the run will remove', () => {
  const html = exclusionHtml({ name: 'Input 1', checked: ['BsaI'], skipped: [],
    problems: ['Excluded BsaI recognition site at CDS bases 13–18 is inside a locked region.'],
    removable: ['EcoRI at CDS bases 40–45'] });
  assert.match(html, /inside a locked region/);
  assert.match(html, /EcoRI at CDS bases 40–45/);
  assert.match(html, /mrna-exclusions has-problems/);
});
test('sites the run will remove are not reported as problems', () => {
  const html = exclusionHtml({ name: 'Input 1', problems: [], checked: ['BsaI'], skipped: [],
    removable: ['BsaI at CDS bases 13–18'] });
  assert.doesNotMatch(html, /has-problems/);
  assert.match(html, /BsaI at CDS bases 13–18/);
  // Saying "no sites found" beside a site it just named would be a lie.
  assert.doesNotMatch(html, /No sites found/);
});
test('a clean answer still says no site was found in the locked DNA', () => {
  const html = exclusionHtml({ name: 'Input 1', problems: [], checked: ['BsaI'], skipped: [],
    removable: [] });
  assert.match(html, /No sites found/);
  assert.match(html, /BsaI/);
});
test('the exclusion note escapes the sites it was handed', () => {
  assert.doesNotMatch(exclusionHtml({ problems: [], checked: [], skipped: [],
    removable: ['<img src=x onerror=1>'] }), /<img/);
});

/* A restored worksheet must not keep the panel the previous one opened: it
   would be anchored at a record that no longer exists and offering its reuse. */
test('restoring a worksheet closes the reuse panel', () => {
  const restoreBody = mrnaSource.slice(mrnaSource.indexOf('  function restore(saved){'));
  assert.match(restoreBody.slice(0, restoreBody.indexOf('structureComparer.restore')),
    /closeReusePanel\(\)/);
});
