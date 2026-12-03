/**
 * pnpm check:game — static checks for AI-written game code (src/game minus core, and examples/*).
 * Prints `file:line rule message`; exits 1 on any error. Warnings are printed but don't fail.
 * Also runs `tsc --noEmit` (skip with --no-typecheck). --json prints one machine-readable object instead.
 *
 * Rules
 *  R1  no http(s):// URLs (except the SVG namespace)
 *  R2  phaser only inside src/game; game.config (and what it imports) and the shell never pull in phaser
 *  R3  no @/lib/db, @/lib/auth, fetch(, XMLHttpRequest, WebSocket in game code
 *  R4  scene classes extend BaseScene and never define init/preload/create/update
 *  R5  unique scene keys; scenes/index.ts exports `scenes` with 'Boot' first; startScene exists
 *  R6  no Math.random(; no preFX/postFX/setTint outside core
 *  R7  no allocation in onUpdate (this.add./physics.add./matter.add./make./text(/new/tweens.add()
 *  R8  something calls gameOver/levelComplete; every hud key has a this.stat('<key>', …) call
 *  R9  game.config passes defineGame validation
 *  R10 locked files match foundation.lock.json
 *  R11 tuning: data/tuning.ts exports one const object, scenes/entities import it; warn on
 *      numeric literals for speed/gravity/spawn/timing/score values in scenes and entities
 *  R12 pointers are read with worldX/worldY, not x/y (canvas is rendered at renderScale)
 *  R14 multi-level games (levels > 1) have data/solutions.ts with a replayable solution for every level
 *      (imported in Node.js: every level present, non-empty, valid steps, presses released, no phaser)
 *  R15 gameplay proofs in data/solutions.ts: an endless game (one level, no solutions[1]) exports `demo`
 *      (steps that raise a numeric HUD stat) and `lose`; a game whose HUD shows lives exports a non-null `lose`
 *      (steps that end in a lost game over). The playtest replays both.
 *  R17 every texture key referenced in scenes/entities is created in art/ or Boot (no __MISSING sprites).
 *  R18 Matter.js physics safety: no born-static image/sprite (`matter.add.image/sprite(..., { isStatic: true })`)
 *      in a file that also calls `setStatic(..., false)` (Matter cannot un-static a body born static).
 *  R13 no size/position APIs that return canvas px at renderScale 2 (measured with /dev-harness/camera):
 *      camera x/y/width/height/centerX/centerY, scale.width/height/gameSize/baseSize/displayScale,
 *      game.config.width/height, game.canvas.width/height, sys.canvas.*, renderer.width/height
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { checkTextureKeys } from './check-textures';
import { LOCK_FILE, ROOT, lockedFiles, sha256, type FoundationLock } from './foundation';

type Level = 'error' | 'warn';
interface Issue { file: string; line: number; rule: string; level: Level; msg: string }
const issues: Issue[] = [];
const rel = (abs: string) => relative(ROOT, abs).split('\\').join('/');
function report(level: Level, rule: string, file: string, line: number, msg: string) {
  issues.push({ file: rel(file), line, rule, level, msg });
}
const err = (rule: string, file: string, line: number, msg: string) => report('error', rule, file, line, msg);
const warn = (rule: string, file: string, line: number, msg: string) => report('warn', rule, file, line, msg);

// ── helpers ────────────────────────────────────────────────────────────────
function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(n)) out.push(p);
  }
  return out;
}

const sfCache = new Map<string, ts.SourceFile>();
function parse(file: string): ts.SourceFile {
  let sf = sfCache.get(file);
  if (!sf) {
    sf = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    sfCache.set(file, sf);
  }
  return sf;
}
const lineOf = (sf: ts.SourceFile, pos: number) => sf.getLineAndCharacterOfPosition(pos).line + 1;

function visit(node: ts.Node, fn: (n: ts.Node) => void) {
  fn(node);
  node.forEachChild((c) => visit(c, fn));
}

/** Static import/export-from specifiers (dynamic import() is ignored on purpose). */
function staticImports(sf: ts.SourceFile): Array<{ spec: string; line: number; typeOnly: boolean }> {
  const out: Array<{ spec: string; line: number; typeOnly: boolean }> = [];
  for (const st of sf.statements) {
    if ((ts.isImportDeclaration(st) || ts.isExportDeclaration(st)) && st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier)) {
      const typeOnly = ts.isImportDeclaration(st) ? !!st.importClause?.isTypeOnly : st.isTypeOnly;
      out.push({ spec: st.moduleSpecifier.text, line: lineOf(sf, st.getStart()), typeOnly });
    }
  }
  return out;
}

