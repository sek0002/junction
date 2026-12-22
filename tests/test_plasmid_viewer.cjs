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
  node('sequence-start').value='121';node('feature-detail').textContent='Draft selection';node('viewer-name-status').textContent='Updated';
  let resolve;const pending=new Promise(r=>resolve=r);const renders=[];
  const state={result,mapMode:'linear',selectedFeature:{start:120},parts:[]};
  const context={window:{},state,$:node,document:{activeElement:node('view-button'),querySelector:()=>panel},assemblyCheckTimer:null,checkCounter:0,viewerRenameTimer:null,
    clearTimeout(){},setTimeout(){},checkAssembly(){},hideMapTooltip(){},api:()=>pending,renderResult:()=>{
      renders.push(state.result);
    }};
  vm.createContext(context);vm.runInContext(viewer,context);
  return {...context,node,panel,resolve,renders,context};
}
test('saved viewer restores draft, selection, sequence position and DOM on return',async()=>{
  const f=fixture(),original=f.state.result;const opening=f.viewPlasmid(7);
  f.resolve({id:7,name:'Saved',sequence:'GGCC',circular:true});await opening;
  assert.equal(f.state.result.name,'Saved');assert.equal(f.panel.parentNode.id,'plasmid-view-host');
  f.node('sequence-start').value=1;f.node('plasmid-view-dialog').open=false;f.restorePlasmidViewer();
  assert.equal(f.state.result,original);assert.equal(f.state.mapMode,'linear');assert.equal(f.state.selectedFeature.start,120);
  assert.equal(f.node('sequence-start').value,'121');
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

const picker=require('../app/static/enzyme-picker.js');
const features=require('../app/static/plasmid-features.js');
test('search and cut filters keep the draft across queries and leave saved markers unchanged',()=>{
  const catalog=['BamHI','BsaI','BsmBI','EcoRI','HindIII'];
  picker.init({restriction_catalog:catalog,restriction_selection:['BsaI','BsmBI','HindIII']});
  const sites=['EcoRI','BsaI','EcoRI','BsmBI','BamHI','BamHI','BamHI'].map(enzyme=>Object.freeze({enzyme}));
  const counts=picker.countsFor(sites),draft=new Set(['BamHI','EcoRI','HindIII']);
  assert.deepEqual(picker.matches('  Bs ','all',counts,draft),['BsaI','BsmBI']);
  assert.deepEqual(picker.matches('hINd','all',counts,draft),['HindIII']);
  assert.deepEqual(picker.matches('hINd','detected',counts,draft),[]);
  assert.deepEqual(picker.matches('xyz','selected',counts,draft),[]);
  assert.deepEqual(picker.matches('','selected',counts,draft),[...draft]);
  assert.deepEqual(picker.matches('','1',counts,draft),['BsaI','BsmBI']);
  assert.deepEqual(picker.matches('','2',counts,draft),['EcoRI']);
  assert.deepEqual(picker.matches('','3',counts,draft),['BamHI']);
  assert.deepEqual(picker.visibleSites(sites).map(s=>s.index),[1,3]);
});
test('no fallback or truncation when the saved selection is empty, absent or large',()=>{
  const sites=Array.from({length:80},(_,i)=>({enzyme:'E'+i}));
  for(const names of [[],['Absent']]){
    picker.init({restriction_selection:names});
    assert.deepEqual(picker.visibleSites(sites),[]);
  }
  picker.init({restriction_selection:sites.map(s=>s.enzyme)});
  assert.equal(picker.visibleSites(sites).length,80);
  assert.deepEqual(picker.visibleSites(Array(4).fill(sites[0])),[]);
});
test('existing named annotations supplement the picker without duplicating sites or matching genes',()=>{

  const record={sequence:' '.repeat(120),restriction_sites:[{enzyme:'BsaI',start:5,end:10}],
    features:[{type:'misc_feature',label:'BsaI',start:5,end:10},
      {type:'misc_feature',label:'EcoRI site',start:40,end:43},
      {type:'restriction_site',label:'ecoRI',start:80,end:84},
      {type:'CDS',label:'BamHI',start:50,end:70},
      {type:'misc_feature',label:'Other',start:20,end:25}]};
  const annotations=features.previewAnnotations(record);
  assert.deepEqual(Array.from(annotations,s=>s.enzyme),['BsaI','EcoRI','EcoRI']);
  assert.equal(record.restriction_sites.length,1);
  assert.equal(features.siteName(record.features[3]),null);
  features.setCatalog(['AarI']);
  assert.equal(features.siteName({type:'misc_binding',qualifiers:{bound_moiety:['AarI']}}),'AarI');
});

test('reopening before the queued close event keeps the original draft',async()=>{
  const f=fixture(),draft=f.state.result;
  const open=name=>f.context.window.JunctionSequenceViewer.open({name,sequence:'AAAA',circular:false});
  await open('First');
  f.node('plasmid-view-dialog').open=false;
  await open('Second');
  assert.equal(f.state.result.name,'Second');
  f.node('plasmid-view-dialog').open=false;
  f.restorePlasmidViewer();
  assert.equal(f.state.result,draft);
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
  const sites=features.previewAnnotations(record);
  assert.equal(sites.length,7);
  const counts=picker.countsFor(sites);
  assert.equal(counts.get('BcgI'),2);
  assert.equal(counts.get('EcoRI'),3);
  picker.init({restriction_selection:['BsaI','BcgI']});
  const [reverse,wrapped,dual]=picker.visibleSites(sites);
  assert.equal(reverse.strand,-1);
  assert.equal(reverse.start,4);
  assert.equal(wrapped.wraps_origin,true);
  assert.equal(wrapped.end,103);
  assert.equal(dual.siteCount,1);
  assert.equal(dual.cutCount,2);
});
