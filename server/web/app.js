'use strict';
const $=q=>document.querySelector(q), $$=q=>[...document.querySelectorAll(q)], root=$('#app'), dlg=$('#dialog');
const e=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const I=(name,size=18)=>`<svg class="i" aria-hidden="true" width="${size}" height="${size}"><use href="/admin/icons.svg#${name}"/></svg>`;
const logo=`<div class="logo"><img src="/admin/logo.svg" alt=""><span>Squad Voice<small>服务端控制台</small></span></div>`;
const btn=(text,icon,act,cl='',id='')=>`<button type="button" class="btn ${cl}" data-act="${act}" data-id="${e(id)}">${icon?I(icon,17):''}${text}</button>`;
const link=(text,act,id='',ico='ChevronRight')=>`<button type="button" class="link" data-act="${act}" data-id="${e(id)}">${text}${I(ico,15)}</button>`;
const ic=(act,name,tip,id='',cl='')=>`<button type="button" class="ic ${cl}" title="${e(tip)}" aria-label="${e(tip)}" data-act="${act}" data-id="${e(id)}">${I(name,17)}</button>`;
const tag=(label,style='')=>`<span class="tag ${style}">${label}</span>`;
const title=(h,tools='',hint='')=>`<div class="title"><div><h1>${h}</h1>${hint?`<p>${hint}</p>`:''}</div><div class="tools">${tools}</div></div>`;
const head=(h,right='')=>`<div class="panelhead"><h2>${h}</h2>${right}</div>`;
const mini=(name,cl='')=>`<span class="mini-icon ${cl}">${I(name,20)}</span>`;
const note=(txt,cl='')=>`<div class="notice ${cl}">${I(cl==='warn'?'CircleAlert':cl==='success'?'CircleCheck':'Info',16)}<div>${txt}</div></div>`;
const empty=(icon,text,more='')=>`<div class="empty">${mini(icon)}<b>${text}</b>${more}</div>`;
const opts=(obj,x)=>Object.entries(obj).map(([k,v])=>`<option value="${e(k)}" ${x==k?'selected':''}>${e(v)}</option>`).join('');
const input=(id,value='',attr='')=>`<input name="${id}" value="${e(value)}" ${attr}>`;
const field=(label,body,hint='')=>`<label class="field"><span>${label}</span>${body}${hint?`<small>${hint}</small>`:''}</label>`;
const pass=(id,attr='')=>`<div class="passbox"><input name="${id}" type="password" maxlength="128" autocomplete="new-password" ${attr}>${ic('eye','Eye','显示或隐藏密码')}</div>`;
const passTip='9–128 个字符，至少包含大小写字母、数字、符号中的两类。';
const status=(on,a='已启用',b='已停用')=>`<span class="status ${on?'':'off'}"><i class="dot"></i>${on?a:b}</span>`;
const prop=(k,v)=>`<div class="prop"><span>${k}</span><b>${v}</b></div>`;
const submit=(text,cl='primary')=>`<button class="btn ${cl}" type="submit">${text}</button>`;
const win=`<span class="win-icon"><span class="win"><i></i><i></i><i></i><i></i></span></span>`;
const routes={home:['服务概览','LayoutDashboard'],members:['成员管理','Users'],channels:['频道管理','Radio'],updates:['客户端更新','Package'],settings:['服务器设置','Settings'],logs:['操作日志','History']};
const roles={owner:'总管理',recursive:'递归管理',channel:'频道管理',member:'普通成员'};
const categories={member:'成员',channel:'频道',release:'客户端',system:'系统'};
const icons={member:'Users',channel:'Radio',release:'Package',system:'Settings'};
const role=m=>`<span class="role ${m.role}">${m.role==='member'?'':I(({owner:'Crown',recursive:'GitFork',channel:'ShieldCheck'})[m.role],14)}${roles[m.role]}</span>`;
const colors=['#7468d9','#cc8750','#4c8ad6','#329787','#bd6595','#ae8a47'];
function avatar(m,tiny=false){
 const j=({owner:0,liuxian:1,xinggui:2,luanli:3,yunxiu:4})[m.username];
 const color=colors[Number.isInteger(j)?j:m.name.codePointAt(0)%colors.length];
 return `<span class="avatar ${tiny?'tiny':''}" style="--av:${color}" title="${e(m.name)}">${e([...m.name][0])}</span>`;
}
const stamp=(n,full=false)=>new Date(n).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',hour12:false,...(full?{year:'numeric',month:'2-digit',day:'2-digit'}:{}),hour:'2-digit',minute:'2-digit',second:'2-digit'});
const bytes=n=>n<1024?n+' B':n<1048576?(n/1024).toFixed(1)+' KiB':(n/1048576).toFixed(2)+' MiB';
const toggle=(on,act,label)=>`<button type="button" class="switch" role="switch" data-act="${act}" aria-checked="${on}" aria-label="${label}"></button>`;
let state=null,cfg,active,actor,page='home',lastSync=0,formAction,revision,filter={},requestId=0;
let pending=false;
function setState(s){state=s;cfg=s.config;active=cfg.packages.find(x=>x.id===cfg.active);actor=s.members.find(x=>x.role==='owner');lastSync=Date.now()}
function toast(msg,error=false){const t=document.createElement('div');t.className='toast'+(error?' error':'');t.innerHTML=I(error?'CircleAlert':'CircleCheck',18)+e(msg);$('#toasts').append(t);setTimeout(()=>t.remove(),3500)}
async function api(path,body={},rev=null){
 const form=body instanceof FormData;
 const headers={'X-SV-Console':'1'};
 if(!form)headers['Content-Type']='application/json';
 if(rev!==null)headers['X-Revision']=String(rev);
 let r;try{r=await fetch('/admin/api/'+path,{method:'POST',headers,body:form?body:JSON.stringify(body)})}catch{throw Error('服务器未响应，请检查运行状态。')}
 let data;try{data=await r.json()}catch{throw Error('请求未完成，请重试。')}
 if(!r.ok){if(r.status===401&&path!=='login'){state=null;dlg.close();login()}throw Error(data.error||'未完成操作')}
 return data;
}
async function sync(announce=false){let id=++requestId;let data=await api('state');if(id!==requestId)return;setState(data);render();if(announce)toast('已刷新服务数据')}
function login(){
 document.title='登录 · Squad Voice';document.body.classList.remove('sidebar-open');root.innerHTML=`<div class="login"><div class="login-box">
 <section class="login-side">${logo}<img class="art" src="/admin/server.svg" alt=""><div class="copy"><h1>你的小队，你来管理。</h1><p>集中管理成员权限、语音频道与客户端更新。</p></div></section>
 <form id="login">${tag(I('ShieldCheck',14)+' HTTPS','local')}<div><h2>登录管理台</h2><p>使用部署时配置的总管理账号登录</p></div>
 ${field('总管理账号',input('username','','required placeholder="输入登录账号" autocomplete="username" maxlength="32"'))}
 ${field('密码',pass('password','required placeholder="输入密码"'))}
 <div class="stack"><div class="action-error" role="alert"></div><button class="btn primary" type="submit">登录 ${I('ArrowRight',17)}</button>
</div>
 </form></div><div class="login-footer">${I('Lock',14)}　安全连接 · 仅限总管理访问</div></div>`;
 $('#login').onsubmit=ev=>{ev.preventDefault();authenticate()}
}
async function authenticate(){
 const form=$('#login');if(pending||!form)return;pending=true;const err=form.querySelector('.action-error');err.textContent='';
 for(let b of form.querySelectorAll('button'))b.disabled=true;
 try{const d=Object.fromEntries(new FormData(form));setState(await api('login',d));form.reset();render()}
 catch(ex){err.textContent=ex.message}
 finally{for(let b of form.querySelectorAll('button'))b.disabled=false;pending=false}
}
function nav(k){return `<a href="#${k}" class="navlink ${page===k?'active':''}" title="${routes[k][0]}" ${page===k?'aria-current="page"':''}>${I(routes[k][1],19)}<span>${routes[k][0]}</span></a>`}
function go(k){if(location.hash==='#'+k){render();return}location.hash=k}
function render(){
 if(!state)return;
 const k=location.hash.slice(1);page=Object.hasOwn(routes,k)?k:'home';document.title=routes[page][0]+' · Squad Voice';document.body.classList.remove('sidebar-open');
 root.innerHTML=`<div class="cover" data-act="sidebar"></div>
 <aside class="side">${logo}<nav class="sidenav"><div class="navlabel">工作空间</div>${nav('home')}${nav('members')}${nav('channels')}<div class="navlabel">服务管理</div>${nav('updates')}${nav('settings')}${nav('logs')}</nav>
 <div class="sidefooter"><button class="navlink full" data-act="help" title="使用说明">${I('CircleHelp',19)}<span>使用说明</span></button>
 <div class="profile"><button type="button" class="row grow" data-act="memberEdit" data-id="${e(actor.username)}">${avatar(actor)}<span class="who"><b>${e(actor.name)}</b><small>总管理</small></span></button>${ic('logout','LogOut','退出登录')}</div></div></aside>
 <div class="shell"><header class="bar"><div class="crumb">${ic('sidebar','PanelLeft','切换侧栏')}<i class="divider"></i><span>管理控制台</span>${I('ChevronRight',14)}<strong>${routes[page][0]}</strong></div>
 <div class="tools">${tag(I('ShieldCheck',14)+' HTTPS','local')}<div class="divider"></div><div class="refreshed"><span>更新于 ${stamp(lastSync)}</span>${ic('refresh','RefreshCw','刷新数据')}</div></div></header>
 <main><div class="page">${({home,members,channels,updates,settings,logs})[page]()}</div></main></div>`;
 if(page==='members'||page==='logs')bindFilters();
 if(page==='settings')bindSettings()
}
window.addEventListener('hashchange',()=>{dlg.close();filter={};window.scrollTo(0,0);render()});
function memberTable(items,short=false){
 if(!items.length)return empty('Users','没有匹配的成员',btn('清除筛选','RotateCcw','reset'));
 return `<div class="tablewrap"><table class="people"><thead><tr><th>成员</th><th>角色</th>${short?'':'<th>管理范围</th>'}<th>账号状态</th><th>操作</th></tr></thead><tbody>${items.map(x=>{
 let scope=x.role==='member'?'—':x.role==='channel'?x.managed.map(id=>state.channels.find(c=>c.id===id)?.name).join('、'):'全部频道';
 return `<tr><td><button class="name" title="编辑 ${e(x.name)}" data-act="memberEdit" data-id="${e(x.username)}">${avatar(x)}<span><b>${e(x.name)}</b><small>${e(x.username)}</small></span></button></td><td>${role(x)}</td>${short?'':`<td title="${e(scope)}"><div class="ellipsis" style="max-width:190px">${e(scope)}</div></td>`}<td>${status(x.enabled)}</td><td><div class="row end gap6">${short?ic('memberEdit','Pencil','编辑 '+x.name,x.username):`${btn('编辑','','memberEdit','sm',x.username)}${ic('more','Ellipsis',x.name+' 的更多操作',x.username)}`}</div></td></tr>`}).join('')}</tbody></table></div>`
}
function home(){
 const stats=[['成员总数','Users',state.members.length,'members'],['管理员','ShieldCheck',state.members.filter(m=>m.role!=='member').length,'admins'],['大频道','Layers',state.groups.length,'channels'],['子频道','Hash',state.channels.length,'channels']];
 return title('服务概览',btn('新增成员','UserPlus','newMember','primary'))+`
 <section class="hero"><img src="/admin/server.svg" alt="" class="serverart">
 <div class="hero-fit"><div class="row wrap"><h2 class="hero-name" title="${e(state.workspace)}">${e(state.workspace)}</h2><span class="status live"><i class="dot"></i>运行中</span></div>
 <div class="info">${I('Server',15)}<code class="ellipsis">${e(state.host)}</code>${ic('copy','Copy','复制主机名',state.host)}</div></div>
 <div class="stats">${stats.map(([label,icon,val,act])=>`<button class="stat" data-act="${act}"><span>${I(icon,16)}${label}</span><b>${val}</b></button>`).join('')}</div></section>
 <div class="homegrid">
 <section class="panel members">${head('成员列表',link('全部成员','members'))}${memberTable(state.members.slice(0,5),true)}<div class="tablefoot"><span>已启用 <strong>${state.members.filter(m=>m.enabled).length}</strong> / ${state.members.length} 个账号</span>${link('管理权限','admins','','ArrowUpRight')}</div></section>
 <div class="stack">
 <section class="panel release-card">${head('客户端更新',link('版本管理','updates'))}
 <div class="body"><div class="row">${win}<div class="grow"><div class="version">${active?'v'+e(active.version):'未设置'}</div><small>Windows · x64</small></div>${tag(cfg.updates?'分发中':'已暂停',cfg.updates?'green':'')}</div>${btn('上传安装包','CloudUpload','upload','full')}</div></section>
 <section class="panel">${head('最近操作',link('查看全部','logs'))}<div class="events">${cfg.history.slice(0,4).map(z=>`<div class="event"><div class="mini-icon">${I(icons[z.category],15)}</div><span class="ellipsis" title="${e(z.text)}">${e(z.text)}</span><small>${stamp(z.at).slice(0,5)}</small></div>`).join('')}</div></section>
 </div></div>`
}
function filterbar(log=false){
 const params=log?{category:{'':'全部类型',...categories}}:{role:{'':'全部角色',admins:'所有管理员',...roles},status:{'':'全部状态',on:'已启用',off:'已停用'}};
 return `<div class="listbar"><label class="search">${I('Search',17)}${input('search',filter.search,`type="search" placeholder="${log?'搜索操作内容':'搜索成员名称或账号'}" aria-label="搜索"`)}</label>${Object.entries(params).map(([k,v])=>`<select name="${k}" aria-label="${v['']}">${opts(v,filter[k])}</select>`).join('')}<small id="count"></small></div>`
}
function members(){return title('成员管理',btn('新增成员','UserPlus','newMember','primary'),'分配小队账号，设置管理角色与频道范围。')+`<div class="panel">${filterbar()}<div id="rows"></div></div>`}
function logs(){return title('操作日志',btn('导出记录','Download','export'),'按北京时间显示，保留最近 250 条配置变更。')+`<div class="panel">${filterbar(true)}<div id="rows"></div></div>`}
function matching(){
 let q=(filter.search||'').toLowerCase().trim();
 if(page==='logs')return cfg.history.filter(x=>(!filter.category||x.category===filter.category)&&(x.text+' '+x.actor).toLowerCase().includes(q));
 return state.members.filter(m=>(m.name+' '+m.username).toLowerCase().includes(q)&&(!filter.role||(filter.role==='admins'?m.role!=='member':m.role===filter.role))&&(!filter.status||m.enabled===(filter.status==='on')))
}
function bindFilters(){
 function show(){const all=matching();$('#count').textContent='共 '+all.length+(page==='members'?' 名成员':' 条记录');
 $('#rows').innerHTML=page==='members'?memberTable(all):!all.length?empty('History','未找到记录',btn('清除筛选','RotateCcw','reset')):`<div class="tablewrap"><table class="audit"><thead><tr><th>时间</th><th>类型</th><th>操作内容</th><th>操作人</th></tr></thead><tbody>${all.map(z=>`<tr><td>${stamp(z.at,true)}</td><td>${tag(categories[z.category])}</td><td style="white-space:normal;overflow-wrap:anywhere;min-width:220px">${e(z.text)}</td><td>${e(z.actor)}</td></tr>`).join('')}</tbody></table></div>`}
 $$('.listbar input, .listbar select').forEach(el=>el.oninput=()=>{filter[el.name]=el.value;show()});show()
}
function channels(){
 return title('频道管理',btn('新建大频道','Plus','newGroup')+btn('新建子频道','Plus','newChannel','primary'),'共 '+state.groups.length+' 个大频道，'+state.channels.length+' / 30 个子频道。每个子频道最多 5 人。')+
 `<div class="groups stack">${state.groups.map(g=>{
 let list=state.channels.filter(x=>x.groupId===g.id);
 return `<div class="panel">${head(`${I('Layers',19)}<span class="ellipsis" style="max-width:36vw">${e(g.name)}</span><span class="count">${list.length}</span>`,`<div class="row">${link('添加子频道','newChannel',g.id,'Plus')}${ic('groupEdit','SquarePen','编辑大频道',g.id)}</div>`)}
 ${list.map(m=>{
 let managers=state.members.filter(x=>x.managed.includes(m.id));
 return `<div class="channel-line">${mini('Hash')}<div class="info"><h3 class="ellipsis">${e(m.name)}</h3><small class="ellipsis">${e(m.description||'暂无频道简介')}</small></div>
 <button class="ch-avatars" data-act="channelManagers" data-id="${m.id}" title="频道管理">${managers.slice(0,3).map(x=>avatar(x,true)).join('')}<small>${managers.length?managers.length+' 位频道管理':'设置频道管理'}</small></button>
 <div class="capacity muted">上限 ${m.capacity} 人</div>${ic('channelEdit','Pencil','编辑子频道',m.id)}</div>`
 }).join('')||empty('Hash','还没有子频道')}</div>`
 }).join('')||empty('Layers','先创建一个大频道',btn('新建大频道','Plus','newGroup'))}</div>`
}

