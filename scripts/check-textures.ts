/**
 * Static texture-key validator (R17): compares texture keys created in art/** / Boot
 * against every key referenced in scenes/** and entities/**.
 * Pure TypeScript AST analysis — zero Phaser runtime needed.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

export interface TextureIssue {
  file: string;
  line: number;
  msg: string;
}

const ART_CREATORS_ARG1 = new Set([
  'fromGraphics',
  'fromCanvas',
  'fromSVG',
  'fromPixels',
  'spritesheetFromPixels',
  'spritesheetFromCanvas',
  'gradientTexture',
  'starfield',
]);

const PHASER_TEX_CREATORS_ARG0 = new Set([
  'createCanvas',
  'generate',
  'addCanvas',
  'addImage',
  'addSpriteSheet',
  'addBase64',
  'generateTexture',
]);

const PHASER_LOAD_CREATORS_ARG0 = new Set(['image', 'svg', 'spritesheet', 'atlas']);

const SCENE_ADD_ARG2 = new Set(['image', 'sprite', 'staticImage', 'staticSprite', 'particles']);
const CORE_BUILTIN_KEYS = new Set(['__DEFAULT', '__WHITE', '__MISSING']);

function walkTs(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkTs(p, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

function visit(node: ts.Node, fn: (n: ts.Node) => void): void {
  fn(node);
  node.forEachChild((c) => visit(c, fn));
}

function unwrap(e: ts.Expression): ts.Expression {
  let cur = e;
  while (
    ts.isParenthesizedExpression(cur)
    || ts.isAsExpression(cur)
    || ts.isTypeAssertionExpression(cur)
    || ts.isNonNullExpression(cur)
    || ts.isSatisfiesExpression(cur)
  ) {
    cur = cur.expression;
  }
  return cur;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

interface KeyResolution {
  exact: Set<string>;
  pattern?: RegExp;
  label: string;
  ignore?: boolean;
}

interface DataTables {
  /** Exported or top-level scalar string/number constants per identifier name. */
  consts: Map<string, Set<string>>;
  /** Keys of exported/top-level record objects (e.g. CRYSTAL_COLOURS -> {'1','2','3'}). */
  recordKeys: Map<string, Set<string>>;
  /** Array-of-objects properties (e.g. LEVELS -> { tileKey: {'tiles-p1', ...} }, planets -> { key: ... }). */
  arrayObjProps: Map<string, Map<string, Set<string>>>;
  /** Global fallback by property name inside data/*.ts (e.g. tileKey -> {'tiles-p1',...}). */
  dataPropSets: Map<string, Set<string>>;
  /** String-returning key helper functions (like cardKey(s, r) -> `card-${s}${r}`). */
  keyBuilders: Map<string, { params: string[]; retExpr: ts.Expression; sf: ts.SourceFile }>;
}

function collectSimpleStrings(expr: ts.Expression, out = new Set<string>(), consts?: Map<string, Set<string>>): Set<string> | null {
  const e = unwrap(expr);
  if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) {
    out.add(e.text);
    return out;
  }
  if (ts.isIdentifier(e) && consts?.has(e.text)) {
    for (const v of consts.get(e.text)!) out.add(v);
    return out;
  }
  if (ts.isArrayLiteralExpression(e)) {
    for (const el of e.elements) {
      if (ts.isSpreadElement(el) || !collectSimpleStrings(el, out, consts)) return null;
    }
    return out;
  }
  if (ts.isConditionalExpression(e)) {
    const a = collectSimpleStrings(e.whenTrue, new Set(), consts);
    const b = collectSimpleStrings(e.whenFalse, new Set(), consts);
    if (!a || !b) return null;
    for (const v of a) out.add(v);
    for (const v of b) out.add(v);
    return out;
  }
  return null;
}

function collectObjectProps(arr: ts.ArrayLiteralExpression, consts: Map<string, Set<string>>): Map<string, Set<string>> {
  const props = new Map<string, Set<string>>();
  for (const el of arr.elements) {
    const obj = unwrap(el);
    if (!ts.isObjectLiteralExpression(obj)) continue;
    for (const p of obj.properties) {
      if (!ts.isPropertyAssignment(p)) continue;
      const name = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) ? p.name.text : null;
      if (!name) continue;
      const vals = collectSimpleStrings(p.initializer, new Set(), consts);
      if (vals && vals.size > 0) {
        let s = props.get(name);
        if (!s) { s = new Set(); props.set(name, s); }
        for (const v of vals) s.add(v);
      }
    }
  }
  return props;
}

