/**
 * Dedicated e2e Next process on :3002 plus the FxTwitter mock.
 * Does not touch the owner's `pnpm dev` on :3001.
 *
 * Migrate/seed happens HERE, before Next is spawned. Do not wipe the
 * sqlite file from a Playwright globalSetup — that hook can run in
 * parallel with webServer and leaves Next holding an empty inode
 * (`SELECT 1` still passes, `activity` / `users` do not).
 */
import { spawn } from 'node:child_process'
import { rmSync } from 'node:fs'
import path from 'node:path'
import { E2E_FX_PORT, E2E_PORT } from './constants'
import { E2E_ROOT, e2eProcessEnv } from './env'
import { startFxMock } from './fx-mock'
import { prepareE2eDatabase } from './prepare-db'

// This process starts from freshly migrated synthetic data. Also discard its
// generated development cache: reusing a previous Turbopack session can keep
// sending stale entry-chunk restart messages, endlessly reloading every page.
// Only the isolated Playwright output is disposable; the owner's .next is not.
rmSync(path.join(E2E_ROOT, '.next-e2e', 'dev'), { recursive: true, force: true })
prepareE2eDatabase()

const fx = startFxMock(E2E_FX_PORT)
const env = e2eProcessEnv()
console.log(`[e2e] next DATABASE_PATH=${env.DATABASE_PATH} distDir=${env.NEXT_DIST_DIR}`)

// The fixture accepts test identities. Keep it on the development machine.
const next = spawn('pnpm', ['exec', 'next', 'dev', '-H', '127.0.0.1', '-p', String(E2E_PORT)], {
  cwd: E2E_ROOT,
  env,
  stdio: 'inherit',
})

function shutdown(code = 0) {
  fx.close()
  if (!next.killed) next.kill('SIGTERM')
  process.exit(code)
}

next.on('exit', (code) => {
  fx.close()
  process.exit(code ?? 1)
})

process.on('SIGINT', () => shutdown(0))
process.on('SIGTERM', () => shutdown(0))
