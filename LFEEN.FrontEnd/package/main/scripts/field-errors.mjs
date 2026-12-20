// BUG-4210: keeps every inline validation message tied to its field for screen readers.
//
//   node scripts/field-errors.mjs          report problems (exit 0)
//   node scripts/field-errors.mjs --check  fail (exit 1) on a problem not in the baseline
//   node scripts/field-errors.mjs --update-baseline
//                                          rewrite the baseline from what is there now
//
// Rules, per component template (src/app/**/*.html):
//   1. A form control (<input>, <select>, <textarea>) that turns red with
//      [class.has-error] / [class.is-invalid] / [class.invalid] must also carry appFieldError
//      — that is what sets aria-invalid and aria-describedby (BUG-2702).
//   2. Every fieldErrorId="x" (and errorId="x" handed to a child field) must match an id="x" in the
//      same template, so aria-describedby never points at nothing. A bound [fieldErrorId] is an
//      expression and is left to the component's spec.
//
// The baseline (scripts/field-errors.baseline.json) lists what was already there when the check
// was added, so the build keeps passing while those forms are fixed one by one; anything new fails.
// Fix one → run --update-baseline so it can't come back.
import { readFileSync, writeFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const appDir = join(root, 'src', 'app');
const baselineFile = join(root, 'scripts', 'field-errors.baseline.json');

const ERROR_CLASS = /\[class\.(has-error|is-invalid|invalid)\]\s*=/;
const CONTROL = /^<(input|select|textarea)\b/i;

function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, files);
    else if (name.endsWith('.html')) files.push(full);
  }
  return files;
}

/** Every start tag, read with quotes respected so `a > b` inside a binding doesn't end it. */
function* startTags(html) {
  for (let i = html.indexOf('<'); i !== -1; i = html.indexOf('<', i + 1)) {
    if (!/[a-zA-Z]/.test(html[i + 1] ?? '')) continue;
    let quote = null;
    let j = i + 1;
    for (; j < html.length; j++) {
      const c = html[j];
      if (quote) { if (c === quote) quote = null; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    yield { tag: html.slice(i, j + 1), line: html.slice(0, i).split('\n').length };
    i = j;
  }
}

function problemsIn(file) {
  const html = readFileSync(file, 'utf8').replace(/<!--[\s\S]*?-->/g, m => m.replace(/[^\n]/g, ' '));
  const rel = relative(root, file).replace(/\\/g, '/');
  const problems = [];

  const staticIds = new Set([...html.matchAll(/\sid="([^"{}]+)"/g)].map(m => m[1]));

  for (const { tag, line } of startTags(html)) {
    const name = (tag.match(/^<([\w-]+)/) ?? [])[1];
    // A field that sets aria-invalid itself ([attr.aria-invalid]) is tied by hand — also fine.
    if (CONTROL.test(tag) && ERROR_CLASS.test(tag) && !/\[appFieldError\]|aria-invalid/.test(tag)) {
      const id = (tag.match(/\sid="([^"]+)"/) ?? [])[1];
      // Without an id, the key is the line's own markup trimmed: stable across unrelated edits above it.
      const key = `${name}#${id ?? tag.replace(/\s+/g, ' ').slice(0, 80)}`;
      problems.push({ file: rel, rule: 'no-appFieldError', key, line });
    }
    // Static ids only: a bound [fieldErrorId] is an expression the script can't evaluate
    // (the dialogs' specs check those at runtime).
    for (const m of tag.matchAll(/\s(?:fieldErrorId|errorId)="([^"{}]+)"/g)) {
      if (!staticIds.has(m[1])) problems.push({ file: rel, rule: 'missing-message-id', key: m[1], line });
    }
  }
  return problems;
}

const all = walk(appDir).flatMap(problemsIn);
const keyOf = p => `${p.file} | ${p.rule} | ${p.key}`;

if (process.argv.includes('--update-baseline')) {
  const keys = [...new Set(all.map(keyOf))].sort();
  writeFileSync(baselineFile, JSON.stringify(keys, null, 2) + '\n');
  console.log(`Wrote ${relative(root, baselineFile)} with ${keys.length} known problem(s).`);
  process.exit(0);
}

const baseline = new Set(existsSync(baselineFile) ? JSON.parse(readFileSync(baselineFile, 'utf8')) : []);
const fresh = all.filter(p => !baseline.has(keyOf(p)));
const fixed = [...baseline].filter(k => !all.some(p => keyOf(p) === k));

const describe = p => p.rule === 'no-appFieldError'
  ? `  ${p.file}:${p.line}  <${p.key.replace('#', ' id=')}> turns red but has no appFieldError (aria-invalid / aria-describedby)`
  : `  ${p.file}:${p.line}  fieldErrorId "${p.key}" has no element with that id in the template`;

if (fresh.length) {
  console.error(`Validation messages not tied to their field (BUG-4210):\n${fresh.map(describe).join('\n')}\n` +
    `Use appFieldError + fieldErrorId on the field and the same id (and role="alert") on the message — see\n` +
    `src/app/pages/dashboards/dashboard3/directives/field-error.directive.ts`);
  if (process.argv.includes('--check')) process.exit(1);
} else {
  console.log(`Field errors OK (${baseline.size} known in the baseline${fixed.length ? `, ${fixed.length} already fixed — run with --update-baseline` : ''}).`);
}
