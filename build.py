"""Deterministically package one verified portable Fusion bundle (no installs/publish)."""
import argparse, gzip, hashlib, io, json, os, pathlib, tarfile
HERE=pathlib.Path(__file__).resolve().parent
from importlib.util import spec_from_file_location,module_from_spec
spec=spec_from_file_location('fusion_gen',HERE/'host/generate.py');gen=module_from_spec(spec);spec.loader.exec_module(gen)
SUPPORTED=gen.VERSIONS
LOCAL_NAME='@local/dsh-fusion-mode'
LOCAL_TGZ=f'dsh-fusion-mode-{gen.VERSION}-local.tgz'
NPM_TGZ=f'dsh-fusion-mode-{gen.VERSION}.tgz'
REQUIRED={'package.json','cordis.patch.yml','backend/store.mjs','backend/styles.mjs','backend/atomic.mjs','frontend/client.js','frontend/editor.css','fusion-persona.mjs','persona.zh.txt','NOTICE.md','LICENSE-BOWLUNA','LICENSE-upstream','LICENSE','index.mjs','client.js','host/adapter.mjs','host/assistant-persona.mjs','host/compat.mjs','host/target.json','README.zh.md'}
def must(cond,message):
    if not cond: raise ValueError(message)
def plain(p):
    # Windows directory reparse points (including junctions) are not accepted.
    st=p.lstat()
    return not p.is_symlink() and not (getattr(st,'st_file_attributes',0)&0x400)
def payload(bundle,v):
    must(bundle.is_dir() and plain(bundle),'invalid bundle directory')
    files={}
    for base,dirs,names in os.walk(bundle,followlinks=False):
        for d in dirs: must(plain(pathlib.Path(base)/d),'linked directory')
        for n in names:
            p=pathlib.Path(base)/n
            rel=p.relative_to(bundle).as_posix()
            must(p.is_file() and plain(p) and p.stat().st_nlink==1,'linked/non-regular payload')
            must(not any(part.startswith('.') or part in ('node_modules','tests','baseline') for part in rel.split('/')),'forbidden payload')
            files[rel]=p.read_bytes()
    must(REQUIRED==set(files),'unexpected or missing payload: '+str(REQUIRED.symmetric_difference(set(files))))
    m=json.loads(files['package.json'])
    must(m.get('name')==LOCAL_NAME and m.get('version')==gen.VERSION and m.get('private') is True,'invalid current local identity/version')
    must(v in SUPPORTED and m.get('engines')=={'dsh':gen.RANGE,'node':'^24.22.3 || >=26.13.1'},'incompatible candidate engines')
    must(m.get('dsh',{}).get('bundle',{}).get('patch')=='./cordis.patch.yml','invalid patch entry')
    must(not m.get('scripts',{}),'no package runtime scripts')
    must(m.get('exports',{}).get('./client')=='./client.js' and m.get('exports',{}).get('./legacy')=='./fusion-persona.mjs','incorrect client/legacy exports')
    must(json.loads(files['host/target.json'])==gen.target(),'invalid whole-profile boundary digests')
    must(files==gen.bundle(v),'bundle differs from reviewed source')
    return files
def package(files):
    raw=io.BytesIO()
    with tarfile.open(fileobj=raw,mode='w',format=tarfile.PAX_FORMAT) as t:
        for name,body in sorted(files.items()):
            entry=tarfile.TarInfo('package/'+name)
            entry.size=len(body);entry.mode=0o644;entry.uid=entry.gid=entry.mtime=0
            entry.uname=entry.gname=''
            t.addfile(entry,io.BytesIO(body))
    data=gzip.compress(raw.getvalue(),mtime=0)
    with tarfile.open(fileobj=io.BytesIO(data),mode='r:gz') as t:
        must(set(t.getnames())=={'package/'+n for n in files},'unexpected payload')
        for n,b in files.items(): must(t.getmember('package/'+n).isreg() and t.extractfile('package/'+n).read()==b,'pack verification failed')
    return data
def main():
    p=argparse.ArgumentParser();p.add_argument('--bundles',type=pathlib.Path,default=HERE/'bundles');p.add_argument('--output',required=True,type=pathlib.Path);a=p.parse_args()
    try:
        samples=[payload(a.bundles/v,v) for v in SUPPORTED]
        must(all(sample==samples[0] for sample in samples),'sample bundles diverged')
        data=package(samples[0]);must(data==package(samples[0]),'non-deterministic packaging')
        outputs={LOCAL_TGZ:data}
        a.output.mkdir(parents=True,exist_ok=False)
        hashes=[]
        for n,b in outputs.items():
            with (a.output/n).open('xb') as f:f.write(b)
            hashes.append(hashlib.sha256(b).hexdigest()+'  '+n)
        (a.output/'SHA256SUMS.txt').write_text('\n'.join(hashes)+'\n',encoding='utf-8',newline='\n')
        print('\n'.join(hashes))
    except (OSError,ValueError,KeyError) as e:p.exit(1,str(e)+'\n')
if __name__=='__main__':main()
