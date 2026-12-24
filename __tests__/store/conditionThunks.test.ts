import { toggleCondition, restoreSessionConditions } from '@store/thunks/conditionThunks';
import { setActiveCharacter } from '@store/slices/charactersSlice';
import { setSessionConditions } from '@store/slices/combatSlice';
import { ModifierPipelineService } from '@/services/ModifierPipelineService';
import type { Character } from '@/types';
import type { RootState } from '@store/store';
import type { Condition } from '@/types/character';

jest.mock('@/services/ModifierPipelineService', () => ({
  ModifierPipelineService: {
    recalculate: jest.fn((char: Character) => ({ ...char, _recalculated: true })),
  },
}));

function makeCondition(name: string): Condition {
  return { name, description: '', effects: [] };
}

function makeCharacter(conditions: Condition[] = []): Character {
  return {
    conditions: { activeConditions: conditions },
    buffs: [],
    savedBuffs: [],
  } as unknown as Character;
}

function makeState(character: Character | null, sessionConditions: Condition[] = []): RootState {
  return {
    characters: { activeCharacter: character, characters: [], loading: false, error: null },
    combat: {
      currentHP: sessionConditions.length > 0 ? 30 : null,
      activeConditions: sessionConditions,
    },
  } as unknown as RootState;
}

function runThunk(
  thunk: (dispatch: jest.Mock, getState: () => RootState) => void,
  state: RootState,
) {
  const dispatch = jest.fn();
  thunk(dispatch, () => state);
  return { dispatch };
}

describe('toggleCondition thunk', () => {
  beforeEach(() => {
    (ModifierPipelineService.recalculate as jest.Mock).mockImplementation((char: Character) => ({
      ...char,
      _recalculated: true,
    }));
  });

  it('does nothing when no active character', () => {
    const { dispatch } = runThunk(toggleCondition('Shaken'), makeState(null));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('adds a condition when it is not yet active', () => {
    const character = makeCharacter([]);
    const { dispatch } = runThunk(toggleCondition('Shaken'), makeState(character));
    expect(dispatch).toHaveBeenCalledWith(setActiveCharacter(expect.anything()));
    const dispatched = dispatch.mock.calls[0][0];
    const updatedChar = dispatched.payload as Character;
    expect(updatedChar.conditions.activeConditions.some((c) => c.name === 'Shaken')).toBe(true);
  });

  it('removes a condition when it is already active', () => {
    const character = makeCharacter([makeCondition('Shaken')]);
    const { dispatch } = runThunk(toggleCondition('Shaken'), makeState(character));
    const dispatched = dispatch.mock.calls[0][0];
    const updatedChar = dispatched.payload as Character;
    expect(updatedChar.conditions.activeConditions.some((c) => c.name === 'Shaken')).toBe(false);
  });

  it('calls ModifierPipelineService.recalculate after toggling', () => {
    const character = makeCharacter([]);
    runThunk(toggleCondition('Fatigued'), makeState(character));
    expect(ModifierPipelineService.recalculate).toHaveBeenCalled();
  });

  it('preserves other conditions when toggling one off', () => {
    const character = makeCharacter([makeCondition('Shaken'), makeCondition('Fatigued')]);
    const { dispatch } = runThunk(toggleCondition('Shaken'), makeState(character));
    const dispatched = dispatch.mock.calls[0][0];
    const updatedChar = dispatched.payload as Character;
    expect(updatedChar.conditions.activeConditions.some((c) => c.name === 'Fatigued')).toBe(true);
    expect(updatedChar.conditions.activeConditions.some((c) => c.name === 'Shaken')).toBe(false);
  });

  it('does nothing for an unknown condition name', () => {
    const character = makeCharacter([]);
    const { dispatch } = runThunk(toggleCondition('NonExistentCondition'), makeState(character));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('adds condition effects to the character', () => {
    const character = makeCharacter([]);
    const { dispatch } = runThunk(toggleCondition('Shaken'), makeState(character));
    const dispatched = dispatch.mock.calls[0][0];
    const updatedChar = dispatched.payload as Character;
    const shaken = updatedChar.conditions.activeConditions.find((c) => c.name === 'Shaken');
    expect(shaken?.effects.length).toBeGreaterThan(0);
  });

  it('dispatches setSessionConditions with the updated conditions when adding', () => {
    const character = makeCharacter([]);
    const { dispatch } = runThunk(toggleCondition('Shaken'), makeState(character));
    const types = (dispatch.mock.calls as Array<[{ type: string }]>).map(([a]) => a.type);
    expect(types).toContain(setSessionConditions([]).type);
    const setConditionsCall = dispatch.mock.calls.find(
      ([a]: [{ type: string }]) => a.type === setSessionConditions([]).type,
    );
    const payload = setConditionsCall![0].payload as Condition[];
    expect(payload.some((c) => c.name === 'Shaken')).toBe(true);
  });

  it('dispatches setSessionConditions with empty array when removing', () => {
    const character = makeCharacter([makeCondition('Shaken')]);
    const { dispatch } = runThunk(toggleCondition('Shaken'), makeState(character));
    const setConditionsCall = dispatch.mock.calls.find(
      ([a]: [{ type: string }]) => a.type === setSessionConditions([]).type,
    );
    const payload = setConditionsCall![0].payload as Condition[];
    expect(payload).toHaveLength(0);
  });
});

describe('restoreSessionConditions thunk', () => {
  beforeEach(() => {
    (ModifierPipelineService.recalculate as jest.Mock).mockClear();
    (ModifierPipelineService.recalculate as jest.Mock).mockImplementation((char: Character) => ({
      ...char,
      _recalculated: true,
    }));
  });

  it('does nothing when no active session', () => {
    const character = makeCharacter([]);
    const { dispatch } = runThunk(restoreSessionConditions(), makeState(character, []));
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('clears character conditions when session is active with empty conditions', () => {
    const character = makeCharacter([makeCondition('Shaken')]);
    const state = {
      characters: { activeCharacter: character, characters: [], loading: false, error: null },
      combat: { currentHP: 30, activeConditions: [] },
    } as unknown as import('@store/store').RootState;
    const { dispatch } = runThunk(restoreSessionConditions(), state);
    expect(dispatch).toHaveBeenCalledTimes(1);
    const updatedChar = (dispatch.mock.calls[0][0] as { payload: Character }).payload;
    expect(updatedChar.conditions.activeConditions).toHaveLength(0);
  });

  it('does nothing when no active character', () => {
    const state = makeState(null, [makeCondition('Shaken')]);
    const { dispatch } = runThunk(restoreSessionConditions(), state);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('applies session conditions to the active character', () => {
    const character = makeCharacter([]);
    const sessionConditions = [makeCondition('Shaken')];
    const { dispatch } = runThunk(
      restoreSessionConditions(),
      makeState(character, sessionConditions),
    );
    expect(dispatch).toHaveBeenCalledTimes(1);
    const dispatched = dispatch.mock.calls[0][0];
    const updatedChar = dispatched.payload as Character;
    expect(updatedChar.conditions.activeConditions.some((c) => c.name === 'Shaken')).toBe(true);
  });

  it('calls recalculate when restoring conditions', () => {
    const character = makeCharacter([]);
    runThunk(restoreSessionConditions(), makeState(character, [makeCondition('Fatigued')]));
    expect(ModifierPipelineService.recalculate).toHaveBeenCalled();
  });
});
