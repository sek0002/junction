'use strict';
(()=>{
  const el=id=>document.getElementById('msg-'+id), dialog=document.getElementById('messages');
  const labels={build:'Assembly',design:'Design',compare:'Compare',mrna:'mRNA',workbench:'Workbench'};
  const drafts=new Map(),date=new Intl.DateTimeFormat(undefined,{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
  let people=[],peer=null,revision=0,first=0,last=0,reading=0,sending=false,loading=false;
  const node=(tag,text,cls)=>{
    const n=document.createElement(tag);if(cls)n.className=cls;if(text!=null)n.textContent=text;return n;
  };
  const status=text=>{el('status').textContent=text;};
  async function request(path,body){
    const r=await fetch(path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    if(!r.ok){
      const problem=await r.json().catch(()=>({}));
      throw Error(typeof problem.detail==='string'?problem.detail:'Could not complete this request.');
    }
    return r.json();
  }
  let newest=null,noticeTimer,noticeSender=null;
  function dismissNotice(){
    clearTimeout(noticeTimer);
    el('notice').hidden=true;
    noticeSender=null;
  }
  let shownRelease=0,readRelease=0;
  function renderUpdate(release){
    if(!release)return;
    if(!release.show_banner)readRelease=Math.max(readRelease,release.id);
    if(release.id<=readRelease){
      el('update').hidden=true;
      return;
    }
    if(shownRelease===release.id)return;
    shownRelease=release.id;
    el('version').textContent='v'+release.version;
    el('highlights').replaceChildren(...release.notes.map(note=>node('li',note)));
    el('update-error').textContent='';
    el('update').hidden=false;
    // A URL fragment can scroll past the banner as the landing view loads.
    if(newest===null)window.JunctionHomeController?.onReady(()=>{
      const banner=el('update');
      if(!banner.hidden&&banner.getBoundingClientRect().top<0)window.scrollTo({top:0,behavior:'instant'});
    });
  }
  el('update-dismiss').onclick=async()=>{
    const through=shownRelease;
    el('update-dismiss').disabled=true;
    try{
      await request('/api/messages/updates/'+through+'/dismiss',{});
      readRelease=Math.max(readRelease,through);
      if(shownRelease===through)el('update').hidden=true;
      await refresh();
    }catch(error){
      el('update-error').textContent='Could not mark this update as read. Please try again.';
    }finally{el('update-dismiss').disabled=false;}
  };
  el('history').onclick=()=>openInbox(0);
  function updateInbox({count,latest,release}){
    renderUpdate(release);
    el('badge').hidden=!count;el('badge').textContent=count>99?'99+':count;
    const label=count?'Messages · '+count+' unread':'Messages';
    el('open').title=label;el('open').setAttribute('aria-label',label);
    // Establish a baseline at sign-in without replaying old notifications.
    const incoming=newest!==null&&latest&&latest.id>newest;
    newest=Math.max(newest||0,latest?.id||0);
    if(!latest)dismissNotice();
    if(!incoming||peer?.id===latest.sender_id)return;
    dismissNotice();
    noticeSender=latest.sender_id;
    (dialog.open?dialog:document.body).append(el('notice'));
    el('notice-avatar').textContent=latest.username[0].toUpperCase();
    el('notice').hidden=false;
    el('notice-title').textContent=latest.username;
    el('preview').textContent=latest.preview;
    noticeTimer=setTimeout(dismissNotice,8000);
  }
  function renderPeople(){
    const query=el('search').value.trim().toLowerCase(),host=el('people');
    const focus=document.activeElement?.dataset.peer;
    host.replaceChildren();
    for(const user of people){
      if(!user.username.toLowerCase().includes(query))continue;
      const button=node('button',null,'msg-person');
      button.type='button';button.dataset.peer=user.id;
      button.setAttribute('aria-pressed',String(peer?.id===user.id));
      button.append(user.system?el('update').querySelector('.msg-system-avatar').cloneNode(true):
        node('span',user.username[0].toUpperCase(),'msg-avatar'));
      const info=node('span');info.append(node('strong',user.username),
        node('small',user.preview||'Start a conversation'));button.append(info);
      if(user.unread)button.append(node('span',user.unread,'msg-count'));
      button.onclick=()=>select(user);host.append(button);
      if(String(user.id)===focus)button.focus({preventScroll:true});
    }
    if(!host.children.length)host.append(node('p',query?'No matching users.':'No other users available.','muted'));
  }
  function setPeer(){
    el('name').textContent=peer.username;
    el('state').textContent=peer.system?'Junction updates · Read only':peer.available?'':'This account is unavailable';
    el('compose').hidden=!peer.available;
  }
  async function contacts(){
    const data=await request('/api/messages/contacts');
    if(!dialog.open)return;
    people=data.items;
    updateInbox(data.inbox);
    if(peer){peer=people.find(p=>p.id===peer.id)||{...peer,available:false};setPeer();}
    renderPeople();
  }
  function messageRow(item){
    const mine=item.sender_id===JunctionAccount.user.id;
    const row=node('article',null,mine?'msg-row msg-mine':'msg-row');
    if(peer.system){
      row.classList.add('msg-release');
      const list=node('ul');
      list.append(...item.notes.map(note=>node('li',note)));
      row.append(node('strong','Junction v'+item.version),list);
    }else if(item.body)row.append(node('p',item.body));
    if(item.attachment_scope){
      const card=node('div',null,'msg-card');
      card.append(node('small',labels[item.attachment_scope]+(item.attachment_scope==='workbench'?'':' worksheet')),
        node('strong',item.attachment_name));
      if(!mine){
        const save=node('button',item.saved_id?'Copy saved':'Save a copy','compact secondary');
        save.type='button';save.disabled=!!item.saved_id;
        save.onclick=async()=>{
          save.disabled=true;
          try{
            const copy=await request('/api/messages/'+item.id+'/save',{});
            save.textContent='Copy saved';
            status(copy.scope==='workbench'?'Copy saved in Workbenches.':'Worksheet saved in your current workbench.');
            window.dispatchEvent(new CustomEvent('junction-attachment-saved',{detail:copy}));
          }catch(error){save.disabled=false;status(error.message);}
        };
        card.append(save);
      }
      row.append(card);
    }
    const stamp=node('time',date.format(new Date(item.created_at)));stamp.dateTime=item.created_at;
    row.append(stamp);return row;
  }
  function atEnd(){
    const box=el('scroll');return box.scrollHeight-box.scrollTop-box.clientHeight<40;
  }
  async function receipt(){
    if(!peer||!last||reading>=last||!dialog.open||document.hidden||!atEnd())return;
    const id=peer.id,limit=last,rev=revision;
    reading=limit;
    try{
      await request('/api/messages/thread/'+id+'/read',{through:limit});
      if(rev===revision)await contacts();
    }catch(error){if(rev===revision){reading=0;status(error.message);}}
  }
  async function load(older=false){
    if(!peer||loading)return;
    const rev=revision,box=el('scroll'),log=el('log');
    loading=true;
    try{
      const query=older?'?before='+first:last?'?after='+last:'';
      const data=await request('/api/messages/thread/'+peer.id+query);
      if(rev!==revision||!dialog.open)return;
      const atBottom=!last||atEnd(),height=box.scrollHeight;
      if(!last||older)el('earlier').hidden=!data.more;
      if(data.items.length){
        el('empty')?.remove();
        const rows=data.items.map(messageRow);
        if(older){log.prepend(...rows);box.scrollTop+=box.scrollHeight-height;}
        else{log.append(...rows);if(atBottom)box.scrollTop=box.scrollHeight;}
        if(!first||older)first=data.items[0].id;
        if(!older)last=data.items.at(-1).id;
      }else if(!last&&!el('empty')){
        const empty=node('p','No messages yet. Say hello or attach a saved copy.','muted');
        empty.id='msg-empty';log.append(empty);
      }
      if(!older)await receipt();
    }catch(error){if(rev===revision)status(error.message);}
    finally{if(rev===revision)loading=false;}
  }
  // Keep the picker local so searching never sends drafts or keystrokes off device.
  const emojiGroups={
    'Smileys':[
      '😀 Grinning face','😄 Happy smile','😂 Tears of joy laugh','🤣 Rolling on the floor laughing',
      '😊 Smiling face blush','🥰 Smiling face with hearts','😍 Heart eyes','😎 Cool sunglasses',
      '😉 Wink','😅 Nervous smile sweat','🥳 Party face','😇 Innocent angel','🤩 Star struck',
      '🤔 Thinking','🫡 Salute','🤗 Hug','🤭 Giggle','😮 Surprised','😬 Grimace','🙃 Upside down',
      '😴 Sleepy','😢 Sad tear','😭 Crying','😤 Frustrated'
    ],
    'Gestures':[
      '👍 Thumbs up yes','👎 Thumbs down no','👋 Wave hello','👏 Clap applause','🙌 Raised hands hooray',
      '🙏 Thank you please','🤞 Fingers crossed luck','👌 OK hand','✌️ Peace victory','🤝 Handshake agree',
      '💪 Strong flex','🫶 Heart hands','🤟 Love you','🤙 Call me','👀 Eyes look','👆 Point up'
    ],
    'Hearts & celebrations':[
      '❤️ Red heart','🧡 Orange heart','💛 Yellow heart','💚 Green heart','💙 Blue heart','💜 Purple heart',
      '🩷 Pink heart','💕 Two hearts','🎉 Party popper celebration','🎊 Confetti','🎂 Birthday cake',
      '🏆 Trophy winner','🌟 Star','✨ Sparkles','🔥 Fire','🚀 Rocket'
    ],
    'Work & lab':[
      '✅ Check mark done','❌ Cross no','⚠️ Warning','❓ Question','💡 Idea bulb','📌 Pin','⏳ Waiting hourglass',
      '☕ Coffee','🧬 DNA','🔬 Microscope','🧪 Test tube','🧫 Petri dish','🥼 Lab coat','📊 Chart data',
      '📄 Document worksheet','💻 Laptop computer'
    ]
  };
  const emojiPanel=el('emojis'),emojiToggle=el('emoji'),emojiSearch=el('emoji-search'),composer=el('text');
  function closeEmojis(){
    emojiPanel.hidden=true;
    emojiToggle.setAttribute('aria-expanded','false');
  }
  function insertEmoji(symbol){
    const start=composer.selectionStart,end=composer.selectionEnd;
    if(composer.value.length-(end-start)+symbol.length>composer.maxLength){
      status('Shorten your message before adding another emoji.');
      return;
    }
    composer.setRangeText(symbol,start,end,'end');
    composer.dispatchEvent(new Event('input',{bubbles:true}));
    closeEmojis();
    composer.focus();
  }
  function renderEmojis(){
    const host=el('emoji-list'),query=emojiSearch.value.trim().toLowerCase();
    host.replaceChildren();
    for(const [group,items] of Object.entries(emojiGroups)){
      const grid=node('div',null,'msg-emoji-grid');
      for(const item of items){
        if(!(group+' '+item).toLowerCase().includes(query))continue;
        const [symbol,...words]=item.split(' ');
        const button=node('button',symbol);
        button.type='button';button.title=words.join(' ');button.setAttribute('aria-label',button.title);
        button.onclick=()=>insertEmoji(symbol);
        grid.append(button);
      }
      if(grid.childElementCount)host.append(node('strong',group),grid);
    }
    if(!host.childElementCount)host.append(node('p','No matching emojis.','muted'));
    host.scrollTop=0;
  }
  emojiToggle.onclick=()=>{
    if(!emojiPanel.hidden){closeEmojis();return;}
    emojiSearch.value='';renderEmojis();emojiPanel.hidden=false;
    emojiToggle.setAttribute('aria-expanded','true');
    if(!matchMedia('(pointer: coarse)').matches)emojiSearch.focus();
  };
  emojiSearch.oninput=renderEmojis;
  emojiSearch.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing){
      e.preventDefault();
      el('emoji-list').querySelector('button')?.click();
    }
  };
  dialog.addEventListener('keydown',e=>{
    if(e.key==='Escape'&&!emojiPanel.hidden){
      e.preventDefault();closeEmojis();emojiToggle.focus();
    }
  });
  for(const type of ['pointerdown','focusin'])dialog.addEventListener(type,e=>{
    if(!emojiPanel.hidden&&!emojiPanel.contains(e.target)&&!emojiToggle.contains(e.target))closeEmojis();
  });
  function attach(show){
    el('attach').hidden=!show;el('paperclip').setAttribute('aria-expanded',String(show));
    if(!show)el('file').replaceChildren(new Option('No attachment',''));
    el('hint').textContent='';
  }
  function select(user){
    if(sending)return;
    revision++;loading=false;
    if(peer)drafts.set(peer.id,el('text').value);
    peer=user;first=last=reading=0;
    status('');closeEmojis();attach(false);
    dialog.classList.toggle('msg-active',!!peer);
    el('welcome').hidden=!!peer;el('chat').hidden=!peer;
    el('log').replaceChildren();el('earlier').hidden=true;
    renderPeople();
    if(!peer)return;
    el('text').value=drafts.get(peer.id)||'';
    setPeer();load();
    if(peer.id===noticeSender)dismissNotice();
    if(peer.available)el('text').focus();
  }
  el('paperclip').onclick=async()=>{
    if(!el('attach').hidden){attach(false);return;}
    const rev=revision;
    attach(true);el('hint').textContent='Loading saved items…';
    try{
      const [sheets,benches]=await Promise.all([request('/api/worksheets/library'),request('/api/workbenches')]);
      if(rev!==revision||el('attach').hidden)return;
      const picker=el('file');
      picker.replaceChildren(new Option('No attachment',''));
      for(const [kind,label,items] of [['worksheet','Worksheets in this workbench',sheets.items],['workbench','Saved workbenches',benches.items]]){
        if(!items.length)continue;
        const group=node('optgroup');group.label=label;
        for(const item of items)group.append(new Option((item.scope?labels[item.scope]+' · ':'')+item.name,kind+':'+item.id));
        picker.append(group);
      }
      picker.onchange();picker.focus();
    }catch(error){el('hint').textContent=error.message;}
  };
  el('file').onchange=()=>{
    const picker=el('file');
    el('hint').textContent=picker.value.startsWith('workbench:')?
      'Shares the entire saved workbench, including its worksheets, drafts and comparison files.':
      picker.value?'Includes worksheet data, notes and referenced inventory.':
      picker.options.length===1?'Save a worksheet or workbench first.':'Only the saved version will be sent.';
  };
  el('compose').onsubmit=async event=>{
    event.preventDefault();
    if(!peer||!peer.available||sending)return;
    closeEmojis();
    const body=el('text').value.trim(),[kind,id]=el('file').value.split(':');
    if(!body&&!id){status('Write a message or choose a saved item.');return;}
    const rev=revision;
    sending=true;status('');
    const controls=[...el('compose').elements];controls.forEach(c=>c.disabled=true);
    try{
      const payload={body};if(id)payload[kind+'_id']=id;
      await request('/api/messages/thread/'+peer.id,payload);
      if(rev!==revision)return;
      el('text').value='';drafts.delete(peer.id);attach(false);
      el('scroll').scrollTop=el('scroll').scrollHeight;
      await load();await contacts();
    }catch(error){status(error.message);}
    finally{sending=false;controls.forEach(c=>c.disabled=false);if(!dialog.open)select(null);else if(rev===revision)el('text').focus();}
  };
  el('text').onkeydown=e=>{
    if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();el('compose').requestSubmit();}
  };
  async function openInbox(sender=null){
    if(JunctionAccount.viewing||sending)return;
    dismissNotice();
    if(!dialog.open)dialog.showModal();
    status('');el('search').value='';
    try{
      await contacts();
      if(!dialog.open)return;
      const target=people.find(p=>p.id===sender);
      if(target)select(target);
      else el('search').focus();
    }catch(e){status(e.message);}
  }
  el('floating').append(el('open').querySelector('svg').cloneNode(true));
  el('floating').onclick=()=>openInbox();
  el('dismiss').onclick=dismissNotice;
  el('jump').onclick=()=>openInbox(noticeSender);
  el('open').onclick=()=>openInbox();
  el('back').onclick=()=>select(null);
  el('search').oninput=renderPeople;
  el('close').onclick=()=>dialog.close();
  el('earlier').onclick=()=>load(true);
  el('scroll').onscroll=()=>receipt();
  let timer;
  async function refresh(){
    clearTimeout(timer);
    if(JunctionAccount.viewing||document.hidden)return;
    try{
      if(dialog.open){await contacts();await load();}
      else{
        const inbox=await request('/api/messages/unread');
        if(!dialog.open)updateInbox(inbox);
      }
    }catch(error){if(dialog.open)status(error.message);}
    clearTimeout(timer);
    timer=setTimeout(refresh,5000);
  }
  JunctionAccount.ready.then(()=>{
    if(JunctionAccount.viewing)return;
    document.addEventListener('visibilitychange',refresh);
    dialog.addEventListener('close',()=>{
      dismissNotice();
      if(!sending)select(null);
      refresh();
    });
    refresh();
  }).catch(()=>{});
})();
