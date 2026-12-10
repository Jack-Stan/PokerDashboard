'use strict';

/*
 * purity.test.js: the purity rule from the plan ("The purity rule", points 1, 2 and 6).
 *
 *  1. src/core/ has no DOM, no localStorage, no clock, no randomness: Date.now, new Date, Math.random,
 *     document, window, fetch and localStorage are banned there. Time and ids arrive as arguments.
 *  2. Each core file works in both worlds: in the browser it adds itself to one global namespace, PN;
 *     in Node it is required. Dependencies between core files are declared at the top of each file.
 *  6. Enforced, not hoped: this file reads every file in src/core/ and fails on a banned word.
 *
 * Assumptions (not spelled out in the note):
 *  - Comments may mention the banned words (explaining the rule is fine); code and string literals may not.
 *    The scanner strips // and block comments, and keeps everything else, then looks for the words.
 *    It does not parse regex literals; a quote inside a regex can only make it stricter, never blinder.
 *  - Browser mode is simulated by running each file in a fresh vm context that has no `module`, no
 *    `exports` and no `require`. The files may load in any dependency order (the test retries). Afterwards
 *    a global `PN` must exist and every function named in the contract must be reachable on it, either
 *    directly (PN.applyAction) or one level down (PN.night.applyAction); the note does not say which.
 *  - A core file may only require its siblings (`./x.js`): no node built-ins, no packages, no shell code.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const CORE = path.join(ROOT, 'src', 'core');
const MODULES = ['money', 'schema', 'blinds', 'night', 'payouts', 'settle', 'season', 'lock'];
const CONTRACT = {
  money: ['parseEuro', 'formatEuro', 'formatChips', 'floorDiv'],
  schema: ['emptyRoot', 'validateRoot', 'migrate'],
  blinds: ['defaultBlinds', 'remainingMs', 'startClock', 'pauseClock', 'resumeClock', 'nextLevel', 'prevLevel', 'catchUp', 'restoreClock'],
  night: ['applyAction', 'derive'],
  payouts: ['structureFor', 'proposeFinishing', 'proposeCashOut', 'reconcileChips', 'checkClose'],
  settle: ['nets', 'lines'],
  season: ['table'],
  lock: ['decide'],
};

const BANNED = [
  ['Date.now', /\bDate\s*\.\s*now\b/],
  ['new Date', /\bnew\s+Date\b/],
  ['Math.random', /\bMath\s*\.\s*random\b/],
  ['document', /\bdocument\b/],
  ['window', /\bwindow\b/],
  ['fetch', /\bfetch\b/],
  ['localStorage', /\blocalStorage\b/],
];

/** Removes // and block comments. Quoted strings are kept whole (so a // inside a string is not a comment). */
function stripComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      while (i < n && src[i] !== '\n') i += 1;
    } else if (c === '/' && d === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) {
        if (src[i] === '\n') out += '\n';
        i += 1;
      }
      i += 2;
    } else if (c === '"' || c === "'" || c === '`') {
      out += c;
      i += 1;
      while (i < n && src[i] !== c) {
        if (src[i] === '\\') {
          out += src[i];
          i += 1;
        }
        if (i < n) {
          out += src[i];
          i += 1;
        }
      }
      if (i < n) {
        out += src[i];
        i += 1;
      }
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

function violations(src) {
  const code = stripComments(src);
  return BANNED.filter(([, re]) => re.test(code)).map(([name]) => name);
}

function listFiles(dir) {
  const out = [];
  fs.readdirSync(dir, { withFileTypes: true }).forEach((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFiles(full));
    else out.push(full);
  });
  return out;
}

test('Purity: src/core/ exists and holds the eight contract modules', () => {
  assert.ok(fs.existsSync(CORE), 'src/core/ does not exist yet');
  const have = fs.readdirSync(CORE);
  MODULES.forEach((m) => assert.ok(have.includes(`${m}.js`), `src/core/${m}.js is missing`));
});

test('Purity: no file in src/core/ uses Date.now, new Date, Math.random, document, window, fetch or localStorage', () => {
  assert.ok(fs.existsSync(CORE), 'src/core/ does not exist yet');
  const files = listFiles(CORE);
  assert.ok(files.length >= MODULES.length, `expected at least ${MODULES.length} files in src/core/, found ${files.length}`);
  const found = [];
  files.forEach((file) => {
    const bad = violations(fs.readFileSync(file, 'utf8'));
    if (bad.length) found.push(`${path.relative(ROOT, file)}: ${bad.join(', ')}`);
  });
  assert.deepEqual(found, [], 'banned words in core code (time, ids and randomness must arrive as arguments)');
});

