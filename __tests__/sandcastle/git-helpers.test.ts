import { execSync } from 'node:child_process';
import { findOpenPR } from '../../.sandcastle/git-helpers';

jest.mock('node:child_process', () => ({
  execSync: jest.fn(),
}));

const mockExecSync = execSync as jest.MockedFunction<typeof execSync>;

describe('findOpenPR', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('returns true when an open PR exists for the issue branch', () => {
    mockExecSync.mockReturnValue(JSON.stringify([{ number: 416 }]));
    expect(findOpenPR(391)).toBe(true);
    expect(mockExecSync).toHaveBeenCalledWith(
      'gh pr list --state open --head sandcastle/issue-391 --json number',
      expect.objectContaining({ encoding: 'utf8' }),
    );
  });

  it('returns false when no open PR exists', () => {
    mockExecSync.mockReturnValue(JSON.stringify([]));
    expect(findOpenPR(999)).toBe(false);
  });

  it('returns false when gh CLI fails', () => {
    mockExecSync.mockImplementation(() => {
      throw new Error('gh: not found');
    });
    expect(findOpenPR(391)).toBe(false);
  });

  it('uses the correct branch name for any issue number', () => {
    mockExecSync.mockReturnValue(JSON.stringify([{ number: 418 }]));
    expect(findOpenPR(389)).toBe(true);
    expect(mockExecSync).toHaveBeenCalledWith(
      'gh pr list --state open --head sandcastle/issue-389 --json number',
      expect.objectContaining({ encoding: 'utf8' }),
    );
  });
});
