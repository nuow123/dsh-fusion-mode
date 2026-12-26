"""Run the native integration fixture inside fresh isolated host subtrees. No real profile or model."""
import argparse,json,os,pathlib,shutil,subprocess,sys,tempfile
P=pathlib.Path;HERE=P(__file__).resolve().parents[1]
VERSIONS={'0.3.0-rc.4':'host4','0.3.0-rc.5':'host5','0.4.0-alpha.1':'qa-alpha'}
def run(args,env,cwd):
    r=subprocess.run([str(x) for x in args],env=env,cwd=cwd,capture_output=True,timeout=140)
    if r.returncode:
        print(r.stdout.decode('utf8','replace')[-4000:]);print(r.stderr.decode('utf8','replace')[-4000:],file=sys.stderr)
        raise RuntimeError('fixture command failed '+str(r.returncode))
    return r.stdout
def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('--stage',required=True,type=P);p.add_argument('--packages',required=True,type=P)
    p.add_argument('--old-packages',required=True,type=P);p.add_argument('--node',required=True,type=P)
    p.add_argument('--version',choices=VERSIONS);p.add_argument('--native-runtime',action='store_true',help='ordinary host Node runtime with synthetic environment, no added test permission gate');a=p.parse_args()
    npm=P(shutil.which('npm.cmd')).resolve().parent/'node_modules/npm/bin/npm-cli.js'
    for v in ([a.version] if a.version else VERSIONS):
        rt=a.stage/VERSIONS[v];r=P(tempfile.mkdtemp(dir=rt,prefix='fusion200-host-QA-'))
        for k in ('home','dsh-home','profile','work','tmp','appdata','localdata','cache','global'):(r/k).mkdir()
        for k in ('blank.npmrc','blank-global.npmrc'):(r/k).touch()
        d=r/'home/.dsh-fusion-mode';d.mkdir();file=d/'persona.md'
        content=b'<!-- fusion-mode: append -->\\nSYNTHETIC_LEGACY {{model}}\\n'.replace(b'\\n',b'\n')
        file.write_bytes(content)
        env={k:os.environ[k] for k in ('PATH','SystemRoot','WINDIR','PROCESSOR_ARCHITECTURE','COMSPEC','PATHEXT') if k in os.environ}
        env.update(HOME=str(r/'home'),USERPROFILE=str(r/'home'),APPDATA=str(r/'appdata'),LOCALAPPDATA=str(r/'localdata'),TEMP=str(r/'tmp'),TMP=str(r/'tmp'),DSH_HOME=str(r/'dsh-home'),NPM_CONFIG_CACHE=str(r/'cache'),NPM_CONFIG_USERCONFIG=str(r/'blank.npmrc'),NPM_CONFIG_GLOBALCONFIG=str(r/'blank-global.npmrc'),NPM_CONFIG_PREFIX=str(r/'global'),NPM_CONFIG_REGISTRY='https://registry.npmjs.org/',NPM_CONFIG_IGNORE_SCRIPTS='true',NPM_CONFIG_AUDIT='false',NPM_CONFIG_FUND='false',NPM_CONFIG_UPDATE_NOTIFIER='false')
        runner=r/'host.test.mjs';shutil.copyfile(HERE/'tests/host.test.mjs',runner)
        node=a.node.resolve();flags=['--permission','--allow-fs-read=*','--allow-fs-write='+str(r)]
        assert run([node,'--version'],env,rt).strip()==b'v24.22.3'
        run([node,*flags,'--input-type=module','-e',"import {initProfile} from '@deepseek-ai/dsh-app-boot'; initProfile(process.argv[1],['@deepseek-ai/dsh-web-app','@local/dsh-fusion-mode'])",r/'profile'],env,rt)
        results=[]
        for phase,source,ver in [('old',a.old_packages,'1.3.0'),('new',a.packages,'2.1.1')]:
            f=source/f'dsh-fusion-mode-{ver}-{v}.tgz'
            target=r/(phase+'.tgz');shutil.copyfile(f,target)
            run([node,npm,'install','--offline','--ignore-scripts','--no-audit','--no-fund','--no-bin-links',target],env,r/'profile')
            data=run([node,*([] if a.native_runtime else flags),runner,v,r,phase],env,rt)
            result=json.loads(data);results.append(result);print(json.dumps(result),flush=True)
            assert file.read_bytes()==content
        (r/'results.json').write_text(json.dumps(results,indent=2),encoding='utf8')
        print('Evidence: '+str(r/'results.json'),flush=True)
if __name__=='__main__':main()
