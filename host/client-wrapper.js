// Build replaces the single marker with the reviewed offline ESM editor body.
// Native client factory/Settings slot convention verified in all three target builds.
window.__ModuleLoader__.load({
  id:"@local/dsh-fusion-mode",
  factory:require=>{
    const React=require("react")
    /*__FUSION_EDITOR_BODY__*/
    async function request(body){
      const payload=JSON.stringify(body)
      if(new TextEncoder().encode(payload).byteLength>512*1024)
        return {ok:false,error:{code:"tooLarge",message:"请求超过 512 KiB，未发送。"}}
      // Keep the exact host's document-relative route, including reverse-proxy mount prefixes.
      // A foreign document base or a redirect must never receive private assistant preferences.
      const result=await fetch("api/fusion-assistants-v2",{
        method:"POST",mode:"same-origin",credentials:"same-origin",redirect:"error",cache:"no-store",
        headers:{"content-type":"application/json","accept":"application/json"},
        body:payload
      })
      // A deployment may impose a lower cap; do not parse arbitrary error bodies or resend.
      if(result.status===413) return {ok:false,error:{code:"tooLarge",message:"宿主或代理拒收了过大的请求。"}}
      if(!result.ok) return {ok:false,error:{code:"hostUnavailable",message:"宿主接口不可用，请检查版本、登录状态并重新加载。"}}
      return result.json()
    }
    const writes=new Set(["create","update","copy","delete","restore","import"])
    const nativePresetModule="@deepseek-ai/dsh-client-ui-agent-preset"
    // Optional, capability-checked visual invalidation for an acknowledged write in THIS client.
    // Never invoke seat.load(): in these releases it can consume a staged pick and select a session.
    // Copy only the authoritative public menu option fields into the native view store.
    function rosterNotifier(ctx,slots){
      let epoch=0,live=true,services
      // Cordis refuses undeclared remote namespaces. Keep this optional: a missing
      // native roster must never unmount the personal editor or convert a saved write to failure.
      if(typeof ctx.inject==="function")ctx.inject(["remote","remote.agentPresets","sessions"],scope=>{
        services=scope
        scope.effect(()=>()=>{if(services===scope){services=undefined;epoch++}},"fusion-editor: native view access")
      })
      if(typeof ctx.effect==="function")ctx.effect(()=>()=>{live=false;epoch++},"fusion-editor: roster view lifetime")
      return async ()=>{
        const stamp=++epoch
        try{
          const scope=services
          if(!live||!scope||typeof slots.entriesOfSlot!=="function")return
          const remote=scope.remote
          if(typeof remote?.agentPresets?.list!=="function")return
          const reply=await remote.agentPresets.list()
          if(!live||stamp!==epoch||!reply?.ok||!Array.isArray(reply.value?.presets))return
          const options=[],ids=new Set()
          for(const p of reply.value.presets){
            if(!p||typeof p.id!=="string"||!p.id||ids.has(p.id)
              ||(p.name!==undefined&&typeof p.name!=="string")
              ||(p.description!==undefined&&typeof p.description!=="string"))return
            ids.add(p.id)
            if(p.broken===undefined)options.push({id:p.id,...p.name===undefined?{}:{name:p.name},...p.description===undefined?{}:{description:p.description}})
          }
          // A substitute occupant belongs to its author. Do not introspect or modify its view.
          const entries=slots.entriesOfSlot("conversation.hero.agentPreset")
          if(entries.length!==1||entries[0].module!==nativePresetModule||typeof entries[0].inject!=="function")return
          const native=entries[0], seats=new Set()
          const add=id=>{const store=native.inject(id)?.hooks?.agentPresetSeat
            if(typeof store?.getSnapshot==="function"&&typeof store.set==="function")seats.add(store)}
          add(undefined)
          const sessions=scope.sessions, active=Object.values(sessions?.list?.getSnapshot()?.byId??{})
            .filter(s=>s?.blank===true&&(s.retainedBy?.mainView??0)>0)
          // Just the unique currently displayed blank. Never open a binding, enumerate past logs,
          // change a default, or tell the host to select, recompose, navigate or write a Session.
          if(active.length===1&&typeof active[0].id==="string"&&sessions.binding(active[0].id))add(active[0].id)
          for(const store of seats){
            const current=store.getSnapshot()
            if(!Array.isArray(current?.options)||typeof current.current!=="string"||typeof current.busy!=="boolean")continue
            store.set({...current,options})
          }
        }catch{/* The normal host reload remains available. Do not retry a successful mutation. */}
      }
    }
    const sectionId="fusion-assistants-v2", shellModule="@deepseek-ai/dsh-client-ui-settings-general"
    const mounted=new WeakSet()
    // One editor per authorized client lifetime; never persist private drafts or patch navigation.
    function surfaceSession(onWrite){
      let host,editor,live=true,generation=0,panelAllowed=false
      const seats=[]
      function drop(){generation++;editor?.destroy({force:true});host?.remove();editor=host=null}
      function place(){
        if(!live)return
        const seat=seats.at(-1)
        if(!seat){
          if(editor?.canLeave())drop()
          else if(host){host.remove();editor?.rebindSurface()}
          return
        }
        if(!host)host=seat.ownerDocument.createElement("div")
        seat.append(host)
        if(editor){editor.rebindSurface();return}
        const epoch=generation
        const current=()=>live&&epoch===generation
        const notify=()=>{if(current())void onWrite()}
        editor=mountFusionEditor(host,{onRecovered:notify,request:async body=>{
          if(!current())return {ok:false,error:{code:"hostUnavailable"}}
          const result=await request(body)
          if(current()&&result?.ok===true&&writes.has(body.action)&&(!body.operationId||
            (result.operation?.operationId===body.operationId&&result.operation.state==="committed")))void onWrite()
          return result
        }})
      }
      function view(panel){
        return function FusionView(){
          const ref=React.useRef(null)
          React.useLayoutEffect(()=>{
            if(!live||(panel&&!panelAllowed))return
            const seat=ref.current
            // A settings dialog stays above the main page if both mount in the same commit.
            if(panel)seats.unshift(seat);else seats.push(seat)
            place()
            return ()=>{const i=seats.indexOf(seat);if(i>=0)seats.splice(i,1);place()}
          },[])
          return React.createElement("div",panel?{ref,className:"fusion-main-page",role:"region","aria-label":"融合助手"}:{ref})
        }
      }
      return {settings:view(false),panel:view(true),allowPanel(){panelAllowed=true},reset(){panelAllowed=false;seats.length=0;drop()},stop(){live=false;seats.length=0;drop()}}
    }
    function FusionIcon({size=16}={}){
      return React.createElement("svg",{width:size,height:size,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",
        strokeWidth:1.65,strokeLinejoin:"round",strokeLinecap:"round","aria-hidden":true,focusable:false},
        React.createElement("path",{d:"m3.5 8 8.5-4.5L20.5 8 12 12.5zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5"}))
    }
    function apply(ctx){
      const slots=ctx?.get?.("slots")
      if(typeof slots?.inject!=="function"||typeof slots?.register!=="function"||mounted.has(ctx))return
      mounted.add(ctx)
      const onWrite=rosterNotifier(ctx,slots)
      const off=slots.inject("settings.section",()=>{
        // Settings remains usable on older reviewed hosts without the optional native panel.
        if(slots.entriesOfSlot?.("settings.section").some(r=>r.options.id===sectionId))return
        const session=surfaceSession(onWrite)
        const settings=slots.register({name:"settings.section",id:sectionId,order:21,label:()=>"融合助手"},session.settings)

        const gate=slots.inject("settings.launcher",()=>{
          const entries=k=>slots.entriesOfSlot?.(k)??[]
          const shell=entries("sidebar.settings")
          if(shell.length!==1||shell[0].module!==shellModule||!shell[0].store)return
          const exact=(k,kind)=>slots.spec?.(k)?.kind===kind&&slots.spec(k).scope==="root"
          return slots.inject("main",()=>slots.inject("sidebar.panellist",()=>{
            if(!exact("main","keyed")||!exact("sidebar.panellist","list")||
               entries("main").some(r=>r.options.key===sectionId)||entries("sidebar.panellist").some(r=>r.options.id===sectionId))return
            session.allowPanel()
            const page=slots.register({name:"main",key:sectionId},session.panel)
            let icon
            try{icon=slots.register({name:"sidebar.panellist",id:sectionId,order:22,label:()=>"融合助手"},FusionIcon)}
            catch(e){session.reset();page?.();throw e}
            return ()=>{icon?.();page?.();session.reset()}
          }))
        })
        return ()=>{session.stop();gate?.();settings?.()}
      })
      if(typeof ctx.effect==="function")ctx.effect(()=>()=>{off?.();mounted.delete(ctx)},"fusion-editor: client lifetime")
    }
    return {apply,inject:["slots"]}
  }
})
