const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('app/static/app.js','utf8');
const viewer=source.slice(source.indexOf('let plasmidViewerSession='),source.indexOf('function renderPlasmidLibraries()'));
function fixture(result={name:'Draft',sequence:'ACGT',circular:false}){
  const nodes=new Map();
  const node=id=>{if(!nodes.has(id))nodes.set(id,{id,value:'',textContent:'',open:false,isConnected:true,
    classList:{items:new Set(),contains(x){return this.items.has(x);},add(x){this.items.add(x);},remove(x){this.items.delete(x);},toggle(x,on){on?this.add(x):this.remove(x);}},
    append(child){child.parentNode=this;},insertBefore(child){child.parentNode=this;},focus(){},showModal(){this.open=true;}});return nodes.get(id);};
  const panel=node('panel'),tooltip=node('map-tooltip');panel.parentNode=node('results');panel.nextSibling=null;tooltip.parentNode=node('body');tooltip.nextSibling=null;
  node('sequence-start').value='121';node('map-site-filter').value='Delta';node('map-cutter-filter').value='2';node('feature-detail').textContent='Draft selection';node('viewer-name-status').textContent='Updated';
  let resolve;const pending=new Promise(r=>resolve=r);const renders=[];
  const state={result,mapMode:'linear',selectedFeature:{start:120},parts:[]};
  const context={window:{},state,$:node,document:{activeElement:node('view-button'),querySelector:()=>panel},assemblyCheckTimer:null,checkCounter:0,viewerRenameTimer:null,
    clearTimeout(){},setTimeout(){},checkAssembly(){},hideMapTooltip(){},api:()=>pending,renderResult:filters=>{
      node('map-site-filter').value=filters.enzyme||'all';
      node('map-cutter-filter').value=filters.cuts||'all';
      renders.push(state.result);
    }};
  vm.createContext(context);vm.runInContext(viewer,context);
  return {...context,node,panel,resolve,renders,context};
}
test('saved viewer restores draft, selection, sequence position and DOM on return',async()=>{
  const f=fixture(),original=f.state.result;const opening=f.viewPlasmid(7);
  f.resolve({id:7,name:'Saved',sequence:'GGCC',circular:true});await opening;
  assert.equal(f.state.result.name,'Saved');assert.equal(f.panel.parentNode.id,'plasmid-view-host');
  assert.equal(f.node('map-site-filter').value,'all');assert.equal(f.node('map-cutter-filter').value,'all');
  f.node('sequence-start').value=1;f.node('map-site-filter').value='none';f.node('plasmid-view-dialog').open=false;f.restorePlasmidViewer();
  assert.equal(f.state.result,original);assert.equal(f.state.mapMode,'linear');assert.equal(f.state.selectedFeature.start,120);
  assert.equal(f.node('sequence-start').value,'121');assert.equal(f.node('map-site-filter').value,'Delta');
  assert.equal(f.node('map-cutter-filter').value,'2');
  assert.equal(f.panel.parentNode.id,'results');assert.equal(f.node('map-tooltip').parentNode.id,'body');
});
test('outside close while loading ignores the late response',async()=>{
  const f=fixture(),original=f.state.result;const opening=f.viewPlasmid(7);
  f.node('plasmid-view-dialog').open=false;f.restorePlasmidViewer();const count=f.renders.length;
  f.resolve({id:7,name:'Late',sequence:'ACGT',circular:true});await opening;
  assert.equal(f.state.result,original);assert.equal(f.renders.length,count);assert.equal(f.panel.parentNode.id,'results');
});
test('opening and closing from an empty builder keeps its result hidden',async()=>{
  const f=fixture(null);f.node('results').classList.add('hidden');const opening=f.viewPlasmid(7);
  f.resolve({id:7,name:'Saved',sequence:'ACGT',circular:true});await opening;
  f.node('plasmid-view-dialog').open=false;f.restorePlasmidViewer();
  assert.equal(f.state.result,null);assert.ok(f.node('results').classList.contains('hidden'));
});

