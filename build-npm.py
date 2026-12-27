"""Stage the separate npm identity from a verified portable bundle. No network/install/publish."""
import argparse,json,pathlib,importlib.util
HERE=pathlib.Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('fusion_builder',HERE/'build.py')
builder=importlib.util.module_from_spec(spec);spec.loader.exec_module(builder)
def npm_payload(source):
    name=builder.LOCAL_NAME.encode('ascii');other=b'dsh-fusion-mode'
    files=dict(source)
    # Only these literals are runtime package identities. Preserve arbitrary documents, licenses and user-visible text.
    for rel,before,after in [('cordis.patch.yml',b"name: '"+name+b"'",b"name: '"+other+b"'"),
                             ('host/adapter.mjs',b"const pkg='"+name+b"'",b"const pkg='"+other+b"'"),
                             ('client.js',b'id:"'+name+b'"',b'id:"'+other+b'"')]:
        if files[rel].count(before)!=1:raise ValueError('identity marker changed: '+rel)
        files[rel]=files[rel].replace(before,after)
    mf=json.loads(files['package.json'])
    if mf.get('name')!=name.decode() or mf.get('version')!=builder.gen.VERSION or mf.pop('private',None) is not True:raise ValueError('unexpected local candidate identity/version')
    mf['name']=other.decode();mf['files']=sorted(set(files)-{'package.json'})
    files['package.json']=builder.gen.j(mf)
    return files
def main():
    a=argparse.ArgumentParser(description=__doc__)
    a.add_argument('--bundle','--desktop-bundle',dest='bundle',required=True,type=pathlib.Path)
    a.add_argument('--output',required=True,type=pathlib.Path)
    o=a.parse_args();files=npm_payload(builder.payload(o.bundle,builder.SUPPORTED[-1]))
    o.output.mkdir(parents=True,exist_ok=False)
    for n,data in sorted(files.items()):
        dest=o.output/n;dest.parent.mkdir(parents=True,exist_ok=True)
        with dest.open('xb') as f:f.write(data)
    print('Staged',len(files),'verified files for the independent npm identity; no install or publish.')
if __name__=='__main__':main()
