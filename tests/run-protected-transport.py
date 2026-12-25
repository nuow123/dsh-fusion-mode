# Create a new, independent, synthetic copy of sufficient *already available* official packages.
# Never downloads, installs, modifies the inputs or launches Electron. Output must not exist.
from pathlib import Path as P
import argparse,re,shutil,sys,json,hashlib,os,stat,subprocess
ap=argparse.ArgumentParser(description=__doc__)
for k in ('rc4-modules','rc5-modules','alpha-modules','bundles','node','out'):
 ap.add_argument('--'+k,type=P,required=True)
a=ap.parse_args();S=P(__file__).resolve().parents[1]
if not all(x.is_absolute() for x in vars(a).values()):ap.error('absolute paths required')
out=a.out.resolve();sources=[a.rc4_modules.resolve(),a.rc5_modules.resolve(),a.alpha_modules.resolve(),a.bundles.resolve(),S]
if out.exists() or any(out.is_relative_to(x) or x.is_relative_to(out) for x in sources):ap.error('choose a fresh directory outside input trees')
if subprocess.check_output([str(a.node),'--version']).strip()!=b'v24.22.3':ap.error('this recorded replay targets Node v24.22.3')
out.mkdir(parents=True,exist_ok=False)
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
for src,v in zip(sources[:3],['0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1']):
 rt=out/v;nm=rt/'node_modules'
 nm.mkdir(parents=True,exist_ok=True)
 roots=['@deepseek-ai/'+n for n in ['cordis','dsh-app-boot','cordis-plugin-include','dsh-client-connection','dsh-host-webserver','dsh-host-authentication-token','dsh-credentials-local','dsh-device-hub','dsh-error','dsh-scope','dsh-brand','dsh-credentials']]
 seen=set(); todo=roots[:]
 def put(p):
  rel=p.relative_to(src); dest=nm/rel; dest.parent.mkdir(parents=True,exist_ok=True)
  if not dest.exists():shutil.copyfile(p,dest)
 def ensure_package(p):
  pkg=p/'package.json'
  if p in seen or not pkg.exists():return
  seen.add(p);d=json.loads(pkg.read_bytes()); deps=set(d.get('dependencies',{}))
  # Runtime peer imports sometimes aren't declared regular deps in these host bundles.
  if d.get('name','').startswith('@deepseek-ai/'):
   for f in (p/'lib').glob('*.js'):
    for key in re.findall(r'(?:from\s*|import\s*)["\']([^"\']+)["\']',f.read_text('utf8')):
     if key.startswith('@deepseek-ai/'):deps.add('/'.join(key.split('/')[:2]))
  for root,dirs,files in os.walk(p,followlinks=False):
   dirs[:]=[a for a in dirs if a not in ('node_modules','.git','test','tests','docs') and not (P(root)/a).is_symlink() and not (getattr((P(root)/a).lstat(),'st_file_attributes',0)&0x400)]
   for name in files:
    f=P(root)/name
    if f.is_symlink() or f.name.endswith(('.map','.d.ts','.d.cts','.d.mts','.md')):continue
    put(f)
  for dep in deps:
   if dep.startswith('node:'):continue
   for parent in [p]+list(p.parents):
    if not parent.is_relative_to(src):break
    x=(parent/'node_modules'/dep) if parent!=src else (src/dep)
    if (x/'package.json').is_file():todo.append(x);break
 while todo:
  x=todo.pop()
  if isinstance(x,str):x=src/x
  ensure_package(x)
 pins=json.loads((S/'host/pins.json').read_bytes())[v]
 for k,h in pins.items():
  p=src/'@deepseek-ai'/k
  assert sha(p)==h;put(p);assert sha(nm/'@deepseek-ai'/k)==h
  key=k.split('/')[0];put(src/'@deepseek-ai'/key/'package.json')
 dest=nm/'@local/dsh-fusion-mode'
 if not dest.exists(): shutil.copytree(a.bundles/v,dest)
 for d in ('home','data','local','tmp','dsh-home'):(rt/d).mkdir(exist_ok=True)
 shutil.copyfile(S/'tests/protected-transport.test.mjs',rt/'native.mjs')
 env={k:os.environ[k] for k in ('SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE','PATH') if k in os.environ}
 env.update(HOME=str(rt/'home'),USERPROFILE=str(rt/'home'),DSH_HOME=str(rt/'dsh-home'),TEMP=str(rt/'tmp'),TMP=str(rt/'tmp'),APPDATA=str(rt/'data'),LOCALAPPDATA=str(rt/'local'),DSH_TELEMETRY_DISABLED='1')
 try:
  proc=subprocess.run([str(a.node),str(rt/'native.mjs')],cwd=rt,env=env,capture_output=True,timeout=40)
  if proc.returncode:raise RuntimeError(proc.stderr.decode('utf8','replace')[-1400:])
  e=json.loads((rt/'saved.json').read_bytes())
  print(v,'verified official pins',len(pins),'dependency packages',len(seen),'asserted observations',len(e['checks']))
 finally:
  auth=rt/'tmp/synthetic-auth.yaml'
  if auth.is_file() and not auth.is_symlink() and auth.resolve().is_relative_to(rt):auth.unlink()
