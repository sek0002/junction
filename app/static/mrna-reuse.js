/* Reuse states for mRNA inputs: what was optimised before, and under what settings. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.JunctionMRNAReuse=api;})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const SPECIES={'homo-sapiens':'Human','mus-musculus':'Mouse'};
  const METHODS={cai:'MaxCAI',tai:'MaxtAI'};
  // Label as well as glyph: the state must survive being read aloud, printed in
  // black and white, or seen by someone who cannot tell the colours apart.
  const MARKERS={
    none:{label:'No earlier optimisation',glyph:''},
    equivalent:{label:'Optimised before · same settings',glyph:'◆'},
    differs:{label:'Optimised before · settings differ',glyph:'◈'}};

  function stateFor(entries){
    if(!entries||!entries.length)return 'none';
    return entries.some(entry=>entry&&entry.state==='differs')?'differs':'equivalent';
  }

  function markerFor(state){return MARKERS[state]||MARKERS.none;}

  // An unknown value is shown as it was stored rather than dropped: a worksheet
  // from a later release must not come back looking like it had no settings.
  const species=value=>SPECIES[value]||value||'Unknown species';
  const method=value=>METHODS[value]||value||'Unknown method';

  function placeOf(promoted){
    const well=[promoted.plate_id||'',promoted.well||''].filter(Boolean).join(' / ');
    return [promoted.location||'',well].filter(Boolean).join(' · ')||'Location not set';
  }

  // A worksheet restored from disk remembers only the state word. Without a
  // source there is nothing truthful to put on a card, and a card that filled
  // the gaps in would be asserting settings and stock it does not know.
  function cardHtml(entry){
    if(!entry||!entry.source)return '';
    const source=entry.source;
    const state=entry.state==='differs'?'differs':'equivalent';
    const marks=[source.starred?'Starred':'',source.archived?'Archived':''].filter(Boolean).join(' · ');
    const settings=[species(entry.organism),method(entry.objective),
      entry.codons?entry.codons+' codons':''].filter(Boolean).join(' · ');
    const difference=state==='differs'
      ?`<p class="mrna-reuse-differs">Settings differ: ${esc((entry.differences||[]).join(', '))}</p>`
      :'<p class="mrna-reuse-same">Optimised under these settings.</p>';
    const place=entry.promoted
      ?`<p class="mrna-reuse-place">In the library at ${esc(placeOf(entry.promoted))}</p>`
      :'<p class="mrna-reuse-place muted">This fragment has not been ordered yet.</p>';
    return `<article class="mrna-reuse-card is-${state}">`
      +`<h4>${esc(entry.fragment_name||'Donor fragment')}</h4>`
      +`<p class="mrna-reuse-settings">${esc(settings)}</p>`
      +difference+place
      +`<p class="mrna-reuse-source muted">From ${esc(source.worksheet_name||'a saved worksheet')}`
      +(marks?` · ${esc(marks)}`:'')+'</p></article>';
  }

  function bands(entries,cdsLength){
    const length=Number(cdsLength)||0;
    if(length<=0)return [];
    const made=[];
    for(const entry of entries||[]){
      const start=Math.max(1,Number(entry.cds_start)||0),end=Math.min(length,Number(entry.cds_end)||0);
      if(!(end>=start))continue;
      const state=entry.state==='differs'?'differs':'equivalent',mark=MARKERS[state];
      made.push({start,end,state,label:mark.label,glyph:mark.glyph,
        percent_start:(start-1)/length*100,percent_width:(end-start+1)/length*100});
    }
    return made;
  }

  // Only the state crosses a save. The rest of an entry — worksheet names,
  // locations, settings — is live information that would go stale on disk, and
  // a worksheet is a file a user can edit, so anything restored from one is
  // treated as untrusted and reduced to a state this release knows.
  const KNOWN=['equivalent','differs'];
  function snapshotReuse(byRecord){
    const kept={};
    for(const [id,byIndex] of Object.entries(byRecord&&typeof byRecord==='object'?byRecord:{})){
      if(!byIndex||typeof byIndex!=='object')continue;
      const indexes={};
      for(const [index,entries] of Object.entries(byIndex)){
        const states=(Array.isArray(entries)?entries:[])
          .filter(entry=>entry&&KNOWN.includes(entry.state)).map(entry=>({state:entry.state}));
        if(states.length)indexes[index]=states;
      }
      if(Object.keys(indexes).length)kept[id]=indexes;
    }
    return kept;
  }

  const restoreReuse=saved=>snapshotReuse(saved);

  return {stateFor,markerFor,cardHtml,bands,snapshotReuse,restoreReuse};
});
