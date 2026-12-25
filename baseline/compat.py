"""Exact-version Fusion bundle generator / preflight. No network, installs or profile writes."""
import argparse,hashlib,json,struct,pathlib,sys,io
P=pathlib.Path; HERE=P(__file__).resolve().parent
NPM_VERSIONS=('0.3.0-rc.4','0.3.0-rc.5'); SUPPORTED=(*NPM_VERSIONS,'0.4.0-alpha.1'); N='@deepseek-ai/'
STANDARD='dsh-web-app/presets/standard.patch.yml'
def sha(b):return hashlib.sha256(b).hexdigest()
def must(cond,msg):
 if not cond: raise ValueError(msg)
def jsonbytes(obj):return (json.dumps(obj,ensure_ascii=False,indent=2)+'\n').encode()
class Asar:
 def __init__(self,path):
  self.f=path.open('rb');a,size,c,length=struct.unpack('<4I',self.f.read(16));must(length<120_000_000,'E_ASAR_HEADER');self.tree=json.loads(self.f.read(length));self.base=8+size
 def read(self,key):
  d=self.tree
  for part in ('dsh/node_modules/'+N+key).split('/'):d=d['files'][part]
  must('offset' in d and 0<d['size']<4000000 and 'link' not in d,'E_ASAR_ENTRY')
  self.f.seek(self.base+int(d['offset']));b=self.f.read(d['size']);must(len(b)==d['size'],'E_ASAR_TRUNCATED');return b
def get_verified(v,read):
 must(v in SUPPORTED,'E_VERSION: unsupported '+str(v))
 pins=json.loads((HERE/'pins.json').read_text(encoding='utf8'))[v]
 for key,digest in pins.items():
  b=read(key);must(sha(b)==digest,'E_INTERFACE_DRIFT: '+key)
  if key.endswith('package.json'): must(json.loads(b)['version']==(('1.2.2-alpha.3' if v=='0.4.0-alpha.1' else '1.2.1') if key.startswith('cordis-plugin-') else v),'E_MIXED_VERSION: '+key)
 return read(STANDARD)
def clone(std,persona):
 s=std.decode();s=s[s.index('- insert:'):]
 for target,replacement in [('    - id: preset-standard\n','    - id: preset-fusion\n'),('        id: standard\n        order: 1\n','        id: fusion\n        name: 融合模式\n        description: 融合 Codex 与 Claude Code 工程习惯，保留 DSH 工具和项目指令。\n        order: 20\n'),('              prefix: You are a coding agent powered by the {{model}} model.\n','              prefix: |-\n'+''.join('                '+line+'\n' for line in persona.strip().splitlines()))]:
  must(s.count(target)==1,'E_PRESET_SHAPE');s=s.replace(target,replacement)
 target = "            name: '@deepseek-ai/dsh-persona'\n"
 must(s.count(target)==1,'E_PERSONA_ROW')
 return s.replace(target,"            name: '@local/dsh-fusion-mode'\n").encode()
def expected(v,std):
 p=(HERE/'persona.zh.txt').read_text(encoding='utf8')
 return {'package.json':jsonbytes({'name':'@local/dsh-fusion-mode','version':'1.3.0','private':True,'type':'module','main':'./fusion-persona.mjs','exports':{'.':'./fusion-persona.mjs','./package.json':'./package.json'},'files':['cordis.patch.yml','fusion-persona.mjs'],'engines':{'dsh':v},'dsh':{'bundle':{'patch':'./cordis.patch.yml'}}}),'cordis.patch.yml':clone(std,p),'fusion-persona.mjs':(HERE/'fusion-persona.mjs').read_bytes()}
def verify(directory,items):
 must(directory.is_dir() and not directory.is_symlink(),'E_BUNDLE_DIR');must({p.name for p in directory.iterdir()}==set(items),'E_BUNDLE_CONTENTS')
 for k,b in items.items():must(not (directory/k).is_symlink() and (directory/k).read_bytes()==b,'E_BUNDLE_DRIFT: '+k)
if __name__=='__main__':
 ap=argparse.ArgumentParser();ap.add_argument('action',choices=['verify','build']);g=ap.add_mutually_exclusive_group(required=True);g.add_argument('--desktop',type=P);g.add_argument('--official-packages',type=P,help='Flat directory of official @deepseek-ai packages');ap.add_argument('--version',choices=SUPPORTED);ap.add_argument('--bundle',type=P,required=True);a=ap.parse_args()
 try:
  if a.desktop:
   v=json.loads((a.desktop/'resources/runtime/primary-runtime/runtime.json').read_bytes())['desktopVersion'];must(not a.version or a.version==v,'E_DESKTOP_VERSION');ar=Asar(a.desktop/'resources/app.asar');raw=get_verified(v,ar.read)
  else:
   must(a.version,'--version required for packages');v=a.version;raw=get_verified(v,lambda key:(a.official_packages/key).read_bytes())
  files=expected(v,raw)
  if a.action=='build':
   a.bundle.mkdir(exist_ok=False,parents=True)
   for name,b in files.items():(a.bundle/name).write_bytes(b)
  verify(a.bundle,files);print('OK exact host/package pins and three payload files: '+v)
 except (ValueError,OSError,KeyError,struct.error) as e:sys.exit(str(e))
