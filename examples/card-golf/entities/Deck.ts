import type { Rng } from '@/game/core/rng';
import { SUITS, type Suit } from '../art/cards';

export interface Card { suit: Suit; rank: number; id: number }

/** A fresh 52-card deck shuffled with the scene's seeded rng (same deal for everyone in Daily mode). */
export function shuffledDeck(rng: Rng): Card[] {
  const deck: Card[] = [];
  let id = 0;
  for (const suit of SUITS) for (let rank = 1; rank <= 13; rank++) deck.push({ suit, rank, id: id++ });
  return rng.shuffle(deck);
}

/** Golf rule: one rank up or down (optionally wrapping K↔A). */
export function isAdjacent(a: number, b: number, wrap: boolean): boolean {
  const d = Math.abs(a - b);
  return d === 1 || (wrap && d === 12);
}
