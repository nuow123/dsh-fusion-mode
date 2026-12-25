"""Generate exact host bundles, verifying old and new API pins. No installs or publish."""
import argparse, hashlib, json, pathlib, re, sys
P=pathlib.Path
HERE=P(__file__).resolve().parents[1]
from importlib.util import spec_from_file_location,module_from_spec
spec=spec_from_file_location('fusion_baseline_compat',HERE/'baseline/compat.py')
compat=module_from_spec(spec);spec.loader.exec_module(compat)
VERSIONS=('0.3.0-rc.4','0.3.0-rc.5','0.4.0-alpha.1')
PINS=json.loads((HERE/'host/pins.json').read_bytes())
FILES=('index.mjs','backend/store.mjs','backend/styles.mjs','backend/atomic.mjs','frontend/client.js','frontend/editor.css',
       'fusion-persona.mjs','persona.zh.txt','host/adapter.mjs','host/assistant-persona.mjs',
       'NOTICE.md','LICENSE','LICENSE-BOWLUNA','LICENSE-upstream','README.zh.md')
def must(ok,e):
    if not ok:raise ValueError(e)
def j(x):return (json.dumps(x,ensure_ascii=False,sort_keys=True,indent=2)+'\n').encode()
def verified(v,read):
    for key,sha in PINS[v].items():
        data=read(key)
        must(hashlib.sha256(data).hexdigest()==sha,f'interface drift {v} {key}')
    # Exact baseline pins, including package versions and official Standard patch.
    compat.get_verified(v,read)
def bundle(v):
    legacy=(HERE/'baseline/bundles'/v/'cordis.patch.yml').read_text(encoding='utf8')
    must(legacy.count("name: '@local/dsh-fusion-mode'")==1,'unexpected legacy row')
    patch=legacy.replace("name: '@local/dsh-fusion-mode'","name: '@local/dsh-fusion-mode/legacy'").rstrip()+'\n'
    patch+="- insert:\n    - id: fusion-editor\n      name: '@local/dsh-fusion-mode'\n"
    src=(HERE/'frontend/client.js').read_text(encoding='utf8')
    must(len(re.findall(r'(?m)^export\s+function\s+mountFusionEditor\s*\(',src))==1,'frontend export contract')
    body=re.sub(r'(?m)^export\s+function\s+mountFusionEditor\s*\(','function mountFusionEditor(',src,count=1)
    must(not re.search(r'(?m)^\s*(?:import|export)\s',body),'frontend must be self-contained')
    wrap=(HERE/'host/client-wrapper.js').read_text(encoding='utf8')
    must(wrap.count('/*__FUSION_EDITOR_BODY__*/')==1,'wrapper marker')
    manifest={'name':'@local/dsh-fusion-mode','version':'2.1.0','private':True,'type':'module',
      'license':'MIT','main':'./index.mjs','exports':{'.':'./index.mjs','./legacy':'./fusion-persona.mjs',
        './assistant-persona':'./host/assistant-persona.mjs','./client':'./client.js','./package.json':'./package.json'},
      'engines':{'dsh':v,'node':'>=20'},'dsh':{'bundle':{'patch':'./cordis.patch.yml'},
         'client':{'platform':'web','inject':['@deepseek-ai/dsh-client-ui-settings','@deepseek-ai/dsh-client-ui-react']}}}
    out={f:(HERE/f).read_bytes() for f in FILES}
    out.update({'package.json':j(manifest),'cordis.patch.yml':patch.encode(),'host/target.json':j({'version':v,'pins':PINS[v]}),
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
            print('OK exact host and bundle',v,len(payload))
    finally:
        if ar:ar.f.close()
if __name__=='__main__':
    try:main()
    except (OSError,ValueError,KeyError) as e:sys.exit(str(e))