function resolveSpec(from: string, spec: string): string | null {
  let base: string;
  if (spec.startsWith('@/')) base = join(ROOT, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(dirname(from), spec);
  else return null;
  for (const c of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
    if (existsSync(c) && statSync(c).isFile()) return c;
  }
  return null;
}

/** Does `file` statically (value imports, transitively) import phaser? Returns the chain if so. */
function reachesPhaser(file: string, seen = new Set<string>()): string[] | null {
  if (seen.has(file)) return null;
  seen.add(file);
  for (const imp of staticImports(parse(file))) {
    if (imp.typeOnly) continue;
    if (imp.spec === 'phaser' || imp.spec.startsWith('phaser/')) return [rel(file)];
    const next = resolveSpec(file, imp.spec);
    if (!next) continue;
    const chain = reachesPhaser(next, seen);
    if (chain) return [rel(file), ...chain];
  }
  return null;
}

// ── roots ──────────────────────────────────────────────────────────────────
const gameRoot = join(ROOT, 'src', 'game');
const exampleRoots = existsSync(join(ROOT, 'examples'))
  ? readdirSync(join(ROOT, 'examples')).map((n) => join(ROOT, 'examples', n)).filter((p) => statSync(p).isDirectory())
  : [];
const roots = [gameRoot, ...exampleRoots];
const gameFiles = (root: string) => walk(root).filter((f) => !f.startsWith(join(gameRoot, 'core') + '/'));

// ── R13: APIs measured to return canvas px at renderScale 2 (logical at 1) ───────────────────────────
// Verified by probing /dev-harness/camera at ?renderScale=1 vs 2. NOT included because they stay logical:
// camera.displayWidth/displayHeight, worldView, midPoint, zoom, getBounds(); scale.displaySize/canvasBounds are
// CSS px (independent of renderScale).
const CAMERA_NAME = /^(cam|cams|camera|cameras|minimap|mini|map|\w*Cam|\w*Camera)$/;
const CANVAS_PX: Array<{ re: RegExp; fix: string }> = [
  { re: /\.cameras\.(main|cameras\[[^\]]+\]|getCamera\([^)]*\))\.(width|height|x|y|centerX|centerY)$/, fix: 'screen size → this.W / this.H, screen centre → this.W / 2, world centre → camera.midPoint, viewport → setViewport(x, y, w, h) in logical units' },
  { re: /(^|\.)scale\.(width|height)$/, fix: 'this.W / this.H' },
  { re: /(^|\.)scale\.(gameSize|baseSize)(\.\w+)?$/, fix: 'this.W / this.H' },
  { re: /(^|\.)scale\.displayScale(\.\w+)?$/, fix: 'pointer.worldX / worldY are already logical' },
  { re: /(^|\.)game\.config\.(width|height)$/, fix: 'this.W / this.H' },
  { re: /(^|\.)game\.canvas\.(width|height)$/, fix: 'this.W / this.H' },
  { re: /(^|\.)sys\.canvas\.\w+$/, fix: 'this.W / this.H' },
  { re: /(^|\.)renderer\.(width|height)$/, fix: 'this.W / this.H' },
];
const CAMERA_PROPS = new Set(['width', 'height', 'x', 'y', 'centerX', 'centerY']);

function canvasPxRead(sf: ts.SourceFile, n: ts.PropertyAccessExpression): string | null {
  const text = n.getText(sf).replace(/\s+/g, '').replace(/[?!]\./g, '.');
  for (const { re, fix } of CANVAS_PX) if (re.test(text)) return fix;
  // A variable/property that is a camera: cam.width, this.minimap.x, mainCam.centerX …
  const base = n.expression.getText(sf).split('.').pop() ?? '';
  if (CAMERA_PROPS.has(n.name.text) && CAMERA_NAME.test(base)) {
    return 'screen size → this.W / this.H, screen centre → this.W / 2, world centre → camera.midPoint, viewport → setViewport(x, y, w, h) in logical units';
  }
  return null;
}

// ── per-file rules (R1, R3, R6, R7, R12, R13) ──────────────────────────────────
const SVG_NS = 'http://www.w3.org/2000/svg';
const UPDATE_FORBIDDEN: Array<[RegExp, string]> = [
  [/^this\.add\./, 'this.add.*'],
  [/^this\.physics\.add\./, 'this.physics.add.*'],
  [/^this\.matter\.add\./, 'this.matter.add.*'],
  [/^this\.make\./, 'this.make.*'],
  [/^this\.text$/, 'this.text()'],
  [/^this\.tweens\.add$/, 'this.tweens.add()'],
];

