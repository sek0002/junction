"""Page-scoped private worksheets inside a named workbench."""
import hashlib
import json
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter, File, HTTPException, UploadFile
from pydantic import BaseModel, Field

from . import database as store
from .auth import user_id
from .workspace import WORKSHEET_KEYS, Workspace, projected_workspace, write_workspace
from . import workbenches as wb

router=APIRouter(prefix='/api/worksheets')
Scope=Literal['build','design','compare','mrna']
KEYS=WORKSHEET_KEYS
FORMAT='junction-worksheet'


class Save(wb.Save):
    scope:Scope
    context_version:int | None=Field(default=None,ge=0)
    workspace:Workspace | None=None


class Star(BaseModel):
    starred:bool


class New(BaseModel):
    scope:Scope
    discard_unsaved:bool=False


def parent(db):
    row=db.execute("SELECT json_extract(data,'$.workbench_id') FROM user_workspaces WHERE user_id=?",(user_id(),)).fetchone()
    return row[0] if row else None


def current(db,scope,workspace=None):
    if workspace is None:workspace=wb.working(db)
    identifier=workspace.get('worksheet_ids',{}).get(scope)
    return db.execute(f'SELECT {wb.SUMMARY_COLUMNS},starred,scope,workbench_id FROM saved_worksheets WHERE id=? AND user_id=? AND scope=? AND workbench_id IS ? AND archived_at IS NULL',(identifier,user_id(),scope,workspace.get('workbench_id'))).fetchone() if identifier else None


def owned(db,identifier):
    row=db.execute('SELECT * FROM saved_worksheets WHERE id=? AND user_id=? AND archived_at IS NULL',(identifier,user_id())).fetchone()
    if not row:raise HTTPException(404,'Worksheet not found.')
    return row


def summary(row):return wb.summary(row)|{'scope':row['scope'],'starred':bool(row['starred'])}


def subset(data,scope):
    workspace={key:value for key,value in data['workspace'].items() if key in KEYS[scope]}
    workspace['view']=scope
    # One Design worksheet is one design. Legacy designs are migrated separately.
    if scope=='design' and workspace.get('design'):
        design=workspace['design'];active=next((item for item in design.get('designs',[]) if item.get('id')==design.get('activeId')),None)
        if active:workspace['design']={'designs':[active],'activeId':active['id']}
    result={'workspace':workspace,'builds':data['builds'] if scope=='build' else [],
        'comparisons':data['comparisons'] if scope=='compare' else [],'inventory':data['inventory']}
    fragments,plasmids=wb.references(result)
    result['inventory']={kind:[item for item in data['inventory'][kind] if item['id'] in ids] for kind,ids in [('fragments',fragments),('plasmids',plasmids)]}
    return wb.checked(result)


def save_record(db,name,notes,scope,data,identifier=None,automatic=False):
    name=name.strip()
    if not name:raise HTTPException(422,'Enter a worksheet name.')
    if identifier and owned(db,identifier)['scope']!=scope:raise HTTPException(422,'Worksheet type does not match.')
    meta=wb.metadata(db,data,scope=scope,automatic=automatic)
    if identifier:
        db.execute("UPDATE saved_worksheets SET name=?,notes=?,payload=?,metadata=?,updated_at=strftime('%Y-%m-%dT%H:%M:%fZ','now') WHERE id=? AND user_id=?",(name,notes,wb.encode(data),wb.encode(meta),identifier,user_id()))
    else:
        identifier=str(uuid4())
        db.execute('INSERT INTO saved_worksheets(id,user_id,workbench_id,scope,name,notes,payload,metadata) VALUES(?,?,?,?,?,?,?,?)',(identifier,user_id(),parent(db),scope,name,notes,wb.encode(data),wb.encode(meta)))
    return owned(db,identifier)


def set_current(db,scope,identifier):
    workspace=wb.working(db);workspace.setdefault('worksheet_ids',{})[scope]=identifier;wb.set_working(db,workspace)


def capture(db,scope,workspace=None):
    return wb.capture(db,include_worksheets=False,scope=scope,workspace=workspace)


