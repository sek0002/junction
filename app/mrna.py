"""Private mRNA batch jobs; scientific code runs in an isolated local runtime."""
from __future__ import annotations
import csv
import io
import json
import os
import subprocess
import signal
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, HTTPException
from fastapi.responses import JSONResponse, Response
from pydantic import AliasChoices, BaseModel, Field, model_validator, field_validator
from . import database as store
from .auth import user_id
from .mrna_restrictions import canonical_names, recognition_hits, supported_names
from .mrna_fragments import InvalidAssembly, fragment_ends, prepare_assembly, project_fragments
# merged_regions only; this module's optimiser imports are all function-local.
from .mrna_matching import merged_regions
from .mrna_promotion import default_name, promote
from .mrna_history import (
    BLOCK_NO_CODONS, match, settings_differences, stored_donors, substitution_block, translate)

# Why a reuse cannot be substituted when it overlaps more than one assembly chip.
BLOCK_SEVERAL_CHIPS = 'This region spans more than one donor fragment.'
# Why a protein input is offered no substitution at all. Its coordinates count
# nucleotides and it has none, so every action that would write DNA or a
# nucleotide range into it is refused here rather than part way through.
BLOCK_PROTEIN_INPUT = ('An optimised version is DNA; paste this input as a coding '
                       'sequence to use one.')

ROOT = Path(__file__).resolve().parents[1]
router = APIRouter(prefix='/api/mrna', tags=['mRNA'])
_POOL = ThreadPoolExecutor(max_workers=2, thread_name_prefix='mrna')
_LOCK = threading.RLock()
_PROCESSES: dict[str, subprocess.Popen] = {}
_CANCELLED: set[str] = set()
_INITIALIZED: set[str] = set()


def runtime_config():
    path = Path(os.environ.get('JUNCTION_MRNA_CONFIG', ROOT/'.tools/mrna-config.json'))
    try: config = json.loads(path.read_text())
    except (OSError, ValueError): config = {}
    config['source'] = os.environ.get('JUNCTION_MRNARCHITECT_SOURCE', config.get('source', str(ROOT/'vendor/mRNArchitect')))
    config['python'] = os.environ.get('JUNCTION_MRNA_PYTHON', config.get('python', str(ROOT/'.tools/mrna-runtime/bin/python')))
    config['degscore'] = os.environ.get('JUNCTION_DEGSCORE_PATH', config.get('degscore', str(ROOT/'.tools/DegScore')))
    config['ribonn_command'] = os.environ.get('JUNCTION_RIBONN_COMMAND', config.get('ribonn_command', ''))
    config['csc'] = str(ROOT/'app/data/mrna/csc_wu2019.csv')
    return config


def initialize():
    key = str(store.db_path())
    with _LOCK:
        if key in _INITIALIZED: return
        with store.connection() as db:
            db.execute("""CREATE TABLE IF NOT EXISTS mrna_jobs (
                id TEXT PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL,
                status TEXT NOT NULL, request TEXT NOT NULL, result TEXT NOT NULL,
                completed INTEGER NOT NULL DEFAULT 0, total INTEGER NOT NULL,
                error TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP)""")
            db.execute("UPDATE mrna_jobs SET status='interrupted',error='The server restarted. Run this batch again.' WHERE status IN ('queued','running')")
        _INITIALIZED.add(key)


class Parameters(BaseModel):
    organism: Literal['homo-sapiens', 'mus-musculus'] = 'homo-sapiens'
    objective: Literal['cai', 'tai'] = 'cai'
    gc_global_min: float = Field(.4, ge=0, le=1)
    gc_global_max: float = Field(.7, ge=0, le=1)
    gc_window_min: float = Field(.3, ge=0, le=1)
    gc_window_max: float = Field(.7, ge=0, le=1)
    gc_window_size: int = Field(40, ge=6, le=500)
    avoid_repeat_length: int | None = Field(10, ge=4, le=100)
    avoid_poly_a: int | None = Field(9, ge=3, le=100)
    avoid_poly_t: int | None = Field(9, ge=3, le=100)
    avoid_poly_c: int | None = Field(6, ge=3, le=100)
    avoid_poly_g: int | None = Field(6, ge=3, le=100)
    hairpin_stem_size: int | None = Field(None, ge=3, le=100)
    hairpin_window: int | None = Field(None, ge=10, le=500)
    enable_uridine_depletion: bool = False
    avoid_ribosome_slip: bool = False
    avoid_manufacture_restriction_sites: bool = False
    avoid_micro_rna_seed_sites: bool = False
    avoid_restriction_sites: list[str] = Field(default_factory=list, max_length=30)
    avoid_sequences: list[str] = Field(default_factory=list, max_length=30)

    @field_validator('avoid_restriction_sites')
    @classmethod
    def restriction_names(cls, names):
        names = [name.strip() for name in names]
        if any(not name.isalnum() or len(name)>30 for name in names):
            raise ValueError('Use restriction enzyme names such as BsaI.')
        try:
            return canonical_names(names)
        except ModuleNotFoundError as error:
            # Minimal web installations defer catalogue validation to the scientific worker.
            if error.name != 'Bio':
                raise
            return names

    @model_validator(mode='after')
    def ordered(self):
        if self.gc_global_min > self.gc_global_max or self.gc_window_min > self.gc_window_max:
            raise ValueError('Minimum GC must not exceed maximum GC.')
        if bool(self.hairpin_stem_size) != bool(self.hairpin_window):
            raise ValueError('Set both hairpin stem size and window, or leave both empty.')
        for motif in self.avoid_sequences:
            if not motif or len(motif)>300 or set(motif.upper())-set('ACGTURYSWKMBDHVN'):
                raise ValueError('Avoid sequences must use IUPAC nucleotide notation.')
        if self.objective == 'tai' and self.organism != 'homo-sapiens':
            raise ValueError('This BASE version optimises tAI with human weights. Use CAI for mouse.')
        return self


class PlateSource(BaseModel):
    sequence: str = Field(min_length=1, max_length=40000, pattern=r'^[ACGT]+$')
    plate_id: str
    well: str


def plate_source(fragment):
    return {key: fragment[key] for key in ('sequence', 'plate_id', 'well')}


