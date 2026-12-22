// The saved list is account-wide. Search, cut counts and unsaved edits are local to the dialog.
const EnzymePicker=(()=>{
  let catalog=[],saved=new Set(),persist;
  function init(workspace,save){
    catalog=workspace.restriction_catalog||[];
    saved=new Set(workspace.restriction_selection||[]);
    persist=save;
  }
  function countsFor(sites){
    const counts=new Map();
    for(const site of sites){
      if(site.enzyme)counts.set(site.enzyme,site.cutCount??((counts.get(site.enzyme)||0)+1));
    }
    return new Map([...counts].filter(([,n])=>n>=1&&n<=3));
  }
  function visibleSites(sites){
    const counts=countsFor(sites),markers=new Map();
    for(const {enzyme} of sites)markers.set(enzyme,(markers.get(enzyme)||0)+1);
    return sites.map((site,index)=>({...site,index,type:'restriction_site',label:site.enzyme,
        siteCount:markers.get(site.enzyme)}))
      .filter(site=>saved.has(site.enzyme)&&counts.has(site.enzyme));
  }
  function matches(query,group,counts,draft){
    const search=query.trim().toLowerCase();
    return catalog.filter(name=>name.toLowerCase().includes(search)&&(
      group==='all'||(group==='selected'?draft.has(name):group==='detected'?counts.has(name):counts.get(name)===Number(group))));
  }
  function bind(button,counts,refresh){
    button.dataset.enzymePicker='';
    button.textContent='Choose enzymes · '+saved.size;
    button.disabled=!catalog.length;
    button.setAttribute('aria-haspopup','dialog');
    button.onclick=()=>open(counts);
    button.onSelectionChange=refresh;
  }
  function open(counts){
    const draft=new Set(saved),dialog=document.createElement('dialog');
    dialog.className='enzyme-picker';
    dialog.setAttribute('aria-labelledby','enzyme-title');
    dialog.innerHTML='<h2 id="enzyme-title">Choose restriction enzymes</h2>'+
      '<p>Save one list for your maps and exports. Only enzymes with 1–3 cuts on a sequence will appear.</p>'+
      '<div class="enzyme-tools"><input type="search" aria-label="Search enzymes" placeholder="Search enzymes" autocomplete="off" autofocus>'+
      '<select aria-label="Filter enzymes"><option value="all">All enzymes</option><option value="detected">On this sequence</option>'+
      '<option value="1">Single cutters</option><option value="2">Double cutters</option><option value="3">Triple cutters</option>'+
      '<option value="selected">Selected only</option></select></div>'+
      '<div class="enzyme-summary"><span role="status"></span><button type="button" class="text-button">Clear selection</button></div>'+
      '<div class="enzyme-list" role="group" aria-label="Enzymes"></div><div role="alert"></div>'+
      '<footer><button type="button" class="secondary">Cancel</button><button type="button" class="primary">Save selection</button></footer>';
    const find=selector=>dialog.querySelector(selector);
    const search=find('input'),group=find('select'),list=find('.enzyme-list'),summary=find('[role=status]');
    const clear=find('.text-button'),cancel=find('.secondary'),save=find('.primary'),error=find('[role=alert]');
    if(!counts){
      for(const option of [...group.options]){
        if(!['all','selected'].includes(option.value))option.remove();
      }
    }
    const readOnly=!!window.JunctionAccount?.viewing;
    let saving=false;
    function update(){
      summary.textContent=draft.size+' selected · '+list.querySelectorAll('input').length+' results';
      clear.disabled=readOnly||!draft.size;
      save.disabled=readOnly;
    }
    function render(){
      const results=matches(search.value,group.value,counts,draft);
      const rows=results.map(name=>{
        const row=document.createElement('label'),box=document.createElement('input'),note=document.createElement('small');
        box.type='checkbox';box.value=name;box.checked=draft.has(name);box.disabled=readOnly;
        const n=counts?.get(name);
        note.textContent=n?n+(n===1?' cut':' cuts'):counts?'—':'';
        box.onchange=()=>{
          if(box.checked)draft.add(name);else draft.delete(name);
          if(group.value==='selected')row.remove();
          if(!list.children.length)render();else update();
        };
        row.append(box,name,note);
        return row;
      });
      list.replaceChildren(...rows);
      if(!rows.length)list.textContent='No matching enzymes.';
      list.scrollTop=0;
      update();
    }
    search.oninput=group.onchange=render;
    clear.onclick=()=>{draft.clear();render();};
    cancel.onclick=()=>dialog.close();
    dialog.oncancel=event=>{if(saving)event.preventDefault();};
    dialog.onclose=()=>dialog.remove();
    save.onclick=async()=>{
      saving=true;dialog.inert=true;error.textContent='';
      try{
        const result=await persist([...draft]);
        saved=new Set(result.names);
      }catch(e){
        error.textContent='Could not save selection. '+e.message;
        return;
      }finally{saving=false;dialog.inert=false;}
      dialog.close();
      for(const button of document.querySelectorAll('[data-enzyme-picker]')){
        button.textContent='Choose enzymes · '+saved.size;
        button.onSelectionChange?.();
      }
    };
    document.body.append(dialog);
    render();
    dialog.showModal();
  }
  return {init,bind,visibleSites,countsFor,matches,has:name=>saved.has(name),get size(){return saved.size;}};
})();
if(typeof module==='object'&&module.exports)module.exports=EnzymePicker;
