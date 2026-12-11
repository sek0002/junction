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
