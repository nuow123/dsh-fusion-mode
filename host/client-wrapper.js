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
    function settingsWith(onWrite){
      return function FusionSettings(){
        const root=React.useRef(null)
        React.useEffect(()=>{
          const controller=mountFusionEditor(root.current,{onRecovered:onWrite,request:async body=>{
            const result=await request(body)
            if(result?.ok===true&&writes.has(body.action)&&(!body.operationId||
              (result.operation?.operationId===body.operationId&&result.operation.state==="committed")))void onWrite()
            return result
          }})
          const beforeUnload=event=>{if(!controller.canLeave()){event.preventDefault();event.returnValue=""}}
          window.addEventListener("beforeunload",beforeUnload)
          return ()=>{window.removeEventListener("beforeunload",beforeUnload);controller.destroy({force:true})}
        },[])
        return React.createElement("div",{ref:root})
      }
    }
    const sectionId="fusion-assistants-v2",shellModule="@deepseek-ai/dsh-client-ui-settings-general"
    const mounted=new WeakSet()
    // Two ROOT entries share the official shell's registered store handle. The slot
    // renderer binds its public actions for us. Never call a private resolver, find
    // a Settings button in the DOM, create another modal, or substitute a launcher.
    function installShortcut(slots,FusionSettings){
      if(!["entriesOfSlot","getVersion","subscribe","spec"].every(k=>typeof slots[k]==="function"))return
      const shellSeat="sidebar.settings",shortcutSeat="sidebar.session.action",section="settings.section"
      const owner=()=>{const a=slots.entriesOfSlot(shellSeat);return a.length===1&&a[0].module===shellModule?a[0]:undefined}
      const ours=()=>slots.entriesOfSlot(section).some(r=>r.options.id===sectionId&&r.component===FusionSettings)
      const version=()=>slots.getVersion(shellSeat)+":"+slots.getVersion(section)
      const subscribe=fn=>{const a=slots.subscribe(shellSeat,fn),b=slots.subscribe(section,fn);return ()=>{a();b()}}
      // settings.launcher is a declaration lifetime, NOT a seat we occupy. In
      // reviewed hosts it exists only within the authorized native Settings shell.
      return slots.inject("settings.launcher",()=>slots.inject(shortcutSeat,()=>{
        const shell=owner(),s=slots.spec(shellSeat),f=slots.spec(shortcutSeat)
        if(!ours()||s?.scope!=="root"||s.kind!=="single"||f?.scope!=="root"||f.kind!=="hoc"||
           !shell?.store||slots.entriesOfSlot(shortcutSeat).some(r=>r.options.id===sectionId))return ()=>{}
        let live=true
        const current=()=>live&&owner()===shell&&ours()
        function FusionShortcut({wide,actions,useStore}){
          React.useSyncExternalStore(subscribe,version,version)
          if(typeof useStore!=="function"||typeof actions?.openSection!=="function")return null
          const open=useStore(state=>state.open)
          if(typeof open!=="boolean"||!current())return null
          return React.createElement("button",{type:"button",className:"fusion-shortcut"+(wide?"":" fusion-shortcut-rail"),
            "data-fusion":"sidebar-entry","aria-haspopup":"dialog","aria-label":"融合助手设置",title:"融合助手设置",
            disabled:open,onClick:()=>{if(!open&&current())actions.openSection(sectionId)}},
            React.createElement("svg",{width:18,height:18,viewBox:"0 0 24 24",fill:"none",stroke:"currentColor",
              strokeWidth:1.65,strokeLinejoin:"round",strokeLinecap:"round","aria-hidden":true,focusable:false},
              React.createElement("path",{d:"m3.5 8 8.5-4.5L20.5 8 12 12.5zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5"})),
            wide?React.createElement("span",null,"融合助手"):null)
        }
        function SessionActions({children,...props}){
          return React.createElement("div",{className:"fusion-session-actions"},children,
            React.createElement(FusionShortcut,props))
        }
        const dispose=slots.register({name:shortcutSeat,id:sectionId,order:20,store:shell.store},SessionActions)
        return ()=>{live=false;dispose()}
      }))
    }
    function apply(ctx){
      const slots=ctx?.get?.("slots")
      if(typeof slots?.inject!=="function"||typeof slots?.register!=="function")return
      if(mounted.has(ctx))return
      if(typeof ctx.effect==="function")ctx.effect(()=>{mounted.add(ctx);return ()=>mounted.delete(ctx)},"fusion-editor: client lifetime")
      const FusionSettings=settingsWith(rosterNotifier(ctx,slots))
      slots.inject("settings.section",()=>{
        const dispose=slots.register({name:"settings.section",id:sectionId,order:21,label:()=>"融合助手"},FusionSettings)
        const off=installShortcut(slots,FusionSettings)
        return ()=>{off?.();dispose?.()}
      })
    }
    return {apply,inject:["slots"]}
  },
  // Installed/scoped/uninstalled by the same DSH stylesheet loader as the sidebar.
  meta:()=>({stylesheets:{"fusion/sidebar.css":{text:()=>`
    [data-slot="sidebar.session.action"]:has(.fusion-session-actions){flex:1 1 auto;width:100%;min-width:0}
    .fusion-session-actions{display:flex;flex-direction:column;gap:4px;width:100%;min-width:0}
    .fusion-shortcut{width:100%;box-sizing:border-box;display:flex;align-items:center;gap:var(--dsh-sidebar-label-gap,10px);max-width:100%;min-height:36px;border:0;border-radius:var(--dsw-radius-md,10px);background:transparent;color:var(--dsw-alias-label-primary,CanvasText);font:inherit;font-size:14px;line-height:22px;margin:2px 0;padding:0 var(--dsh-sidebar-row-padding,12px);cursor:pointer}
    .fusion-shortcut svg{flex:none}.fusion-shortcut span{overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
    .fusion-shortcut-rail{min-width:36px;width:36px;align-self:center;height:36px;justify-content:center;padding:0}
    .fusion-shortcut:focus-visible{outline:2px solid Highlight;outline-offset:-2px}
    .fusion-shortcut:hover:not(:disabled){background:var(--dsw-alias-interactive-bg-hover,ButtonFace)}
    .fusion-shortcut:active:not(:disabled){background:var(--dsw-alias-interactive-bg-active,ButtonFace)}
    .fusion-shortcut:disabled{cursor:default}
    @media(forced-colors:active){.fusion-shortcut{border:1px solid ButtonText}}
  `}}})
})
