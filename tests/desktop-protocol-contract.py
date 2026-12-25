"""Offline executable contract for pinned Desktop .asar; never launches Electron, network, or IPC.
Two existing Desktop functions execute unmodified in a no-I/O VM. Full runtime is not implied.
"""
from pathlib import Path as P
import argparse,struct,hashlib,json,subprocess,os
ap=argparse.ArgumentParser();ap.add_argument('--asar',type=P,required=True);ap.add_argument('--node',type=P,required=True);ap.add_argument('--out',type=P,required=True);a=ap.parse_args()
with a.asar.open('rb') as f:
 _,sz,_,n=struct.unpack('<4I',f.read(16));assert n<120_000_000;idx=json.loads(f.read(n));off=8+sz
 def get(k):
  d=idx
  for t in k.split('/'):d=d['files'][t]
  assert 'offset' in d and 'link' not in d and 0<d['size']<5_000_000;f.seek(off+int(d['offset']));return f.read(d['size'])
 main=get('lib/main.js'); assert hashlib.sha256(main).hexdigest()=='80057f5168328e6307017d57c21632b899a7a1a5bfb91b419038a3662af16440'
 version=json.loads(get('package.json'))['version'];assert version=='0.4.0-alpha.1'
 html=get('dsh/node_modules/@deepseek-ai/dsh-web-frontend/dist/index.html').decode()
 s=main.decode();start=s.index('const WITHHELD_RESPONSE_HEADERS = [');end=s.index('\n//#endregion',s.index('async function forwardWebRequest(',start))
 cb0=s.index('protocol.handle(SCHEME, (request) => {')+len('protocol.handle(SCHEME, ');cb1=s.index('\n\t});',cb0)
 cb=s[cb0:cb1]+'\n\t}'
 assert 'return forwardWebRequest(request, hostUrl, hostCookie)' in cb and 'return serveWebDocument' in cb
 bits={'schemeSecure':'secure: true' in s[s.index('protocol.registerSchemesAsPrivileged'):s.index('function runtimeResources()')],'supportsFetch':'supportFetchAPI: true' in s[s.index('protocol.registerSchemesAsPrivileged'):s.index('function runtimeResources()')],'systemSchemeRegistrationPresent':'app.setAsDefaultProtocolClient("dsh")' in s, 'sandboxAndWebSecurity':all(x in s for x in ['sandbox: true','webSecurity: true','contextIsolation: true','nodeIntegration: false']), 'stockInlineBootInjection':'<head><script>globalThis.__DSH_BOOT_READY__' in s,'documentContainsCSPMeta':'content-security-policy' in html.lower()}
 assert all(v for k,v in bits.items() if k!='documentContainsCSPMeta') and not bits['documentContainsCSPMeta']
js=r"""
import vm from 'node:vm';import assert from 'node:assert/strict';let raw='';for await(const b of process.stdin)raw+=b;const p=JSON.parse(raw)
const csp="default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'"
const own='http://127.0.0.1:1',cookie='synthetic-in-memory-only',calls=[],results={}
let responseStatus=200
const sandbox={URL,Headers,Response,backend:{host:{}},hostUrl:own,hostCookie:cookie,app:{getAppPath:()=>'.'},resources:{dsh:'.'},join:(...x)=>x.join('/'),
 serveWebDocument:()=>new Response('static mock'),fetch:async (to,opts)=>{
  assert.equal(to.origin,own);assert.equal(opts.headers.get('cookie'),cookie);assert.equal(opts.redirect,'manual');assert.equal(opts.headers.has('origin'),false)
  calls.push({path:to.pathname,method:opts.method});return new Response('fixed',{status:responseStatus,headers:{'content-security-policy':csp,'set-cookie':'SYNTHETIC_NOT_RETURNED=1','content-type':'text/css'}})}}
const ctxt=vm.createContext(sandbox,{codeGeneration:{strings:false,wasm:false}})
const handle=vm.runInContext(p.helpers+'\n;('+p.cb+')',ctxt,{timeout:200})
const send=(url,options)=>handle(new Request(url,options))
function eq(k,x,y){assert.deepEqual(x,y,k);results[k]=x}
const cssUrl='dsh-app://app/api/fusion-assistants-v2/editor.css',postUrl='dsh-app://app/api/fusion-assistants-v2'
const css=await send(cssUrl,{headers:{origin:'dsh-app://app'}});eq('cssStatus',css.status,200);eq('preservesCSP',css.headers.get('content-security-policy'),csp);eq('upstreamSetCookieExposed',css.headers.has('set-cookie'),false);eq('cssOnlyFixedPath',calls.at(-1).path,'/api/fusion-assistants-v2/editor.css')
const ok=await send(postUrl,{method:'POST',headers:{origin:'dsh-app://app','content-type':'application/json'},body:'{}'});eq('postStatus',ok.status,200);eq('postPath',calls.at(-1).path,'/api/fusion-assistants-v2')
const before=calls.length;eq('foreignOriginStatus',(await send(cssUrl,{headers:{origin:'https://invalid.example'}})).status,403);eq('foreignNeverReachedMock',calls.length===before,true)
eq('unownedSchemeHost',(await send('dsh-app://other/api/fusion-assistants-v2')).status,404);eq('unownedNeverReachedMock',calls.length===before,true)
ctxt.hostCookie=undefined;eq('missingDesktopSession',(await send(cssUrl)).status,503);eq('noSessionNeverReachedMock',calls.length===before,true);ctxt.hostCookie=cookie
responseStatus=413;eq('stockBridgePreserves413',(await send(postUrl,{method:'POST',body:'{}'})).status,413)
responseStatus=401;eq('stockBridgePreserves401',(await send(cssUrl)).status,401)
eq('staticRendererPath',(await (await send('dsh-app://app/index.html')).text()),'static mock');eq('allInternalCalls',calls.length,4)
console.log(JSON.stringify(results))
"""
x=subprocess.run([str(a.node),'--input-type=module','-e',js],cwd=a.out.parent,input=json.dumps({'helpers':s[start:end],'cb':cb}).encode(),capture_output=True,timeout=15)
if x.returncode:raise RuntimeError(x.stderr.decode('utf8','replace')[-900:])
e={'version':version,'mainSHA256':hashlib.sha256(main).hexdigest(),'verifiedSourceFacts':bits,'pinnedOfficialFunctionsWithNoIO':json.loads(x.stdout),'noElectronLaunch':True,'noRealLogin':True,'externalIOInProtocolFunction':False}
a.out.write_text(json.dumps(e,ensure_ascii=False,indent=2),encoding='utf8');print(json.dumps(e))
