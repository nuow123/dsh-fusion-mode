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
 # Fixed lab junction to read-only official native packages; never writes their target.
 js="import fs from 'node:fs';fs.symlinkSync(process.argv[1],process.argv[2],'junction')"
 subprocess.run([str(a.node),'--input-type=module','-e',js,str(src/'@deepseek-ai'),str(nm/'@deepseek-ai')],check=True)
 pins=json.loads((S/'host/pins.json').read_bytes())[v]
 for k,vhash in pins.items():assert sha(nm/'@deepseek-ai'/k)==vhash
 dest=nm/'@local/dsh-fusion-mode'
 if not dest.exists(): shutil.copytree(a.bundles/v,dest)
 for d in ('home','data','local','tmp','dsh-home'):(rt/d).mkdir(exist_ok=True)
 shutil.copyfile(S/'tests/protected-transport.test.mjs',rt/'native.mjs');shutil.copyfile(S/'tests/native-fixture.mjs',rt/'native-fixture.mjs')
 env={k:os.environ[k] for k in ('SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE','PATH') if k in os.environ}
 env.update(HOME=str(rt/'home'),USERPROFILE=str(rt/'home'),DSH_HOME=str(rt/'dsh-home'),TEMP=str(rt/'tmp'),TMP=str(rt/'tmp'),APPDATA=str(rt/'data'),LOCALAPPDATA=str(rt/'local'),DSH_TELEMETRY_DISABLED='1')
 try:
  proc=subprocess.run([str(a.node),str(rt/'native.mjs')],cwd=rt,env=env,capture_output=True,timeout=40)
  if proc.returncode:raise RuntimeError(proc.stderr.decode('utf8','replace')[-1400:])
  e=json.loads((rt/'saved.json').read_bytes())
  print(v,'verified official pins',len(pins),'official component graph','asserted observations',len(e['checks']))
 finally:
  link=nm/'@deepseek-ai'
  if link.is_junction() and link.resolve()==(src/'@deepseek-ai').resolve():link.rmdir()
  auth=rt/'tmp/synthetic-auth.yaml'
  if auth.is_file() and not auth.is_symlink() and auth.resolve().is_relative_to(rt):auth.unlink()
