'use strict';
(()=>{
  const byId=id=>document.getElementById(id),dialog=byId('account-dialog');let currentUser=null;
  const params=new URLSearchParams(location.search),viewAs=params.get('view_as');
  const viewedBench=params.get('bench'),viewedSheet=params.get('sheet');
  let snapshot=null;
  function inspect({bench=viewedBench,sheet,scope='workbenches'}){
    const query=new URLSearchParams({view_as:viewAs});
    if(bench)query.set('bench',bench);
    if(sheet)query.set('sheet',sheet);
    location.assign('/?'+query+'#'+scope);
  }
  // Use a saved snapshot in this tab only. The owner's selection remains untouched.
  function project(url,data){
    if(!snapshot)return data;
    const {pathname,searchParams}=new URL(url,location.href),scope=searchParams.get('scope');
    const {bench,sheets,active,workspace}=snapshot;
    if(pathname==='/api/workspace'&&scope==='shell'){
      data.data.worksheet_ids={...data.data.worksheet_ids,...active};
      if(bench)data.data.workbench_id=bench.id;
      if(workspace.draft){data.enzyme=workspace.draft.enzyme;data.assembly_name=workspace.draft.name;}
    }else if(pathname==='/api/workspace'&&(bench||snapshot.scope===scope)){
      data.data=workspace;
    }else if(pathname==='/api/worksheets'&&!searchParams.has('archived')){
      if(bench)data.items=sheets.filter(item=>item.scope===scope);
      if(bench||snapshot.scope===scope)data.current=data.items.find(item=>item.id===active[scope])||null;
    }else if(pathname==='/api/workbenches'&&bench){
      data.current=bench;data.counts=bench.metadata;
    }
    return data;
  }
  function snapshotData(url){
    if(!snapshot)return;
    if(url==='/api/build-list')return snapshot.builds;
    if(url==='/api/workspace/comparisons')return snapshot.comparisons;
    if(snapshot.bench&&url==='/api/worksheets/library')return {items:snapshot.sheets};
    if(snapshot.bench&&url.startsWith('/api/build-list/exports'))return {items:[]};
  }
  async function beginView(){
    document.documentElement.classList.add('view-as');
    byId('view-bar').hidden=false;
    // Keep filters, tabs and worksheet navigation usable while locking edit fields.
    const edits='#enzyme,#backbone,#slot,#design-enzyme,#design-slot,#design-backbone,'+
      '#assembly-name,#design-name,#compare-enzyme,#reaction-subpanel input,#reaction-subpanel select,'+
      '#mrna-records input,#mrna-records textarea,#mrna-records select,#design-table-panel input,'+
      '#design-table-panel textarea,#design-table-panel select,#build [data-build-setting]';
    function lock(root){
      for(const field of root.querySelectorAll(edits))field.disabled=true;
    }
    lock(document);
    new MutationObserver(changes=>{
      for(const change of changes)for(const child of change.addedNodes){
        if(child.nodeType!==1)continue;
        if(child.matches(edits))child.disabled=true;
        lock(child);
      }
    }).observe(document.querySelector('main'),{subtree:true,childList:true});
    for(const type of ['dragstart','drop'])document.addEventListener(type,e=>{
      e.preventDefault();e.stopImmediatePropagation();
    },true);
    byId('view-who').textContent='Viewing '+currentUser.username+' · Read only';
    byId('view-exit').textContent='Return to '+currentUser.viewed_by;
    byId('view-live').hidden=!(viewedBench||viewedSheet);
    byId('view-live').onclick=()=>inspect({bench:null});
    if(viewedBench||viewedSheet){
      const query=new URLSearchParams();
      if(viewedBench)query.set('workbench',viewedBench);
      if(viewedSheet)query.set('sheet',viewedSheet);
      try{snapshot=await request('/api/view/snapshot?'+query);}
      catch(error){
        byId('view-who').textContent+=' · '+error.message;
        location.hash='workbenches';
      }
    }
  }
  const originalFetch=window.fetch.bind(window);
  window.fetch=async(input,options={})=>{
    const url=new URL(typeof input==='string'?input:input.url||input.href,location.href),local=url.origin===location.origin&&url.pathname.startsWith('/api/');
    if(local&&(currentUser||viewAs!==null)){const headers=new Headers(options.headers||(typeof input==='object'?input.headers:undefined));if(viewAs!==null)headers.set('X-Junction-View-As',viewAs);
      if(currentUser)headers.set('X-Junction-User',String(currentUser.id));options={...options,headers};}
    const response=await originalFetch(input,options);
    if(local&&url.pathname!=='/api/auth/login'&&response.status===401)location.replace('/login');
    if(local&&response.headers.get('X-Junction-Account-Changed'))location.reload();
    return response;
  };
  const status=(message,error=false)=>{byId('account-status').textContent=message;byId('account-status').classList.toggle('auth-error',error);};
  async function request(url,body,method='POST'){
    const response=await fetch(url,body===undefined?{}:{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!response.ok){const result=await response.json();throw Error(typeof result.detail==='string'?result.detail:'Check the account details.');}
    return response.json();
  }
  const rights={can_upload:'Uploads',can_edit:'Edit library',can_archive:'Archive',can_manage_rules:'Default rules'};
  const node=(tag,text,className)=>{const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;};
  function acceptUser(user){
    currentUser=user;byId('account-open').setAttribute('aria-label','Account · '+user.username);byId('account-open').title='Account · '+user.username;
    byId('account-workspace').textContent=user.username+' · Personal sandbox';byId('admin-users').hidden=!user.is_admin;
    byId('account-rights').textContent=user.is_admin?'Admin · Full library access':Object.entries(rights).filter(([key])=>user[key]).map(([,label])=>label).join(' · ')||'Read-only library';
    window.dispatchEvent(new CustomEvent('junction-user',{detail:user}));
  }
  async function updateUser(user,changes){
    try{const saved=await request('/api/auth/users/'+user.id,changes,'PATCH');if(saved.id===currentUser.id){acceptUser(saved);if(!saved.is_admin)dialog.close();}await loadUsers();status('Account updated.');}
    catch(e){status(e.message,true);await loadUsers();}
  }
  let activityNext=null;
  async function loadActivity(append=false){
    const query=new URLSearchParams(),id=byId('activity-user').value;if(id)query.set('user_id',id);if(append&&activityNext)query.set('before',activityNext);
    try{const result=await request('/api/auth/activity?'+query);if(!append)byId('activity-body').replaceChildren();
      for(const item of result.items){const row=node('tr');for(const value of [new Date(item.created_at).toLocaleString(),item.username,item.action+' '+item.target,item.status])row.append(node('td',value));row.cells[0].dataset.sortValue=String(Date.parse(item.created_at));byId('activity-body').append(row);}
      activityNext=result.next;byId('activity-more').hidden=!activityNext;byId('activity-empty').hidden=!!byId('activity-body').children.length;
    }catch(e){status(e.message,true);}
  }
  async function loadUsers(){
    if(!currentUser?.is_admin)return;
    const users=await request('/api/auth/users?include_deleted='+byId('show-deleted-users').checked);byId('account-users').replaceChildren();
    const previous=byId('activity-user').value;byId('activity-user').replaceChildren(new Option('All users',''));for(const user of users)byId('activity-user').add(new Option(user.username+(user.deleted_at?' (deleted)':''),user.id));byId('activity-user').value=previous;
    for(const user of users){
      const row=node('article',undefined,'account-user'),heading=node('div',undefined,'account-user-heading'),info=node('div');info.append(node('b',user.username),node('small',(user.is_admin?'Admin':'User')+' · '+(user.deleted_at?'Deleted':user.active?'Active':'Disabled')));
      const controls=node('div',undefined,'button-row');
      const button=(text,handler)=>{const b=node('button',text,'secondary compact');b.type='button';b.onclick=handler;controls.append(b);return b;};
      if(user.active&&!user.deleted_at&&user.id!==currentUser.id){
        button('View as',async()=>{
          try{await window.JunctionSandbox?.flush();location.assign('/?view_as='+user.id+'#workbenches');}
          catch(e){status(e.message,true);}
        }).title='View '+user.username+' in read-only mode';
      }
      button('Activity',()=>{byId('activity-user').value=String(user.id);byId('activity-section').open=true;loadActivity().then(()=>byId('activity-section').scrollIntoView({block:'start',behavior:'smooth'}));});
      if(user.deleted_at){button('Restore',async()=>{try{await request('/api/auth/users/'+user.id+'/restore',{});await loadUsers();status('Restored. Enable the account to allow sign-in.');}catch(e){status(e.message,true);}});}
      else{
        button('Reset PIN',()=>{byId('reset-user-id').value=user.id;byId('reset-user-name').textContent=user.username;byId('admin-new-pin').value='';byId('reset-pin-form').classList.remove('hidden');byId('admin-new-pin').focus();});
        const active=button(user.active?'Disable':'Enable',()=>updateUser(user,{active:!user.active}));active.disabled=user.id===currentUser.id;
        const remove=button('Delete',async()=>{if(remove.dataset.confirm!=='yes'){remove.dataset.confirm='yes';remove.textContent='Delete account?';return;}try{await request('/api/auth/users/'+user.id,{},'DELETE');await loadUsers();status('Account deleted. Its sandbox and activity are retained.');}catch(e){status(e.message,true);}});remove.classList.add('delete-user');remove.disabled=user.id===currentUser.id;
      }
      heading.append(info,controls);row.append(heading);
      if(!user.deleted_at){const permissions=node('div',undefined,'account-permissions'),label=node('label','Role'),role=node('select');role.setAttribute('aria-label','Role for '+user.username);role.add(new Option('User','user'));role.add(new Option('Admin','admin'));role.value=user.is_admin?'admin':'user';role.onchange=()=>updateUser(user,{is_admin:role.value==='admin'});label.append(role);permissions.append(label);
        for(const[key,text]of Object.entries(rights)){const l=node('label',undefined,'account-right'),check=node('input');check.type='checkbox';check.checked=user.is_admin||user[key];check.disabled=user.is_admin;check.setAttribute('aria-label',text+' for '+user.username);check.onchange=()=>updateUser(user,{[key]:check.checked});l.append(check,node('span',text));permissions.append(l);}row.append(permissions);}
      byId('account-users').append(row);
    }
  }
  byId('account-open').onclick=async()=>{status('');byId('change-pin-form').reset();byId('reset-pin-form').classList.add('hidden');dialog.showModal();try{const result=await request('/api/auth/session');acceptUser(result.user);if(currentUser.is_admin){await loadUsers();if(byId('activity-section').open)await loadActivity();}}catch(e){status(e.message,true);}};
  byId('account-close').onclick=()=>dialog.close();
  byId('logout').onclick=async()=>{try{await window.JunctionSandbox?.flush();await request('/api/auth/logout',{});location.replace('/login');}catch(e){status(e.message,true);}};
  byId('change-pin-form').onsubmit=async event=>{event.preventDefault();const button=event.submitter;button.disabled=true;try{if(byId('new-pin').value!==byId('confirm-pin').value)throw Error('New PINs do not match.');await window.JunctionSandbox?.flush();await request('/api/auth/pin',{current_pin:byId('current-pin').value,new_pin:byId('new-pin').value});event.target.reset();location.replace('/login');}catch(e){status(e.message,true);}finally{button.disabled=false;}};
  byId('create-user-form').onsubmit=async event=>{event.preventDefault();const button=event.submitter;button.disabled=true;try{const permissions=Object.fromEntries(Object.keys(rights).map(key=>[key,byId('new-'+key).checked]));await request('/api/auth/users',{username:byId('new-username').value.trim(),pin:byId('user-pin').value,is_admin:byId('new-user-role').value==='admin',...permissions});event.target.reset();await loadUsers();status('User created.');}catch(e){status(e.message,true);}finally{button.disabled=false;}};
  byId('reset-pin-form').onsubmit=async event=>{event.preventDefault();const button=event.submitter;button.disabled=true;try{await window.JunctionSandbox?.flush();const id=Number(byId('reset-user-id').value);await request('/api/auth/users/'+id,{pin:byId('admin-new-pin').value},'PATCH');event.target.reset();event.target.classList.add('hidden');if(id===currentUser.id){location.replace('/login');return;}status('PIN reset.');}catch(e){status(e.message,true);}finally{button.disabled=false;}};
  byId('show-deleted-users').onchange=loadUsers;byId('activity-user').onchange=()=>loadActivity();byId('activity-refresh').onclick=()=>loadActivity();byId('activity-more').onclick=()=>loadActivity(true);byId('activity-section').ontoggle=()=>{if(byId('activity-section').open)loadActivity();};
  const ready=request('/api/auth/session').then(async result=>{
    acceptUser(result.user);
    if(result.user.read_only)await beginView();
    return result.user;
  });
  ready.catch(e=>{
    status(e.message,true);
    if(viewAs!==null){
      document.documentElement.classList.add('view-denied');
      byId('view-bar').hidden=false;byId('view-who').textContent=e.message;
      byId('view-exit').textContent='Return to my account';
    }
  });
  window.JunctionAccount={ready,inspect,project,snapshotData,get viewing(){return viewAs!==null;},get user(){return currentUser;},allowed:right=>!!currentUser&&(currentUser.is_admin||currentUser[right])};
})();
