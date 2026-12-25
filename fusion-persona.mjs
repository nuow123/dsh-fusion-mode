// DSH Fusion 1.3.0. Only the selected preset mounts this plugin.
// No config expressions, writable files, network, child processes or host policy changes.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {TextDecoder} from 'node:util';

export const name = 'fusion-persona';
export const inject = ['systemPrompt'];
export const MAX_BYTES = 65536;
const PREFIX = 'deployment:persona-prefix';
const SUFFIX = 'deployment:persona-suffix';
const PERSONAL = 'deployment:fusion-personal';
const COMPONENT = '.dsh-fusion-mode';
const FILENAME = 'persona.md';
const DEFAULT = (status) => ({mode:'default', status});
const sameFile = (a,b) => a.dev === b.dev && a.ino === b.ino;
const plainFile = (s) => s.isFile() && !s.isSymbolicLink() && s.nlink === 1;
const plainDir = (s) => s.isDirectory() && !s.isSymbolicLink();

// No file/path overrides from plugin config, working tree, DSH_HOME, or YAML.
// User home may be redirected by the OS itself; anchor to its canonical path.
export function loadPersonal() {
  let fd;
  try {
    const home = os.homedir();
    if (!home || !path.isAbsolute(home)) return DEFAULT('unsafe-home');
    const canonicalHome = fs.realpathSync.native(home);
    const dir = path.join(canonicalHome, COMPONENT);
    const file = path.join(dir, FILENAME);
    const root = fs.lstatSync(dir);
    if (!plainDir(root) || fs.realpathSync.native(dir) !== dir) return DEFAULT('unsafe-path');
    const before = fs.lstatSync(file);
    if (!plainFile(before) || fs.realpathSync.native(file) !== file) return DEFAULT('unsafe-path');
    if (before.size > MAX_BYTES) return DEFAULT('too-large');
    fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0) | (fs.constants.O_NONBLOCK || 0));
    const opened = fs.fstatSync(fd);
    if (!plainFile(opened) || !sameFile(before, opened)) return DEFAULT('unsafe-path');
    // Even if the file grows while open, never allocate or read more than the cap plus one byte.
    const bytes = Buffer.alloc(MAX_BYTES + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const n = fs.readSync(fd, bytes, offset, bytes.length-offset, null);
      if (!n) break;
      offset += n;
    }
    if (offset > MAX_BYTES) return DEFAULT('too-large');
    const after = fs.fstatSync(fd), named = fs.lstatSync(file), rootAgain = fs.lstatSync(dir);
    if (!plainDir(rootAgain) || !sameFile(root,rootAgain) || fs.realpathSync.native(dir) !== dir ||
        !plainFile(after) || !plainFile(named) || !sameFile(opened,named) || fs.realpathSync.native(file) !== file ||
        after.size !== offset || opened.size !== after.size || opened.mtimeMs !== after.mtimeMs ||
        opened.ctimeMs !== after.ctimeMs || named.mtimeMs !== after.mtimeMs || named.ctimeMs !== after.ctimeMs)
      return DEFAULT('changed-during-read');
    let text;
    try { text = new TextDecoder('utf-8', {fatal:true}).decode(bytes.subarray(0,offset)); }
    catch { return DEFAULT('invalid-utf8'); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return DEFAULT('invalid-text');
    const newline = text.indexOf('\n');
    const first = (newline < 0 ? text : text.slice(0,newline)).trim();
    let mode = 'append';
    if (/^<!--\s*fusion-mode\b/i.test(first)) {
      const header = /^<!-- fusion-mode: (append|replace|default) -->$/.exec(first);
      if (!header) return DEFAULT('invalid-mode');
      mode = header[1];
      if (mode === 'default') return DEFAULT('explicit-default');
      text = newline < 0 ? '' : text.slice(newline+1);
    }
    text = text.trim();
    return text ? {mode, status:'loaded', text} : DEFAULT('blank');
  } catch (error) {
    return DEFAULT(error?.code === 'ENOENT' ? 'missing' : 'read-failed');
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch {} }
  }
}

export function apply(ctx, config) {
  // The built-in prefix is package-owned, never copied from a host/private instruction.
  // Do not register any user's bytes as loader config, interpolate them, use complete,
  // or suppress runtime context. Native persona's prefix/suffix registration is retained.
  const personal = loadPersonal();
  const order = ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX');
  const replacement = personal.mode === 'replace';
  ctx.systemPrompt.section({
    name:PREFIX, order, text:replacement ? personal.text : config.prefix,
    ...(replacement ? {interpolate:false} : {}), complete:false
  });
  if (personal.mode === 'append') {
    ctx.systemPrompt.section({name:PERSONAL, order:order + 0.5, text:personal.text, interpolate:false, complete:false});
  }
  ctx.systemPrompt.section({name:SUFFIX, order:ctx.systemPrompt.getSectionOrder('DEPLOYMENT_PERSONA_SUFFIX'), text:''});
  // Never include file name, path, file content, exceptions, bytes, or hash in diagnostics.
  if (!['missing','blank','explicit-default','loaded'].includes(personal.status))
    ctx.logger.warn('fusion-persona: personal file ignored (' + personal.status + '); using built-in persona');
}

