import { execSync } from 'node:child_process';

/**
 * Returns true if there is an open, non-conflicting GitHub PR whose head branch
 * is `sandcastle/issue-<issueNumber>`. Used by processIssue to decide whether
 * to start from the remote PR branch instead of rebasing onto the base branch
 * (which is `main` for direct issues, or a parent PR branch for downstream work).
 *
 * Returns false when no PR exists, or when the only open PR is CONFLICTING
 * (the conflict-watcher re-queued this issue for rebase resolution).
 *
 * Throws if the gh CLI fails — callers must handle this and choose a safe default.
 */
export function findOpenPR(issueNumber: number): boolean {
  const out = execSync(
    `gh pr list --state open --head sandcastle/issue-${issueNumber} --json number,mergeable`,
    { encoding: 'utf8', stdio: 'pipe' },
  );
  const prs: Array<{ number: number; mergeable: string }> = JSON.parse(out);
  // CONFLICTING PRs were re-queued by the conflict-watcher for rebase resolution.
  // Treat them as "no open PR" so the rebase path runs and resolves the conflict.
  return prs.some((pr) => pr.mergeable !== 'CONFLICTING');
}
