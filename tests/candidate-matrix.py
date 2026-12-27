"""Exercise the current archives through offline official plugin management and native host components, with disposable profiles.
No external downloads, store configuration, production installs, account credentials or model calls.
"""
import argparse,concurrent.futures,hashlib,importlib.util,json,os,shutil,subprocess,sys,tarfile
from pathlib import Path as P
HERE=P(__file__).resolve().parent
def load(n,p):
    spec=importlib.util.spec_from_file_location(n,p);m=importlib.util.module_from_spec(spec);spec.loader.exec_module(m);return m
b=load('fusion_testbuild',HERE/'build-candidate.py')
H=(('host4','0.3.0-rc.4'),('host5','0.3.0-rc.5'),('qa-alpha','0.4.0-alpha.1'))
H4=H+(('qa-rc1','0.4.0-rc.1'),)
PREVIOUS='2.2.0'
PREVIOUS_SHA={'local':'fbcb0af70c0a3065ae5c28d07792e7a35b1539ff8ebdf0782fa104b1667d27a2','npm':'5c2e4db2fec07b344dc6b8357033bdc26b90d9f66606f716d793204311cd129e'}
OLD={'dsh-fusion-mode-2.1.2.tgz':'67f40d60a9c2515b4a91da26cfec8184b72cf97212b68b89ce679c71b93c867b','dsh-fusion-mode-2.1.2-0.3.0-rc.4.tgz':'b06cc75a277b6c160af042171e49355caea70e7ad45e6c6bda1430893292dc93','dsh-fusion-mode-2.1.2-0.3.0-rc.5.tgz':'a5eafe6d9b80daf0f4470e24a6c3540e624bc8a2fa2441bfc4ccc940c712e3b2','dsh-fusion-mode-2.1.2-0.4.0-alpha.1.tgz':'8a7a81201833536dc6d306f3dff26765c31b179758c33eb3d914712fa2151fb0'}
def save(p,r):p.write_bytes((json.dumps(r,ensure_ascii=False,indent=2,sort_keys=True)+'\n').encode())
def one(sample,ver,identity,a):
    key=sample+'-'+identity;d=a.out/key;d.mkdir()
    real=a.stage/sample;vendor=real/'node_modules/@deepseek-ai'
    if sample=='qa-rc1':
        assert json.loads((real/'sample.json').read_bytes())['version']==ver
        assert all(b.sha((vendor/k).read_bytes())==h for k,h in b.gen.target()['boundaryProfiles'][-1].items())
    else:b.gen.verified(ver,lambda k:(vendor/k).read_bytes())
    if a.node.resolve()==a.pnpm.resolve() or not a.pnpm.is_file():raise ValueError('official runtime/manager inputs missing')
    env=b.isol(d);env['PATH']=str(a.node.parent)+os.pathsep+env['PATH'];env['DSH_HOME']=str(d/'dsh-home')
    env['EXPECT_PREFIX']='1';(d/'dsh-home').mkdir();(d/'work').mkdir()
    (d/'FUSION-CANDIDATE-LAB').write_bytes(b'synthetic-only\n')
    symlink="import fs from 'node:fs';fs.symlinkSync(process.argv[1],process.argv[2],'junction')"
    subprocess.run([str(a.node),'--input-type=module','-e',symlink,str(real/'node_modules'),str(d/'node_modules')],env=env,cwd=d,check=True)
    try:
        name='@local/dsh-fusion-mode' if identity=='local' else 'dsh-fusion-mode'
        current=a.packages/(b.builder.LOCAL_TGZ if identity=='local' else b.builder.NPM_TGZ)
        if a.previous_portable:
            previousVersion=PREVIOUS;oldEligible=True
            old=a.previous_portable/(f'dsh-fusion-mode-{PREVIOUS}'+('-local' if identity=='local' else '')+'.tgz')
            assert b.sha(old.read_bytes())==PREVIOUS_SHA[identity]
        else:
            previousVersion='2.1.2';oldEligible=identity=='local' or sample=='qa-alpha'
            old=a.old/('GitHub/dsh-fusion-mode-2.1.2-'+ver+'.tgz' if identity=='local' else 'Desktop-npm/dsh-fusion-mode-2.1.2.tgz')
            assert b.sha(old.read_bytes())==OLD[old.name]
        for phase,pack in [('old',old),('current',current)]:
            members=b.archive(pack);m=json.loads(members['package.json'])
            assert m['name']==name and m['version']==(previousVersion if phase=='old' else b.gen.VERSION)
            save(d/(phase+'-expected.json'),{'version':m['version'],'members':{k:b.sha(v) for k,v in members.items()}})
        for name0 in ('manager-upgrade.test.mjs','native-integration.test.mjs'):shutil.copyfile(HERE/name0,d/name0)
        def run(label,*args,timeout=95):
            cmd=[str(a.node),*[str(x) for x in args]];p=subprocess.run(cmd,env=env,cwd=real,capture_output=True,timeout=timeout)
            if p.returncode:
                # Logs only relate to this fixture. No actual login/session data.
                data=(p.stdout+p.stderr).decode('utf8','replace')[-3500:]
                raise RuntimeError(key+' '+label+' '+data)
            tail=p.stdout.decode('utf8','replace').strip().splitlines()
            row=json.loads(tail[-1]);save(d/(label+'.json'),row);return row
        obj=[]
        def mgr(label,pack,scope):return run(label,d/'manager-upgrade.test.mjs',label,ver,d,name,a.pnpm,pack,d/(scope+'-expected.json'))
        obj.append(mgr('init',current,'current'))
        if oldEligible:obj.append(mgr('old',old,'old'))
        obj.append(mgr('current' if oldEligible else 'cold',current,'current'))
        if not a.manager_only:
            native=run('native',d/'native-integration.test.mjs',ver,d,name,timeout=100)
            assert native['name']==name and native['v']==ver;obj.append({'nativeChecks':native['observations']})
        obj.append(mgr('remove',current,'current'))
        if oldEligible:obj.append(mgr('rollback',old,'old'));obj.append(mgr('uninstall',old,'old'))
        # Independently install the actual current package starting empty, including empty old state.
        if oldEligible:obj.append(mgr('cold',current,'current'))
        result={'host':ver,'identity':name,'previousVersion':previousVersion,'currentVersion':b.gen.VERSION,'oldEligible':oldEligible,'offline':True,'steps':obj};save(a.out/(key+'.json'),result)
        return key,len(obj)
    finally:
        link=d/'node_modules'
        if link.is_junction() and link.resolve()==(real/'node_modules').resolve():link.rmdir()
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    for n in ('stage','node','pnpm','packages','out'):ap.add_argument('--'+n,type=P,required=True)
    prior=ap.add_mutually_exclusive_group(required=True);prior.add_argument('--old',type=P,help='original version-specific 2.1.2 release tree');prior.add_argument('--previous-portable',type=P,help='retained, pinned portable 2.2.0 release directory')
    ap.add_argument('--manager-only',action='store_true');ap.add_argument('--one',choices=[s+'-'+i for s,v in H4 for i in ('local','npm')]);ap.add_argument('--jobs',type=int,choices=[1,2,3],default=2)
    a=ap.parse_args();hosts=H4 if a.previous_portable else H
    if a.one and not any(a.one==s+'-'+i for s,v in hosts for i in ('local','npm')):ap.error('sample unavailable for this previous version')
    a.out=a.out.resolve();a.out.mkdir(parents=True,exist_ok=False)
    summary={}
    with concurrent.futures.ThreadPoolExecutor(a.jobs) as pool:
        futures={pool.submit(one,s,v,i,a):s+'-'+i for s,v in hosts for i in ('local','npm') if a.one in (None,s+'-'+i)}
        for f in concurrent.futures.as_completed(futures):
            k=futures[f]
            try:r=f.result();summary[k]={'passed':True,'steps':r[1]};print('PASS',*r,flush=True)
            except Exception as e:summary[k]={'passed':False,'error':str(e)};print('FAIL',k,str(e),flush=True)
    save(a.out/'matrix.json',summary)
    if not all(v['passed'] for v in summary.values()):sys.exit(1)
if __name__=='__main__':main()
