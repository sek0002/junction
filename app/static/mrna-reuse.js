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

  // Where a promoted row sits. Promotion puts DNA in the library; nobody has to
  // have shelved it, and until someone does there is no tube to send anyone to.
  const NO_TUBE='no tube yet';
  function placeOf(promoted){
    const well=[promoted.plate_id||'',promoted.well||''].filter(Boolean).join(' / ');
    return [promoted.location||'',well].filter(Boolean).join(' · ')||NO_TUBE;
  }

  // The card's one sentence about the library, written once so the places that
  // draw it cannot drift and no entry can be told twice.
  const libraryLine=promoted=>placeOf(promoted)===NO_TUBE
    ?'In the library · '+NO_TUBE:'In the library at '+placeOf(promoted);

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
      ?`<p class="mrna-reuse-place">${esc(libraryLine(entry.promoted))}</p>`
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

  // Promotion is publication: the worksheet a donor came from is private, the
  // library is not. This one sentence is shared by the panel and the confirmation
  // so the two can never disagree about what promotion does.
  const SHARED='adds this sequence to the library everyone shares';
  const MISMATCH='This region no longer lines up with the sequence.';
  const RANGE_ERROR='Preserved regions must look like 1-60, 301-360.';

  // The candidate name carries both the parent construct and the strategy, so it
  // leads and is never truncated; the count of changed nucleotides only breaks ties.
  function versionLabel(version){
    const v=version||{};
    const name=v.candidate_name||v.input_name||'';
    const changed=Number(v.changed_nt);
    const count=Number.isFinite(changed)&&(name||changed>0)?`${changed} nt changed`:'';
    return [name||'Optimised version',count].filter(Boolean).join(' · ');
  }

  const versionsOf=entry=>Array.isArray(entry&&entry.versions)?entry.versions:[];

  function substituteSequence(sequence,entry,version){
    const text=String(sequence??''),slice=String(version&&version.cds_slice||'');
    const start=Number(entry&&entry.cds_start),end=Number(entry&&entry.cds_end);
    if(!Number.isInteger(start)||!Number.isInteger(end)||start<1||end<start||end>text.length
      ||slice.length!==end-start+1)throw Error(MISMATCH);
    return text.slice(0,start-1)+slice+text.slice(end);
  }

  function substituteAssembly(assembly,entry,version){
    const target=entry&&entry.substitute,fragments=assembly&&assembly.fragments;
    if(!target||target.kind!=='assembly'||!Array.isArray(fragments)||!Number.isInteger(target.fragment_index)
      ||target.fragment_index<0||target.fragment_index>=fragments.length||!version||typeof version.dna!=='string')
      throw Error(MISMATCH);
    return {...assembly,fragments:fragments.map((fragment,index)=>
      index===target.fragment_index?{...fragment,sequence:version.dna}:fragment)};
  }

  function parseRanges(text){
    const raw=String(text??'');
    if(!raw.trim())return [];
    return raw.split(',').map(part=>{
      const match=part.trim().match(/^(\d+)\s*-\s*(\d+)$/);
      if(!match)throw Error(RANGE_ERROR);
      return [Number(match[1]),Number(match[2])];
    });
  }

  const formatRanges=ranges=>(ranges||[]).map(([start,end])=>`${start}-${end}`).join(', ');

  // Sorted, with overlapping and touching ranges joined: 1-60 and 61-90 name the
  // same nucleotides as 1-90.
  function merged(ranges){
    const out=[];
    for(const [start,end] of [...(ranges||[])].sort((a,b)=>a[0]-b[0]||a[1]-b[1])){
      const last=out[out.length-1];
      if(last&&start<=last[1]+1)last[1]=Math.max(last[1],end);
      else out.push([start,end]);
    }
    return out;
  }

  const addRange=(ranges,range)=>merged([...(ranges||[]),range]);

  // The counterpart: in "only these regions" the field lists what may change, so
  // a region that has just been reused has to leave that list rather than join it.
  function removeRange(ranges,[start,end]){
    const out=[];
    for(const [from,to] of merged(ranges)){
      if(from<start)out.push([from,Math.min(to,start-1)]);
      if(to>end)out.push([Math.max(from,end+1),to]);
    }
    return out.filter(([from,to])=>to>=from);
  }

  function complementRanges(ranges,length){
    const total=Number(length)||0,out=[];
    let next=1;
    for(const [start,end] of merged(ranges)){
      if(start>next)out.push([next,Math.min(start-1,total)]);
      next=Math.max(next,end+1);
    }
    if(next<=total)out.push([next,total]);
    return out.filter(([start,end])=>end>=start);
  }

  // The nucleotides a run may not change, read from the record's own two fields:
  // the field itself in "the whole CDS" mode, its complement in "only these
  // regions" mode. One reading for the whole page, so the batch payload and the
  // exclusion check can never disagree about what is locked.
  function lockedRegions(record){
    const ranges=parseRanges(record&&record.preserve);
    if(!record||record.preserve_mode!=='regions')return ranges;
    // "Only these regions" naming nothing is a run the page refuses, not a run
    // with the whole CDS locked. Reading it as the latter would make every
    // native excluded site a problem the moment the mode is chosen.
    if(!ranges.length)return [];
    const length=String(record.sequence??'').replace(/\s/g,'').length*(record.kind==='protein'?3:1);
    return complementRanges(ranges,length);
  }

  // Plain text for a confirm dialog, so nothing here is escaped for HTML. It
  // names the fragment but never the worksheet: the worksheet is private.
  function promoteConfirmation(entry,version){
    const name=(entry&&entry.fragment_name)||'this donor fragment';
    const what=version&&(version.candidate_name||version.input_name)?` (${versionLabel(version)})`:'';
    return `Promoting ${SHARED}. Add the optimised version of "${name}"${what} to the library everyone shares?\n\n`
      +'Everyone who uses Junction will be able to see and reuse it. This cannot be undone from here.';
  }

  function actionsHtml(entry,canPromote){
    const apply=entry.substitute
      ?'<button type="button" class="secondary compact" data-reuse-apply>Use the optimised version</button>'
      :`<p class="mrna-reuse-blocked muted">${esc(entry.substitute_blocked||'This donor cannot be substituted here.')}</p>`;
    // The card above has already said where it is; saying it again here only
    // gives the two lines a chance to disagree.
    const promote=entry.promoted
      ?''
      :`<button type="button" class="secondary compact" data-reuse-promote${canPromote?'':' disabled'}>Add to library</button>`
        +`<small class="mrna-reuse-shared muted">Promotion ${esc(SHARED)}.`
        +(canPromote?'':' Uploading to the library needs the upload right, which this account does not have.')+'</small>';
    return `<div class="mrna-reuse-actions">${apply}${promote}</div>`;
  }

  function chooserHtml(entry){
    const versions=versionsOf(entry);
    if(versions.length<2)return '';
    // Each option reads its own version's promoted: the entry's is set only
    // when every version agrees.
    return '<label class="mrna-reuse-version">Optimised version<select data-reuse-version>'
      +versions.map((version,index)=>`<option value="${index}">${esc(versionLabel(version)
        +(version.promoted?' · in the library':''))}</option>`).join('')+'</select></label>';
  }

  // What the web process could and could not check, in that order. Only a site
  // the run may not touch is a problem; one it can still reach is named as work
  // the run will do. A clean answer says which enzymes were looked for; it never
  // says "all clear", because the manufacture-site list is only checked when the
  // run itself starts.
  function exclusionHtml(answer){
    const problems=(answer&&answer.problems)||[],removable=(answer&&answer.removable)||[],
      checked=(answer&&answer.checked)||[],skipped=(answer&&answer.skipped)||[];
    if(!problems.length&&!removable.length&&!checked.length&&!skipped.length)return '';
    const lines=problems.map(text=>`<p class="mrna-exclusion-problem">${esc(text)}</p>`);
    if(!problems.length&&!removable.length&&checked.length)
      lines.push(`<p class="mrna-exclusion-clear">No sites found for ${esc(checked.join(', '))} in the locked DNA of this CDS.</p>`);
    if(removable.length)
      lines.push(`<p class="mrna-exclusion-removable muted">Outside the locked regions, the run removes: ${esc(removable.join(' · '))}.</p>`);
    if(skipped.length)
      lines.push(`<p class="mrna-exclusion-skipped">Not checked here: ${esc(skipped.join(' · '))}.</p>`);
    return `<div class="mrna-exclusions${problems.length?' has-problems':''}" role="status">${lines.join('')}</div>`;
  }

  // Plain text, escaped by whoever renders it. The nucleotides a run may not
  // change: the field itself in "the whole CDS" mode, its complement in
  // "only these regions" mode. A field that cannot be read, or that locks
  // nothing, gets no note rather than a guess.
  function failureNote(error,record){
    if(!record)return '';
    let ranges;
    try{ranges=lockedRegions(record);}catch(problem){return '';}
    if(!ranges.length)return '';
    return `Locked regions may be the cause: CDS bases ${formatRanges(merged(ranges))} are held fixed, including any already optimised versions reused here. Free some of them, or loosen the avoided sites or GC limits, and run again.`;
  }

  function panelHtml(entries,options){
    const canPromote=Boolean(options&&options.canPromote);
    return (entries||[]).map((entry,index)=>entry
      ?`<li class="mrna-reuse-item" data-reuse-index="${index}">${cardHtml(entry)}${chooserHtml(entry)}${actionsHtml(entry,canPromote)}</li>`
      :'').join('');
  }

  return {stateFor,markerFor,cardHtml,bands,snapshotReuse,restoreReuse,placeOf,
    panelHtml,versionLabel,substituteSequence,substituteAssembly,parseRanges,formatRanges,
    addRange,removeRange,complementRanges,lockedRegions,libraryLine,promoteConfirmation,
    exclusionHtml,failureNote};
});
