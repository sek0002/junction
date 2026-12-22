/* Local mRNA batch design, comparisons, and nucleotide-resolved fold exploration. */
(function(root,factory){const lib=factory();if(typeof module==='object'&&module.exports)module.exports=lib;else root.JunctionMRNA=lib.setup(root,document);})(typeof window==='object'?window:globalThis,()=>{
 'use strict';
 const escape=x=>String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
 const normalize=s=>String(s).replace(/\s/g,'').toUpperCase().replace(/U/g,'T');
 function hamming(a,b){a=normalize(a);b=normalize(b);if(a.length!==b.length||!a.length)return null;let n=0;for(let i=0;i<a.length;i++)if(a[i]!==b[i])n++;return n/a.length;}
 function csvRows(text,delimiter=','){
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){const c=text[i];if(c==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else quoted=!quoted;}else if(c===delimiter&&!quoted){row.push(field);field='';}else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field='';}else field+=c;}
  if(quoted)throw Error('Unclosed quoted field in CSV.');row.push(field);if(row.some(x=>x.trim()))rows.push(row);return rows;
 }
 function parse(text,filename='sequences.fasta'){
  text=String(text).replace(/^\uFEFF/,'').trim();if(!text)throw Error('The input file is empty.');
  const infer=seq=>/^[ACGTU\s]+$/i.test(seq)?'nucleotide':'protein';
  if(text.startsWith('>')){const records=[];let current=null;for(const line of text.split(/\r?\n/)){if(line.startsWith('>')){current={name:line.slice(1).trim()||'Sequence '+(records.length+1),sequence:''};records.push(current);}else if(line.trim()&&!line.startsWith(';')){if(!current)throw Error('FASTA sequence is missing a header.');current.sequence+=line.trim();}}return records.map(r=>({...r,kind:/\.faa$/i.test(filename)?'protein':infer(r.sequence)}));}
  const delimiter=/\.tsv$/i.test(filename)||text.split(/\r?\n/)[0].includes('\t')?'\t':',';
  if(text.split(/\r?\n/)[0].includes(delimiter)){const rows=csvRows(text,delimiter),header=rows.shift().map(x=>x.trim().toLowerCase()),si=header.findIndex(x=>['sequence','cds','cds_sequence','protein'].includes(x)),ni=header.findIndex(x=>['name','id','tx_id'].includes(x)),ki=header.indexOf('kind'),gi=header.indexOf('group');if(si<0)throw Error('CSV needs a sequence or cds column; name, kind and group are optional.');return rows.map((row,i)=>({name:row[ni]?.trim()||'Sequence '+(i+1),sequence:row[si]||'',kind:row[ki]?.trim()||infer(row[si]||''),group:row[gi]?.trim()||'Multiplex 1'}));}
  return [{name:filename.replace(/\.[^.]+$/,''),sequence:text,kind:infer(text)}];
 }
 function csvCell(value){if(typeof value==='number'&&Number.isFinite(value))return String(value);let s=String(value??'');if(/^[=+@\-\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';}
 // Matplotlib Inferno colour data: matplotlib/lib/matplotlib/_cm_listed.py.
 const infernoPalette=["#000004","#010005","#010106","#010108","#02010a","#02020c","#02020e","#030210","#040312","#040314","#050417","#060419","#07051b","#08051d","#09061f","#0a0722","#0b0724","#0c0826","#0d0829","#0e092b","#10092d","#110a30","#120a32","#140b34","#150b37","#160b39","#180c3c","#190c3e","#1b0c41","#1c0c43","#1e0c45","#1f0c48","#210c4a","#230c4c","#240c4f","#260c51","#280b53","#290b55","#2b0b57","#2d0b59","#2f0a5b","#310a5c","#320a5e","#340a5f","#360961","#380962","#390963","#3b0964","#3d0965","#3e0966","#400a67","#420a68","#440a68","#450a69","#470b6a","#490b6a","#4a0c6b","#4c0c6b","#4d0d6c","#4f0d6c","#510e6c","#520e6d","#540f6d","#550f6d","#57106e","#59106e","#5a116e","#5c126e","#5d126e","#5f136e","#61136e","#62146e","#64156e","#65156e","#67166e","#69166e","#6a176e","#6c186e","#6d186e","#6f196e","#71196e","#721a6e","#741a6e","#751b6e","#771c6d","#781c6d","#7a1d6d","#7c1d6d","#7d1e6d","#7f1e6c","#801f6c","#82206c","#84206b","#85216b","#87216b","#88226a","#8a226a","#8c2369","#8d2369","#8f2469","#902568","#922568","#932667","#952667","#972766","#982766","#9a2865","#9b2964","#9d2964","#9f2a63","#a02a63","#a22b62","#a32c61","#a52c60","#a62d60","#a82e5f","#a92e5e","#ab2f5e","#ad305d","#ae305c","#b0315b","#b1325a","#b3325a","#b43359","#b63458","#b73557","#b93556","#ba3655","#bc3754","#bd3853","#bf3952","#c03a51","#c13a50","#c33b4f","#c43c4e","#c63d4d","#c73e4c","#c83f4b","#ca404a","#cb4149","#cc4248","#ce4347","#cf4446","#d04545","#d24644","#d34743","#d44842","#d54a41","#d74b3f","#d84c3e","#d94d3d","#da4e3c","#db503b","#dd513a","#de5238","#df5337","#e05536","#e15635","#e25734","#e35933","#e45a31","#e55c30","#e65d2f","#e75e2e","#e8602d","#e9612b","#ea632a","#eb6429","#eb6628","#ec6726","#ed6925","#ee6a24","#ef6c23","#ef6e21","#f06f20","#f1711f","#f1731d","#f2741c","#f3761b","#f37819","#f47918","#f57b17","#f57d15","#f67e14","#f68013","#f78212","#f78410","#f8850f","#f8870e","#f8890c","#f98b0b","#f98c0a","#f98e09","#fa9008","#fa9207","#fa9407","#fb9606","#fb9706","#fb9906","#fb9b06","#fb9d07","#fc9f07","#fca108","#fca309","#fca50a","#fca60c","#fca80d","#fcaa0f","#fcac11","#fcae12","#fcb014","#fcb216","#fcb418","#fbb61a","#fbb81d","#fbba1f","#fbbc21","#fbbe23","#fac026","#fac228","#fac42a","#fac62d","#f9c72f","#f9c932","#f9cb35","#f8cd37","#f8cf3a","#f7d13d","#f7d340","#f6d543","#f6d746","#f5d949","#f5db4c","#f4dd4f","#f4df53","#f4e156","#f3e35a","#f3e55d","#f2e661","#f2e865","#f2ea69","#f1ec6d","#f1ed71","#f1ef75","#f1f179","#f2f27d","#f2f482","#f3f586","#f3f68a","#f4f88e","#f5f992","#f6fa96","#f8fb9a","#f9fc9d","#fafda1","#fcffa4"];
 function infernoColor(t){return Number.isFinite(t)?infernoPalette[Math.round(Math.max(0,Math.min(1,t))*255)]:'#aab7b0';}
 function contrastColor(hex){const rgb=hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(x=>x<=.04045?x/12.92:((x+.055)/1.055)**2.4),l=.2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];return l>.179?'#000000':'#ffffff';}
 function stabilityColor(score,low,high){if(!Number.isFinite(score))return '#aab7b0';return infernoColor(high>low?1-Math.max(0,Math.min(1,(score-low)/(high-low))):.5);}
 function foldRange(row,start,end){
  const offset=row.fold_scope==='transcript'?row.regions.cds[0]-1:0;
  start=Math.max(1,Math.min(row.cds.length,Math.round(start)));end=Math.max(start,Math.min(row.cds.length,Math.round(end)));
  return {start,end,fold_start:start+offset,fold_end:end+offset};
 }
 function gcWindowForBase(row,position){
  const offset=row.fold_scope==='transcript'?row.regions.cds[0]-1:0,cdsPosition=position-offset;
  if(cdsPosition<1||cdsPosition>row.cds.length)return null;
  const window=Math.min(row.gc_window,row.cds.length),start=Math.max(1,Math.min(row.cds.length-window+1,Math.round(cdsPosition-(window-1)/2)));
  return {...foldRange(row,start,start+window-1),focus:position,gc:row.gc_profile.find(p=>p[0]===start)?.[1]??null};
 }
 const metricSpecs=[['length','CDS nt'],['gc','GC %'],['uridine','Uridine %'],['cai','CAI'],['tai','tAI'],['mfe','MFE'],['mfe_density','MFE / nt'],['predicted_half_life','Half-life (model h)'],['csc','CSC'],['translation','Translation'],['homopolymer_nt','Homopolymer nt'],['manufacturability','Manufacturability %*'],['hamming_ratio','Δ input']];
 function columnStats(rows,getValue){
  const values=rows.map(getValue).filter(Number.isFinite),n=values.length;
  if(!n)return {n:0,mean:0,sd:0,min:null,max:null};
  const mean=values.reduce((a,b)=>a+b,0)/n,sd=Math.sqrt(values.reduce((sum,x)=>sum+(x-mean)**2,0)/n);
  return {n,mean,sd,min:Math.min(...values),max:Math.max(...values)};
 }
 const zScore=(value,stats)=>Number.isFinite(value)&&stats.n?(stats.sd>1e-12?(value-stats.mean)/stats.sd:0):null;
 function zColor(z){return Number.isFinite(z)?infernoColor((z+2)/4):'transparent';}
 function matchedPairs(rows){return rows.filter(r=>!r.benchmark&&r.strategy!=='input').map(after=>({after,before:rows.find(r=>r.strategy==='input'&&r.input_name===after.input_name&&r.group===after.group)})).filter(p=>p.before);}
 function gcSeries(rows,grouped=false){
  if(!grouped)return rows.map(r=>({id:r.id,name:r.name,group:r.group,strategy:r.strategy,rows:[r],points:r.gc_profile.map(([start,gc])=>({x:start+(r.gc_window-1)/2,gc,start,end:start+r.gc_window-1,n:1,min:gc,max:gc}))}));
  const groups=new Map();
  for(const r of rows){const key=JSON.stringify([r.group,r.strategy]);if(!groups.has(key))groups.set(key,[]);groups.get(key).push(r);}
  return [...groups].map(([key,members])=>{const points=new Map();for(const r of members)for(const [start,gc]of r.gc_profile){const x=start+(r.gc_window-1)/2;if(!points.has(x))points.set(x,[]);points.get(x).push({gc,start,end:start+r.gc_window-1});}return {id:'group:'+key,name:members[0].group+' · '+members[0].strategy,group:members[0].group,strategy:members[0].strategy,rows:members,points:[...points].sort((a,b)=>a[0]-b[0]).map(([x,p])=>({x,gc:p.reduce((n,q)=>n+q.gc,0)/p.length,n:p.length,min:Math.min(...p.map(q=>q.gc)),max:Math.max(...p.map(q=>q.gc)),start:Math.min(...p.map(q=>q.start)),end:Math.max(...p.map(q=>q.end))}))};});
 }
 function arcGeometry(row,position=1,size=150){
  const length=row.fold_sequence.length,width=size==='all'?length:Math.min(length,Number(size)||150),start=Math.max(1,Math.min(length-width+1,Math.round(position-width/2))),end=start+width-1,step=size==='all'?900/Math.max(1,length-1):6;
  const x=p=>36+(p-start)*step,maxSpan=Math.max(1,...row.pairs.filter(([a,b])=>a<=end&&b>=start).map(([a,b])=>Math.min(b,end)-Math.max(a,start)));
  return {start,end,width,step,x,maxSpan,box:[0,0,Math.max(180,(width-1)*step+72),340]};
 }
 function sequenceRange(row,a,b){
  const length=row.fold_sequence.length,clamp=x=>Math.max(1,Math.min(length,Math.round(Number(x)||1))),left=clamp(a),right=clamp(b),fold_start=Math.min(left,right),fold_end=Math.max(left,right),offset=row.fold_scope==='transcript'?row.regions.cds[0]-1:0;
  const start=Math.max(1,fold_start-offset),end=Math.min(row.cds.length,fold_end-offset),cds=start<=end?row.cds.slice(start-1,end):'';
  return {fold_start,fold_end,start:cds?start:null,end:cds?end:null,gc:cds?Array.from(cds).filter(x=>'GC'.includes(x)).length/cds.length:null};
 }
 function selectedPositions(selection,track){
  if(!selection||selection.isCollapsed||!selection.rangeCount||!track.contains(selection.anchorNode)||!track.contains(selection.focusNode))return null;
  const range=selection.getRangeAt(0),positions=[];
  for(const node of track.querySelectorAll('[data-sequence-base]'))if(range.intersectsNode(node)){
    if(node.contains(range.startContainer)&&range.startOffset===range.startContainer.textContent.length)continue;
    if(node.contains(range.endContainer)&&range.endOffset===0)continue;
    positions.push(Number(node.dataset.sequenceBase));
  }
  return positions.length?[Math.min(...positions),Math.max(...positions)]:null;
 }
 const paperRadarKeys=['gc','homopolymer_nt','manufacturability','cai','mfe_density'];
 const radarDefaults={length:{min:0,max:8000,direction:'higher',unit:'nt'},gc:{min:40,max:70,target:60,direction:'target',unit:'%'},cai:{min:0,max:1,direction:'higher',unit:''},tai:{min:0,max:1,direction:'higher',unit:''},mfe:{min:-1000,max:0,direction:'lower',unit:'kcal/mol'},mfe_density:{min:-.5,max:0,direction:'lower',unit:'kcal/mol/nt'},predicted_half_life:{min:0,max:2,direction:'higher',unit:'model h'},csc:{min:-.1,max:.1,direction:'higher',unit:'coefficient'},translation:{min:0,max:2,direction:'higher',unit:'model units'},homopolymer_nt:{min:0,max:100,direction:'lower',unit:'% CDS in runs ≥2'},manufacturability:{min:0,max:100,direction:'higher',unit:'% coverage proxy'}};
 function radarFraction(value,range){
   if(!Number.isFinite(value)||!range||!(range.max>range.min))return null;
   let t=(value-range.min)/(range.max-range.min);
   if(range.direction==='lower')t=1-t;
   if(range.direction==='target'){const target=range.target;t=value<=target?(value-range.min)/(target-range.min):(range.max-value)/(range.max-target);}
   return Math.max(0,Math.min(1,t));
 }
 function restoreRadarRanges(saved,version=3){return Object.fromEntries(Object.entries(radarDefaults).map(([key,defaults])=>{let r=saved?.[key];if(version<2&&r?.direction==='higher'&&((key==='translation'&&r.min===-3&&r.max===3)||(key==='predicted_half_life'&&r.min===0&&r.max===24)))r=null;if(version<3&&key==='translation'&&r?.min===0&&r.max===5&&r.direction==='higher')r=null;const valid=r&&Number.isFinite(r.min)&&Number.isFinite(r.max)&&r.min<r.max&&['higher','lower','target'].includes(r.direction)&&(r.direction!=='target'||Number.isFinite(r.target)&&r.target>r.min&&r.target<r.max);return [key,valid?{...r,unit:defaults.unit}:{...defaults}];}));}
 function radarScaleBounds(key,range,bound){
  const domains={length:[0,20000,50],gc:[0,100,.1],cai:[0,1,.01],tai:[0,1,.01],mfe:[-3000,0,10],mfe_density:[-1,0,.005],predicted_half_life:[0,10,.05],csc:[-.2,.2,.001],translation:[-3,5,.01],homopolymer_nt:[0,100,1],manufacturability:[0,100,1]};
  const [low,high,increment]=domains[key],target=range.direction==='target',gap=target?Math.min(range.target-range.min,range.max-range.target):range.max-range.min,step=Number(Math.min(increment,gap/2).toPrecision(8));
  return bound==='min'?{min:Math.min(low,range.min),max:(target?range.target:range.max)-step,step}:bound==='max'?{min:(target?range.target:range.min)+step,max:Math.max(high,range.max),step}:{min:range.min+step,max:range.max-step,step};
 }
 function gcDisplayRange(length,requested={}){
  const max=Math.max(1,Math.round(length)||1);let start=Math.max(1,Math.min(max,Math.round(Number(requested.start))||1)),end=Math.max(start,Math.min(max,Math.round(Number(requested.end))||max));
  if(start===end&&max>1){if(end<max)end++;else start--;}
  return {start,end};
 }
 function radarAxisIndex(x,y,count){
  if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isInteger(count)||count<3)return -1;
  const dx=x-270,dy=y-220,distance=Math.hypot(dx,dy);if(distance<12||distance>205)return -1;
  const angle=(Math.atan2(dy,dx)+Math.PI/2+2*Math.PI)%(2*Math.PI);
  return Math.round(angle/(2*Math.PI/count))%count;
 }
 function fitRadarRange(values){
  if(!values.length||!values.every(Number.isFinite))return null;
  const low=Math.min(...values),high=Math.max(...values),padding=Math.max((high-low)*.15,Math.max(Math.abs(low),Math.abs(high),1)*.05);
  return {min:Number((low-padding).toPrecision(6)),max:Number((high+padding).toPrecision(6))};
 }
 function setup(win,doc){
  const $=id=>doc.getElementById('mrna-'+id), host=$('records');
  const fields=['organism','objective','gc-min','gc-max','window','local-min','local-max','repeat','au-run','cg-run','hairpin-stem','hairpin-window','enzymes','motifs','uridine','slip','manufacture','utr5','utr3','poly-a','fold-scope','temperature','candidates','seed','translation','match-fragments','match-individual'];
  const defaults=Object.fromEntries(fields.map(id=>[id,$(id).type==='checkbox'?$(id).checked:$(id).value]));
  let knownRows=new Set(),matchedFragmentFocus='',parameterPresets=[],presetSelection='';
  let records=[],results={rows:[],errors:[]},selected=new Set(),focus=null,job=null,tab='batch',timer=null,generation=0,cap=null,opening=null,sequenceId=0,sort={key:'name',direction:1},busy=false,base=1,viewbox=null,coords=[],linkedHover=null;
  let benchmarkRows=[],benchmarkKey='',benchmarkToken=0,benchmarkLoading=false,benchmarkHidden=new Set();
  const displayRows=()=>[...results.rows,...benchmarkRows];
  const profileRequests=new Map(),profileStatus=new WeakMap(),qualityRequests=new Map(),qualityStatus=new WeakMap();
  let gcHidden=new Set(),overlaySeries=[],overlayMax=1,gcView={start:1,end:null},gcDomain={start:1,end:1},gcReference='',radarKeys=new Set(paperRadarKeys),radarRanges=restoreRadarRanges(),radarCandidate='',radarHidden=new Set(),arcRange=null,sequenceSelection=null,selectionAnchor=null,sectionState={},radarView=null,radarPinned=false,radarPointer=null,radarFocusAnchor=null;
  const colors=['#338d78','#c08d41','#7e6db5','#4094bb','#b56676','#7c994b','#cc754a','#6477a1'];
  const value=id=>$(id).type==='checkbox'?$(id).checked:$(id).value;
  const n=id=>$(id).value===''?null:Number($(id).value);
  const showError=message=>{$('error').textContent=message||'';$('error').hidden=!message;};
  const number=(x,d=3)=>x===null||x===undefined?'—':Number(x).toLocaleString(undefined,{maximumFractionDigits:d});
  const save=()=>{scheduleReuse();return win.JunctionSandbox?.schedule();};
  // Reuse is advice drawn from the user's own saved worksheets: entries keyed
  // by fragment index for the chips, and whole per record for the band.
  let reuseByRecord={},reuseEntries={},exclusionNotes={},reuseTimer=null,reuseToken=0;
  async function request(url,options={}){const response=await win.fetch(url,options);let data;try{data=await response.json();}catch{throw Error('The server returned an invalid response.');}if(!response.ok){const detail=data.detail;const error=Error(typeof detail==='string'?detail:Array.isArray(detail)?detail.map(x=>x.msg).join(' '):'The request failed.');error.responseData=data;throw error;}return data;}
  const enzymeInput=$('enzymes'),enzymeTokens=$('enzyme-tokens'),enzymeStatus=$('enzyme-status');
  let enzymeNames=null;
  function renderEnzymeInput(){
    const text=enzymeInput.value, focused=doc.activeElement===enzymeInput;
    const tokens=doc.createDocumentFragment(),unknown=[],recognised=[];
    let incomplete='',suggestions=[];
    for(const match of text.matchAll(/[^,;\s]+|[,;\s]+/g)){
      const word=match[0];
      if(!enzymeNames||/^[,;\s]/.test(word)){tokens.append(word);continue;}
      const key=word.toLowerCase(),span=doc.createElement('span'),canonical=enzymeNames.get(key);
      span.textContent=word;
      if(canonical){
        span.className='enzyme-known';recognised.push(canonical);
      }else{
        const editing=focused&&enzymeInput.selectionStart>=match.index&&enzymeInput.selectionEnd<=match.index+word.length;
        const options=editing?[...enzymeNames.keys()].filter(name=>name.startsWith(key)).slice(0,3):[];
        if(options.length){
          incomplete=word;suggestions=options.map(name=>enzymeNames.get(name));span.className='enzyme-partial';
        }else{
          unknown.push(word);span.className='enzyme-unknown';
        }
      }
      tokens.append(span);
    }
    enzymeTokens.replaceChildren(tokens);
    enzymeTokens.scrollLeft=enzymeInput.scrollLeft;
    enzymeInput.parentElement.classList.toggle('has-ink',Boolean(enzymeNames&&text));
    const errors=[];
    if(unknown.length)errors.push('Unknown enzyme: '+unknown.join(', ')+'.');
    if(incomplete)errors.push('Incomplete name: '+incomplete+'. Matches include '+suggestions.join(', ')+'.');
    const message=errors.join(' ');
    enzymeInput.setCustomValidity(message);
    enzymeInput.setAttribute('aria-invalid',String(Boolean(message)));
    const hint=message||(!enzymeNames&&text?'Enzyme catalogue unavailable. Names will be checked by the optimiser.':
      recognised.length?'Recognised: '+[...new Set(recognised)].join(', ')+'.':'');
    enzymeStatus.classList.toggle('mrna-order-status',!message&&(!!enzymeNames||!text));
    if(enzymeStatus.textContent!==hint)enzymeStatus.textContent=hint;
  }
  for(const event of ['input','focus','blur','click','keyup'])enzymeInput.addEventListener(event,renderEnzymeInput);
  enzymeInput.addEventListener('scroll',()=>{enzymeTokens.scrollLeft=enzymeInput.scrollLeft;});
  const post=data=>({method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const sectionDefaults={},sectionBindings=[];
  function bindNativeSections(){
    for(const details of doc.querySelectorAll('#mrna details')){
      if(details.closest('#mrna-records')||details.dataset.mrnaRemember)continue;
      const summary=details.querySelector(':scope > summary');if(!summary)continue;
      const key='detail-'+summary.textContent.trim().toLowerCase().replace(/[^a-z0-9]+/g,'-');details.dataset.mrnaRemember=key;
      if(!(key in sectionDefaults))sectionDefaults[key]=details.open;
      details.open=sectionState[key]??sectionDefaults[key];
      details.addEventListener('toggle',()=>{if(sectionState[key]===details.open)return;sectionState[key]=details.open;save();});
    }
  }
  function applySections(){
    for(const {key,button,body,section}of sectionBindings){const open=sectionState[key]??true;body.hidden=!open;button.setAttribute('aria-expanded',String(open));section.classList.toggle('mrna-collapsed',!open);}
    for(const details of doc.querySelectorAll('#mrna details[data-mrna-remember]')){const key=details.dataset.mrnaRemember,open=sectionState[key]??sectionDefaults[key];if(details.open!==open)details.open=open;}
  }
  function refreshCompactGC(){structureComparer.refreshGC();if(tab!=='structure'||!activeRow()||!$('gc-detail').clientWidth)return;compactGC(activeRow(),$('gc-detail'),base);linkedHover=null;restoreSelectionHighlight();}
  function initialiseSections(){
    const configurations=[['inputs','.mrna-input-panel','h2'],['batch-input-list','.mrna-batch-input-list','h3'],['parameters','.mrna-options','h2'],['comparison','#mrna-compare-panel > .panel','h2'],['gc-landscape','.mrna-landscape-card','h2'],['hamming','.mrna-hamming-card','h2'],['radar','.mrna-radar-card','h2'],['matched-fragments','.mrna-match-results-card','h2'],['matched-library','.mrna-matched-library-card','h2'],['structure','#mrna-structure-panel > .panel','h2'],['structure-secondary','#mrna-secondary-panel','h2'],['structure-secondary-gc','#mrna-secondary-panel .mrna-gc-inline','strong'],['secondary-nucleotides','#mrna-secondary-panel .mrna-sequence-section','strong'],['structure-gc','.mrna-gc-inline','strong'],['nucleotides','.mrna-sequence-section','strong'],['sequence-exports','.mrna-sequence-export-card','h2'],['metric-exports','.mrna-metric-export-card','h2'],['fragment-exports','.mrna-fragment-export-card','h2']];
    for(const [key,selector,titleSelector]of configurations){
      const section=doc.querySelector('#mrna '+selector),title=section?.querySelector(titleSelector);if(!section||!title)continue;
      const header=[...section.children].find(child=>child===title||child.contains(title)),body=doc.createElement('div'),button=doc.createElement('button');body.id='mrna-section-'+key;body.className='mrna-section-body';
      for(const node of [...section.childNodes])if(node!==header)body.append(node);
      button.type='button';button.className='mrna-collapse-toggle';button.dataset.mrnaSection=key;button.setAttribute('aria-controls',body.id);button.innerHTML='<span class="mrna-collapse-chevron" aria-hidden="true">▾</span>';
      while(title.firstChild)button.append(title.firstChild);title.append(button);section.append(body);section.classList.add('mrna-collapsible');sectionBindings.push({key,button,body,section});
      button.onclick=()=>{sectionState[key]=body.hidden;applySections();win.requestAnimationFrame(refreshCompactGC);save();};
    }
    bindNativeSections();applySections();
  }

  function utrOptions(key,sequence){return '<option value="">Custom / no UTR</option>'+(cap?.utrs?.[key]||[]).map(x=>`<option value="${escape(x.id)}" ${normalize(sequence)===x.sequence?'selected':''}>${escape(x.name)} · ${x.sequence.length} nt</option>`).join('');}
  function syncUTR(key){const select=$(key+'-preset');select.innerHTML=utrOptions(key,value(key));}
  function presetChoices(selected='',applied=''){return '<option value="">Custom / current rules</option>'+(selected&&!parameterPresets.some(p=>p.id===selected)?`<option value="${escape(selected)}" selected>${escape(applied||'Applied preset')} · saved copy</option>`:'')+parameterPresets.map(p=>`<option value="${escape(p.id)}" ${p.id===selected?'selected':''}>${escape(p.name)}</option>`).join('');}
  function inputPresetOptions(record){return presetChoices(record.preset_id||'',record.preset_name||'');}
  function renderPresetChoices(){$('preset').innerHTML=presetChoices(presetSelection,$('preset-name').value);$('preset').value=presetSelection;$('preset-delete').disabled=!presetSelection||!parameterPresets.some(p=>p.id===presetSelection);}
  async function loadParameterPresets(){try{parameterPresets=(await request('/api/mrna/parameter-presets')).items||[];renderPresetChoices();}catch(error){$('preset-status').textContent=error.message;}}
  function presetSettings(){validateEnzymeInput();return {parameters:parameters(),five_prime_utr:value('utr5'),three_prime_utr:value('utr3'),poly_a:n('poly-a'),fold_scope:value('fold-scope'),temperature:n('temperature'),candidates:n('candidates'),seed:n('seed'),predict_translation:value('translation')};}
  function applyBatchPreset(preset){const s=preset.settings,p=s.parameters,map={organism:p.organism,objective:p.objective,'gc-min':p.gc_global_min*100,'gc-max':p.gc_global_max*100,window:p.gc_window_size,'local-min':p.gc_window_min*100,'local-max':p.gc_window_max*100,repeat:p.avoid_repeat_length??'','au-run':p.avoid_poly_a??'','cg-run':p.avoid_poly_c??'','hairpin-stem':p.hairpin_stem_size??'','hairpin-window':p.hairpin_window??'',enzymes:p.avoid_restriction_sites.join(', '),motifs:p.avoid_sequences.join(', '),uridine:p.enable_uridine_depletion,slip:p.avoid_ribosome_slip,manufacture:p.avoid_manufacture_restriction_sites,utr5:s.five_prime_utr,utr3:s.three_prime_utr,'poly-a':s.poly_a,'fold-scope':s.fold_scope,temperature:s.temperature,candidates:s.candidates,seed:s.seed,translation:s.predict_translation&&Boolean(cap?.models?.ribonn)};for(const [id,v] of Object.entries(map)){if($(id).type==='checkbox')$(id).checked=Boolean(v);else $(id).value=v??'';}renderEnzymeInput();$('preset-name').value=preset.name;for(const key of ['utr5','utr3'])syncUTR(key);$('preset-status').textContent='Loaded '+preset.name;renderRecords();save();}
  $('preset').onchange=()=>{presetSelection=value('preset');const p=parameterPresets.find(p=>p.id===presetSelection);if(p)applyBatchPreset(p);else{$('preset-name').value='';save();}renderPresetChoices();};
  $('preset-new').onclick=()=>{presetSelection='';$('preset-name').value='';renderPresetChoices();$('preset-name').focus();save();};
  $('preset-save').onclick=async()=>{try{const body={name:$('preset-name').value,settings:presetSettings()};if(parameterPresets.some(p=>p.id===presetSelection))body.id=presetSelection;const p=await request('/api/mrna/parameter-presets',post(body));presetSelection=p.id;await loadParameterPresets();$('preset-status').textContent='Saved '+p.name;renderRecords();save();}catch(error){$('preset-status').textContent=error.message;}};
  $('preset-delete').onclick=async()=>{if(!presetSelection)return;try{await request('/api/mrna/parameter-presets/'+encodeURIComponent(presetSelection),{method:'DELETE'});presetSelection='';$('preset-name').value='';await loadParameterPresets();renderRecords();$('preset-status').textContent='Preset archived. Applied input parameters remain available.';save();}catch(error){$('preset-status').textContent=error.message;}};
  host.addEventListener('change',e=>{if(!e.target.matches('[data-parameter-preset]'))return;const record=records.find(r=>r.id===e.target.closest('[data-record]').dataset.record),preset=parameterPresets.find(p=>p.id===e.target.value);if(!record)return;if(preset){record.preset_id=preset.id;record.preset_name=preset.name;record.preset_parameters=JSON.parse(JSON.stringify(preset.settings.parameters));record.override=true;record.organism=preset.settings.parameters.organism;record.objective=preset.settings.parameters.objective;record.gc_min=preset.settings.parameters.gc_global_min*100;record.gc_max=preset.settings.parameters.gc_global_max*100;record.custom_utrs=true;record.utr5=preset.settings.five_prime_utr;record.utr3=preset.settings.three_prime_utr;}else{record.preset_id='';}renderRecords();save();});
  // Which set of nucleotides the numbers name changes with the mode, so the
  // field says so in its own label and placeholder rather than leaving it to be
  // inferred from a select somewhere above it.
  const REGION_TEXT={whole:{label:'Preserve CDS regions',placeholder:'1-60, 301-360 · inclusive codon-aligned nt'},
    regions:{label:'Optimise only these CDS regions',placeholder:'1-60, 301-360 · every other codon is preserved'}};
  const regionText=record=>REGION_TEXT[record.preserve_mode==='regions'?'regions':'whole'];
  function preserveControls(record){const text=regionText(record);
   return `<div class="mrna-preserve-fields"><label>Optimise<select data-field="preserve_mode" aria-label="What to optimise in ${escape(record.name)}"><option value="whole" ${record.preserve_mode==='regions'?'':'selected'}>the whole CDS</option><option value="regions" ${record.preserve_mode==='regions'?'selected':''}>only these regions</option></select></label>`
    +`<label><span data-preserve-text>${escape(text.label)}</span><input data-field="preserve" value="${escape(record.preserve)}" placeholder="${escape(text.placeholder)}"></label></div>`;}
  function recordUTRControls(record,key,label){return `<label>${label} UTR preset<select data-utr-preset="${key}" aria-label="${label} UTR preset for ${escape(record.name)}">${utrOptions(key,record[key])}</select></label><label>${label} UTR sequence<textarea data-field="${key}" rows="2">${escape(record[key])}</textarea></label>`;}
  function add(record={}){records.push({id:'input-'+(++sequenceId),name:'Sequence '+sequenceId,sequence:'',kind:'nucleotide',group:'Multiplex 1',match_selected:true,override:false,organism:'',objective:'',gc_min:'',gc_max:'',utr5:'',utr3:'',custom_utrs:false,preserve:'',preserve_mode:'whole',...record,id:'input-'+sequenceId});const added=records[records.length-1];if(added.assembly&&!win.JunctionMRNAFragments.validAssembly(added.assembly))delete added.assembly;}
  function renderRecords(){syncMatchControls();host.innerHTML=records.map(r=>`<article class="mrna-record" data-record="${escape(r.id)}"><div class="mrna-record-heading"><label>Name<input data-field="name" maxlength="120" value="${escape(r.name)}" aria-label="Sequence name"></label><label>Input type<select data-field="kind" ${r.assembly?'disabled':''}><option value="nucleotide" ${r.kind==='nucleotide'?'selected':''}>DNA / RNA</option><option value="protein" ${r.kind==='protein'?'selected':''}>Protein</option></select></label><button data-remove type="button" aria-label="Remove ${escape(r.name)}">×</button></div>${r.assembly?win.JunctionMRNAFragments.assemblyCards(r,reuseByRecord[r.id])+`<details class="mrna-cds-details" ${r.cds_expanded?'open':''}><summary>CDS sequence</summary>`:''}<textarea data-field="sequence" ${r.assembly?'readonly':''} rows="4" spellcheck="false" aria-label="Coding sequence for ${escape(r.name)}" placeholder="Paste a complete coding sequence">${escape(r.sequence)}</textarea>${r.assembly?'</details>':''}${bandHtml(r)}<div class="mrna-exclusion-slot" data-exclusions>${exclusionNotes[r.id]||''}</div><div class="mrna-record-info"><span data-length>${normalize(r.sequence).length.toLocaleString()} ${r.kind==='protein'?'aa':'nt'}</span>${r.assembly?'<span>CDS only</span>':`<label class="mrna-check"><input type="checkbox" data-match-assembly ${r.match_selected!==false?'checked':''} ${busy||!value('match-fragments')?'disabled':''} aria-label="Match ${escape(r.name)}">Match</label>`}</div>${r.assembly?`<p class="mrna-record-assembly">${r.assembly.fragments.length} donor fragments · CDS ${r.assembly.cds_start}–${r.assembly.cds_end} · frame ${r.assembly.frame>0?'+':''}${r.assembly.frame}. Junction codons, adapters and noncoding DNA are preserved.</p>`:''}<details ${r.expanded?'open':''}><summary>Input-specific parameters</summary>${r.assembly?`<div class="mrna-fields mrna-fields-three"><label>CDS frame<select data-field="assembly_frame">${[['auto','Auto'],['1','+1'],['2','+2'],['3','+3'],['-1','−1'],['-2','−2'],['-3','−3']].map(([v,t])=>`<option value="${v}" ${String(r.assembly_frame??r.assembly.frame)===v?'selected':''}>${t}</option>`).join('')}</select></label><label>CDS start<input type="number" min="1" data-field="assembly_start" value="${escape(r.assembly_start??r.assembly.cds_start)}"></label><label>CDS end<input type="number" min="1" data-field="assembly_end" value="${escape(r.assembly_end??r.assembly.cds_end)}"></label></div><button type="button" class="secondary compact" data-apply-cds>Apply frame / bounds</button>`:''}<label>Multiplex set<input data-field="group" value="${escape(r.group)}" maxlength="100"></label><label>Parameter preset<select data-parameter-preset aria-label="Parameter preset for ${escape(r.name)}">${inputPresetOptions(r)}</select></label><small class="muted">Applies sequence rules and UTRs. Shared modelling controls follow the batch.</small><label class="mrna-check"><input type="checkbox" data-field="override" ${r.override?'checked':''}>Override batch optimisation</label><div class="mrna-fields"><label>Organism<select data-field="organism"><option value="">Batch setting</option><option value="homo-sapiens" ${r.organism==='homo-sapiens'?'selected':''}>Human</option><option value="mus-musculus" ${r.organism==='mus-musculus'?'selected':''}>Mouse</option></select></label><label>Objective<select data-field="objective"><option value="">Batch setting</option><option value="cai" ${r.objective==='cai'?'selected':''}>MaxCAI</option><option value="tai" ${r.objective==='tai'?'selected':''}>MaxtAI · human</option></select></label><label>Global GC min (%)<input type="number" min="0" max="100" data-field="gc_min" placeholder="Batch setting" value="${escape(r.gc_min)}"></label><label>Global GC max (%)<input type="number" min="0" max="100" data-field="gc_max" placeholder="Batch setting" value="${escape(r.gc_max)}"></label></div>${preserveControls(r)}<label class="mrna-check"><input type="checkbox" data-field="custom_utrs" ${r.custom_utrs?'checked':''}>Use input-specific UTRs</label>${recordUTRControls(r,'utr5','5′')}${recordUTRControls(r,'utr3','3′')}</details></article>`).join('');for(const r of records){if(!r.assembly)continue;const article=[...host.children].find(a=>a.dataset.record===r.id);const body=doc.createElement('div');body.className='mrna-main-card-body';body.id='mrna-card-body-'+r.id;body.hidden=!r.card_expanded;while(article.firstChild)body.append(article.firstChild);body.querySelector('.mrna-record-heading [data-remove]')?.remove();article.classList.add('mrna-assembly-record');article.classList.toggle('is-expanded',Boolean(r.card_expanded));article.innerHTML=win.JunctionMRNAFragments.mainCard(r,{matching:value('match-fragments'),busy});article.append(body);
   // The slot was built inside the card body, which is hidden while the card is
   // collapsed; a warning has to be visible exactly then, so it sits between the
   // always-shown heading and the body.
   const slot=body.querySelector('[data-exclusions]');if(slot)article.insertBefore(slot,body);hydrateAssemblyLength(r);}}
  const lengthPending=new WeakSet();
  function hydrateAssemblyLength(record){if(Number.isInteger(record.assembled_length)||lengthPending.has(record))return;lengthPending.add(record);const source=record.assembly;request('/api/mrna/assembly/preview',post(source)).then(data=>{if(!records.includes(record)||record.assembly!==source)return;record.assembled_length=data.assembled_sequence.length;const article=[...host.children].find(a=>a.dataset.record===record.id),meta=article?.querySelector('[data-main-meta]');if(meta)meta.textContent=win.JunctionMRNAFragments.mainCardMeta(record);save();}).catch(()=>{});}
  host.addEventListener('toggle',e=>{if(e.target.tagName!=='DETAILS')return;const item=e.target.closest('[data-record]'),record=records.find(r=>r.id===item?.dataset.record);if(record){const key=e.target.classList.contains('mrna-cds-details')?'cds_expanded':'expanded';if(Boolean(record[key])!==e.target.open){record[key]=e.target.open;save();}}},true);
  host.addEventListener('input',event=>{const item=event.target.closest('[data-record]'),key=event.target.dataset.field;if(!item||!key)return;const record=records.find(r=>r.id===item.dataset.record);record[key]=event.target.type==='checkbox'?event.target.checked:event.target.value;if(key==='utr5'||key==='utr3')item.querySelector(`[data-utr-preset="${key}"]`).innerHTML=utrOptions(key,record[key]);if(key==='name'){const title=item.querySelector('[data-main-name]');if(title)title.textContent=record.name;item.querySelector('[data-match-assembly]').setAttribute('aria-label','Match '+record.name);}if(key==='preserve_mode'){const text=regionText(record),field=item.querySelector('[data-field=preserve]');item.querySelector('[data-preserve-text]').textContent=text.label;field.placeholder=text.placeholder;}if(key.startsWith('assembly_')){record.cds_pending=true;if(key==='assembly_frame'){record.assembly_start='';record.assembly_end='';item.querySelector('[data-field=assembly_start]').value='';item.querySelector('[data-field=assembly_end]').value='';}}item.querySelector('[data-length]').textContent=normalize(record.sequence).length.toLocaleString()+' '+(record.kind==='protein'?'aa':'nt');if(key==='sequence'||key.startsWith('assembly_'))syncMatchControls();save();});
  host.addEventListener('change',event=>{const key=event.target.dataset.utrPreset;if(key){const record=records.find(r=>r.id===event.target.closest('[data-record]')?.dataset.record),preset=cap?.utrs?.[key]?.find(x=>x.id===event.target.value);if(record&&preset){record[key]=preset.sequence;event.target.closest('[data-record]').querySelector(`[data-field="${key}"]`).value=preset.sequence;save();}return;}if(event.target.matches('select'))event.target.dispatchEvent(new Event('input',{bubbles:true}));});
  host.addEventListener('click',event=>{if(event.target.closest('[data-toggle-assembly],[data-minimise-assembly]')){const article=event.target.closest('[data-record]'),record=records.find(r=>r.id===article.dataset.record);const minimise=Boolean(event.target.closest('[data-minimise-assembly]'));record.card_expanded=minimise?false:!record.card_expanded;article.querySelector('.mrna-main-card-body').hidden=!record.card_expanded;article.classList.toggle('is-expanded',record.card_expanded);article.querySelector('[data-toggle-assembly]').setAttribute('aria-expanded',String(record.card_expanded));article.querySelector('[data-minimise-assembly]').hidden=!record.card_expanded;if(minimise)article.querySelector('[data-toggle-assembly]').focus({preventScroll:true});save();return;}if(event.target.closest('[data-apply-cds]')){const item=event.target.closest('[data-record]'),record=records.find(r=>r.id===item.dataset.record);applyRecordCDS(record,event.target.closest('button'));return;}if(event.target.closest('[data-detach]')){const record=records.find(r=>r.id===event.target.closest('[data-record]').dataset.record);if(record){delete record.assembly;renderRecords();save();}return;}if(event.target.closest('[data-remove]')){records=records.filter(r=>r.id!==event.target.closest('[data-record]').dataset.record);renderRecords();save();}});
  async function applyRecordCDS(record,button){if(!record?.assembly)return;button.disabled=true;showError('');try{const frame=record.assembly_frame??record.assembly.frame;const data=await request('/api/mrna/assembly/preview',post({...record.assembly,frame:frame==='auto'?'auto':Number(frame),cds_start:record.assembly_start===''?null:Number(record.assembly_start??record.assembly.cds_start),cds_end:record.assembly_end===''?null:Number(record.assembly_end??record.assembly.cds_end)}));record.sequence=data.sequence;record.assembly=data.assembly;record.assembly_warnings=data.warnings;record.assembly_frame=data.frame;record.assembly_start=data.cds_start;record.assembly_end=data.cds_end;record.cds_pending=false;renderRecords();save();}catch(e){showError(e.message);}finally{button.disabled=false;}}
  function validateEnzymeInput(){if(!enzymeInput.validity.valid)throw Error(enzymeInput.validationMessage);}
  function parameters(){return {organism:value('organism'),objective:value('objective'),gc_global_min:n('gc-min')/100,gc_global_max:n('gc-max')/100,gc_window_min:n('local-min')/100,gc_window_max:n('local-max')/100,gc_window_size:n('window'),avoid_repeat_length:n('repeat'),avoid_poly_a:n('au-run'),avoid_poly_t:n('au-run'),avoid_poly_c:n('cg-run'),avoid_poly_g:n('cg-run'),hairpin_stem_size:n('hairpin-stem'),hairpin_window:n('hairpin-window'),enable_uridine_depletion:value('uridine'),avoid_ribosome_slip:value('slip'),avoid_manufacture_restriction_sites:value('manufacture'),avoid_restriction_sites:value('enzymes').split(/[,;\s]+/).filter(Boolean),avoid_sequences:value('motifs').split(/[,;\s]+/).filter(Boolean)};}
  // One definition of a record's effective settings, so the reuse answer is
  // about the parameters the batch would actually run under.
  function recordParameters(record,common){return record.override?{...common,...(record.preset_parameters||{}),organism:record.organism||common.organism,objective:record.objective||common.objective,...(record.gc_min!==''?{gc_global_min:Number(record.gc_min)/100}:{}),...(record.gc_max!==''?{gc_global_max:Number(record.gc_max)/100}:{})}:null;}
  const reuseApi=()=>win.JunctionMRNAReuse;
  // The band carries the same glyph and label as a chip: a pasted CDS must not
  // be told "settings differ" in colour alone. It is drawn one entry at a time
  // so a segment knows which entry it stands for and can open that entry's
  // actions; a segment with nothing to offer stays inert.
  // What a band segment stands for, in one form the markup and the panel's
  // lookup both use, so a repainted segment can be recognised as the same one.
  const reuseKey=entry=>[entry.fragment_id??'',entry.cds_start,entry.cds_end].join(':');
  // A protein record's text counts residues while an entry's coordinates count
  // nucleotides, so the band is measured against the CDS those residues stand for.
  function bandInner(record){const length=normalize(record.sequence).length*(record.kind==='protein'?3:1);
   return (reuseEntries[record.id]||[]).map((entry,index)=>{
    const [b]=reuseApi().bands([entry],length);
    if(!b)return '';
    const says='Bases '+b.start+'–'+b.end+' · '+b.label,usable=Boolean(entry.substitute),tag=usable?'button':'span';
    const action=usable?` type="button" data-reuse-entry="${index}" data-reuse-key="${escape(reuseKey(entry))}" data-reuse-actionable="true" aria-haspopup="dialog" aria-expanded="false"`:'';
    return `<${tag}${action} data-reuse-state="${escape(b.state)}" style="left:${b.percent_start.toFixed(3)}%;width:${b.percent_width.toFixed(3)}%" title="${escape(says)}"><span aria-hidden="true">${escape(b.glyph)}</span><span class="sr-only">${escape(says)}</span></${tag}>`;
   }).join('');}
  function bandHtml(record){const inner=record.assembly?'':bandInner(record);return `<div class="mrna-reuse-band" data-reuse-band ${inner?'':'hidden'}>${inner}</div>`;}
  // Painted in place rather than re-rendered: a lookup lands while the user is
  // still typing, and rebuilding the article would take their cursor with it.
  function paintReuse(){for(const record of records){const article=[...host.children].find(a=>a.dataset.record===record.id);if(!article)continue;
    for(const chip of article.querySelectorAll('[data-fragment-index]')){const entries=(reuseByRecord[record.id]||{})[Number(chip.dataset.fragmentIndex)]||[];const state=reuseApi().stateFor(entries),mark=reuseApi().markerFor(state);chip.dataset.reuseState=state;
     if(entries.some(entry=>entry&&entry.substitute)){chip.dataset.reuseActionable='true';chip.setAttribute('aria-haspopup','dialog');if(!chip.hasAttribute('aria-expanded'))chip.setAttribute('aria-expanded','false');}
     else{delete chip.dataset.reuseActionable;chip.removeAttribute('aria-haspopup');chip.removeAttribute('aria-expanded');}const marker=chip.querySelector('.mrna-reuse-marker');if(marker){marker.dataset.reuseState=state;marker.innerHTML=`<span aria-hidden="true">${escape(mark.glyph)}</span><span class="sr-only">${escape(mark.label)}</span>`;}}
    const slot=article.querySelector('[data-exclusions]');if(slot)slot.innerHTML=exclusionNotes[record.id]||'';
    const band=article.querySelector('[data-reuse-band]');if(band){const inner=record.assembly?'':bandInner(record);
     // Unlike a chip, a segment is not repainted but replaced, and it may be
     // the node the panel is anchored to. The panel follows it to its new node
     // rather than closing and taking what it was saying with it.
     const anchored=band.contains(reusePanelAnchor)?reusePanelAnchor.dataset.reuseKey??null:null;
     band.innerHTML=inner;band.hidden=!inner;
     if(anchored!==null)adoptBandAnchor(band,anchored);}}}
  function scheduleReuse(){clearTimeout(reuseTimer);reuseTimer=setTimeout(refreshReuse,700);}
  async function refreshReuse(){
   // A protein input is not nucleotide text: normalize's U->T would rewrite it,
   // and 20 residues is the same history as 60 bases.
   const reuseText=r=>r.kind==='protein'?String(r.sequence).replace(/\s/g,'').toUpperCase():normalize(r.sequence);
   const current=++reuseToken,common=parameters(),chosen=records.filter(r=>reuseText(r).length>=(r.kind==='protein'?20:60));
   if(!chosen.length){reuseByRecord={};reuseEntries={};exclusionNotes={};paintReuse();return;}
   // A field the user is still typing cannot say what is locked; the check is
   // advice, so it goes without rather than guessing at a half-typed range.
   const lockedOf=r=>{try{return reuseApi().lockedRegions(r);}catch(error){return [];}};
   const body=list=>JSON.stringify({parameters:common,inputs:list.map(r=>({name:r.name,sequence:reuseText(r),kind:r.kind,preserve_regions:lockedOf(r),parameters:recordParameters(r,common),...(r.assembly?{assembly:r.assembly}:{})}))});
   const send=list=>({method:'POST',headers:{'Content-Type':'application/json'},body:body(list)});
   // A locked region is DNA the optimiser may not change, so only those inputs
   // can already hold a site it could not remove; the server is told which
   // nucleotides those are, so a site the run will remove is not a warning. The
   // check is asked for alongside the reuse lookup and, like it, says nothing if
   // it fails.
   const locked=chosen.filter(r=>lockedOf(r).length);
   const [lookup,checks]=await Promise.allSettled([request('/api/mrna/reuse',send(chosen)),locked.length?request('/api/mrna/exclusions',send(locked)):Promise.resolve({inputs:[]})]);
   if(current!==reuseToken)return;
   const notes={};
   if(checks.status==='fulfilled')(checks.value.inputs||[]).forEach((answer,position)=>{if(locked[position])notes[locked[position].id]=reuseApi().exclusionHtml(answer);});
   exclusionNotes=notes;
   if(lookup.status!=='fulfilled'){paintReuse();return;}  // Reuse is advice; when the lookup fails it simply says nothing.
   const data=lookup.value;
   const byRecord={},lists={};
   (data.inputs||[]).forEach((answer,position)=>{const record=chosen[position];if(!record)return;const list=Array.isArray(answer.reuse)?answer.reuse:[];lists[record.id]=list;const indexes={};for(const entry of list)for(const index of entry.fragment_indexes||[])(indexes[index]=indexes[index]||[]).push(entry);byRecord[record.id]=indexes;});
   reuseByRecord=byRecord;reuseEntries=lists;paintReuse();refreshReusePanel();
  }
  // The hover card hides the moment the pointer leaves its anchor, so the actions
  // live in a click-opened popover built like the fragment swap: a role="dialog"
  // anchored at the chip or band segment, dismissed by Escape, an outside
  // gesture, or the close button, which gives focus back to what opened it.
  const reusePanel=$('reuse-panel');
  let reusePanelAnchor=null,reusePanelRecord=null,reusePanelEntries=[],reusePanelLookup=null;
  const reusePanelOpen=()=>Boolean(reusePanelAnchor);
  const reuseStatus=message=>{$('reuse-status').textContent=message||'';$('reuse-status').hidden=!message;};
  function positionReusePanel(){
   if(!reusePanelAnchor?.isConnected){closeReusePanel();return;}
   const rect=reusePanelAnchor.getBoundingClientRect(),width=reusePanel.offsetWidth,height=reusePanel.offsetHeight;
   const below=rect.bottom+9,above=rect.top-height-9;
   reusePanel.style.left=Math.max(12,Math.min(rect.left,win.innerWidth-width-12))+'px';
   reusePanel.style.top=Math.max(12,Math.min(below+height<=win.innerHeight-12?below:above,win.innerHeight-height-12))+'px';
  }
  // A background lookup repaints the band under an open panel; the panel is
  // handed the segment that replaced its anchor, and closes only if the region
  // it was opened on has genuinely gone.
  function adoptBandAnchor(band,key){
   const segment=[...band.children].find(node=>node.dataset.reuseKey===key);
   if(!segment){closeReusePanel();return;}
   reusePanelAnchor=segment;
   segment.setAttribute('aria-expanded','true');
   positionReusePanel();
  }
  function closeReusePanel(restoreFocus=false){
   const anchor=reusePanelAnchor;
   reusePanelAnchor=null;reusePanelRecord=null;reusePanelEntries=[];reusePanelLookup=null;
   reusePanel.classList.add('hidden');reuseStatus('');
   if(!anchor?.isConnected)return;
   anchor.setAttribute('aria-expanded','false');
   if(restoreFocus)anchor.focus({preventScroll:true});
  }
  function openReusePanel(record,lookup,anchor){
   if(reusePanelAnchor===anchor){closeReusePanel(true);return;}
   const entries=lookup();
   if(!entries.length)return;
   closeReusePanel();
   reusePanelRecord=record;reusePanelLookup=lookup;reusePanelEntries=entries;reusePanelAnchor=anchor;
   $('reuse-subject').textContent=record.name;
   renderReusePanel();
   reusePanel.classList.remove('hidden');
   anchor.setAttribute('aria-expanded','true');
   positionReusePanel();
   $('reuse-close').focus({preventScroll:true});
  }
  function renderReusePanel(){
   const canPromote=Boolean(win.JunctionAccount?.allowed('can_upload'));
   $('reuse-items').innerHTML=reuseApi().panelHtml(reusePanelEntries,{canPromote});
   for(const item of $('reuse-items').querySelectorAll('[data-reuse-index]')){
    const promote=item.querySelector('[data-reuse-promote]');
    if(!promote)continue;
    // Left blank, the server names the row from the fragment and its settings.
    promote.insertAdjacentHTML('beforebegin','<label class="mrna-reuse-name">Library name<input data-reuse-name maxlength="1000" placeholder="Named from the fragment and its settings"></label>');
    promote.insertAdjacentHTML('afterend','<button type="button" class="secondary compact" data-reuse-promote data-reuse-add'+(canPromote?'':' disabled')+'>Promote and add to assemble</button>');
   }
   $('reuse-lock-all').disabled=!(reuseEntries[reusePanelRecord.id]||[]).some(entry=>entry&&entry.substitute);
  }
  // A fresh lookup replaces every entry object, so an open panel is rebuilt from
  // the new answer rather than left holding the old one.
  function refreshReusePanel(){
   if(!reusePanelLookup)return;
   const said=$('reuse-status').textContent,held=reusePanel.contains(doc.activeElement);
   // What the user has already chosen or typed is theirs: a lookup landing
   // underneath them must not quietly reset the version they picked.
   const kept=[...$('reuse-items').querySelectorAll('[data-reuse-index]')].map(item=>({
    chosen:item.querySelector('[data-reuse-version]')?.value||'',
    options:item.querySelectorAll('[data-reuse-version] option').length,
    name:item.querySelector('[data-reuse-name]')?.value||''}));
   reusePanelEntries=reusePanelLookup();
   if(!reusePanelEntries.length){closeReusePanel();return;}
   renderReusePanel();
   kept.forEach((saved,index)=>{
    const item=$('reuse-items').querySelector('[data-reuse-index="'+index+'"]');
    if(!item)return;
    const chooser=item.querySelector('[data-reuse-version]');
    if(chooser&&saved.chosen&&chooser.options.length===saved.options)chooser.value=saved.chosen;
    const name=item.querySelector('[data-reuse-name]');
    if(name&&saved.name)name.value=saved.name;});
   reuseStatus(said);positionReusePanel();
   // Rebuilding the items throws away the button that was focused, and focus
   // with it; it comes back to the panel rather than falling to the page.
   if(held&&!reusePanel.contains(doc.activeElement))$('reuse-close').focus({preventScroll:true});
  }
  // The chosen version is the chooser's selection, or the only one on offer.
  function chosenVersion(item,entry){
   const versions=Array.isArray(entry.versions)?entry.versions:[],chooser=item.querySelector('[data-reuse-version]');
   return versions[chooser?Number(chooser.value):0]||null;
  }
  const GONE='This optimised version is no longer available. Close the panel and try again.';
  // The field means the opposite thing in each mode: "the whole CDS" preserves
  // what it names, "only these regions" optimises it. A region being reused is
  // one the next run must leave alone either way.
  const withReused=(record,ranges,region)=>record.preserve_mode==='regions'
   ?reuseApi().removeRange(ranges,region):reuseApi().addRange(ranges,region);
  async function applyReuse(entry,item,button){
   const record=reusePanelRecord,version=chosenVersion(item,entry);
   if(!record||!version){reuseStatus(GONE);return;}
   // An optimised version is DNA, and the reuse coordinates count nucleotides.
   if(record.kind==='protein'){reuseStatus('An optimised version is a coding sequence. Paste this input as DNA to use one here.');return;}
   button.disabled=true;reuseStatus('');
   try{
    // Read the preserved ranges first: a typo in that field must not leave the
    // input half substituted.
    const preserve=reuseApi().formatRanges(withReused(record,reuseApi().parseRanges(record.preserve),[entry.cds_start,entry.cds_end]));
    if(record.assembly){
     const data=await request('/api/mrna/assembly/preview',post(reuseApi().substituteAssembly(record.assembly,entry,version)));
     record.assembly=data.assembly;record.sequence=data.sequence;record.assembly_warnings=data.warnings;
     record.assembled_length=data.assembled_sequence.length;record.assembly_frame=data.frame;
     record.assembly_start=data.cds_start;record.assembly_end=data.cds_end;record.cds_pending=false;
    // Against the normalised text, because that is the sequence the lookup was
    // asked about and the coordinates it answered with.
    }else record.sequence=reuseApi().substituteSequence(normalize(record.sequence),entry,version);
    record.preserve=preserve;
    closeReusePanel();renderRecords();save();
   }catch(error){reuseStatus(error.message);}
   finally{button.disabled=false;}
  }
  async function promoteReuse(entry,item,button,alsoAdd){
   const version=chosenVersion(item,entry);
   if(!version){reuseStatus(GONE);return;}
   // The button follows the entry, which names a stock only when every version
   // agrees on one. The chosen version is asked again before anything is
   // written, so an already promoted version is never added a second time.
   if(version.promoted){reuseStatus('This optimised version is already in the library · '+reuseApi().placeOf(version.promoted)+'.');return;}
   if(!win.confirm(reuseApi().promoteConfirmation(entry,version)))return;
   button.disabled=true;reuseStatus('');
   try{
    const {fragment}=await request('/api/mrna/promote',post({worksheet_id:entry.worksheet_id,
     fragment_id:entry.fragment_id??null,dna:version.dna,
     name:item.querySelector('[data-reuse-name]')?.value.trim()||''}));
    let said=(fragment.created?'Added “'+fragment.name+'” to the library everyone shares'
      :'“'+fragment.name+'” already holds this sequence')+' · '+reuseApi().placeOf(fragment)+'.';
    if(alsoAdd)said+=fragmentBuilder.add(fragment)?' Added to the fragment assembly builder.'
      :' It could not be added to the fragment assembly builder.';
    reuseStatus(said);
    refreshReuse();
   }catch(error){reuseStatus(error.message);}
   finally{button.disabled=false;}
  }
  // Every reusable region on this input, not only the one the panel was opened on.
  function lockReusableRegions(){
   const record=reusePanelRecord;
   if(!record)return;
   const usable=(reuseEntries[record.id]||[]).filter(entry=>entry&&entry.substitute);
   if(!usable.length){reuseStatus('No region of this input can be reused yet.');return;}
   let ranges;
   try{ranges=reuseApi().parseRanges(record.preserve);}catch(error){reuseStatus(error.message);return;}
   for(const entry of usable)ranges=withReused(record,ranges,[entry.cds_start,entry.cds_end]);
   record.preserve=reuseApi().formatRanges(ranges);
   closeReusePanel();renderRecords();save();
  }
  reusePanel.addEventListener('click',event=>{
   const button=event.target.closest('button');
   if(!button||button.disabled)return;
   if(button===$('reuse-close')){closeReusePanel(true);return;}
   if(button===$('reuse-lock-all')){lockReusableRegions();return;}
   const item=button.closest('[data-reuse-index]'),entry=item&&reusePanelEntries[Number(item.dataset.reuseIndex)];
   if(!entry)return;
   if(button.hasAttribute('data-reuse-apply'))applyReuse(entry,item,button);
   else if(button.hasAttribute('data-reuse-promote'))promoteReuse(entry,item,button,button.hasAttribute('data-reuse-add'));
  });
  host.addEventListener('click',event=>{
   const chip=event.target.closest('[data-fragment-index][data-reuse-actionable]');
   const segment=chip?null:event.target.closest('[data-reuse-entry]');
   const article=(chip||segment)?.closest('[data-record]');
   const record=article&&records.find(r=>r.id===article.dataset.record);
   if(!record)return;
   if(chip){const index=Number(chip.dataset.fragmentIndex);
    openReusePanel(record,()=>(reuseByRecord[record.id]||{})[index]||[],chip);return;}
   const entry=(reuseEntries[record.id]||[])[Number(segment.dataset.reuseEntry)];
   if(!entry)return;
   // Found again by what it covers rather than by position, so a later lookup
   // cannot quietly swap the panel onto a different donor.
   const key=reuseKey(entry);
   openReusePanel(record,()=>(reuseEntries[record.id]||[]).filter(other=>reuseKey(other)===key),segment);
  });
  const REUSE_ANCHORS='[data-reuse-actionable]';
  // Dismissed only by a gesture that both starts and ends outside, so dragging a
  // selection out of the panel does not discard it.
  let reuseGestureOutside=false;
  doc.addEventListener('pointerdown',event=>{reuseGestureOutside=reusePanelOpen()&&!event.target.closest('#mrna-reuse-panel')
   &&(win.PopupControls?win.PopupControls.outside(event,reusePanel.getBoundingClientRect()):true);});
  doc.addEventListener('click',event=>{
   const outside=reuseGestureOutside;reuseGestureOutside=false;
   if(outside&&reusePanelOpen()&&!event.target.closest('#mrna-reuse-panel')&&!event.target.closest(REUSE_ANCHORS))closeReusePanel();});
  doc.addEventListener('focusin',event=>{
   if(reusePanelOpen()&&!event.target.closest('#mrna-reuse-panel')&&!event.target.closest(REUSE_ANCHORS))closeReusePanel();});
  doc.addEventListener('keydown',event=>{if(event.key==='Escape'&&reusePanelOpen()){event.preventDefault();closeReusePanel(true);}});
  win.addEventListener('scroll',event=>{if(reusePanelOpen()&&!reusePanel.contains(event.target))closeReusePanel();},{capture:true,passive:true});
  win.addEventListener('resize',()=>closeReusePanel(),{passive:true});
  function payload(mode){validateEnzymeInput();if(records.some(r=>r.cds_pending))throw Error('Apply the edited CDS frame / bounds before running the batch.');const common=parameters(),matching=mode==='design'&&value('match-fragments');return {name:parameterPresets.find(p=>p.id===presetSelection)?.name||'mRNA design batch',mode,match_fragments:matching,match_record_names:matching?matchSelection().map(r=>r.name):null,include_individual_optimisations:matching&&value('match-individual'),parameters:common,candidates:n('candidates'),five_prime_utr:value('utr5'),three_prime_utr:value('utr3'),poly_a:n('poly-a'),fold_scope:value('fold-scope'),temperature:n('temperature'),seed:n('seed'),predict_translation:value('translation'),records:records.map(r=>{
   // "Only these regions" with nothing named asks for a run that changes no
   // codon at all, so it is refused here rather than returned as an unchanged
   // design the user has to notice for themselves.
   if(r.preserve_mode==='regions'&&!reuseApi().parseRanges(r.preserve).length)throw Error('Name at least one region to optimise in “'+r.name+'”, or set Optimise back to the whole CDS.');
   // One reading of the field for the whole page: in "only these regions" the
   // numbers name what may change, so what is preserved is everything else.
   return {name:r.name,sequence:r.sequence,kind:r.kind,group:r.group,preserve_regions:reuseApi().lockedRegions(r),assembly:r.assembly||null,five_prime_utr:r.custom_utrs?r.utr5:null,three_prime_utr:r.custom_utrs?r.utr3:null,parameters:recordParameters(r,common)};})};}
  function switchTab(next){tab=['batch','compare','structure','export'].includes(next)?next:'batch';for(const t of ['batch','compare','structure','export']){$(t+'-panel').hidden=t!==tab;$(t+'-tab').classList.toggle('active',t===tab);$(t+'-tab').setAttribute('aria-selected',String(t===tab));}if(tab==='structure'){drawStructure();structureComparer.refreshGC();}if(tab==='export')sequenceExporter.render();save();}
  doc.querySelectorAll('[data-mrna-tab]').forEach((button,index,list)=>{button.onclick=()=>switchTab(button.dataset.mrnaTab);button.onkeydown=e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();const target=list[(index+(e.key==='ArrowRight'?1:list.length-1))%list.length];target.focus();target.click();}};});
  function matchSelection(){
   return records.filter(r=>r.match_selected!==false&&!r.cds_pending&&r.sequence.trim());
  }
  function syncMatchControls(){
   const matching=value('match-fragments'),count=matchSelection().length;
   $('match-fragments').disabled=busy;
   $('match-individual').disabled=busy||!matching;
   for(const check of host.querySelectorAll('[data-match-assembly]'))check.disabled=busy||!matching;
   $('match-selection-note').textContent=matching
    ?count+' selected. '+(count<2?'Select at least two inputs. ':'')+'Sequences match as a whole CDS. Assemblies also match by fragment.'
    :'Select sequences or assemblies to match across the batch.';
   $('run').textContent=matching?(value('match-individual')?'Design matched + individual':'Design matched fragments'):'Design multiplex set';
   $('run').disabled=busy||!cap?.ready||matching&&count<2;
  }
  function setBusy(on){busy=on;syncMatchControls();$('analyse').disabled=on||!cap?.ready;$('cancel').classList.toggle('hidden',!on);}
  async function loadHistory(){return request('/api/mrna/jobs');}
  async function open(){if(opening)return opening;opening=(async()=>{try{cap=await request('/api/mrna/capabilities');enzymeNames=Array.isArray(cap.restriction_enzymes)?new Map(cap.restriction_enzymes.map(name=>[name.toLowerCase(),name])):null;renderEnzymeInput();await loadParameterPresets();$('engine-status').textContent=cap.message||'Local models';$('models').innerHTML=Object.entries({mRNArchitect:'mRNArchitect '+(cap.versions?.mRNArchitect||''),dnachisel:'DNA Chisel '+(cap.versions?.DNAChisel||''),viennarna:'ViennaRNA '+(cap.versions?.ViennaRNA||''),degscore:'DegScore · half-life',csc:'Codon stability',ribonn:'RiboNN · translation'}).map(([key,label])=>`<span class="${cap.models?.[key]?'ready':''}">${escape(label)}${cap.models?.[key]?'':' · not connected'}</span>`).join('');$('translation').disabled=!cap.models?.ribonn;$('translation-help').textContent=cap.models?.ribonn?'Local RiboNN ensemble. Select 5′ and 3′ UTR presets or provide both UTRs; include a terminal stop codon.':'RiboNN trained model is not connected. Other metrics are available.';if(!cap.models?.ribonn)$('translation').checked=false;for(const key of ['utr5','utr3'])syncUTR(key);renderRecords();renderResults();setBusy(busy);const history=await loadHistory();if(job&&history.items.some(x=>x.id===job)){const saved=history.items.find(x=>x.id===job);setBusy(['queued','running'].includes(saved.status));await poll(generation,true);}}catch(error){showError(error.message);opening=null;}})();return opening;}
  async function start(mode){showError('');if(busy)return;try{if(!records.length)throw Error('Add at least one sequence.');if(mode==='design'&&value('match-fragments')&&matchSelection().length<2)throw Error('Select at least two inputs for fragment matching.');const data=payload(mode);setBusy(true);$('progress').textContent='Starting batch…';const run=await request('/api/mrna/jobs',post(data));generation++;job=run.id;results={rows:[],errors:[]};selected=new Set(benchmarkRows.filter(r=>!benchmarkHidden.has(r.id)).map(r=>r.id));gcHidden.clear();sequenceSelection=null;selectionAnchor=null;knownRows=new Set();gcView={start:1,end:null};gcReference='';focus=null;renderResults();save();poll(generation);}catch(error){setBusy(false);showError(error.message);}}
  async function poll(token,restoreView=false){clearTimeout(timer);try{const data=await request('/api/mrna/jobs/'+encodeURIComponent(job));if(token!==generation)return;const active=['queued','running'].includes(data.status);results=data.result||{rows:[],errors:[]};results.rows??=[];results.errors??=[];for(const r of results.rows)if(!knownRows.has(r.id)){selected.add(r.id);knownRows.add(r.id);}if(!focus&&results.rows.length)focus=results.rows[0].id;$('progress').textContent=data.status==='complete'?'Batch complete':data.status==='partial'?'Batch complete with sequence errors':data.status==='failed'?'Batch failed':data.status==='cancelled'?'Batch cancelled':(data.request?.match_fragments&&!results.fragment_matches?'Finding shared fragment designs…':`${data.completed} / ${data.total} inputs · ${data.status}`);$('progress-detail').textContent=active?'Local calculations continue if you leave this page.':`${results.rows.length} sequences scored. Inputs and settings are saved with this workbench.`;renderResults();setBusy(active);save();if(active)timer=win.setTimeout(()=>poll(token,restoreView),1000);else{await loadHistory();if(results.rows.length&&!restoreView)switchTab('compare');if(data.error)showError(data.error);}}catch(error){if(token===generation){setBusy(false);showError(error.message);}}}
  function benchmarkContext(){const row=results.rows[0];return {parameters:row?.parameters||parameters(),fold_scope:row?.fold_scope||value('fold-scope'),temperature:row?.temperature??n('temperature')};}
  function refreshBenchmarks(){
    if(!cap?.ready)return;
    if(!results.rows[0]?.parameters && !enzymeInput.validity.valid)return;
    const context=benchmarkContext(),key=JSON.stringify(context);if(key===benchmarkKey)return;benchmarkKey=key;
    const token=++benchmarkToken;benchmarkLoading=true;benchmarkRows=[];$('benchmark-status').hidden=false;$('benchmark-status').textContent='Calculating benchmark reference…';
    request('/api/mrna/benchmarks/score',post(context)).then(data=>{if(token!==benchmarkToken)return;benchmarkLoading=false;benchmarkRows=(data.rows||[]).filter(r=>r.benchmark&&validRow(r));for(const row of benchmarkRows)if(!benchmarkHidden.has(row.id))selected.add(row.id);$('benchmark-status').hidden=!benchmarkRows.length;$('benchmark-status').textContent=benchmarkRows.map(r=>r.name).join(' · ')+(benchmarkRows.every(r=>r.benchmark.builtin)?' · built-in reference':' · reference')+' · matched folding and scoring settings';renderResults();save();}).catch(error=>{if(token!==benchmarkToken)return;benchmarkLoading=false;$('benchmark-status').textContent='Benchmark unavailable: '+error.message;const retry=doc.createElement('button');retry.type='button';retry.className='secondary compact';retry.textContent='Retry';retry.onclick=()=>{benchmarkKey='';renderResults();};$('benchmark-status').append(' ',retry);});
  }
  const activeRow=()=>displayRows().find(r=>r.id===focus)||(benchmarkLoading&&focus?.startsWith('benchmark:')?null:displayRows()[0]);
  const translationValue=row=>value('translation-cell')?row.tissue_predictions?.[value('translation-cell')]??null:row.metrics.translation;
  function renderResults(){refreshBenchmarks();if(!displayRows().some(r=>r.id===focus)&&!(benchmarkLoading&&focus?.startsWith('benchmark:')))focus=displayRows()[0]?.id||null;const oldCell=value('translation-cell'),cells=[...new Set(displayRows().flatMap(r=>Object.keys(r.tissue_predictions||{})))].sort();$('translation-cell').innerHTML='<option value="">Translation: mean across cells</option>'+cells.map(cell=>`<option value="${escape(cell)}">${escape(cell.replace('predicted_TE_',''))}</option>`).join('');$('translation-cell').value=cells.includes(oldCell)?oldCell:'';$('translation-cell').hidden=!cells.length;const stats=Object.fromEntries(metricSpecs.map(([key])=>[key,columnStats(displayRows().filter(r=>selected.has(r.id)),r=>metricValue(r,key))]));let rows=[...displayRows()];rows.sort((a,b)=>{const x=sort.key==='name'?a.name:metricValue(a,sort.key),y=sort.key==='name'?b.name:metricValue(b,sort.key);if(x==null)return y==null?0:1;if(y==null)return -1;return (typeof x==='string'?x.localeCompare(y):x-y)*sort.direction;});$('z-note').textContent=`${selected.size} selected sequences · each numeric column is standardised independently; deselected rows are uncoloured. Colours clip at ±2; constant columns have z = 0.`;$('result-count').textContent=rows.length;$('export').disabled=!rows.length;$('results').innerHTML=rows.length?rows.map(r=>{const m=r.metrics;return `<tr data-reference="${Boolean(r.benchmark)}" class="${r.benchmark?'mrna-benchmark-row ':''}${r.id===focus?'mrna-focused':''}"><td><input type="checkbox" data-result="${escape(r.id)}" ${selected.has(r.id)?'checked':''} aria-label="Select ${escape(r.name)}"></td><td><button data-explore="${escape(r.id)}">${escape(r.name)}</button><small>${escape(r.group)}${r.warnings?.length?' · '+r.warnings.length+' notes':''}</small></td><td>${r.benchmark?(r.benchmark.builtin?'Built-in':'Benchmark')+' · '+(r.parameters.organism==='mus-musculus'?'mouse':'human'):escape(r.strategy)}</td>${metricSpecs.map(([key])=>metricCell(r,key,stats[key])).join('')}<td>${r.benchmark?'Reference':m.protein_preserved?'Preserved':'Changed'}</td></tr>`;}).join(''):'<tr><td colspan="17" class="mrna-empty">Compare or design a batch to see its metrics.</td></tr>';$('focus').innerHTML=displayRows().map(r=>`<option value="${escape(r.id)}">${escape(r.name)}</option>`).join('');$('focus').value=focus||'';$('sequence-errors').innerHTML=(results.errors||[]).map(x=>{const note=reuseApi().failureNote(x.error,records.find(r=>r.name===x.name));return `<p class="mrna-error"><strong>${escape(x.name)}</strong>: ${escape(x.error)}${note?` <span class="mrna-error-note">${escape(note)}</span>`:''}</p>`;}).join('');$('select-all').checked=rows.length>0&&rows.every(r=>selected.has(r.id));drawComparison();renderMatches();if(tab==='structure'){drawStructure();structureComparer.refreshGC();}if(tab==='export')sequenceExporter.render();}
  function compactGC(row, chart, position){
    const width=Math.max(300,chart.clientWidth||650), last=row.cds.length;
    const x=nt=>42+(nt-1)/Math.max(1,last-1)*(width-60), y=fraction=>12+(1-fraction)*76;
    const {gc_window_min:low,gc_window_max:high}=row.parameters;
    const points=row.gc_profile.filter((_,i)=>i%Math.max(1,Math.floor(row.gc_profile.length/1200))===0)
      .map(([start,gc])=>x(start+(row.gc_window-1)/2)+','+y(gc)).join(' ');
    const cursor=position-(row.fold_scope==='transcript'?row.regions.cds[0]-1:0);
    chart.innerHTML=`<svg viewBox="0 0 ${width} 110" role="img" aria-label="Sliding-window GC content across coding sequences">
      <rect x="42" y="12" width="${width-60}" height="${y(high)-12}" fill="#d6a05a" opacity=".10"/>
      <rect x="42" y="${y(low)}" width="${width-60}" height="${88-y(low)}" fill="#6398b6" opacity=".10"/>
      ${[0,.5,1].map(v=>`<path class="grid" d="M42,${y(v)}H${width-18}"/><text x="34" y="${y(v)+3}" text-anchor="end">${v*100}%</text>`).join('')}
      ${[1,Math.round(last/2),last].map(nt=>`<text x="${x(nt)}" y="100" text-anchor="middle">${nt} nt</text>`).join('')}
      <polyline points="${points}" fill="none" stroke="${rowColor(row)}" stroke-width="2.3"><title>${escape(row.name)} · ${row.gc_window} nt windows</title></polyline>
      <g data-gc-hover="true" pointer-events="none" visibility="hidden">
        <rect class="mrna-gc-range" y="12" height="76"/>
        <path class="mrna-gc-crosshair"/>
      </g>
      ${cursor>=1&&cursor<=last?`<path class="gc-selection-cursor" d="M${x(cursor)},12V88" stroke="var(--green)" stroke-dasharray="4 3"/>`:''}</svg>`;
  }

  function metricValue(row,key){
    if(key==='translation')return translationValue(row);
    if(key==='uridine' && !Number.isFinite(row.metrics.uridine) && row.cds?.length){
      return (row.cds.match(/[TU]/gi)||[]).length/row.cds.length;
    }
    return row.metrics[key];
  }
  function metricCell(row,key,stats){
    const v=metricValue(row,key),z=selected.has(row.id)?zScore(v,stats):null,heat=value('heatmap'),digits=key==='length'?0:['gc','uridine','hamming_ratio'].includes(key)?1:key==='csc'?4:['mfe','predicted_half_life'].includes(key)?2:3;
    const text=number(Number.isFinite(v)&&['gc','uridine','hamming_ratio'].includes(key)?v*100:v,digits)+(key==='hamming_ratio'&&Number.isFinite(v)?'%':'');
    return `<td data-metric="${key}" ${z===null?'':`data-z="${z}"`} ${heat&&z!==null?`style="background:${zColor(z)};color:${contrastColor(zColor(z))}"`:''} title="${escape(metricSpecs.find(m=>m[0]===key)[1])}: ${text}${z===null?(Number.isFinite(v)?' · outside selected heatmap':' · unavailable'):` · column z = ${number(z,3)} · n = ${stats.n}`}">${text}</td>`;
  }
  function drawComparison(){const selectedRows=displayRows().filter(r=>selected.has(r.id));drawLandscape(selectedRows);drawRadar();const rows=selectedRows.filter(r=>!r.benchmark);if(!rows.length){$('hamming').innerHTML='<p class="small muted">Select input or optimised sequences above.</p>';return;}let html='<table class="mrna-hamming"><thead><tr><th></th>'+rows.map(r=>`<th scope="col" title="${escape(r.name)}">${escape(r.name)}</th>`).join('')+'</tr></thead><tbody>';for(const a of rows){html+=`<tr><th scope="row">${escape(a.name)}</th>`;for(const b of rows){const v=hamming(a.cds,b.cds),same=a.protein===b.protein;html+=`<td style="background:${v===null?'var(--subtle,#f5f7f3)':infernoColor(v)};color:${v===null?'var(--muted)':contrastColor(infernoColor(v))}" title="${escape(a.name+' vs '+b.name)} · ${same?'same protein':'different proteins'}">${v===null?'n/a':v.toFixed(3)}${!same&&v!==null?'*':''}</td>`;}html+='</tr>';}$('hamming').innerHTML=html+'</tbody></table><small class="muted">* Different encoded proteins; divergence includes protein-changing differences.</small>';}
  function renderMatches(){const report=results.fragment_matches;$('match-results').hidden=!report;if(!report)return;$('match-summary').textContent=`${report.shared_fragment_count} shared fragments or CDSs · ${report.independent_unique_fragments} independent designs → ${report.matched_unique_fragments} matched designs · ${report.fragments_saved} fewer unique fragments.${report.search_limit_reached?' Search budget reached; showing the best feasible designs tested.':''}`;const plot=win.JunctionMRNAMatches.render(report);$('match-plot').innerHTML=plot.svg;$('match-legend').innerHTML=plot.legend;$('match-plot-note').textContent=plot.note;highlightMatched(matchedFragmentFocus);$('match-decisions').innerHTML=(Array.isArray(report.decisions)?report.decisions:[]).map(d=>`<p class="small"><strong>${escape((d.fragment_names||[]).join(' / '))}</strong> · ${escape((d.inputs||[]).join(', '))} · ${d.accepted?'Shared design found':'Kept separate'}${d.accepted?' · minimum codon score '+number(d.worst_codon_score,4):' · '+escape(d.reason)}</p>`).join('')||'<p class="small muted">No compatible matches were found among the selected inputs.</p>';}
  function highlightMatched(id){const library=results.fragment_matches?.library||[],entry=library.find(f=>f.id===id);for(const node of doc.querySelectorAll('#mrna-match-plot [data-match-fragment],#mrna-match-legend [data-match-fragment]'))node.classList.toggle('is-active',Boolean(entry)&&node.dataset.matchFragment===id);$('match-plot-info').textContent=entry?`${entry.name} · ${entry.length} bp ${entry.kind==='cds'?'CDS':'donor'} · ${entry.shared?'shared by':'used by'} ${[...new Set(entry.usages.map(u=>u.input_name))].join(', ')}`:'Hover or select a fragment to highlight its uses across inputs.';}
  for(const container of [$('match-plot'),$('match-legend')]){container.onpointerover=e=>{const hit=e.target.closest('[data-match-fragment]');if(hit)highlightMatched(hit.dataset.matchFragment);};container.onpointerleave=()=>highlightMatched(matchedFragmentFocus);container.onfocusin=e=>{const hit=e.target.closest('[data-match-fragment]');if(hit)highlightMatched(hit.dataset.matchFragment);};container.onclick=e=>{const hit=e.target.closest('[data-match-fragment]');if(!hit)return;matchedFragmentFocus=matchedFragmentFocus===hit.dataset.matchFragment?'':hit.dataset.matchFragment;highlightMatched(matchedFragmentFocus);save();};container.onkeydown=e=>{if(!e.target.matches('g[data-match-fragment]')||!['Enter',' '].includes(e.key))return;e.preventDefault();e.target.dispatchEvent(new win.MouseEvent('click',{bubbles:true}));};}
  $('match-export').onclick=()=>{if(matchedFragmentFocus){doc.getElementById('mrna-export-library-search').value=matchedFragmentFocus;const entry=results.fragment_matches?.library.find(f=>f.id===matchedFragmentFocus);if(!entry?.shared)doc.getElementById('mrna-export-library-shared').checked=false;}switchTab('export');};
  $('match-fragments').onchange=()=>{syncMatchControls();save();};$('match-individual').onchange=()=>{syncMatchControls();save();};
  host.addEventListener('change',e=>{if(!e.target.matches('[data-match-assembly]'))return;const record=records.find(r=>r.id===e.target.closest('[data-record]').dataset.record);if(record){record.match_selected=e.target.checked;syncMatchControls();save();}});
  const rowColor=r=>r.benchmark?'#b64e9e':colors[Math.max(0,results.rows.indexOf(r))%colors.length];
  function drawLandscape(rows){
    const grouped=value('gc-mode')==='groups',visible=rows.filter(r=>!gcHidden.has(r.id));
    overlaySeries=gcSeries(visible,grouped);overlayMax=Math.max(1,...rows.map(r=>r.cds.length));gcDomain=gcDisplayRange(overlayMax,gcView);
    gcReference=visible.some(r=>r.id===gcReference)?gcReference:visible.find(r=>r.strategy==='input')?.id||visible[0]?.id||'';const reference=visible.find(r=>r.id===gcReference);
    $('gc-reference').innerHTML=visible.map(r=>`<option value="${escape(r.id)}">${escape(r.name)}</option>`).join('');$('gc-reference').value=gcReference;$('gc-reference').disabled=!visible.length;
    $('gc-view-start').max=overlayMax;$('gc-view-end').max=overlayMax;$('gc-view-start').value=gcDomain.start;$('gc-view-end').value=gcDomain.end;$('gc-view-apply').disabled=!rows.length;
    $('gc-reference-info').textContent=reference?`${reference.name} · ${reference.gc_window} nt windows · target ${number(reference.parameters.gc_window_min*100,0)}–${number(reference.parameters.gc_window_max*100,0)}% GC. Shading and hotspot intervals use this sample’s settings.`:'Enable a sample to show its hotspot intervals.';
    $('gc-landscape-hotspots').innerHTML=reference?.gc_hotspots.length?reference.gc_hotspots.map(h=>`<button type="button" data-landscape-start="${h.start}" data-landscape-end="${h.end}" title="${escape(reference.name)} · ${h.kind} GC · ${h.start}–${h.end} · peak ${number(h.peak*100,1)}%">${h.kind==='high'?'High':'Low'} GC · ${h.start}–${h.end}</button>`).join(''):'<span class="small muted">No hotspot ranges for this reference sample.</span>';
    const x=p=>42+(p-gcDomain.start)/Math.max(1,gcDomain.end-gcDomain.start)*590,y=v=>14+(1-v)*164;
    let svg='<svg viewBox="0 0 650 210" role="img" aria-label="GC landscape. Toggle samples in the legend. Hover a line to inspect its GC values.">';
    svg+='<defs><clipPath id="mrna-landscape-clip"><rect x="42" y="14" width="590" height="164"/></clipPath></defs>';
    if(reference){
      const bounds=reference.parameters;svg+=`<rect class="gc-target-shade" x="42" y="14" width="590" height="${y(bounds.gc_window_max)-14}" fill="${infernoColor(.8)}" opacity=".08"/><rect class="gc-target-shade" x="42" y="${y(bounds.gc_window_min)}" width="590" height="${178-y(bounds.gc_window_min)}" fill="${infernoColor(.3)}" opacity=".08"/>`;
      for(const h of reference.gc_hotspots){const start=Math.max(gcDomain.start,h.start),end=Math.min(gcDomain.end,h.end);if(start>end)continue;svg+=`<rect class="gc-hotspot-band" x="${x(start)}" y="14" width="${Math.max(1,x(end)-x(start))}" height="164" fill="${infernoColor(h.kind==='high'?.8:.3)}" opacity=".12"><title>${escape(reference.name)} · ${h.kind} GC · CDS ${h.start}–${h.end}</title></rect>`;}
    }
    for(const v of [0,.25,.5,.75,1])svg+=`<path class="grid" d="M42,${y(v)}H632"/><text x="34" y="${y(v)+3}" text-anchor="end">${v*100}%</text>`;
    for(const p of [gcDomain.start,Math.round((gcDomain.start+gcDomain.end)/2),gcDomain.end])svg+=`<text x="${x(p)}" y="200" text-anchor="middle">${p} nt</text>`;
    overlaySeries.forEach((series,i)=>{series.color=series.rows.every(r=>r.benchmark)?'#b64e9e':grouped?colors[[...new Set(results.rows.map(r=>r.group))].indexOf(series.group)%colors.length]:rowColor(series.rows[0]);const points=series.points.filter((_,j)=>j%Math.max(1,Math.floor(series.points.length/1500))===0).map(p=>`${x(p.x)},${y(p.gc)}`).join(' '),dash=series.rows.every(r=>r.benchmark)||grouped&&series.strategy==='input'?' stroke-dasharray="6 4"':'';svg+=`<polyline clip-path="url(#mrna-landscape-clip)" data-gc-series="${i}" points="${points}" fill="none" stroke="${series.color}" stroke-width="2"${dash}><title>${escape(series.name)}</title></polyline>`;});
    for(const series of overlaySeries)if(series.points.length===1){const p=series.points[0];svg+=`<circle cx="${x(p.x)}" cy="${y(p.gc)}" r="3" fill="${series.color}"/>`;}
    svg+='<g data-landscape-hover pointer-events="none"></g></svg>';
    $('overlay').innerHTML=rows.length?svg:'<p class="small muted">Select sequences in the table to show GC profiles.</p>';
    $('overlay-info').textContent=visible.length?`${visible.length} of ${rows.length} selected samples visible. ${grouped?'Group means separate input (dashed) and optimisation strategies (solid); each window reports its contributing sample count.':'Hover a line for its window, value and sample-specific target.'}`:'All selected samples are hidden. Enable a sample or group below.';
    const groups=[...new Set(rows.map(r=>r.group))];
    $('overlay-legend').innerHTML=groups.map((group,index)=>{const members=rows.filter(r=>r.group===group),count=members.filter(r=>!gcHidden.has(r.id)).length;return `<fieldset class="mrna-gc-group"><legend><label><input type="checkbox" data-gc-group="${index}" ${count===members.length?'checked':''}>${escape(group)} <small>${count}/${members.length}</small></label></legend>${members.map(r=>`<label><input type="checkbox" data-gc-sample="${escape(r.id)}" ${gcHidden.has(r.id)?'':'checked'}><i style="background:${grouped?colors[index%colors.length]:rowColor(r)}"></i><span>${escape(r.name)}</span><small>${escape(r.strategy)}</small></label>`).join('')}</fieldset>`;}).join('');
    for(const input of $('overlay-legend').querySelectorAll('[data-gc-group]')){const group=groups[Number(input.dataset.gcGroup)],members=rows.filter(r=>r.group===group),n=members.filter(r=>!gcHidden.has(r.id)).length;input.indeterminate=n>0&&n<members.length;input.dataset.groupName=group;}
  }
  $('overlay-legend').onchange=e=>{const hit=e.target;if(hit.dataset.gcSample){if(hit.checked)gcHidden.delete(hit.dataset.gcSample);else gcHidden.add(hit.dataset.gcSample);}else if(hit.dataset.gcGroup!==undefined){for(const r of displayRows().filter(r=>selected.has(r.id)&&r.group===hit.dataset.groupName)){if(hit.checked)gcHidden.delete(r.id);else gcHidden.add(r.id);}}else return;drawLandscape(displayRows().filter(r=>selected.has(r.id)));save();};
  $('gc-mode').onchange=()=>{drawLandscape(displayRows().filter(r=>selected.has(r.id)));save();};
  $('gc-show-all').onclick=()=>{gcHidden.clear();drawLandscape(displayRows().filter(r=>selected.has(r.id)));save();};
  $('gc-reference').onchange=()=>{gcReference=value('gc-reference');drawLandscape(displayRows().filter(r=>selected.has(r.id)));save();};
  $('gc-view-apply').onclick=()=>{
    if(!$('gc-view-start').reportValidity()||!$('gc-view-end').reportValidity())return;
    const start=Number(value('gc-view-start')),end=Number(value('gc-view-end'));if(start>=end){$('gc-view-error').textContent='The displayed range must end after its start.';return;}
    $('gc-view-error').textContent='';gcView={start,end};drawLandscape(displayRows().filter(r=>selected.has(r.id)));save();
  };
  $('gc-view-reset').onclick=()=>{gcView={start:1,end:null};$('gc-view-error').textContent='';drawLandscape(displayRows().filter(r=>selected.has(r.id)));save();};
  $('gc-landscape-hotspots').onclick=e=>{const hit=e.target.closest('[data-landscape-start]');if(!hit)return;$('gc-view-error').textContent='';const reference=displayRows().find(r=>r.id===gcReference),pad=Math.floor((reference?.gc_window||40)/2);gcView={start:Math.max(1,Number(hit.dataset.landscapeStart)-pad),end:Math.min(overlayMax,Number(hit.dataset.landscapeEnd)+pad)};drawLandscape(displayRows().filter(r=>selected.has(r.id)));save();};
  function landscapeHover(event){
    const svg=$('overlay').querySelector('svg');if(!svg)return;
    const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;const matrix=svg.getScreenCTM();if(!matrix)return;const p=point.matrixTransform(matrix.inverse()),layer=svg.querySelector('[data-landscape-hover]');
    if(p.x<42||p.x>632||p.y<14||p.y>178){clearLandscapeHover();return;}
    const cdsPosition=gcDomain.start+(p.x-42)/590*(gcDomain.end-gcDomain.start),hits=[];
    overlaySeries.forEach((series,i)=>{if(!series.points.length)return;const first=series.points[0],last=series.points.at(-1);if(cdsPosition<first.x-.5||cdsPosition>last.x+.5)return;let lo=0,hi=series.points.length-1;while(lo<hi){const mid=Math.floor((lo+hi)/2);if(series.points[mid].x<cdsPosition)lo=mid+1;else hi=mid;}let item=series.points[lo];if(lo>0&&Math.abs(series.points[lo-1].x-cdsPosition)<Math.abs(item.x-cdsPosition))item=series.points[lo-1];hits.push({series,i,item,distance:Math.abs(14+(1-item.gc)*164-p.y)});});
    hits.sort((a,b)=>a.distance-b.distance);const hit=hits[0];
    if(!hit){clearLandscapeHover();return;}
    for(const line of svg.querySelectorAll('[data-gc-series]')){line.classList.toggle('gc-active',Number(line.dataset.gcSeries)===hit.i);line.classList.toggle('gc-dimmed',Number(line.dataset.gcSeries)!==hit.i);}
    const {series,item}=hit,x=42+(item.x-gcDomain.start)/Math.max(1,gcDomain.end-gcDomain.start)*590,y=14+(1-item.gc)*164;
    layer.innerHTML=`<path class="mrna-gc-crosshair" d="M${x},14V178"/><circle cx="${x}" cy="${y}" r="4" fill="${series.color}" stroke="var(--surface,#fff)" stroke-width="2"/>`;
    const target=series.rows[0].parameters;
    $('overlay-info').innerHTML=`<strong>${escape(series.name)}</strong> · ${escape(series.group)} · CDS window ${item.start}–${item.end} · <strong>${number(item.gc*100,2)}% GC</strong>${value('gc-mode')==='groups'?` · n=${item.n} · range ${number(item.min*100,1)}–${number(item.max*100,1)}%`:` · ${escape(series.strategy)} · target ${number(target.gc_window_min*100,0)}–${number(target.gc_window_max*100,0)}%`}`;
  }
  function clearLandscapeHover(){const svg=$('overlay').querySelector('svg');if(!svg)return;svg.querySelector('[data-landscape-hover]')?.replaceChildren();svg.querySelectorAll('.gc-active,.gc-dimmed').forEach(line=>line.classList.remove('gc-active','gc-dimmed'));}
  $('overlay').onpointermove=landscapeHover;$('overlay').onpointerleave=clearLandscapeHover;
  $('heatmap').onchange=()=>{renderResults();save();};
  async function ensureQuality(row){
    if(Object.hasOwn(row.metrics,'manufacturability')&&Number.isFinite(row.metrics.homopolymer_nt)||qualityStatus.get(row)?.loading||qualityStatus.get(row)?.error)return;
    const token=generation,key=row.cds+'|'+JSON.stringify(row.parameters);qualityStatus.set(row,{loading:true});
    try{
      if(!qualityRequests.has(key))qualityRequests.set(key,request('/api/mrna/design-metrics',post({name:'Scored CDS',sequence:row.cds,parameters:row.parameters})));
      const data=await qualityRequests.get(key);if(!data.metrics||!Number.isFinite(data.metrics.homopolymer_nt))throw Error('The design quality metrics are unavailable.');
      Object.assign(row.metrics,data.metrics);row.design_quality=data;qualityStatus.set(row,{loading:false});
      if(token===generation){renderResults();save();}
    }catch(error){qualityRequests.delete(key);qualityStatus.set(row,{error:error.message});if(token===generation)$('radar-range-error').textContent='Could not load design quality metrics: '+error.message;}
  }
  const radarInputValue=(row,key)=>key==='gc'?row.metrics.gc*100:key==='homopolymer_nt'?100*row.metrics.homopolymer_nt/row.cds.length:metricValue(row,key);
  function drawRadar({keepRanges=false,keepMini=false}={}){
    radarView=null;radarPinned=false;radarFocusAnchor=null;clearRadarHover();
    const pairs=matchedPairs(results.rows),old=value('radar-pair')||radarCandidate;
    $('radar-pair').innerHTML=pairs.length?pairs.map(p=>`<option value="${escape(p.after.id)}">${escape(p.after.group+' · '+p.after.name)}</option>`).join(''):'<option value="">Reference comparison</option>';
    radarCandidate=pairs.some(p=>p.after.id===old)?old:pairs[0]?.after.id||'';$('radar-pair').value=radarCandidate;$('radar-pair').disabled=!pairs.length;
    const pair=pairs.find(p=>p.after.id===radarCandidate),input=pair?.before||(activeRow()?.benchmark?null:activeRow())||results.rows[0];
    const sameInput=r=>r.input_name===input?.input_name&&r.group===input?.group;
    const matched=pair?.after.fragment_matching?pair.after:results.rows.find(r=>r.fragment_matching&&sameInput(r)),individual=pair&&!pair.after.fragment_matching?pair.after:results.rows.find(r=>!r.benchmark&&!r.fragment_matching&&r.strategy!=='input'&&sameInput(r));
    const allSeries=[...(input?[{row:input,kind:'before',label:'Input · '+input.name}]:[]),...(individual?[{row:individual,kind:'after',label:'Individual · '+individual.name}]:[]),...(matched?[{row:matched,kind:'matched',label:'Matched · '+matched.name}]:[]),...benchmarkRows.filter(r=>selected.has(r.id)).map(row=>({row,kind:'benchmark',label:row.name}))];
    const series=allSeries.filter(x=>!radarHidden.has(x.kind)),showDelta=series.some(x=>x.kind==='before')&&series.some(x=>x.row.id===pair?.after.id);
    const legend=doc.querySelector('#mrna .mrna-radar-legend');legend.innerHTML=allSeries.map(x=>`<label class="${x.kind}${radarHidden.has(x.kind)?' is-hidden':''}"><input type="checkbox" data-radar-group="${x.kind}" ${radarHidden.has(x.kind)?'':'checked'} aria-label="Show ${escape(x.label)}"><span>${escape(x.label)}</span></label>`).join('');
    const order=[...paperRadarKeys,...metricSpecs.map(m=>m[0]).filter(key=>!paperRadarKeys.includes(key)&&Object.hasOwn(radarDefaults,key))],specs=order.map(key=>metricSpecs.find(m=>m[0]===key));
    $('radar-parameters').innerHTML=specs.map(([key,label])=>`<label><input type="checkbox" data-radar-key="${key}" ${radarKeys.has(key)?'checked':''}>${escape(label)}</label>`).join('');
    const requested=specs.filter(([key])=>radarKeys.has(key));
    $('radar-translation-controls').hidden=!radarKeys.has('translation');$('radar-translation-cell').innerHTML=$('translation-cell').innerHTML;$('radar-translation-cell').value=value('translation-cell');$('radar-translation-note').textContent='';$('radar-fit-translation').disabled=true;
    $('radar-half-life-controls').hidden=!radarKeys.has('predicted_half_life');$('radar-half-life-note').textContent='';$('radar-fit-half-life').disabled=true;
    if(!keepRanges)$('radar-ranges').innerHTML=requested.map(([key,label])=>{const r=radarRanges[key],control=(bound,title)=>{const b=radarScaleBounds(key,r,bound);return `<label>${title}<input type="number" step="any" data-bound="${bound}" value="${r[bound]}"><input type="range" data-slider-bound="${bound}" min="${b.min}" max="${b.max}" step="${b.step}" value="${r[bound]}" aria-label="${escape(label+' '+title.toLowerCase()+' scale')}"></label>`;};return `<div class="mrna-radar-range" data-radar-range="${key}"><strong>${escape(label)}<small>${escape(r.unit)}</small></strong>${control('min','Min')}${control('max','Max')}<label>Outer edge<select data-bound="direction"><option value="higher" ${r.direction==='higher'?'selected':''}>Higher</option><option value="lower" ${r.direction==='lower'?'selected':''}>Lower</option><option value="target" ${r.direction==='target'?'selected':''}>Target</option></select></label>${r.direction==='target'?control('target','Target'):''}</div>`;}).join('');
    if(!series.length){$('radar-chart').innerHTML='<p class="mrna-empty">'+(allSeries.length?'All radar groups are hidden. Select a group above to show it.':'Design candidates to compare each optimised sequence with its matched input.')+'</p>';$('radar-values').innerHTML='';$('radar-note').textContent='Candidates match to the original input name and multiplex set.';return;}
    if(pair&&radarKeys.has('translation')){
      const a=translationValue(pair.before),b=translationValue(pair.after),available=Number.isFinite(a)&&Number.isFinite(b),target=value('translation-cell'),label=target?target.replace('predicted_TE_',''):'mean across cells',range=radarRanges.translation;
      $('radar-fit-translation').disabled=!available;
      $('radar-translation-note').textContent=available?`${label} · input ${number(a,5)} → optimised ${number(b,5)} model units · Δ ${b>a?'+':''}${number(b-a,5)}. Axis ${number(range.min,5)}–${number(range.max,5)}; plotted values are scaled to 0–1.`:target?`No paired translation scores for ${label}. Select another target or the mean across cells.`:'Translation was not calculated for this pair. Enable “Predict translation with RiboNN” and rerun with both UTRs and a terminal stop codon.';
    }
    if(radarKeys.has('predicted_half_life')){
      const a=pair?.before.metrics.predicted_half_life,b=pair?.after.metrics.predicted_half_life,available=Number.isFinite(a)&&Number.isFinite(b),range=radarRanges.predicted_half_life,context=input||series[0].row;
      $('radar-fit-half-life').disabled=!available;
      $('radar-half-life-note').textContent=(available?`Input ${number(a,5)} → optimised ${number(b,5)} model h · Δ ${b>a?'+':''}${number(b-a,5)}. Axis ${number(range.min,5)}–${number(range.max,5)}. `:'')+`DegScore chemical-degradation estimate for ${context.fold_scope==='cds'?'CDS only':'the full transcript'}, using the fold at ${context.temperature} °C. Calibration: pH 10, 10 mM MgCl₂, 24 °C; not a cellular half-life.`;
    }
    if(radarKeys.has('homopolymer_nt')||radarKeys.has('manufacturability'))for(const x of series)ensureQuality(x.row);
    const axes=requested.filter(([key])=>allSeries.some(x=>Number.isFinite(metricValue(x.row,key)))),missing=[];let clipped=0;
    for(const [key,label]of requested)for(const x of series){const v=radarInputValue(x.row,key),r=radarRanges[key];if(!Number.isFinite(v))missing.push((x.kind==='benchmark'?'Benchmark':x.kind==='matched'?'Matched':x.kind==='before'?'Input':'Individual')+' '+label);else if(v<r.min||v>r.max)clipped++;}
    $('radar-note').textContent=`${input?.input_name||'Benchmark reference'}. Each axis is scaled 0–1 using its reference range. Outer edges follow the selected higher/lower/target setting.${series.some(x=>x.kind==='benchmark')?' The dashed benchmark uses the supplied construct and its own UTRs.':''}${clipped?' '+clipped+' values fall outside the ranges and are clipped at the nearest limit.':''}${missing.length?' Unavailable scores are shown as gaps: '+missing.join(', ')+'.':''}`;
    const heading=x=>x.kind==='benchmark'?'Benchmark':x.kind==='matched'?'Matched':x.kind==='before'?'Before':'Individual';
    $('radar-values').innerHTML='<table class="mrna-radar-values"><thead><tr><th>Parameter</th>'+series.map(x=>`<th title="${escape(x.label)}">${heading(x)}</th>`).join('')+(showDelta?'<th>Δ</th>':'')+'</tr></thead><tbody>'+axes.map(([key,label])=>{const factor=key==='gc'?100:1,a=pair?metricValue(pair.before,key):null,b=pair?metricValue(pair.after,key):null,delta=Number.isFinite(a)&&Number.isFinite(b)?(b-a)*factor:null;return `<tr data-radar-value-row="${key}"><th>${escape(label)}</th>${series.map(x=>{const v=metricValue(x.row,key);return `<td data-radar-value-kind="${x.kind}">${number(Number.isFinite(v)?v*factor:null,4)}</td>`;}).join('')}${showDelta?`<td>${delta>0?'+':''}${number(delta,4)}</td>`:''}</tr>`;}).join('')+'</tbody></table>';
    if(axes.length<3){$('radar-chart').innerHTML='<p class="mrna-empty">Select at least three parameters with available scores.</p>';return;}
    radarView={axes,pair:showDelta?pair:null,series};
    const center=[270,220],radius=138,point=(i,r)=>[center[0]+Math.cos(-Math.PI/2+i*2*Math.PI/axes.length)*radius*r,center[1]+Math.sin(-Math.PI/2+i*2*Math.PI/axes.length)*radius*r];
    let svg='<svg viewBox="0 0 540 450" role="group" aria-label="Interactive radar with input, individual, matched and benchmark scores">';
    for(const level of [.25,.5,.75,1])svg+=`<polygon points="${axes.map((_,i)=>point(i,level).join(',')).join(' ')}" class="radar-grid"/>`;
    axes.forEach(([key,label],i)=>{const p=point(i,1),q=point(i,1.2),anchor=q[0]<255?'end':q[0]>285?'start':'middle',r=radarRanges[key],bound=r.direction==='target'?'target':r.direction==='lower'?'min':'max',b=radarScaleBounds(key,r,bound),left=q[0]-(anchor==='end'?36:anchor==='middle'?18:0);svg+=`<path class="radar-grid" data-radar-axis="${key}" d="M${center}L${p}"/><text data-radar-axis="${key}" x="${q[0]}" y="${q[1]}" text-anchor="${anchor}">${escape(key==='manufacturability'?'Manufacturability*':key==='homopolymer_nt'?'Homopolymer':key==='mfe_density'?'MFE / nt':label)}</text><foreignObject x="${left-18}" y="${q[1]+3}" width="72" height="26" data-radar-mini-control="${key}"><div xmlns="http://www.w3.org/1999/xhtml" class="mrna-radar-mini"><input type="range" data-radar-mini="${key}" data-mini-bound="${bound}" min="${b.min}" max="${b.max}" step="${b.step}" value="${r[bound]}" aria-label="${escape(label+' '+bound+' scale')}" title="${escape(label+' · '+bound+' '+number(r[bound],4)+' '+r.unit)}"><output>${bound} ${number(r[bound],3)}</output></div></foreignObject>`;});
    for(const level of [.5,1]){const p=point(0,level);svg+=`<text class="radar-scale" x="${p[0]+7}" y="${p[1]+12}">${level}</text>`;}
    for(const {row,kind,label:seriesLabel}of series){
      const points=axes.map(([key],i)=>{const fraction=radarFraction(radarInputValue(row,key),radarRanges[key]);return fraction==null?null:point(i,fraction);});
      if(points.every(Boolean))svg+=`<polygon class="radar-${kind}" data-radar-series="${kind}" points="${points.map(p=>p.join(',')).join(' ')}"><title>${escape(seriesLabel)}</title></polygon>`;
      else for(let i=0;i<points.length;i++){const a=points[i],b=points[(i+1)%points.length];if(a&&b)svg+=`<path class="radar-${kind}" data-radar-series="${kind}" style="fill:none" d="M${a}L${b}"/>`;}
      points.forEach((p,i)=>{if(!p)return;const [key,label]=axes[i],v=metricValue(row,key),fraction=radarFraction(radarInputValue(row,key),radarRanges[key]);svg+=`<circle class="radar-dot-${kind}" tabindex="0" role="button" aria-label="${escape(seriesLabel+' · '+label)}" aria-describedby="mrna-radar-hover" data-radar-kind="${kind}" data-radar-metric="${key}" data-fraction="${fraction}" cx="${p[0]}" cy="${p[1]}" r="4"><title>${escape(row.name+' · '+label)}: ${number(key==='gc'?v*100:v,5)} · radial score ${number(fraction,3)}</title></circle>`;});
    }
    const markup=svg+'</svg><div id="mrna-radar-hover" class="mrna-radar-tooltip" role="tooltip" hidden></div>';
    if(keepMini&&$('radar-chart').querySelector('svg')){
      const next=doc.createElement('div');next.innerHTML=markup;const current=$('radar-chart').querySelector('svg');
      current.querySelectorAll('[data-radar-series],[data-radar-kind]').forEach(node=>node.remove());
      for(const node of next.querySelectorAll('[data-radar-series],[data-radar-kind]'))current.append(node);
      for(const control of current.querySelectorAll('[data-radar-mini-control]')){const key=control.dataset.radarMiniControl,input=control.querySelector('input'),r=radarRanges[key],bound=input.dataset.miniBound;control.querySelector('output').textContent=bound+' '+number(r[bound],3);input.title=metricSpecs.find(([k])=>k===key)[1]+' · '+bound+' '+number(r[bound],4)+' '+r.unit;}
    }else $('radar-chart').innerHTML=markup;
  }
  function clearRadarHover(){
    const chart=$('radar-chart'),tooltip=chart.querySelector('.mrna-radar-tooltip');if(tooltip)tooltip.hidden=true;
    chart.querySelectorAll('.radar-hover-axis,.radar-hover-point,.radar-hover-series').forEach(node=>node.classList.remove('radar-hover-axis','radar-hover-point','radar-hover-series'));
    $('radar-values').querySelectorAll('.radar-hover-row').forEach(node=>node.classList.remove('radar-hover-row'));
    delete chart.dataset.hoverAxis;
  }
  function showRadarHover(index,event,kind=''){
    if(!radarView||!radarView.axes[index])return;
    const chart=$('radar-chart'),tooltip=chart.querySelector('.mrna-radar-tooltip');if(!tooltip)return;
    const [key,label]=radarView.axes[index],range=radarRanges[key],{pair,series}=radarView,unit=key==='gc'||key==='manufacturability'?'%':key==='homopolymer_nt'||key==='length'?'nt':range.unit;
    const raw=row=>{const v=metricValue(row,key);return Number.isFinite(v)?v*(key==='gc'?100:1):null;},format=row=>`${number(raw(row),4)}${unit?' '+unit:''}${key==='homopolymer_nt'?` (${number(radarInputValue(row,key),2)}% CDS)`:''}`;
    const a=pair?raw(pair.before):null,b=pair?raw(pair.after):null,delta=Number.isFinite(a)&&Number.isFinite(b)?b-a:null,deltaUnit=key==='gc'||key==='manufacturability'?'pp':unit;
    const context=key==='translation'?` · ${value('translation-cell')?value('translation-cell').replace('predicted_TE_',''):'mean across cells'}`:key==='predicted_half_life'?' · DegScore chemical degradation':'';
    const clipped=series.some(x=>{const v=radarInputValue(x.row,key);return Number.isFinite(v)&&(v<range.min||v>range.max);});
    tooltip.innerHTML=`<strong>${escape(label)}</strong><small>${escape((pair?.before.input_name||series[0].row.input_name)+context)}</small><div class="mrna-radar-hover-grid"><span></span><span>Raw value</span><span>Score 0–1</span>${series.map(x=>`<b title="${escape(x.label)}" class="${kind===x.kind?'is-current':''}">${x.kind==='benchmark'?'Benchmark':x.kind==='matched'?'Matched':x.kind==='before'?'Input':'Individual'}</b><span>${escape(format(x.row))}</span><span>${number(radarFraction(radarInputValue(x.row,key),range),3)}</span>`).join('')}</div>${pair?`<p>Δ ${delta>0?'+':''}${number(delta,4)}${deltaUnit?' '+escape(deltaUnit):''}</p>`:''}<small>Reference ${number(range.min,4)}–${number(range.max,4)} ${escape(range.unit)} · ${range.direction==='target'?'target '+number(range.target,4):range.direction+' outside'}${clipped?' · values outside range are clipped in the plot':''}</small>`;
    tooltip.hidden=false;chart.dataset.hoverAxis=key;
    for(const node of chart.querySelectorAll('[data-radar-axis]'))node.classList.toggle('radar-hover-axis',node.dataset.radarAxis===key);
    for(const node of chart.querySelectorAll('[data-radar-metric]'))node.classList.toggle('radar-hover-point',node.dataset.radarMetric===key);
    for(const node of chart.querySelectorAll('[data-radar-series]'))node.classList.toggle('radar-hover-series',!!kind&&node.dataset.radarSeries===kind);
    for(const row of $('radar-values').querySelectorAll('[data-radar-value-row]'))row.classList.toggle('radar-hover-row',row.dataset.radarValueRow===key);
    const bounds=chart.getBoundingClientRect(),anchor=event?.clientX===undefined?chart.querySelector(`[data-radar-metric="${key}"]`)?.getBoundingClientRect():null;
    const x=event?.clientX??(anchor?anchor.x+anchor.width/2:bounds.x+bounds.width/2),y=event?.clientY??(anchor?anchor.y+anchor.height/2:bounds.y+bounds.height/2);
    tooltip.style.left=Math.max(8,Math.min(bounds.width-tooltip.offsetWidth-8,x-bounds.left+14))+'px';tooltip.style.top=Math.max(8,Math.min(bounds.height-tooltip.offsetHeight-8,y-bounds.top+14))+'px';
  }
  function radarHover(event){
    if(!radarView)return;
    if(event.target.closest('[data-radar-mini-control]')){clearRadarHover();return;}
    const chart=$('radar-chart'),svg=chart.querySelector('svg'),hit=event.target.closest('[data-radar-metric],[data-radar-axis]');if(!svg)return;
    let index=hit?radarView.axes.findIndex(([key])=>key===(hit.dataset.radarMetric||hit.dataset.radarAxis)):-1;
    if(index<0){const matrix=svg.getScreenCTM();if(!matrix)return;const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;const p=point.matrixTransform(matrix.inverse());index=radarAxisIndex(p.x,p.y,radarView.axes.length);}
    if(index<0){if(!radarPinned)clearRadarHover();return;}
    const kind=event.target.closest('[data-radar-series]')?.dataset.radarSeries||hit?.dataset.radarKind||'';showRadarHover(index,event,kind);
  }
  $('radar-chart').oninput=e=>{
    const key=e.target.dataset.radarMini,bound=e.target.dataset.miniBound;if(!key||!bound)return;
    radarRanges[key]={...radarRanges[key],[bound]:Number(e.target.value)};
    const item=$('radar-ranges').querySelector(`[data-radar-range="${key}"]`);item.querySelector(`[data-bound="${bound}"]`).value=e.target.value;
    for(const slider of item.querySelectorAll('[data-slider-bound]')){const limits=radarScaleBounds(key,radarRanges[key],slider.dataset.sliderBound);for(const attr of ['min','max','step'])slider[attr]=limits[attr];slider.value=radarRanges[key][slider.dataset.sliderBound];}
    $('radar-range-error').textContent='';drawRadar({keepRanges:true,keepMini:true});save();
  };
  $('radar-chart').onchange=e=>{if(!e.target.dataset.radarMini)return;drawRadar({keepMini:true});save();};
  $('radar-chart').onpointermove=e=>{radarPointer={x:e.clientX,y:e.clientY};if(e.pointerType==='mouse'&&radarFocusAnchor&&Math.hypot(e.clientX-radarFocusAnchor.x,e.clientY-radarFocusAnchor.y)<3)return;radarFocusAnchor=null;if(e.pointerType==='mouse')radarPinned=false;radarHover(e);};
  $('radar-chart').onpointerleave=()=>{if(radarPinned)return;const hit=doc.activeElement?.closest('[data-radar-metric]');if(hit&&$('radar-chart').contains(hit)&&radarView)showRadarHover(radarView.axes.findIndex(([key])=>key===hit.dataset.radarMetric),null,hit.dataset.radarKind);else clearRadarHover();};
  $('radar-chart').onpointerup=e=>{if(e.pointerType==='touch'){radarPinned=true;radarHover(e);}};
  $('radar-chart').addEventListener('focusin',e=>{const hit=e.target.closest('[data-radar-metric]');if(hit&&radarView){radarPinned=false;radarFocusAnchor=radarPointer?{...radarPointer}:null;showRadarHover(radarView.axes.findIndex(([key])=>key===hit.dataset.radarMetric),null,hit.dataset.radarKind);}});
  $('radar-chart').addEventListener('focusout',e=>{if(!$('radar-chart').contains(e.relatedTarget)){radarFocusAnchor=null;radarPinned=false;clearRadarHover();}});
  $('radar-chart').onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();radarPinned=false;clearRadarHover();return;}
    const hit=e.target.closest('[data-radar-metric]');if(!hit||!radarView||!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();const index=radarView.axes.findIndex(([key])=>key===hit.dataset.radarMetric),count=radarView.axes.length;
    for(let step=1;step<=count;step++){const next=(index+(e.key==='ArrowRight'?step:count-step))%count,node=$('radar-chart').querySelector(`[data-radar-kind="${hit.dataset.radarKind}"][data-radar-metric="${radarView.axes[next][0]}"]`);if(node){node.focus();break;}}
  };
  doc.addEventListener('pointerdown',e=>{if(!$('radar-chart').contains(e.target)){radarPinned=false;clearRadarHover();}});
  doc.querySelector('#mrna .mrna-radar-legend').onchange=e=>{const kind=e.target.dataset.radarGroup;if(!['before','after','matched','benchmark'].includes(kind))return;if(e.target.checked)radarHidden.delete(kind);else radarHidden.add(kind);drawRadar();doc.querySelector(`[data-radar-group="${kind}"]`)?.focus();save();};
  $('radar-pair').onchange=()=>{radarCandidate=value('radar-pair');drawRadar();save();};
  $('radar-parameters').onchange=e=>{const key=e.target.dataset.radarKey;if(!key)return;if(e.target.checked)radarKeys.add(key);else radarKeys.delete(key);drawRadar();save();};
  $('radar-translation-cell').onchange=()=>{$('translation-cell').value=value('radar-translation-cell');renderResults();save();};
  $('radar-fit-translation').onclick=()=>{const pair=matchedPairs(results.rows).find(p=>p.after.id===radarCandidate);if(!pair)return;const range=fitRadarRange((radarView?.series||[{row:pair.before},{row:pair.after}]).map(x=>translationValue(x.row)).filter(Number.isFinite));if(!range)return;radarRanges.translation={...radarRanges.translation,...range};drawRadar();save();};
  $('radar-fit-half-life').onclick=()=>{const pair=matchedPairs(results.rows).find(p=>p.after.id===radarCandidate);if(!pair)return;const range=fitRadarRange((radarView?.series||[{row:pair.before},{row:pair.after}]).map(x=>x.row.metrics.predicted_half_life).filter(Number.isFinite));if(!range)return;radarRanges.predicted_half_life={...radarRanges.predicted_half_life,...range,min:Math.max(0,range.min)};drawRadar();save();};
  $('radar-reset-ranges').onclick=()=>{radarRanges=restoreRadarRanges();$('radar-range-error').textContent='';drawRadar();save();};
  $('radar-ranges').oninput=e=>{
    const bound=e.target.dataset.sliderBound,item=e.target.closest('[data-radar-range]');if(!bound||!item)return;
    const key=item.dataset.radarRange;radarRanges[key]={...radarRanges[key],[bound]:Number(e.target.value)};
    item.querySelector(`[data-bound="${bound}"]`).value=e.target.value;
    for(const slider of item.querySelectorAll('[data-slider-bound]')){if(slider===e.target)continue;const limits=radarScaleBounds(key,radarRanges[key],slider.dataset.sliderBound);for(const attr of ['min','max','step'])slider[attr]=limits[attr];}
    $('radar-range-error').textContent='';drawRadar({keepRanges:true});save();
  };
  $('radar-ranges').onchange=e=>{
    const item=e.target.closest('[data-radar-range]');if(!item)return;const key=item.dataset.radarRange,r={...radarRanges[key]};
    for(const input of item.querySelectorAll('[data-bound]'))r[input.dataset.bound]=input.dataset.bound==='direction'?input.value:input.value===''?NaN:Number(input.value);
    if(r.direction==='target'&&!Number.isFinite(r.target))r.target=(r.min+r.max)/2;
    if(!Number.isFinite(r.min)||!Number.isFinite(r.max)||r.min>=r.max||r.direction==='target'&&!(r.target>r.min&&r.target<r.max)){$('radar-range-error').textContent='Min must be below max, and a target must be inside that range.';return;}
    $('radar-range-error').textContent='';radarRanges[key]=r;drawRadar();if(e.target.dataset.sliderBound)$('radar-ranges').querySelector(`[data-radar-range="${key}"] [data-slider-bound="${e.target.dataset.sliderBound}"]`)?.focus();save();
  };

  function choose(id,openStructure=true){if(focus!==id){sequenceSelection=null;selectionAnchor=null;}focus=id;base=1;viewbox=null;$('focus').value=id;renderResults();if(openStructure)switchTab('structure');save();}
  let baseNodes=[],hoverNodes=new Set(),focusedHoverNode=null;
  function scoresFor(row){const values=row?.stability_profile;return Array.isArray(values)&&values.length===row.fold_sequence.length&&values.every(Number.isFinite)?values:null;}
  function stabilityExtent(){let low=Infinity,high=-Infinity;for(const row of displayRows()){const values=scoresFor(row);if(values)for(const v of values){low=Math.min(low,v);high=Math.max(high,v);}}return Number.isFinite(low)?[low,high]:[0,1];}
  async function ensureProfile(row){
    if(scoresFor(row)||profileStatus.get(row)?.loading||profileStatus.get(row)?.error)return;
    const token=generation,key=row.sha256+'|'+row.temperature+'|'+row.structure;
    profileStatus.set(row,{loading:true});
    try{
      if(!profileRequests.has(key))profileRequests.set(key,request('/api/mrna/stability',post({sequence:row.fold_sequence,structure:row.structure})));
      const response=await profileRequests.get(key);
      if(!response.available||!Array.isArray(response.scores)||response.scores.length!==row.fold_sequence.length||!response.scores.every(Number.isFinite))throw Error(response.message||'The stability profile is unavailable.');
      row.stability_profile=response.scores;profileStatus.set(row,{loading:false});
      if(token===generation){if(activeRow()===row)drawStructure();else structureComparer.render();save();}
    }catch(error){profileRequests.delete(key);profileStatus.set(row,{loading:false,error:error.message});if(token===generation&&activeRow()===row)$('stability-legend').textContent='Stability profile unavailable. '+error.message;}
  }
  function drawDetails(r){
    $('model-details').innerHTML=`<div class="mrna-checks"><p>${escape(Object.entries(r.model_versions).map(([k,v])=>k+': '+v).join(' · '))}</p><dl>${Object.entries(r.metrics).map(([key,v])=>`<dt>${escape(key.replace(/_/g,' '))}</dt><dd>${typeof v==='boolean'?(v?'Yes':'No'):number(v,5)}</dd>`).join('')}</dl>${Object.keys(r.tissue_predictions||{}).length?`<details><summary>RiboNN cell-type predictions</summary><dl>${Object.entries(r.tissue_predictions).map(([cell,score])=>`<dt>${escape(cell.replace('predicted_TE_',''))}</dt><dd>${number(score,4)}</dd>`).join('')}</dl></details>`:''}<p>Transcript SHA-256: ${escape(r.sha256)}</p><ul>${(r.warnings||[]).map(x=>`<li>${escape(x)}</li>`).join('')}</ul><details><summary>Parameters used</summary><pre>${escape(JSON.stringify(r.parameters,null,2))}</pre></details>${r.benchmark?`<details><summary>Benchmark source</summary><pre>${escape(JSON.stringify(r.benchmark.source,null,2))}</pre></details>`:''}${r.design_quality?`<details><summary>Manufacturing checks and score definition</summary><pre>${escape(JSON.stringify(r.design_quality,null,2))}</pre></details>`:''}${r.optimization?`<details><summary>Optimisation report</summary><pre>${escape(r.optimization.solution?.constraints_summary||'')}\n${escape(r.optimization.solution?.objectives_summary||'')}</pre></details>`:''}</div>`;
    bindNativeSections();
  }
  function renderStructurePlot(r,base,layout,size,viewbox,element){
    const arc=layout==='arc',seq=r.fold_sequence.replace(/T/g,'U'),scores=scoresFor(r),[low,high]=stabilityExtent();
    element('arc-controls').hidden=!arc;element('structure').classList.toggle('is-arc',arc);
    const arcRange=arc?arcGeometry(r,base,size):null;
    const coords=arc?Array.from(seq,(_,i)=>[arcRange.x(i+1),270]):r.coordinates;
    const visible=arc?coords.slice(arcRange.start-1,arcRange.end):coords;
    const xs=visible.map(p=>p[0]),ys=visible.map(p=>p[1]);
    if(!viewbox)viewbox=arc?[...arcRange.box]:[Math.min(...xs)-20,Math.min(...ys)-20,Math.max(80,Math.max(...xs)-Math.min(...xs)+40),Math.max(80,Math.max(...ys)-Math.min(...ys)+40)];
    let inner='<desc>RNA structure coloured by per-nucleotide DegScore degradation contribution. Lower scores indicate greater predicted stability. Colours are relative across the available profiles in this batch.</desc>'+`<polyline class="backbone" points="${visible.map(p=>p.join(',')).join(' ')}"/>`;
    let continuations=0;
    for(const [a,b]of r.pairs){
      if(arc){
        if(a>arcRange.end||b<arcRange.start)continue;
        const aa=Math.max(a,arcRange.start),bb=Math.min(b,arcRange.end),p=[arcRange.x(aa),270],q=[arcRange.x(bb),270],height=16+210*Math.sqrt((bb-aa)/arcRange.maxSpan),outside=a<arcRange.start||b>arcRange.end;
        if(outside)continuations++;
        inner+=`<path class="pair${outside?' pair-continuation':''}" data-pair="${a},${b}" d="M${p} Q${(p[0]+q[0])/2},${270-height*2} ${q}"><title>Pair ${a}–${b}${outside?' · continues beyond this window':''}</title></path>`;
      }else{const p=coords[a-1],q=coords[b-1];inner+=`<line class="pair" data-pair="${a},${b}" x1="${p[0]}" y1="${p[1]}" x2="${q[0]}" y2="${q[1]}"/>`;}
    }
    coords.forEach(([x,y],i)=>{if(arc&&(i+1<arcRange.start||i+1>arcRange.end))return;const score=scores?.[i],radius=arc&&size==='all'?Math.max(.6,Math.min(4.5,arcRange.step*.45)):4.5;inner+=`<circle class="base" data-base="${i+1}" ${score===undefined?'':`data-stability-score="${score}"`} cx="${x}" cy="${y}" r="${radius}" fill="${stabilityColor(score,low,high)}"><title>Nucleotide ${i+1}${score===undefined?'':` · DegScore contribution ${number(score,4)}`}</title></circle>`;});
    if(arc){
      const step=Math.max(10,10**Math.floor(Math.log10(arcRange.width/6))),ticks=[arcRange.start];for(let p=Math.ceil((arcRange.start+1)/step)*step;p<arcRange.end-step/3;p+=step)ticks.push(p);if(arcRange.end>arcRange.start)ticks.push(arcRange.end);
      for(const p of ticks)inner+=`<path class="arc-tick" d="M${arcRange.x(p)},280V287"/><text class="arc-label" x="${arcRange.x(p)}" y="300">${p}</text>`;
      element('arc-meta').textContent=`Nucleotides ${arcRange.start}–${arcRange.end} of ${seq.length}. ${continuations?continuations+' dashed pairs continue outside this window.':'All displayed pair endpoints are in this window.'}`;
      element('arc-prev').disabled=arcRange.start===1;element('arc-next').disabled=arcRange.end===seq.length;
    }
    element('structure').innerHTML=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewbox.join(' ')}">${inner}</svg>`;
    return {coords,arcRange,viewbox};
  }
  function drawStructure(){
    structureComparer.render();
    const r=activeRow();if(!r){$('structure').innerHTML='<div class="mrna-empty">Calculate a batch to explore its structure.</div>';for(const id of ['stability-legend','sequence-track','gc-detail','hotspots','model-details','gc-hover-info','base-info','fold-meta','gc-meta','sequence-count','selection-info'])$(id).replaceChildren();$('arc-controls').hidden=true;$('selection-apply').disabled=true;$('selection-clear').disabled=true;sequenceSelection=null;baseNodes=[];hoverNodes.clear();focusedHoverNode=null;linkedHover=null;return;}
    linkedHover=null;hoverNodes.clear();focusedHoverNode=null;delete $('structure').dataset.linkStart;delete $('structure').dataset.linkEnd;
    const scores=scoresFor(r),[low,high]=stabilityExtent(),seq=r.fold_sequence;
    ({coords,arcRange,viewbox}=renderStructurePlot(r,base,value('layout'),value('arc-size'),viewbox,$));
    baseNodes=[];for(const node of $('structure').querySelectorAll('.base'))baseNodes[Number(node.dataset.base)-1]=node;
    $('stability-legend').innerHTML=scores?`<span>Lower predicted stability</span><span class="mrna-stability-ramp" aria-hidden="true"></span><span>Higher predicted stability</span><small>DegScore contribution ${number(low,3)}–${number(high,3)} · relative batch scale</small>`:escape(profileStatus.get(r)?.error||'Loading per-nucleotide stability…');
    $('fold-meta').textContent=`${r.name} · ${r.fold_scope==='cds'?'CDS':'Full transcript'} · ${seq.length.toLocaleString()} nt · ${r.temperature} °C · MFE ${number(r.metrics.mfe,2)} kcal/mol · ${number(r.metrics.paired_ratio*100,1)}% paired`;
    $('position').max=seq.length;
    gcLabels(r,$('gc-meta'),$('hotspots'));
    drawDetails(r);inspect(base,false);if(!scores)ensureProfile(r);
  }
  function gcLabels(r,meta,chips){
    meta.textContent=`CDS coordinates · ${r.gc_window} nt window · ${number(r.parameters.gc_window_min*100,0)}–${number(r.parameters.gc_window_max*100,0)}% target`;
    chips.innerHTML=r.gc_hotspots.length?r.gc_hotspots.map(h=>`<button data-hotspot="${h.start}" data-hotspot-end="${h.end}">${h.kind==='high'?'High':'Low'} GC · ${h.start}–${h.end} · ${number(h.peak*100,1)}%</button>`).join(''):'<span class="small muted">All windows meet the selected GC bounds.</span>';
  }
  function describePosition(r,position){const pair=r.pairs.find(p=>p.includes(position)),partner=pair?(pair[0]===position?pair[1]:pair[0]):null,score=scoresFor(r)?.[position-1];return `Nucleotide ${position} · ${r.fold_sequence[position-1].replace('T','U')} · ${partner?'paired with '+partner:'unpaired'}${score===undefined?'':` · DegScore contribution ${number(score,4)}`}`;}
  function currentSequenceSelection(row=activeRow()){
    return row&&sequenceSelection?.row===row.id&&sequenceSelection.hash===row.sha256?sequenceRange(row,sequenceSelection.start,sequenceSelection.end):null;
  }
  function renderTrack(r,position){
    const track=$('sequence-track'),same=track.dataset.row===r.id&&track.dataset.hash===r.sha256;
    if(!same){
      track.innerHTML=Array.from(r.fold_sequence.replace(/T/g,'U'),(letter,i)=>`<span class="mrna-sequence-base" data-sequence-base="${i+1}">${letter}</span>`).join('');
      track.dataset.row=r.id;track.dataset.hash=r.sha256;track.scrollTop=0;
    }
    const scores=scoresFor(r),[low,high]=stabilityExtent(),range=currentSequenceSelection(r);
    for(const node of track.querySelectorAll('[data-sequence-base]')){
      const position=Number(node.dataset.sequenceBase),score=scores?.[position-1],color=stabilityColor(score,low,high),title=`Nucleotide ${position}${score===undefined?'':` · DegScore contribution ${number(score,4)}`}`;
      if(node.style.getPropertyValue('--stability-color')!==color)node.style.setProperty('--stability-color',color);
      if(node.title!==title)node.title=title;const textColor=contrastColor(color);if(node.style.getPropertyValue('--stability-text')!==textColor)node.style.setProperty('--stability-text',textColor);
      node.classList.toggle('sequence-selected',!!range&&position>=range.fold_start&&position<=range.fold_end);
    }
    $('sequence-count').textContent=`${r.fold_sequence.length.toLocaleString()} nt · ${r.fold_scope==='transcript'?'transcript':'CDS'} coordinates`;
    $('selection-start').max=r.fold_sequence.length;$('selection-end').max=r.fold_sequence.length;
    $('selection-start').value=range?.fold_start??position;$('selection-end').value=range?.fold_end??position;
    $('selection-apply').disabled=false;$('selection-clear').disabled=!range;
    $('selection-info').textContent=range?`Selected ${range.fold_start}–${range.fold_end} · ${range.fold_end-range.fold_start+1} nt${range.start===null?' · outside the CDS GC profile':` · CDS ${range.start}–${range.end} · ${number(range.gc*100,1)}% GC`}`:'Drag to select nucleotides, shift-click a range, or enter coordinates. Selection persists while you explore the plots.';
  }
  function selectSequence(a,b,center=false){
    const row=activeRow();if(!row)return;const range=sequenceRange(row,a,b);
    sequenceSelection={row:row.id,hash:row.sha256,start:range.fold_start,end:range.fold_end};
    if(selectionAnchor===null)selectionAnchor=range.fold_start;
    base=Math.round((range.fold_start+range.fold_end)/2);
    if(center&&value('layout')==='arc'&&arcRange&&(base<arcRange.start||base>arcRange.end)){viewbox=null;drawStructure();}
    else{const point=coords[base-1],outside=point&&viewbox&&(point[0]<viewbox[0]||point[0]>viewbox[0]+viewbox[2]||point[1]<viewbox[1]||point[1]>viewbox[1]+viewbox[3]);inspect(base,center&&value('layout')!=='arc'&&outside);}
    save();
  }
  function restoreSelectionHighlight(){
    const r=activeRow(),range=currentSequenceSelection(r);if(range)highlightRange(range,'selection',Math.round((range.fold_start+range.fold_end)/2));
  }
  function drawGCHover(r,range,chart=$('gc-detail')){
    const overlay=chart.querySelector('[data-gc-hover]');if(!overlay)return;
    const selection=chart.querySelector('.gc-selection-cursor');if(selection)selection.style.display=range?'none':'';
    if(range?.start==null){
      overlay.setAttribute('visibility','hidden');
      return;
    }
    const width=overlay.ownerSVGElement.viewBox.baseVal.width;
    const x=nt=>42+(nt-1)/Math.max(1,r.cds.length-1)*(width-60);
    const left=x(range.start),right=x(range.end),band=overlay.firstElementChild;
    band.setAttribute('x',left);
    band.setAttribute('width',Math.max(2,right-left));
    overlay.lastElementChild.setAttribute('d',`M${(left+right)/2},12V88`);
    overlay.setAttribute('visibility','visible');
  }
  function gcRangeLabel(range,source){return range?.start!=null?`${source==='selection'?'Selected':'Linked'} CDS ${range.start}–${range.end}${Number.isFinite(range.gc)?` · ${number(range.gc*100,1)}% GC`:''} · structure ${range.fold_start}–${range.fold_end}`:'This region is outside the CDS GC profile.';}
  function highlightRange(range,source,position){
    const r=activeRow();if(!r)return;
    position=Math.max(1,Math.min(r.fold_sequence.length,Math.round(position)));
    const key=[source,range?.fold_start,range?.fold_end,position].join(':');if(linkedHover?.key===key)return;
    const nextNodes=new Set();
    if(range)for(let nt=range.fold_start;nt<=range.fold_end;nt++){
      const node=baseNodes[nt-1];
      if(node)nextNodes.add(node);
    }
    for(const node of hoverNodes)if(!nextNodes.has(node))node.classList.remove('range-highlight');
    for(const node of nextNodes)if(!hoverNodes.has(node))node.classList.add('range-highlight');
    hoverNodes=nextNodes;
    const focused=baseNodes[position-1];
    if(focused!==focusedHoverNode){
      focusedHoverNode?.classList.remove('hovered-base');
      focused?.classList.add('hovered-base');
      focusedHoverNode=focused;
    }
    linkedHover={...range,key,source,position};
    $('structure').dataset.linkStart=range?.fold_start??position;$('structure').dataset.linkEnd=range?.fold_end??position;
    if(source!=='selection')$('base-info').textContent=describePosition(r,position);
    drawGCHover(r,range);
    $('gc-hover-info').textContent=gcRangeLabel(range,source);
    for(const chip of $('hotspots').querySelectorAll('[data-hotspot]'))chip.classList.toggle('linked',!!range&&range.start<=Number(chip.dataset.hotspotEnd)&&range.end>=Number(chip.dataset.hotspot));
  }
  function clearHover(){
    linkedHover=null;
    for(const node of hoverNodes)node.classList.remove('range-highlight');
    focusedHoverNode?.classList.remove('hovered-base');
    hoverNodes.clear();focusedHoverNode=null;
    delete $('structure').dataset.linkStart;delete $('structure').dataset.linkEnd;
    $('hotspots').querySelectorAll('.linked').forEach(node=>node.classList.remove('linked'));
    const r=activeRow();if(r){$('base-info').textContent=describePosition(r,base);drawGCHover(r,null);restoreSelectionHighlight();}
    if(!currentSequenceSelection(r))$('gc-hover-info').textContent='Select a sequence range to keep it highlighted, or hover the GC and structure views.';
  }
  function inspect(position,center=false){
    const r=activeRow();if(!r)return;clearHover();base=Math.max(1,Math.min(r.fold_sequence.length,Number(position)||1));
    const pair=r.pairs.find(p=>p.includes(base)),partner=pair?(pair[0]===base?pair[1]:pair[0]):null;
    for(const node of baseNodes.filter(Boolean)){node.classList.toggle('selected',Number(node.dataset.base)===base);node.classList.toggle('partner',Number(node.dataset.base)===partner);}
    for(const node of $('structure').querySelectorAll('.pair'))node.classList.toggle('selected',node.dataset.pair.split(',').map(Number).includes(base));
    $('position').value=base;$('base-info').textContent=describePosition(r,base);renderTrack(r,base);compactGC(r,$('gc-detail'),base);
    $('gc-hover-info').textContent='Select a sequence range to keep it highlighted, or hover the GC and structure views.';linkedHover=null;restoreSelectionHighlight();
    if(center&&value('layout')==='arc'&&arcRange&&(base<arcRange.start||base>arcRange.end)){viewbox=null;drawStructure();return;}
    if(center&&value('layout')!=='arc'&&coords[base-1]){const [x,y]=coords[base-1];viewbox[0]=x-viewbox[2]/2;viewbox[1]=y-viewbox[3]/2;applyViewbox();}
  }
  function applyViewbox(){const svg=$('structure').querySelector('svg');if(svg&&viewbox)svg.setAttribute('viewBox',viewbox.join(' '));}
  function zoom(factor){if(!viewbox)return;const [x,y,w,h]=viewbox,nw=Math.max(30,Math.min(200000,w*factor)),nh=h*nw/w;viewbox=[x+(w-nw)/2,y+(h-nh)/2,nw,nh];applyViewbox();}
  let drag=null,moved=false;
  $('structure').onpointerdown=e=>{if(!viewbox)return;clearHover();drag={x:e.clientX,y:e.clientY,box:[...viewbox]};moved=false;$('structure').setPointerCapture(e.pointerId);};
  $('structure').onpointermove=e=>{
    if(!drag){const hit=e.target.closest('[data-base]'),r=activeRow();if(hit&&r){const position=Number(hit.dataset.base);highlightRange(gcWindowForBase(r,position),'structure',position);}else if(linkedHover?.source==='structure')clearHover();return;}
    const rect=$('structure').getBoundingClientRect(),scale=Math.max(drag.box[2]/rect.width,drag.box[3]/rect.height),dx=e.clientX-drag.x,dy=e.clientY-drag.y;if(Math.abs(dx)+Math.abs(dy)>3)moved=true;viewbox=[drag.box[0]-dx*scale,drag.box[1]-dy*scale,drag.box[2],drag.box[3]];applyViewbox();
  };
  $('structure').onpointerleave=()=>{if(!drag&&linkedHover?.source==='structure')clearHover();};
  $('structure').onpointerup=e=>{drag=null;if(!moved){const target=doc.elementFromPoint(e.clientX,e.clientY),hit=target?.closest('[data-base]'),pair=target?.closest('[data-pair]');if(hit)inspect(hit.dataset.base);else if(pair){const endpoints=pair.dataset.pair.split(',').map(Number);inspect(endpoints.find(p=>!arcRange||(p>=arcRange.start&&p<=arcRange.end))||endpoints[0]);}}};
  $('structure').onpointercancel=()=>{drag=null;clearHover();};
  $('structure').addEventListener('wheel',e=>{if(!viewbox)return;e.preventDefault();zoom(e.deltaY>0?1.15:1/1.15);},{passive:false});
  $('structure').onkeydown=e=>{if(['ArrowLeft','ArrowRight','+','-','=','Home'].includes(e.key)){e.preventDefault();if(e.key==='ArrowLeft'||e.key==='ArrowRight')inspect(base+(e.key==='ArrowRight'?1:-1),true);else if(e.key==='Home'){viewbox=null;drawStructure();}else zoom(e.key==='-'?1.3:1/1.3);}};
  $('position').onchange=()=>inspect(value('position'),true);
  function readSequenceSelection(){
    const positions=selectedPositions(win.getSelection(),$('sequence-track'));if(positions){selectionAnchor=positions[0];selectSequence(...positions,true);return true;}return false;
  }
  $('sequence-track').onpointerup=()=>win.requestAnimationFrame(readSequenceSelection);
  $('sequence-track').onkeyup=readSequenceSelection;
  $('sequence-track').onclick=e=>{
    const hit=e.target.closest('[data-sequence-base]');if(!hit||readSequenceSelection())return;
    const position=Number(hit.dataset.sequenceBase);if(e.shiftKey&&selectionAnchor!==null)selectSequence(selectionAnchor,position,true);else{selectionAnchor=position;selectSequence(position,position,true);}
  };
  $('selection-apply').onclick=()=>{if(!$('selection-start').reportValidity()||!$('selection-end').reportValidity())return;selectionAnchor=Number(value('selection-start'));selectSequence(value('selection-start'),value('selection-end'),true);};
  for(const id of ['selection-start','selection-end'])$(id).onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();$('selection-apply').click();}};
  $('selection-clear').onclick=()=>{sequenceSelection=null;selectionAnchor=null;win.getSelection()?.removeAllRanges();const r=activeRow();if(r)renderTrack(r,base);clearHover();save();};
  function bindGC(chart,chips,getRow,onHover,onLeave,onSelect,onInspect){
    function hotspot(event){
      const hit=event.target.closest('[data-hotspot]'), row=getRow();
      return hit&&row?foldRange(row,Number(hit.dataset.hotspot),Number(hit.dataset.hotspotEnd)):null;
    }
    function preview(event){
      const range=hotspot(event);
      if(range)onHover(range,'hotspot',Math.round((range.fold_start+range.fold_end)/2));
    }
    chips.onpointerover=preview;
    chips.addEventListener('focusin',preview);
    chips.onpointerleave=()=>onLeave('hotspot');
    chips.addEventListener('focusout',()=>onLeave('hotspot'));
    chips.onclick=event=>{const range=hotspot(event);if(range)onSelect(range);};
    function windowAt(event){
      const row=getRow(),svg=chart.querySelector('svg'),matrix=svg?.getScreenCTM();
      if(!row||!matrix)return null;
      const point=svg.createSVGPoint();point.x=event.clientX;point.y=event.clientY;
      const {x,y}=point.matrixTransform(matrix.inverse()),right=svg.viewBox.baseVal.width-18;
      if(x<42||x>right||y<12||y>88)return null;
      const position=Math.round(1+(x-42)/(right-42)*(row.cds.length-1));
      return gcWindowForBase(row,foldRange(row,position,position).fold_start);
    }
    chart.onpointermove=event=>{const range=windowAt(event);if(range)onHover(range,'gc',range.focus);else onLeave('gc');};
    chart.onpointerleave=()=>onLeave('gc');
    chart.onclick=event=>{const range=windowAt(event);if(range)onInspect(range.focus);};
  }
  bindGC($('gc-detail'),$('hotspots'),activeRow,highlightRange,
    source=>{if(linkedHover?.source===source)clearHover();},
    range=>{selectionAnchor=range.fold_start;selectSequence(range.fold_start,range.fold_end,true);},
    position=>inspect(position,true));
  win.addEventListener('resize',refreshCompactGC);

  function download(content,name,type='text/plain'){const url=URL.createObjectURL(new Blob([content],{type})),a=doc.createElement('a');a.href=url;a.download=name;a.click();win.setTimeout(()=>URL.revokeObjectURL(url),1000);}
  function exportBatch(){const rows=win.JunctionMRNAExport.metricRecords(displayRows(),value('translation-cell')||'mean');if(!rows.length)return;const format=value('export-format');if(format==='json')download(JSON.stringify({rows},null,2),'junction-mrna-metrics.json','application/json');else{const keys=Object.keys(rows[0]);const text=keys.map(csvCell).join(',')+'\n'+rows.map(row=>keys.map(key=>csvCell(typeof row[key]==='object'?JSON.stringify(row[key]):row[key])).join(',')).join('\n')+'\n';download(text,'junction-mrna-metrics.csv','text/csv');}}
  $('translation-cell').onchange=()=>{renderResults();save();};
  $('export').onclick=exportBatch;$('svg-export').onclick=()=>{const svg=$('structure').querySelector('svg');if(!svg)return;const clone=svg.cloneNode(true);clone.insertAdjacentHTML('afterbegin','<style>.backbone,.pair{fill:none;stroke:#73847c;stroke-width:1;opacity:.5}.pair-continuation{stroke-dasharray:5 4}.arc-tick{stroke:#73847c;stroke-width:1}.base{stroke:#fff;stroke-width:.7}text{font:8px monospace;text-anchor:middle;dominant-baseline:central;fill:#18312e}.selected,.partner,.range-highlight,.hovered-base{stroke:#39ff14;stroke-width:2.5}</style>');download(new XMLSerializer().serializeToString(clone),'junction-mrna-structure.svg','image/svg+xml');};
  $('add').onclick=()=>{if(records.length>=32){showError('Use up to 32 sequences per batch.');return;}add();sectionState.inputs=true;applySections();renderRecords();save();};
  function importText(text,name){const incoming=parse(text,name);if(records.length===1&&!records[0].sequence.trim())records=[];if(records.length+incoming.length>32)throw Error('Use at most 32 sequences per batch.');for(const record of incoming){let name=record.name||'Sequence';let suffix=2;while(records.some(r=>r.name===name))name=record.name+' '+suffix++;add({...record,name});}sectionState.inputs=true;applySections();renderRecords();save();}
  $('files').onchange=async e=>{showError('');try{for(const file of e.target.files){if(file.size>2*1024*1024)throw Error('Input files must be smaller than 2 MB.');importText(await file.text(),file.name);}}catch(error){showError(error.message);}e.target.value='';};$('import-paste').onclick=()=>{try{importText(value('bulk'),'pasted.fasta');$('bulk').value='';showError('');}catch(error){showError(error.message);}};
  $('example').onclick=async()=>{await open();if(records.some(r=>r.sequence.trim())&&!win.confirm('Replace the current input sequences with the reporter example?'))return;const protein=cap?.examples?.eGFP;if(!protein){showError('The example is unavailable until the local engine connects.');return;}records=[];add({name:'eGFP · MaxCAI',sequence:protein,kind:'protein',group:'Reporter panel'});add({name:'eGFP · MaxtAI',sequence:protein,kind:'protein',group:'Reporter panel',override:true,organism:'homo-sapiens',objective:'tai'});sectionState.inputs=true;applySections();renderRecords();save();};
  for(const key of ['utr5','utr3']){
    $(key+'-preset').onchange=()=>{const preset=cap?.utrs?.[key]?.find(x=>x.id===value(key+'-preset'));if(preset)$(key).value=preset.sequence;save();};
    $(key).addEventListener('input',()=>syncUTR(key));
  }
  $('analyse').onclick=()=>start('compare');$('run').onclick=()=>start('design');$('cancel').onclick=async()=>{try{if(job)await request('/api/mrna/jobs/'+encodeURIComponent(job)+'/cancel',post({}));}catch(error){showError(error.message);}};
  $('results').onchange=e=>{const id=e.target.dataset.result;if(!id)return;if(e.target.checked){selected.add(id);benchmarkHidden.delete(id);}else{selected.delete(id);if(benchmarkRows.some(r=>r.id===id))benchmarkHidden.add(id);}renderResults();save();};$('results').onclick=e=>{const b=e.target.closest('[data-explore]');if(b)choose(b.dataset.explore);};
  $('select-all').onchange=()=>{selected=new Set(value('select-all')?displayRows().map(r=>r.id):[]);for(const r of benchmarkRows){if(value('select-all'))benchmarkHidden.delete(r.id);else benchmarkHidden.add(r.id);}renderResults();save();};
  doc.querySelectorAll('[data-mrna-sort]').forEach(th=>th.querySelector('button').onclick=()=>{const key=th.dataset.mrnaSort;sort={key,direction:sort.key===key?-sort.direction:1};renderResults();});
  $('arc-size').onchange=()=>{viewbox=null;drawStructure();save();};
  function moveArc(direction){const r=activeRow();if(!r||!arcRange)return;base=Math.max(1,Math.min(r.fold_sequence.length,Math.round((arcRange.start+arcRange.end)/2)+direction*arcRange.width));viewbox=null;drawStructure();}
  $('arc-prev').onclick=()=>moveArc(-1);$('arc-next').onclick=()=>moveArc(1);
  $('focus').onchange=()=>choose(value('focus'),false);$('layout').onchange=()=>{viewbox=null;drawStructure();save();};$('zoom-in').onclick=()=>zoom(1/1.4);$('zoom-out').onclick=()=>zoom(1.4);$('fit').onclick=()=>{viewbox=null;drawStructure();};

  function snapshot(){return {benchmarks:{rows:benchmarkRows,hidden:[...benchmarkHidden]},exports:sequenceExporter.snapshot(),fragment_assembly:fragmentBuilder.snapshot(),sections:{...sectionState},reuse:win.JunctionMRNAReuse.snapshotReuse(reuseByRecord),draft:{preset_id:presetSelection,preset_name:$('preset-name').value,fields:Object.fromEntries(fields.map(id=>[id,value(id)])),records},result:results,job_id:job,tab,focus,translation_cell:value('translation-cell'),selected:[...selected],comparison:{gc_hidden:[...gcHidden],gc_mode:value('gc-mode'),gc_view:gcView,gc_reference:gcReference,heatmap:value('heatmap'),radar_keys:[...radarKeys],radar_ranges:radarRanges,radar_range_version:3,radar_candidate:radarCandidate,radar_hidden:[...radarHidden],match_fragment_focus:matchedFragmentFocus},structure_view:{comparison:structureComparer.snapshot(),layout:value('layout'),arc_size:value('arc-size'),position:base,selection:sequenceSelection}};}
  function validRow(r){
   if(!r||!['id','name','input_name','group','strategy','cds','transcript','fold_sequence','structure','sha256'].every(k=>typeof r[k]==='string'))return false;
   const len=r.fold_sequence.length;if(!len||len>10000||!/^[ACGT]+$/.test(r.cds)||!/^[ACGT]+$/.test(r.fold_sequence)||!/^[().]+$/.test(r.structure)||r.structure.length!==len)return false;
   if(r.stability_profile!=null&&(!Array.isArray(r.stability_profile)||r.stability_profile.length!==len||!r.stability_profile.every(Number.isFinite)))return false;
   if(!Array.isArray(r.coordinates)||r.coordinates.length!==len||!r.coordinates.every(p=>Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==='number'&&Number.isFinite(x))))return false;
   if(!Array.isArray(r.pairs)||!r.pairs.every(p=>Array.isArray(p)&&p.length===2&&p.every(x=>Number.isInteger(x)&&x>=1&&x<=len)))return false;
   if(!Array.isArray(r.gc_profile)||!r.gc_profile.every(p=>Array.isArray(p)&&p.length===2&&p.every(x=>typeof x==='number'&&Number.isFinite(x))))return false;
   return r.metrics&&r.parameters&&r.regions&&Array.isArray(r.regions.cds)&&r.regions.cds.every(Number.isFinite)&&Array.isArray(r.gc_hotspots)&&r.gc_hotspots.every(h=>h&&[h.start,h.end,h.peak].every(Number.isFinite))&&[r.parameters.gc_window_min,r.parameters.gc_window_max,r.temperature,r.gc_window].every(Number.isFinite)&&r.model_versions&&typeof r.model_versions==='object'&&(!r.warnings||Array.isArray(r.warnings));
  }
  // Like the importer's reset, this is a new worksheet: a panel left open would
  // be anchored at a record that no longer exists, offering the last one's reuse.
  function restore(saved){closeReusePanel();reuseByRecord=win.JunctionMRNAReuse.restoreReuse(saved?.reuse);reuseEntries={};exclusionNotes={};structureComparer.restore(saved?.structure_view?.comparison);matchedFragmentFocus=typeof saved?.comparison?.match_fragment_focus==='string'?saved.comparison.match_fragment_focus:'';benchmarkToken++;benchmarkKey='';benchmarkRows=(saved?.benchmarks?.rows||[]).filter(r=>r.benchmark&&validRow(r));benchmarkHidden=new Set(saved?.benchmarks?.hidden||[]);sequenceExporter.restore(saved?.exports);buildImporter.reset();fragmentBuilder.restore(saved?.fragment_assembly);gcView=saved?.comparison?.gc_view&&typeof saved.comparison.gc_view==='object'?saved.comparison.gc_view:{start:1,end:null};gcReference=typeof saved?.comparison?.gc_reference==='string'?saved.comparison.gc_reference:'';sectionState=saved?.sections&&typeof saved.sections==='object'?Object.fromEntries(Object.entries(saved.sections).filter(([,v])=>typeof v==='boolean')):{};sequenceSelection=saved?.structure_view?.selection||null;selectionAnchor=Number.isFinite(sequenceSelection?.start)?sequenceSelection.start:null;gcHidden=new Set(Array.isArray(saved?.comparison?.gc_hidden)?saved.comparison.gc_hidden:[]);$('gc-mode').value=saved?.comparison?.gc_mode==='groups'?'groups':'samples';$('heatmap').checked=saved?.comparison?.heatmap!==false;radarKeys=new Set(Array.isArray(saved?.comparison?.radar_keys)?saved.comparison.radar_keys:paperRadarKeys);radarRanges=restoreRadarRanges(saved?.comparison?.radar_ranges,saved?.comparison?.radar_range_version??1);radarHidden=new Set((Array.isArray(saved?.comparison?.radar_hidden)?saved.comparison.radar_hidden:[]).filter(kind=>['before','after','matched','benchmark'].includes(kind)));radarCandidate=saved?.comparison?.radar_candidate||'';$('radar-pair').innerHTML='';$('layout').value=saved?.structure_view?.layout==='arc'?'arc':'fold';$('arc-size').value=['150','300','600','all'].includes(saved?.structure_view?.arc_size)?saved.structure_view.arc_size:'150';arcRange=null;generation++;clearTimeout(timer);records=[];const draft=saved?.draft;presetSelection=typeof draft?.preset_id==='string'?draft.preset_id:'';$('preset-name').value=draft?.preset_name||'';renderPresetChoices();for(const id of fields){if($(id).type==='checkbox')$(id).checked=Boolean(draft?.fields?.[id]??(id==='match-fragments'?saved?.result?.parameters?.match_fragments:undefined)??defaults[id]);else $(id).value=draft?.fields?.[id]??defaults[id];}renderEnzymeInput();for(const record of (Array.isArray(draft?.records)?draft.records:[]).slice(0,32)){if(record&&typeof record.sequence==='string'){
    // Saved assembly-only matches used to exclude every plain sequence implicitly.
    const legacy=value('match-fragments')&&!record.assembly&&record.match_selected===undefined;
    add(legacy?{...record,match_selected:false}:record);
   }}if(!records.length)add();results=saved?.result&&Array.isArray(saved.result.rows)?saved.result:{rows:[],errors:[]};results.rows=results.rows.filter(validRow).slice(0,160);knownRows=new Set(results.rows.map(r=>r.id));selected=new Set((Array.isArray(saved?.selected)?saved.selected:results.rows.map(r=>r.id)).filter(id=>displayRows().some(r=>r.id===id)));for(const r of benchmarkRows)if(!benchmarkHidden.has(r.id))selected.add(r.id);focus=saved?.focus||results.rows[0]?.id;job=saved?.job_id||null;const savedRange=currentSequenceSelection();base=savedRange?Math.round((savedRange.fold_start+savedRange.fold_end)/2):Math.max(1,Math.min(activeRow()?.fold_sequence.length||1,Number(saved?.structure_view?.position)||1));viewbox=null;setBusy(false);for(const key of ['utr5','utr3'])syncUTR(key);renderRecords();renderResults();if(saved?.translation_cell){$('translation-cell').value=saved.translation_cell;renderResults();}switchTab(saved?.tab||'batch');applySections();win.requestAnimationFrame(refreshCompactGC);}
  function importAssemblies(items){const existing=new Set(records.map(r=>r.build_id).filter(Boolean)),incoming=items.filter(x=>!x.error&&(!x.id||!existing.has(x.id)));const active=records.filter(r=>r.sequence.trim());if(active.length+incoming.length>32)throw Error('Use up to 32 mRNA inputs per batch.');records=active;for(const input of incoming){let name=input.name,suffix=2;while(records.some(r=>r.name===name))name=input.name+' '+suffix++;add({name,sequence:input.sequence,assembly:input.assembly,kind:'nucleotide',build_id:input.id||null,build_cards:input.cards||[],assembled_length:input.assembled_sequence?.length||null,assembly_warnings:input.warnings||[]});}sectionState.inputs=true;applySections();renderRecords();save();return incoming.length;}
  const buildImporter=win.JunctionMRNAFragments.createBuildImport(win,doc,{request,getRecords:()=>records,onImport:importAssemblies,getReuse:(id,index)=>(reuseByRecord[id]||{})[index]||[],paused:reusePanelOpen});
  const fragmentBuilder=win.JunctionMRNAFragments.create(win,doc,{request,post,onChange:save,onAdd:input=>{try{importAssemblies([input]);$('assembly-summary').textContent+=' Added to mRNA build list.';}catch(e){showError(e.message);}}});
  const structureComparer=win.JunctionMRNAStructureCompare.create(win,doc,{renderStructurePlot,compactGC,gcLabels,drawGCHover,bindGC,gcWindowForBase,describePosition,gcRangeLabel,getRows:displayRows,getPrimary:activeRow,extent:stabilityExtent,ensureProfile,stabilityColor,contrastColor,sequenceRange,selectedPositions,onChange:save,onLayout:()=>win.requestAnimationFrame(()=>{drawStructure();refreshCompactGC();})});
  const sequenceExporter=win.JunctionMRNAExport.create(win,doc,{request,post,getResults:()=>results,getReferences:()=>benchmarkRows,download,csvCell,onChange:save});
  add();renderRecords();initialiseSections();
  return {open,snapshot,restore,refreshCompactGC};
 }
 return {parse,csvRows,csvCell,normalize,hamming,stabilityColor,infernoColor,contrastColor,radarFraction,radarAxisIndex,radarDefaults,restoreRadarRanges,radarScaleBounds,foldRange,gcWindowForBase,columnStats,zScore,zColor,matchedPairs,gcSeries,arcGeometry,gcDisplayRange,sequenceRange,selectedPositions,fitRadarRange,setup};
});