function buildDataTables(parsed: Array<{ file: string; sf: ts.SourceFile }>): DataTables {
  const consts = new Map<string, Set<string>>();
  const recordKeys = new Map<string, Set<string>>();
  const arrayObjProps = new Map<string, Map<string, Set<string>>>();
  const dataPropSets = new Map<string, Set<string>>();
  const keyBuilders = new Map<string, { params: string[]; retExpr: ts.Expression; sf: ts.SourceFile }>();

  // Pass 1: scalar constants, object keys, key-builder functions.
  for (const { file, sf } of parsed) {
    const isData = /\/data\//.test(file);
    visit(sf, (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        const name = n.name.text;
        const init = unwrap(n.initializer);
        if (ts.isStringLiteralLike(init) || ts.isNumericLiteral(init)) {
          let s = consts.get(name);
          if (!s) { s = new Set(); consts.set(name, s); }
          s.add(init.text);
        } else if (ts.isArrayLiteralExpression(init)) {
          const strs = collectSimpleStrings(init, new Set(), consts);
          if (strs && strs.size > 0) {
            let s = consts.get(name);
            if (!s) { s = new Set(); consts.set(name, s); }
            for (const v of strs) s.add(v);
          }
          const props = collectObjectProps(init, consts);
          if (props.size > 0) {
            arrayObjProps.set(name, props);
            if (isData) {
              for (const [k, vs] of props) {
                let ds = dataPropSets.get(k);
                if (!ds) { ds = new Set(); dataPropSets.set(k, ds); }
                for (const v of vs) ds.add(v);
              }
            }
          }
        } else if (ts.isObjectLiteralExpression(init)) {
          const ks = new Set<string>();
          for (const p of init.properties) {
            if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
              const pk = ts.isIdentifier(p.name) || ts.isStringLiteral(p.name) || ts.isNumericLiteral(p.name)
                ? p.name.text
                : null;
              if (pk) ks.add(pk);
            }
          }
          if (ks.size > 0) recordKeys.set(name, ks);
        } else if (ts.isArrowFunction(init)) {
          const ret = ts.isBlock(init.body)
            ? (init.body.statements.length === 1 && ts.isReturnStatement(init.body.statements[0]) ? init.body.statements[0].expression : undefined)
            : init.body;
          if (ret) {
            keyBuilders.set(name, {
              params: init.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')),
              retExpr: ret,
              sf,
            });
          }
        }
      } else if (ts.isFunctionDeclaration(n) && n.name && n.body && n.body.statements.length === 1) {
        const st = n.body.statements[0];
        if (ts.isReturnStatement(st) && st.expression) {
          keyBuilders.set(n.name.text, {
            params: n.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')),
            retExpr: st.expression,
            sf,
          });
        }
      }
    });
  }

  return { consts, recordKeys, arrayObjProps, dataPropSets, keyBuilders };
}

type LocalEnv = {
  vars: Map<string, KeyResolution>;
  objProps: Map<string, Map<string, Set<string>>>;
};

function mergeRes(a: KeyResolution, b: KeyResolution): KeyResolution {
  if (a.ignore || b.ignore) return { exact: new Set(), label: a.label, ignore: true };
  const exact = new Set<string>([...a.exact, ...b.exact]);
  let pattern: RegExp | undefined;
  if (a.pattern && b.pattern) pattern = new RegExp(`(?:${a.pattern.source})|(?:${b.pattern.source})`);
  else if (a.pattern && a.exact.size === 0) pattern = a.pattern;
  else if (b.pattern && b.exact.size === 0) pattern = b.pattern;
  return { exact, pattern, label: `${a.label} | ${b.label}` };
}

function concatRes(a: KeyResolution, b: KeyResolution): KeyResolution {
  const exact = new Set<string>();
  if (a.exact.size > 0 && b.exact.size > 0 && a.exact.size * b.exact.size <= 32) {
    for (const x of a.exact) for (const y of b.exact) exact.add(x + y);
  }
  const partSrc = (r: KeyResolution) => {
    if (r.exact.size === 1) return escapeRe([...r.exact][0]);
    if (r.exact.size > 1 && r.exact.size <= 16) return `(?:${[...r.exact].map(escapeRe).join('|')})`;
    if (r.pattern) return r.pattern.source.replace(/^\^/, '').replace(/\$$/, '');
    return '.+';
  };
  return {
    exact,
    pattern: exact.size > 0 ? undefined : new RegExp(`^${partSrc(a)}${partSrc(b)}$`),
    label: `${a.label} + ${b.label}`,
  };
}

