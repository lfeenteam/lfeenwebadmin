#!/usr/bin/env node
/**
 * npm run i18n:check  — checks the translation files before a build (TAS-3222).
 * Same script as the host repo (lfeen/host/web), with the plural callers and helpers read from
 * scripts/i18n-check.config.json, so each repo sets its own (host: countLabel; admin: appPlural).
 *
 *   slang            a colloquial word (Egyptian / Gulf) in ar.json, matched as a whole word
 *   plural-incomplete a plural object (zero/one/two/few/many/other) missing a form:
 *                    ar needs one, two, few, many, other; en needs one, other
 *   count-not-plural a plain text with {{count}} (not a plural object)
 *   paren-plural     "(s)" / "(es)" in en, "(ات)" / "(ين)" / "(ون)" / "(ان)" in ar
 *   missing-in-en / missing-in-ar   a key in one language only
 *   plural-shape     a plural object in one language, a plain text in the other
 *   missing-key      a key used in the code ('x.y' | translate, translate.instant('x.y'),
 *                    the plural pipes / functions, t('…') / text('…') with their prefix)
 *                    missing from ar.json / en.json
 *   plural-key-not-plural  a key given to a plural pipe / function that is not a plural object
 *
 * Issues listed in the baseline (scripts/i18n-check.baseline.json) are the known ones: they are
 * printed as warnings and do not stop the build. Any other issue stops it (exit 1).
 *
 *   node scripts/i18n-check.mjs                    check (exit 1 on a new issue)
 *   node scripts/i18n-check.mjs --known            also list every known issue
 *   node scripts/i18n-check.mjs --update-baseline  write every current issue to the baseline
 *   node scripts/i18n-check.mjs --unused           report keys no code seems to use (never fails)
 *   node scripts/i18n-check.mjs --root <dir>       run on another copy of the project
 *   SKIP_I18N_CHECK=1                              skip the check (emergency only)
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

if (process.env.SKIP_I18N_CHECK === '1') {
  console.log('i18n:check skipped (SKIP_I18N_CHECK=1).');
  process.exit(0);
}

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(option('--root') ?? path.join(scriptDir, '..'));
const configPath = path.join(root, 'scripts', 'i18n-check.config.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const rel = (p) => path.relative(root, p).split(path.sep).join('/');

// ───────────────────────────── translation files ─────────────────────────────

const PLURAL_CATEGORIES = new Set(['zero', 'one', 'two', 'few', 'many', 'other']);
const isPlainObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPluralObject = (v) =>
  isPlainObject(v) && 'other' in v && Object.keys(v).every((k) => PLURAL_CATEGORIES.has(k));

function loadLanguage(lang) {
  const file = path.join(root, config.translations[lang]);
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (e) {
    console.error(`✖ ${rel(file)}: not valid JSON — ${e.message}`);
    process.exit(1);
  }
  const strings = new Map(); // leaf path -> text (texts inside plural objects included)
  const plurals = new Map(); // plural object path -> object
  const nodes = new Set(); //   every path, objects included
  const units = new Map(); //   path -> 'text' | 'plural' (a plural object counts as one unit)
  const walk = (obj, prefix, inPlural) => {
    for (const [k, v] of Object.entries(obj)) {
      const p = prefix ? `${prefix}.${k}` : k;
      nodes.add(p);
      if (isPluralObject(v)) {
        plurals.set(p, v);
        units.set(p, 'plural');
        walk(v, p, true);
      } else if (isPlainObject(v)) {
        walk(v, p, inPlural);
      } else {
        strings.set(p, { text: String(v), inPlural });
        if (!inPlural) units.set(p, 'text');
      }
    }
  };
  walk(data, '', false);
  return { file: rel(file), strings, plurals, nodes, units };
}

const ar = loadLanguage('ar');
const en = loadLanguage('en');
const langs = { ar, en };

const issues = [];
const add = (rule, file, key, message) => issues.push({ id: `${rule}|${file}|${key}`, rule, file, key, message });

// ───────────────────────────── slang (ar) ─────────────────────────────

const AR_LETTER = '\\u0621-\\u064A\\u066E-\\u06D3\\u06FA-\\u06FF';
const stripMarks = (s) => s.replace(/[ً-ٰٟـ]/g, ''); // tashkeel + tatweel
const normalizeWord = (w) => stripMarks(w.trim());
const slangWords = config.slang.words.map(normalizeWord).filter(Boolean);
const conjunctions = (config.slang.prefixes ?? []).map(normalizeWord).join('');
const slangPattern = new RegExp(
  `(?<![${AR_LETTER}])` +
    (conjunctions ? `[${conjunctions}]?` : '') +
    `(${slangWords.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![${AR_LETTER}])`,
  'gu'
);
const slangAllow = config.slang.allow ?? {};

for (const [key, { text }] of ar.strings) {
  const allowed = new Set((slangAllow[key] ?? []).map(normalizeWord));
  const found = new Set();
  for (const m of stripMarks(text).matchAll(slangPattern)) if (!allowed.has(m[1])) found.add(m[1]);
  if (found.size) add('slang', ar.file, key, `عامية: ${[...found].map((w) => `«${w}»`).join('، ')} — «${text}»`);
}

// ───────────────────────────── plural forms ─────────────────────────────

const countParams = config.plural.countParams ?? ['count'];
const countPattern = new RegExp(`\\{\\{\\s*(${countParams.join('|')})\\s*\\}\\}`);
const countAllow = new Set(config.plural.allowPlainCount ?? []);
const incompleteAllow = config.plural.allowIncomplete ?? {};

for (const [lang, data] of Object.entries(langs)) {
  const required = config.plural.required[lang];
  for (const [key, obj] of data.plurals) {
    const allowed = new Set(incompleteAllow[key] ?? []);
    const missing = required.filter((c) => !(c in obj) && !allowed.has(c));
    if (missing.length) add('plural-incomplete', data.file, key, `plural without ${missing.join(', ')}`);
  }
  for (const [key, { text, inPlural }] of data.strings) {
    if (!inPlural && countPattern.test(text) && !countAllow.has(key)) {
      add('count-not-plural', data.file, key, `{{count}} in a plain text, not a plural object — «${text}»`);
    }
    const paren = lang === 'en' ? /[A-Za-z]\s?\((s|es)\)/ : new RegExp(`[${AR_LETTER}]\\s?\\((ات|ين|ون|ان)\\)`, 'u');
    const m = text.match(paren);
    if (m) add('paren-plural', data.file, key, `"(${m[1]})" instead of plural forms — «${text}»`);
  }
}

// ───────────────────────────── ar ↔ en ─────────────────────────────

for (const [a, b, rule] of [
  [ar, en, 'missing-in-en'],
  [en, ar, 'missing-in-ar'],
]) {
  for (const [key, kind] of a.units) {
    // a text inside the other language's plural object is a plural form, not a missing key
    const other = b.units.get(key);
    if (!other) {
      add(rule, a.file, key, `in ${a.file} only`);
    } else if (other !== kind && rule === 'missing-in-en') {
      add('plural-shape', a.file, key, `plural object in ${kind === 'plural' ? a.file : b.file} only`);
    }
  }
}

// ───────────────────────────── keys used in the code ─────────────────────────────

const sourceFiles = [];
const walkDir = (dir) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, entry.name);
    if (entry.isDirectory()) walkDir(p);
    else if (/\.(ts|html)$/.test(entry.name) && !/\.spec\.ts$/.test(entry.name)) sourceFiles.push(p);
  }
};
for (const dir of config.sources) walkDir(path.join(root, dir));

const KEY = '[A-Za-z_][\\w-]*(?:\\.[\\w-]+)*';
const used = new Map(); // key -> { file, plural }
const dynamicPrefixes = new Map(); // 'a.b.' -> file
const literals = new Set(); // every key-like literal (for --unused)
const use = (key, file, plural = false) => {
  if (!key || key.includes(' ')) return;
  const prev = used.get(key);
  if (!prev) used.set(key, { file, plural });
  else if (plural) prev.plural = true;
};
const looksLikeKey = new RegExp(`^${KEY}\\.?$`);

const TRANSLATE_METHODS = new Set(['instant', 'get', 'stream']);
const helperNames = new Set(config.helpers?.names ?? ['t', 'text']);
const helperOverrides = config.helpers?.prefixes ?? {};

// Plural callers. functions: { name: index of the key argument }.
// pipes: { name: "input" } when the key is the pipe's input ('key' | appPlural: n),
//        { name: "arg" } when it is the first argument (n | countLabel: 'key').
const pluralFunctions = config.plural.functions ?? { countLabel: 2, countLabelKey: 2 };
const pluralPipes = config.plural.pipes ?? { countLabel: 'arg' };
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Collect the literal keys (and dynamic prefixes) an argument can be. */
function argKeys(node, file, prefix = '', plural = false) {
  if (!node) return;
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    use(prefix + node.text, file, plural);
  } else if (ts.isConditionalExpression(node)) {
    argKeys(node.whenTrue, file, prefix, plural);
    argKeys(node.whenFalse, file, prefix, plural);
  } else if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node)) {
    argKeys(node.expression, file, prefix, plural);
  } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.BarBarToken) {
    argKeys(node.left, file, prefix, plural);
    argKeys(node.right, file, prefix, plural);
  } else if (ts.isTemplateExpression(node)) {
    const head = prefix + node.head.text;
    if (/^[A-Za-z_][\w-]*(\.[\w-]+)*\.$/.test(head)) dynamicPrefixes.set(head, file);
  }
}

