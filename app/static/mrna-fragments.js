/* Fragment assembly input and donor exports for the mRNA workbench. */
(function(root,factory){const lib=factory();if(typeof module==='object'&&module.exports)module.exports=lib;else root.JunctionMRNAFragments=lib;})(typeof window==='object'?window:globalThis,()=>{
 'use strict';
 const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 function validAssembly(a){return !!a&&['BsaI','BsmBI','BsmBI + BsaI'].includes(a.enzyme)&&[1,2,3,-1,-2,-3].includes(a.frame)&&Number.isInteger(a.cds_start)&&a.cds_start>0&&Number.isInteger(a.cds_end)&&a.cds_end>=a.cds_start&&Array.isArray(a.fragments)&&a.fragments.length>0&&a.fragments.length<=32&&a.fragments.every(f=>f&&typeof f.name==='string'&&typeof f.sequence==='string'&&/^[ACGT]+$/.test(f.sequence));}
 function exportRows(rows,selected){return rows.filter(r=>r.strategy!=='input'&&r.fragment_output?.junctions_preserved&&Array.isArray(r.fragment_output.fragments)&&(!selected||selected.has(r.id))).flatMap(r=>r.fragment_output.fragments.filter(f=>f&&typeof f.name==='string'&&typeof f.sequence==='string'&&/^[ACGT]+$/.test(f.sequence)).map(f=>({candidate:r.name,...f})));}
 function partInfo(p){const oh=x=>typeof x==='string'&&/^[ACGT]{4}$/.test(x)?x:'';return {id:p.id,name:p.name,plate_id:typeof p.plate_id==='string'?p.plate_id:'',well:typeof p.well==='string'?p.well:'',length:Number.isFinite(p.physical_length||p.length)?p.physical_length||p.length:null,left:oh(p.left||p.digest?.left_overhang),right:oh(p.right||p.digest?.right_overhang),orientation:p.orientation===-1||p.digest?.orientation===-1?-1:1};}
 function designParts(design){
  const parts=[],runs=new Map();
  for(const row of design.generated){
   if(!runs.has(row.run))runs.set(row.run,[]);
   runs.get(row.run).push(row);
  }
  for(const entry of design.entries){
   if(entry.kind==='fragment'){
    parts.push(partInfo({...entry,id:entry.fragment_id,length:entry.sequence.length}));
    continue;
   }
   // Neighbouring inserts can share a run. Table output groups shared rows first.
   const rows=runs.get(entry.run)||[];
   runs.delete(entry.run);
   rows.sort((a,b)=>a.source_start-b.source_start);
   for(const row of rows){
    const sequence=row.full_sequence||row.sequence;
    parts.push({id:'design:'+crypto.randomUUID(),name:row.name,design_sequence:sequence,
     length:sequence.length,left:row.left_overhang,right:row.right_overhang,
     variant:row.variant_name||'',enzyme:row.adapter_enzyme||design.enzyme});
   }
  }
  return parts;
 }
 function partKey(part){return part.design_sequence||part.id;}
 function mergeParts(parts,additions){
  const merged=[],keys=new Set(),ids=new Set();
  for(const p of [...parts,...additions]){
   if(!p||typeof p.name!=='string'||ids.has(p.id))continue;
   const part=partInfo(p);
   if(typeof p.id==='string'&&/^design:[a-f0-9-]{36}$/.test(p.id)){
    if(typeof p.design_sequence!=='string'||!/^[ACGT]+$/.test(p.design_sequence))continue;
    part.design_sequence=p.design_sequence;
    part.length=p.design_sequence.length;
   }else if(!Number.isInteger(p.id)||p.id<1)continue;
   if(keys.has(partKey(part)))continue;
   keys.add(partKey(part));ids.add(part.id);merged.push(part);
  }
  if(merged.length>32)throw Error('Use up to 32 donor fragments. Remove some selections before adding.');
  return merged;
 }
 function createDesignImport(win,doc,getParts,append){
  const $=id=>doc.getElementById('mrna-design-'+id),dialog=$('import');
  let choices=[],selected=new Set(),version=0,design;
  const shown=()=>{
   const query=$('search').value.trim().toLowerCase();
   return choices.filter(p=>[p.name,p.variant].join(' ').toLowerCase().includes(query));
  };
  function updateActions(){
   const count=selected.size;
   $('add').disabled=!count||getParts().length+count>32;
   $('add').textContent=count?'Add '+count+' to working list':'Add to working list';
   $('clear').disabled=!count;
   $('select').disabled=!shown().some(p=>!p.added&&!selected.has(p));
   $('status').textContent=design.name+' · '+(32-getParts().length)+' spaces available. '+
    (getParts().length+count>32?'Select fewer fragments.':'Fragments are added in Design order.');
  }
  function render(){
   $('options').innerHTML=shown().map(p=>{
    const info=[p.design_sequence?'Design':'Library',p.variant,p.length+' bp',p.added?'Already added':''].filter(Boolean);
    return `<label><input type="checkbox" value="${p.index}" ${selected.has(p)?'checked':''} ${p.added?'disabled':''}>
     <span>${escape(p.name)}<small>${escape(info.join(' · '))}</small></span></label>`;
   }).join('')||'<p class="small muted">No matching fragments.</p>';
   updateActions();
  }
  doc.getElementById('mrna-import-design').onclick=async()=>{
   const toggle=doc.querySelector('[data-mrna-section="inputs"][aria-expanded="false"]');
   toggle?.click();
   const token=++version;
   $('picker').hidden=true;$('status').textContent='Loading the active Design worksheet…';
   dialog.showModal();
   try{
    await win.loadWorksheet('design');
    if(version!==token)return;
    const result=await win.JunctionDesign.fragmentsForImport();
    if(version!==token)return;
    design=result;
    const existing=new Set(getParts().map(partKey));
    const unique=new Map();
    for(const part of designParts(design)){
     const key=partKey(part);
     if(!unique.has(key))unique.set(key,{...part,index:unique.size,added:existing.has(key)});
    }
    choices=[...unique.values()];
    if(!choices.length)throw Error('No fragments in the active Design worksheet.');
    $('search').value='';$('picker').hidden=false;render();$('search').focus();
   }catch(error){
    if(version!==token)return;
    $('status').textContent=error.message;
    const link=doc.createElement('a');
    link.href='#design';link.textContent='Open Design';link.onclick=()=>dialog.close();
    $('status').append(' ',link);
   }
  };
  $('options').onchange=event=>{
   const part=choices[Number(event.target.value)];
   if(event.target.checked)selected.add(part);else selected.delete(part);
   updateActions();
  };
  $('search').oninput=render;
  $('select').onclick=()=>{for(const part of shown())if(!part.added)selected.add(part);render();};
  $('clear').onclick=()=>{selected.clear();render();};
  $('add').onclick=()=>{
   const incoming=choices.filter(p=>selected.has(p));
   if(!incoming.length||!append(incoming,design))return;
   dialog.close();
   const builder=doc.getElementById('mrna-assembly-builder');
   builder.open=true;builder.scrollIntoView({block:'nearest'});
  };
  $('close').onclick=()=>dialog.close();
  dialog.onclose=()=>{version++;choices=[];design=null;selected.clear();$('options').replaceChildren();};
  return ()=>{if(dialog.open)dialog.close();};
 }
 function create(win,doc,{request,post,onAdd,onChange=()=>{}}){
  const $=id=>doc.getElementById('mrna-assembly-'+id);
  let parts=[],pending=new Map(),matches=[],preview=null,searchVersion=0,previewVersion=0,timer=null,previewTimer=null,resolvedEnds=[];
  const details=new Map(),tip=$('tooltip');let tipAnchor=null,tipIndex=null;
  const rc=s=>String(s||'').split('').reverse().map(c=>({A:'T',T:'A',G:'C',C:'G'}[c]||c)).join('');
  function hideTooltip(){tipAnchor=null;tip.classList.add('hidden');}
  const list=$('parts');
  let draggedId=null, touchPointer=null, dropCard=null;
  function indicateDrop(card){
    if(card===dropCard)return;
    dropCard?.classList.remove('drop-target');
    dropCard=card;
    dropCard?.classList.add('drop-target');
  }
  function finishDrag(){
    indicateDrop(null);
    draggedId=null;
    touchPointer=null;
    list.querySelector('.drag-source')?.classList.remove('drag-source');
  }
  function beginDrag(card){
    hideTooltip();
    draggedId=card.dataset.partId;
    card.classList.add('drag-source');
  }
  function targetCard(node){
    const card=node?.closest('[data-part-id]');
    return card?.parentNode===list && card.dataset.partId!==draggedId?card:null;
  }
  function movePart(id,to,focusHandle=false){
    const from=parts.findIndex(p=>String(p.id)===id);
    if(from<0||to<0||to>=parts.length||from===to)return;
    const [part]=parts.splice(from,1);
    parts.splice(to,0,part);
    invalidate(true);
    win.clearTimeout(timer);
    searchVersion++;
    matches=[];
    render();
    previewTimer=win.setTimeout(build,120);
    onChange();
    if(focusHandle)list.children[to].querySelector('[data-reorder]').focus();
    $('order-status').textContent=part.name+' moved to position '+(to+1)+' of '+parts.length+'.';
  }
  list.addEventListener('dragstart',event=>{
    const card=event.target.closest('[data-part-id]');
    if(!card||parts.length<2||touchPointer!==null){event.preventDefault();return;}
    beginDrag(card);
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData('text/plain',String(draggedId));
  });
  list.addEventListener('dragover',event=>{
    if(draggedId===null)return;
    event.preventDefault();
    event.dataTransfer.dropEffect='move';
    indicateDrop(targetCard(event.target));
  });
  list.addEventListener('dragleave',event=>{
    if(!list.contains(event.relatedTarget))indicateDrop(null);
  });
  list.addEventListener('drop',event=>{
    if(draggedId===null)return;
    event.preventDefault();
    const target=targetCard(event.target),id=draggedId;
    finishDrag();
    if(target)movePart(id,Number(target.dataset.partPreview));
  });
  list.addEventListener('dragend',finishDrag);
  list.addEventListener('pointerdown',event=>{
    const handle=event.target.closest('[data-reorder]');
    if(!handle||event.pointerType==='mouse'||!event.isPrimary||parts.length<2)return;
    event.preventDefault();
    beginDrag(handle.closest('[data-part-id]'));
    touchPointer=event.pointerId;
    list.setPointerCapture(touchPointer);
  });
  list.addEventListener('pointermove',event=>{
    if(event.pointerId===touchPointer)indicateDrop(targetCard(doc.elementFromPoint(event.clientX,event.clientY)));
  });
  list.addEventListener('pointerup',event=>{
    if(event.pointerId!==touchPointer)return;
    const target=targetCard(doc.elementFromPoint(event.clientX,event.clientY)),id=draggedId;
    finishDrag();
    if(target)movePart(id,Number(target.dataset.partPreview));
  });
  list.addEventListener('lostpointercapture',event=>{if(event.pointerId===touchPointer)finishDrag();});
  list.addEventListener('keydown',event=>{
    const handle=event.target.closest('[data-reorder]');
    if(!handle)return;
    const step={ArrowUp:-1,ArrowLeft:-1,ArrowDown:1,ArrowRight:1}[event.key];
    if(!step)return;
    event.preventDefault();
    const card=handle.closest('[data-part-id]');
    movePart(card.dataset.partId,Number(card.dataset.partPreview)+step,true);
  });
  function endLabels(p,index){
    const end=resolvedEnds[index];
    if(end&&end.id===(p.design_sequence?null:p.id))return [end.left_overhang,end.right_overhang];
    const info=details.get($('enzyme').value+':'+p.id),orientation=preview?.fragment_map?.[index]?.orientation??p.orientation??1,left=info?.digest?.left_overhang||p.left,right=info?.digest?.right_overhang||p.right,source=info?1:p.orientation??1;return orientation!==source?[rc(right),rc(left)]:[left,right];}
  function tooltipContent(index){
   if(index===null)return `<b>${escape($('name').value||'Fragment assembly')}</b><small>${escape($('enzyme').value)} · ${parts.length} fragments in ligation order</small><ol>${parts.map((p,i)=>{const [left,right]=endLabels(p,i);return `<li><div><strong>${escape(p.name)}</strong><small>${p.length?p.length.toLocaleString()+' bp':''}</small></div><code>5′ ${escape(left||'…')}<br>3′ ${escape(right||'…')}</code></li>`;}).join('')}</ol>${preview?`<small>CDS ${preview.cds_start}–${preview.cds_end} · frame ${preview.frame>0?'+':''}${preview.frame} · ${preview.sequence.length} nt</small>`:'<small>Preview assembly to resolve orientations and CDS.</small>'}`;
   const p=parts[index];if(!p)return '';const info=details.get($('enzyme').value+':'+p.id),dna=p.design_sequence||info?.construct_sequence||info?.sequence||'',gc=dna?100*(dna.match(/[GC]/g)||[]).length/dna.length:null,[left,right]=endLabels(p,index),mapped=preview?.fragment_map?.[index],orientation=resolvedEnds[index]?.orientation??mapped?.orientation;
   return `<b>${escape(p.name)}</b><small>Fragment ${index+1} of ${parts.length} · ${escape($('enzyme').value)}</small><p>${dna.length||p.length||'—'} bp · GC ${gc===null?'…':gc.toFixed(1)+'%'} · ${orientation?(orientation<0?'Reverse complement':'Forward'):'Orientation resolved in preview'}</p><code>5′ ${escape(left||'…')} → 3′ ${escape(right||'…')}</code>${mapped?`<p>Assembly bp ${mapped.start}–${mapped.end}<br>Selected CDS ${preview.cds_start}–${preview.cds_end} · frame ${preview.frame>0?'+':''}${preview.frame}</p>`:''}${info?.digest?.errors?.length?`<small>${escape(info.digest.errors.join(' '))}</small>`:''}`;
  }
  function positionTooltip(){if(!tipAnchor?.isConnected){hideTooltip();return;}const r=tipAnchor.getBoundingClientRect(),b=tip.getBoundingClientRect();tip.style.left=Math.max(12,Math.min(r.left,win.innerWidth-b.width-12))+'px';tip.style.top=Math.max(12,Math.min(r.bottom+8+b.height<=win.innerHeight-12?r.bottom+8:r.top-b.height-8,win.innerHeight-b.height-12))+'px';}
  function showTooltip(anchor,index){tipAnchor=anchor;tipIndex=index;tip.innerHTML=tooltipContent(index);tip.classList.remove('hidden');positionTooltip();const part=parts[index];if(index===null||!part||part.design_sequence)return;const key=$('enzyme').value+':'+part.id;if(details.has(key))return;request('/api/fragments/'+part.id+'?enzyme='+encodeURIComponent($('enzyme').value)).then(info=>{details.set(key,info);if(tipAnchor===anchor&&tipIndex===index&&anchor.isConnected){tip.innerHTML=tooltipContent(index);positionTooltip();}}).catch(()=>{});}
  for(const event of ['pointerover','focusin'])$('parts').addEventListener(event,e=>{const card=e.target.closest('[data-part-preview]');if(card&&draggedId===null&&!(e.relatedTarget&&card.contains(e.relatedTarget))&&!e.target.closest('[data-reorder]'))showTooltip(card,Number(card.dataset.partPreview));});
  for(const event of ['pointerout','focusout'])$('parts').addEventListener(event,e=>{const card=e.target.closest('[data-part-preview]');if(card&&!(e.relatedTarget&&card.contains(e.relatedTarget)))hideTooltip();});
  $('parts').addEventListener('keydown',e=>{if(e.key==='Escape')hideTooltip();});
  doc.addEventListener('keydown',e=>{if(e.key==='Escape')hideTooltip();});
  $('parts').addEventListener('click',e=>{const button=e.target.closest('[data-preview-toggle]');if(button){const card=button.closest('[data-part-preview]');showTooltip(card,Number(card.dataset.partPreview));}});
  $('count').onmouseenter=()=>$('parts').children.length&&showTooltip($('count'),null);$('count').onmouseleave=hideTooltip;$('count').onfocus=$('count').onmouseenter;$('count').onblur=hideTooltip;$('count').onclick=$('count').onmouseenter;$('count').onkeydown=e=>{if(e.key==='Escape')hideTooltip();};
  win.addEventListener('scroll',hideTooltip,{passive:true,capture:true});win.addEventListener('resize',hideTooltip,{passive:true});doc.addEventListener('pointerdown',e=>{if(!e.target.closest('[data-part-preview],#mrna-assembly-count'))hideTooltip();});
  function invalidate(clearBounds=false){win.clearTimeout(previewTimer);hideTooltip();preview=null;resolvedEnds=[];previewVersion++;$('build').disabled=false;refreshEnds();$('add').disabled=true;$('preview').hidden=true;$('error').textContent='';if(clearBounds){$('start').value='';$('end').value='';}}
  function renderMatches(){
   $('matches').innerHTML=matches.length?matches.map(p=>`<button type="button" class="mrna-fragment-option" data-fragment="${p.id}" ${parts.some(x=>x.id===p.id)?'disabled':''}><span><strong>${escape(p.name)}</strong><small>${Number(p.physical_length||p.length||0).toLocaleString()} bp · ${escape(p.digest?.left_overhang)} → ${escape(p.digest?.right_overhang)}</small></span><span>Add</span></button>`).join(''):'<p class="small muted">No matching compatible fragments.</p>';
  }
  function refreshEnds(){
    for(const card of list.children){
      const index=Number(card.dataset.partPreview),part=parts[index];
      if(!part||card.dataset.partId!==String(part.id))continue;
      const [left,right]=endLabels(part,index),prev=resolvedEnds[index-1],next=resolvedEnds[index+1];
      const mismatchLeft=Boolean(left&&prev?.right_overhang&&prev.right_overhang!==left);
      const mismatchRight=Boolean(right&&next?.left_overhang&&next.left_overhang!==right);
      for(const [side,label,bad] of [['left',left,mismatchLeft],['right',right,mismatchRight]]){
        const chip=card.querySelector('[data-end="'+side+'"]');
        chip.textContent=label||(side==='left'?'5′':'3′');
        chip.classList.toggle('incompatible',bad);
      }
      card.querySelector('[data-rc]').hidden=resolvedEnds[index]?.orientation!==-1;
      const message=card.querySelector('[data-junction-error]');
      message.hidden=!mismatchLeft;
      message.textContent=mismatchLeft?prev.right_overhang+' ≠ '+left:'';
      message.title=mismatchLeft?parts[index-1].name+' → '+part.name+' · incompatible overhangs':'';
    }
    if(tipAnchor?.isConnected){
      tip.innerHTML=tooltipContent(tipIndex);
      positionTooltip();
    }
  }
  function render(){
   finishDrag();hideTooltip();$('parts').innerHTML=parts.map((p,i)=>{const [left,right]=endLabels(p,i);return `<li data-part-preview="${i}" data-part-id="${p.id}" draggable="${parts.length>1}"><button type="button" class="mrna-fragment-grip" data-reorder aria-label="Reorder ${escape(p.name)}, position ${i+1} of ${parts.length}. Use arrow keys to move." title="Drag to reorder, or use the arrow keys" ${parts.length<2?'disabled':''}><span aria-hidden="true">⠿</span> ${i+1}</button><button class="mrna-fragment-open" type="button" data-preview-toggle aria-describedby="mrna-assembly-tooltip"><strong>${escape(p.name)}</strong><small>${p.length?p.length.toLocaleString()+' bp':''}</small><span class="mrna-fragment-ends"><code data-end="left">${escape(left||'5′')}</code> → <code data-end="right">${escape(right||'3′')}</code><b data-rc hidden>RC</b></span><small data-junction-error hidden></small></button><div><button type="button" data-remove="${i}" aria-label="Remove ${escape(p.name)}">×</button></div></li>`;}).join('');
   $('empty').hidden=parts.length>0;
   $('count').textContent=`${parts.length} / 32 fragments`;$('clear').disabled=!parts.length;const last=parts[parts.length-1];$('next').textContent=last?endLabels(last,parts.length-1)[1]||'Any overhang':'Any overhang';
   renderMatches();
  }
  async function search(){const token=++searchVersion,last=parts[parts.length-1],right=last?endLabels(last,parts.length-1)[1]:'';$('next').textContent=right||'Any overhang';try{const rows=await request('/api/fragments?limit=100&enzyme='+encodeURIComponent($('enzyme').value)+'&q='+encodeURIComponent($('search').value)+($('compatible').checked&&right?'&left='+encodeURIComponent(right):''));if(token!==searchVersion)return;matches=rows;renderMatches();}catch(e){if(token===searchVersion&&!$('error').textContent)$('error').textContent=e.message;}}
  $('search').oninput=()=>{clearTimeout(timer);searchVersion++;$('matches').hidden=false;timer=win.setTimeout(search,180);onChange();};
  $('search').onfocus=()=>{$('matches').hidden=false;search();};
  $('compatible').onchange=()=>{search();onChange();};
  doc.addEventListener('pointerdown',e=>{if(!e.target.closest('#mrna-assembly-search-wrap'))$('matches').hidden=true;});
  $('search').onkeydown=e=>{if(e.key==='Escape')$('matches').hidden=true;if(e.key==='ArrowDown'){e.preventDefault();$('matches').querySelector('button:not(:disabled)')?.focus();}};
  function append(additions,design){
   try{
    const empty=!parts.length;
    parts=mergeParts(parts,additions);
    if(empty&&design){
     const enzymes=new Set(additions.map(p=>p.enzyme||design.enzyme));
     $('enzyme').value=enzymes.size===1?[...enzymes][0]:'BsmBI + BsaI';
     if($('name').value==='Fragment assembly')$('name').value=design.name.slice(0,120);
    }
    pending.clear();invalidate(true);render();onChange();return true;
   }catch(e){$('error').textContent=e.message;return false;}
  }
  // One library fragment onto the working list: what promoting a donor and
  // sending it straight to the builder needs. The builder opens so the new
  // fragment is where the user was told it would be.
  function add(fragment){const added=append([partInfo(fragment)]);if(added)$('builder').open=true;return added;}
  const closeDesign=createDesignImport(win,doc,()=>parts,append);
  $('matches').onclick=event=>{const button=event.target.closest('[data-fragment]');if(!button)return;const part=matches.find(p=>p.id===Number(button.dataset.fragment));if(part&&append([partInfo(part)])){$('search').value='';$('search').focus();search();}};
  $('clear').onclick=()=>{parts=[];invalidate(true);render();onChange();};
  $('parts').onclick=event=>{const button=event.target.closest('[data-remove]');if(!button)return;parts.splice(Number(button.dataset.remove),1);invalidate(true);render();search();onChange();};
  for(const id of ['start','end'])$(id).oninput=()=>{invalidate();onChange();};
  $('name').oninput=onChange;
  $('frame').onchange=()=>{invalidate(true);onChange();};
  $('enzyme').onchange=()=>{invalidate(true);search();onChange();};
  async function build(){
   win.clearTimeout(previewTimer);const token=++previewVersion;$('build').disabled=true;$('error').textContent='';$('add').disabled=true;
   try{
    const sources=parts.map(p=>p.design_sequence?{name:p.name,sequence:p.design_sequence}:p.id);
    const data=await request('/api/mrna/assemble',post({
     sources,enzyme:$('enzyme').value,frame:$('frame').value==='auto'?'auto':Number($('frame').value),
     cds_start:$('start').value?Number($('start').value):null,
     cds_end:$('end').value?Number($('end').value):null
    }));
    if(token!==previewVersion)return;
    preview=data;resolvedEnds=data.fragment_ends||[];
    $('start').value=data.cds_start;$('end').value=data.cds_end;
    $('orfs').innerHTML=data.candidates.map((c,i)=>`<option value="${i}" ${c.start===data.cds_start&&c.end===data.cds_end&&c.frame===data.frame?'selected':''}>${c.complete?'Complete ORF':'Partial ORF'} · frame ${c.frame>0?'+':''}${c.frame} · ${c.start}–${c.end} · ${c.length} nt</option>`).join('');
    $('summary').textContent=`${parts.length} fragments → ${data.assembled_sequence.length.toLocaleString()} bp DNA · CDS ${data.cds_start}–${data.cds_end} · frame ${data.frame>0?'+':''}${data.frame} · ${data.sequence.length.toLocaleString()} nt. Protected CDS codons: ${data.preserve_regions.map(r=>r.join('–')).join(', ')||'overhangs lie outside CDS'}.`;
    $('warnings').textContent='';$('dna').value=data.assembled_sequence;$('preview').hidden=false;$('add').disabled=false;refreshEnds();search();onChange();
   }catch(e){
     if(token!==previewVersion)return;
     preview=null;
     resolvedEnds=e.responseData?.fragment_ends||[];
     $('preview').hidden=true;
     $('error').textContent=e.message;
     refreshEnds();
     search();
   }finally{
     if(token===previewVersion)$('build').disabled=false;
   }
  }
  $('build').onclick=build;
  $('orfs').onchange=()=>{const c=preview?.candidates[Number($('orfs').value)];if(!c)return;$('frame').value=String(c.frame);$('start').value=c.start;$('end').value=c.end;invalidate();build();};
  $('auto').onclick=()=>{$('frame').value='auto';$('start').value='';$('end').value='';invalidate();build();};
  $('add').onclick=()=>{if(!preview)return;onAdd({...preview,name:$('name').value.trim()||'Fragment assembly',cards:parts.map((p,i)=>{const [left,right]=endLabels(p,i);return {...partInfo(p),id:p.design_sequence?null:p.id,left,right,orientation:preview.fragment_map[i]?.orientation||1};})});};
  $('builder').addEventListener('toggle',()=>{if($('builder').open)search();});
  function snapshot(){return {parts,pending:[...pending.values()],name:$('name').value,enzyme:$('enzyme').value,frame:$('frame').value,start:$('start').value,end:$('end').value,search:$('search').value,compatible:$('compatible').checked};}
  function restore(saved={}){closeDesign();clearTimeout(timer);searchVersion++;parts=mergeParts([],Array.isArray(saved.parts)?saved.parts.slice(0,32):[]);pending=new Map(mergeParts([],Array.isArray(saved.pending)?saved.pending.slice(0,32):[]).filter(p=>!parts.some(x=>x.id===p.id)).map(p=>[p.id,p]));matches=[];$('matches').hidden=true;$('compatible').checked=saved.compatible!==false;$('name').value=typeof saved.name==='string'?saved.name:'Fragment assembly';$('enzyme').value=['BsaI','BsmBI','BsmBI + BsaI'].includes(saved.enzyme)?saved.enzyme:'BsaI';$('frame').value=['auto','1','2','3','-1','-2','-3'].includes(String(saved.frame))?String(saved.frame):'auto';for(const field of ['start','end'])$(field).value=/^[1-9]\d*$/.test(String(saved[field]))?String(saved[field]):'';$('search').value=typeof saved.search==='string'?saved.search:'';invalidate();render();if($('builder').open)search();}
  render();return {snapshot,restore,add};
 }
 function mainCardMeta(r){const length=Number.isInteger(r.assembled_length)?r.assembled_length.toLocaleString()+' bp':r.sequence.length.toLocaleString()+' nt CDS';return `${r.assembly.enzyme} · ${r.assembly.fragments.length} fragments · ${length}`;}
 function mainCard(r,{matching=false,busy=false}={}){return `<div class="mrna-main-card-heading"><label class="mrna-assembly-match"><input type="checkbox" data-match-assembly ${r.match_selected!==false?'checked':''} ${!matching||busy?'disabled':''} aria-label="Match fragments for ${escape(r.name)}">Match</label><button type="button" class="mrna-main-card-toggle" data-toggle-assembly aria-expanded="${Boolean(r.card_expanded)}" aria-controls="mrna-card-body-${escape(r.id)}"><strong data-main-name>${escape(r.name)}</strong><small data-main-meta>${escape(mainCardMeta(r))}</small><span class="mrna-main-card-pass">Pass</span></button><button type="button" class="mrna-main-card-minimise" data-minimise-assembly ${r.card_expanded?'':'hidden'} aria-label="Minimise ${escape(r.name)}" aria-controls="mrna-card-body-${escape(r.id)}" title="Minimise">−</button><button type="button" class="mrna-main-card-remove" data-remove aria-label="Remove ${escape(r.name)}">×</button></div>`;}
 // Resolved on use so this module keeps working whether it is loaded by a
 // script tag beside mrna-reuse.js or required on its own under node.
 const reuseApi=()=>{const root=typeof window==='object'?window:globalThis;
  if(root.JunctionMRNAReuse)return root.JunctionMRNAReuse;
  return typeof require==='function'?require('./mrna-reuse.js')
   :{stateFor:()=>'none',markerFor:()=>({label:'',glyph:''})};};
 function assemblyCards(r,reuse){const fragments=r.assembly.fragments,cards=r.build_cards||[],found=reuse||{},api=reuseApi();let html='<div class="mrna-assembly-card"><div class="mrna-fixed-chain">';for(let i=0;i<fragments.length;i++){const f=fragments[i],c=cards[i]||{},state=api.stateFor(found[i]||[]),mark=api.markerFor(state);
  // A chip reads as clickable only when one of its donors can really be used:
  // blocked donors stay informative, so the panel never opens on a dead end.
  const actionable=(found[i]||[]).some(entry=>entry&&entry.substitute);if(i===0)html+=`<span class="mrna-fixed-oh terminal">${escape(c.left||r.assembly.left_overhang||'5′')}</span>`;html+=`<button type="button" class="mrna-fixed-fragment" data-input-fragment="${escape(r.id)}" data-fragment-index="${i}" data-reuse-state="${escape(state)}"${actionable?' data-reuse-actionable="true" aria-haspopup="dialog" aria-expanded="false"':''} aria-describedby="mrna-assembly-tooltip"><strong>${escape(f.name)}</strong><small>${f.sequence.length.toLocaleString()} bp</small><span class="mrna-reuse-marker" data-reuse-state="${escape(state)}"><span aria-hidden="true">${escape(mark.glyph)}</span><span class="sr-only">${escape(mark.label)}</span></span></button><span class="mrna-fixed-oh ${i===fragments.length-1?'terminal':''}">${escape(c.right||(i===fragments.length-1?r.assembly.right_overhang:'')||'…')}</span>`;}return html+'</div></div>';}
 function createBuildImport(win,doc,{request,getRecords,onImport,getReuse,paused=()=>false}){
  const $=id=>doc.getElementById('mrna-build-'+id),panel=doc.getElementById('mrna-build-import'),tip=doc.getElementById('mrna-assembly-tooltip');let builds=[],token=0,anchor=null;
  const shown=()=>builds.filter(b=>(b.name+' '+(b.cards||[]).map(c=>c.name).join(' ')).toLowerCase().includes($('search').value.toLowerCase()));
  function hide(){anchor=null;tip.classList.add('hidden');}
  // The reuse panel speaks for a chip the moment it opens, and a hover card
  // over the top of it would be two answers to the same click.
  function show(node,build,index=null){if(paused()){hide();return;}anchor=node;const parts=build.assembly?.fragments||[],cards=build.cards||build.build_cards||[];let content;
   if(index===null)content=`<b>${escape(build.name)}</b><small>${escape(build.enzyme||build.assembly?.enzyme)} · ${parts.length} donor fragments · backbone excluded</small><ol>${parts.map((f,i)=>{const c=cards[i]||{};return `<li><div><strong>${escape(f.name)}</strong><small>${f.sequence.length} bp${c.orientation<0?' · RC':''}</small></div><code>5′ ${escape(c.left||'…')}<br>3′ ${escape(c.right||'…')}</code></li>`;}).join('')}</ol>`;
   else {const f=parts[index],c=cards[index]||{},dna=f.sequence,gc=100*(dna.match(/[GC]/g)||[]).length/dna.length;content=`<b>${escape(f.name)}</b><small>${escape(build.name)}</small><p>${dna.length} bp · GC ${gc.toFixed(1)}% · ${c.orientation<0?'Reverse complement':'Forward'}</p><code>5′ ${escape(c.left||'…')} → 3′ ${escape(c.right||'…')}</code><small>Order and fusion overhangs are fixed during optimisation.</small>`;const seen=(getReuse?getReuse(build.id,index):null)||[];const told=seen.map(entry=>reuseApi().cardHtml(entry)).filter(Boolean);if(told.length)content+='<div class="mrna-reuse-list">'+told.join('')+'</div>';}
   tip.innerHTML=content;tip.classList.remove('hidden');const r=node.getBoundingClientRect(),b=tip.getBoundingClientRect();tip.style.left=Math.max(12,Math.min(r.left,win.innerWidth-b.width-12))+'px';tip.style.top=Math.max(12,Math.min(r.bottom+8+b.height<win.innerHeight?r.bottom+8:r.top-b.height-8,win.innerHeight-b.height-12))+'px';
  }
  function render(){const imported=new Set(getRecords().map(r=>r.build_id));$('matches').innerHTML=shown().map(b=>`<button type="button" class="mrna-fragment-option" data-import-build="${b.id}" ${b.error||imported.has(b.id)?'disabled':''}><span><strong>${escape(b.name)}</strong><small>${b.error?escape(b.error):`${escape(b.enzyme)} · ${b.assembly.fragments.length} donors · ${b.sequence.length} nt CDS${imported.has(b.id)?' · In batch':''}`}</small></span><span>${b.error?'Unavailable':imported.has(b.id)?'Added':'Add'}</span></button>`).join('')||'<p class="small muted">No matching builds in the active Assembly Build list.</p>';$('all').disabled=!shown().some(b=>!b.error&&!imported.has(b.id));}
  async function open(){panel.hidden=false;$('matches').hidden=false;$('status').textContent='Loading Assembly Build list…';const current=++token;try{const result=await request('/api/mrna/build-list');if(current!==token)return;builds=result.items;render();$('status').textContent='Each build becomes one named mRNA input. Backbone DNA is excluded.';$('search').focus();}catch(e){if(current===token)$('status').textContent=e.message;}}
  function add(items){try{const count=onImport(items);$('status').textContent=`${count} assembl${count===1?'y':'ies'} added to the mRNA batch.`;render();}catch(e){$('status').textContent=e.message;}}
  $('search').oninput=()=>{render();$('matches').hidden=false;};$('search').onfocus=()=>{$('matches').hidden=false;render();};$('search').onkeydown=e=>{if(e.key==='Escape')$('matches').hidden=true;};
  $('matches').onclick=e=>{const b=e.target.closest('[data-import-build]');if(b)add(builds.filter(x=>x.id===Number(b.dataset.importBuild)));};
  $('all').onclick=()=>{const ids=new Set(getRecords().map(r=>r.build_id));add(shown().filter(b=>!b.error&&!ids.has(b.id)));};$('close').onclick=()=>{panel.hidden=true;hide();};doc.getElementById('mrna-import-builds').onclick=open;
  doc.addEventListener('pointerdown',e=>{if(!e.target.closest('#mrna-build-import .mrna-build-search-wrap'))$('matches').hidden=true;});
  function target(e){const option=e.target.closest('[data-import-build]');if(option){const b=builds.find(x=>x.id===Number(option.dataset.importBuild));if(b?.assembly)show(option,b);return option;}const node=e.target.closest('[data-build-preview],[data-input-fragment]');if(node){const record=getRecords().find(r=>r.id===(node.dataset.buildPreview||node.dataset.inputFragment));if(record?.assembly)show(node,record,node.dataset.fragmentIndex===undefined?null:Number(node.dataset.fragmentIndex));return node;}}
  for(const event of ['pointerover','focusin'])doc.addEventListener(event,e=>{if(e.target.closest('[data-import-build],[data-build-preview],[data-input-fragment]'))target(e);});
  for(const event of ['pointerout','focusout'])doc.addEventListener(event,e=>{if(anchor&&anchor.contains(e.target)&&!anchor.contains(e.relatedTarget))hide();});
  doc.addEventListener('click',e=>{if(e.target.closest('[data-build-preview],[data-input-fragment]'))target(e);});doc.addEventListener('keydown',e=>{if(e.key==='Escape')hide();});win.addEventListener('scroll',hide,{capture:true,passive:true});win.addEventListener('resize',hide,{passive:true});
  return {open,reset(){token++;panel.hidden=true;hide();}};
 }
 return {exportRows,validAssembly,mergeParts,designParts,mainCard,mainCardMeta,assemblyCards,createBuildImport,create};
});
