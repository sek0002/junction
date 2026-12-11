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
