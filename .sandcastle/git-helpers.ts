import { execSync } from 'node:child_process';

/**
 * Returns true if there is an open GitHub PR whose head branch is
 * `sandcastle/issue-<issueNumber>`. Used by processIssue to decide
 * whether to start from the remote PR branch instead of rebasing the
 * local branch onto main.
 */
export function findOpenPR(issueNumber: number): boolean {
  try {
    const out = execSync(
      `gh pr list --state open --head sandcastle/issue-${issueNumber} --json number`,
      { encoding: 'utf8', stdio: 'pipe' },
    );
    const prs: Array<{ number: number }> = JSON.parse(out);
    return prs.length > 0;
  } catch {
    return false;
  }
}
