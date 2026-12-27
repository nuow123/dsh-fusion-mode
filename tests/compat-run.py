"""Exercise the generated portable plugin with three supplied official dependency trees. No installs/network.
Each fresh synthetic case is created beside (never inside) the tree's node_modules for native resolution.
Case directories and per-version evidence are retained. Use only a laboratory stage, not a user installation.
"""
import argparse,hashlib,importlib.util,json,os,pathlib,subprocess,tempfile
from concurrent.futures import ThreadPoolExecutor
P=pathlib.Path;HERE=P(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('fusion_generator',HERE/'host/generate.py')
gen=importlib.util.module_from_spec(spec);spec.loader.exec_module(gen)
def run(v,sample,stage,node,out):
    runtime=(stage/sample).resolve(strict=True);official=runtime/'node_modules/@deepseek-ai'
    if runtime.parent!=stage or runtime.name!=sample or not official.is_dir():raise ValueError('invalid official sample')
    if v=='0.4.0-rc.1':
        assert json.loads((runtime/'sample.json').read_bytes())['version']==v
        assert all(hashlib.sha256((official/k).read_bytes()).hexdigest()==h for k,h in gen.target()['boundaryProfiles'][-1].items())
    else:gen.verified(v,lambda key:(official/key).read_bytes())
    root=P(tempfile.mkdtemp(prefix='fusion220-compat-',dir=runtime)).resolve()
    if root.parent!=runtime:raise ValueError('unexpected fixture root')
    for n in ('home','profile','dsh-home','tmp','appdata','localdata'): (root/n).mkdir()
    dest=root/'profile/node_modules/@local/dsh-fusion-mode'
    for relative,data in gen.bundle().items():
        f=dest/relative;f.parent.mkdir(parents=True,exist_ok=True)
        with f.open('xb') as fp:fp.write(data)
    runner=root/'compat-host.mjs';runner.write_bytes((HERE/'tests/compat-host.mjs').read_bytes())
    env={k:os.environ[k] for k in ('PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE') if k in os.environ}
    env.update(HOME=str(root/'home'),USERPROFILE=str(root/'home'),DSH_HOME=str(root/'dsh-home'),
        APPDATA=str(root/'appdata'),LOCALAPPDATA=str(root/'localdata'),TEMP=str(root/'tmp'),TMP=str(root/'tmp'),DSH_TELEMETRY_DISABLED='1')
    proc=subprocess.run([str(node),str(runner),v,str(root)],cwd=runtime,env=env,capture_output=True,timeout=180)
    if proc.returncode:
        raise RuntimeError(v+' '+proc.stderr.decode('utf-8','replace')[-2800:]+'\ncase: '+str(root))
    data=json.loads(proc.stdout.decode('utf8').strip().splitlines()[-1])
    assert data['version']==v and data['checks']==len(data['passed']) and data['checks']>=72
    data['sample']=sample;data['case']=str(root)
    raw=(json.dumps(data,ensure_ascii=False,indent=2)+'\n').encode()
    with (out/(sample+'.json')).open('xb') as fp:fp.write(raw)
    return v,data['checks'],hashlib.sha256(raw).hexdigest()
def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--stage',type=P,required=True);parser.add_argument('--node',type=P,required=True);parser.add_argument('--output',type=P,required=True)
    a=parser.parse_args();stage=a.stage.resolve(strict=True);node=a.node.resolve(strict=True);out=a.output.resolve()
    out.mkdir(parents=True,exist_ok=False)
    if not node.is_file() or not stage.is_dir():raise ValueError('missing node or lab stage')
    samples=('host4','host5','qa-alpha')
    assert all(gen.bundle(v)==gen.bundle() for v in gen.VERSIONS)
    with ThreadPoolExecutor(3) as pool:
        jobs=[pool.submit(run,v,s,stage,node,out) for v,s in zip(gen.VERSIONS,samples)]
        if (stage/'qa-rc1').is_dir():jobs.append(pool.submit(run,'0.4.0-rc.1','qa-rc1',stage,node,out))
        for result in jobs:print(*result.result(),flush=True)
if __name__=='__main__':main()
