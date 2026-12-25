"""Create Desktop-only npm staging files from a verified local Desktop bundle; never publish or install."""
import argparse, json, pathlib, importlib.util
HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('local_builder', HERE / 'build.py')
builder = importlib.util.module_from_spec(spec)
spec.loader.exec_module(builder)

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--desktop-bundle', required=True, type=pathlib.Path)
    parser.add_argument('--output', required=True, type=pathlib.Path)
    args = parser.parse_args()
    files = builder.payload(args.desktop_bundle, '0.4.0-alpha.1')
    renamed = {k: b.replace(b'@local/dsh-fusion-mode', b'dsh-fusion-mode') for k,b in files.items()}
    mf = json.loads(renamed['package.json'])
    if mf.pop('private') is not True or mf['name'] != 'dsh-fusion-mode':
        raise ValueError('invalid source identity')
    mf['files'] = sorted(k for k in renamed if k != 'package.json')
    renamed['package.json'] = (json.dumps(mf, ensure_ascii=False, sort_keys=True, indent=2) + '\n').encode()
    rd = renamed['README.zh.md'].decode('utf8')
    rd = rd.replace('私有。', '此 npm 候选仅适配 Desktop 0.4.0-alpha.1。不得与同功能的 @local/dsh-fusion-mode 同时安装：两者共享 Fusion preset ID、助手数据位置与 API 路径。先切换 Standard、移除旧包、退出并重启宿主后再安装本包；回退按相反方向。Harness 请使用版本专用本地 tgz。')
    rd = rd.replace('适用精确版本：Desktop 0.4.0-alpha.1 Windows；Harness 0.3.0-rc.4、0.3.0-rc.5。','本 npm 包只适用 Desktop 0.4.0-alpha.1 Windows。Harness 0.3.0-rc.4、0.3.0-rc.5 另有独立本地包。')
    renamed['README.zh.md'] = rd.encode('utf8')
    args.output.mkdir(parents=True, exist_ok=False)
    for rel, data in renamed.items():
        dest = args.output / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open('xb') as fp: fp.write(data)
    print('Prepared verified Desktop npm source:', len(renamed), 'files; no publish or install.')

if __name__ == '__main__': main()
