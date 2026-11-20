/**
 * pnpm lock:foundation — write the sha256 of every LOCKED file to foundation.lock.json.
 * Run whenever the foundation is changed on purpose. The toPrompt pipeline uses this file to restore
 * locked files after AI generation, and check-game fails if any locked file drifts.
 */
import { writeFileSync } from 'node:fs';
import { LOCK_FILE, lockedFiles, sha256, type FoundationLock } from './foundation';

const files: Record<string, string> = {};
for (const f of lockedFiles()) files[f] = sha256(f);
const lock: FoundationLock = { version: 1, files };
writeFileSync(LOCK_FILE, JSON.stringify(lock, null, 2) + '\n');
console.log(`✓ foundation.lock.json — ${Object.keys(files).length} locked files`);