test('Design previews reuse the map read-only and restore the original assembly without saving a plasmid',async()=>{
  const f=fixture(),original=f.state.result;
  const record={name:'Insert · RC',sequence:'AACCGGTT',length:8,circular:false,viewSummary:'Insert · 8 nt · Context · 5′ TTTG / 3′ ACCT',features:[{start:0,end:4,label:'Constant'}]};
  await f.context.window.JunctionSequenceViewer.open(record);
  assert.equal(f.state.result.name,record.name);assert.equal(f.state.result.viewerReadOnly,true);assert.equal(f.state.result.viewerPlasmidId,null);
  assert.equal(f.node('plasmid-view-context').textContent,record.viewSummary);assert.equal(f.node('plasmid-view-download').hidden,true);
  assert.equal(f.panel.parentNode.id,'plasmid-view-host');
  f.node('plasmid-view-dialog').open=false;f.restorePlasmidViewer();assert.equal(f.state.result,original);
  const opening=f.context.window.JunctionSequenceViewer.openPlasmid(7);
  f.resolve({id:7,name:'Saved',sequence:'GGCC',circular:true});await opening;
  assert.equal(f.node('plasmid-view-download').hidden,false);assert.equal(f.state.result.viewerReadOnly,false);
  assert.equal(f.node('plasmid-view-context').textContent,'');
});

function pickerFixture(names,initial,record,onSelect){
  const select=()=>({replaceChildren(...options){this.options=options;},change(value){this.value=value;this.onchange();}});
  const cutters=select(),picker=select();
  const Option=class{constructor(text,value){this.text=text;this.value=value;}};
  const context=vm.createContext({Option,PlasmidFeatures:require('../app/static/plasmid-features.js')});
  vm.runInContext(source.slice(source.indexOf('function createSitePicker('),source.indexOf('let mapSites=')),context);
  const rows=names.map(enzyme=>Object.freeze({enzyme}));
  const selected=context.createSitePicker(record?context.PlasmidFeatures.previewAnnotations(record):rows,cutters,picker,()=>{},initial,onSelect);
  return {cutters,picker,selected,annotations:context.PlasmidFeatures.previewAnnotations,values:()=>picker.options.map(o=>o.value),indices:()=>Array.from(selected(),s=>s.index)};
}
test('preview picker lists detected names, exact counts and original marker indices',()=>{
  const f=pickerFixture(['Zulu','Beta','Alpha','Zulu','Beta','Zulu','Delta']);
  assert.deepEqual(f.values(),['all','Alpha','Beta','Delta','Zulu','none']);
  assert.equal(f.picker.options[1].text,'Alpha · 1 site');
  assert.equal(f.picker.options[2].text,'Beta · 2 sites');
  f.cutters.change('1');
  assert.deepEqual(f.values(),['all','Alpha','Delta','none']);
  assert.deepEqual(f.indices(),[2,6]);
  f.picker.change('Delta');
  assert.deepEqual(f.indices(),[6]);
  f.cutters.change('2');
  assert.deepEqual(f.values(),['all','Beta','none']);
  assert.deepEqual(f.indices(),[1,4]);
  f.cutters.change('all');
  assert.equal(f.indices().length,7);
  f.picker.change('none');
  assert.deepEqual(f.indices(),[]);
});
test('combined option requires both names to be visible, and empty records have no choices',()=>{
  const pair='BsmBI + BsaI';
  const f=pickerFixture(['BsmBI','BsaI','BsaI','Other'],{enzyme:pair});
  assert.deepEqual(f.indices(),[0,1,2]);
  f.cutters.change('1');
  assert.deepEqual(f.values(),['all','BsmBI','Other','none']);
  const g=pickerFixture(['Other'],{cuts:'2',enzyme:pair});
  assert.equal(g.cutters.value,'all');
  assert.equal(g.cutters.options[2].disabled,true);
  assert.deepEqual(g.indices(),[0]);
  const empty=pickerFixture([]);
  assert.ok(empty.picker.disabled&&empty.cutters.disabled);
  assert.equal(empty.picker.options[0].text,'No sites detected');
  assert.deepEqual(empty.indices(),[]);
});
test('existing named annotations supplement the picker without duplicating sites or matching genes',()=>{
  const f=pickerFixture([]);
  const record={sequence:' '.repeat(120),restriction_sites:[{enzyme:'BsaI',start:5,end:10}],
    features:[{type:'misc_feature',label:'BsaI',start:5,end:10},
      {type:'misc_feature',label:'EcoRI site',start:40,end:43},
      {type:'restriction_site',label:'ecoRI',start:80,end:84},
      {type:'CDS',label:'BamHI',start:50,end:70},
      {type:'misc_feature',label:'Other',start:20,end:25}]};
  const annotations=f.annotations(record);
  assert.deepEqual(Array.from(annotations,s=>s.enzyme),['BsaI','EcoRI','EcoRI']);
  assert.equal(record.restriction_sites.length,1);
  const g=pickerFixture(Array.from(annotations,s=>s.enzyme));
  g.cutters.change('2');
  assert.deepEqual(g.values(),['all','EcoRI','none']);
});