class DesignFragment(BaseModel):
    """A private donor snapshot with no inventory identity."""
    name: str = Field(min_length=1, max_length=1000)
    sequence: str = Field(min_length=1, max_length=40000)

    @field_validator('sequence')
    @classmethod
    def dna(cls, value):
        value=''.join(value.split()).upper()
        if set(value)-set('ACGT'):raise ValueError('Donor DNA must contain only A, C, G and T.')
        return value


class AssemblyFragment(DesignFragment):
    plate_source: PlateSource | None = None
    id: int | None = None


class FragmentAssembly(BaseModel):
    fragments: list[AssemblyFragment] = Field(min_length=1, max_length=32)
    enzyme: Literal['BsaI','BsmBI','BsmBI + BsaI'] = 'BsaI'
    frame: Literal['auto',1,2,3,-1,-2,-3] = 'auto'
    cds_start: int | None = Field(None, ge=1)
    cds_end: int | None = Field(None, ge=1)
    left_overhang: str | None = Field(None,pattern='^[ACGT]{4}$')
    right_overhang: str | None = Field(None,pattern='^[ACGT]{4}$')
    fixed_regions: list[tuple[int,int]] = Field(default_factory=list,max_length=128)


@router.get('/build-list')
def importable_build_list():
    """Snapshot complete donor assemblies from the caller's active Build list."""
    owner=user_id()
    from .main import AssemblyRequest, build
    from .sequence_engine import reverse_complement
    with store.connection() as db:
        saved=db.execute('SELECT id,request FROM build_list WHERE user_id=? AND removed_at IS NULL ORDER BY id',(owner,)).fetchall()
    items=[];sources={fragment['id']:fragment for fragment in store.fragments()}
    for row in saved:
        raw=json.loads(row['request']);item={'id':row['id'],'name':raw.get('name','Assembly'),'enzyme':raw.get('enzyme','BsaI')}
        try:
            request=AssemblyRequest.model_validate(raw)
            result,_=build(request)
            if request.nested_assemblies and any(not n.get('applied') or n.get('errors') for n in result.get('nested_assemblies',[])):
                raise ValueError('Resolve the nested assembly errors in the Assembly Build list before importing.')
            edges=[edge for edge in result['fragments'] if not edge['is_backbone'] and edge['id']!=request.starter_fragment_id]
            if not edges:raise ValueError('This build has no donor fragments after excluding the backbone.')
            fragments=[]
            for edge in edges:
                source=sources.get(edge['id'])
                if not source:raise ValueError('A source donor is unavailable.')
                sequence=edge['input_sequence']
                if edge.get('orientation',1)<0:sequence=reverse_complement(sequence)
                physical=source.get('construct_sequence')
                if physical:
                    if physical.count(source['sequence'])!=1:raise ValueError('The physical donor has an ambiguous insert location.')
                    sequence=physical.replace(source['sequence'],sequence,1)
                fragments.append({'id':source['id'],'name':source['name'],'sequence':sequence,'plate_source':plate_source(source)})
            first=next(f for f in result['features'] if f.get('source')=='fragment' and f.get('fragment_id')==edges[0]['id'])
            shift=first['start']
            nested=[(f['start']-shift+1,f['end']-shift) for f in result['features'] if f.get('source')=='nested_fusion' and f['start']>=shift]
            snapshot=FragmentAssembly(fragments=fragments,enzyme=request.enzyme,
                left_overhang=edges[0]['left_overhang'],right_overhang=edges[-1]['right_overhang'],fixed_regions=nested).model_dump()
            prepared=prepare_assembly(snapshot)
            Record(name=item['name'],sequence=prepared['sequence'],assembly=prepared['assembly'])
            prepared.pop('_result')
            # Library metadata is kept separately from immutable donor DNA.
            prepared['cards']=[{'id':edge['id'],'name':edge['name'],'left':edge['left_overhang'],'right':edge['right_overhang'],
                'orientation':edge.get('orientation',1),'plate_id':sources[edge['id']].get('plate_id',''),
                'well':sources[edge['id']].get('well',''),'length':len(fragment['sequence'])}
                for edge,fragment in zip(edges,fragments)]
            if request.nested_assemblies:prepared['warnings'].append('Nested replacements are imported as assembled parent donors; their fusion labels are protected.')
            item.update(prepared)
        except (ValueError,KeyError,StopIteration,HTTPException) as error:
            item['error']=str(error.detail if isinstance(error,HTTPException) else error)
        items.append(item)
    return {'items':items}


@router.post('/assembly/preview')
def preview_saved_assembly(payload:FragmentAssembly):
    user_id()
    try:result=prepare_assembly(payload.model_dump())
    except ValueError as error:raise HTTPException(422,str(error)) from None
    assembled = result.pop('_result')
    # Zero-based, end-exclusive payload bounds on each supplied donor strand.
    result['donor_target_ranges'] = []
    for edge in assembled['fragments']:
        start, end = edge['target_start'], edge['target_end']
        if edge['orientation'] < 0:
            length = len(edge['input_sequence'])
            start, end = length - end, length - start
        result['donor_target_ranges'].append([start, end])
    return result


class FragmentProjection(BaseModel):
    assembly: FragmentAssembly
    sequence: str = Field(min_length=3,max_length=8000)

    @field_validator('sequence')
    @classmethod
    def coding_dna(cls,value):
        value=''.join(value.split()).upper().replace('U','T')
        if set(value)-set('ACGT') or len(value)%3:raise ValueError('Supply a complete-codon DNA/RNA sequence.')
        return value


@router.post('/export/fragment-comparison')
def export_fragment_comparison(payload:FragmentProjection):
    user_id()
    snapshot=payload.assembly.model_dump()
    try:
        prepared=prepare_assembly(snapshot)
        from Bio.Seq import Seq
        if str(Seq(prepared['sequence']).translate())!=str(Seq(payload.sequence).translate()):
            raise ValueError('The optimised CDS does not preserve the original encoded protein.')
        output=project_fragments(snapshot,payload.sequence)
    except ValueError as error:raise HTTPException(422,str(error)) from None
    return {'before_sequence':prepared['assembled_sequence'],'after_sequence':output['sequence'],
        'non_cds_preserved':True,'fragments':[{**part,'before_sequence':original['sequence'],
            'after_sequence':part['sequence']} for original,part in zip(snapshot['fragments'],output['fragments'])]}


