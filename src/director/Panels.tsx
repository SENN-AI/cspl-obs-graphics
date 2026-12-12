import {useState,useRef,useLayoutEffect} from 'react'
import {Copy,ChevronUp,Upload,Trash2,FolderOpen} from 'lucide-react'
import {activeEvent,updateEvent,setMatch} from '../season/model'
import {BroadcastPanel,listActions} from '../broadcast'
import {MediaPanel,type MediaPanelProps} from '../media'
import {type LibraryTeam,type LibraryMap} from '../shared/state'
import {type Snapshot,profile,matchProfile,type Profile} from './model'
import {desktop,upload,type Machine,type Control} from './control'

type Props={s:Snapshot,c:Control,patch:(p:Partial<Profile>)=>void}
function ImageField({label,value,onChange,c}:{label:string,value:string,onChange:(url:string)=>void,c:Control}){
  const current=useRef<typeof onChange|null>(onChange)
  useLayoutEffect(()=>{current.current=onChange;return ()=>{current.current=null}},[onChange])
  return <label className="asset-pick">{value?<img alt="" src={value}/>:<Upload/>}{label}<input type="file" accept="image/jpeg,image/png,image/webp" onChange={async e=>{const file=e.target.files?.[0];if(file)try{const url=await upload(file);current.current?.(url)}catch(error){c.notify(String(error))}}}/></label>
}
type Asset=(LibraryTeam|LibraryMap)&{aliases?:string[],shortName?:string,displayName?:string,alternate?:string}
export function Library({s,c,mixer}:Props&{mixer:MediaPanelProps}){
  const [type,choose]=useState<'teams'|'maps'|'tracks'>('teams')
  const [q,filter]=useState('')
  const [draft,edit]=useState<Asset>()
  const {studio}=s
  const list:Asset[]=type==='tracks'?[]:studio.library[type]
  const save=(item:Asset,remove=false)=>{
    const name=item.name.trim()
    if(!name)return c.notify('请先填写名称')
    const normalize=(v:string)=>v.trim().toLocaleLowerCase()
    const names=(t:Asset)=>[t.name,...t.aliases??[]].map(normalize)
    if(!remove&&list.some(a=>a.id!==item.id&&names(a).some(n=>names(item).includes(n))))return c.notify('名称或别名与已有资料重复')
    if(remove&&!confirm('移出资料库？已上传文件及播出快照会保留。'))return
    if(remove&&studio.book.events.some(e=>e.mapIds.includes(item.id)||e.teamIds.includes(item.id)))return c.notify('仍在赛事名单或七图池内，请先在赛事设置调整')
    const next=list.filter(t=>t.id!==item.id)
    if(!remove)next.push({...item,name})
    c.change({...studio,library:{...studio.library,[type]:next}})
    edit(undefined)
  }
  return <section className="subpage"><div className="inline">
    {(['teams','maps','tracks'] as const).map((t,i)=><button key={t} className={type===t?'selected':''} onClick={()=>{choose(t);edit(undefined);filter('')}}>{['战队','地图','音乐与视频'][i]}</button>)}
    {type!=='tracks'&&<><input value={q} onChange={e=>filter(e.target.value)} placeholder="搜索名称或别名"/><button className="primary" onClick={()=>edit({id:crypto.randomUUID(),name:'',...type==='teams'?{logo:''}:{image:''}})}>添加{type==='teams'?'战队':'地图'}</button></>}
  </div>
  {type==='tracks'?<MediaPanel {...mixer}/>:<>
    {draft&&<div key={draft.id} className="fields editor">
      <label>名称<input value={draft.name} onChange={e=>edit({...draft,name:e.target.value})}/></label>
      <label>别名（逗号分隔）<input value={draft.aliases?.join(',')||''} onChange={e=>edit({...draft,aliases:e.target.value.split(/[,，]/)})}/></label>
      {'logo' in draft&&<><label>播出名称<input value={draft.displayName||''} onChange={e=>edit({...draft,displayName:e.target.value})}/></label>
      <label>简称<input value={draft.shortName||''} onChange={e=>edit({...draft,shortName:e.target.value})}/></label>
      <ImageField c={c} label="备用标识" value={draft.alternate||''} onChange={alternate=>edit({...draft,alternate})}/></>}
      <ImageField c={c} label={type==='teams'?'战队标识':'地图图片'} value={'logo'in draft?draft.logo:draft.image} onChange={url=>edit({...draft,[type==='teams'?'logo':'image']:url})}/>
      <div className="inline"><button className="primary" onClick={()=>save({...draft,aliases:draft.aliases?.map(a=>a.trim()).filter(Boolean)})}>保存</button><button onClick={()=>edit(undefined)}>取消</button></div>
    </div>}
    <div className="asset-list">{list.filter(t=>[t.name,...t.aliases??[]].some(v=>v.toLowerCase().includes(q.toLowerCase()))).map(item=>{
      const src='logo'in item?item.logo:item.image
      return <div key={item.id}><button onClick={()=>edit(item)}>{src?<img src={src} loading="lazy" alt=""/>:<Upload/>}<b>{item.name}</b><small>{item.aliases?.join(' / ')}</small></button><button aria-label={'移出'+item.name} onClick={()=>save(item,true)}><Trash2/></button></div>
    })}</div>
    {!list.length&&<p>还没有战队。可先粘贴赛程，未入库队伍也能参赛。</p>}</>}
  </section>
}
export function BrandPanel({s,c,patch}:Props){
  const event=activeEvent(s.studio.book)
  const current=event.matches.find(m=>m.id===event.currentId)
  const {brand,holding,manual,media}=matchProfile(s.studio)
  const override=(key:'customMedia'|'customSponsors',enabled:boolean)=>{
    if(!current)return
    if(!enabled&&!confirm('恢复使用赛事默认配置？可用撤销找回本场设置。'))return
    const value=key==='customMedia'?media:holding.sponsors
    const updated=setMatch(event,{...current,[key]:enabled?structuredClone(value):undefined})
    c.change({...s.studio,book:updateEvent(s.studio.book,updated)})
  }
  const set=(update:Partial<typeof holding>)=>patch({holding:{...holding,...update}})
  return <div className="subpage">
    <h2>赛事包装</h2>
    <div className="inline"><button className={!brand.custom?'selected':''} onClick={()=>patch({brand:{...brand,custom:false,accent:'#ff5a00',background:'',logo:''}})}>CSPL S15</button>
      <button className={brand.custom?'selected':''} onClick={()=>{patch({brand:{...brand,custom:true},holding:{...holding,announcements:holding.announcements.filter(t=>t!=='感谢观看 CSPL S15')}})}}>通用赛事</button>
      {brand.custom&&<><input type="color" aria-label="主题色" value={brand.accent} onChange={e=>patch({brand:{...brand,accent:e.target.value}})}/>
      <ImageField value={brand.logo} label="赛事标识" c={c} onChange={logo=>patch({brand:{...brand,logo}})}/>
      <ImageField value={brand.background} label="赛事背景" c={c} onChange={background=>patch({brand:{...brand,background}})}/></>}</div>
    <div className="fields">{(['opening','ending','announcement','zero'] as const).map((key,i)=><label key={key}>{['开场文案','结束文案','临时公告','倒计时归零提示'][i]}<input maxLength={key==='zero'?14:60} value={brand[key]} onChange={e=>patch({brand:{...brand,[key]:e.target.value}})}/></label>)}</div>
    {current&&<details><summary>本场单独设置 · {current.teamA.name} vs {current.teamB.name}</summary>
      <div className="inline"><label><input type="checkbox" checked={!!current.customSponsors} onChange={e=>override('customSponsors',e.target.checked)}/>仅本场使用下方赞助商</label>
      <label><input type="checkbox" checked={!!current.customMedia} onChange={e=>override('customMedia',e.target.checked)}/>仅本场使用独立音乐与视频列表</label></div>
    </details>}
    <h2>中场休息</h2>
    <div className="fields"><label>标题<input value={holding.headline} onChange={e=>set({headline:e.target.value})}/></label><label>计时说明<input value={holding.countdownLabel} onChange={e=>set({countdownLabel:e.target.value})}/></label>
      <label>滚动公告（每行一条）<textarea value={holding.announcements.join('\n')} onChange={e=>set({announcements:e.target.value.split('\n').slice(0,5)})}/></label>
      <label>赞助商标题<input value={holding.sponsorTitle} onChange={e=>set({sponsorTitle:e.target.value})}/></label>
      {holding.sponsors.map((s,i)=><ImageField key={s.id} label={'赞助商 '+(i+1)} c={c} value={s.logo} onChange={logo=>set({sponsors:holding.sponsors.map(x=>x.id===s.id?{...x,logo}:x)})}/>)}</div>
    <label><input type="checkbox" checked={manual} onChange={e=>patch({manual:e.target.checked,holding:e.target.checked?{...holding,matches:s.draft.holding.matches,matchCount:s.draft.holding.matchCount}:holding})}/>手动指定中场场次</label>
    {manual&&<div className="fields"><label>显示场数<select value={holding.matchCount} onChange={e=>set({matchCount:Number(e.target.value) as 1|2|3|4})}>{[1,2,3,4].map(i=><option key={i}>{i}</option>)}</select></label>{holding.matches.slice(0,holding.matchCount).map((m,i)=><div key={i} className="inline">
      <select aria-label={'中场场次'+i} value={m.id} onChange={e=>{const match=activeEvent(s.studio.book).matches.find(x=>x.id===e.target.value);if(match)set({matches:holding.matches.map((old,n)=>n===i?{...m,id:match.id,teamA:match.teamA,teamB:match.teamB,timeLabel:match.time||'待定'}:old)})}}>
        {activeEvent(s.studio.book).matches.map(x=><option key={x.id} value={x.id}>{x.time} {x.teamA.name} vs {x.teamB.name}</option>)}</select>
    </div>)}</div>}
  </div>
}
export function History({s,c}:Props){
  const e=activeEvent(s.studio.book)
  return <details className="subpage"><summary>当前比赛的历史版本 · {s.versions.length}</summary>{s.versions.map(v=><div className="inline" key={v.at}><span>{new Date(v.at).toLocaleString()}　{v.match.teamA.name} vs {v.match.teamB.name}　{v.match.bestOf}</span><button onClick={()=>{
    if(confirm('恢复到这份草稿？播出画面保持不变。'))c.change({...s.studio,book:updateEvent(s.studio.book,setMatch(e,v.match))})
  }}>恢复草稿</button></div>)}</details>
}
export function Settings({s,c,patch,info,reload}:Props&{info:Machine,reload:()=>void}){
  const [local,set]=useState(info)
  const [update,setUpdate]=useState<{tag:string,notes:string}>()
  const [busy,lock]=useState(false)
  const p=profile(s.studio)
  const config={...s.studio.obs,actions:p.actions}
  const actions=listActions(config)
  const m=c.monitor
  async function command(key:string,value?:unknown){
    lock(true)
    try{
      await c.flush()
      const result=await desktop.command(key,value)
      if(key==='update')setUpdate(result as typeof update)
      else if(key==='showKey'){await navigator.clipboard.writeText(String(result));c.notify('控制密钥已复制，请勿分享')}
      else if(typeof result==='string'&&result)c.notify(result)
      reload()
    }catch(e){c.notify(String(e))}
    finally{lock(false)}
  }
  return <div className="subpage settings">
    <h2>设置与检查</h2>
    <div className="inline"><span>{m?.outputUrl}</span><button onClick={()=>navigator.clipboard.writeText(m?.outputUrl??'').then(()=>c.notify('已复制 OBS 来源地址'))}><Copy/>复制地址</button><small>浏览器来源　1920 × 1080　60 FPS　通过 OBS 控制音频</small></div>
    <details open><summary>开播检查</summary>
      <div className="checks"><span>{c.online?'服务正常':'服务断线'}</span><span>{m?.connected?'输出页已接入':'请添加 OBS 浏览器来源'}</span><span>{m?.receipt?'输出版本 '+m.receipt.revision+' · '+m.receipt.fps+' FPS · '+(m.receipt.delay??'—')+' ms':'尚无画面回执'}</span><span>可用空间 {info.freeGB} GB</span></div>
      {[...new Set([...m?.errors??[],...m?.warnings??[]]),info.warning,m?.receipt?.error,m?.media?.warning,info.conflicts.length?'快捷键未注册 '+info.conflicts.join('、'):'',info.freeGB<2?'资料磁盘空间不足':''].filter(Boolean).map(item=><p key={item}>{item}</p>)}
    </details>
    <details><summary>OBS 连接与自动动作</summary>
      <BroadcastPanel config={config} status={m?.obs??null} onChange={({actions,...obs})=>{const e=activeEvent(s.studio.book);c.change({...s.studio,obs:{...obs,actions:[]},book:updateEvent(s.studio.book,{...e,profile:{...p,actions}})})}} savePassword={async value=>{await desktop.command('password',value);reload()}} run={c.run} outputUrl={m?.outputUrl||''} notify={c.notify}/>
    </details>
    <details><summary>常用操作与排列</summary><div className="inline">{p.pins.map((key,i)=><div className="inline" key={key}><button title="向前移" disabled={!i} onClick={()=>{const a=[...p.pins];a.splice(i,1);a.splice(i-1,0,key);patch({pins:a})}}><ChevronUp/>{actions.find(a=>a.id===key)?.label}</button><button onClick={()=>patch({pins:p.pins.filter(k=>k!==key)})}>移除</button></div>)}</div>
      <div className="inline">{actions.filter(a=>a.id!=='emergency'&&!p.pins.includes(a.id)).map(a=><button key={a.id} onClick={()=>patch({pins:[...p.pins,a.id]})}>+ {a.label}</button>)}</div></details>
    <details><summary>全局快捷键、开机启动与本机控制</summary>
      <div className="inline">{(['enabled','startAtLogin','external'] as const).map((key,i)=><label key={key}><input type="checkbox" checked={local[key]} onChange={e=>set({...local,[key]:e.target.checked})}/>{['全局快捷键','登录时启动','Stream Deck / Companion'][i]}</label>)}</div>
      {local.enabled&&<div className="fields">{actions.map(a=><label key={a.id}>{a.label}<input value={local.keys[a.id]??''} placeholder="例如 Ctrl+Alt+1" onChange={e=>set({...local,keys:{...local.keys,[a.id]:e.target.value}})}/></label>)}</div>}
      <button onClick={()=>command('settings',local)} disabled={busy}>保存本机设置</button>
      {info.external&&<div className="inline"><code>POST /api/trigger　Authorization Bearer　</code><button onClick={()=>command('showKey')}>复制密钥</button><button onClick={()=>{if(confirm('旧密钥将失效，继续？'))void command('rotateKey')}}>更换密钥</button></div>}
    </details>
    <details><summary>资料、备份与恢复</summary><p>{info.root}</p>
      <fieldset className="inline" disabled={busy}>{[['folder','打开资料目录'],['backup','完整备份'],['relocate','复制到新位置'],['migrate','从旧版或备份恢复'],['diagnostics','导出脱敏日志']].map(([id,label])=><button key={id} onClick={()=>command(id)}><FolderOpen/>{label}</button>)}</fieldset>
      {info.nextRoot&&info.root!==info.nextRoot&&<p>重启后使用 {info.nextRoot}</p>}</details>
    <details><summary>版本 {info.version} 与更新</summary><button disabled={busy} onClick={()=>command('update')}>检查新版本</button>
      {update&&<><h3>{update.tag}</h3><pre>{update.notes}</pre><p>结束导播后先完整备份，再退出软件进行更新。</p><button onClick={()=>command('releases')}>在 GitHub 查看版本</button></>}</details>
    <button onClick={()=>desktop.command('quit')}>退出导播台</button>
  </div>
}