/**
 * The key prefix a t()/text() helper adds, from `prefix.${key}` in its body; '' when it passes the
 * key as is. Works for a method and for a local arrow / function expression.
 */
function helperPrefix(fn) {
  const param = fn.parameters[0]?.name;
  if (!param || !ts.isIdentifier(param) || !fn.body) return undefined;
  let prefix;
  const visit = (n) => {
    if (prefix !== undefined) return;
    if (ts.isTemplateExpression(n) && n.templateSpans.length === 1 && n.templateSpans[0].literal.text === '') {
      const e = n.templateSpans[0].expression;
      if (ts.isIdentifier(e) && e.text === param.text && /^[A-Za-z_][\w-]*(\.[\w-]+)*\.$/.test(n.head.text)) {
        prefix = n.head.text;
        return;
      }
    }
    if (
      ts.isCallExpression(n) &&
      ts.isPropertyAccessExpression(n.expression) &&
      n.expression.name.text === 'instant' &&
      ts.isIdentifier(n.arguments[0] ?? {}) &&
      n.arguments[0].text === param.text
    ) {
      prefix = '';
      return;
    }
    ts.forEachChild(n, visit);
  };
  visit(fn.body);
  return prefix;
}

/** The nearest block (or file) a local declaration is visible in. */
function enclosingScope(node) {
  let n = node.parent;
  while (n && !ts.isBlock(n) && !ts.isSourceFile(n)) n = n.parent;
  return n;
}