function checkFile(file: string) {
  const sf = parse(file);
  const text = sf.getFullText();

  // R1
  text.split('\n').forEach((ln, i) => {
    for (const m of ln.matchAll(/https?:\/\/[^\s'"`)]*/g)) {
      if (!m[0].startsWith(SVG_NS)) err('R1', file, i + 1, `external URL "${m[0]}" — all art and sound must be generated in code`);
    }
  });

  // R3 imports
  for (const imp of staticImports(sf)) {
    if (/^@\/lib\/(db|auth)(\.ts)?$/.test(imp.spec)) err('R3', file, imp.line, `game code must not import ${imp.spec}`);
  }

  // R18: Matter.js born-static body that is later un-static'd via setStatic(..., false)
  const bornStaticMatterLines: number[] = [];
  let hasMatterUnstatic = false;

  visit(sf, (n) => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression)) {
      const fnName = n.expression.name.text;
      const exprText = n.expression.getText(sf);
      if (/\bmatter\.add\.(image|sprite|gameObject)$/.test(exprText)) {
        for (const arg of n.arguments) {
          if (ts.isObjectLiteralExpression(arg)) {
            const prop = arg.properties.find(
              (p) => ts.isPropertyAssignment(p) && p.name.getText(sf) === 'isStatic' && p.initializer.kind === ts.SyntaxKind.TrueKeyword,
            );
            if (prop) bornStaticMatterLines.push(lineOf(sf, prop.getStart()));
          }
        }
      }
      if (fnName === 'setStatic') {
        const lastArg = n.arguments[n.arguments.length - 1];
        if (lastArg && lastArg.kind === ts.SyntaxKind.FalseKeyword) hasMatterUnstatic = true;
      }
    }
    // R3 network
    if (ts.isIdentifier(n) && (n.text === 'XMLHttpRequest' || n.text === 'WebSocket' || n.text === 'EventSource')) {
      err('R3', file, lineOf(sf, n.getStart()), `${n.text} is not allowed in game code (online add-ons come through core)`);
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'fetch') {
      err('R3', file, lineOf(sf, n.getStart()), 'fetch( is not allowed in game code (online add-ons come through core)');
    }
    // R6
    if (ts.isPropertyAccessExpression(n)) {
      const t = n.getText(sf);
      if (t === 'Math.random') err('R6', file, lineOf(sf, n.getStart()), 'use this.rng (seeded), never Math.random()');
      if (['preFX', 'postFX', 'setTint', 'setTintFill'].includes(n.name.text)) {
        err('R6', file, lineOf(sf, n.getStart()), `${n.name.text} is only allowed in core/fx.ts — use this.fx.* and pre-coloured textures`);
      }
      // R13 (report the outermost matching access only: scale.gameSize.width, not also scale.gameSize)
      const parent = n.parent;
      const outerMatches = ts.isPropertyAccessExpression(parent) && parent.expression === n && canvasPxRead(sf, parent);
      const fix = outerMatches ? null : canvasPxRead(sf, n);
      if (fix) err('R13', file, lineOf(sf, n.getStart()), `${n.getText(sf)} is in canvas px at renderScale 2 — use this.W / this.H (logical size); fix: ${fix}`);
      // R12
      if (/^(pointer|ptr|activePointer)$/i.test(n.expression.getText(sf).split('.').pop() ?? '') && ['x', 'y', 'downX', 'downY', 'upX', 'upY', 'prevPosition', 'position'].includes(n.name.text)) {
        err('R12', file, lineOf(sf, n.getStart()), `${n.getText(sf)} is in canvas pixels — use pointer.worldX / pointer.worldY`);
      }
    }
    // R7
    if ((ts.isMethodDeclaration(n) || ts.isPropertyDeclaration(n)) && n.name.getText(sf) === 'onUpdate') {
      const body = ts.isMethodDeclaration(n) ? n.body : n.initializer;
      if (!body) return;
      visit(body, (m) => {
        if (ts.isNewExpression(m)) err('R7', file, lineOf(sf, m.getStart()), `"new ${m.expression.getText(sf)}" inside onUpdate — create/pool it in onCreate`);
        if (ts.isPropertyAccessExpression(m)) {
          const expr = m.getText(sf);
          for (const [re, label] of UPDATE_FORBIDDEN) {
            if (re.test(expr)) err('R7', file, lineOf(sf, m.getStart()), `${label} inside onUpdate — create/pool it in onCreate`);
          }
        }
      });
    }
  });
  if (hasMatterUnstatic) {
    for (const ln of bornStaticMatterLines) {
      err('R18', file, ln, 'matter.add.image/sprite created with isStatic: true in a file that calls setStatic(..., false) — Matter.js cannot un-static a body born static; create it dynamic and call .setStatic(true) afterwards');
    }
  }
}

// ── scene rules (R4, R5, R8) ─────────────────────────────────────────────────
interface SceneClass { name: string; base: string; key: string | null; file: string; line: number }

