// Catches undefined-variable crashes (blank pages) that text-matching misses.
// Parses every source file and reports identifiers used but never bound.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from '@babel/parser';
import _traverse from '@babel/traverse';
const traverse = _traverse.default ?? _traverse;

function files(dir) {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : (/\.jsx?$/.test(p) ? [p] : []);
  });
}

let problems = [];
for (const file of files('src')) {
  const ast = parse(readFileSync(file, 'utf8'), {
    sourceType: 'module', plugins: ['jsx'],
  });
  traverse(ast, {
    ReferencedIdentifier(path) {
      const name = path.node.name;
      if (path.scope.hasBinding(name, true)) return;
      if (typeof globalThis[name] !== 'undefined') return;
      if (['React','window','document','navigator','console','crypto','sessionStorage',
           'localStorage','fetch','URLSearchParams','Intl','Math','JSON','Number','String',
           'Boolean','Object','Array','Date','Promise','Set','Map','undefined','import'].includes(name)) return;
      problems.push(`${file}:${path.node.loc.start.line} - '${name}' is not defined`);
    },
  });
}
if (problems.length) {
  console.log('SCOPE ERRORS:');
  for (const p of problems) console.log('  ' + p);
  process.exit(1);
}
console.log('scope check: all identifiers resolve');
