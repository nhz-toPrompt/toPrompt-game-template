import { ITEM_NAMES, type Branch, type Choice, type Effects, type Ending, type Flag, type StoryNode } from '../data/story';
import { TUNING } from '../data/tuning';

/** Everything the story remembers between locations (passed to the next scene as data). */
export interface StoryState { flags: Flag[]; courage: number; steps: number }

export const newState = (): StoryState => ({ flags: [], courage: 0, steps: 0 });

export const has = (s: StoryState, f: Flag) => s.flags.includes(f);
export const meets = (s: StoryState, req?: Flag[]) => !req || req.every((f) => has(s, f));

/** Apply effects; returns short feedback strings ("+1 Courage", "Got: Lamp oil"). */
export function apply(s: StoryState, e: Effects): string[] {
  const out: string[] = [];
  for (const f of e.set ?? []) {
    if (has(s, f)) continue;
    s.flags.push(f);
    if (ITEM_NAMES[f]) out.push(`Got: ${ITEM_NAMES[f]}`);
  }
  for (const f of e.unset ?? []) {
    if (!has(s, f)) continue;
    s.flags = s.flags.filter((x) => x !== f);
    if (ITEM_NAMES[f]) out.push(`Lost: ${ITEM_NAMES[f]}`);
  }
  if (e.courage) {
    const before = s.courage;
    s.courage = Math.min(TUNING.courageMax, s.courage + e.courage);
    if (s.courage > before) out.push(`+${s.courage - before} Courage`);
  }
  return out;
}

export const visibleChoices = (s: StoryState, n: StoryNode): Choice[] => (n.choices ?? []).filter((c) => meets(s, c.requires));
export const pickBranch = (s: StoryState, b: Branch[]) => b.find((x) => meets(s, x.requires))?.next;

export function itemsText(s: StoryState): string {
  const items = s.flags.map((f) => ITEM_NAMES[f]).filter(Boolean);
  return items.length ? items.join(' · ') : '—';
}

export function endingScore(s: StoryState, end: Ending): number {
  const S = TUNING.score;
  return S[end] + s.courage * S.perCourage + (has(s, 'helpedMaro') ? S.helpedMaro : 0) + (has(s, 'lensTip') ? S.lensTip : 0);
}
