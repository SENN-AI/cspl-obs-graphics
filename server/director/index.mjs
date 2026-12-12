import {randomUUID,createHash,timingSafeEqual} from 'node:crypto'
import {createBroadcast} from '../broadcast/index.mjs'
import {activeEvent,chooseCurrent,nextMatchId} from '../../src/season/model.ts'
import {scene,profile,scenes,validateScene} from '../../src/director/model.ts'
import {contentFingerprint} from '../../src/shared/draft-content.mjs'
import {createDefaultBpPlayback} from '../../src/shared/state.ts'
import {createStore} from './store.mjs'

const bypass=new Set(['mute','emergency','hide','stop'])
const hash=value=>createHash('sha256').update(value).digest()
const equal=(a,b)=>timingSafeEqual(hash(a),hash(b))
export function installDirector(ctx){
  const {get,commit,app,io,exists,cancelBp,startBp,clock,port}=ctx
  const store=createStore(ctx)
  let password='',externalKey='',epoch=0,media=null,receipt=null,signal=0,commandAt=0
  let playback=profile(get().studio).media
  const air=()=>({live:get().live,clock:get().holdingCountdown,config:playback,signal})
  const changed=()=>{signal++;commandAt=Date.now();io.emit('air',air())}
  const outputUrl='http://127.0.0.1:'+port+'/render/live'
  process.parentPort?.on('message',({data})=>{password=data.password;externalKey=data.key})
  io.on('connection',socket=>{
    socket.emit('air',air())
    socket.on('acknowledged',info=>{
      if(!info||info.signal!==signal||typeof info.fps!=='number')return
      if(receipt?.signal!==signal)receipt={signal,delay:commandAt?Date.now()-commandAt:null}
      Object.assign(receipt,{fps:info.fps,at:Date.now(),revision:get().live.revision,error:String(info.error||'').slice(0,180)})
    })
    socket.on('media:status',status=>{if(status?.channels&&typeof status.channels==='object')media=status})
  })
  function command(action,value){
    io.emit('media:command',{id:randomUUID(),action,value})
  }
  function snapshot(){
    const s=get()
    return {revision:s.studioRevision,studio:s.studio,draft:s.draft,live:s.live,previous:s.previousLive?.revision,clock:s.holdingCountdown,epoch,versions:store.versions()}
  }
  const configuration=()=>({...get().studio.obs,actions:profile(get().studio).actions})
  function check(action){
    const s=get(),draft=scene(s.studio,s.draft,action)
    const result=validateScene(draft,exists)
    const warnings=result.warnings.map(w=>w.message)
    if(s.live.visible&&s.live.eventId&&(s.live.eventId!==draft.eventId||s.live.match.id!==draft.match.id))warnings.unshift('正在播出另一场，确认替换画面？')
    const proof=hash(JSON.stringify([action,s.studioRevision,s.live.revision,warnings,epoch])).toString('hex')
    return {draft,errors:result.errors,warnings,proof}
  }
  function requirements(action){
    const steps=configuration().actions.find(a=>a.id===action)?.steps
    const targets=steps?steps.filter(step=>step.kind==='local').map(s=>s.action):[action]
    return targets.filter(a=>Object.hasOwn(scenes,a)).map(check)
  }
  function publish(action,payload){
    const {draft,errors,warnings,proof}=check(action)
    if(errors.length)throw Error(errors.join('，'))
    if(warnings.length&&!payload.approved?.includes(proof))throw Error('内容已变化，请重新核对素材和场次')
    const old=get().live
    const same=contentFingerprint(old)===contentFingerprint(draft)&&old.eventId===draft.eventId
    if(same&&old.visible&&!payload.hidden)return
    const live={...structuredClone(draft),revision:old.revision+1,visible:!payload.hidden,bpPlayback:{...createDefaultBpPlayback(),runId:old.bpPlayback?.runId||0}}
    if(same&&action==='bp'&&old.bpPlayback?.phase!=='hidden')live.bpPlayback=old.bpPlayback
    cancelBp()
    commit({previousLive:old,live})
    playback=profile(get().studio).media
    if(action==='bp'&&live.visible&&live.bpPlayback.phase==='hidden')startBp()
    else changed()
    if(!live.visible){command('hide');return}
    if(action==='break')command('break')
    else if(action==='bp'&&(!same||old.bpPlayback?.phase==='hidden'))command('bp')
    else command('show')
  }
  function hide(emergency){
    epoch++
    cancelBp()
    const old=get().live
    const live={...old,visible:false,bpPlayback:{...old.bpPlayback,playing:false,animateIndex:undefined,audioSuppressed:true}}
    command(emergency?'emergency':'hide')
    try{commit({live},true)}finally{changed()}
  }
  async function local(action,payload){
    const s=get()
    if(!bypass.has(action)&&(payload.epoch!==epoch||payload.revision!==s.studioRevision))throw Error('比赛资料或输出已变化，已取消这次操作')
    if(Object.hasOwn(scenes,action))return publish(action,payload)
    if(action==='emergency'||action==='hide')return hide(action==='emergency')
    if(action==='game'){hide(false);command('game');return}
    if(action==='next'){
      const id=nextMatchId(s.studio.book)
      if(!id)throw Error('暂无下一场')
      store.change(s.studioRevision,{...s.studio,book:chooseCurrent(s.studio.book,id)})
      return
    }
    if(action==='show'||action==='replay'){
      if(action==='replay'&&s.live.template!=='bp')throw Error('当前播出版本不是 BP')
      if(!s.live.revision)throw Error('还没有已同步版本')
      if(s.live.visible&&action==='show')return
      commit({live:{...s.live,visible:true}})
      if(action==='replay'||(s.live.template==='bp'&&s.live.bpPlayback.phase==='hidden')){startBp();command('restart:bp')}
      else {changed();command('show')}
      return
    }
    if(['pause','victory'].includes(action)){
      const config=profile(s.studio).media
      if(!config.playlists[action]?.length)throw Error('请先在素材库添加对应音乐')
      playback={...playback,playlists:{...playback.playlists,[action]:config.playlists[action]},channels:config.channels}
      changed()
    }
    command(action)
  }
  const broadcast=createBroadcast({getConfig:configuration,getPassword:()=>password,local,notify:()=>{}})
  app.get('/api/studio',(_req,res)=>res.json(snapshot()))
  app.put('/api/studio',(req,res)=>{
    try{
      store.change(req.body.revision,req.body.studio)
      res.json(snapshot())
    }catch(error){res.status(409).json({error:error.message,conflict:true})}
  })
  app.get('/api/monitor',(req,res)=>{
    const s=get()
    res.json({outputUrl,connected:io.engine.clientsCount,receipt,media,signal,epoch,clock:s.holdingCountdown,
      revision:s.studioRevision,live:s.live,previous:s.previousLive?.revision,obs:broadcast.status(),
      errors:check(req.query.scene in scenes?req.query.scene:'matchup').errors})
  })
  app.post('/api/mixer',(req,res)=>{
    const {action,value}=req.body
    if(typeof action!=='string'||!action||action.length>90)return res.status(400).end()
    playback=profile(get().studio).media
    changed()
    if(action!=='configure')command(action,value)
    res.json({ok:true})
  })
  app.post('/api/clock',(req,res)=>{
    try{clock(req.body);res.json(get().holdingCountdown)}catch(error){res.status(422).json({error:error.message})}
  })
  async function run(req,res,remote){
    const started=Date.now()
    const {action}=req.body
    if(typeof action!=='string'||(remote&&/^(obs:|retry|local-only|restore)/.test(action)))return res.status(403).end()
    const payload=remote?{}:{...req.body.payload}
    if(!bypass.has(action)&&((payload.epoch!==undefined&&payload.epoch!==epoch)||(payload.revision!==undefined&&payload.revision!==get().studioRevision)))return res.status(409).json({error:'已取消过期操作，请检查当前场次'})
    const audit=ok=>process.parentPort?.postMessage({type:'audit',event:/^[a-z]+$/.test(action)?action:'action',ms:Date.now()-started,ok})
    try{
      if(action==='restore'){
        const old=get().previousLive
        if(!old||old.revision!==payload.expected)throw Error('上一版已经变化')
        cancelBp()
        commit({previousLive:null,live:{...old,bpPlayback:{...old.bpPlayback,playing:false,audioSuppressed:true,animateIndex:undefined}}})
        changed()
      }else{
        const checks=requirements(action)
        const errors=checks.flatMap(c=>c.errors)
        if(errors.length)throw Error([...new Set(errors)].join('，'))
        const warn=checks.filter(c=>c.warnings.length&&!payload.approved?.includes(c.proof))
        if(warn.length)return res.status(409).json({warnings:[...new Set(warn.flatMap(c=>c.warnings))],approved:checks.map(c=>c.proof),error:'请确认上屏素材'})
        Object.assign(payload,{epoch,revision:get().studioRevision})
        if(action.startsWith('obs:'))payload.outputUrl=outputUrl
        const result=await broadcast.run(action,payload)
        audit(true)
        return res.json(result??{ok:true})
      }
      audit(true)
      res.json({ok:true})
    }catch(error){audit(false);res.status(422).json({error:error.message})}
  }
  app.post('/api/action',(req,res)=>run(req,res,false))
  app.post('/api/trigger',(req,res)=>{
    if(!externalKey||!equal(req.get('authorization')||'','Bearer '+externalKey))return res.status(403).end()
    return run(req,res,true)
  })
  return {changed,stop:()=>{broadcast.close();command('emergency')}}
}