function updates(){
 const packs=cfg.packages;
 return title('客户端更新',btn('上传安装包','CloudUpload','upload','primary'),'先验证配套签名清单，再切换分发版本。客户端应用更新时会再次校验。')+
 `<div class="stack"><section class="panel current">
 ${win}<div class="grow"><div class="row"><h2>${active?'v'+e(active.version):'未选择版本'}</h2>${tag(active?'当前版本':'待配置','green')}</div>
 <p class="hint">Windows x64　·　${active?bytes(active.size)+'　·　'+(active.required?'必需更新':'可选更新'):'上传后选择一个版本'}</p></div>
 ${active?btn('检查分发','ScanLine','probe'):''}<div class="psep"></div><div class="controls"><div class="between"><b>更新分发</b>${toggle(cfg.updates,'toggleUpdate','更新分发')}</div><p class="hint">${cfg.updates?'已开启':'已暂停'}</p></div>
 </section>
 <div class="panel">${head('版本库 <span class="count">'+packs.length+'</span>',cfg.previous?link('回滚上一版','switch',cfg.previous,'RotateCcw'):'')}
 ${packs.length?`<div class="tablewrap"><table class="versions"><thead><tr><th>客户端版本</th><th>更新策略</th><th>文件大小</th><th>导入时间</th><th>操作</th></tr></thead>
 <tbody>${packs.map(x=>`<tr><td><div class="row"><b>v${e(x.version)}</b>${x.id===cfg.active?tag('当前','green'):x.id===cfg.previous?tag('上一版'):''}</div><div style="margin-top:5px"><small>${e(x.file)}</small></div></td>
 <td>${tag(x.required?'必需更新':'可选更新',x.required?'warn':'blue')}</td><td>${bytes(x.size)}</td><td>${stamp(x.added,true)}</td><td><div class="row end">${link('详情','package',x.id,'ChevronRight')}${x.id!==cfg.active?btn(x.id===cfg.previous?'回滚':'设为当前','','switch','sm',x.id):''}${x.id!==cfg.active&&x.id!==cfg.previous?ic('removePack','Trash2','移除安装包',x.id,'bad'):''}</div></td></tr>`).join('')}</tbody></table></div>`:empty('Package','还没有上传的版本')}</div>
 ${note('更新策略由清单签名决定。更改必需或可选更新需重新签署清单。')}
 </div>`
}
function deploymentEditor(){
 const d=cfg.draft||state.deployment;
 popup('编辑部署参数',`
 ${note('只保存配置草稿。导出的文件仅含以下三项，交由部署环境应用后才会生效。')}
 ${field('证书类型',"<select name='profile'>"+opts({tlsserver:'域名证书 · tlsserver',shortlived:'短期证书 · shortlived'},d.profile)+"</select>",'使用 IP 地址接入时请选择短期证书。')}
 ${field('镜像前缀',input('prefix',d.prefix,'required maxlength="220" autocomplete="off"'),'仅填写镜像仓库路径或本地前缀，不含凭据。')}
 ${field('镜像标签',input('tag',d.tag,'required maxlength="128" autocomplete="off"'))}
 <div class="explain">仅修改服务端的镜像配置。Windows 安装包请到「客户端更新」管理。</div>`,'保存草稿',data=>change({action:'deployment.save',plan:Object.fromEntries(data)},'部署草稿已保存，当前运行环境未变更'))
}
function exportDraft(){
 const p=cfg.draft
 if(!p)return;
 const content=`SQUADVOICE_ACME_PROFILE=${p.profile}\nSQUADVOICE_IMAGE_PREFIX=${p.prefix}\nSQUADVOICE_IMAGE_TAG=${p.tag}\n`;
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([content],{type:'text/plain;charset=utf-8'}));a.download='SquadVoice-deployment.env';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
function settings(){
 const live=state.deployment, plan=cfg.draft||live;
 const deployCard=`<section class="panel deploy">${head('证书与镜像',link('编辑参数','editDeploy','','Pencil'))}
 <div class="padded stack">
 <div class="row">${cfg.draft?tag('草稿 · 未应用','warn'):tag('部署时生效')}<small>需在部署环境应用</small></div>
 <div>${[['证书类型','profile'],['镜像前缀','prefix'],['镜像标签','tag']].map(([label,key])=>`<div class="prop"><span>${label}</span><div><code>${e(plan[key])}</code>${plan[key]!==live[key]?`<small>当前为 ${e(live[key])}</small>`:''}</div></div>`).join('')}</div>
 ${cfg.draft?`<div class="row end">${btn('放弃草稿','','discardDeploy')}${btn('导出参数','Download','exportDeploy')}</div>`:''}
 </div></section>`;

 return title('服务器设置','','日常配置保存在服务端数据卷，修改后无需重新构建。')+
 `<div class="config"><div class="stack"><form class="panel" id="settings">${head('运行配置',tag('保存后生效','green'))}<div class="padded stack">
 ${field('工作区名称',input('name',state.workspace,'required maxlength="64"'))}
 <div class="line"></div>
 ${field('聊天图片存储上限（MiB）',input('quota',cfg.quota,'type="number" required min="0" step="1" max="8796093022207"'),'当前已用 '+bytes(state.used)+'。达到配额后优先清理最早的图片，文字记录保留。填 0 表示禁止存储图片。')}
 <div class="line"></div>
 <div class="between"><div><h3>客户端更新分发</h3><p class="hint">允许客户端获取当前签名版本。</p></div>${toggle(cfg.updates,'settingToggle','客户端更新分发')}</div>
 <div class="line"></div>
 <div class="action-error" role="alert"></div><div class="row end">${btn('还原','','reset')}${submit('保存设置')}</div></div></form>${deployCard}</div>
 <div class="stack">
 <section class="panel">${head('接入与身份',tag('部署时指定'))}<div class="spaced">
 ${[['SQUADVOICE_HOST',state.host],['SQUADVOICE_PUBLIC_IPV4',state.ipv4],['SQUADVOICE_OWNER',cfg.owner]].map(([k,v])=>`<div style="padding:10px 0"><small>${k}</small><div style="margin-top:6px"><code>${e(v)}</code></div></div>`).join('')}</div></section>
 <section class="panel">${head('总管理账号',link('更改密码','password'))}<div class="spaced" style="padding-bottom:20px"><div class="name">${avatar(actor)}<span><b>${e(actor.name)}</b><small>${e(actor.username)}</small></span></div></div></section>
 ${note('主机名、公网 IPv4 和总管理账号由部署环境指定。修改此处的草稿不会更改当前部署。')}
 </div></div>`
}
function bindSettings(){
 const f=$('#settings'),rev=cfg.revision;
 f.onsubmit=ev=>{ev.preventDefault();const quota=Number(f.elements.quota.value);const payload={action:'settings',name:f.elements.name.value,quota,enabled:f.querySelector('.switch').getAttribute('aria-checked')==='true'};
 if(quota===0&&cfg.quota>0){confirmBox('将图片容量降为零？','新图片将无法保存。已有文字消息不受影响。','确定保存',()=>change(payload,'设置已保存',rev));return}
 run(()=>change(payload,'设置已保存',rev))}
}
function popup(h,body,ok,fn,{wide=false,extra='',danger=false}={}){
 revision=cfg.revision;formAction=fn;dlg.className=wide?'wide':'';
 dlg.innerHTML=`<form id="modal-form"><div class="modal-title"><h2>${e(h)}</h2>${ic('close','X','关闭')}</div><section class="modal-body">${body}<div class="action-error" role="alert"></div></section>${ok?`<div class="modalfoot">${extra}${btn('取消','','close')}${submit(ok,danger?'danger':'primary')}</div>`:''}</form>`;
 if(!dlg.open)dlg.showModal();dlg.scrollTop=0;
 $('#modal-form').onsubmit=ev=>{ev.preventDefault();if(formAction)run(()=>formAction(new FormData(ev.target),ev.target))};
 if(ok){const first=dlg.querySelector('input:not([type=file]):not(:disabled)');if(first)first.focus()}
}
function confirmBox(h,text,label,fn,danger=true){popup(h,`<p>${text}</p>`,label,fn,{danger})}
async function run(fn){
 if(pending)return;
 pending=true;
 const box=dlg.open?dlg:root,err=box.querySelector('.action-error');
 if(err)err.textContent='';
 const buttons=[...box.querySelectorAll('button[type=submit]')].filter(b=>!b.disabled);
 for(let b of buttons)b.disabled=true;
 try{await fn()}catch(ex){if(err&&err.isConnected&&(box!==dlg||dlg.open)){err.textContent=ex.message;err.scrollIntoView({block:'nearest'})}else toast(ex.message,true)}
 finally{for(let b of buttons)b.disabled=false;pending=false}
}
async function change(data,msg,rev=revision){
 const id=++requestId,updated=await api(data instanceof FormData?'upload':'change',data,rev);
 if(id!==requestId)return;
 dlg.close();setState(updated);
 if(data.action==='owner.password'){state=null;login();toast('密码已修改，请重新登录');return}
 if(data.action==='account.add'||data.action==='channel.set'||data.action==='group.set')filter={};
 if(data instanceof FormData){filter={};if(page!=='updates'){location.hash='updates'}}
 render();toast(msg||'修改已保存')
}
function person(id){return state.members.find(m=>m.username===id)}
function editMember(id='',room=''){
 const x=person(id),own=x?.role==='owner',key=room?'channel':x?.role||'member',rd=own?'disabled':'';
 const scope=state.channels.map(z=>`<label class="row"><input type="checkbox" value="${z.id}" name="managed" ${room===z.id||x?.managed.includes(z.id)?'checked':''}><span class="ellipsis" title="${e(z.name)}">${e(z.name)}</span></label>`).join('');
 popup(x?'编辑成员':'新增成员',`
 <div class="columns">${field('登录账号',input('username',id,'required minlength="3" maxlength="32" placeholder="如 xinggui" autocomplete="off" '+rd))}${field('显示名称',input('name',x?.name,'required maxlength="64" placeholder="成员昵称"'))}</div>
 ${field('个人简介（选填）',input('bio',x?.bio,'maxlength="160" placeholder="最多 160 个字符"'))}
 ${!x?field('初始密码',pass('password','required minlength="9" placeholder="为成员设置密码"'),passTip):''}
 ${own?note('总管理由部署时的账号绑定。此处只能编辑昵称和简介。'):field('管理角色',`<select name="role">${opts({member:roles.member,channel:roles.channel,recursive:roles.recursive},key)}</select>`)}
 <div class="field" id="scope" hidden><span>管理范围</span><div class="checklist">${scope||'先创建一个子频道'}</div></div><div id="role-info" class="explain"></div>`,x?'保存修改':'创建成员',data=>{
   const v=Object.fromEntries(data);let role=own?'owner':v.role;
   return change({action:x?'account.edit':'account.add',username:x?id:v.username,newUsername:x&&!own?v.username:'',name:v.name,bio:v.bio,password:v.password||'',role,managed:role==='channel'?data.getAll('managed'):[]},x?'成员信息已保存':'已创建成员')
 },{wide:true,extra:x?`<button type="button" class="danger-left" data-act="more" data-id="${e(id)}" style="color:var(--soft)">更多操作</button>`:''});
 const r=dlg.querySelector('[name=role]');if(r){
 const select=()=>{$('#scope').hidden=r.value!=='channel';$('#role-info').textContent=({member:'可加入频道、使用语音和聊天。',channel:'仅管理勾选的子频道，可选择多个。',recursive:'可管理所有频道并委派权限，无法登录此管理台。'})[r.value]};
 r.onchange=select;select()
 }
}
function memberActions(id){
 const x=person(id);if(!x)return;
 const owner=x.role==='owner';
 popup('账号操作',`<div class="between"><div class="name">${avatar(x)}<span><b>${e(x.name)}</b><small>${e(id)}</small></span></div>${role(x)}</div><div class="stack">${btn('编辑资料与权限','Pencil','memberEdit','',id)}
 ${owner?btn('修改总管理密码','Lock','password'):btn('重置密码','KeyRound','resetPass','',id)+btn(x.enabled?'停用账号':'启用账号',x.enabled?'Ban':'CircleCheck','enable','',id)+btn('删除成员','Trash2','deleteMember','bad',id)}</div>`)
}
function password(id){
 const own=!id;
 popup(own?'修改总管理密码':'重置 '+person(id).name+' 的密码',
 (own?field('当前密码',pass('current','required placeholder="请输入当前密码"')):'')+
 field('新密码',pass('password','required minlength="9"'),passTip)+field('确认新密码',pass('again','required minlength="9"'))+
 note(own?'保存后，所有管理会话都会退出。':'保存后，该成员需要使用新密码重新登录。','warn'),
 '确认修改',data=>{if(data.get('password')!==data.get('again'))throw Error('两次输入的密码不一致');return change({action:own?'owner.password':'account.passwd',username:id||'',password:data.get('password'),current:data.get('current')||''},'成员密码已重置')})
}
function groupEdit(id){
 const x=state.groups.find(z=>z.id===id);
 popup(x?'编辑大频道':'新建大频道',field('大频道名称',input('name',x?.name,'required maxlength="64" placeholder="输入名称"')),x?'保存修改':'创建大频道',data=>change({action:'group.set',id:id||'',name:data.get('name')}),{extra:x?delBtn('deleteGroup',id):''})
}
const delBtn=(act,id)=>`<button type="button" class="danger-left" data-act="${act}" data-id="${e(id)}">删除</button>`;
function channelEdit(id='',gid=''){
 if(!state.groups.length){toast('请先新建大频道',true);return}
 const x=state.channels.find(z=>z.id===id);
 popup(x?'编辑子频道':'新建子频道',field('所属大频道',`<select name="groupId">${opts(Object.fromEntries(state.groups.map(z=>[z.id,z.name])),x?.groupId||gid)}</select>`)+field('子频道名称',input('name',x?.name,'required maxlength="64" placeholder="输入名称"'))+field('频道简介',input('description',x?.description,'maxlength="180" placeholder="选填"'))+field('人数上限',`<select name="capacity">${opts({1:'1 人',2:'2 人',3:'3 人',4:'4 人',5:'5 人'},x?.capacity??5)}</select>`,x?'调整容量会断开此频道的现有通话。':''),x?'保存修改':'创建子频道',data=>change({action:'channel.set',id,...Object.fromEntries(data),capacity:Number(data.get('capacity'))}),{extra:x?delBtn('deleteChannel',id):''})
}
function chooseManager(id){
 const members=state.members.filter(m=>m.role==='channel'||m.role==='member');
 popup('设置频道管理',note('选择成员后可在权限面板中增减管理范围。总管理和递归管理默认覆盖全部频道。')+members.map(x=>`<button class="between" type="button" data-act="manager" data-id="${x.username}" data-channel="${id}"><span class="name">${avatar(x)}<span><b>${e(x.name)}</b><small>${e(x.username)}</small></span></span>${x.managed.includes(id)?tag('已授权','green'):I('ChevronRight')}</button>`).join(''))
}