test('reopening before the queued close event keeps the original draft and filters',async()=>{
  const f=fixture(),draft=f.state.result;
  const open=name=>f.context.window.JunctionSequenceViewer.open({name,sequence:'AAAA',circular:false});
  await open('First');
  f.node('plasmid-view-dialog').open=false;
  await open('Second');
  assert.equal(f.state.result.name,'Second');
  f.node('plasmid-view-dialog').open=false;
  f.restorePlasmidViewer();
  assert.equal(f.state.result,draft);
  assert.equal(f.node('map-site-filter').value,'Delta');
  assert.equal(f.node('map-cutter-filter').value,'2');
});

test('Biopython maps filter by cuts independently of site count and ignore excluded annotations',()=>{
  const record={sequence:'A'.repeat(100),restriction_sites:[{enzyme:'Excluded',start:0}],restriction_map:{enzymes:{
    BsaI:{motif:'GGTCTC',size:6,starts:[-5,98],cuts:[8,92]},
    BcgI:{motif:'CGANNNNNNTGC',size:12,starts:[30],cuts:[20,54]},
    EcoRI:{motif:'GAATTC',size:6,starts:[5,12,80],cuts:[6,13,81]},
    BamHI:{motif:'GGATCC',size:6,starts:[32],cuts:[33]},
    Unknown:{motif:'A',size:1,starts:[1],cuts:null},
    Frequent:{motif:'A',size:1,starts:[1,2,3,4],cuts:[1,2,3,4]}
  }}};
  const f=pickerFixture([],{},record);
  assert.equal(f.selected().length,7);
  f.cutters.change('1');
  assert.deepEqual(f.values(),['all','BamHI','none']);
  f.cutters.change('2');
  assert.deepEqual(f.values(),['all','BsaI','BcgI','none']);
  f.picker.change('BsaI');
  const [reverse,wrapped]=f.selected();
  assert.equal(reverse.strand,-1);
  assert.equal(reverse.start,4);
  assert.equal(wrapped.wraps_origin,true);
  assert.equal(wrapped.end,103);
  f.cutters.change('3');
  assert.deepEqual(f.values(),['all','EcoRI','none']);
  assert.equal(f.selected()[0].cutCount,3);
});

test('only deliberate picker changes replace the saved user choice',()=>{
  const saved={cuts:'2',enzyme:'BsmBI'},writes=[];
  const select=(cuts,enzyme)=>writes.push({cuts,enzyme});
  const absent=pickerFixture(['EcoRI'],saved,null,select);
  assert.equal(absent.picker.value,'all');
  const restored=pickerFixture(['BsmBI','BsmBI','EcoRI'],saved,null,select);
  assert.equal(restored.cutters.value,'2');
  assert.equal(restored.picker.value,'BsmBI');
  assert.deepEqual(writes,[]);
  restored.cutters.change('1');
  restored.picker.change('EcoRI');
  assert.deepEqual(writes,[{cuts:'1',enzyme:'all'},{cuts:'1',enzyme:'EcoRI'}]);
});
