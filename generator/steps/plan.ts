/**
 * ② Game plan (Sonnet, one streamed call): the whole design + config + file list + "choices I made".
 * LangGraph port: node `plan_game` (like plan_features); its output is the locked spec for every later node.
 */
import { astarGrid, gridMarkers } from '../../src/game/core/solver';
import type { RunContext } from '../context';
import { exampleSummary } from '../examples';
import { isContinuousTopDownPlan, isTileStepPlan, planHasStructuredGrids } from '../level-geometry';
import { callStructured } from '../llm';
import { loadPrompt, rulesDoc } from '../prompt-loader';
import { GamePlan, type TriageResult } from '../schemas';
import { validatePlanSokobanBoards } from '../sokoban-solver';
import { isEditableGamePath } from '../workspace';

/** Compute the most common row length (tie-break: longer width) so one outlier row never stretches the whole map. */
function modeGridWidth(grid: string[]): number {
  const counts = new Map<number, number>();
  for (const r of grid) counts.set(r.length, (counts.get(r.length) ?? 0) + 1);
  let bestLen = grid[0]?.length ?? 0;
  let bestCount = -1;
  for (const [len, count] of counts) {
    if (count > bestCount || (count === bestCount && len > bestLen)) {
      bestLen = len;
      bestCount = count;
    }
  }
  return bestLen;
}

/**
 * Pad shorter grid rows up to the majority row width so minor right-border truncation still validates.
 * Never stretches all rows to match one accidentally wider row (e.g. a stray space inside a row).
 */
function normalizeGridRows(grid: string[]): string[] {
  const cols = modeGridWidth(grid);
  return grid.map((r) => {
    if (r.length >= cols) return r;
    const pad = cols - r.length;
    const ch = r.endsWith('#') ? '#' : '.';
    return r + ch.repeat(pad);
  });
}

export interface PlanInput {
  prompt: string;
  triage: TriageResult;
  answers: Record<string, string>;
  /** The user chose "build anyway" after triage said unsupported. */
  forced?: boolean;
}

export async function step(input: PlanInput, ctx: RunContext): Promise<GamePlan> {
  ctx.emit('nodeProgress', { step: 'plan', status: 'start' });
  const answers = Object.keys(input.answers).length
    ? input.triage.questions.map((q) => `- ${q.question} → ${input.answers[q.id]}`).join('\n')
    : '(no questions were asked)';
  const p = loadPrompt('plan', {
    prompt: input.prompt,
    triage: JSON.stringify({ style: input.triage.style, clarity: input.triage.clarity, addons: input.triage.addons }, null, 2),
    answers,
    example: exampleSummary(ctx.repoRoot, input.triage.style),
    override: input.forced
      ? `\nThe triage step judged this request not buildable as written (${input.triage.reason ?? 'no reason given'}) and offered: ${input.triage.offer ?? '—'}. The user chose to build it anyway. Build the closest single-player 2D game on this foundation that keeps as much of the request as possible, and list in choices what you changed and why.`
      : '',
  });
  let lastReport = 0;
  const plan = await callStructured(ctx, {
    step: 'plan',
    role: 'sonnet',
    system: [{ text: rulesDoc(ctx.repoRoot), cache: true }, { text: p.system }],
    user: p.user,
    tool: { name: 'submit_plan', description: 'Submit the complete game plan.', schema: GamePlan },
    maxTokens: 16000,
    onProgress: (chars) => {
      if (chars - lastReport >= 1500) { lastReport = chars; ctx.emit('nodeProgress', { step: 'plan', status: 'streaming', chars }); }
    },
    validate: (g) => validatePlan(g, input.triage, input.prompt),
    extraRetryOnNewProblem: true,
  });
  ctx.emit('nodeProgress', { step: 'plan', status: 'done', title: plan.config.title, files: plan.files.length, levels: plan.config.levels });
  return plan;
}

/** The request asks for pixel / retro art (the only case where pixel-art methods are allowed; rules §8b). */
export const PIXEL_REQUEST = /\b(pixel|pixels|pixel-?art|pixelated|retro|8-?bit|16-?bit|low-?res|chiptune|nes|snes|game ?boy)\b/i;