def registry(db,live=True,workspace=None):
    if workspace is None:workspace=wb.working(db)
    rows=db.execute('SELECT * FROM saved_worksheets WHERE user_id=? AND workbench_id IS ? AND archived_at IS NULL ORDER BY created_at,id',(user_id(),workspace.get('workbench_id'))).fetchall()
    active=workspace.get('worksheet_ids',{})
    return [{'id':row['id'],'scope':row['scope'],'name':row['name'],'notes':row['notes'],'starred':bool(row['starred']),
        'snapshot':capture(db,row['scope'],workspace) if live and active.get(row['scope'])==row['id'] else json.loads(row['payload'])} for row in rows]


def restore_registry(db,data,workbench_id):
    db.execute('UPDATE saved_worksheets SET archived_at=CURRENT_TIMESTAMP WHERE user_id=? AND workbench_id IS ? AND archived_at IS NULL',(user_id(),workbench_id))
    db.execute('DELETE FROM worksheet_drafts WHERE user_id=? AND workbench_key=?',(user_id(),workbench_id or ''))
    for scope,snapshot in data.get('worksheet_drafts',{}).items():
        db.execute('INSERT INTO worksheet_drafts(user_id,workbench_key,scope,payload) VALUES(?,?,?,?)',(user_id(),workbench_id or '',scope,wb.encode(wb.checked(snapshot))))
    mapping={}
    for item in data.get('worksheets',[]):
        identifier=str(uuid4());mapping[item['id']]=identifier;payload=wb.checked(item['snapshot'])
        # Restoring the same workbench recreates row IDs. Keep its immutable PDF exports linked.
        previous=db.execute('SELECT COALESCE(pdf_history_id,id) FROM saved_worksheets '
                            'WHERE id=? AND user_id=? AND workbench_id IS ? AND scope=?',
                            (item['id'],user_id(),workbench_id,item['scope'])).fetchone()
        db.execute('INSERT INTO saved_worksheets(id,user_id,workbench_id,scope,name,notes,payload,metadata,starred,pdf_history_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
            (identifier,user_id(),workbench_id,item['scope'],item['name'],item['notes'],wb.encode(payload),wb.encode(wb.metadata(db,payload,scope=item['scope'])),item.get('starred',False),previous[0] if previous else None))
    return {scope:mapping[old] for scope,old in data.get('worksheet_active',{}).items() if old in mapping}


def reparent_on_save(db,data,identifier):
    if parent(db)==identifier:return wb.working(db).get('worksheet_ids',{})
    if parent(db) is None:
        db.execute("UPDATE worksheet_drafts SET workbench_key=? WHERE user_id=? AND workbench_key=''",(identifier,user_id()))
        db.execute('UPDATE saved_worksheets SET workbench_id=? WHERE user_id=? AND workbench_id IS NULL',(identifier,user_id()))
        return wb.working(db).get('worksheet_ids',{})
    return restore_registry(db,data,identifier)


def worksheet_listing(db,workspace,scope,rows,archived=False):
    items=[summary(row) for row in rows]
    identifier=workspace.get('worksheet_ids',{}).get(scope)
    if archived and identifier:
        row=current(db,scope,workspace)
        active=summary(row) if row else None
    else:
        active=next((item for item in items if item['id']==identifier),None)
    return {'items':items,'current':active,'has_content':has_working_content(db,scope,workspace)}


@router.get('/library')
def worksheet_library():
    with store.connection() as db:
        migrate_recovered(db)
        rows=db.execute('SELECT id,name,scope,starred,updated_at,COALESCE(pdf_history_id,id) AS pdf_history_id FROM saved_worksheets '
                        'WHERE user_id=? AND workbench_id IS ? AND archived_at IS NULL ORDER BY updated_at DESC,id',
                        (user_id(),parent(db)))
        return {'items':[dict(row)|{'starred':bool(row['starred'])} for row in rows]}


@router.patch('/{identifier}/star')
def star_worksheet(identifier:str,payload:Star):
    with store.connection() as db:
        updated=db.execute('UPDATE saved_worksheets SET starred=? WHERE id=? AND user_id=? AND archived_at IS NULL',
                           (payload.starred,identifier,user_id()))
        if not updated.rowcount:raise HTTPException(404,'Worksheet not found.')
    return {'id':identifier,'starred':payload.starred}


