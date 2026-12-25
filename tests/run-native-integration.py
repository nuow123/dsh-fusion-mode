"""Replay the native transport/session/browser fixture on the output of host/test-isolated.py. No live profile."""
import argparse,json,os,pathlib,shutil,subprocess,sys
P=pathlib.Path
def main():
 ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--stage',required=True,type=P);ap.add_argument('--node',required=True,type=P);ap.add_argument('--version',choices=['0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1']);a=ap.parse_args()
 if not a.stage.is_absolute() or not a.node.is_absolute():ap.error('absolute isolated stage and node required')
 for nm,v in [('host4','0.3.0-rc.4'),('host5','0.3.0-rc.5'),('qa-alpha','0.4.0-alpha.1')]:
  if a.version and v!=a.version:continue
  rt=a.stage/nm;roots=[d for d in rt.glob('fusion200-host-QA-*') if d.is_dir() and (d/'results.json').is_file()]
  if len(roots)!=1:raise RuntimeError('use a fresh dedicated stage with exactly one completed QA profile per version')
  d=roots[0];assert d.resolve().parent==rt.resolve() and not d.is_symlink()
  prior=json.loads((d/'results.json').read_bytes());assert [x['phase'] for x in prior]==['old','new'] and all(x['v']==v for x in prior)
  runner=d/'native-integration.test.mjs';shutil.copyfile(P(__file__).with_name('native-integration.test.mjs'),runner)
  env={k:os.environ[k] for k in ('PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE') if k in os.environ}
  env.update(HOME=str(d/'home'),USERPROFILE=str(d/'home'),APPDATA=str(d/'appdata'),LOCALAPPDATA=str(d/'localdata'),TEMP=str(d/'tmp'),TMP=str(d/'tmp'),DSH_HOME=str(d/'dsh-home'),DSH_TELEMETRY_DISABLED='1',EXPECT_PREFIX='1')
  result=subprocess.run([str(a.node),str(runner),v,str(d),'new'],cwd=rt,env=env,timeout=65)
  if result.returncode:sys.exit(result.returncode)
if __name__=='__main__':main()