class AssembleInput(BaseModel):
    sources: list[int | DesignFragment] = Field(
        min_length=1, max_length=32, validation_alias=AliasChoices('sources', 'fragment_ids'))
    enzyme: Literal['BsaI','BsmBI','BsmBI + BsaI'] = 'BsaI'
    frame: Literal['auto',1,2,3,-1,-2,-3] = 'auto'
    cds_start: int | None = Field(None,ge=1)
    cds_end: int | None = Field(None,ge=1)


@router.post('/assemble')
def assemble_input(payload:AssembleInput):
    user_id()
    keys = [source.sequence if isinstance(source, DesignFragment) else source for source in payload.sources]
    if len(set(keys)) != len(keys):
        raise HTTPException(422, 'Choose each donor fragment once.')
    fragments=[]
    for identifier in payload.sources:
        if isinstance(identifier, DesignFragment):
            fragments.append(identifier.model_dump())
            continue
        fragment=store.get_fragment(identifier)
        if not fragment:raise HTTPException(404,f'Fragment {identifier} is unavailable.')
        fragments.append({'id':fragment['id'],'name':fragment['name'],
            'sequence':fragment.get('construct_sequence') or fragment['sequence'], 'plate_source':plate_source(fragment)})
    try:
        snapshot=FragmentAssembly(fragments=fragments,**payload.model_dump(exclude={'sources'})).model_dump()
        result=prepare_assembly(snapshot)
    except InvalidAssembly as error:
        return JSONResponse(status_code=422, content={'detail':str(error), 'fragment_ends':error.fragment_ends})
    except ValueError as error:raise HTTPException(422,str(error)) from None
    result['fragment_ends'] = fragment_ends(result.pop('_result'))
    return result


