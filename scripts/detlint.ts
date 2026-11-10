/**
 * Determinism lint for the engine and playbook packages.
 *
 * Match results must be bit-identical in Node, Chromium, Firefox and WebKit, and
 * all engine state is integer. So outside `det/` (the small, reviewed core that
 * implements exact helpers) we ban anything whose result is implementation-
 * approximated, host-dependent, time-dependent or float-leaking.
 *
 * Usage: node scripts/detlint.ts [files...]   (defaults to the engine/playbook sources)
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { parseSync } from 'oxc-parser';

const ROOT = new URL('..', import.meta.url).pathname;
const SCAN_DIRS = ['packages/engine/src', 'packages/playbook/src', 'packages/desk/src'];
const EXEMPT = /\/det\//;

const ALLOWED_MATH = new Set(['floor', 'ceil', 'trunc', 'abs', 'min', 'max', 'sign', 'imul', 'clz32']);
const BANNED_GLOBALS = new Set([
  'Date',
  'Intl',
  'performance',
  'setTimeout',
  'setInterval',
  'setImmediate',
  'queueMicrotask',
  'requestAnimationFrame',
  'crypto',
  'process',
  'window',
  'document',
  'fetch',
  'parseFloat',
  'WeakRef',
  'FinalizationRegistry',
]);
const BANNED_METHODS = new Set([
  'localeCompare',
  'toLocaleString',
  'toLocaleDateString',
  'toLocaleTimeString',
  'toLocaleUpperCase',
  'toLocaleLowerCase',
]);
const ALLOWED_PACKAGES = /^(@tb\/|zod$)/;

type Node = { type: string; start: number; end: number; [k: string]: unknown };

interface Finding {
  file: string;
  line: number;
  col: number;
  msg: string;
}

function listTs(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...listTs(p));
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

function lineCol(src: string, offset: number): { line: number; col: number } {
  let line = 1;
  let last = 0;
  for (let i = 0; i < offset; i++) {
    if (src.charCodeAt(i) === 10) {
      line++;
      last = i + 1;
    }
  }
  return { line, col: offset - last + 1 };
}

function isNode(x: unknown): x is Node {
  return typeof x === 'object' && x !== null && typeof (x as Node).type === 'string';
}

function propName(member: Node): string | undefined {
  const prop = member.property as Node | undefined;
  if (!prop) return undefined;
  if (!member.computed && prop.type === 'Identifier') return prop.name as string;
  if (prop.type === 'Literal' && typeof prop.value === 'string') return prop.value;
  return undefined;
}

export function lintSource(file: string, src: string): Finding[] {
  const findings: Finding[] = [];
  const result = parseSync(file, src, { sourceType: 'module', lang: 'ts' });
  for (const e of result.errors) {
    findings.push({ file, line: 0, col: 0, msg: `parse error: ${e.message}` });
  }
  const report = (n: Node, msg: string) => findings.push({ file, ...lineCol(src, n.start), msg });

  // Names declared locally (params, variables, functions) shadow banned globals.
  const declared = new Set<string>();
  const collectDecl = (n: unknown): void => {
    if (!isNode(n)) return;
    if (n.type === 'Identifier') declared.add(n.name as string);
    else if (n.type === 'ObjectPattern') for (const p of n.properties as Node[]) collectDecl(p.value ?? p);
    else if (n.type === 'ArrayPattern') for (const el of n.elements as Node[]) collectDecl(el);
    else if (n.type === 'AssignmentPattern') collectDecl(n.left);
    else if (n.type === 'RestElement') collectDecl(n.argument);
  };

  const walk = (n: unknown, parent: Node | undefined, key: string): void => {
    if (Array.isArray(n)) {
      for (const c of n) walk(c, parent, key);
      return;
    }
    if (!isNode(n)) return;
    switch (n.type) {
      case 'VariableDeclarator':
        collectDecl(n.id);
        break;
      case 'FunctionDeclaration':
      case 'FunctionExpression':
      case 'ArrowFunctionExpression':
        if (n.async) report(n, 'async functions are banned (engine must be synchronous)');
        if (n.id) collectDecl(n.id);
        for (const p of (n.params as Node[]) ?? []) collectDecl(p);
        break;
      case 'AwaitExpression':
        report(n, '`await` is banned');
        break;
      case 'BinaryExpression':
        if (n.operator === '**') report(n, '`**` is implementation-approximated; use det/ helpers');
        if (n.operator === '/') report(n, 'raw `/` leaks floats; use divFloor/divRound/mulDiv from det/');
        break;
      case 'AssignmentExpression':
        if (n.operator === '**=') report(n, '`**=` is banned');
        if (n.operator === '/=') report(n, 'raw `/=` leaks floats; use det/ helpers');
        break;
      case 'MemberExpression': {
        const obj = n.object as Node;
        const name = propName(n);
        if (obj.type === 'Identifier' && obj.name === 'Math' && name && !ALLOWED_MATH.has(name)) {
          report(n, `Math.${name} is banned outside det/ (allowed: ${[...ALLOWED_MATH].join(', ')})`);
        }
        if (name && BANNED_METHODS.has(name)) report(n, `.${name}() is locale-dependent`);
        break;
      }
      case 'CallExpression': {
        const callee = n.callee as Node;
        const args = n.arguments as Node[];
        if (callee.type === 'MemberExpression') {
          const name = propName(callee);
          if ((name === 'sort' || name === 'toSorted') && args.length === 0) {
            report(n, `.${name}() without a comparator sorts by string; pass a comparator`);
          }
        }
        break;
      }
      case 'Identifier': {
        const name = n.name as string;
        const isPropertyKey =
          parent &&
          ((parent.type === 'MemberExpression' && key === 'property' && !parent.computed) ||
            (parent.type === 'Property' && key === 'key') ||
            (parent.type === 'PropertyDefinition' && key === 'key') ||
            (parent.type === 'MethodDefinition' && key === 'key'));
        if (!isPropertyKey && BANNED_GLOBALS.has(name) && !declared.has(name)) {
          report(n, `\`${name}\` is host- or time-dependent and banned in engine code`);
        }
        break;
      }
      case 'ImportExpression':
        report(n, 'dynamic import() is banned in engine code');
        break;
      case 'ImportDeclaration':
      case 'ExportAllDeclaration':
      case 'ExportNamedDeclaration': {
        const source = (n.source as Node | null)?.value as string | undefined;
        if (source && !source.startsWith('.') && !ALLOWED_PACKAGES.test(source)) {
          report(n, `import of "${source}" is not allowed in engine code`);
        }
        break;
      }
    }
    for (const [k, v] of Object.entries(n)) {
      if (k === 'type' || k === 'start' || k === 'end') continue;
      if (typeof v === 'object' && v !== null) walk(v, n, k);
    }
  };
  walk(result.program, undefined, 'program');
  return findings;
}

function main(): void {
  const args = process.argv.slice(2);
  const files = args.length
    ? args
    : SCAN_DIRS.flatMap((d) => listTs(join(ROOT, d))).filter((f) => !EXEMPT.test(f));
  const findings = files.flatMap((f) => lintSource(f, readFileSync(f, 'utf8')));
  for (const f of findings) console.error(`${relative(ROOT, f.file)}:${f.line}:${f.col}  ${f.msg}`);
  if (findings.length) {
    console.error(`detlint: ${findings.length} problem(s) in ${files.length} file(s)`);
    process.exit(1);
  }
  console.log(`detlint: ${files.length} file(s) clean`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
