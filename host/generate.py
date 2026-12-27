"""Build one portable bundle. The published host samples are exact build-time references, not runtime version pins."""
import argparse, hashlib, json, pathlib, re, sys
P=pathlib.Path
HERE=P(__file__).resolve().parents[1]
from importlib.util import spec_from_file_location,module_from_spec
spec=spec_from_file_location('fusion_baseline_compat',HERE/'baseline/compat.py')
compat=module_from_spec(spec);spec.loader.exec_module(compat)
VERSIONS=('0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1')
# package.json is the sole editable current release version. Keep the runtime matrix independent.
SOURCE_MANIFEST=json.loads((HERE/'package.json').read_bytes())
VERSION=SOURCE_MANIFEST['version']
if SOURCE_MANIFEST.get('name')!='@local/dsh-fusion-mode' or SOURCE_MANIFEST.get('private') is not True or not re.fullmatch(r'(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)',VERSION):
    raise ValueError('invalid source release manifest')
RANGE='>=0.3.0-rc.4 <0.5.0-0'
CRITICAL=('dsh-client-connection','dsh-host-webserver','dsh-agent-preset-registry','dsh-system-prompt',
          'dsh-scope','cordis-plugin-include','cordis-plugin-loader')
SCOPE_SHA='2829df71d76e08941457d4dd173eac60783e55354921137c8b75e8b5c0d2ecca'
PINS=json.loads((HERE/'host/pins.json').read_bytes())
FILES=('index.mjs','backend/store.mjs','backend/styles.mjs','backend/atomic.mjs','frontend/client.js','frontend/editor.css',
       'fusion-persona.mjs','persona.zh.txt','host/adapter.mjs','host/assistant-persona.mjs','host/compat.mjs',
       'NOTICE.md','LICENSE','LICENSE-BOWLUNA','LICENSE-upstream','README.zh.md')
def must(ok,e):
    if not ok:raise ValueError(e)
def j(x):return (json.dumps(x,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
def boundary(v):
    return {p+'/lib/index.js':(SCOPE_SHA if p=='dsh-scope' else PINS[v][p+'/lib/index.js']) for p in CRITICAL}
def target():
    profiles=[]
    for v in VERSIONS:
        item=boundary(v)
        if item not in profiles:profiles.append(item)
    # Desktop rc.1 changes only the loader's relative import extension helpers.
    profiles.append({**boundary('0.4.0-alpha.1'),'cordis-plugin-loader/lib/index.js':'cd24cd9c418f03949d26b3671d999855eab731ecc35bfdd2cccdb0cf3eae1434'})
    return {'schema':1,'range':RANGE,'boundaryProfiles':profiles}
def verified(v,read):
    must(hashlib.sha256(read('dsh-scope/lib/index.js')).hexdigest()==SCOPE_SHA,'scope identity drift')
    for key,sha in PINS[v].items():
        data=read(key)
        must(hashlib.sha256(data).hexdigest()==sha,f'interface drift {v} {key}')
    # Exact baseline pins, including package versions and official Standard patch.
    compat.get_verified(v,read)
def bundle(v=None):
    # Compatibility with old build invocations. Every known sample gets exactly the same files.
    must(v is None or v in VERSIONS,'unknown verification sample')
    patch="- insert:\n    - id: fusion-editor\n      name: '@local/dsh-fusion-mode'\n"
    src=(HERE/'frontend/client.js').read_text(encoding='utf8')
    must(len(re.findall(r'(?m)^export\s+function\s+mountFusionEditor\s*\(',src))==1,'frontend export contract')
    body=re.sub(r'(?m)^export\s+function\s+mountFusionEditor\s*\(','function mountFusionEditor(',src,count=1)
    must(not re.search(r'(?m)^\s*(?:import|export)\s',body),'frontend must be self-contained')
    wrap=(HERE/'host/client-wrapper.js').read_text(encoding='utf8')
    must(wrap.count('/*__FUSION_EDITOR_BODY__*/')==1,'wrapper marker')
    manifest={'name':'@local/dsh-fusion-mode','version':VERSION,'private':True,'type':'module',
      'license':'MIT','main':'./index.mjs','exports':{'.':'./index.mjs','./legacy':'./fusion-persona.mjs',
        './assistant-persona':'./host/assistant-persona.mjs','./client':'./client.js','./package.json':'./package.json'},
      'engines':{'dsh':RANGE,'node':'^24.22.3 || >=26.13.1'},'dsh':{'bundle':{'patch':'./cordis.patch.yml'},
         'client':{'platform':'web','inject':['@deepseek-ai/dsh-client-ui-settings','@deepseek-ai/dsh-client-ui-react']}}}
    out={f:(HERE/f).read_bytes() for f in FILES}
    out.update({'package.json':j(manifest),'cordis.patch.yml':patch.encode(),'host/target.json':j(target()),
                'client.js':wrap.replace('/*__FUSION_EDITOR_BODY__*/',body).encode()})
    return out
def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--official-rc4',required=True,type=P);ap.add_argument('--official-rc5',required=True,type=P)
    g=ap.add_mutually_exclusive_group(required=True);g.add_argument('--desktop',type=P);g.add_argument('--official-alpha',type=P)
    ap.add_argument('--output',required=True,type=P);ap.add_argument('--verify',action='store_true')
    a=ap.parse_args();ar=None
    try:
        verified(VERSIONS[0],lambda key:(a.official_rc4/key).read_bytes())
        verified(VERSIONS[1],lambda key:(a.official_rc5/key).read_bytes())
        if a.desktop:
            must(json.loads((a.desktop/'resources/runtime/primary-runtime/runtime.json').read_bytes())['desktopVersion']==VERSIONS[2],'desktop version drift')
            ar=compat.Asar(a.desktop/'resources/app.asar')
            verified(VERSIONS[2],ar.read)
        else:verified(VERSIONS[2],lambda key:(a.official_alpha/key).read_bytes())
        if not a.verify:a.output.mkdir(parents=True,exist_ok=False)
        for v in VERSIONS:
            payload=bundle(v);dest=a.output/v
            if not a.verify:
                dest.mkdir()
                for f,data in sorted(payload.items()):
                    p=dest/f;p.parent.mkdir(parents=True,exist_ok=True)
                    with p.open('xb') as fp:fp.write(data)
            must({p.relative_to(dest).as_posix() for p in dest.rglob('*') if p.is_file()}==set(payload),'bundle payload mismatch')
            for f,data in payload.items():must((dest/f).read_bytes()==data,'bundle drift '+f)
            print('OK verified host sample and portable bundle',v,len(payload))
    finally:
        if ar:ar.f.close()
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError) as e:sys.exit(str(e))
