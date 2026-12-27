// Historical exact-pin checks were replaced by a live adapter.apply, official registry, prompt and protected
// connection conformance suite. compat-run.py copies these inputs to independent synthetic host trees.
const [version,dir]=process.argv.slice(2)
if(!version||!dir)throw Error('Use python -B tests/compat-run.py --stage <isolated> --node <official-node> --output <new-output>')
await import('./compat-host.mjs')