function resolveExpr(
  expr: ts.Expression,
  sf: ts.SourceFile,
  tables: DataTables,
  env: LocalEnv,
  depth = 0,
): KeyResolution {
  if (depth > 8) return { exact: new Set(), label: expr.getText(sf) };
  const e = unwrap(expr);

  if (ts.isStringLiteralLike(e) || ts.isNumericLiteral(e)) {
    return { exact: new Set([e.text]), label: JSON.stringify(e.text) };
  }

  if (ts.isIdentifier(e)) {
    if (env.vars.has(e.text)) return env.vars.get(e.text)!;
    if (tables.consts.has(e.text)) return { exact: new Set(tables.consts.get(e.text)!), label: e.text };
    return { exact: new Set(), label: e.text };
  }

  if (ts.isConditionalExpression(e)) {
    return mergeRes(
      resolveExpr(e.whenTrue, sf, tables, env, depth + 1),
      resolveExpr(e.whenFalse, sf, tables, env, depth + 1),
    );
  }

  if (ts.isBinaryExpression(e)) {
    if (e.operatorToken.kind === ts.SyntaxKind.BarBarToken || e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) {
      return mergeRes(
        resolveExpr(e.left, sf, tables, env, depth + 1),
        resolveExpr(e.right, sf, tables, env, depth + 1),
      );
    }
    if (e.operatorToken.kind === ts.SyntaxKind.PlusToken) {
      // Check numeric addition like `lvlIndex + 1` before string concatenation.
      const l = unwrap(e.left);
      const r = unwrap(e.right);
      if (ts.isNumericLiteral(l) || ts.isNumericLiteral(r)) {
        return { exact: new Set(), pattern: /^\d+$/, label: e.getText(sf) };
      }
      return concatRes(
        resolveExpr(e.left, sf, tables, env, depth + 1),
        resolveExpr(e.right, sf, tables, env, depth + 1),
      );
    }
  }

  if (ts.isTemplateExpression(e)) {
    let cur: KeyResolution = { exact: new Set([e.head.text]), label: JSON.stringify(e.head.text) };
    let hasLiteralText = e.head.text.length > 0;
    for (const sp of e.templateSpans) {
      const spRes = resolveExpr(sp.expression, sf, tables, env, depth + 1);
      cur = concatRes(cur, spRes);
      if (sp.literal.text.length > 0) {
        hasLiteralText = true;
        cur = concatRes(cur, { exact: new Set([sp.literal.text]), label: JSON.stringify(sp.literal.text) });
      }
    }
    if (!hasLiteralText && cur.exact.size === 0) cur.pattern = undefined;
    return cur;
  }

  if (ts.isPropertyAccessExpression(e)) {
    const objName = ts.isIdentifier(e.expression) ? e.expression.text : null;
    const prop = e.name.text;
    if (objName && env.objProps.has(objName)) {
      const m = env.objProps.get(objName)!;
      if (m.has(prop)) return { exact: new Set(m.get(prop)!), label: `${objName}.${prop}` };
    }
    if (objName && tables.arrayObjProps.has(objName)) {
      const m = tables.arrayObjProps.get(objName)!;
      if (m.has(prop)) return { exact: new Set(m.get(prop)!), label: `${objName}.${prop}` };
    }
    if (!['key', 'name', 'id', 'type', 'text', 'value', 'label'].includes(prop) && tables.dataPropSets.has(prop)) {
      return { exact: new Set(tables.dataPropSets.get(prop)!), label: e.getText(sf) };
    }
    return { exact: new Set(), label: e.getText(sf) };
  }

  if (ts.isCallExpression(e)) {
    const fnName = ts.isIdentifier(e.expression)
      ? e.expression.text
      : ts.isPropertyAccessExpression(e.expression)
        ? e.expression.name.text
        : '';
    if (fnName === 'ensureDot' || fnName === 'ensureHalo') {
      return { exact: new Set(), label: fnName, ignore: true };
    }
    const kb = tables.keyBuilders.get(fnName);
    if (kb) {
      const subEnv: LocalEnv = { vars: new Map(), objProps: new Map() };
      kb.params.forEach((p, idx) => {
        if (p && e.arguments[idx]) subEnv.vars.set(p, resolveExpr(e.arguments[idx], sf, tables, env, depth + 1));
      });
      return resolveExpr(kb.retExpr, kb.sf, tables, subEnv, depth + 1);
    }
  }

  return { exact: new Set(), label: e.getText(sf) };
}

