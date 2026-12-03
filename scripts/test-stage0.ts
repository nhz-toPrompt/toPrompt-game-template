/**
 * Zero-cost unit & artifact verification tests for Stage 0 (Priorities 1–6).
 * Run with: pnpm test
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { RunContext } from '../generator/context';
import { StreamUsageTracker } from '../generator/llm';
import { loadCheckpoint, runtimeFailureCount } from '../generator/run';
import { PlanConfig, type GamePlan, type TriageResult } from '../generator/schemas';
import { isCrateTargetPuzzlePlan, solveSokobanPlanGrid, validatePlanSokobanBoards } from '../generator/sokoban-solver';
import {
  extractGridsDetailed,
  isContinuousTopDownPlan,
  isTileStepPlan,
  planNeedsCharGrid,
  validatePlanAgainstLevels,
  workspaceIsTileStep,
} from '../generator/level-geometry';
import { validatePlan } from '../generator/steps/plan';
import { parseTsc } from '../generator/steps/checks';
import { prepareApp } from '../generator/steps/config';
import { hint } from '../generator/steps/fixer';
import { inferTopDownObjectives } from '../generator/steps/solutions-gen';
import { writeSummary } from '../generator/summary';
import { Workspace } from '../generator/workspace';
import {
  createTopDownSteerController,
  solveTopDownSteer,
  solveTopDownSteerLose,
} from '../src/game/core/solver';
import { HEADLESS_SWIFTSHADER_ARGS, resolvePlaytestProfile } from './browser-profile';
import { checkTextureKeys } from './check-textures';

const ROOT = resolve(__dirname, '..');
const parseTs = (f: string) => ts.createSourceFile(f, readFileSync(f, 'utf8'), ts.ScriptTarget.Latest, true);
const TSX_BIN = join(ROOT, 'node_modules', '.bin', 'tsx');

// ── Priority 2: Ice-Sokoban & crate-target plan-time solver ────────────────

test('Priority 2: plan-time Sokoban/ice solver rejects broken historical plans and passes valid ones', () => {
  const broken = [
    { path: 'runs/20261202-062641-ice-sokoban-89pw/plan.json', expectErrs: 1 },
    { path: 'runs/20261202-064148-ice-sokoban-ecy7/plan.json', expectErrs: 2 },
    { path: 'runs/20261202-091814-ice-sokoban-pegu/plan.json', expectErrs: 1 },
  ];
  for (const b of broken) {
    const plan = JSON.parse(readFileSync(join(ROOT, b.path), 'utf8')) as GamePlan;
    assert.equal(isCrateTargetPuzzlePlan(plan), true, `${b.path} should be detected as crate-target puzzle`);
    const errs = validatePlanSokobanBoards(plan);
    assert.ok(errs.length >= b.expectErrs, `${b.path}: expected >= ${b.expectErrs} errors, got ${errs.length}: ${errs.join(' | ')}`);
  }

  // Working m17y plan must pass cleanly.
  const m17y = JSON.parse(readFileSync(join(ROOT, 'runs/20261123-083737-gen-m17y/plan.json'), 'utf8')) as GamePlan;
  assert.deepEqual(validatePlanSokobanBoards(m17y), []);

  // Synthetic ice-slide Sokoban board: sliding across 'I' onto target 'T' works, corner deadlock rejects.
  const solvable = solveSokobanPlanGrid(
    [
      '#######',
      '#S.C.T#',
      '#.III.#',
      '#.....#',
      '#######',
    ],
  );
  assert.equal(solvable.solvable, true);
  assert.ok((solvable.moves?.length ?? 0) >= 2);

  const cornerDeadlock = solveSokobanPlanGrid([
    '#####',
    '#SC.#',
    '#..T#',
    '#####',
  ]);
  assert.equal(cornerDeadlock.solvable, false);

  // validatePlan catches unsolvable grid at plan step BEFORE codegen.
  const dummyTriage: TriageResult = {
    supported: true,
    style: 'grid',
    clarity: 'clear',
    questions: [],
    addons: [],
  };
  const badPlan = JSON.parse(readFileSync(join(ROOT, 'runs/20261202-091814-ice-sokoban-pegu/plan.json'), 'utf8')) as GamePlan;
  const planErr = validatePlan(badPlan, dummyTriage, 'ice sokoban');
  assert.ok(planErr && /unsolvable|deadlock|exhausted/i.test(planErr), `validatePlan should reject unsolvable pegu plan: ${planErr}`);
});

// ── Priority 3: Static texture-key validator ───────────────────────────────

test('Priority 3: static texture-key validator catches missing keys on 6ylz & simulated epso/rb3q and passes all 7 workspace roots', () => {
  // 1) Must pass all 7 active/example roots with 0 errors.
  const res = spawnSync(TSX_BIN, [join(ROOT, 'scripts/check-game.ts'), '--no-typecheck', '--json'], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(res.status, 0, `check:game failed: ${res.stdout} ${res.stderr}`);
  const report = JSON.parse(res.stdout) as { roots: number; errors: number; issues: Array<{ rule: string }> };
  assert.equal(report.roots, 7);
  assert.equal(report.errors, 0);

  // 2) Must catch all 9 missing texture keys in 6ylz.
  const issues6ylz = checkTextureKeys(join(ROOT, 'runs/20261202-090207-gen-6ylz/app/src/game'), parseTs);
  assert.ok(issues6ylz.length >= 9, `expected >= 9 texture errors on 6ylz, got ${issues6ylz.length}`);
  for (const expectedKey of ['tiles-p1', 'crystal', 'bg-space', 'bg-stars', 'bg-nebula']) {
    assert.ok(issues6ylz.some((i) => i.msg.includes(expectedKey)), `6ylz should flag missing "${expectedKey}"`);
  }

  // 3) Synthetic missing tile/parallax key check (pre-fix epso / rb3q pattern).
  const tmpGame = mkdtempSync(join(tmpdir(), 'stage0-tex-'));
  try {
    mkdirSync(join(tmpGame, 'art'), { recursive: true });
    mkdirSync(join(tmpGame, 'scenes'), { recursive: true });
    writeFileSync(
      join(tmpGame, 'art/sprites.ts'),
      `import { art } from '@/game/core/art';
export function makeSprites(s: Phaser.Scene) {
  art.fromCanvas(s, 'player', 32, 32, () => {});
}`,
    );
    writeFileSync(
      join(tmpGame, 'scenes/GameScene.ts'),
      `export class GameScene {
  create() {
    this.add.image(0, 0, 'bg-nebula');
    this.add.image(16, 16, 'tiles-floor');
  }
}`,
    );
    const issues = checkTextureKeys(tmpGame, parseTs);
    assert.equal(issues.length, 2);
    assert.ok(issues.some((i) => i.msg.includes('bg-nebula')));
    assert.ok(issues.some((i) => i.msg.includes('tiles-floor')));
  } finally {
    rmSync(tmpGame, { recursive: true, force: true });
  }
});

// ── Priority 1: Closed-loop top-down steer solver & combat/knockback/evasion ─

test('Priority 1: closed-loop top-down steer solver handles walls, knockback recovery, projectile evasion, combat, and lose', () => {
  const grid = [
    '###########',
    '#S..A..N.P#',
    '#..###....#',
    '#..Q......#',
    '###########',
  ];
  const winSteps = solveTopDownSteer({
    label: 'test win',
    grid,
    tileSize: 64,
    speed: 220,
    objectiveChars: ['N', 'P'],
    interactChars: 'N',
    hazardChars: 'AQ',
  });
  assert.equal(winSteps.length, 1);
  assert.ok('steer' in winSteps[0] && winSteps[0].steer.mode === 'win');

  const loseSteps = solveTopDownSteerLose({
    label: 'test lose',
    grid,
    tileSize: 64,
    speed: 220,
    hazardChars: 'AQ',
  });
  assert.equal(loseSteps.length, 1);
  assert.ok('steer' in loseSteps[0] && loseSteps[0].steer.mode === 'lose');

  // Controller unit behavior:
  // 1) Fire action1 & steer toward nearby enemy when armed and blocked/chased.
  const winSpec = 'steer' in winSteps[0] ? winSteps[0].steer : null;
  assert.ok(winSpec);
  const ctrl = createTopDownSteerController(winSpec!);
  const d1 = ctrl.step(100, 16, {
    player: { x: 96, y: 96, vx: 0, vy: 0 },
    enemies: [{ x: 200, y: 96, vx: 0, vy: 0, tex: 'alien-crawler' }],
    projectiles: [],
    objectives: [
      { tex: 'N', x: 480, y: 96, activated: false },
      { tex: 'P', x: 608, y: 96, activated: false },
    ],
    justDamaged: false,
  });
  assert.ok(d1.actions.has('action1'), 'controller should fire action1 when facing enemy in aggro range');

  // 2) Projectile evasion: incoming projectile along X triggers perpendicular Y dodge.
  const dEvade = ctrl.step(200, 16, {
    player: { x: 200, y: 96, vx: 0, vy: 0 },
    enemies: [],
    projectiles: [{ x: 280, y: 96, vx: -280, vy: 0, tex: 'acid-blob' }],
    objectives: [{ tex: 'N', x: 480, y: 96, activated: false }],
    justDamaged: false,
  });
  assert.ok(dEvade.actions.has('up') || dEvade.actions.has('down'), 'incoming X projectile should trigger perpendicular Y evasion');

  // 3) Knockback recovery: justDamaged does not drop objective or crash; continues steering toward goal.
  const dKb = ctrl.step(260, 16, {
    player: { x: 80, y: 96, vx: -180, vy: 0 },
    enemies: [],
    projectiles: [],
    objectives: [{ tex: 'N', x: 480, y: 96, activated: false }],
    justDamaged: true,
  });
  assert.ok(dKb.actions.has('right') || dKb.actions.has('left') || dKb.actions.has('up') || dKb.actions.has('down'));

  // 4) Lose mode: steers directly toward enemy tile without evading or firing.
  const loseSpec = 'steer' in loseSteps[0] ? loseSteps[0].steer : null;
  assert.ok(loseSpec);
  const loseCtrl = createTopDownSteerController(loseSpec!);
  const dLose = loseCtrl.step(100, 16, {
    player: { x: 96, y: 96, vx: 0, vy: 0 },
    enemies: [{ x: 288, y: 96, vx: 0, vy: 0, tex: 'alien-crawler' }],
    projectiles: [{ x: 200, y: 96, vx: -200, vy: 0, tex: 'acid-blob' }],
    objectives: [],
    justDamaged: false,
  });
  assert.equal(dLose.actions.has('action1'), false, 'lose controller must never shoot enemies');
  assert.ok(dLose.targetLabel.startsWith('lose-'), `expected stable lose-* targetLabel, got ${dLose.targetLabel}`);
});

// ── Priority 4: Shallow demo rejection, alternates validation, runtime fixer guard ─

test('Priority 4: load-solutions rejects trivial/shallow demos (0s26) and validates alternates + active demos', () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'stage0-sol-'));
  try {
    // Trivial min: 1 (0s26 pattern) -> MUST fail.
    const trivialFile = join(tmpDir, 'trivial.ts');
    writeFileSync(
      trivialFile,
      `export const solutions = {};
export const demo = { stat: 'score', min: 1, steps: [{ at: 4100, action: 'action1', down: true }, { at: 4300, action: 'action1', down: false }] };
export const lose = { steps: [] };`,
    );
    const out1 = JSON.parse(execFileSync(TSX_BIN, [join(ROOT, 'scripts/load-solutions.ts'), trivialFile, '0'], { encoding: 'utf8' }));
    assert.equal(out1.ok, false);
    assert.ok(out1.problems.some((p: string) => /demo\.min/.test(p)), `expected demo.min rejection: ${out1.problems}`);

    // Short < 4000ms steps -> MUST fail.
    const shortFile = join(tmpDir, 'short.ts');
    writeFileSync(
      shortFile,
      `export const solutions = {};
export const demo = { stat: 'score', min: 20, steps: [{ at: 100, action: 'action1', down: true }, { at: 300, action: 'action1', down: false }] };
export const lose = { steps: [] };`,
    );
    const out2 = JSON.parse(execFileSync(TSX_BIN, [join(ROOT, 'scripts/load-solutions.ts'), shortFile, '0'], { encoding: 'utf8' }));
    assert.equal(out2.ok, false);
    assert.ok(out2.problems.some((p: string) => /4000 ms/.test(p)), `expected 4000ms span rejection: ${out2.problems}`);

    // Valid endless demo + story alternates -> MUST pass.
    const goodFile = join(tmpDir, 'good.ts');
    writeFileSync(
      goodFile,
      `export const solutions = {};
export const demo = { stat: 'score', min: 25, steps: [{ at: 3800, action: 'action1', down: true }, { at: 4200, action: 'action1', down: false }, { at: 5000, action: 'right', down: true }, { at: 5600, action: 'right', down: false }] };
export const lose = { steps: [] };
export const alternates = [{ label: 'cold ending', expect: 'lost', steps: [{ at: 500, choice: 'cold' }] }];`,
    );
    const out3 = JSON.parse(execFileSync(TSX_BIN, [join(ROOT, 'scripts/load-solutions.ts'), goodFile, '0'], { encoding: 'utf8' }));
    assert.equal(out3.ok, true, `expected valid demo/alternates to pass: ${JSON.stringify(out3.problems)}`);
    assert.equal(out3.alternatesCount, 1);
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Priority 4: runtimeFailureCount detects regressions accurately for fixer rollback guard', () => {
  const before = runtimeFailureCount({
    passed: false,
    smoke: { pass: true, avgFps: 60, p95Ms: 17, over25: 0, renderer: 'canvas', errors: [], failedChecks: [] },
    replay: {
      pass: false,
      levels: [
        { level: 1, completed: true, attempts: 1, reasons: ['level-complete'] },
        { level: 2, completed: false, attempts: 1, reasons: ['timeout'] },
      ],
      errors: [],
    },
    report: '',
    ms: 1000,
    shots: [],
  });
  const worse = runtimeFailureCount({
    passed: false,
    smoke: { pass: false, avgFps: 20, p95Ms: 60, over25: 10, renderer: 'canvas', errors: ['pageerror: crash'], failedChecks: ['fps'] },
    replay: {
      pass: false,
      levels: [
        { level: 1, completed: false, attempts: 1, reasons: ['crashed'] },
        { level: 2, completed: false, attempts: 1, reasons: ['not run'] },
      ],
      errors: ['pageerror: crash'],
    },
    report: '',
    ms: 1000,
    shots: [],
  });
  assert.ok(worse > before, `expected worse failure score (${worse}) > before (${before})`);
});

// ── Priority 5 & 6: Headless profile, partial stream token credit, checkpoint/summary ─

test('Priority 5 & 6: headless profile args, partial stream token credit on abort, and checkpoint/summary flushing', () => {
  assert.equal(resolvePlaytestProfile('ci'), 'headless');
  assert.equal(resolvePlaytestProfile('headless'), 'headless');
  assert.equal(resolvePlaytestProfile('normal'), 'normal');
  assert.ok(HEADLESS_SWIFTSHADER_ARGS.includes('--use-angle=swiftshader'));
  assert.ok(HEADLESS_SWIFTSHADER_ARGS.includes('--disable-accelerated-2d-canvas'));
  assert.ok(HEADLESS_SWIFTSHADER_ARGS.includes('--no-sandbox'));
  assert.ok(HEADLESS_SWIFTSHADER_ARGS.includes('--disable-dev-shm-usage'));

  // StreamUsageTracker collects usage across message_start + message_delta and credits aborted calls cleanly.
  const tmpRun = mkdtempSync(join(tmpdir(), 'stage0-run-'));
  try {
    const tracker = new StreamUsageTracker();
    tracker.observe({
      type: 'message_start',
      message: { usage: { input_tokens: 1500, output_tokens: 12, cache_creation_input_tokens: 200, cache_read_input_tokens: 8000 } },
    });
    tracker.observe({
      type: 'message_delta',
      usage: { output_tokens: 2450 },
    });
    assert.equal(tracker.hasAny(), true);
    assert.equal(tracker.usage.input_tokens, 1500);
    assert.equal(tracker.usage.output_tokens, 2450);

    const ctx = new RunContext('test-run', tmpRun, join(tmpRun, 'app'), ROOT, new Workspace(), {
      playtest: true,
      screens: false,
      keep: false,
      interactive: false,
      costCap: 0.0001, // tiny cap: ignoreCap: true must still record partial usage without throwing
    });
    const usd = ctx.addUsage('code-scenes', 'sonnet', tracker.usage, { ignoreCap: true });
    assert.ok(usd > 0, 'aborted partial usage should still calculate USD cost');
    assert.ok(ctx.total > 0);
    assert.equal(ctx.byStep['code-scenes'].output, 2450);

    // Checkpoint round-trip
    writeFileSync(
      join(tmpRun, 'checkpoint.json'),
      JSON.stringify({ id: 'test-run', step: 'code', status: 'cancelled', updatedAt: new Date().toISOString(), fixerRounds: { static: 1, runtime: 0 }, costUsd: ctx.total }),
    );
    const cp = loadCheckpoint(tmpRun);
    assert.equal(cp?.step, 'code');
    assert.equal(cp?.status, 'cancelled');
    assert.ok((cp?.costUsd ?? 0) > 0);

    // writeSummary produces valid md/json even with interrupted/running entries (clean up created summary files).
    const res = writeSummary({
      label: 'stage0-unit-check',
      reports: [{
        id: 'test-run',
        testId: 't1',
        prompt: 'p',
        status: 'cancelled',
        failedStep: 'code',
        failure: 'stopped on request',
        firstTry: false,
        fixerRounds: { static: 0, runtime: 0 },
        undoneRounds: [{ kind: 'runtime', round: 1, before: 2, after: 4 }],
        errorRulesSeen: {},
        lastErrors: [],
        lockedRestored: [],
        cost: { totalUsd: ctx.total, byStep: ctx.byStep },
        times: { t_startScreen: 1000, t_playable: null, total: 2000 },
        triage: null,
        plan: null,
        choices: [],
        playtest: null,
        looks: null,
        startedAt: new Date().toISOString(),
      }],
      extras: [],
      skipped: ['t2'],
      stopped: 'interrupted (SIGINT)',
      budget: 10,
      spent: ctx.total,
      wallMs: 2000,
      playtest: true,
      cases: [{ id: 't1', style: 'action' }, { id: 't2', style: 'grid' }],
    });
    assert.ok(existsSync(res.md) && existsSync(res.json));
    const mdText = readFileSync(res.md, 'utf8');
    assert.ok(mdText.includes('interrupted (SIGINT)'));
    rmSync(res.md, { force: true });
    rmSync(res.json, { force: true });
  } finally {
    rmSync(tmpRun, { recursive: true, force: true });
  }
});

test('Priority 4: static anti-gaming check flags contact-damage score awards in t1xe without false positives on examples', () => {
  const t1xeGameScene = join(ROOT, 'runs/20261201-094458-gen-t1xe/app/src/game/scenes/GameScene.ts');
  const src = readFileSync(t1xeGameScene, 'utf8');
  assert.match(src, /onDroneContactPlayer[\s\S]*this\.killDrone\(/, 't1xe fixture must contain the contact-damage killDrone pattern');

  // Copy t1xe app to temp dir and run check-game logic directly or verify AST check catches it:
  const sf = parseTs(t1xeGameScene);
  let sawContactScoreCall = false;
  const check = (n: ts.Node) => {
    if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === 'onDroneContactPlayer' && n.body) {
      const txt = n.body.getText(sf);
      if (txt.includes('takeDamage') && txt.includes('killDrone')) sawContactScoreCall = true;
    }
    ts.forEachChild(n, check);
  };
  check(sf);
  assert.equal(sawContactScoreCall, true);

  // Also test check-game CLI on a minimal cloned game root containing t1xe's GameScene pattern!
  const tmpApp = mkdtempSync(join(tmpdir(), 'stage0-t1xe-'));
  try {
    execFileSync(TSX_BIN, ['-e', `
      import { cpSync, mkdirSync } from 'node:fs';
      import { join } from 'node:path';
      mkdirSync(join(${JSON.stringify(tmpApp)}, 'src/game/scenes'), { recursive: true });
      mkdirSync(join(${JSON.stringify(tmpApp)}, 'src/game/data'), { recursive: true });
      mkdirSync(join(${JSON.stringify(tmpApp)}, 'src/game/art'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'scripts'))}, join(${JSON.stringify(tmpApp)}, 'scripts'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/game/core'))}, join(${JSON.stringify(tmpApp)}, 'src/game/core'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/app'))}, join(${JSON.stringify(tmpApp)}, 'src/app'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/components'))}, join(${JSON.stringify(tmpApp)}, 'src/components'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'tsconfig.json'))}, join(${JSON.stringify(tmpApp)}, 'tsconfig.json'));
      cpSync(${JSON.stringify(join(ROOT, 'foundation.lock.json'))}, join(${JSON.stringify(tmpApp)}, 'foundation.lock.json'));
    `]);
    symlinkSync(join(ROOT, 'node_modules'), join(tmpApp, 'node_modules'));
    writeFileSync(join(tmpApp, 'src/game/game.config.ts'), `import { defineGame } from '@/game/core/configSchema';
export const gameConfig = defineGame({ id: 't1xe-sim', title: 'T', tagline: 'T', style: 'action', orientation: 'landscape', pixelArt: false, physics: { engine: 'arcade', gravityY: 0 }, controls: { scheme: 'dpad+1', hint: 'a', touchHint: 'b' }, hud: [{ key: 'score', label: 'Score', format: 'number' }, { key: 'lives', label: 'Lives', format: 'hearts', max: 3 }], startScene: 'Game', levels: 1, theme: { background: '#000', primary: '#fff', accent: '#f00', text: '#fff', font: 'sans' }, features: { localLeaderboard: false, dailyChallenge: false }, addons: [] });`);
    writeFileSync(join(tmpApp, 'src/game/data/tuning.ts'), `export const TUNING = { score: 100 } as const;`);
    writeFileSync(join(tmpApp, 'src/game/data/solutions.ts'), `export const solutions = {}; export const demo = { stat: 'score', min: 100, steps: [{ at: 1000, action: 'action1', down: true }, { at: 4500, action: 'action1', down: false }] }; export const lose = { steps: [] };`);
    writeFileSync(join(tmpApp, 'src/game/scenes/BootScene.ts'), `import { BaseScene } from '@/game/core/BaseScene'; export class BootScene extends BaseScene { constructor(){ super('Boot'); } protected onCreate(){} }`);
    writeFileSync(join(tmpApp, 'src/game/scenes/index.ts'), `import { BootScene } from './BootScene'; import { GameScene } from './GameScene'; export const scenes = [BootScene, GameScene];`);
    writeFileSync(join(tmpApp, 'src/game/scenes/GameScene.ts'), `import { BaseScene } from '@/game/core/BaseScene';
import { TUNING } from '../data/tuning';
export class GameScene extends BaseScene {
  private score = 0; private lives = 3;
  constructor(){ super('Game'); }
  protected onCreate(){ this.stat('score', this.score); this.stat('lives', this.lives); }
  private killDrone() { this.score += TUNING.score; this.stat('score', this.score); }
  private onDroneContactPlayer() { this.lives--; this.killDrone(); if (this.lives <= 0) this.gameOver({ score: this.score, won: false, stats: {} }); }
}`);
    const out = spawnSync(TSX_BIN, [join(tmpApp, 'scripts/check-game.ts'), '--no-typecheck', '--json'], { cwd: tmpApp, encoding: 'utf8' });
    const parsed = JSON.parse(out.stdout || '{}') as { issues?: Array<{ rule: string; msg: string }> };
    assert.ok(parsed.issues?.some((i) => i.rule === 'R15' && /killDrone/.test(i.msg)), `expected R15 anti-gaming check on simulated t1xe, got stdout=${out.stdout} stderr=${out.stderr}`);
  } finally {
    rmSync(tmpApp, { recursive: true, force: true });
  }
});

// ── Priority 7A: prepareApp & parseTsc multi-line diagnostics ───────────────

test('Priority 7A: prepareApp omits generator tests and parseTsc preserves multi-line details', () => {
  const tmpApp = mkdtempSync(join(tmpdir(), 'stage0-prep-'));
  try {
    prepareApp(ROOT, tmpApp);
    assert.equal(existsSync(join(tmpApp, 'scripts/test-stage0.ts')), false, 'test-stage0.ts must not be copied into run app');
    assert.equal(existsSync(join(tmpApp, 'generator')), false, 'generator/ must not be copied into run app');
    assert.equal(existsSync(join(tmpApp, 'scripts/check-game.ts')), true, 'check-game.ts must remain in run app');
    assert.equal(existsSync(join(tmpApp, 'scripts/test-camera.ts')), true, 'test-camera.ts must remain in run app');
  } finally {
    rmSync(tmpApp, { recursive: true, force: true });
  }

  const parsed = parseTsc([
    "src/game/entities/Laser.ts(11,14): error TS2415: Class 'Laser' incorrectly extends base class 'Sprite'.",
    "  Property 'originX' is private in type 'Laser' but not in type 'Sprite'.",
    "src/game/scenes/GameScene.ts(42,3): error TS2304: Cannot find name 'foo'.",
  ].join('\n'));
  assert.equal(parsed.length, 2);
  assert.match(parsed[0].message, /Property 'originX' is private/);
  assert.match(hint(parsed[0]), /originX|base class/);

  // R15 must NOT false-positive when an enemy takes damage (cr.takeDamage()) before score += N in an attack handler.
  const tmpMelee = mkdtempSync(join(tmpdir(), 'stage0-melee-'));
  try {
    execFileSync(TSX_BIN, ['-e', `
      import { cpSync, mkdirSync } from 'node:fs';
      import { join } from 'node:path';
      mkdirSync(join(${JSON.stringify(tmpMelee)}, 'src/game/scenes'), { recursive: true });
      mkdirSync(join(${JSON.stringify(tmpMelee)}, 'src/game/data'), { recursive: true });
      mkdirSync(join(${JSON.stringify(tmpMelee)}, 'src/game/art'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'scripts'))}, join(${JSON.stringify(tmpMelee)}, 'scripts'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/game/core'))}, join(${JSON.stringify(tmpMelee)}, 'src/game/core'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/app'))}, join(${JSON.stringify(tmpMelee)}, 'src/app'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/components'))}, join(${JSON.stringify(tmpMelee)}, 'src/components'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'tsconfig.json'))}, join(${JSON.stringify(tmpMelee)}, 'tsconfig.json'));
      cpSync(${JSON.stringify(join(ROOT, 'foundation.lock.json'))}, join(${JSON.stringify(tmpMelee)}, 'foundation.lock.json'));
    `]);
    symlinkSync(join(ROOT, 'node_modules'), join(tmpMelee, 'node_modules'));
    writeFileSync(join(tmpMelee, 'src/game/game.config.ts'), `import { defineGame } from '@/game/core/configSchema';
export const gameConfig = defineGame({ id: 'melee-sim', title: 'M', tagline: 'M', style: 'action', orientation: 'landscape', pixelArt: false, physics: { engine: 'arcade', gravityY: 0 }, controls: { scheme: 'dpad+1', hint: 'a', touchHint: 'b' }, hud: [{ key: 'score', label: 'Score', format: 'number' }, { key: 'health', label: 'Health', format: 'hearts', max: 3 }], startScene: 'Game', levels: 1, theme: { background: '#000', primary: '#fff', accent: '#f00', text: '#fff', font: 'sans' }, features: { localLeaderboard: false, dailyChallenge: false }, addons: [] });`);
    writeFileSync(join(tmpMelee, 'src/game/data/tuning.ts'), `export const TUNING = { score: 100 } as const;`);
    writeFileSync(join(tmpMelee, 'src/game/data/solutions.ts'), `export const solutions = { 1: [{ at: 0, action: 'right', down: true }, { at: 4500, action: 'right', down: false }] }; export const lose = { steps: [{ at: 0, action: 'right', down: true }, { at: 4500, action: 'right', down: false }] };`);
    writeFileSync(join(tmpMelee, 'src/game/scenes/BootScene.ts'), `import { BaseScene } from '@/game/core/BaseScene'; export class BootScene extends BaseScene { constructor(){ super('Boot'); } protected onCreate(){} }`);
    writeFileSync(join(tmpMelee, 'src/game/scenes/index.ts'), `import { BootScene } from './BootScene'; import { GameScene } from './GameScene'; export const scenes = [BootScene, GameScene];`);
    writeFileSync(join(tmpMelee, 'src/game/scenes/GameScene.ts'), `import { BaseScene } from '@/game/core/BaseScene';
import { TUNING } from '../data/tuning';
export class GameScene extends BaseScene {
  private score = 0; private health = 3;
  private enemies = [{ takeDamage() {} }];
  private player = { takeDamage() { return true; } };
  constructor(){ super('Game'); }
  protected onCreate(){ this.stat('score', this.score); this.stat('health', this.health); }
  private doMeleeSwing() {
    for (const cr of this.enemies) {
      cr.takeDamage();
      this.score += TUNING.score;
      this.stat('score', this.score);
    }
  }
  private onEnemyContact() {
    if (this.player.takeDamage()) { this.health--; this.stat('health', this.health); }
    if (this.health <= 0) this.gameOver({ score: this.score, won: false, stats: {} });
  }
}`);
    const out = spawnSync(TSX_BIN, [join(tmpMelee, 'scripts/check-game.ts'), '--no-typecheck', '--json'], { cwd: tmpMelee, encoding: 'utf8' });
    const parsedOut = JSON.parse(out.stdout || '{}') as { issues?: Array<{ rule: string; msg: string }> };
    assert.equal(parsedOut.issues?.some((i) => i.rule === 'R15'), false, `enemy takeDamage() must not trigger R15: ${out.stdout}`);
  } finally {
    rmSync(tmpMelee, { recursive: true, force: true });
  }

  // inferTopDownObjectives handles crystal + pressure pad + gate + exit E + floater F cleanly.
  const infPadExit = inferTopDownObjectives(
    ['#######', '#S.C.P#', '#.F.G.#', '#....E#', '#######'],
    'Collect crystals, step on pressure pads to open gates, reach exit portal',
    'S player start  E exit portal  C crystal  P pressure pad  G gate  F floater enemy',
  );
  assert.deepEqual(infPadExit.objectiveChars, ['C', 'P', 'E']);
  assert.equal(infPadExit.hazardChars.includes('E'), false);
  assert.equal(infPadExit.hazardChars.includes('F'), true);

  const infCrystalPortal = inferTopDownObjectives(
    ['#####', '#S.C#', '#A.P#', '#####'],
    'Collect all crystals and reach the exit portal',
  );
  assert.deepEqual(infCrystalPortal.objectiveChars, ['C', 'P']);

  // Priority 7A: Sokoban validator catches crates < targets, corner deadlocks on ice, wall-rail deadlocks, and space-ragged rows.
  const mismatch = solveSokobanPlanGrid([
    '#######',
    '#S.C..#',
    '#.....#',
    '#T...T#',
    '#######',
  ]);
  assert.equal(mismatch.solvable, false);
  assert.match(mismatch.error ?? '', /counts must match|1 crate\(s\) but 2 target\(s\)/i);

  const iceCorner = solveSokobanPlanGrid([
    '#####',
    '#IC.#',
    '#S.T#',
    '#####',
  ]);
  assert.equal(iceCorner.solvable, false);
  assert.match(iceCorner.error ?? '', /corner \(deadlock\)|unsolvable/i);

  const wallRail = solveSokobanPlanGrid([
    '#######',
    '#S.C..#',
    '#.....#',
    '#...T.#',
    '#######',
  ]);
  assert.equal(wallRail.solvable, false);
  assert.match(wallRail.error ?? '', /horizontal '#' wall.*never be pushed off row 1/i);

  // Ragged row with stray space ("#CIIIII T#" length 10 vs 9) must be flagged rather than stretching other rows.
  const raggedPlan: GamePlan = {
    config: {
      id: 'ice-ragged-test',
      title: 'Ice Test',
      tagline: 'Slide crates',
      style: 'grid',
      orientation: 'portrait',
      pixelArt: false,
      physics: { engine: 'none' },
      controls: { scheme: 'swipe', hint: 'arrows', touchHint: 'swipe' },
      hud: [{ key: 'level', label: 'Level', format: 'number' }],
      startScene: 'Puzzle',
      levels: 1,
      theme: { background: '#0d1b2e', primary: '#6ecfff', accent: '#ffd166', text: '#ffffff', font: 'rounded' },
      features: { localLeaderboard: false, dailyChallenge: false },
      addons: [],
    },
    design: {
      coreLoop: 'Push crates onto targets across ice tiles.',
      entities: [{ name: 'Board', role: 'Rules', behaviour: 'move/undo/clone/key/solved' }],
      content: {
        levels: [{
          n: 1,
          name: 'Switchback',
          goal: 'Push crates onto targets.',
          layout: '9x9 grid',
          tileSize: 72,
          grid: [
            '#########',
            '#S..C...#',
            '#.......#',
            '#CIIIII T#',
            '#.....T.#',
            '#########',
          ],
        }],
        endless: '',
      },
      scoring: '1 point per level',
      difficulty: 'Easy',
      feel: [{ moment: 'slide', fx: 'squash', sound: 'tone' }],
      art: {
        style: 'Clean vector art',
        palette: ['#0d1b2e', '#6ecfff', '#ffd166', '#ffffff', '#1a3a5c'],
        light: 'Top-left',
        layers: ['Gradient backdrop'],
        sprites: [{ key: 'tiles', role: 'terrain', method: 'fromCanvas', w: 72, h: 72, frames: 1, description: 'Tile' }],
      },
    },
    scenes: [
      { key: 'Boot', file: 'scenes/BootScene.ts', role: 'Generate art' },
      { key: 'Puzzle', file: 'scenes/PuzzleScene.ts', role: 'Play puzzle' },
    ],
    files: [
      { path: 'scenes/index.ts', purpose: 'exports scenes', exports: ['scenes'] },
      { path: 'scenes/BootScene.ts', purpose: 'boot', exports: ['BootScene'] },
      { path: 'scenes/PuzzleScene.ts', purpose: 'puzzle', exports: ['PuzzleScene'] },
      { path: 'entities/Board.ts', purpose: 'rules', exports: ['Board'] },
      { path: 'data/levels.ts', purpose: 'levels', exports: ['LEVELS'] },
      { path: 'data/tuning.ts', purpose: 'tuning', exports: ['TUNING'] },
      { path: 'data/solutions.ts', purpose: 'solutions', exports: ['solutions'] },
    ],
    choices: ['Swipe controls', 'Portrait mode', 'Undo allowed'],
    solutionsRequired: true,
  };
  const errRagged = validatePlan(raggedPlan, { supported: true, style: 'grid', clarity: 'clear', questions: [], addons: [] }, 'ice sokoban');
  assert.ok(errRagged && /length 10.*!= expected 9/i.test(errRagged), `expected ragged row length error, got: ${errRagged}`);
  assert.ok(errRagged && /stray space ' '/i.test(errRagged), `expected stray space error, got: ${errRagged}`);
});

// ── Priority 7B: R16 & plan char-grid scoping across all 5 styles ──────────

test('Priority 7B: non-char-grid games (platformer, match-3, wave shooter, story) skip char-grid R16 while Astro & Sokoban keep enforcing it', () => {
  // 1) rooftop-cat (platformer with gravityY > 0 and coordinate platforms in levels.ts) must pass R16 cleanly.
  const rooftopPlan = JSON.parse(readFileSync(join(ROOT, 'runs/20261203-112535-rooftop-cat-evp4/plan.json'), 'utf8')) as GamePlan;
  assert.equal(planNeedsCharGrid(rooftopPlan), false);
  const rooftopCoordLevels = `export const LEVELS = [{ platforms: [{ x: 80, y: 560, w: 280 }], fish: [], flag: { x: 200, y: 560 }, spawn: { x: 100, y: 560 }, worldW: 2400 }];`;
  assert.deepEqual(validatePlanAgainstLevels(rooftopPlan, rooftopCoordLevels), []);

  // 2) Match-3 (style: 'grid', controls: 'pointer') must not require char grids / 'S' spawn or trigger workspaceIsTileStep.
  const match3Plan: GamePlan = {
    ...rooftopPlan,
    config: {
      ...rooftopPlan.config,
      id: 'gem-match-test',
      style: 'grid',
      physics: { engine: 'none' },
      controls: { scheme: 'pointer', hint: 'Click swap', touchHint: 'Tap swap' },
      levels: 3,
    },
    design: {
      ...rooftopPlan.design,
      coreLoop: 'Swap adjacent gems in a match-3 board to clear 3+ gems before moves run out.',
      content: {
        levels: [
          { n: 1, name: 'L1', goal: 'Reach 1000 points in 20 moves.', layout: '8x8 gem board, 20 moves' },
          { n: 2, name: 'L2', goal: 'Reach 2000 points in 22 moves.', layout: '8x8 gem board, 22 moves' },
          { n: 3, name: 'L3', goal: 'Reach 3000 points in 25 moves.', layout: '8x8 gem board, 25 moves' },
        ],
        endless: '',
      },
      art: {
        ...rooftopPlan.design.art,
        layers: ['Lit gem backdrop'],
      },
    },
    files: [
      { path: 'scenes/index.ts', purpose: 'scenes', exports: ['scenes'] },
      { path: 'scenes/BootScene.ts', purpose: 'boot', exports: ['BootScene'] },
      { path: 'scenes/GameScene.ts', purpose: 'game', exports: ['GameScene'] },
      { path: 'entities/Board.ts', purpose: 'match-3 swap board', exports: ['Board'] },
      { path: 'data/levels.ts', purpose: 'levels', exports: ['LEVELS'] },
      { path: 'data/tuning.ts', purpose: 'tuning', exports: ['TUNING'] },
      { path: 'data/solutions.ts', purpose: 'solutions', exports: ['solutions'] },
    ],
  };
  assert.equal(isTileStepPlan(match3Plan), false);
  assert.equal(planNeedsCharGrid(match3Plan), false);
  assert.equal(validatePlan(match3Plan, { supported: true, style: 'grid', clarity: 'clear', questions: [], addons: [] }, 'match-3 gems'), null);
  assert.deepEqual(validatePlanAgainstLevels(match3Plan, 'export const LEVELS = [{ rows: 8, cols: 8, moves: 20, grid: [[0,1],[2,3]] }];'), []);
  assert.equal(extractGridsDetailed('export const LEVELS = [{ grid: [[0,1],[2,3]] }, { grid: [] }];').malformed.length, 0);
  assert.equal(
    workspaceIsTileStep((p) => (p === 'src/game/entities/Board.ts' ? 'export class Board { swap(r1:number,c1:number,r2:number,c2:number){} }' : p === 'src/game/data/tuning.ts' ? 'export const TUNING = { tweenMs: 120 };' : undefined)),
    false,
  );

  // 3) Open-arena space wave shooter (gravityY: 0, multi-wave) must not force char grids or top-down steer solver.
  const wavePlan: GamePlan = {
    ...rooftopPlan,
    config: {
      ...rooftopPlan.config,
      id: 'space-waves-test',
      style: 'action',
      physics: { engine: 'arcade', gravityY: 0 },
      controls: { scheme: 'dpad+1', hint: 'Move & shoot', touchHint: 'Move & fire' },
      levels: 3,
    },
    design: {
      ...rooftopPlan.design,
      coreLoop: 'Top-down space shooter fighting waves of enemies and a boss on wave 3.',
      content: {
        levels: [
          { n: 1, name: 'Wave 1', goal: 'Destroy 8 scouts.', layout: 'Open starfield arena, 8 scouts' },
          { n: 2, name: 'Wave 2', goal: 'Destroy 12 fighters.', layout: 'Open starfield arena, 12 fighters' },
          { n: 3, name: 'Wave 3', goal: 'Defeat the dreadnought boss.', layout: 'Open starfield arena, 1 boss' },
        ],
        endless: '',
      },
    },
  };
  assert.equal(isContinuousTopDownPlan(wavePlan), false);
  assert.equal(planNeedsCharGrid(wavePlan), false);
  assert.equal(validatePlan(wavePlan, { supported: true, style: 'action', clarity: 'clear', questions: [], addons: [] }, 'top-down space shooter'), null);
  assert.deepEqual(validatePlanAgainstLevels(wavePlan, 'export const LEVELS = [{ wave: 1, enemies: [] }, { wave: 2, enemies: [] }, { wave: 3, enemies: [] }];'), []);

  // 4) Astro Quest & Ice Sokoban plans STILL enforce char-grid R16 strictly.
  const astroPlan = JSON.parse(readFileSync(join(ROOT, 'runs/20261203-101825-gen-s7ed/plan.json'), 'utf8')) as GamePlan;
  assert.equal(isContinuousTopDownPlan(astroPlan), true);
  assert.equal(planNeedsCharGrid(astroPlan), true);
  assert.ok(validatePlanAgainstLevels(astroPlan, 'export const LEVELS = [];').some((i) => i.rule === 'R16'));

  const icePlan = JSON.parse(readFileSync(join(ROOT, 'runs/20261203-110839-ice-sokoban-r5rb/plan.json'), 'utf8')) as GamePlan;
  assert.equal(isTileStepPlan(icePlan), true);
  assert.equal(planNeedsCharGrid(icePlan), true);
  assert.ok(validatePlanAgainstLevels(icePlan, 'export const LEVELS = [];').some((i) => i.rule === 'R16'));
});

test('Matter physics safety: PlanConfig rejects Arcade-scale gravityY and check-game catches R9/R18', () => {
  const baseCfg = {
    id: 'matter-check',
    title: 'Matter Check',
    tagline: 'Test',
    style: 'physics' as const,
    orientation: 'landscape' as const,
    pixelArt: false,
    controls: { scheme: 'pointer' as const, hint: 'Drag', touchHint: 'Drag' },
    hud: [{ key: 'score', label: 'Score', format: 'number' as const }],
    startScene: 'Play',
    levels: 1,
    theme: { background: '#112233', primary: '#ffffff', accent: '#ff0000', text: '#ffffff', font: 'rounded' as const },
    features: { localLeaderboard: false, dailyChallenge: false },
    addons: [],
  };
  assert.equal(PlanConfig.safeParse({ ...baseCfg, physics: { engine: 'matter', gravityY: 1400 } }).success, false);
  assert.equal(PlanConfig.safeParse({ ...baseCfg, physics: { engine: 'matter', gravityY: 1 } }).success, true);

  // Verify check-game catches both R9 (matter gravityY > 10) and R18 (born-static + setStatic(false))
  const tmp = mkdtempSync(join(tmpdir(), 'matter-check-'));
  try {
    execFileSync(TSX_BIN, ['-e', `
      import { cpSync, mkdirSync } from 'node:fs';
      import { join } from 'node:path';
      mkdirSync(join(${JSON.stringify(tmp)}, 'src/game/scenes'), { recursive: true });
      mkdirSync(join(${JSON.stringify(tmp)}, 'src/game/data'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'scripts'))}, join(${JSON.stringify(tmp)}, 'scripts'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/game/core'))}, join(${JSON.stringify(tmp)}, 'src/game/core'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/app'))}, join(${JSON.stringify(tmp)}, 'src/app'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'src/components'))}, join(${JSON.stringify(tmp)}, 'src/components'), { recursive: true });
      cpSync(${JSON.stringify(join(ROOT, 'tsconfig.json'))}, join(${JSON.stringify(tmp)}, 'tsconfig.json'));
      cpSync(${JSON.stringify(join(ROOT, 'foundation.lock.json'))}, join(${JSON.stringify(tmp)}, 'foundation.lock.json'));
    `]);
    symlinkSync(join(ROOT, 'node_modules'), join(tmp, 'node_modules'));
    writeFileSync(join(tmp, 'src/game/game.config.ts'), `import { defineGame } from '@/game/core/configSchema';
export const gameConfig = defineGame({ id: 'm-sim', title: 'M', tagline: 'M', style: 'physics', orientation: 'landscape', pixelArt: false, physics: { engine: 'matter', gravityY: 1400 }, controls: { scheme: 'pointer', hint: 'a', touchHint: 'b' }, hud: [{ key: 'score', label: 'Score', format: 'number' }], startScene: 'Play', levels: 1, theme: { background: '#000', primary: '#fff', accent: '#f00', text: '#fff', font: 'sans' }, features: { localLeaderboard: false, dailyChallenge: false }, addons: [] });`);
    writeFileSync(join(tmp, 'src/game/data/tuning.ts'), `export const TUNING = { gravity: 1 } as const;`);
    writeFileSync(join(tmp, 'src/game/data/solutions.ts'), `export const solutions = { 1: [{ at: 100, pointer: { x: 100, y: 100, kind: 'down' as const } }, { at: 140, pointer: { x: 100, y: 100, kind: 'up' as const } }] };`);
    writeFileSync(join(tmp, 'src/game/scenes/BootScene.ts'), `import { BaseScene } from '@/game/core/BaseScene';
export class BootScene extends BaseScene { constructor() { super('Boot'); } protected onCreate() {} }`);
    writeFileSync(join(tmp, 'src/game/scenes/PlayScene.ts'), `import { BaseScene } from '@/game/core/BaseScene';
import { TUNING } from '../data/tuning';
export class PlayScene extends BaseScene {
  constructor() { super('Play'); }
  protected onCreate() {
    void TUNING;
    const s = this.matter.add.image(100, 100, 'rock', undefined, { isStatic: true });
    s.setStatic(false);
    this.stat('score', 0);
    this.gameOver({ score: 0, won: true });
  }
}`);
    writeFileSync(join(tmp, 'src/game/scenes/index.ts'), `import { BootScene } from './BootScene';
import { PlayScene } from './PlayScene';
export const scenes = [BootScene, PlayScene];`);
    const r = spawnSync(join(ROOT, 'node_modules/.bin/tsx'), [join(tmp, 'scripts/check-game.ts'), '--no-typecheck', '--json'], { cwd: tmp, encoding: 'utf8' });
    const parsed = JSON.parse((r.stdout || '').trim()) as { issues: Array<{ rule: string; msg: string }> };
    assert.ok(parsed.issues.some((i) => i.rule === 'R9' && /gravityY/i.test(i.msg)), `expected R9 gravityY error, got ${JSON.stringify(parsed.issues)}`);
    assert.ok(parsed.issues.some((i) => i.rule === 'R18' && /isStatic/i.test(i.msg)), `expected R18 born-static error, got ${JSON.stringify(parsed.issues)}`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
});
