"""Build both local candidate tarballs twice using pinned, already-available host inputs and OFFLINE npm pack."""
import argparse,hashlib,importlib.util,io,json,os,subprocess,sys,tarfile
from pathlib import Path as P
S=P(__file__).resolve().parents[1]
def mod(n,f):
    spec=importlib.util.spec_from_file_location(n,S/f);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
builder=mod('fusion_builder','build.py');npm_builder=mod('fusion_npm','build-npm.py');gen=builder.gen
def sha(data):return hashlib.sha256(data).hexdigest()
def archive(p):
    with tarfile.open(p,mode='r:gz') as t:
        members=t.getmembers();names=[e.name for e in members]
        if len(set(names))!=len(members) or any(not e.isreg() or not e.name.startswith('package/') for e in members):raise ValueError('invalid archive structure')
        return {e.name[8:]:t.extractfile(e).read() for e in members}
def isol(root):
    for d in ('home','tmp','cache','global','appdata','local','dsh'):(root/d).mkdir(parents=True)
    for f in ('user.npmrc','global.npmrc'):(root/f).touch()
    env={k:os.environ[k] for k in ('PATH','SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE') if k in os.environ}
    env.update(HOME=str(root/'home'),USERPROFILE=str(root/'home'),APPDATA=str(root/'appdata'),LOCALAPPDATA=str(root/'local'),
       DSH_HOME=str(root/'dsh'),TEMP=str(root/'tmp'),TMP=str(root/'tmp'),DSH_TELEMETRY_DISABLED='1',NPM_CONFIG_USERCONFIG=str(root/'user.npmrc'),NPM_CONFIG_GLOBALCONFIG=str(root/'global.npmrc'),
       NPM_CONFIG_CACHE=str(root/'cache'),NPM_CONFIG_PREFIX=str(root/'global'),NPM_CONFIG_REGISTRY='http://127.0.0.1:9/',NPM_CONFIG_OFFLINE='true',
       NPM_CONFIG_AUDIT='false',NPM_CONFIG_FUND='false',NPM_CONFIG_IGNORE_SCRIPTS='true',NPM_CONFIG_UPDATE_NOTIFIER='false',NO_UPDATE_NOTIFIER='1',CI='true')
    return env
def main():
    a=argparse.ArgumentParser(description=__doc__)
    for n in ('stage','node','npm-cli','out'):a.add_argument('--'+n,required=True,type=P)
    x=a.parse_args();stage=x.stage.resolve(strict=True);out=x.out.resolve();out.mkdir(parents=True,exist_ok=False)
    results=[]
    for i in (1,2):
        root=out/str(i);root.mkdir();env=isol(root);outdir=root/'packages'
        env['PATH']=str(x.node.parent)+os.pathsep+env['PATH']
        def run(args):subprocess.run([str(y) for y in args],cwd=S,env=env,check=True,timeout=90)
        opts=['--official-rc4',stage/'host4/node_modules/@deepseek-ai','--official-rc5',stage/'host5/node_modules/@deepseek-ai','--official-alpha',stage/'qa-alpha/node_modules/@deepseek-ai','--output',root/'bundles']
        run([sys.executable,'-B',S/'host/generate.py',*opts]);run([sys.executable,'-B',S/'host/generate.py',*opts,'--verify'])
        run([sys.executable,'-B',S/'build.py','--bundles',root/'bundles','--output',outdir])
        run([sys.executable,'-B',S/'build-npm.py','--bundle',root/'bundles'/gen.VERSIONS[-1],'--output',root/'npm-source'])
        run([x.node,x.npm_cli,'pack',root/'npm-source','--offline','--ignore-scripts','--silent','--pack-destination',outdir])
        local=gen.bundle();identities=[(builder.LOCAL_TGZ,local),('dsh-fusion-mode-2.2.0.tgz',npm_builder.npm_payload(local))]
        detail={}
        for name,files in identities:
            p=outdir/name;payload=archive(p);assert set(payload)==builder.REQUIRED and payload==files
            detail[name]={'bytes':p.stat().st_size,'sha256':sha(p.read_bytes()),'members':{n:sha(b) for n,b in sorted(payload.items())}}
        assert {k for k,b in local.items() if b!=identities[1][1][k]}=={'package.json','cordis.patch.yml','client.js','host/adapter.mjs'}
        (outdir/'SHA256SUMS.txt').write_bytes(''.join(d['sha256']+'  '+n+'\n' for n,d in detail.items()).encode('ascii'));results.append(detail)
    assert results[0]==results[1]
    (out/'build.json').write_bytes((json.dumps({'identicalBuilds':2,'packages':results[0],'onlyIdentityFilesDiffer':4},sort_keys=True,indent=2)+'\n').encode())
    print('Both identities reproducible, 20/20 vs each staged file. No publish/install.')
if __name__=='__main__':main()