function collectLocalEnv(sf: ts.SourceFile, tables: DataTables): LocalEnv {
  const vars = new Map<string, KeyResolution>();
  const objProps = new Map<string, Map<string, Set<string>>>();

  // Pass A: bind `for (const item of arr)` and `for (const [k, v] of Object.entries(REC))`
  visit(sf, (n) => {
    if (ts.isForOfStatement(n) && ts.isVariableDeclarationList(n.initializer)) {
      const decl = n.initializer.declarations[0];
      const iter = unwrap(n.expression);
      // for (const [level, ...] of Object.entries(CRYSTAL_COLOURS))
      if (
        ts.isCallExpression(iter)
        && ts.isPropertyAccessExpression(iter.expression)
        && iter.expression.getText(sf) === 'Object.entries'
        && iter.arguments[0]
        && ts.isIdentifier(iter.arguments[0])
        && tables.recordKeys.has(iter.arguments[0].text)
        && ts.isArrayBindingPattern(decl.name)
      ) {
        const firstEl = decl.name.elements[0];
        if (firstEl && ts.isBindingElement(firstEl) && ts.isIdentifier(firstEl.name)) {
          vars.set(firstEl.name.text, {
            exact: new Set(tables.recordKeys.get(iter.arguments[0].text)!),
            label: `${iter.arguments[0].text} keys`,
          });
        }
      }
      // for (const s of SUITS)
      if (ts.isIdentifier(iter) && tables.consts.has(iter.text) && ts.isIdentifier(decl.name)) {
        vars.set(decl.name.text, { exact: new Set(tables.consts.get(iter.text)!), label: iter.text });
      }
      // for (const p of planets) or for (const { key, atmoKey } of planets)
      if (ts.isIdentifier(iter) && tables.arrayObjProps.has(iter.text)) {
        const props = tables.arrayObjProps.get(iter.text)!;
        if (ts.isIdentifier(decl.name)) {
          objProps.set(decl.name.text, props);
        } else if (ts.isObjectBindingPattern(decl.name)) {
          for (const el of decl.name.elements) {
            if (!ts.isBindingElement(el) || !ts.isIdentifier(el.name)) continue;
            const propName = el.propertyName && ts.isIdentifier(el.propertyName) ? el.propertyName.text : el.name.text;
            if (props.has(propName)) {
              vars.set(el.name.text, { exact: new Set(props.get(propName)!), label: `${iter.text}.${propName}` });
            }
          }
        }
      }
    }
  });

  // Pass B: local const declarations inside functions (e.g. `const floorKey = \`tile-floor-${pk}\``).
  // Iterate twice so dependent bindings like `const pk = lvlDef.planetKey; const floorKey = ...` resolve.
  const env: LocalEnv = { vars, objProps };
  for (let pass = 0; pass < 2; pass++) {
    visit(sf, (n) => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer) {
        const name = n.name.text;
        const r = resolveExpr(n.initializer, sf, tables, env);
        if (r.exact.size > 0 || r.pattern || r.ignore) {
          const prev = vars.get(name);
          vars.set(name, prev ? mergeRes(prev, r) : r);
        }
      }
    });
  }
  return env;
}

function directCreatorArgIndex(call: ts.CallExpression, sf: ts.SourceFile): number | null {
  const e = call.expression;
  if (ts.isIdentifier(e) && ART_CREATORS_ARG1.has(e.text)) return 1;
  if (ts.isPropertyAccessExpression(e)) {
    const method = e.name.text;
    const recv = e.expression.getText(sf);
    if (ART_CREATORS_ARG1.has(method) && /(^|\.)art$/.test(recv)) return 1;
    if (PHASER_TEX_CREATORS_ARG0.has(method) && (method === 'generateTexture' || /\.textures$/.test(recv))) return 0;
    if (PHASER_LOAD_CREATORS_ARG0.has(method) && /\.load$/.test(recv)) return 0;
  }
  return null;
}

