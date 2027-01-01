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

  it("returns 'open' when a non-conflicting open PR exists for the issue branch", () => {
    mockExecSync.mockReturnValue(JSON.stringify([{ number: 416, mergeable: 'MERGEABLE' }]));
    expect(findOpenPR(391)).toBe('open');
    expect(mockExecSync).toHaveBeenCalledWith(
      'gh pr list --state open --head sandcastle/issue-391 --json number,mergeable',
      expect.objectContaining({ encoding: 'utf8' }),
    );
  });

  it("returns 'none' when no open PR exists", () => {
    mockExecSync.mockReturnValue(JSON.stringify([]));
    expect(findOpenPR(999)).toBe('none');
  });

  it("returns 'conflicting' when PR exists but is CONFLICTING", () => {
    mockExecSync.mockReturnValue(JSON.stringify([{ number: 416, mergeable: 'CONFLICTING' }]));
    expect(findOpenPR(391)).toBe('conflicting');
  });

  it("returns 'open' when PR exists and is UNKNOWN (safe default preserves PR commits)", () => {
    mockExecSync.mockReturnValue(JSON.stringify([{ number: 416, mergeable: 'UNKNOWN' }]));
    expect(findOpenPR(391)).toBe('open');
  });

  it('throws when gh CLI fails', () => {
    mockExecSync.mockImplementation(() => {
      throw new Error('gh: not found');
    });
    expect(() => findOpenPR(391)).toThrow('gh: not found');
  });

  it('uses the correct branch name for any issue number', () => {
    mockExecSync.mockReturnValue(JSON.stringify([{ number: 418, mergeable: 'MERGEABLE' }]));
    expect(findOpenPR(389)).toBe('open');
    expect(mockExecSync).toHaveBeenCalledWith(
      'gh pr list --state open --head sandcastle/issue-389 --json number,mergeable',
      expect.objectContaining({ encoding: 'utf8' }),
    );
  });
});