class Record(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    sequence: str = Field(min_length=1, max_length=24000)
    kind: Literal['nucleotide', 'protein'] = 'nucleotide'
    group: str = Field('Multiplex 1', max_length=100)
    parameters: Parameters | None = None
    five_prime_utr: str | None = Field(None, max_length=1500)
    three_prime_utr: str | None = Field(None, max_length=2000)
    preserve_regions: list[tuple[int, int]] = Field(default_factory=list, max_length=256)
    assembly: FragmentAssembly | None = None

    @field_validator('name')
    @classmethod
    def named(cls, value):
        if not value.strip(): raise ValueError('Sequence name is required.')
        return ' '.join(value.split())

    @model_validator(mode='after')
    def sequence_valid(self):
        self.sequence = ''.join(self.sequence.split()).upper()
        if self.kind == 'nucleotide':
            self.sequence = self.sequence.replace('U', 'T')
            if set(self.sequence)-set('ACGT'): raise ValueError('Nucleotide inputs must contain only A, C, G, T or U.')
            if len(self.sequence)%3: raise ValueError('Coding sequence length must be a multiple of three.')
        elif set(self.sequence)-set('ACDEFGHIKLMNPQRSTVWY*'):
            raise ValueError('Protein inputs must use the standard 20 amino acids and optional terminal *.')
        if not self.sequence: raise ValueError('Sequence is empty.')
        if self.assembly:
            if self.kind!='nucleotide':raise ValueError('Fragment assemblies require nucleotide input.')
            assembled=prepare_assembly(self.assembly.model_dump())
            if self.sequence!=assembled['sequence']:raise ValueError('The CDS differs from its fragment assembly. Rebuild the input or detach it before editing.')
            self.assembly=FragmentAssembly(**assembled['assembly'])
            self.preserve_regions=list(dict.fromkeys([*self.preserve_regions,*(tuple(r) for r in assembled['preserve_regions'])]))
        length = len(self.sequence)*(3 if self.kind=='protein' else 1)
        if length>8000: raise ValueError('Use coding sequences up to 8,000 nt per record.')
        for start, end in self.preserve_regions:
            if start<1 or end<start or end>length or (start-1)%3 or end%3:
                raise ValueError('Preserved regions use inclusive, 1-based codon-aligned coordinates within the CDS.')
        return self


class Batch(BaseModel):
    name: str = Field('mRNA design batch', min_length=1, max_length=120)
    mode: Literal['compare', 'design'] = 'compare'
    records: list[Record] = Field(min_length=1, max_length=32)
    parameters: Parameters = Field(default_factory=Parameters)
    candidates: int = Field(1, ge=1, le=3)
    five_prime_utr: str = Field('', max_length=1500)
    three_prime_utr: str = Field('', max_length=2000)
    poly_a: int = Field(0, ge=0, le=300)
    temperature: float = Field(37, ge=4, le=60)
    fold_scope: Literal['cds', 'transcript'] = 'cds'
    seed: int = Field(42, ge=0, le=2147483600)
    predict_translation: bool = False
    match_fragments: bool = False
    match_record_names: list[str] | None = Field(None,max_length=32)
    include_individual_optimisations: bool = False

    @field_validator('match_record_names')
    @classmethod
    def matching_names(cls,value):
        return [' '.join(name.split()) for name in value] if value is not None else None

    @model_validator(mode='after')
    def sizes(self):
        if self.match_fragments:
            names=self.match_record_names if self.match_record_names is not None else [r.name for r in self.records]
            chosen=[r for r in self.records if r.name in names]
            if self.mode!='design' or len(names)!=len(set(names)) or len(chosen)!=len(names) or len(chosen)<2:
                raise ValueError('Select at least two inputs for fragment matching. Selection names must be unique and belong to this batch.')
        if len({r.name for r in self.records})!=len(self.records): raise ValueError('Use unique names for all input sequences.')
        total = 0
        for r in self.records:
            n = len(r.sequence)*(3 if r.kind=='protein' else 1)
            total += n
            for seq in [self.five_prime_utr, self.three_prime_utr, r.five_prime_utr, r.three_prime_utr]:
                if seq is not None and set(''.join(seq.split()).upper())-set('ACGTU'):
                    raise ValueError('UTRs must contain only A, C, G, T or U.')
            if self.predict_translation:
                five=''.join((r.five_prime_utr if r.five_prime_utr is not None else self.five_prime_utr).split())
                three=''.join((r.three_prime_utr if r.three_prime_utr is not None else self.three_prime_utr).split())
                if not five or not three: raise ValueError('RiboNN requires both 5-prime and 3-prime UTRs for every input.')
                if len(five)>1381: raise ValueError('RiboNN supports 5-prime UTRs up to 1,381 nt.')
                if r.kind=='protein' and not r.sequence.endswith('*') or r.kind=='nucleotide' and not r.sequence.endswith(('TAA','TAG','TGA')):
                    raise ValueError('RiboNN requires every coding sequence to end with a stop codon.')
            if n+len(r.five_prime_utr if r.five_prime_utr is not None else self.five_prime_utr)+len(r.three_prime_utr if r.three_prime_utr is not None else self.three_prime_utr)+self.poly_a>10000:
                raise ValueError('Assembled transcripts must be at most 10,000 nt.')
        if total>120000: raise ValueError('Use at most 120,000 coding nucleotides per batch.')
        return self



class ParameterPresetPayload(BaseModel):
    id: str | None = Field(None,max_length=100)
    name: str = Field(min_length=1,max_length=120)
    settings: dict = Field(default_factory=dict)

    @field_validator('name')
    @classmethod
    def preset_name(cls,value):
        value=' '.join(value.split())
        if not value:raise ValueError('Preset name is required.')
        return value


def initialize_presets():
    with store.connection() as db:
        db.executescript("""
        CREATE TABLE IF NOT EXISTS mrna_parameter_presets(
          id TEXT PRIMARY KEY,user_id INTEGER NOT NULL REFERENCES auth_users(id),
          name TEXT NOT NULL,settings TEXT NOT NULL,updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
          archived_at TEXT);
        CREATE UNIQUE INDEX IF NOT EXISTS mrna_parameter_presets_name
          ON mrna_parameter_presets(user_id,name COLLATE NOCASE) WHERE archived_at IS NULL;
        """)


@router.get('/parameter-presets')
def parameter_presets():
    owner=user_id();initialize_presets()
    with store.connection() as db:
        rows=db.execute('SELECT id,name,settings,updated_at FROM mrna_parameter_presets WHERE user_id=? AND archived_at IS NULL ORDER BY name COLLATE NOCASE',(owner,)).fetchall()
    return {'items':[dict(row,settings=json.loads(row['settings'])) for row in rows]}


@router.post('/parameter-presets')
def save_parameter_preset(payload:ParameterPresetPayload):
    from pydantic import ValidationError
    owner=user_id();initialize_presets()
    try:
        validated=Batch(**{**payload.settings,'name':'Preset','records':[{'name':'Preset validation','sequence':'ATGTAA'}],
            'mode':'compare','match_fragments':False,'match_record_names':None,'include_individual_optimisations':False})
    except ValidationError as error:raise HTTPException(422,str(error)) from None
    settings=validated.model_dump(exclude={'name','records','mode','match_fragments','match_record_names','include_individual_optimisations'})
    identifier=payload.id or str(uuid4())
    with store.connection() as db:
        if payload.id and not db.execute('SELECT 1 FROM mrna_parameter_presets WHERE id=? AND user_id=? AND archived_at IS NULL',(identifier,owner)).fetchone():
            raise HTTPException(404,'Parameter preset not found.')
        duplicate=db.execute('SELECT id FROM mrna_parameter_presets WHERE user_id=? AND name=? COLLATE NOCASE AND archived_at IS NULL',(owner,payload.name)).fetchone()
        if duplicate and duplicate['id']!=identifier:raise HTTPException(409,'A preset with this name already exists. Select it to update it, or choose another name.')
        if payload.id:
            db.execute('UPDATE mrna_parameter_presets SET name=?,settings=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=?',(payload.name,json.dumps(settings),identifier,owner))
        else:
            db.execute('INSERT INTO mrna_parameter_presets(id,user_id,name,settings) VALUES(?,?,?,?)',(identifier,owner,payload.name,json.dumps(settings)))
    return {'id':identifier,'name':payload.name,'settings':settings}


@router.delete('/parameter-presets/{identifier}')
def archive_parameter_preset(identifier:str):
    owner=user_id();initialize_presets()
    with store.connection() as db:
        changed=db.execute('UPDATE mrna_parameter_presets SET archived_at=CURRENT_TIMESTAMP WHERE id=? AND user_id=? AND archived_at IS NULL',(identifier,owner))
        if not changed.rowcount:raise HTTPException(404,'Parameter preset not found.')
    return {'archived':identifier}


def stop_process(proc,force=False):
    try:
        if os.name=='nt': proc.kill() if force else proc.terminate()
        else: os.killpg(proc.pid,signal.SIGKILL if force else signal.SIGTERM)
    except ProcessLookupError: pass


def invoke(payload, job_id=None, timeout=600):
    config = runtime_config()
    if not Path(config['python']).is_file() or not (Path(config['source'])/'src/mrnarchitect').is_dir():
        raise RuntimeError('Connect a local mRNArchitect installation using scripts/setup_mrna.py, then retry.')
    with __import__('tempfile').TemporaryDirectory(prefix='junction-mrna-') as temp:
        proc = subprocess.Popen([config['python'], str(ROOT/'app/mrna_worker.py')], cwd=temp,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, start_new_session=(os.name!='nt'))
        with _LOCK:
            if job_id in _CANCELLED: stop_process(proc)
            if job_id: _PROCESSES[job_id] = proc
        try:
            stdout, stderr = proc.communicate(json.dumps({'config':config, **payload}), timeout=timeout)
        except subprocess.TimeoutExpired:
            stop_process(proc,force=True); proc.communicate()
            raise RuntimeError('This sequence exceeded the 10-minute calculation limit. Reduce constraints or batch size.') from None
        finally:
            with _LOCK:
                if job_id: _PROCESSES.pop(job_id, None)
        if proc.returncode: raise RuntimeError('The scientific runtime failed. Check the local mRNA runtime installation.')
        try: data = json.loads(stdout)
        except ValueError: raise RuntimeError('The scientific runtime returned invalid results.') from None
        if data.get('error'): raise RuntimeError(data['error'])
        return data


@lru_cache(maxsize=4)
def capabilities_cached(python, source, degscore, command):
    try: return invoke({'action':'capabilities'}, timeout=45)
    except RuntimeError as error: return {'ready':False, 'message':str(error), 'models':{}}


@router.get('/capabilities')
def capabilities():
    c=runtime_config()
    result=dict(capabilities_cached(c['python'],c['source'],c['degscore'],c['ribonn_command']))
    if 'restriction_enzymes' not in result:
        try:
            result['restriction_enzymes']=supported_names()
        except ModuleNotFoundError as error:
            if error.name!='Bio':raise
    return {**result,'utrs': json.loads((Path(__file__).parent / 'data/mrna/utrs.json').read_text())}


class StabilityRequest(BaseModel):
    sequence:str=Field(min_length=1,max_length=10000)
    structure:str=Field(min_length=1,max_length=10000,pattern=r'^[().]+$')

    @model_validator(mode='after')
    def valid_fold(self):
        self.sequence=''.join(self.sequence.split()).upper().replace('U','T')
        if not self.sequence or set(self.sequence)-set('ACGT'):raise ValueError('Use only A, C, G, T or U.')
        if len(self.sequence)!=len(self.structure):raise ValueError('Sequence and dot-bracket structure lengths must match.')
        depth=0
        for char in self.structure:
            depth+=(char=='(')-(char==')')
            if depth<0:raise ValueError('Dot-bracket structure is unbalanced.')
        if depth:raise ValueError('Dot-bracket structure is unbalanced.')
        return self


class BenchmarkContext(BaseModel):
    parameters: Parameters = Field(default_factory=Parameters)
    fold_scope: Literal['cds','transcript'] = 'cds'
    temperature: float = Field(37, ge=4, le=60)


@router.post('/benchmarks/score')
def score_benchmarks(payload:BenchmarkContext):
    from .mrna_benchmarks import score
    owner=user_id()
    try:return score(owner,payload)
    except RuntimeError as error:raise HTTPException(503,str(error)) from None


@router.post('/stability')
def stability(payload:StabilityRequest):
    user_id()
    try:return invoke({'action':'stability',**payload.model_dump()},timeout=60)
    except RuntimeError as error:raise HTTPException(503,str(error)) from None


@router.post('/design-metrics')
def design_metrics(payload:Record):
    user_id()
    if payload.kind!='nucleotide':raise HTTPException(422,'Supply the scored nucleotide CDS.')
    try:return invoke({'action':'quality','sequence':payload.sequence,'parameters':(payload.parameters or Parameters()).model_dump()},timeout=60)
    except RuntimeError as error:raise HTTPException(503,str(error)) from None


def serialize(row, full=True):
    item={k:row[k] for k in ['id','name','status','completed','total','error','created_at','updated_at']}
    if full:
        item['request']=json.loads(row['request']); item['result']=json.loads(row['result'])
    return item


def owned(identifier, owner):
    initialize()
    with store.connection() as db:
        row=db.execute('SELECT * FROM mrna_jobs WHERE id=? AND user_id=?',(identifier,owner)).fetchone()
    if row is None: raise HTTPException(404,'mRNA batch not found.')
    return row


def update(identifier, **values):
    with store.connection() as db:
        db.execute('UPDATE mrna_jobs SET '+','.join(k+'=?' for k in values)+',updated_at=CURRENT_TIMESTAMP WHERE id=?',(*values.values(),identifier))


def execute(identifier, payload):
    result={'rows':[], 'errors':[], 'parameters':payload}
    try:
        update(identifier,status='running')
        matching=None;match_indices=[]
        if payload.get('match_fragments'):
            names=payload.get('match_record_names')
            match_indices=[i for i,r in enumerate(payload['records']) if names is None or r['name'] in names]
            matching_batch={**payload,'records':[payload['records'][i] for i in match_indices],'_source_indices':match_indices}
            matching=invoke({'action':'match','batch':matching_batch},identifier)
            matching['report']['matched_input_names']=[payload['records'][i]['name'] for i in match_indices]
            for fragment in matching['report'].get('library',[]):
                for use in fragment['usages']:use['input_index']=match_indices[use['input_index']]
            result['fragment_matches']=matching['report']
            result['errors'].extend(matching.get('errors',[]))
            update(identifier,result=json.dumps(result,allow_nan=False))
        for index, record in enumerate(payload['records']):
            with _LOCK:
                if identifier in _CANCELLED: break
            try:
                match_index=match_indices.index(index) if index in match_indices else None
                extra={'matched_sequence':matching['sequences'][match_index], 'matched_report':matching['optimization_reports'][match_index]} if match_index is not None else {}
                output=invoke({'action':'run', 'batch':payload, 'record':record, 'index':index,**extra}, identifier)
                result['rows'].extend(output['rows']); result['errors'].extend(output.get('errors',[]))
            except RuntimeError as error:
                with _LOCK:
                    if identifier in _CANCELLED: break
                result['errors'].append({'name':record['name'],'error':str(error)})
            update(identifier,result=json.dumps(result,allow_nan=False),completed=index+1)
        with _LOCK: cancelled=identifier in _CANCELLED
        status='cancelled' if cancelled else 'partial' if result['rows'] and result['errors'] else 'failed' if not result['rows'] else 'complete'
        update(identifier,status=status,result=json.dumps(result,allow_nan=False),error=None if result['rows'] or cancelled else 'No sequences completed. See sequence errors.')
    except Exception:
        with _LOCK:cancelled=identifier in _CANCELLED
        update(identifier,status='cancelled' if cancelled else 'failed',result=json.dumps(result,allow_nan=False),error=None if cancelled else 'The mRNA batch could not finish. Retry the batch.')
    finally:
        with _LOCK: _CANCELLED.discard(identifier)


@router.post('/jobs',status_code=202)
def start(payload:Batch):
    owner=user_id(); initialize()
    c=capabilities()
    if not c.get('ready'): raise HTTPException(503,c.get('message','mRNA runtime is unavailable.'))
    if payload.predict_translation and not c.get('models',{}).get('ribonn'):
        raise HTTPException(422,'RiboNN is not connected. Configure its trained local runtime before requesting translation predictions.')
    identifier=str(uuid4()); data=payload.model_dump()
    with _LOCK:
        with store.connection() as db:
            running=db.execute("SELECT COUNT(*) FROM mrna_jobs WHERE user_id=? AND status IN ('queued','running')",(owner,)).fetchone()[0]
            if running>=2: raise HTTPException(409,'Wait for or cancel an active mRNA batch before starting another.')
            db.execute('INSERT INTO mrna_jobs(id,user_id,name,status,request,result,total) VALUES(?,?,?,?,?,?,?)',
                (identifier,owner,payload.name,'queued',json.dumps(data),'{}',len(data['records'])))
        _POOL.submit(execute,identifier,data)
    return {'id':identifier,'status':'queued'}


@router.get('/jobs')
def history():
    owner=user_id(); initialize()
    with store.connection() as db:
        rows=db.execute('SELECT * FROM mrna_jobs WHERE user_id=? ORDER BY created_at DESC,rowid DESC LIMIT 100',(owner,)).fetchall()
    return {'items':[serialize(r,False) for r in rows]}


@router.get('/jobs/{identifier}')
def get_job(identifier:str):
    return serialize(owned(identifier,user_id()))


@router.post('/jobs/{identifier}/cancel')
def cancel(identifier:str):
    row=owned(identifier,user_id())
    with _LOCK:
        if row['status'] in ('running','queued'):
            _CANCELLED.add(identifier)
            if proc:=_PROCESSES.get(identifier): stop_process(proc)
    return {'cancel_requested':True}


@router.get('/jobs/{identifier}/export')
def export(identifier:str, format:Literal['json','csv','fasta','dbn','fragments-fasta','fragments-csv']='csv'):
    row=owned(identifier,user_id()); data=json.loads(row['result']); rows=data.get('rows',[])
    if format.startswith('fragments-'):
        fragments=[]
        for item in rows:
            if item['strategy']=='input' or not item.get('assembly'):continue
            try:output=project_fragments(item['assembly'],item['cds'])
            except ValueError as error:raise HTTPException(422,str(error)) from None
            fragments.extend({'candidate':item['name'],**part} for part in output['fragments'])
        if not fragments:raise HTTPException(422,'Optimise a fragment assembly before exporting new donor fragments.')
        if format=='fragments-csv':
            stream=io.StringIO();writer=csv.DictWriter(stream,fieldnames=['candidate','name','sequence','orientation','left_overhang','right_overhang','changed_nt'],extrasaction='ignore');writer.writeheader()
            for part in fragments:
                for key in ('candidate','name'):
                    if part[key].startswith(('=','+','-','@','\t','\r')):part[key]="'"+part[key]
                writer.writerow(part)
            content=stream.getvalue();mime='text/csv'
        else:
            content='\n'.join('>'+ ' '.join((p['candidate']+' | '+p['name']).split())+'\n'+'\n'.join(p['sequence'][i:i+80] for i in range(0,len(p['sequence']),80)) for p in fragments)+'\n';mime='text/plain'
    elif format=='json': content=json.dumps(serialize(row),indent=2,allow_nan=False); mime='application/json'
    elif format=='csv':
        stream=io.StringIO(); fields=['name','input_name','group','strategy','length','gc','cai','tai','mfe','mfe_density','paired_ratio','degscore','predicted_half_life','csc','translation','homopolymer_nt','homopolymer_ratio','manufacturability','hamming_ratio','protein_preserved','fold_scope','temperature','model_versions','parameters','seed','sha256','cds','transcript']
        writer=csv.DictWriter(stream,fieldnames=fields,extrasaction='ignore');writer.writeheader()
        for item in rows:
            record={**item,**item['metrics']}; record['model_versions']=json.dumps(item['model_versions'],sort_keys=True); record['parameters']=json.dumps(item['parameters'],sort_keys=True)
            # CSV imports must not interpret sequence labels as formulas.
            for key in ('name','input_name','group','strategy'):
                if str(record.get(key,'')).startswith(('=','+','-','@','\t','\r')): record[key]="'"+str(record[key])
            writer.writerow(record)
        content=stream.getvalue();mime='text/csv'
    else:
        chunks=[]
        for item in rows:
            name=' '.join(item['name'].split())
            if format=='fasta':chunks.append('>'+name+'\n'+'\n'.join(item['transcript'][i:i+80].replace('T','U') for i in range(0,len(item['transcript']),80)))
            else: chunks.append('>'+name+' | '+item['fold_scope']+' | '+str(item['metrics']['mfe'])+' kcal/mol\n'+item['fold_sequence'].replace('T','U')+'\n'+item['structure'])
        content='\n'.join(chunks)+'\n';mime='text/plain'
    extension={'fragments-fasta':'fragments.fasta','fragments-csv':'fragments.csv'}.get(format,format)
    return Response(content,media_type=mime,headers={'Content-Disposition':f'attachment; filename="junction-mrna-{identifier[:8]}.{extension}"'})


class ReuseInput(BaseModel):
    name: str = Field('', max_length=120)
    sequence: str = Field(min_length=1, max_length=24000)
    # A protein input is already the match key, so it skips translation. Without
    # this the sequence fails the ACGT check and the kind that matches most
    # easily is the one kind that never matches at all.
    kind: Literal['nucleotide', 'protein'] = 'nucleotide'
    # The CDS nucleotides this input's own settings hold fixed, 1-based and
    # inclusive, as the page reads its preserve field in either mode. A site the
    # run can still reach is a site the run removes, so only these regions can
    # turn a site that is already there into something to warn about.
    #
    # None means the caller did not say, which is not the same as "nothing is
    # locked": the exclusion check refuses it rather than answer an all-clear it
    # cannot support. The reuse lookup never reads it, so it stays optional here.
    preserve_regions: list[tuple[int, int]] | None = Field(None, max_length=2000)
    parameters: Parameters | None = None
    assembly: FragmentAssembly | None = None

    @field_validator('preserve_regions')
    @classmethod
    def readable_regions(cls, value):
        # A region that reads backwards or starts before the first base says
        # nothing about what is locked, so it is dropped rather than refused:
        # the batch beside it must still get its answer. Saying nothing at all
        # is kept as None, for the exclusion check to refuse.
        if value is None:
            return None
        return [(start, end) for start, end in value if 1 <= start <= end]

    @field_validator('sequence')
    @classmethod
    def tidy(cls, value):
        # Deliberately not rejecting non-ACGT here: an input the user is still
        # editing should come back with a reason, not a validation error that
        # loses the rest of the batch.
        return ''.join(value.split()).upper()


class ReuseRequest(BaseModel):
    inputs: list[ReuseInput] = Field(min_length=1, max_length=32)
    parameters: Parameters = Field(default_factory=Parameters)


def input_protein(item):
    """The protein this input encodes, each donor fragment's span in its CDS, and each one's ends."""
    if item.kind == 'protein':
        if set(item.sequence)-set('ACDEFGHIKLMNPQRSTVWY*'):
            raise ValueError('Protein inputs must use the standard 20 amino acids and optional terminal *.')
        return item.sequence, [], []
    coding, spans, ends = input_coding(item)
    return translate(coding), spans, ends


def input_coding(item):
    """The input's coding sequence, each donor fragment's span within it, and each one's ends.

    `ends` is parallel to `spans`: the overhangs and physical length of each
    fragment's chip. A pasted CDS has no chips, so both lists are empty.
    """
    if item.assembly is None:
        return item.sequence, [], []
    prepared = prepare_assembly(item.assembly.model_dump())
    coding = prepared['sequence']
    start, end = prepared['cds_start']-1, prepared['cds_end']
    features = {feature['fragment_index']: feature
                for feature in prepared['_result']['features']
                if feature.get('source') == 'fragment'}
    spans = []
    for index in range(len(item.assembly.fragments)):
        feature = features.get(index)
        begin, finish = (max(start, feature['start']+4), min(end, feature['end'])) if feature else (0, 0)
        if begin >= finish:
            spans.append(None)
            continue
        low, high = begin-start, finish-start
        if prepared['frame'] < 0:
            low, high = len(coding)-high, len(coding)-low
        spans.append((low+1, high))
    ends = [{'left_overhang': edge['left_overhang'], 'right_overhang': edge['right_overhang'],
             'length': len(edge['input_sequence'])}
            for edge in prepared['_result']['fragments']]
    return coding, spans, ends


def promoted_rows(db, sequences):
    """Library fragments holding a remembered donor's DNA, keyed by that DNA.

    A row's physical DNA is its construct sequence when it has one, otherwise
    its sequence. Of several rows holding the same DNA, a promoted one (it
    carries `custom_metadata.optimised`) wins, then the lowest id, so the
    answer never depends on SQLite's row order.

    Only rows the Fragments page still shows count: a row that is archived, or
    whose plate is, holds no tube anyone can fetch. Both the DNA test and that
    definition are the library's own, so promotion's lookup cannot disagree
    with this one about which row holds what.
    """
    found, promoted = {}, set()
    sequences = [dna for dna in sequences if dna]
    physical = store.PHYSICAL_DNA
    for position in range(0, len(sequences), 200):
        chunk = sequences[position:position+200]
        marks = ','.join('?'*len(chunk))
        rows = db.execute(
            f'SELECT id,plate_id,well,location,custom_metadata,{physical} AS dna FROM fragments'
            f' WHERE {store.ACTIVE_FRAGMENTS} AND {physical} IN ({marks}) ORDER BY id',
            chunk).fetchall()
        for row in rows:
            try:
                optimised = bool((json.loads(row['custom_metadata'] or '{}') or {}).get('optimised'))
            except (ValueError, AttributeError):
                optimised = False
            dna = row['dna']
            if dna in found and (dna in promoted or not optimised):
                continue
            found[dna] = {'id': row['id'], 'plate_id': row['plate_id'], 'well': row['well'],
                          'location': row['location']}
            if optimised:
                promoted.add(dna)
    return found


class PromoteRequest(BaseModel):
    # Identifies a donor; it never supplies one. The DNA and its provenance come
    # from the user's own stored worksheets.
    worksheet_id: str = Field(min_length=1, max_length=100)
    dna: str = Field(min_length=1, max_length=200000)
    fragment_id: int | None = None
    name: str = Field('', max_length=1000)

    @field_validator('dna')
    @classmethod
    def tidy(cls, value):
        return ''.join(value.split()).upper()


@router.post('/promote')
def promote_donor(payload: PromoteRequest):
    """Add one of this user's own optimised donors to the shared fragment library."""
    owner = user_id()
    with store.connection() as db:
        # Take the write lock first so two promotions of one DNA cannot both insert.
        db.execute('BEGIN IMMEDIATE')
        donor = next((item for item in stored_donors(db, owner)
                      if item['source']['worksheet_id'] == payload.worksheet_id
                      and item['dna'] == payload.dna
                      and item['fragment_id'] == payload.fragment_id), None)
        if donor is None:
            raise HTTPException(404, 'No optimised version like this is saved in your worksheets.')
        result = promote(db, donor, payload.name.strip() or default_name(donor))
        row = db.execute('SELECT plate_id,well,location FROM fragments WHERE id=?', (result['id'],)).fetchone()
    return {'fragment': {'id': result['id'], 'name': result['name'], 'created': result['created'],
                         'plate_id': row['plate_id'], 'well': row['well'], 'location': row['location']}}


MANUFACTURE_NOT_CHECKED = 'Manufacture restriction sites · checked during the run'
MOTIFS_NOT_CHECKED = 'Avoided sequences · checked during the run'
SEED_SITES_NOT_CHECKED = 'microRNA seed sites · checked during the run'


def is_locked(span, locked):
    """Whether every base of this site is held fixed.

    A site only partly locked still has bases the run may change, which is
    usually enough to take the site out — not always, since the free bases may
    be Met or Trp codons, or wobbles whose every alternative keeps the motif.
    The run itself is the authority, so a site it can still reach is left to it
    rather than reported here.
    """
    start, end = span
    return any(low <= start and end <= high for low, high in locked)


def exclusion_answer(item, settings):
    """What the web process can say about the CDS this input would submit.

    Only a site the run cannot reach is a problem: a site inside this input's
    locked regions stays after the run, while one outside them is the run's to
    remove and saying otherwise would be a warning about nothing.

    The manufacture-site list lives in the optimiser's own runtime, so that
    check is reported as skipped rather than as clean; so is every enzyme when
    Biopython is missing. Nothing here may import mrnarchitect.
    """
    answer = {'name': item.name, 'problems': [], 'removable': [], 'checked': [], 'skipped': []}
    if item.kind == 'protein':
        answer['skipped'].append('Protein input · no DNA to check until it is optimised')
        return answer
    try:
        coding, _, _ = input_coding(item)
        translate(coding)  # the same readability test the reuse lookup applies
    except (InvalidAssembly, ValueError) as error:
        answer['problems'].append(str(error))
        return answer
    try:
        names = canonical_names(settings['avoid_restriction_sites'])
    except ModuleNotFoundError:
        answer['skipped'].extend(settings['avoid_restriction_sites'])
        names = []
    except ValueError as error:
        answer['problems'].append(str(error))
        names = []
    # The run's own reading of a preserved set, so 1-60 and 61-90 lock the same
    # nucleotides as 1-90 here too and a site across that join is held by both.
    locked = merged_regions(item.preserve_regions)
    for name in names:
        answer['checked'].append(name)
        for start, end in recognition_hits(coding, name):
            if is_locked((start, end), locked):
                answer['problems'].append(
                    f'Excluded {name} recognition site at CDS bases {start}–{end} is inside a '
                    f'locked region, so the run cannot remove it.')
            else:
                answer['removable'].append(f'{name} at CDS bases {start}–{end}')
    if settings['avoid_manufacture_restriction_sites']:
        answer['skipped'].append(MANUFACTURE_NOT_CHECKED)
    # The run enforces these too; this process has no scanner for them.
    if settings['avoid_sequences']:
        answer['skipped'].append(MOTIFS_NOT_CHECKED)
    if settings['avoid_micro_rna_seed_sites']:
        answer['skipped'].append(SEED_SITES_NOT_CHECKED)
    return answer


@router.post('/exclusions')
def exclusion_check(payload: ReuseRequest):
    """Which of the batch's exclusions this CDS breaks in DNA the run may not change.

    Sites the run can still reach are named apart, as work it will do rather
    than as something wrong, and everything this process cannot check is still
    named as unchecked.

    An input that does not say what it locks is refused rather than answered.
    Answering it would mean answering "nothing is locked", and a page old enough
    not to send the field is also old enough to print that empty answer as "no
    sites found" beside a CDS whose locked DNA holds one.
    """
    user_id()
    if any(item.preserve_regions is None for item in payload.inputs):
        raise HTTPException(422, 'Each input must say which CDS regions it locks.')
    return {'inputs': [exclusion_answer(item, (item.parameters or payload.parameters).model_dump())
                       for item in payload.inputs]}


def substitution_for(item, donor, hit, indexes, spans, ends):
    """Whether this donor can replace its region in the input: (substitute, why not).

    A protein input has no spans for the same reason it has no DNA, so it is
    refused by kind before the empty-spans case reads as a pasted CDS.
    """
    if item.kind == 'protein':
        return None, BLOCK_PROTEIN_INPUT
    if not spans:
        return {'kind': 'sequence', 'fragment_index': None}, None
    if len(indexes) > 1:
        return None, BLOCK_SEVERAL_CHIPS
    if not indexes:
        return None, BLOCK_NO_CODONS
    index = indexes[0]
    blocked = substitution_block(donor, hit, dict(ends[index], span=spans[index]))
    if blocked:
        return None, blocked
    return {'kind': 'assembly', 'fragment_index': index}, None


@router.post('/reuse')
def reuse_lookup(payload: ReuseRequest):
    """What this user's own saved worksheets already optimised for these inputs."""
    owner = user_id()
    with store.connection() as db:
        donors = stored_donors(db, owner)
        promoted = promoted_rows(db, {donor['dna'] for donor in donors})
    defaults = Parameters().model_dump()
    answers = []
    for item in payload.inputs:
        try:
            protein, spans, ends = input_protein(item)
        except (InvalidAssembly, ValueError) as error:
            answers.append({'name': item.name, 'reason': str(error), 'reuse': []})
            continue
        settings = (item.parameters or payload.parameters).model_dump()
        # One entry per card the user would see; its versions are the candidates
        # that render identically. Insertion order keeps match()'s ordering.
        entries = {}
        for hit in match(protein, donors):
            donor = hit['donor']
            stored = donor.get('parameters') or {}
            differences = settings_differences(stored, settings)
            source = donor.get('source') or {}
            indexes = [index for index, span in enumerate(spans)
                       if span and span[0] <= hit['cds_end'] and hit['cds_start'] <= span[1]]
            substitute, blocked = substitution_for(item, donor, hit, indexes, spans, ends)
            entry = {
                'fragment_id': donor.get('fragment_id'),
                'fragment_name': donor.get('fragment_name', ''),
                'cds_start': hit['cds_start'], 'cds_end': hit['cds_end'],
                'codons': hit['codon_end']-hit['codon_start']+1,
                'organism': stored.get('organism', defaults['organism']),
                'objective': stored.get('objective', defaults['objective']),
                'state': 'differs' if differences else 'equivalent',
                'differences': differences, 'source': donor.get('source'),
                'worksheet_id': source.get('worksheet_id'),
                'substitute': substitute, 'substitute_blocked': blocked,
                'fragment_indexes': indexes, 'versions': []}
            key = (entry['fragment_id'], entry['fragment_name'], entry['cds_start'],
                   entry['cds_end'], entry['organism'], entry['objective'], entry['state'],
                   tuple(differences), entry['worksheet_id'],
                   json.dumps(substitute, sort_keys=True), blocked)
            entries.setdefault(key, entry)['versions'].append({
                'dna': donor['dna'], 'cds_slice': donor['cds_slice'],
                'changed_nt': donor.get('changed_nt', 0),
                'input_name': donor.get('input_name', ''),
                'candidate_name': donor.get('candidate_name', ''),
                'promoted': promoted.get(donor['dna'])})
        for entry in entries.values():
            entry['versions'].sort(key=lambda version: (
                version['input_name'], version['candidate_name'], version['changed_nt'],
                version['dna']))
            # A stock is named for the card only when every version agrees on
            # it; otherwise the card would assert a tube that does not hold the
            # DNA the user may pick. Each version still carries its own.
            stocks = [version['promoted'] for version in entry['versions']]
            entry['promoted'] = stocks[0] if all(stock == stocks[0] for stock in stocks) else None
        answers.append({'name': item.name, 'reason': None, 'reuse': list(entries.values())})
    return {'inputs': answers}
