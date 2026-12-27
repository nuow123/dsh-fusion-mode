"""Inspect two local 2.3.0 archives against their reviewed second-round predecessors. Never extract/execute payloads."""
import argparse, hashlib, io, json, re, tarfile
from pathlib import Path as P

EXPECTED='2.3.0'
PREVIOUS={'local':'3e3c24bf284293f30314b29b1674229dc5811f4afafc22077da3e62f6899ba34','npm':'0c3573c88a88db4b5af0f0508d3e0b3356d7eceac3b8dc8d499db11233145dbf'}
ALLOWED=set('package.json cordis.patch.yml backend/store.mjs backend/styles.mjs backend/atomic.mjs frontend/client.js frontend/editor.css fusion-persona.mjs persona.zh.txt NOTICE.md LICENSE-BOWLUNA LICENSE-upstream LICENSE index.mjs client.js host/adapter.mjs host/assistant-persona.mjs host/compat.mjs host/target.json README.zh.md'.split())
ENGINES={'dsh':'>=0.3.0-rc.4 <0.5.0-0','node':'^24.22.3 || >=26.13.1'}
SCANS={
 'email':rb'(?<![\w.+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b',
 'machine-path':rb'(?i)(?:[A-Z]:(?:\\+|/+)(?:Users|co)(?:\\+|/+)|/Users/[A-Za-z0-9_-]+/|/home/[A-Za-z0-9_-]+/)',
 'key-material':rb'(?:-----BEGIN [A-Z ]*PRIVATE KEY-----|npm_[A-Za-z0-9]{30,}|gh[pousr]_[A-Za-z0-9_]{32,}|github_pat_[A-Za-z0-9_]{60,}|sk-(?:proj-)?[A-Za-z0-9_-]{32,}|AKIA[A-Z0-9]{16})',
 'registry-auth':rb'//[a-z0-9.-]+/:_authToken\s*=[^\s$]',
}
def need(ok,label):
 if not ok:raise ValueError(label)
def sha(b):return hashlib.sha256(b).hexdigest()
def read(p):
 need(p.is_file() and not p.is_symlink() and p.stat().st_size<=3*1024*1024,'invalid archive file')
 data=p.read_bytes()
 with tarfile.open(fileobj=io.BytesIO(data),mode='r:gz') as t:
  ms=t.getmembers();need(len(ms)==len(ALLOWED) and {m.name for m in ms}=={'package/'+s for s in ALLOWED},'members not exactly allowlisted')
  need(all(m.isfile() and m.mode in (0o644,0o664) and m.size<=1024*1024 for m in ms),'invalid kind, mode, or size')
  files={m.name[8:]:t.extractfile(m).read() for m in ms}
  for b in files.values():b.decode('utf8')
  return data,files
def run(current,previous):
 reports={};views={}
 for ident in ('local','npm'):
  suffix='-local' if ident=='local' else ''
  name='dsh-fusion-mode-'+EXPECTED+suffix+'.tgz'
  priorName='dsh-fusion-mode-2.2.0'+suffix+'.tgz'
  data,fs=read(current/name);old,ps=read(previous/priorName)
  need(sha(old)==PREVIOUS[ident],'previous reference digest mismatch')
  changes=sorted(k for k in ALLOWED if fs[k]!=ps[k])
  need(changes==['NOTICE.md','README.zh.md','index.mjs','package.json'],'unexpected change vs reviewed UI archive')
  need(fs['index.mjs'].splitlines()[1:]==ps['index.mjs'].splitlines()[1:],'entry implementation drift')
  mf=json.loads(fs['package.json']);om=json.loads(ps['package.json'])
  package=('@local/' if ident=='local' else '')+'dsh-fusion-mode'
  need(mf['name']==package and mf['version']==EXPECTED and om['version']=='2.2.0','identity/version drift')
  need({**om,'version':EXPECTED}==mf,'non-version manifest change')
  need(mf['engines']==ENGINES and 'scripts' not in mf and 'bin' not in mf,'unexpected policy or lifecycle entry')
  if ident=='local':need(mf.get('private') is True and 'files' not in mf,'local manifest boundary')
  else:need('private' not in mf and sorted(mf['files'])==sorted(ALLOWED-{'package.json'}),'distribution manifest boundary')
  need(mf['exports']['./client']=='./client.js' and mf['dsh']['bundle']['patch']=='./cordis.patch.yml','incorrect entries')
  need(fs['cordis.patch.yml'].decode()=="- insert:\n    - id: fusion-editor\n      name: '"+package+"'\n",'patch identity')
  need(('id:"'+package+'"').encode() in fs['client.js'] and ("const pkg='"+package+"'").encode() in fs['host/adapter.mjs'],'runtime identity')
  need('融合助手'.encode() in fs['client.js'] and b'"data-fusion":"sidebar-entry"' in fs['client.js'] and b'actions.openSection(sectionId)' in fs['client.js'],'sidebar contract missing')
  markers=["pathRow('原模式包内相对路径','persona.zh.txt','legacy-package')","cancel:'留下继续编辑',accept:'放弃并离开',stayFirst:true,pending:"]
  for f in ('client.js','frontend/client.js'):
   need(all(k.encode() in fs[f] for k in markers),'settings contract missing')
  counts={k:sum(len(re.findall(rx,b)) for b in fs.values()) for k,rx in SCANS.items()}
  need(not any(counts.values()),'privacy scan found a pattern; matched values intentionally not printed')
  reports[name]={'bytes':len(data),'sha256':sha(data),'identity':package,'version':mf['version'],'members':len(fs),'engines':mf['engines'],'priorArchive':sha(old),'sameMembersComparedToPrior':len(ALLOWED)-len(changes),'changedVsPrior':changes,'entryBodyAfterBannerIdentical':True,'allowedRegularTextMembersOnly':True,'privacyPatternMatchCounts':counts,'sidebarAndSettingsMarkers':True};views[ident]=fs
 diffs=sorted(k for k in ALLOWED if views['local'][k]!=views['npm'][k])
 need(diffs==['client.js','cordis.patch.yml','host/adapter.mjs','package.json'],'package identities differ beyond expected files')
 return {'packages':reports,'identityDifferences':diffs,'contents':'All members decoded and inspected in memory; no installation/execution. Zero known-pattern matches is not a general-purpose secret guarantee.'}
if __name__=='__main__':
 a=argparse.ArgumentParser(description=__doc__)
 for arg in ('current','previous','output'):a.add_argument('--'+arg,type=P,required=True)
 x=a.parse_args();r=run(x.current,x.previous)
 with x.output.open('x',encoding='utf8',newline='\n') as f:json.dump(r,f,ensure_ascii=False,indent=2,sort_keys=True);f.write('\n')
 print('Two inspected archives: each exactly 20 expected text members; current identities and versions, protected boundaries and reviewed UI payload verified.')
