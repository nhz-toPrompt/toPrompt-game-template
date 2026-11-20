#!/usr/bin/env node
/**
 * pnpm dev:resilient [next dev args…]
 * Runs `next dev` and recovers automatically from the Turbopack persistent-cache panic:
 *   "FATAL: An unexpected Turbopack error occurred …" / "panicked at turbopack/crates/turbo-persistence/…"
 * On a panic: stop the dev server, delete .next/dev (cache + lock), start it again. At most 5 restarts per 10 min.
 * Plain Node (no tsx) so it can run in any sandbox. TP_DEV_CMD overrides the command (used by the self-test).
 */
import { spawn } from 'node:child_process';
import { rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PANIC = /An unexpected Turbopack error|panicked at .*turbo|turbo-persistence|Failed to write app endpoint/i;
const MAX_RESTARTS = 5;
const WINDOW_MS = 10 * 60 * 1000;
const args = process.argv.slice(2);
const cmd = process.env.TP_DEV_CMD ?? join(ROOT, 'node_modules', '.bin', 'next');
const cmdArgs = process.env.TP_DEV_CMD ? args : ['dev', ...args];

let child = null;
let restarting = false;
let stopping = false;
const restarts = [];
const log = (m) => process.stderr.write(`[dev-resilient] ${m}\n`);

function start() {
  restarting = false;
  child = spawn(cmd, cmdArgs, { cwd: ROOT, stdio: ['inherit', 'pipe', 'pipe'], detached: true, env: process.env });
  const scan = (stream, out) => stream.on('data', (buf) => {
    out.write(buf);
    if (!restarting && PANIC.test(buf.toString())) recover();
  });
  scan(child.stdout, process.stdout);
  scan(child.stderr, process.stderr);
  child.on('exit', (code, signal) => {
    if (stopping) return process.exit(code ?? 0);
    if (restarting) {
      try { rmSync(join(ROOT, '.next', 'dev'), { recursive: true, force: true }); } catch (e) { log(`could not delete .next/dev: ${e.message}`); }
      return start();
    }
    log(`next dev exited (${signal ?? code}).`);
    process.exit(code ?? 1);
  });
}

function recover() {
  const now = Date.now();
  while (restarts.length && now - restarts[0] > WINDOW_MS) restarts.shift();
  if (restarts.length >= MAX_RESTARTS) {
    log(`Turbopack panicked ${MAX_RESTARTS} times in 10 minutes — giving up. Try TP_TURBO_DEV_CACHE=0 or rm -rf .next.`);
    stopping = true;
    kill('SIGTERM');
    return;
  }
  restarts.push(now);
  restarting = true;
  log('Turbopack panic detected → stopping dev server, deleting .next/dev, restarting…');
  kill('SIGTERM');
  setTimeout(() => kill('SIGKILL'), 5000).unref();
}

function kill(sig) {
  try { if (child?.pid) process.kill(-child.pid, sig); } catch { /* gone */ }
}

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { stopping = true; kill(sig); });
start();
