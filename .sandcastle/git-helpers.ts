import { execSync } from 'node:child_process';

/**
 * 'none'        — no open PR for this issue branch.
 * 'open'        — an open, non-conflicting PR exists (fetch + reset is safe).
 * 'conflicting' — the only open PR is CONFLICTING (re-queued by the conflict-watcher
 *                 for rebase resolution; fetch remote tip then rebase, but on failure
 *                 abort without resetting so PR commits are preserved).
 *
 * Throws if the gh CLI fails — callers must handle this and choose a safe default.
 */
export type OpenPRState = 'none' | 'open' | 'conflicting';

export function findOpenPR(issueNumber: number): OpenPRState {
  const out = execSync(
    `gh pr list --state open --head sandcastle/issue-${issueNumber} --json number,mergeable`,
    { encoding: 'utf8', stdio: 'pipe' },
  );
  const prs: Array<{ number: number; mergeable: string }> = JSON.parse(out);
  if (prs.length === 0) return 'none';
  if (prs.some((pr) => pr.mergeable !== 'CONFLICTING')) return 'open';
  return 'conflicting';
}
