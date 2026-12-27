"""Offline Windows four-host / two-package UI acceptance. No downloads, profile installs, or browser reuse."""
from pathlib import Path as P
import argparse, hashlib, json, os, subprocess, sys

# Lock both the signed launcher and actual renderer DLL; check the live CDP product separately.
PRODUCT='Edg/159.0.4402.78'
ENGINE='159.0.4402.78'
LAUNCH_SHA='1a7fa2bbad9290770f9dd025122066455ebb41bc960ae8951168d0db9082de33'
DLL_SHA='4bbeef11b85ead94af17a81a9e2eacaf2d9d282a7eb1d0d18cb560a6af061608'
S=P(__file__).resolve().parents[1]
HOSTS=(('host4','0.3.0-rc.4'),('host5','0.3.0-rc.5'),('qa-alpha','0.4.0-alpha.1'),('qa-rc1','0.4.0-rc.1'))
def sha(f):
 with f.open('rb') as stream:return hashlib.file_digest(stream,'sha256').hexdigest()
def put(p,x):p.write_text(json.dumps(x,ensure_ascii=False,indent=2)+'\n',encoding='utf8')
def browser(exe):
 if exe.name.lower()!='msedge.exe':raise ValueError('expected locked Edge launcher')
 files={exe:LAUNCH_SHA,exe.parent/ENGINE/'msedge.dll':DLL_SHA}
 for f,d in files.items():
  if sha(f)!=d:raise ValueError('browser build mismatch: '+f.name)
 return {f.name:d for f,d in files.items()}
def classify(report,rc,ver,identity):
 # No result (for example input-pin rejection) is a harness error, not a zero-check browser launch.
 if not report:return 'harness-error'
 if report['version']!=ver or report['identity']!=identity:return 'invalid-evidence'
 if rc or not report['success']:
  if report.get('phase') in ('browser-startup','endpoint') and not report.get('checks'):return 'browser-startup'
  return 'ui-failure'
 if report.get('browserVersion')!=PRODUCT or report.get('phase')!='ui':return 'invalid-evidence'
 checks=report.get('checks',[])
 if len(checks)!=34 or len(checks)!=report['assertions'] or len(checks)!=len(set(checks)):return 'invalid-evidence'
 return 'pass'
def run(a):
 stage=a.stage.resolve(strict=True);build=a.build.resolve(strict=True);node=a.node.resolve(strict=True);exe=a.browser.resolve(strict=True)
 out=a.out.resolve();out.mkdir(parents=True,exist_ok=False)
 lock=browser(exe)
 # Require exact package member digests from the double-build receipt before any case starts.
 built=json.loads((build/'build.json').read_bytes());version=json.loads((S/'package.json').read_bytes())['version']
 if built['identicalBuilds']!=2:raise ValueError('two reproducible builds required')
 result={'success':False,'browser':PRODUCT,'pins':lock,'samples':[],'offMachineNetwork':'none required','counts':{}}
 for sample,ver in HOSTS:
  for ident in ('local','npm'):
   pkg=build/'1'/('npm-source' if ident=='npm' else 'bundles/'+('0.4.0-alpha.1' if ver=='0.4.0-rc.1' else ver))
   identity='@local/dsh-fusion-mode' if ident=='local' else 'dsh-fusion-mode'
   name=f'dsh-fusion-mode-{version}'+('-local' if ident=='local' else '')+'.tgz'
   mf=json.loads((pkg/'package.json').read_bytes())
   if mf['name']!=identity or mf['version']!=version:raise ValueError('unpacked version/identity drift')
   receipt=built['packages'][name]
   if sha(build/'1'/'packages'/name)!=receipt['sha256']:raise ValueError('archive drift')
   members={p.relative_to(pkg).as_posix():sha(p) for p in pkg.rglob('*') if p.is_file()}
   if members!=receipt['members'] or len(members)!=20:raise ValueError('unpacked identity drift')
   case=out/(sample+'-'+ident);r=None;status='harness-error';rc=None;err=None
   env={k:os.environ[k] for k in ('PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE','OS','NUMBER_OF_PROCESSORS') if k in os.environ}
   try:
    cmd=[str(node),str(S/'tests/frontend-usability.browser.mjs'),str(stage/sample/'node_modules/@deepseek-ai'),ver,str(exe),str(case),str(pkg)]
    proc=subprocess.run(cmd,cwd=S,env=env,capture_output=True,timeout=115)
    rc=proc.returncode
    (out/(case.name+'.log')).write_bytes(proc.stdout+proc.stderr)
    if (case/'result.json').is_file():r=json.loads((case/'result.json').read_bytes())
    status=classify(r,rc,ver,identity)
   except (OSError,ValueError,subprocess.TimeoutExpired) as e:err=type(e).__name__+': '+str(e)
   checks=r.get('checks',[]) if r else []
   row={'host':ver,'identity':identity,'case':case.name,'classification':status,'exitCode':rc,'actualBrowser':r.get('browserVersion') if r else None,'assertionsReached':len(checks),'passingCaseAssertions':len(checks) if status=='pass' else 0,'packageSHA256':receipt['sha256'],'resultSHA256':sha(case/'result.json') if r else None,'harnessError':err}
   result['samples'].append(row);print(ver,ident,status,len(checks),flush=True)
   result['counts'][status]=result['counts'].get(status,0)+1
   put(out/'matrix.json',result)
 browser(exe)
 result['success']=len(result['samples'])==8 and result['counts']=={'pass':8}
 put(out/'matrix.json',result)
 return result['success']
if __name__=='__main__':
 a=argparse.ArgumentParser(description=__doc__)
 for k in ('stage','build','node','browser','out'):a.add_argument('--'+k,type=P,required=True)
 sys.exit(0 if run(a.parse_args()) else 1)
