"""Read-only comparison orchestration and bounded fragment occurrence matching."""
from collections import Counter, defaultdict
from difflib import SequenceMatcher
from hashlib import sha256
import re

from .exports import parse_sequence_file
from .restrictions import restriction_map

from .alignment import _align, _anchors, _rc, _summarize, compare_sequences, infer_database_candidates, rank_candidates
from .sequence_engine import digest_fragment, restriction_sites
from .comparison_metrics import annotate_percentages, adjusted_percentages
from .coding_analysis import annotate_coding, query_translation_report

MODES=('BsaI','BsmBI','BsmBI + BsaI')


def parse_comparison_file(text,filename):
    """Keep malformed records isolated without weakening the import parser."""
    text=text.lstrip('\ufeff').strip()
    genbank=bool(re.search(r'^LOCUS\s',text,re.M))
    blocks=([b for b in re.split(r'^//\s*$',text.replace('\r\n','\n'),flags=re.M) if b.strip()] if genbank else
        [b for b in re.split(r'(?m)(?=^>)',text) if b.strip()] if text.startswith('>') else [text])
    if len(blocks)>100:raise ValueError('A file may contain at most 100 sequence records.')
    records=[]
    for i,block in enumerate(blocks):
        locus=re.search(r'^LOCUS\s+(\S+)',block,re.M)
        name=locus.group(1) if locus else block.splitlines()[0].lstrip('>').strip() if block.startswith('>') else filename
        try:
            if not block.strip() or block.startswith('>') and not ''.join(block.splitlines()[1:]).strip():
                raise ValueError('The sequence is empty.')
            records.extend(parse_sequence_file(block,filename))
        except (ValueError,IndexError) as error:
            if len(blocks)==1:raise ValueError(str(error)) from error
            records.append({'name':name or 'Record '+str(i+1),'error':str(error)})
    return records


def _spans(start,length,total):
    start%=total
    return [[start,min(start+length,total)]]+([[0,start+length-total]] if start+length>total else [])