function directUsageKeyExpr(call: ts.CallExpression, sf: ts.SourceFile): ts.Expression | null {
  const e = call.expression;
  if (!ts.isPropertyAccessExpression(e)) return null;
  const method = e.name.text;
  const recv = e.expression.getText(sf);

  if (method === 'setTexture' && call.arguments[0]) return call.arguments[0];
  if (method === 'addTilesetImage' && (call.arguments[1] ?? call.arguments[0])) return call.arguments[1] ?? call.arguments[0];
  if (method === 'generateFrameNumbers' && /\.anims$/.test(recv) && call.arguments[0]) return call.arguments[0];
  if (/\.add$/.test(recv)) {
    if (SCENE_ADD_ARG2.has(method) && call.arguments[2]) return call.arguments[2];
    if (method === 'tileSprite' && call.arguments[4]) return call.arguments[4];
  }
  if (/\.make$/.test(recv) && ['image', 'sprite', 'tileSprite', 'particles'].includes(method) && call.arguments[0]) {
    const obj = unwrap(call.arguments[0]);
    if (ts.isObjectLiteralExpression(obj)) {
      const kp = obj.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'key');
      if (kp && ts.isPropertyAssignment(kp)) return kp.initializer;
    }
  }
  if (method === 'createMultiple' && call.arguments[0]) {
    const obj = unwrap(call.arguments[0]);
    if (ts.isObjectLiteralExpression(obj)) {
      const kp = obj.properties.find((p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'key');
      if (kp && ts.isPropertyAssignment(kp)) return kp.initializer;
    }
  }
  if ((method === 'create' || method === 'get') && call.arguments.length >= 3 && recv !== 'Object' && recv !== 'Math') {
    // Only Phaser Group.create(x, y, key) / Group.get(x, y, key) has >= 3 args and numeric first two args.
    return call.arguments[2];
  }
  return null;
}

function fnSignatureOf(n: ts.Node): { key: string; params: string[]; body: ts.Node } | null {
  if (ts.isFunctionDeclaration(n) && n.name && n.body) {
    return { key: n.name.text, params: n.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')), body: n.body };
  }
  if (ts.isMethodDeclaration(n) && n.name && n.body && ts.isIdentifier(n.name)) {
    return { key: `.${n.name.text}`, params: n.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')), body: n.body };
  }
  if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) {
    const fn = n.initializer;
    return { key: n.name.text, params: fn.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : '')), body: fn.body };
  }
  return null;
}