@router.get('/overview')
def worksheet_overview():
    with store.connection() as db:
        migrate_recovered(db)
        workspace=wb.working(db)
        rows=db.execute(f'SELECT {wb.SUMMARY_COLUMNS},starred,scope FROM saved_worksheets '
                        'WHERE user_id=? AND workbench_id IS ? AND archived_at IS NULL ORDER BY updated_at DESC,id',
                        (user_id(),workspace.get('workbench_id')))
        by_scope={scope:[] for scope in KEYS}
        for row in rows:by_scope[row['scope']].append(row)
        return {scope:worksheet_listing(db,workspace,scope,items) for scope,items in by_scope.items()}


@router.get('')
def list_worksheets(scope:Scope,archived:bool=False):
    with store.connection() as db:
        migrate_recovered(db)
        workspace=projected_workspace(db,KEYS[scope] | {'workbench_id','worksheet_ids'})['data']
        rows=db.execute(f'SELECT {wb.SUMMARY_COLUMNS},starred,scope FROM saved_worksheets '
                        'WHERE user_id=? AND workbench_id IS ? AND scope=? AND (archived_at IS NOT NULL)=? '
                        'ORDER BY updated_at DESC,id',(user_id(),workspace.get('workbench_id'),scope,archived))
        return worksheet_listing(db,workspace,scope,rows,archived)


@router.post('')
def save_worksheet(payload:Save):
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE')
        if payload.workspace is not None:
            if payload.context_version is None or payload.workspace.context_version!=payload.context_version:
                raise HTTPException(422,'The draft and worksheet must have the same instance version.')
            migrate_recovered(db)
            workspace=write_workspace(db,payload.workspace)
        else:
            workspace=wb.working(db)
        identifier=workspace.get('worksheet_ids',{}).get(payload.scope)
        if payload.context_version is not None:
            version=db.execute('SELECT context_version FROM user_workspaces WHERE user_id=?',(user_id(),)).fetchone()
            if payload.context_version!=(version[0] if version else 0) or payload.id!=identifier:
                raise HTTPException(409,'The active worksheet changed. Reload Junction before saving.')
        data=capture(db,payload.scope,workspace)
        if payload.workspace is not None:
            preserve_scopes(db,workspace,skip=payload.scope,changed=payload.workspace.data if payload.workspace.partial else None)
            if not identifier:save_draft(db,payload.scope,data,workspace)
        row=save_record(db,payload.name,payload.notes,payload.scope,data,payload.id)
        if identifier!=row['id']:
            workspace.setdefault('worksheet_ids',{})[payload.scope]=row['id']
            wb.set_working(db,workspace)
    return summary(row)


def bundle(data,scope,name='Worksheet',notes=''):
    return {'format':FORMAT,'format_version':1,'scope':scope,'worksheet':{'name':name,'notes':notes},'snapshot':data,'sha256':hashlib.sha256(wb.encode(data).encode()).hexdigest()}


@router.post('/bootstrap')
def bootstrap_legacy_designs():
    """Retain older multi-design sandboxes as individual selectable worksheets."""
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE')
        workspace=projected_workspace(db,{'workbench_id','design'})['data']
        if db.execute("SELECT 1 FROM saved_worksheets WHERE user_id=? AND workbench_id IS ? AND scope='design' AND archived_at IS NULL",(user_id(),workspace.get('workbench_id'))).fetchone():return {'migrated':0}
        designs=workspace.get('design',{})
        pending=[design for design in designs.get('designs',[]) if design.get('entries') or design.get('name')!='New design']
        if not pending:return {'migrated':0}
        data=wb.capture(db,include_worksheets=False);count=0;selected=None
        for design in pending:
            copy=json.loads(wb.encode(data));copy['workspace']['design']={'designs':[design],'activeId':design['id']}
            row=save_record(db,design['name'],'','design',subset(copy,'design'));count+=1
            if design['id']==designs.get('activeId'):selected=row['id']
        if selected:set_current(db,'design',selected)
    return {'migrated':count}