function upload(){
 if(!state.hasKey){toast("请先在服务器配置受信任的发布公钥",true);return}

 popup('上传客户端安装包',`
 ${note('仅接受配置的发布公钥签署的文件。不要上传私钥。')}
 <label class="dropzone"><input type="file" id="files" multiple accept=".exe,.json" aria-label="选择安装包和签名清单">${mini('CloudUpload')}<strong>点击选择或拖入文件</strong><small>同时选择 SquadVoice-版本号-x64.exe<br>与 release.json，安装包最大 32 MiB</small></label>
 <div id="selected" class="stack"></div>

 <div class="explain">更新策略随签名清单导入。通过验证后先存入版本库，当前版本保持不变。</div>`,'验证并导入',async()=>{
 if(!files.exe||!files.json)throw Error('请同时选择安装包与 release.json');
 if(files.exe.size>33554432||files.json.size>8192)throw Error('安装包或清单超出大小限制');
 const info=new FormData();info.append('installer',files.exe);info.append('manifest',files.json);await change(info,'签名与哈希验证通过，已加入版本库')
 },{wide:true});
 const files={};const zone=$('.dropzone');
 $('#files').onchange=ev=>{
 for(let f of ev.target.files){if(f.name.endsWith('.exe'))files.exe=f;else if(f.name==='release.json')files.json=f;else{dlg.querySelector('.action-error').textContent='只接受 .exe 和 release.json';return}}
 $('#selected').innerHTML=Object.values(files).map(f=>`<div class="row">${I('FileCheck2',18)}<span class="grow ellipsis">${e(f.name)}</span><small>${bytes(f.size)}</small></div>`).join('');
 dlg.querySelector('.action-error').textContent=''
 };
 zone.ondragenter=()=>zone.classList.add('drag');zone.ondragleave=zone.ondrop=()=>zone.classList.remove('drag')
}
function packageDetails(x,probe=false){
 popup(probe?'分发检查通过':'客户端 v'+x.version,`${note(probe?'当前版本已通过原签名、文件大小和 SHA-256 复检。':'该版本入库时已通过签名和文件验证。','success')}
 <div>${prop('平台','Windows x64')}${prop('版本','v'+x.version)}${prop('安装包',e(x.file))}${prop('文件大小',bytes(x.size))}${prop('策略',x.required?'必需更新':'可选更新')}</div>
 <div class="keyvalue"><div class="between"><small>SHA-256</small>${ic('copy','Copy','复制哈希值',x.sha256)}</div><code>${e(x.sha256)}</code></div>
 <p class="explain">${x.required?'可稍后更新，退出客户端时会确认安装。':'用户可选择立即更新或稍后安装。'}${''}</p>`)
}
function help(){
 popup('控制台使用说明',`${note('控制台与客户端共用账号系统，管理会话独立。请在使用结束后退出登录。')}
 <div><h3>成员与权限</h3><p class="hint">总管理账号由部署时指定。递归管理可以管理所有频道，频道管理只在授权范围生效。两者均不能登录管理台。</p></div>
 <div><h3>客户端更新</h3><p class="hint">在上传窗口中导入对应的安装包及签名清单，再选择设为当前。检查分发可重新验签并核对文件，也可以回滚到前一个版本。</p></div>
 <div><h3>运行设置</h3><p class="hint">更新开关、图片配额和工作区名称可直接保存。可在此编辑证书与镜像参数草稿并导出，部署后才生效。</p></div>`,null,null,{wide:true})
}
function exportRows(){
 const data=matching(),url=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));const a=document.createElement('a');a.href=url;a.download='SquadVoice-operations.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),2000)
}
document.addEventListener('click',ev=>{
 const elem=ev.target.closest('[data-act]');
 if(ev.target.closest('a.navlink')){document.body.classList.remove('sidebar-open');if(ev.target.closest('a').hash===location.hash){filter={};render()}}
 if(!elem||elem.disabled||pending)return;
 const a=elem.dataset.act,id=elem.dataset.id||'';
 if(a==='close'){dlg.close();return}

 if(a==='eye'){const box=elem.parentElement.querySelector('input');box.type=box.type==='password'?'text':'password';elem.innerHTML=I(box.type==='password'?'Eye':'EyeOff',17);return}
 if(!state)return;
 const x=person(id), pack=cfg.packages.find(z=>z.id===id);
 switch(a){
 case 'sidebar':document.body.classList.toggle(innerWidth<=960?'sidebar-open':'collapsed');break;
 case 'refresh':run(()=>sync(true));break;
 case 'copy':run(async()=>{await navigator.clipboard.writeText(id);if(dlg.open){elem.innerHTML=I('Check',16);setTimeout(()=>elem.innerHTML=I('Copy',16),1600)}else toast('已复制')});break;
 case 'help':help();break;
 case 'logout':run(async()=>{await api('logout');state=null;filter={};login()});break;
 case 'admins':filter={role:'admins'};if(page==='members'){render()}else{history.pushState(null,'','#members');render()}break;
 case 'channels':case 'members':case 'logs':case 'updates':filter={};go(a);break;
 case 'reset':filter={};render();break;
 case 'newMember':editMember();break;
 case 'memberEdit':editMember(id);break;
 case 'more':memberActions(id);break;
 case 'resetPass':password(id);break;
 case 'password':

 password();break;
 case 'deleteMember':confirmBox('删除账号？','删除「'+e(x.name)+'」的账号及其频道授权，此操作无法撤销。','删除账号',()=>change({action:'account.delete',username:id,confirm:true},'已删除账号'));break;
 case 'enable':confirmBox((x.enabled?'停用':'启用')+'账号？',x.enabled?'停用后「'+e(x.name)+'」将无法登录，其当前会话也会失效。':'允许「'+e(x.name)+'」重新登录。',x.enabled?'停用':'启用',()=>change({action:x.enabled?'account.disable':'account.enable',username:id},'已更新账号状态'),x.enabled);break;
 case 'newGroup':case 'groupEdit':groupEdit(id);break;
 case 'channelEdit':channelEdit(id);break;
 case 'newChannel':channelEdit('',id);break;
 case 'channelManagers':chooseManager(id);break;
 case 'manager':editMember(id,elem.dataset.channel);break;
 case 'deleteGroup':confirmBox('删除大频道？','「'+e(state.groups.find(g=>g.id===id).name)+'」及下属 '+state.channels.filter(c=>c.groupId===id).length+' 个频道、对应聊天记录和图片将一起删除。此操作无法撤销。','确认删除',()=>change({action:'group.delete',id,confirm:true},'已删除大频道'));break;
 case 'deleteChannel':confirmBox('删除子频道？','「'+e(state.channels.find(c=>c.id===id).name)+'」的消息和图片将被删除，通话将断开。此操作无法撤销。','确认删除',()=>change({action:'channel.delete',id,confirm:true},'已删除子频道'));break;
 case 'editDeploy':deploymentEditor();break;
 case 'exportDeploy':exportDraft();break;
 case 'discardDeploy':confirmBox('放弃部署草稿？','保存的草稿将清除，运行配置保持不变。','放弃草稿',()=>change({action:'deployment.save',plan:null},'已放弃草稿'));break;
 case 'settingToggle':elem.setAttribute('aria-checked',String(elem.getAttribute('aria-checked')!=='true'));break;
 case 'toggleUpdate':confirmBox(cfg.updates?'暂停更新分发？':'开启更新分发？',cfg.updates?'暂停后，此实例将不再提供更新。版本库中的文件会保留。':'客户端将能检查到已选择的版本。',cfg.updates?'暂停分发':'开启分发',()=>change({action:'release.toggle',enabled:!cfg.updates}),false);break;
 case 'upload':upload();break;

 case 'probe':run(async()=>{const r=await api('probe');if(r.paused){toast('已暂停分发，当前不提供更新');return}packageDetails(r,true)});break;
 case 'package':packageDetails(pack);break;
 case 'switch':confirmBox(id===cfg.previous?'回滚分发版本？':'切换分发版本？','将当前版本'+(active?' v'+active.version:'')+' 切换为 <b>v'+pack.version+'</b>。'+(pack.required?'该清单包含必需更新标记。':'该版本允许选择稍后更新。')+(cfg.updates?'':'当前分发已暂停，需手动开启。')+'仅更换服务端指向，不会降级已安装的客户端。','确认切换',()=>change({action:'release.switch',id,confirm:true},'已切换至 v'+pack.version),false);break;
 case 'removePack':confirmBox('移除安装包？','将从版本库移除 v'+pack.version+'。当前分发不受影响。','移除',()=>change({action:'release.delete',id,confirm:true},'已从版本库移除'));break;
 case 'export':exportRows();break;
 }
});
dlg.addEventListener('cancel',ev=>{if(pending)ev.preventDefault()});
dlg.addEventListener('click',ev=>{if(pending||ev.target!==dlg)return;const r=dlg.getBoundingClientRect();if(ev.clientX<r.left||ev.clientX>r.right||ev.clientY<r.top||ev.clientY>r.bottom)dlg.close()});
async function start(){
 try{const info=await api('start');if(info.loggedIn)await sync();else login()}
 catch(err){root.innerHTML=`<div class="loading"><div class="stack center">${logo}${e(err.message)}<a href="/">重新连接</a></div></div>`}
}
start();