const helpersByComponent = new Map(); // base path (no extension) -> Map(name -> prefix)

for (const file of sourceFiles.filter((f) => f.endsWith('.ts'))) {
  const text = fs.readFileSync(file, 'utf8');
  const relFile = rel(file);
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);

  // helpers first, so calls anywhere in the file resolve
  const helpers = new Map(); //       this.t(…) — class methods
  const localHelpers = new Map(); //  t(…) — `const t = (k) => …` inside a block: scope node -> Map(name -> prefix)
  const findHelpers = (n) => {
    if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && helperNames.has(n.name.text)) {
      const override = helperOverrides[`${relFile}#${n.name.text}`];
      const prefix = override !== undefined ? override : helperPrefix(n);
      if (prefix !== undefined && prefix !== null) helpers.set(n.name.text, prefix);
    } else if (
      ts.isVariableDeclaration(n) &&
      ts.isIdentifier(n.name) &&
      helperNames.has(n.name.text) &&
      n.initializer &&
      (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))
    ) {
      const override = helperOverrides[`${relFile}#${n.name.text}`];
      const prefix = override !== undefined ? override : helperPrefix(n.initializer);
      if (prefix !== undefined && prefix !== null) {
        const scope = enclosingScope(n);
        if (!localHelpers.has(scope)) localHelpers.set(scope, new Map());
        localHelpers.get(scope).set(n.name.text, prefix);
      }
    }
    ts.forEachChild(n, findHelpers);
  };
  findHelpers(sf);
  if (helpers.size) helpersByComponent.set(file.replace(/\.ts$/, ''), helpers);

  /** The prefix of a local helper `name` visible at `node`, or undefined. */
  const localHelper = (node, name) => {
    for (let n = node.parent; n; n = n.parent) {
      const prefix = localHelpers.get(n)?.get(name);
      if (prefix !== undefined) return prefix;
    }
    return undefined;
  };

  const visit = (n) => {
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
      if (looksLikeKey.test(n.text)) literals.add(n.text);
    } else if (ts.isTemplateExpression(n) && looksLikeKey.test(n.head.text)) {
      literals.add(n.head.text);
    }
    if (ts.isCallExpression(n)) {
      const callee = n.expression;
      if (ts.isPropertyAccessExpression(callee)) {
        const name = callee.name.text;
        const receiver = callee.expression.getText(sf);
        if (TRANSLATE_METHODS.has(name) && /translate/i.test(receiver)) {
          argKeys(n.arguments[0], relFile);
        } else if (helpers.has(name) && callee.expression.kind === ts.SyntaxKind.ThisKeyword) {
          argKeys(n.arguments[0], relFile, helpers.get(name));
        }
      } else if (ts.isIdentifier(callee)) {
        if (Object.hasOwn(pluralFunctions, callee.text)) {
          argKeys(n.arguments[pluralFunctions[callee.text]], relFile, '', true);
        } else if (helperNames.has(callee.text)) {
          const prefix = localHelper(n, callee.text);
          if (prefix !== undefined) argKeys(n.arguments[0], relFile, prefix);
        }
      }
    }
    // an inline component template (comments in the .ts are never scanned)
    if (
      ts.isPropertyAssignment(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === 'template' &&
      (ts.isNoSubstitutionTemplateLiteral(n.initializer) || ts.isStringLiteral(n.initializer))
    ) {
      scanTemplate(n.initializer.text, relFile, helpers);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

/** Keys in an Angular template. A literal joined to a variable ('a.' + x + 'Hint') is a dynamic key, not a key. */
function scanTemplate(text, relFile, helpers) {
  text = text.replace(/<!--[\s\S]*?-->/g, '');
  const pipe = new RegExp(`(?<!\\+\\s*)(['"])(${KEY})\\1\\s*\\|\\s*translate\\b`, 'g');
  for (const m of text.matchAll(pipe)) use(m[2], relFile);
  // 'a.b.' + x | translate (a t('a.' + x) helper call is read below, with its prefix)
  const joined = new RegExp(
    `(?<!\\+\\s*)(?<!(?<![\\w.$])(?:t|text)\\(\\s*)(['"])(${KEY}\\.)\\1\\s*\\+[^|<>{};]{0,120}?\\|\\s*translate\\b`,
    'g'
  );
  for (const m of text.matchAll(joined)) dynamicPrefixes.set(m[2], relFile);
  for (const [name, shape] of Object.entries(pluralPipes)) {
    const re =
      shape === 'input'
        ? new RegExp(`(?<!\\+\\s*)(['"])(${KEY})\\1\\s*\\|\\s*${escapeRe(name)}\\b`, 'g')
        : new RegExp(`\\|\\s*${escapeRe(name)}\\s*:\\s*(['"])(${KEY})\\1`, 'g');
    for (const m of text.matchAll(re)) use(m[2], relFile, true);
  }
  if (helpers) {
    for (const m of text.matchAll(/(?<![\w.$])(t|text)\(\s*(['"])([\w.-]+)\2(\s*\+)?/g)) {
      if (!helpers.has(m[1])) continue;
      const key = helpers.get(m[1]) + m[3];
      if (m[4] || key.endsWith('.')) {
        if (key.endsWith('.')) dynamicPrefixes.set(key, relFile);
      } else {
        use(key, relFile);
      }
    }
  }
}

for (const file of sourceFiles.filter((f) => f.endsWith('.html'))) {
  const text = fs.readFileSync(file, 'utf8');
  for (const m of text.matchAll(/(['"])([A-Za-z_][\w-]*(?:\.[\w-]+)+\.?)\1/g)) literals.add(m[2]);
  scanTemplate(text, rel(file), helpersByComponent.get(file.replace(/\.html$/, '')) ?? null);
}

const ignoredKeys = (config.code?.ignore ?? []).map((p) => new RegExp(p));
for (const [key, { file, plural }] of used) {
  if (ignoredKeys.some((r) => r.test(key))) continue;
  for (const data of Object.values(langs)) {
    if (!data.nodes.has(key)) {
      add('missing-key', data.file, key, `used in ${file}, missing from ${data.file}`);
    } else if (plural && !data.plurals.has(key)) {
      add('plural-key-not-plural', data.file, key, `given to a plural pipe / function in ${file}, but not a plural object in ${data.file}`);
    }
  }
}
for (const [prefix, file] of dynamicPrefixes) {
  const node = prefix.slice(0, -1);
  if (ignoredKeys.some((r) => r.test(prefix))) continue;
  for (const data of Object.values(langs)) {
    if (!data.nodes.has(node)) add('missing-key', data.file, `${prefix}*`, `prefix used in ${file}, "${node}" missing from ${data.file}`);
  }
}

// ───────────────────────────── report ─────────────────────────────

const baselinePath = path.join(root, config.baseline);
const RULE_ORDER = [
  'slang',
  'count-not-plural',
  'plural-incomplete',
  'paren-plural',
  'plural-key-not-plural',
  'missing-key',
  'missing-in-en',
  'missing-in-ar',
  'plural-shape',
];
issues.sort((a, b) => RULE_ORDER.indexOf(a.rule) - RULE_ORDER.indexOf(b.rule) || a.id.localeCompare(b.id));

if (flag('--update-baseline')) {
  const ids = [...new Set(issues.map((i) => i.id))].sort();
  fs.writeFileSync(baselinePath, JSON.stringify({ _doc: 'Known i18n issues (npm run i18n:check). Fix one, then remove its line or run --update-baseline.', issues: ids }, null, 2) + '\n');
  console.log(`i18n:check: baseline written — ${ids.length} known issues in ${rel(baselinePath)}.`);
  process.exit(0);
}

let baseline = new Set();
if (fs.existsSync(baselinePath)) baseline = new Set(JSON.parse(fs.readFileSync(baselinePath, 'utf8')).issues ?? []);

const known = issues.filter((i) => baseline.has(i.id));
const fresh = issues.filter((i) => !baseline.has(i.id));
const stillThere = new Set(issues.map((i) => i.id));
const fixed = [...baseline].filter((id) => !stillThere.has(id));
const line = (i) => `  [${i.rule}] ${i.file} › ${i.key}\n      ${i.message}`;

console.log(`i18n:check — ${ar.strings.size} ar texts, ${en.strings.size} en texts, ${used.size} keys used in ${sourceFiles.length} files`);

if (known.length) {
  const byRule = {};
  for (const i of known) byRule[i.rule] = (byRule[i.rule] ?? 0) + 1;
  console.log(`\n⚠ ${known.length} known issues (baseline, not blocking): ${Object.entries(byRule).map(([r, n]) => `${r} ${n}`).join(', ')}`);
  const show = flag('--known') ? known : known.filter((i) => i.rule === 'slang');
  for (const i of show) console.log(line(i));
  if (!flag('--known')) console.log('  (--known lists them all)');
}

if (fixed.length) {
  console.log(`\n✔ ${fixed.length} baseline issues are fixed — remove them: npm run i18n:check -- --update-baseline`);
}

if (flag('--unused')) {
  const prefixes = [...literals].filter((l) => l.endsWith('.')).concat([...dynamicPrefixes.keys()]);
  const isUsed = (key) => {
    if (used.has(key) || literals.has(key)) return true;
    const parts = key.split('.');
    for (let i = 1; i < parts.length; i++) if (literals.has(parts.slice(0, i).join('.'))) return true;
    return prefixes.some((p) => key.startsWith(p));
  };
  const unused = [...ar.units.keys()].filter((k) => !isUsed(k));
  console.log(`\nℹ ${unused.length} ar keys no code seems to use (approximate: keys built at run time are not seen):`);
  for (const k of unused) console.log(`  ${k}`);
}

if (fresh.length) {
  console.error(`\n✖ ${fresh.length} new i18n issues — fix them (or, if a text is right, add it to the allowlist in scripts/i18n-check.config.json):`);
  for (const i of fresh) console.error(line(i));
  console.error('\nEmergency only: SKIP_I18N_CHECK=1 npm run build');
  process.exit(1);
}

console.log('\n✔ no new i18n issues.');