@router.post('/export-current')
def export_current(scope:Scope):
    with store.connection() as db:
        data=capture(db,scope);record=current(db,scope)
    return wb.download(bundle(data,scope,record['name'] if record else scope.title()+' worksheet',record['notes'] if record else ''),record['name'] if record else scope.title()+'_worksheet')


@router.get('/{identifier}/export')
def export_saved(identifier:str):
    with store.connection() as db:
        row=owned(db,identifier)
        active=current(db,row['scope'])
        if active and active['id']==identifier:row=save_record(db,row['name'],row['notes'],row['scope'],capture(db,row['scope']),identifier)
    return wb.download(bundle(json.loads(row['payload']),row['scope'],row['name'],row['notes']),row['name'])


@router.post('/import')
async def import_worksheet(scope:Scope | None=None,file:UploadFile=File(...)):
    if not (file.filename or '').lower().endswith('.junc'):raise HTTPException(422,'Choose a .junc file.')
    content=await file.read()
    try:
        value=json.loads(content.decode('utf-8-sig'))
        if value.get('format_version')!=1 or value.get('format') not in (FORMAT,wb.FORMAT):raise ValueError('Unsupported .junc format.')
        original=value['snapshot'];data=wb.checked(original)
        if value.get('sha256')!=hashlib.sha256(wb.encode(original).encode()).hexdigest():raise ValueError('Checksum does not match.')
        if value['format']==FORMAT:
            source_scope=value['scope']
            if source_scope not in KEYS or (scope and scope!=source_scope):raise ValueError('Worksheet type does not match the selected page.')
            scope=source_scope;title=wb.Name.model_validate(value['worksheet'])
        else:
            if scope is None:raise ValueError('Choose a worksheet type to extract from this workbench.')
            title=wb.Name.model_validate(value['workbench'])
        data=subset(data,scope)
    except (UnicodeError,ValueError,TypeError,KeyError,AttributeError,RecursionError) as error:raise HTTPException(422,'Invalid worksheet: '+str(error)[:200]) from None
    with store.connection() as db:row=save_record(db,title.name,title.notes,scope,data)
    return summary(row)


def replace_page(db,data,scope,identifier=None):
    fragments,plasmids=wb.resolve_inventory(db,data,parent(db) or identifier or uuid4().hex)
    page=data['workspace'];wb.remap_assembly(page.get('draft'),fragments,plasmids)
    for design in (page.get('design') or {}).get('designs',[]):
        if design.get('backbone_id'):design['backbone_id']=plasmids[design['backbone_id']]
        for entry in design.get('entries',[]):
            if entry.get('kind')=='fragment' and entry.get('fragment_id'):entry['fragment_id']=fragments[entry['fragment_id']]
    if scope=='build':
        stocks={}
        for key,value in page.get('backboneStocks',{}).items():
            kind,_,old=key.partition(':');mapping=plasmids if kind=='plasmid' else fragments
            if old.isdigit() and int(old) in mapping:stocks[kind+':'+str(mapping[int(old)])]=value
        page['backboneStocks']=stocks
        db.execute('UPDATE build_list SET removed_at=CURRENT_TIMESTAMP WHERE user_id=? AND removed_at IS NULL',(user_id(),))
        ids={}
        for item in data['builds']:
            wb.remap_assembly(item['request'],fragments,plasmids)
            ids[item['id']]=db.execute('INSERT INTO build_list(request,user_id) VALUES(?,?)',(wb.encode(item['request']),user_id())).lastrowid
        page['activeBuildId']=ids.get(page.get('activeBuildId'))
    if scope=='compare':
        db.execute('UPDATE comparison_runs SET removed_at=CURRENT_TIMESTAMP WHERE user_id=? AND removed_at IS NULL',(user_id(),));ids={}
        for item in data['comparisons']:
            ids[item['id']]=db.execute('INSERT INTO comparison_runs(user_id,filename,source,enzyme,result,error) VALUES(?,?,?,?,?,?)',
                (user_id(),item['filename'],item['source'],item['enzyme'],wb.encode(item['result']) if item['result'] is not None else None,item['error'])).lastrowid
        view=page.get('compareView',{})
        if isinstance(view.get('jobs'),dict):view['jobs']={str(ids[int(key)]):value for key,value in view['jobs'].items() if str(key).isdigit() and int(key) in ids}
    if scope=='mrna':
        manual=(page.get('mrna') or {}).get('fragment_assembly') or {}
        for part in manual.get('parts',[]):
            if part.get('id') in fragments:part['id']=fragments[part['id']]
    workspace=wb.working(db)
    for key in KEYS[scope]:workspace.pop(key,None)
    workspace.update(page);workspace.setdefault('worksheet_ids',{})[scope]=identifier;wb.set_working(db,workspace,switch=True)