function sceneClasses(root: string): SceneClass[] {
  const out: SceneClass[] = [];
  for (const file of walk(join(root, 'scenes'))) {
    const sf = parse(file);
    visit(sf, (n) => {
      if (!ts.isClassDeclaration(n) || !n.name) return;
      const ext = n.heritageClauses?.find((h) => h.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
      let key: string | null = null;
      n.members.forEach((m) => {
        if (ts.isConstructorDeclaration(m) && m.body) {
          visit(m.body, (c) => {
            if (ts.isCallExpression(c) && c.expression.kind === ts.SyntaxKind.SuperKeyword && c.arguments[0]) {
              const a = c.arguments[0];
              if (ts.isStringLiteralLike(a)) key = a.text;
              else if (ts.isObjectLiteralExpression(a)) {
                const k = a.properties.find((p) => p.name?.getText(sf) === 'key');
                if (k && ts.isPropertyAssignment(k) && ts.isStringLiteralLike(k.initializer)) key = k.initializer.text;
              }
            }
          });
        }
        const name = m.name?.getText(sf);
        if ((ts.isMethodDeclaration(m) || ts.isPropertyDeclaration(m)) && name && ['init', 'preload', 'create', 'update'].includes(name)) {
          err('R4', file, lineOf(sf, m.getStart()), `${n.name!.text} defines ${name}() — implement on${name[0].toUpperCase()}${name.slice(1)}() instead`);
        }
      });
      out.push({ name: n.name.text, base: ext ? ext.expression.getText(sf) : '', key, file, line: lineOf(sf, n.getStart()) });
    });
  }
  return out;
}

async function checkRoot(root: string) {
  const files = gameFiles(root);
  files.forEach(checkFile);
  const isActive = root === gameRoot;

  // R4: extends BaseScene (directly or through another scene class)
  const classes = sceneClasses(root);
  const byName = new Map(classes.map((c) => [c.name, c]));
  const extendsBase = (c: SceneClass, depth = 0): boolean =>
    c.base === 'BaseScene' || (depth < 8 && !!byName.get(c.base) && extendsBase(byName.get(c.base)!, depth + 1));
  for (const c of classes) {
    if (!extendsBase(c)) err('R4', c.file, c.line, `${c.name} must extend BaseScene (extends "${c.base || 'nothing'}")`);
  }

  // R5: keys
  const keys = new Map<string, SceneClass>();
  for (const c of classes) {
    if (!c.key) continue;
    if (keys.has(c.key)) err('R5', c.file, c.line, `duplicate scene key "${c.key}" (also ${rel(keys.get(c.key)!.file)})`);
    keys.set(c.key, c);
  }
  const indexFile = join(root, 'scenes', 'index.ts');
  if (!existsSync(indexFile)) {
    err('R5', indexFile, 1, 'scenes/index.ts is missing');
  } else {
    const sf = parse(indexFile);
    let list: string[] | null = null;
    visit(sf, (n) => {
      if (ts.isVariableDeclaration(n) && n.name.getText(sf) === 'scenes' && n.initializer && ts.isArrayLiteralExpression(n.initializer)) {
        const exported = n.parent.parent && ts.isVariableStatement(n.parent.parent) && n.parent.parent.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        if (exported) list = n.initializer.elements.map((e) => e.getText(sf));
      }
    });
    const arr = list as string[] | null;
    if (!arr) err('R5', indexFile, 1, 'scenes/index.ts must `export const scenes = [BootScene, …]`');
    else if (arr.length === 0 || byName.get(arr[0])?.key !== 'Boot') err('R5', indexFile, 1, `the first scene must be the Boot scene with key 'Boot' (got ${arr[0] ?? 'nothing'})`);
  }

  // R9: config validation (import it)
  const cfgFile = join(root, 'game.config.ts');
  type Cfg = { style?: string; startScene: string; physics?: { engine?: string; gravityY?: number }; hud: Array<{ key: string; label?: string; format?: string }>; levels: number };
  let cfg = null as Cfg | null;
  if (!existsSync(cfgFile)) err('R9', cfgFile, 1, 'game.config.ts is missing');
  else {
    try {
      const mod = await import(pathToFileURL(cfgFile).href);
      cfg = (mod.gameConfig ?? mod.default?.gameConfig ?? null) as Cfg | null;
      if (!cfg) err('R9', cfgFile, 1, 'game.config.ts must `export const gameConfig = defineGame({...})`');
      else if (cfg.physics?.engine === 'matter' && typeof cfg.physics.gravityY === 'number' && Math.abs(cfg.physics.gravityY) > 10) {
        err('R9', cfgFile, 1, `matter physics.gravityY is ${cfg.physics.gravityY} — Matter gravity is a dimensionless scale (~1, typical 0.5–2.5), not Arcade px/s²`);
      }
    } catch (e) {
      const m = (e as Error).message.split('\n')[0];
      err('R9', cfgFile, 1, m.startsWith('[game.config]') ? m : `could not evaluate game.config.ts: ${m}`);
    }
    // R2: game.config must not pull in phaser
    const chain = reachesPhaser(cfgFile);
    if (chain) err('R2', cfgFile, 1, `game.config.ts must not import phaser (via ${chain.join(' → ')})`);
  }
  if (cfg && !keys.has(cfg.startScene)) err('R5', cfgFile, 1, `startScene "${cfg.startScene}" is not a scene key (have: ${[...keys.keys()].join(', ')})`);

  // R8: endings + stats
  const sceneText = files.filter((f) => /\/(scenes|entities)\//.test(f)).map((f) => ({ f, t: readFileSync(f, 'utf8') }));
  if (!sceneText.some(({ t }) => /this\.(gameOver|levelComplete)\(/.test(t))) {
    err('R8', join(root, 'scenes'), 1, 'no scene calls this.gameOver( or this.levelComplete(');
  }
  for (const h of cfg?.hud ?? []) {
    const re = new RegExp(`\\.stat\\(\\s*['"\`]${h.key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}['"\`]`);
    if (!sceneText.some(({ t }) => re.test(t))) err('R8', cfgFile, 1, `hud key "${h.key}" is never updated — call this.stat('${h.key}', value)`);
  }

  // R14 + R15: data/solutions.ts — what the playtest replays to prove the game works. The file is really imported
  // in Node.js (child process, 60 s limit), so computed solutions (core/solver) are checked too.
  //  R14: a multi-level game has a solution for every level.
  //  R15: an endless game (one level, no solutions[1]) has `demo` (raises a HUD stat: the core mechanic works) and
  //       `lose` (ends in a lost game over); a game whose HUD shows lives has a non-null `lose` (it can be lost).
  if (cfg) {
    const solFile = join(root, 'data', 'solutions.ts');
    const multi = cfg.levels > 1;
    const LIVES = /\b(lives?|hearts?|shields?|health|hp)\b/i;
    const livesHud = cfg.hud.some((h) => h.format === 'hearts' || LIVES.test(h.key) || LIVES.test(h.label ?? ''));
    const hudKeys = cfg.hud.map((h) => h.key);
    if (!existsSync(solFile)) {
      if (multi) err('R14', solFile, 1, `levels is ${cfg.levels}: data/solutions.ts must export \`solutions\` with an entry for every level (1..${cfg.levels})`);
      else err('R15', solFile, 1, `every game ships data/solutions.ts: a winnable single level exports solutions[1]; an endless game exports \`demo\` and \`lose\`${livesHud ? '; this game shows lives, so it also exports a non-null `lose`' : ''} (GAME_TEMPLATE_RULES.md §9b)`);
    } else {
      const chain = reachesPhaser(solFile);
      if (chain) err('R14', solFile, 1, `data/solutions.ts is imported in Node.js and must not import phaser (via ${chain.join(' → ')}); keep the rules it uses in plain TypeScript`);
      else {
        const r = spawnSync(join(ROOT, 'node_modules', '.bin', 'tsx'), [join(ROOT, 'scripts', 'load-solutions.ts'), solFile, String(multi ? cfg.levels : 0)], { cwd: ROOT, encoding: 'utf8', timeout: 60_000 });
        const line = (r.stdout ?? '').trim().split('\n').filter((l) => l.startsWith('{')).pop();
        if (r.error || r.signal) err('R14', solFile, 1, `importing data/solutions.ts did not finish within 60 s (a search that never ends? use solveBfs from core/solver, which has a state limit)`);
        else if (!line) err('R14', solFile, 1, `importing data/solutions.ts failed: ${(r.stderr || r.stdout || '').trim().split('\n').slice(-3).join(' ').slice(0, 400)}`);
        else {
          const res = JSON.parse(line) as { error?: string; problems: string[]; hasLevel1: boolean; demo: { present: boolean; stat?: string }; lose: { present: boolean; isNull: boolean }; alternatesCount: number };
          if (res.error) err('R14', solFile, 1, res.error);
          else {
            for (const pr of res.problems) err(/^(demo|lose|alternate)\b/i.test(pr) ? 'R15' : 'R14', solFile, 1, pr);
            const endless = !multi && !res.hasLevel1;
            if (endless && !res.demo.present) err('R15', solFile, 1, 'endless game (one level, no solutions[1]): export const demo: DemoSpec = { steps, stat, min } — steps that raise a numeric HUD stat (usually score) to at least min through real input, proving the core mechanic works');
            if (res.demo.present && res.demo.stat && !hudKeys.includes(res.demo.stat)) err('R15', solFile, 1, `demo.stat "${res.demo.stat}" is not a HUD key (have: ${hudKeys.join(', ')})`);
            if (res.demo.present && hudKeys.includes('score') && res.demo.stat !== 'score') err('R15', solFile, 1, `demo.stat must be "score" (the HUD has a score; a stat that rises by itself would prove nothing)`);
            if ((endless || livesHud) && !res.lose.present) err('R15', solFile, 1, `${livesHud ? 'the HUD shows lives' : 'endless game'}: export const lose: LoseSpec = { steps } — steps (idling is fine: steps: []) after which the game ends in a LOST game over, proving it can be lost`);
            if (livesHud && res.lose.isNull) err('R15', solFile, 1, 'the HUD shows lives, so the game must be losable: `lose` cannot be null');
            // Story games with losing outcomes in scene code must also verify a non-winning branch (alternates or lose).
            const hasLostBranch = sceneText.some(({ t }) => /won\s*:\s*false|won\s*:\s*[^,\n}]+[<>=!]=|\bend\s*===?\s*['"]lost['"]/.test(t));
            if (isActive && cfg.style === 'story' && hasLostBranch && res.alternatesCount === 0 && (!res.lose.present || res.lose.isNull)) {
              err('R15', solFile, 1, 'story game defines multiple/losing endings: export `alternates` (AlternateSpec[]) or `lose` in data/solutions.ts so non-winning outcomes are also verified');
            }
          }
        }
      }
    }
  }

  // R11: tuning
  const tuningFile = join(root, 'data', 'tuning.ts');
  if (!existsSync(tuningFile)) {
    err('R11', tuningFile, 1, 'data/tuning.ts is missing — keep every gameplay number in one exported const object');
  } else {
    const sf = parse(tuningFile);
    const exportedConsts = sf.statements.filter((s) => ts.isVariableStatement(s) && s.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) as ts.VariableStatement[];
    const objects = exportedConsts.flatMap((s) => s.declarationList.declarations).filter((d) => {
      let init = d.initializer;
      while (init && (ts.isAsExpression(init) || ts.isSatisfiesExpression(init) || ts.isParenthesizedExpression(init))) init = init.expression;
      return !!init && ts.isObjectLiteralExpression(init);
    });
    if (objects.length !== 1 || exportedConsts.flatMap((s) => s.declarationList.declarations).length !== 1) {
      err('R11', tuningFile, 1, 'data/tuning.ts must export exactly one const object, e.g. `export const TUNING = { … } as const`');
    }
    const users = files.filter((f) => /\/(scenes|entities)\//.test(f) && staticImports(parse(f)).some((i) => resolveSpec(f, i.spec) === tuningFile));
    if (users.length === 0) err('R11', tuningFile, 1, 'no scene or entity imports data/tuning.ts');
  }
  const TUNABLE_WORDS = new Set(['speed', 'velocity', 'vel', 'gravity', 'spawn', 'interval', 'delay', 'cooldown', 'rate', 'accel', 'acceleration', 'jump', 'drag', 'friction', 'bounce', 'lifespan', 'timer', 'timeout', 'duration', 'score', 'points', 'reward', 'damage', 'health', 'hp', 'lives', 'hearts']);
  // Whole words of camelCase / snake_case names: frameRate → [frame, rate] matches, crate does not.
  const TUNABLE = { test: (name: string) => name.replace(/([a-z0-9])([A-Z])/g, '$1 $2').split(/[\s_\-]+/).some((w) => TUNABLE_WORDS.has(w.toLowerCase())) };
  const TUNABLE_CALLS = /^(setVelocity[XY]?|setGravity[XY]?|setAcceleration[XY]?|setDrag[XY]?|setMaxVelocity|setBounce[XY]?|setFriction[XY]?|delayedCall)$/;
  for (const file of files.filter((f) => /\/(scenes|entities)\//.test(f))) {
    const sf = parse(file);
    const isNum = (e: ts.Expression | undefined): e is ts.Expression => {
      if (!e) return false;
      if (ts.isPrefixUnaryExpression(e) && e.operator === ts.SyntaxKind.MinusToken) return isNum(e.operand);
      return ts.isNumericLiteral(e) && Math.abs(Number(e.text)) > 1;
    };
    visit(sf, (n) => {
      let name: string | null = null;
      let value: ts.Expression | undefined;
      if (ts.isPropertyAssignment(n)) { name = n.name.getText(sf); value = n.initializer; }
      else if (ts.isVariableDeclaration(n) || ts.isPropertyDeclaration(n)) { name = n.name.getText(sf); value = n.initializer; }
      else if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken) { name = n.left.getText(sf).split('.').pop() ?? null; value = n.right; }
      if (name && TUNABLE.test(name) && isNum(value)) {
        warn('R11', file, lineOf(sf, n.getStart()), `${name} = ${value.getText(sf)} — move gameplay numbers to data/tuning.ts`);
      }
      if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && TUNABLE_CALLS.test(n.expression.name.text)) {
        const lit = n.arguments.find((a) => isNum(a));
        if (lit) warn('R11', file, lineOf(sf, n.getStart()), `${n.expression.name.text}(${lit.getText(sf)}, …) — move gameplay numbers to data/tuning.ts`);
      }
    });
  }

  if (isActive) {
    // R2: shell + app never statically reach phaser
    for (const file of [...walk(join(ROOT, 'src', 'app')), ...walk(join(ROOT, 'src', 'components'))]) {
      const chain = reachesPhaser(file);
      if (chain) err('R2', file, 1, `pulls phaser into the shell bundle: ${chain.join(' → ')} (use the dynamic import in PhaserGame.tsx)`);
    }
    // R3 (shell side): game components never import db/auth
    for (const file of walk(join(ROOT, 'src', 'components', 'game'))) {
      for (const imp of staticImports(parse(file))) {
        if (/^@\/lib\/(db|auth)/.test(imp.spec)) err('R3', file, imp.line, `must not import ${imp.spec}`);
      }
    }
  }

  // R15 anti-gaming: never award positive score (or call a score-awarding kill helper) inside a player hurt/contact-damage branch.
  const visitShallow = (rootNode: ts.Node, fn: (n: ts.Node) => void) => {
    const walkNode = (n: ts.Node) => {
      if (n !== rootNode && (ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n))) return;
      fn(n);
      ts.forEachChild(n, walkNode);
    };
    walkNode(rootNode);
  };
  for (const file of files.filter((f) => /\/scenes\//.test(f))) {
    const sf = parse(file);
    const scoreMethods = new Set<string>();
    const hasScoreGain = (node: ts.Node): boolean => {
      let found = false;
      visitShallow(node, (n) => {
        if (found) return;
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.PlusEqualsToken && /\bscore$/i.test(n.left.getText(sf))) {
          found = true;
        }
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.EqualsToken && /\bscore$/i.test(n.left.getText(sf)) && /\+/.test(n.right.getText(sf))) {
          found = true;
        }
        if (ts.isPostfixUnaryExpression(n) && n.operator === ts.SyntaxKind.PlusPlusToken && /\bscore$/i.test(n.operand.getText(sf))) found = true;
        if (ts.isCallExpression(n)) {
          const fn = n.expression.getText(sf);
          if (/\.stat$/.test(fn) && n.arguments[0] && ts.isStringLiteral(n.arguments[0]) && n.arguments[0].text === 'score') {
            const arg1 = n.arguments[1]?.getText(sf) ?? '';
            if (/\+/.test(arg1) || (/^\d+$/.test(arg1) && Number(arg1) > 0)) found = true;
          }
          if (/\baddScore\b/i.test(fn)) found = true;
        }
      });
      return found;
    };
    visit(sf, (n) => {
      if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.body && hasScoreGain(n.body)) {
        scoreMethods.add(n.name.text);
      }
    });
    const isHurtMethodName = (name: string) => /^(on.*(hit|damage|hurt|contact).*player|.*player.*(hit|damage|hurt|contact)|damagePlayer|applyPlayerHit|hurtPlayer)$/i.test(name);
    const visitStmtShallow = (rootNode: ts.Node, fn: (n: ts.Node) => void) => {
      const walkNode = (n: ts.Node) => {
        if (n !== rootNode && (ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n) || ts.isBlock(n))) return;
        if (n !== rootNode && (ts.isIfStatement(n) || ts.isForStatement(n) || ts.isForOfStatement(n) || ts.isForInStatement(n) || ts.isWhileStatement(n) || ts.isDoStatement(n))) return;
        fn(n);
        if (ts.isIfStatement(n)) {
          walkNode(n.expression);
          return;
        }
        ts.forEachChild(n, walkNode);
      };
      walkNode(rootNode);
    };
    const exprHasPlayerDamage = (node: ts.Node): boolean => {
      let hit = false;
      visitStmtShallow(node, (n) => {
        if (hit) return;
        if (ts.isCallExpression(n)) {
          const fn = n.expression.getText(sf);
          if (
            /\b(player|hero|astronaut|ship)\.(takeDamage|hurt|damage)\b/i.test(fn)
            || /^(this\.)?(takeDamage|hurtPlayer|damagePlayer|applyPlayerHit|onPlayerHit)$/i.test(fn)
          ) hit = true;
        }
        if (ts.isBinaryExpression(n) && n.operatorToken.kind === ts.SyntaxKind.MinusEqualsToken && /\b(hearts?|lives?|hp|health)\b/i.test(n.left.getText(sf))) hit = true;
        if ((ts.isPostfixUnaryExpression(n) || ts.isPrefixUnaryExpression(n)) && n.operator === ts.SyntaxKind.MinusMinusToken && /\b(hearts?|lives?|hp|health)\b/i.test(n.operand.getText(sf))) hit = true;
      });
      return hit;
    };
    const hasEarlyExit = (s: ts.Statement): boolean => {
      let exits = false;
      visitShallow(s, (n) => { if (ts.isReturnStatement(n) || ts.isThrowStatement(n)) exits = true; });
      return exits;
    };
    const checkBlock = (stmts: readonly ts.Statement[], inHurtMethod: boolean) => {
      let sawDamage = inHurtMethod;
      for (const st of stmts) {
        if (ts.isIfStatement(st) && exprHasPlayerDamage(st.expression)) {
          if (ts.isBlock(st.thenStatement)) checkBlock(st.thenStatement.statements, true);
          else checkBlock([st.thenStatement], true);
          if (hasEarlyExit(st.thenStatement)) sawDamage = true;
        } else if (exprHasPlayerDamage(st)) {
          sawDamage = true;
        }
        if (!sawDamage) continue;
        // Look for direct score gain or calling a score-awarding helper (e.g. killDrone) in the hurt flow.
        let gamed: string | null = null;
        if (hasScoreGain(st)) gamed = 'awards score inside a player hurt/contact-damage handler';
        else {
          visitShallow(st, (n) => {
            if (gamed || !ts.isCallExpression(n)) return;
            if (ts.isPropertyAccessExpression(n.expression) && n.expression.expression.kind === ts.SyntaxKind.ThisKeyword) {
              const name = n.expression.name.text;
              if (scoreMethods.has(name) && !/^(stat|applyPlayerHit|endGame|finish|gameOver)/i.test(name)) {
                gamed = `calls score-awarding ${name}() inside a player hurt/contact-damage handler`;
              }
            }
          });
        }
        if (gamed) err('R15', file, lineOf(sf, st.getStart()), `${gamed} (anti-gaming rule: taking damage must never grant points)`);
      }
    };
    visit(sf, (n) => {
      if (ts.isMethodDeclaration(n) && n.body) {
        const name = ts.isIdentifier(n.name) ? n.name.text : '';
        checkBlock(n.body.statements, isHurtMethodName(name));
      } else if (ts.isBlock(n) && !(ts.isMethodDeclaration(n.parent))) {
        checkBlock(n.statements, false);
      }
    });
  }

  // R17: texture keys created in art/ match scenes/entities
  for (const ti of checkTextureKeys(root, parse)) {
    err('R17', ti.file, ti.line, ti.msg);
  }
}