def fragment_matches(query,fragments,enzymes,circular=True,max_approximate=60):
    """Locate full inputs/payloads, then align a bounded anchor-guided shortlist.

    Shared and short matches are evidence of sequence presence, not unique source
    attribution. Approximate matching is heuristic and never proves absence.
    """
    total=len(query);extended=query+query if circular else query
    exact=[];approximate=[];indexes={};truncated=False
    for part in fragments:
        variants={}
        raw=part['sequence'].upper()
        if len(raw)>=8:variants[raw]={'representation':'Full input','enzymes':[]}
        for enzyme in enzymes:
            digest=digest_fragment(raw,enzyme)
            retained=digest.get('sequence','')
            if digest.get('valid') and len(retained)>=8:
                variant=variants.setdefault(retained,{'representation':'Digested payload','enzymes':[]})
                variant['enzymes'].append(enzyme)
        best=None
        for reference,meta in variants.items():
            for strand,oriented in (('+',reference),('-',_rc(reference))):
                if len(oriented)<=total:
                    positions=[];at=extended.find(oriented)
                    while at>=0 and at<total:
                        positions.append(at)
                        if len(positions)>=8:break
                        at=extended.find(oriented,at+1)
                    if positions:
                        hit={'id':part['id'],'name':part['name'],'plate_id':part.get('plate_id',''),'well':part.get('well',''),
                            **meta,'strand':strand,'reference_length':len(reference),'identity':1.,'coverage':1.,'exact':True,
                            'short_match':len(reference)<30,'query_spans':_spans(positions[0],len(reference),total),
                            'occurrences':[_spans(p,len(reference),total) for p in positions], 'occurrences_capped':len(positions)==8,
                            'changes':[],'status':'Exact'}
                        if best is None or hit['reference_length']>best['reference_length']:best=hit
                        continue
                if len(reference)<30:continue
                k=min(13,max(7,len(reference)//5))
                if k not in indexes:
                    index=defaultdict(list)
                    for i in range(len(extended)-k+1):
                        word=extended[i:i+k]
                        if len(index[word])<9:index[word].append(i)
                    indexes[k]=index
                votes=Counter();supported=0;sampled=0
                step=max(1,len(reference)//80)
                for i in range(0,len(oriented)-k+1,step):
                    sampled+=1;positions=indexes[k].get(oriented[i:i+k],[])
                    if not positions or len(positions)>8:continue
                    supported+=1
                    for pos in positions:
                        offset=(pos-i)%total if circular else pos-i
                        votes[round(offset/8)*8]+=1
                support=supported/max(1,sampled)
                if supported>=3 and support>=.25:
                    approximate.append((support,part,oriented,meta,strand,votes.most_common(2)))
        if best:exact.append(best)
    exact_ids={hit['id'] for hit in exact}
    approximate=[row for row in approximate if row[1]['id'] not in exact_ids]
    approximate.sort(key=lambda row:row[0],reverse=True)
    truncated=len(approximate)>max_approximate
    near={}
    for support,part,reference,meta,strand,offsets in approximate[:max_approximate]:
        for offset,_ in offsets:
            padding=16;start=offset-padding
            if circular:
                start%=total;window=(query+query+query)[start:start+min(total,len(reference)+padding*2)]
            else:
                start=max(0,start);window=query[start:start+len(reference)+padding*2]
            seeds=_anchors(reference,window)
            if not seeds and len(reference)*len(window)<=1000000:
                seeds=[(b.a,b.b,b.size) for b in SequenceMatcher(None,reference,window,autojunk=False).get_matching_blocks() if b.size]
            if not seeds:continue
            left=max(0,seeds[0][1]-seeds[0][0])
            last=seeds[-1];right=min(len(window),last[1]+len(reference)-last[0])
            observed=window[left:right]
            if not observed:continue
            ar,aq=_align(reference,observed)
            same=sum(a==b and a!='-' for a,b in zip(ar,aq));covered=sum(a!='-' and b!='-' for a,b in zip(ar,aq))
            identity=same/max(1,len(ar));coverage=covered/len(reference)
            adjusted=adjusted_percentages(ar,aq)
            if adjusted['adjusted_identity']<.65 or adjusted['adjusted_reference_coverage']<.6 or same<30:continue
            changes,_=_summarize(ar,aq,0,'+',len(observed))
            for change in changes:
                n=change['query_end']-change['query_start']
                position=start+left+change['query_start']
                point=position%total if circular else min(total,max(0,position))
                change['original_query_spans']=_spans(position,n,total) if n else [[point,point]]
            hit={'id':part['id'],'name':part['name'],'plate_id':part.get('plate_id',''),'well':part.get('well',''),
                **meta,'strand':strand,'reference_length':len(reference),'identity':identity,'coverage':coverage,'exact':not changes,
                'query_spans':_spans(start+left,len(observed),total),'occurrences':[], 'short_match':False,
                'changes':changes,'status':'Partial' if adjusted['adjusted_reference_coverage']<.95 else 'Near match'}
            annotate_percentages(hit,ar,aq)
            current=near.get(part['id'])
            if current is None or (hit['adjusted_identity'],hit['adjusted_reference_coverage'],len(reference))>(current['adjusted_identity'],current['adjusted_reference_coverage'],current['reference_length']):near[part['id']]=hit
    hits=exact+list(near.values());hits.sort(key=lambda hit:(hit['query_spans'][0][0],-hit['reference_length'],hit['name']))
    return {'matches':hits,'metadata':{'fragments_checked':len(fragments),'matched_fragments':len(hits),
        'approximate_variants_checked':min(len(approximate),max_approximate),'approximate_search_capped':truncated,
        'limitations':'Exact full-input/payload search plus bounded anchor-guided approximate matching. Short/shared matches do not establish unique fragment origin. Unreported fragments are not proven absent.'}}


def _minimal_rotation(sequence):
    """Lexicographically minimal circular origin in linear time (Booth)."""
    doubled=sequence+sequence;n=len(sequence);i,j,k=0,1,0
    while i<n and j<n and k<n:
        a,b=doubled[i+k],doubled[j+k]
        if a==b:k+=1;continue
        if a>b:
            i=i+k+1
            if i<=j:i=j+1
        else:
            j=j+k+1
            if j<=i:j=i+1
        k=0
    start=min(i,j)
    return doubled[start:start+n]


def _reference_key(candidate):
    sequence=candidate['sequence'].upper();circular=bool(candidate.get('circular',True))
    if circular:sequence=min(_minimal_rotation(sequence),_minimal_rotation(_rc(sequence)))
    return sha256(sequence.encode()).hexdigest(),circular


def _nested_path(candidate):
    """Use the annotated product, since separately prepared children aren't in parts."""
    features = candidate.get('features') or []
    if not any(f.get('source') == 'nested_fragment' for f in features):
        return None
    parts = sorted((f for f in features if f.get('source') in
                    ('retained_backbone', 'fragment', 'nested_fragment')), key=lambda f: f['start'])
    parents = {f['fragment_id']: f['label'] for f in parts if f['source'] == 'fragment'}
    return {
        'parts': [f['label'] for f in parts],
        'part_orientations': [f.get('strand', 1) for f in parts],
        'part_parents': [parents.get(f.get('parent_fragment_id')) for f in parts],
        'fragment_ids': [f['fragment_id'] for f in parts if f['source'] != 'retained_backbone'],
    }


def _nested_matches(alignment, features, inventory):
    """Score recorded parent and child intervals on the same alignment as the plasmid."""
    children = [f for f in features if f.get('source') == 'nested_fragment']
    parent_ids = {f['parent_fragment_id'] for f in children}
    parents = {f['fragment_id']: f for f in features
               if f.get('source') == 'fragment' and f.get('fragment_id') in parent_ids}
    ar, aq = alignment['aligned_reference'], alignment['aligned_query']
    columns = [i for i, base in enumerate(ar) if base != '-']
    query_pos = [0]
    for base in aq:
        query_pos.append(query_pos[-1] + (base != '-'))
    total = query_pos[-1]
    reverse = alignment['orientation'] == '-'
    hits = []
    for f in [*parents.values(), *children]:
        start, end = f['start'], f['end']
        if not 0 <= start < end <= len(columns):
            continue
        # Include internal insertions, without claiming gaps just outside the feature.
        left, right = columns[start], columns[end - 1] + 1
        ref, obs = ar[left:right], aq[left:right]
        offset = alignment['rotation'] + query_pos[left]
        size = query_pos[right] - query_pos[left]
        if reverse:
            ref, obs = _rc(ref), _rc(obs)
            offset = total - offset - size
        if alignment.get('circular'):
            offset %= total
        changes, _ = _summarize(ref, obs, offset, '+', total)
        for change in changes:
            pos = offset + change['query_start']
            length = change['query_end'] - change['query_start']
            if not length and not alignment.get('circular'):
                change['original_query_spans'] = [[pos, pos]]
        part = inventory.get(f['fragment_id'], f)
        parent = parents.get(f.get('parent_fragment_id'))
        label = 'Nested insert in ' + parent['label'] if parent else 'Parent with nested inserts'
        paired = sum(a != '-' and b != '-' for a, b in zip(ref, obs))
        hit = {
            'id': f['fragment_id'], 'name': f['label'], 'plate_id': part.get('plate_id', ''),
            'well': part.get('well', ''), 'representation': label, 'nested': True,
            'parent_fragment_id': f.get('parent_fragment_id'),
            'strand': '-' if reverse != (f.get('strand') == -1) else '+',
            'reference_length': end - start, 'reference_span': [start, end],
            'query_spans': _spans(offset, size, total) if size else [[offset, offset]],
            'identity': sum(a == b for a, b in zip(ref, obs)) / len(ref),
            'coverage': paired / (end - start), 'exact': not changes, 'short_match': end - start < 30,
            'changes': changes, 'status': 'Exact' if not changes else 'Deleted' if not size else 'Differences',
        }
        hits.append(annotate_percentages(hit, ref, obs))
    return hits


def compare_record(record,fragments,references,enzyme='auto',infer=True):
    query=record['sequence'];modes=MODES if enzyme=='auto' else (enzyme,)
    candidates=[dict(item) for item in references];metadata={};inferred=[]
    if infer:
        # Worksheet snapshots are comparison targets only, not library backbones.
        backbones = [item for item in references if item.get('source') != 'Assembly worksheet']
        for mode in modes:
            generated=infer_database_candidates(query,fragments,enzyme=mode,max_candidates=64,max_parts=20,backbones=backbones)
            metadata[mode]=generated['metadata']
            inferred.extend(dict(p,assembly_enzymes=[mode],source='inferred from plate fragments') for p in generated['candidates'])
        candidates.extend(inferred)
    combined={}
    nested_references={}
    for candidate in candidates:
        key=_reference_key(candidate)
        nested_path = _nested_path(candidate)
        if nested_path:
            nested_references.setdefault(key, candidate)
            candidate = candidate | nested_path
        paths=[]
        if candidate.get('parts'):
            paths=[{field:candidate[field] for field in ('name','source','parts','fragment_ids','part_orientations','part_parents','backbone_id','slot_id','assembly_enzymes') if field in candidate}]
        if key not in combined:
            combined[key]=dict(candidate,aliases=[{'name':candidate['name'],'source':candidate['source']}],assembly_enzymes=list(candidate.get('assembly_enzymes',[])),assembly_paths=paths)
        else:
            match=combined[key];match['aliases'].append({'name':candidate['name'],'source':candidate['source']})
            match['assembly_enzymes']=list(dict.fromkeys(match['assembly_enzymes']+candidate.get('assembly_enzymes',[])))
            match['assembly_paths'].extend(paths)
            if not match.get('parts') and candidate.get('parts'):match['parts']=candidate['parts']
    ranked=rank_candidates(query,combined.values(),limit=5) if combined else []
    inventory = {part['id']: part for part in fragments} if nested_references else {}
    for match in ranked:
        nested = nested_references.get(_reference_key(match)) if nested_references else None
        if nested:
            # Identical circular aliases need not share an origin or a strand.
            alignment = match
            if nested['sequence'] != match['sequence']:
                alignment = compare_sequences(nested['sequence'], query, circular=match['circular'])
                alignment['circular'] = match['circular']
            match['nested_matches'] = _nested_matches(alignment, nested['features'], inventory)
        annotate_coding(match,record.get('features'))
    # A high-identity circular reference can establish circular context for FASTA.
    circular=bool(record.get('circular') or ranked and ranked[0].get('circular') and ranked[0]['adjusted_identity']>=.95)
    fragments_result=fragment_matches(query,fragments,modes,circular=circular)
    if ranked and ranked[0].get('nested_matches') and ranked[0]['adjusted_identity'] >= .95:
        # Count the assembled interval once, even when a library payload also matched.
        nested_hits = [hit for hit in ranked[0]['nested_matches'] if hit['coverage'] > 0]
        ids = {hit['id'] for hit in nested_hits}
        library = fragments_result['matches']
        fragments_result['metadata']['replaced_matches'] = [hit for hit in library if hit['id'] in ids]
        hits = [hit for hit in library if hit['id'] not in ids] + nested_hits
        hits.sort(key=lambda hit: (hit['query_spans'][0][0], -hit['reference_length'], hit['name']))
        fragments_result['matches'] = hits
        fragments_result['metadata']['matched_fragments'] = len(hits)
    counts=Counter(site['enzyme'] for site in restriction_sites(query,circular=circular) if site['enzyme'] in ('BsaI','BsmBI'))
    compatible=ranked[0].get('assembly_enzymes',[]) if ranked and ranked[0]['adjusted_identity']>=.95 else []
    return {'query_restriction_map':restriction_map(query, circular),
        'query_name':record['name'],'query_length':len(query),'query_sequence':query,'query_features':record.get('features',[]),
        'query_coding_analysis':query_translation_report(query,record.get('features'),circular) if not ranked else None,'query_circular':circular,'matches':ranked,
        'candidate_count':len(combined),'inferred_count':len(inferred),'search':{'modes':metadata,'routes_explored':sum(v.get('routes_explored',0) for v in metadata.values()),'complete_search':all(v['complete_search'] for v in metadata.values()) if metadata else None},
        'enzyme_detection':{'mode':enzyme,'tested':list(modes),'site_counts':dict(counts),'compatible_assembly_modes':compatible,
            'resolved_enzyme':compatible[0] if len(compatible)==1 else None,
            'basis':'Auto tests all assembly modes. Retained recognition sites alone do not identify the assembly enzyme.'},
        'fragment_matches':fragments_result['matches'],'fragment_search':fragments_result['metadata'],
        'source_counts':dict(Counter(p['source'] for p in references)),
        'note':'Closest alignments within saved plasmids, saved Assembly worksheets in this workbench, valid build-list/recipe assemblies, and a bounded search of oriented fragments and retained backbone cassettes. Fragment matches can overlap and do not establish a unique assembly.'}