test('Purity: the scanner itself flags every banned word in code, ignores comments, and a // inside a string is not a comment', () => {
  const flagged = {
    'Date.now': 'const t = Date.now();',
    'new Date': 'const d = new   Date(0);',
    'Math.random': 'const r = Math.random();',
    document: 'document.getElementById("x");',
    window: 'const w = window;',
    fetch: 'fetch("/x");',
    localStorage: 'localStorage.setItem("a", "b");',
  };
  Object.keys(flagged).forEach((word) => {
    assert.deepEqual(violations(flagged[word]), [word], `${word} must be flagged`);
  });
  assert.deepEqual(violations('// Date.now and window are banned here'), [], 'a line comment may name them');
  assert.deepEqual(violations('/* new Date\n document\n localStorage */ const x = 1;'), [], 'a block comment may name them');
  assert.deepEqual(violations('const u = "http://x"; const t = Date.now();'), ['Date.now'], '// inside a string must not hide the code after it');
  assert.deepEqual(violations('const s = "no window here";'), ['window'], 'strings are scanned: reword the message');
  assert.deepEqual(violations('const documentation = 1; const windowed = 2; const refetch = 3;'), [], 'whole words only');
  assert.deepEqual(violations('const a = 1;\n// fetch later\nconst b = 2;'), []);
});

test('Purity: core files only require their sibling core files (no built-ins, packages or shell code)', () => {
  assert.ok(fs.existsSync(CORE), 'src/core/ does not exist yet');
  const bad = [];
  listFiles(CORE).forEach((file) => {
    const code = stripComments(fs.readFileSync(file, 'utf8'));
    const re = /\brequire\s*\(\s*(['"`])([^'"`]+)\1\s*\)/g;
    let m = re.exec(code);
    while (m) {
      if (!/^\.\/[\w.-]+(\.js)?$/.test(m[2])) bad.push(`${path.relative(ROOT, file)} requires ${m[2]}`);
      m = re.exec(code);
    }
  });
  assert.deepEqual(bad, []);
});

test('Purity: every core file loads in browser mode (no module, no require) and registers its contract functions on a global PN', () => {
  assert.ok(fs.existsSync(CORE), 'src/core/ does not exist yet');
  const files = fs.readdirSync(CORE).filter((f) => f.endsWith('.js'));
  assert.ok(files.length >= MODULES.length, 'the eight modules are not all there yet');
  const sandbox = {};
  vm.createContext(sandbox);
  let pending = files.map((f) => ({ f, src: fs.readFileSync(path.join(CORE, f), 'utf8') }));
  const lastError = {};
  for (let pass = 0; pass < files.length + 1 && pending.length > 0; pass += 1) {
    pending = pending.filter(({ f, src }) => {
      try {
        vm.runInContext(src, sandbox, { filename: f, timeout: 2000 });
        return false;
      } catch (e) {
        lastError[f] = e && e.message;
        return true;
      }
    });
  }
  assert.deepEqual(pending.map((p) => `${p.f}: ${lastError[p.f]}`), [], 'every file must load with no CommonJS around it, in some order');
  assert.ok(sandbox.PN && typeof sandbox.PN === 'object', 'a global PN namespace must exist');
  const reachable = (name) => {
    if (name in sandbox.PN) return true;
    return Object.keys(sandbox.PN).some((k) => sandbox.PN[k] && typeof sandbox.PN[k] === 'object' && name in sandbox.PN[k]);
  };
  const missing = [];
  Object.keys(CONTRACT).forEach((m) => CONTRACT[m].forEach((name) => { if (!reachable(name)) missing.push(`${m}.${name}`); }));
  assert.deepEqual(missing, [], 'contract names not found on PN (directly or one level down)');
});

test('Repo: package.json runs node --test and has no dependencies', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.scripts && pkg.scripts.test, 'node --test');
  ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies'].forEach((key) => {
    assert.ok(!pkg[key] || Object.keys(pkg[key]).length === 0, `${key} must be empty`);
  });
});

test('Repo: .gitignore keeps backups, photos, spike files, node_modules and *.local.* out of git', () => {
  const lines = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim());
  ['node_modules/', '*.local.*'].forEach((entry) => assert.ok(lines.includes(entry), `.gitignore must list ${entry}`));
  assert.ok(lines.some((l) => /backup/i.test(l) && !l.startsWith('#')), '.gitignore must cover backups');
  assert.ok(lines.some((l) => /photo/i.test(l) && !l.startsWith('#')), '.gitignore must cover photos');
  assert.ok(lines.some((l) => /spike/i.test(l) && !l.startsWith('#')), '.gitignore must cover spike files');
});