function checkPhaserOutsideGame() {
  for (const file of walk(join(ROOT, 'src'))) {
    if (file.startsWith(gameRoot + '/')) continue;
    for (const imp of staticImports(parse(file))) {
      if (imp.spec === 'phaser' || imp.spec.startsWith('phaser/')) err('R2', file, imp.line, 'phaser may only be imported inside src/game/');
    }
  }
}

function checkLock() {
  if (!existsSync(LOCK_FILE)) { err('R10', LOCK_FILE, 1, 'foundation.lock.json is missing — run pnpm lock:foundation'); return; }
  const lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8')) as FoundationLock;
  const current = lockedFiles();
  for (const f of current) {
    if (!lock.files[f]) err('R10', join(ROOT, f), 1, 'locked path has a file that is not in foundation.lock.json');
    else if (lock.files[f] !== sha256(f)) err('R10', join(ROOT, f), 1, 'locked file was modified (hash mismatch with foundation.lock.json)');
  }
  for (const f of Object.keys(lock.files)) if (!current.includes(f)) err('R10', join(ROOT, f), 1, 'locked file is missing');
}

async function main() {
  const noTypecheck = process.argv.includes('--no-typecheck');
  for (const root of roots) await checkRoot(root);
  checkPhaserOutsideGame();
  checkLock();

  const order = (i: Issue) => (i.level === 'error' ? 0 : 1);
  issues.sort((a, b) => order(a) - order(b) || a.file.localeCompare(b.file) || a.line - b.line);
  if (process.argv.includes('--json')) {
    // Machine-readable mode (the generator's ⑤ checks): one JSON object on stdout, same exit code rules.
    let typecheck: boolean | null = null;
    if (!noTypecheck) typecheck = spawnSync('pnpm', ['exec', 'tsc', '--noEmit'], { cwd: ROOT, stdio: 'ignore' }).status === 0;
    const errorCount = issues.filter((i) => i.level === 'error').length;
    console.log(JSON.stringify({ roots: roots.length, errors: errorCount, warnings: issues.length - errorCount, typecheck, issues }));
    process.exit(errorCount > 0 || typecheck === false ? 1 : 0);
  }
  for (const i of issues) console.log(`${i.file}:${i.line} ${i.rule} ${i.level === 'warn' ? 'warning: ' : ''}${i.msg}`);
  const errors = issues.filter((i) => i.level === 'error').length;
  const warnings = issues.length - errors;

  let tscOk = true;
  if (!noTypecheck) {
    const r = spawnSync('pnpm', ['exec', 'tsc', '--noEmit'], { cwd: ROOT, stdio: 'inherit' });
    tscOk = r.status === 0;
    if (!tscOk) console.log('typecheck: tsc --noEmit failed');
  }
  console.log(`check:game — ${roots.length} game roots, ${errors} error(s), ${warnings} warning(s)${noTypecheck ? '' : `, typecheck ${tscOk ? 'ok' : 'FAILED'}`}`);
  process.exit(errors > 0 || !tscOk ? 1 : 0);
}

void main();
