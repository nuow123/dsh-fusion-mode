"""Extract only the installed Desktop's static dsh/node_modules subtree into a NEW lab output.
Read packed entries from the ASAR and its marked unpacked entries from the adjacent unpacked directory.
Every entry must be a regular file with its original header SHA-256. No package installation, network or Electron.
"""
import argparse,hashlib,json,os,struct
from pathlib import Path as P
def main():
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--desktop',type=P,required=True);ap.add_argument('--out',type=P,required=True)
    x=ap.parse_args();desktop=x.desktop.resolve(strict=True);root=x.out.resolve()
    if root.is_relative_to(desktop) or desktop.is_relative_to(root):raise ValueError('output must be outside the installed application')
    runtime=json.loads((desktop/'resources/runtime/primary-runtime/runtime.json').read_bytes());assert runtime['desktopVersion'] in ('0.4.0-alpha.1','0.4.0-rc.1')
    root.mkdir(parents=True,exist_ok=False);out=root/'node_modules';resource=desktop/'resources';unc=(resource/'app.asar.unpacked/dsh/node_modules').resolve(strict=True)
    count=size=loose=0;sha=hashlib.sha256
    with (resource/'app.asar').open('rb') as f:
        _,h,_,l=struct.unpack('<4I',f.read(16));assert 0<l<120_000_000;idx=json.loads(f.read(l));base=8+h;tree=idx['files']['dsh']['files']['node_modules']['files']
        def visit(entries,p):
            nonlocal count,size,loose
            for k,v in entries.items():
                if k in ('','.','..') or any(c in k for c in '/\\:') or 'link' in v:raise ValueError('unsafe ASAR entry')
                rel=p/k;dest=out/rel
                if 'files' in v:visit(v['files'],rel);continue
                assert 0<=v['size']<=256*1024*1024 and v['integrity']['algorithm']=='SHA256'
                if v.get('unpacked'):
                    source=(unc/rel).resolve(strict=True);assert source.is_relative_to(unc);raw=source.read_bytes();loose+=1
                else:
                    f.seek(base+int(v['offset']));raw=f.read(v['size'])
                if len(raw)!=v['size'] or sha(raw).hexdigest()!=v['integrity']['hash']:raise ValueError('Desktop asset drift: '+str(rel))
                dest.parent.mkdir(parents=True,exist_ok=True)
                with dest.open('xb') as dst:dst.write(raw)
                count+=1;size+=len(raw)
        visit(tree,P())
    report={'version':runtime['desktopVersion'],'files':count,'bytes':size,'originalUnpackedFiles':loose,'allHeaderSHA256Matched':True}
    (root/'sample.json').write_bytes((json.dumps(report,indent=2)+'\n').encode());print(json.dumps(report))
if __name__=='__main__':main()
