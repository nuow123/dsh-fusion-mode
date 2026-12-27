"""Offline, synthetic cache-field regression; see cache-guide.md. Never reads an installed user profile."""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

BASE='0343e5491cf92beef0c5c9ed2e32f5d11474696d'
FILES=('backend/store.mjs','backend/atomic.mjs','backend/styles.mjs','fusion-persona.mjs','host/assistant-persona.mjs','persona.zh.txt')
MODULES=('cordis','dsh-session','dsh-session-data','dsh-session-projection','dsh-session-store','dsh-agent',
         'dsh-system-prompt','dsh-tools','dsh-tool-registry-native','dsh-llm','dsh-llm-deepseek','dsh-token-meter','dsh-agent-loop','dsh-time-context','dsh-tool-todo','dsh-app-boot','cordis-plugin-include','cordis-plugin-loader','dsh-client-connection','dsh-agent-preset-registry')
VERSIONS=('0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1')
HERE=Path(__file__).resolve().parent
sha=lambda b:hashlib.sha256(b).hexdigest()

def check(flag,msg):
    if not flag:raise RuntimeError(msg)

def records(root):
    # The read-only child runs real store validation, not a write or storage durability test.
    defaults=dict(name='fixture-A',description='',style='fusion',baseMode='fusion',promptMode='default',prompt='',overrides={})
    for name in ('base','renamed','append','replace','forbidden'):
        id='fusion-a-'+('2' if name in ('replace','forbidden') else '1')*32
        c=defaults.copy()
        if name=='renamed':c.update(name='renamed label',description='new metadata only')
        if name=='append':c.update(promptMode='append',prompt='SYNTH_ONLY_A {{model}}')
        if name=='replace':c.update(name='fixture-B',promptMode='replace',prompt='SYNTH_ONLY_B {{model}}',overrides={'tool-todo':False})
        if name=='forbidden':c.update(overrides={'agent-instructions':False})
        at='2030-01-04T12:00:00.000Z'
        record=dict(schema=1,id=id,deleted=False,createdAt=at,updatedAt=at,generation=1,config=c,history=[dict(n=1,at=at,by='create',config=c)])
        d=root/'records'/name/'.dsh-fusion-mode'/'assistants-v2';d.mkdir(parents=True)
        (d/(id+'.json')).write_text(json.dumps(record,ensure_ascii=False),encoding='utf-8')

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--node',type=Path,required=True,help='Node 24 executable')
    ap.add_argument('--runtime',action='append',type=Path,required=True,help='DSH runtime containing node_modules; repeat for multiple versions')
    ap.add_argument('--source',type=Path,default=HERE.parent,help='candidate checkout')
    ap.add_argument('--desktop',type=Path,help='optional Desktop install root; verifies alpha test inputs against resources/app.asar')
    ap.add_argument('--out',type=Path,help='create NEW JSON evidence file; stdout when omitted')
    a=ap.parse_args()
    source=a.source.resolve(strict=True);node=a.node.resolve(strict=True);script=(HERE/'cache-wire.mjs').resolve(strict=True)
    if a.out:check(not a.out.exists(),'Output exists; choose a new evidence path.')
    nodeVersion=subprocess.check_output([str(node),'--version'],encoding='ascii').strip()
    check(nodeVersion.startswith('v24.'),'Use a verified Node 24 runtime with the permission model.')
    git=['git','--no-optional-locks','-c','safe.directory='+source.as_posix(),'-C',str(source)]
    gb=lambda name:subprocess.check_output([*git,'show',BASE+':'+name],timeout=10)
    baselinePins=json.loads(gb('baseline/pins.json'))
    check(json.loads(gb('package.json'))['version']=='2.1.2','Baseline version mismatch')
    candidateVersion=json.loads((source/'package.json').read_bytes())['version']
    sourceHashes={}
    results={}
    with tempfile.TemporaryDirectory(prefix='fusion-cache-lab-') as tmp:
        lab=Path(tmp).resolve(strict=True)
        old=lab/'baseline';current=lab/'candidate'
        # Copy only public, enumerated program inputs. No assistant records, private Markdown, other files or plugins are searched.
        for f in FILES:
            b=gb(f);c=(source/f).read_bytes()
            for dest,data in ((old,b),(current,c)):
                p=dest/f;p.parent.mkdir(parents=True,exist_ok=True);p.write_bytes(data)
            sourceHashes[f]={'2.1.2':sha(b),'candidate':sha(c)}
        for f in ('host/compat.mjs',):
            p=source/f
            if p.is_file():
                raw=p.read_bytes();dst=current/f;dst.parent.mkdir(parents=True,exist_ok=True);dst.write_bytes(raw)
                sourceHashes[f]={'2.1.2':None,'candidate':sha(raw)}
        # Load only the existing official ASAR reader when expressly given an installation.
        archive=None
        if a.desktop:
            install=a.desktop.resolve(strict=True)
            check(json.loads((install/'resources/runtime/primary-runtime/runtime.json').read_bytes())['desktopVersion']==VERSIONS[-1],'Desktop version differs')
            sys.dont_write_bytecode=True
            spec=importlib.util.spec_from_file_location('fusion_cache_asar',source/'baseline/compat.py')
            compat=importlib.util.module_from_spec(spec);spec.loader.exec_module(compat)
            archive=compat.Asar(install/'resources/app.asar')
        try:
            for rr in a.runtime:
                rt=rr.resolve(strict=True);host=rt/'node_modules/@deepseek-ai'
                ver=json.loads((host/'dsh/package.json').read_bytes())['version']
                check(ver in VERSIONS and ver not in results,'Unsupported or duplicate runtime: '+ver)
                inspected={}
                for key in sorted({n+'/lib/index.js' for n in MODULES}|{'dsh-web-app/presets/standard.patch.yml'}):
                    raw=(host/key).read_bytes();digest=sha(raw)
                    if key in baselinePins[ver]:check(digest==baselinePins[ver][key],'Pinned host drift in '+key)
                    if archive and ver==VERSIONS[-1]:check(archive.read(key)==raw,'Desktop ASAR mismatch: '+key)
                    inspected[key]=digest
                pair={}
                for label,snapshot in (('baseline',old),('candidate',current)):
                    f=lab/(ver+'-'+label);f.mkdir()
                    for d in ('home','dsh','work','tmp','appdata','local'):(f/d).mkdir()
                    (f/'cache-lab.txt').write_bytes(b'SYNTHETIC CACHE LAB\n');records(f)
                    # Start with a new environment. Never forward auth, npm, proxy, model, or profile settings.
                    env={k:os.environ[k] for k in ('SystemRoot','WINDIR','COMSPEC','PATHEXT','PROCESSOR_ARCHITECTURE') if k in os.environ}
                    env.update(HOME=str(f/'home'),USERPROFILE=str(f/'home'),APPDATA=str(f/'appdata'),LOCALAPPDATA=str(f/'local'),
                               DSH_HOME=str(f/'dsh'),TMP=str(f/'tmp'),TEMP=str(f/'tmp'),TMPDIR=str(f/'tmp'),
                               TZ='UTC',DSH_TELEMETRY_DISABLED='1')
                    runner=lab/'wire.mjs'
                    if not runner.exists():runner.write_bytes(script.read_bytes())
                    cmd=[str(node),'--permission','--allow-fs-read='+str(rt/'node_modules'),'--allow-fs-read='+str(lab),
                         str(runner),str(rt),str(snapshot),str(f)]
                    p=subprocess.run(cmd,cwd=f/'work',env=env,capture_output=True,timeout=35)
                    if p.returncode:
                        raise RuntimeError(ver+' '+label+' failed: '+p.stderr.decode('utf-8','replace')[-2500:])
                    pair[label]=json.loads(p.stdout)
                check(pair['baseline']==pair['candidate'],'Synthetic request or semantic delta differs from 2.1.2 on '+ver+'; investigate; do not claim parity.')
                row=pair['candidate'];check(row['version']==ver and row['node']==nodeVersion,'Runtime identity mismatch')
                results[ver]={'runtimeDigests':inspected,'desktopAsarMatched':bool(archive and ver==VERSIONS[-1]),
                              'baselineAndCandidateEqual':True,'requestsPerSide':row['fixtureRequests'],'data':row}
        finally:
            if archive:archive.f.close()
    report={'baselineCommit':BASE,'candidateManifestVersion':candidateVersion,'node':nodeVersion,'sourceSHA256':sourceHashes,
            'scope':'Local native AgentLoop, synthetic sessions/tools/replies; no live provider, profile, prompt cache, publication, tokenizer or cost estimate.',
            'runtimeCount':len(results),'requestsBothSides':sum(2*r['requestsPerSide'] for r in results.values()),'results':results}
    bits=(json.dumps(report,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode('utf-8')
    if a.out:
        with a.out.open('xb') as fh:fh.write(bits)
        print('PASS:',len(results),'hosts;',report['requestsBothSides'],'synthetic requests; live requests: 0; JSON SHA256',sha(bits))
    else:sys.stdout.buffer.write(bits)

if __name__=='__main__':main()