def meaningful(data,scope):
    workspace=data['workspace']
    if scope=='build':
        draft=workspace.get('draft') or {}
        return bool(data['builds'] or draft.get('fragment_ids') or draft.get('backbone_id') or draft.get('starter_fragment_id') or draft.get('nested_assemblies') or draft.get('name') not in (None,'','New assembly','Golden Gate assembly'))
    if scope=='compare':return bool(data['comparisons'])
    if scope=='mrna':
        page=workspace.get('mrna') or {};draft=page.get('draft') or {}
        return bool(page.get('job_id') or (page.get('result') or {}).get('rows') or (page.get('fragment_assembly') or {}).get('parts') or any(str(r.get('sequence','')).strip() for r in draft.get('records',[])) or draft.get('fields',{}).get('name') not in (None,'','mRNA design batch'))
    return any(item.get('entries') or item.get('backbone_id') or item.get('table_rows') or item.get('name') not in (None,'','New design') for item in (workspace.get('design') or {}).get('designs',[]))


def has_working_content(db,scope,workspace):
    if scope=='compare':
        return db.execute('SELECT 1 FROM comparison_runs WHERE user_id=? AND removed_at IS NULL LIMIT 1',(user_id(),)).fetchone() is not None
    if scope=='build' and db.execute('SELECT 1 FROM build_list WHERE user_id=? AND removed_at IS NULL LIMIT 1',(user_id(),)).fetchone():
        return True
    return meaningful({'workspace':workspace,'builds':[]},scope)


def save_draft(db,scope,data,workspace=None):
    workbench=parent(db) if workspace is None else workspace.get('workbench_id')
    db.execute('INSERT INTO worksheet_drafts(user_id,workbench_key,scope,payload) VALUES(?,?,?,?) ON CONFLICT(user_id,workbench_key,scope) DO UPDATE SET payload=excluded.payload,updated_at=CURRENT_TIMESTAMP',
        (user_id(),workbench or '',scope,wb.encode(data)))


def migrate_recovered(db):
    if store.read_only.get():return
    # Old automatic recoveries remain restorable in Archive, never duplicate again.
    rows=db.execute("SELECT * FROM saved_worksheets WHERE user_id=? AND workbench_id IS ? AND archived_at IS NULL AND name LIKE 'Recovered %' ORDER BY updated_at DESC,id",(user_id(),parent(db))).fetchall()
    for row in rows:
        if not json.loads(row['metadata']).get('automatic'):continue
        if not db.execute('SELECT 1 FROM worksheet_drafts WHERE user_id=? AND workbench_key=? AND scope=?',(user_id(),parent(db) or '',row['scope'])).fetchone():save_draft(db,row['scope'],json.loads(row['payload']))
        active=current(db,row['scope'])
        if active and active['id']==row['id']:
            save_draft(db,row['scope'],capture(db,row['scope']));set_current(db,row['scope'],None)
        db.execute('UPDATE saved_worksheets SET archived_at=CURRENT_TIMESTAMP WHERE id=?',(row['id'],))


def preserve(db,scope,workspace=None):
    if workspace is None:workspace=wb.working(db)
    record=current(db,scope,workspace);data=capture(db,scope,workspace)
    if record:save_record(db,record['name'],record['notes'],scope,data,record['id'])
    else:save_draft(db,scope,data,workspace)