export function validatePlan(g: GamePlan, t: TriageResult, prompt = ''): string | null {
  // Add-ons are flags decided by triage; the plan copies them. Normalize instead of failing the run over a copy
  // (a plan once added leaderboard/cloudSave/accounts "per the user's competitive requirements" to a prompt that
  // asked only for a local top 5 and a daily challenge).
  g.config.addons = [...t.addons];
  const errs: string[] = [];
  const c = g.config;
  if (c.style !== t.style) errs.push(`config.style must be "${t.style}" (the triaged style).`);
  if (g.scenes[0]?.key !== 'Boot') errs.push('scenes[0] must be the Boot scene with key "Boot".');
  if (!g.scenes.some((s) => s.key === c.startScene) || c.startScene === 'Boot') errs.push(`config.startScene "${c.startScene}" must be the key of a gameplay scene in scenes[].`);
  if (c.style === 'physics' && c.physics.engine !== 'matter') errs.push('physics style uses physics.engine "matter".');
  const paths = g.files.map((f) => f.path);
  for (const p of paths) if (!isEditableGamePath(p)) errs.push(`files: "${p}" is not an editable path (scenes/, entities/, data/ or art/ + .ts).`);
  for (const req of ['scenes/index.ts', 'scenes/BootScene.ts', 'data/tuning.ts']) if (!paths.includes(req)) errs.push(`files must include ${req}.`);
  for (const s of g.scenes) if (!paths.includes(s.file)) errs.push(`scene ${s.key}: its file "${s.file}" is missing from files[].`);
  // Same rule as check:game R14: solutions are required for multi-level games; a single-level game decides
  // (a winnable story or puzzle: yes; an endless score chase: no).
  if (c.levels > 1 && !g.solutionsRequired) errs.push(`solutionsRequired must be true: config.levels is ${c.levels}.`);
  if (!paths.includes('data/solutions.ts')) errs.push('files must include data/solutions.ts (every game proves it works: level solutions, or demo + lose for an endless game).');
  if (c.levels > 1 && g.design.content.levels.length !== c.levels) errs.push(`config.levels is ${c.levels} but design.content.levels has ${g.design.content.levels.length} entries.`);
  const isCrateTargetPuzzle = c.style === 'grid' && (
    g.design.content.levels.some((l) => l.grid && /[Cc$*&]/.test(l.grid.join('')) && /[TtJ*&]/.test(l.grid.join('')))
    || (/\b(crate|box|block|sokoban)s?\b/i.test(g.design.coreLoop) && /\btargets?\b/i.test(g.design.coreLoop))
  );
  // Character/tile-map games need structured char grids in the plan (SSOT for levels.ts, solutions, R16).
  // Side-scrolling platformers, physics games, match-3/minesweeper/tactics boards, and open-arena wave shooters do not.
  const needsCharGrid =
    isCrateTargetPuzzle
    || isContinuousTopDownPlan(g)
    || isTileStepPlan(g);
  const hasAnyGrid = planHasStructuredGrids(g);
  if (needsCharGrid || hasAnyGrid) {
    for (const l of g.design.content.levels) {
      if (!l.grid?.length) {
        if (needsCharGrid) {
          errs.push(`level ${l.n}: tile-grid games must include design.content.levels[].grid (equal-length row strings with S and objectives) — prose layout alone is not enough`);
        }
        continue;
      }
      // Normalize short trailing rows (up to majority width), but leave wider outlier rows un-stretched so typos surface.
      if (l.grid.some((r) => r.length !== l.grid![0].length)) l.grid = normalizeGridRows(l.grid);
      const cols = modeGridWidth(l.grid);
      for (let ri = 0; ri < l.grid.length; ri++) {
        const r = l.grid[ri];
        if (r.length !== cols) {
          errs.push(`level ${l.n} row ${ri + 1}: length ${r.length} ("${r}") != expected ${cols} — match row width and remove any stray spaces`);
        }
      }
      const flat = l.grid.join('');
      if (flat.includes('.') && flat.includes(' ') && /T/.test(flat)) {
        errs.push(`level ${l.n}: grid contains stray space ' ' — use '.' for floor (or '#' for wall), never spaces`);
      }
      const expectsSpawn = needsCharGrid || flat.includes('S');
      if (expectsSpawn) {
        const sCount = (flat.match(/S/g) ?? []).length;
        if (sCount !== 1) errs.push(`level ${l.n}: grid must contain exactly one 'S' spawn (found ${sCount})`);
      }
      if (needsCharGrid && !l.tileSize) errs.push(`level ${l.n}: set tileSize (logical px) to match TUNING.world.tileSize`);
      // Walkability: every N/P/G/E/X/C/T must be path-connected from S (no walled-in rooms).
      // Rejecting unsolvable plan grids here avoids an R16 deadlock (code must match a plan nobody can beat).
      if (expectsSpawn) {
        const markers = gridMarkers(l.grid, 'SNPACGEXTHQ');
        const starts = markers['S'] ?? [];
        if (starts.length === 1) {
          for (const ch of ['N', 'P', 'G', 'E', 'X', 'C', 'T']) {
            for (const p of markers[ch] ?? []) {
              if (!astarGrid(l.grid, starts[0], p)) {
                errs.push(`level ${l.n}: '${ch}' at (${p.c},${p.r}) is not reachable from S on plan.grid — open a path (do not wall in objectives or collectibles)`);
              }
            }
          }
        }
      }
    }
    // Crate-on-target grid puzzles (Sokoban/ice-push): verify counts AND plan-time BFS solvability!
    if (isCrateTargetPuzzle) {
      const skipBfsLevels = new Set<number>();
      for (const l of g.design.content.levels) {
        if (!l.grid?.length) continue;
        const w = l.grid[0].length;
        if (l.grid.some((r) => r.length !== w)) { skipBfsLevels.add(l.n); continue; }
        const m = gridMarkers(l.grid, 'Cc$*&TtJ');
        const crates = (m['C']?.length ?? 0) + (m['c']?.length ?? 0) + (m['$']?.length ?? 0) + (m['*']?.length ?? 0) + (m['&']?.length ?? 0);
        const targets = (m['T']?.length ?? 0) + (m['t']?.length ?? 0) + (m['J']?.length ?? 0) + (m['*']?.length ?? 0) + (m['&']?.length ?? 0);
        if (crates < 1) { errs.push(`level ${l.n}: crate-target grid has no 'C' crate`); skipBfsLevels.add(l.n); }
        else if (targets < 1) { errs.push(`level ${l.n}: crate-target grid has no 'T' target — add ${crates} 'T' target(s)`); skipBfsLevels.add(l.n); }
        else if (targets < crates) { errs.push(`level ${l.n}: grid has ${crates} crate(s) ('C') but only ${targets} target(s) ('T') — need ${crates} targets`); skipBfsLevels.add(l.n); }
        else if (crates < targets) { errs.push(`level ${l.n}: grid has ${crates} crate(s) ('C') but ${targets} target(s) ('T') — counts must match (add ${targets - crates} crate(s) or remove extra targets)`); skipBfsLevels.add(l.n); }
      }
      const filteredPlan = skipBfsLevels.size
        ? { ...g, design: { ...g.design, content: { ...g.design.content, levels: g.design.content.levels.filter((l) => !skipBfsLevels.has(l.n)) } } }
        : g;
      errs.push(...validatePlanSokobanBoards(filteredPlan));
    }
    // Continuous top-down games with lives HUD need at least one hazard ('A'/'E'/'H'/'Q') on level 1's grid
    // so grid is the SSOT and deterministic lose proof (solveTopDownLose) can reach a threat.
    const hasLives = c.hud.some((h) => h.format === 'hearts' || /\b(lives?|hearts?|shields?|health|hp)\b/i.test(h.key + ' ' + h.label));
    const l1 = g.design.content.levels[0];
    if (hasLives && isContinuousTopDownPlan(g) && l1?.grid?.length) {
      const m1 = gridMarkers(l1.grid, 'SAEHQ');
      const hazards = (m1['A']?.length ?? 0) + (m1['E']?.length ?? 0) + (m1['H']?.length ?? 0) + (m1['Q']?.length ?? 0);
      if (hazards < 1) {
        errs.push(`level ${l1.n}: continuous top-down game with lives/hearts HUD must place at least one enemy/hazard marker ('A') directly in plan.grid (not only a side array) so deterministic lose proof can reach it`);
      }
    }
  }
  const keys = c.hud.map((h) => h.key);
  if (new Set(keys).size !== keys.length) errs.push('hud keys must be unique.');
  for (const h of c.hud) if ((h.format === 'hearts' || h.format === 'bar') && !h.max) errs.push(`hud "${h.key}" (${h.format}) needs max.`);
  // Art (rules §8b). Pixel art drawn blind as character grids came out as blobs (a BMX bike typed as 32×24 pixels):
  // vector art unless the request asks for pixel/retro art.
  if (!PIXEL_REQUEST.test(prompt)) {
    const pixelSprites = g.design.art.sprites.filter((sp) => sp.method === 'fromPixels' || sp.method === 'spritesheetFromPixels').map((sp) => sp.key);
    if (c.pixelArt) errs.push('config.pixelArt must be false: the request does not ask for pixel or retro art (rules §8b: shaded vector art by default).');
    if (c.theme.font === 'pixel') errs.push('theme.font "pixel" is only for pixel-art games: use "sans" or "rounded".');
    if (pixelSprites.length) errs.push(`art sprites ${pixelSprites.join(', ')} use pixel-art methods: draw them as shaded vector art with fromCanvas / spritesheetFromCanvas / fromSVG (the request does not ask for pixel art).`);
  }
  if ((c.style === 'action' || c.style === 'physics') && g.design.art.layers.length < 3) errs.push('design.art.layers needs at least 3 layers behind the playfield for a world game (sky, far, mid…; rules §8b).');
  // config.addons is not checked here: plan.step overwrites it with triage's list (add-ons are triage's decision).
  return errs.length ? `The plan has problems:\n${errs.map((e) => `- ${e}`).join('\n')}` : null;
}