export function checkTextureKeys(root: string, parse: (file: string) => ts.SourceFile): TextureIssue[] {
  const files = walkTs(root).filter((f) => !f.includes('/core/'));
  const parsed = files.map((file) => ({ file, sf: parse(file) }));
  const tables = buildDataTables(parsed);
  const envs = new Map<string, LocalEnv>(parsed.map(({ file, sf }) => [file, collectLocalEnv(sf, tables)]));

  // Propagate helper functions that forward a key parameter into a creator or usage call.
  const creatorWrapperParam = new Map<string, Set<number>>();
  const usageWrapperParam = new Map<string, Set<number>>();

  for (let pass = 0; pass < 3; pass++) {
    for (const { sf } of parsed) {
      visit(sf, (n) => {
        const sig = fnSignatureOf(n);
        if (!sig) return;
        visit(sig.body, (inner) => {
          if (!ts.isCallExpression(inner)) return;
          const ci = directCreatorArgIndex(inner, sf);
          if (ci !== null && inner.arguments[ci]) {
            const arg = unwrap(inner.arguments[ci]);
            if (ts.isIdentifier(arg)) {
              const idx = sig.params.indexOf(arg.text);
              if (idx >= 0) (creatorWrapperParam.get(sig.key) ?? creatorWrapperParam.set(sig.key, new Set()).get(sig.key)!).add(idx);
            }
          }
          const uExpr = directUsageKeyExpr(inner, sf);
          if (uExpr) {
            const arg = unwrap(uExpr);
            if (ts.isIdentifier(arg)) {
              const idx = sig.params.indexOf(arg.text);
              if (idx >= 0) (usageWrapperParam.get(sig.key) ?? usageWrapperParam.set(sig.key, new Set()).get(sig.key)!).add(idx);
            }
          }
          // Transitive wrapper call: helperA calls helperB
          const calleeKey = ts.isIdentifier(inner.expression)
            ? inner.expression.text
            : ts.isPropertyAccessExpression(inner.expression)
              ? `.${inner.expression.name.text}`
              : '';
          for (const [map] of [[creatorWrapperParam], [usageWrapperParam]] as const) {
            const indices = map.get(calleeKey);
            if (!indices) continue;
            for (const pIdx of indices) {
              if (!inner.arguments[pIdx]) continue;
              const arg = unwrap(inner.arguments[pIdx]);
              if (ts.isIdentifier(arg)) {
                const idx = sig.params.indexOf(arg.text);
                if (idx >= 0) (map.get(sig.key) ?? map.set(sig.key, new Set()).get(sig.key)!).add(idx);
              }
            }
          }
        });
      });
    }
  }

  const createdExact = new Set<string>();
  const createdPatterns: RegExp[] = [];
  const usages: Array<{ file: string; line: number; res: KeyResolution }> = [];

  for (const { file, sf } of parsed) {
    const env = envs.get(file)!;
    const isCodeUsageFile = /\/(scenes|entities)\//.test(file);

    visit(sf, (n) => {
      if (!ts.isCallExpression(n)) return;
      const calleeKey = ts.isIdentifier(n.expression)
        ? n.expression.text
        : ts.isPropertyAccessExpression(n.expression)
          ? `.${n.expression.name.text}`
          : '';

      // 1) Collect created textures
      const creatorIndices: number[] = [];
      const directIdx = directCreatorArgIndex(n, sf);
      if (directIdx !== null) creatorIndices.push(directIdx);
      const wrapCreator = creatorWrapperParam.get(calleeKey);
      if (wrapCreator) for (const idx of wrapCreator) creatorIndices.push(idx);

      for (const idx of creatorIndices) {
        if (!n.arguments[idx]) continue;
        const r = resolveExpr(n.arguments[idx], sf, tables, env);
        for (const k of r.exact) createdExact.add(k);
        if (r.exact.size === 0 && r.pattern) createdPatterns.push(r.pattern);
      }

      // 2) Collect texture usages in scenes/ & entities/
      if (!isCodeUsageFile) return;
      const usageExprs: ts.Expression[] = [];
      const uExpr = directUsageKeyExpr(n, sf);
      if (uExpr) usageExprs.push(uExpr);
      const wrapUsage = usageWrapperParam.get(calleeKey);
      if (wrapUsage) {
        for (const idx of wrapUsage) if (n.arguments[idx]) usageExprs.push(n.arguments[idx]);
      }

      for (const ue of usageExprs) {
        // Ignore forwarding parameter inside wrapper function definition itself.
        const unwrapped = unwrap(ue);
        if (ts.isIdentifier(unwrapped) && !env.vars.has(unwrapped.text) && !tables.consts.has(unwrapped.text)) continue;
        const res = resolveExpr(ue, sf, tables, env);
        if (res.ignore) continue;
        const line = sf.getLineAndCharacterOfPosition(ue.getStart()).line + 1;
        usages.push({ file, line, res });
      }
    });
  }

  // If no art texture creations were detected anywhere (e.g. a non-standard template), still catch if usages exist only when art files exist.
  const hasArt = files.some((f) => /\/art\//.test(f));
  if (!hasArt && createdExact.size === 0 && createdPatterns.length === 0) return [];

  const issues: TextureIssue[] = [];
  const seenErr = new Set<string>();
  const sample = [...createdExact].slice(0, 8).join(', ') || '(none)';

  const isCreated = (k: string) =>
    CORE_BUILTIN_KEYS.has(k)
    || /^__(dot|halo)_/.test(k)
    || createdExact.has(k)
    || createdPatterns.some((re) => re.test(k));

  for (const u of usages) {
    if (u.res.exact.size > 0) {
      for (const k of u.res.exact) {
        if (!isCreated(k)) {
          const dedup = `${u.file}:${u.line}:${k}`;
          if (seenErr.has(dedup)) continue;
          seenErr.add(dedup);
          issues.push({
            file: u.file,
            line: u.line,
            msg: `texture key "${k}" is never created in art/ or Boot (created: ${sample})`,
          });
        }
      }
    } else if (u.res.pattern) {
      const anyExact = [...createdExact].some((k) => u.res.pattern!.test(k));
      // Also check prefix overlap with dynamic creation patterns (e.g. `card-` vs `^card-.+$`).
      const uPrefix = u.res.pattern.source.replace(/^\^/, '').split('.*')[0].replace(/\\(.)/g, '$1');
      const anyPattern = uPrefix.length >= 2 && createdPatterns.some((re) => re.test(uPrefix + 'sample'));
      if (!anyExact && !anyPattern) {
        const dedup = `${u.file}:${u.line}:${u.res.label}`;
        if (seenErr.has(dedup)) continue;
        seenErr.add(dedup);
        issues.push({
          file: u.file,
          line: u.line,
          msg: `dynamic texture key ${u.res.label} matches no created texture (created: ${sample})`,
        });
      }
    }
  }

  return issues;
}