def autosave(db,changed=None):
    migrate_recovered(db)
    if changed is None or any(not keys.isdisjoint(changed) for keys in KEYS.values()):
        preserve_scopes(db,wb.working(db),changed=changed)


def preserve_scopes(db,workspace,skip=None,changed=None):
    for scope in KEYS:
        if scope==skip or (changed is not None and KEYS[scope].isdisjoint(changed)):continue
        try:preserve(db,scope,workspace)
        except HTTPException as error:
            # Incomplete fields (e.g. a two-base overhang being typed) still
            # persist in user_workspaces; publish a snapshot once valid again.
            if error.status_code!=422:raise


def draft_registry(db,workspace=None):
    if workspace is None:workspace=wb.working(db)
    result={row['scope']:json.loads(row['payload']) for row in db.execute('SELECT scope,payload FROM worksheet_drafts WHERE user_id=? AND workbench_key=?',(user_id(),workspace.get('workbench_id') or ''))}
    for scope in KEYS:
        if not current(db,scope,workspace):result[scope]=capture(db,scope,workspace)
    return result


@router.post('/draft/open')
def open_draft(payload:New):
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE');migrate_recovered(db)
        if current(db,payload.scope):
            preserve(db,payload.scope)
            row=db.execute('SELECT payload FROM worksheet_drafts WHERE user_id=? AND workbench_key=? AND scope=?',(user_id(),parent(db) or '',payload.scope)).fetchone()
            data=wb.checked(json.loads(row['payload'])) if row else empty(payload.scope)
            replace_page(db,data,payload.scope)
    return {'view':payload.scope}


def empty(scope):return {'workspace':{'view':scope},'inventory':{'fragments':[],'plasmids':[]},'builds':[],'comparisons':[]}


@router.post('/{identifier}/open')
def open_worksheet(identifier:str):
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE');target=owned(db,identifier)
        if target['workbench_id']!=parent(db):raise HTTPException(409,'Open the owning workbench first.')
        active=current(db,target['scope'])
        if active and active['id']==identifier:return {'view':target['scope']}
        preserve(db,target['scope']);replace_page(db,wb.checked(json.loads(target['payload'])),target['scope'],identifier)
    return {'view':target['scope']}


@router.post('/new')
def new_worksheet(payload:New):
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE');record=current(db,payload.scope)
        if record:save_record(db,record['name'],record['notes'],payload.scope,capture(db,payload.scope),record['id'])
        elif not payload.discard_unsaved and meaningful(capture(db,payload.scope),payload.scope):raise HTTPException(409,'Save this worksheet or choose Start without saving.')
        replace_page(db,empty(payload.scope),payload.scope)
        save_draft(db,payload.scope,capture(db,payload.scope))
    return {'view':payload.scope,'autosaved':record['id'] if record else None}


@router.delete('/{identifier}')
def archive_worksheet(identifier:str):
    with store.connection() as db:
        db.execute('BEGIN IMMEDIATE');record=owned(db,identifier)
        active=current(db,record['scope'])
        if active and active['id']==identifier:save_record(db,record['name'],record['notes'],record['scope'],capture(db,record['scope']),identifier)
        db.execute('UPDATE saved_worksheets SET archived_at=CURRENT_TIMESTAMP WHERE id=?',(identifier,))
        if current(db,record['scope']) is None:
            data=wb.working(db);data.setdefault('worksheet_ids',{}).pop(record['scope'],None);wb.set_working(db,data)
    return {'archived':identifier}


@router.post('/{identifier}/restore')
def restore_worksheet(identifier:str):
    with store.connection() as db:
        row=db.execute('SELECT * FROM saved_worksheets WHERE id=? AND user_id=?',(identifier,user_id())).fetchone()
        if not row:raise HTTPException(404,'Worksheet not found.')
        metadata=json.loads(row['metadata'])
        # An explicitly restored recovery is now a user-selected saved sheet.
        metadata['automatic']=False
        db.execute('UPDATE saved_worksheets SET archived_at=NULL,metadata=? WHERE id=?',(wb.encode(metadata),identifier))
    return {'restored':identifier}
