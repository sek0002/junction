/* Imported GenBank features retain their disjoint segments and qualifiers. */
(function(root){
  'use strict';
  function segments(feature,length){
    const source=feature.segments?.length?feature.segments:[feature],result=[];
    for(const part of source){
      const start=+part.start,end=+part.end,strand=+(part.strand??feature.strand??0);
      if(!Number.isFinite(start)||!Number.isFinite(end)||start<0||start>=length||end<=start)continue;
      if(end>length&&feature.wraps_origin){result.push({start,end:length,strand},{start:0,end:end%length,strand});}
      else if(end<=length)result.push({start,end,strand});
    }
    return result.filter(part=>part.end>part.start);
  }
  function name(feature){return String(feature.label||feature.qualifiers?.gene?.[0]||feature.type||'Feature');}
  function location(feature,length){
    if(feature.raw_location)return feature.raw_location;
    return segments(feature,length).map(p=>(p.strand===-1?'complement(':'')+(p.start+1)+(p.end-p.start>1?'..'+p.end:'')+(p.strand===-1?')':'')).join(', ');
  }
  function size(feature,length){return segments(feature,length).reduce((n,p)=>n+p.end-p.start,0);}
  function contains(feature,position,length){return segments(feature,length).some(p=>position>=p.start&&position<p.end);}
  function anchor(feature,length){const parts=segments(feature,length).sort((a,b)=>(b.end-b.start)-(a.end-a.start));return parts.length?(parts[0].start+parts[0].end)/2:0;}
  function color(feature,fallback){
    const q=feature.qualifiers||{},value=[q.color,q[feature.strand===-1?'ApEinfo_revcolor':'ApEinfo_fwdcolor']].flat().find(v=>typeof v==='string'&&/^#[\da-f]{6}$/i.test(v));
    return value||fallback;
  }
  function qualifiers(feature,compact=false){
    return Object.entries(feature.qualifiers||{}).filter(([key])=>key!=='label'&&!/color|ApEinfo_graphic/i.test(key)).map(([key,values])=>{
      let text=(Array.isArray(values)?values:[values]).map(v=>v===true?'Yes':String(v)).join('; ');
      if(compact&&key==='translation')text=text.replace(/\s/g,'').length+' aa';
      else if(compact&&text.length>240)text=text.slice(0,237)+'…';
      return[key,text];
    });
  }
  function lanes(features,length){
    const occupied=[],indices=[];
    for(const feature of features){
      const parts=segments(feature,length);let lane=occupied.findIndex(items=>!items.some(a=>parts.some(b=>a.start<b.end&&b.start<a.end)));
      if(lane<0){lane=occupied.length;occupied.push([]);}occupied[lane].push(...parts);indices.push(lane);
    }
    return {indices,count:Math.max(1,occupied.length)};
  }
  // Display named annotations already supplied by the record. Plain labels are
  // recognised only on generic site features, never on genes or coding regions.
  const commonSiteNames=new Map([
    'BsaI','BsmBI','BbsI','HindIII','EcoRI','BamHI','XhoI','NotI','NheI','XbaI',
    'PstI','KpnI','SacI','SalI','SmaI','SpeI','NcoI','NdeI','EcoRV','BglII',
    'ApaI','ClaI','AgeI','MluI','SphI','XmaI','ScaI','StuI','DpnI','AvrII'
  ].map(name=>[name.toLowerCase(),name]));
  const catalog=new Map(commonSiteNames);
  function setCatalog(names){
    for(const name of names)catalog.set(name.toLowerCase(),name);
  }
  function siteName(feature){
    const type=String(feature.type||'').toLowerCase();
    if(!['restriction_site','restriction site','misc_feature','misc_binding','protein_bind'].includes(type))return null;
    const tag=feature.qualifiers?.enzyme;
    const explicit=feature.enzyme||(Array.isArray(tag)?tag[0]:tag);
    const bound=feature.qualifiers?.bound_moiety;
    const label=String(explicit||(Array.isArray(bound)?bound[0]:bound)||feature.label||'').trim().replace(/\s+(?:(?:recognition|restriction|cut) )?site$/i,'');
    const known=catalog.get(label.toLowerCase());
    if(!known&&!(explicit||type.startsWith('restriction')))return null;
    if(!/^[A-Za-z][A-Za-z0-9-]{1,29}$/.test(label)||['none','all'].includes(label.toLowerCase()))return null;
    return known||label;
  }
  function namedSite(feature,length){
    const enzyme=siteName(feature);
    if(!enzyme)return null;
    const parts=segments(feature,length);
    if(parts.length!==1)return null;
    return {...parts[0],enzyme,annotated:true};
  }
  function previewAnnotations(record){
    // A completed scan is authoritative. Preset and imported features must
    // not reintroduce enzymes excluded by the one-to-three-cut filter.
    if(record.restriction_map){
      const sites=[];
      for(const [enzyme,entry] of Object.entries(record.restriction_map.enzymes)){
        const cutCount=entry.cuts?.length;
        if(!cutCount||cutCount>3)continue;
        for(const position of entry.starts){
          const start=Math.abs(position)-1,end=start+entry.size;
          sites.push({enzyme,start,end,strand:position<0?-1:1,motif:entry.motif,cutCount,
            wraps_origin:end>record.sequence.length});
        }
      }
      return sites.sort((a,b)=>siteOrder(a.enzyme,b.enzyme)||a.start-b.start);
    }
    const sites=[...(record.restriction_sites||[])];
    const key=s=>s.enzyme.toLowerCase()+':'+s.start;
    const seen=new Set(sites.filter(s=>s?.enzyme).map(key));
    for(const feature of record.features||[]){
      const site=namedSite(feature,record.sequence.length);
      if(!site||seen.has(key(site)))continue;
      seen.add(key(site));
      sites.push(site);
    }
    return sites;
  }
  function siteOrder(a,b){
    const common=name=>Number(commonSiteNames.has(name.toLowerCase()));
    return common(b)-common(a)||a.localeCompare(b,'en',{numeric:true});
  }
  const api={setCatalog,siteName,namedSite,previewAnnotations,siteOrder,segments,name,location,size,contains,anchor,color,qualifiers,lanes};
  if(typeof module==='object'&&module.exports)module.exports=api;else root.PlasmidFeatures=api;
})(typeof globalThis==='object'?globalThis:this);
