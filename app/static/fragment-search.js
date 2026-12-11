/* Query strand is independent of the orientation selected for assembly. */
(function(root,factory){const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.FragmentSearch=api;})(typeof globalThis==='object'?globalThis:this,function(){
  'use strict';
  const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function badge(fragment){
    const stock=stockBadge(fragment);const match=fragment.search_match;if(!match||!['overhang','sequence'].includes(match.kind))return stock;
    const rc=!!match.reverse_complement,label=(match.kind==='overhang'?'Overhang':'DNA')+(rc?' · RC':'');
    const location=match.kind==='overhang'?(match.side==='left'?'5′':'3′')+' overhang '+(match.matched_sequence||''):(match.source==='construct_sequence'?'Construct DNA':'Fragment DNA')+' at bases '+(match.start+1)+'–'+match.end;
    const title='Query matches '+(rc?'the reverse complement of ':'')+location+'. Assembly orientation remains automatic.';
    return stock+`<span class="fragment-search-match" title="${esc(title)}">${esc(label)}</span>`;
  }
  function location(fragment,plateLabel=value=>value){return [fragment.location,[plateLabel(fragment.plate_id||''),fragment.well].filter(Boolean).join(' / ')].filter(Boolean).join(' · ')||'Location not set';}
  function stockBadge(fragment){const source=fragment.custom_metadata?.linked_fragment_name;if(!source&&!fragment.custom_metadata?.linked_fragment_id)return '';return `<span class="fragment-search-match linked-stock-flag" title="${esc('Shares DNA with '+(source||'linked fragment')+'; independent stock and volume.')}">Linked stock</span>`;}
  // Words duplicated from mrna-reuse.js: this file loads on every page, that one only in the mRNA template.
  const SPECIES={'homo-sapiens':'Human','mus-musculus':'Mouse'},METHODS={cai:'MaxCAI',tai:'MaxtAI'};
  function familyBadge(fragment){
    const count=Number(fragment.optimised_versions)||0,origin=fragment.optimised_from;let label,title;
    if(origin){
      const setting=(SPECIES[origin.organism]||origin.organism||'Unknown species')+' · '+(METHODS[origin.objective]||origin.objective||'Unknown method');
      label='Optimised'+(origin.name?' from '+origin.name:'');
      title=origin.name?'Already optimised version of '+origin.name+' ('+setting+').':'Already optimised version of a fragment that is no longer in the library ('+setting+').';
    }else if(count>0){
      label=count+' optimised version'+(count===1?'':'s');
      title='Already optimised version'+(count===1?'':'s')+' of this fragment exist in the library; reuse one instead of ordering this again.';
    }else return '';
    return `<span class="fragment-search-match optimised-family-flag" title="${esc(title)}">${esc(label)}</span>`;
  }
  return {badge,location,stockBadge,familyBadge};
});
