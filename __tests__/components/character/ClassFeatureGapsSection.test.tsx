import React from 'react';
import { render, fireEvent, setHookStateAt, type RenderedNode } from '../../helpers/testUtils';
import {
  getUnmodelledFeaturesForLevel,
  ClassFeatureGapsSection,
} from '@/components/character/direct-entry/ClassFeatureGapsSection';
import type { ClassFeatureData } from '@/data/classes/types';
import type { ClassEntry } from '@/types/classes';
import { BonusType, BABProgression, SaveProgression } from '@/types/base';
import type { ManualFeatureBonus } from '@/types';

// ---- Mocks ----

const mockDispatch = jest.fn();
let mockBonuses: ManualFeatureBonus[] = [];

jest.mock('@/store/hooks', () => ({
  useAppDispatch: () => mockDispatch,
  useAppSelector: (selector: (s: unknown) => unknown) =>
    selector({
      characterEntry: {
        character: { manualFeatureBonuses: mockBonuses },
      },
    }),
}));

jest.mock('@/hooks/useTheme', () => ({
  useTheme: () => ({
    colors: {
      bg: { primary: '#111', secondary: '#222', tertiary: '#333' },
      border: { DEFAULT: '#ccc' },
      text: { primary: '#fff', secondary: '#aaa', tertiary: '#666' },
    },
    fantasy: { gold: '#FFD700', bronze: '#CD7F32', darkWood: '#5C3317' },
    isDark: true,
  }),
}));

jest.mock('@/components/ui/InlinePicker', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    InlinePicker: ({ label }: { label: string }) =>
      React.createElement(View, { testID: `picker-${label}` }),
  };
});

jest.mock('@/services/GameDataService', () => ({
  GameDataService: {
    getClassByName: jest.fn().mockResolvedValue(null),
  },
}));

// ---- Fixtures ----

const catalogFeatures: ClassFeatureData[] = [
  { name: 'Level 1 Feature', level: 1, description: '+1 to saves', effectsStatus: 'unmodelled' },
  { name: 'Narrative Only', level: 2, description: 'No bonuses', effectsStatus: 'none' },
  { name: 'Level 5 Feature', level: 5, description: '+2 AC', effectsStatus: 'unmodelled' },
  { name: 'Level 9 Feature', level: 9, description: '+3 attack', effectsStatus: 'unmodelled' },
  { name: 'Level 10 Feature', level: 10, description: '+4 saves', effectsStatus: 'unmodelled' },
];

const unmodelledFeatures: ClassFeatureData[] = [
  { name: 'Bravery', level: 2, description: '+1 Will save', effectsStatus: 'unmodelled' },
];

function makeEntry(overrides: Partial<ClassEntry> = {}): ClassEntry {
  return {
    name: 'Fighter',
    id: 'fighter-id',
    level: 5,
    hitDieSize: 10,
    hitDieResults: [],
    skillRanks: 2,
    classSkills: [],
    babProgression: BABProgression.Full,
    fortProgression: SaveProgression.Good,
    refProgression: SaveProgression.Poor,
    willProgression: SaveProgression.Poor,
    classFeatures: [],
    ...overrides,
  };
}

// ---- Helper: traverse a rendered tree looking for a node by accessibilityLabel ----

function findByLabel(node: RenderedNode, label: string): RenderedNode | null {
  if (node.props.accessibilityLabel === label) return node;
  for (const child of node.children) {
    if (typeof child === 'string') continue;
    const found = findByLabel(child, label);
    if (found) return found;
  }
  return null;
}

// ---- getUnmodelledFeaturesForLevel ----

describe('getUnmodelledFeaturesForLevel', () => {
  it('shows only level-1 features for a level-1 character', () => {
    const result = getUnmodelledFeaturesForLevel(catalogFeatures, 1);
    expect(result).toHaveLength(1);
    expect(result[0].name).toBe('Level 1 Feature');
  });

  it('shows all unmodelled features up to entry level for a levelled-up character', () => {
    // This is the fix for the levelled-up case: a character created at level 1 with only
    // level-1 features in its snapshot, raised to level 9, sees unmodelled catalog features
    // through level 9, not just level 1.
    const result = getUnmodelledFeaturesForLevel(catalogFeatures, 9);
    expect(result.map((f) => f.name)).toEqual([
      'Level 1 Feature',
      'Level 5 Feature',
      'Level 9 Feature',
    ]);
  });

  it('excludes features above the current entry level', () => {
    const result = getUnmodelledFeaturesForLevel(catalogFeatures, 9);
    expect(result.find((f) => f.name === 'Level 10 Feature')).toBeUndefined();
  });

  it('excludes none-status features even when below entry level', () => {
    const result = getUnmodelledFeaturesForLevel(catalogFeatures, 5);
    expect(result.find((f) => f.name === 'Narrative Only')).toBeUndefined();
  });

  it('returns empty array for a level-0 entry', () => {
    expect(getUnmodelledFeaturesForLevel(catalogFeatures, 0)).toHaveLength(0);
  });
});

// ---- ClassFeatureGapsSection component ----
// Slots: 0 = unmodelledFeatures, 1 = expanded (useEffect is no-op in test renderer)

describe('ClassFeatureGapsSection', () => {
  beforeEach(() => {
    mockDispatch.mockClear();
    mockBonuses = [];
  });

  it('renders null when there are no unmodelled features', () => {
    const entry = makeEntry();
    const { tree } = render(<ClassFeatureGapsSection entry={entry} />);
    // With empty features the component returns null; renderToTree returns a stub node
    expect(tree.type).toBe('ClassFeatureGapsSection');
    expect(tree.children).toHaveLength(0);
  });

  it('renders a section header when unmodelled features are present', () => {
    const entry = makeEntry();
    const { rerender } = render(<ClassFeatureGapsSection entry={entry} />);
    // Inject features (slot 0) before rerender
    setHookStateAt(0, unmodelledFeatures);
    const newTree = rerender();
    expect(newTree.children.length).toBeGreaterThan(0);
  });

  it('renders feature rows when section is expanded', () => {
    const entry = makeEntry();
    const { rerender } = render(<ClassFeatureGapsSection entry={entry} />);
    setHookStateAt(0, unmodelledFeatures);
    setHookStateAt(1, true);
    const newTree = rerender();
    const headerBtn = findByLabel(newTree, '1 unmodelled feature, tap to collapse');
    expect(headerBtn).not.toBeNull();
  });

  it('renders an expanded row when an existing bonus matches the feature', () => {
    mockBonuses = [
      {
        classEntryId: 'fighter-id',
        featureName: 'Bravery',
        featureLevel: 2,
        bonusType: BonusType.MORALE,
        target: 'save.will',
        value: 2,
      },
    ];
    const entry = makeEntry();
    const { rerender } = render(<ClassFeatureGapsSection entry={entry} />);
    setHookStateAt(0, unmodelledFeatures);
    setHookStateAt(1, true);
    const newTree = rerender();
    // Row starts expanded because existing is truthy (expanded = !!existing)
    const applyBtn = findByLabel(newTree, 'Apply bonus');
    expect(applyBtn).not.toBeNull();
  });

  it('dispatches setManualFeatureBonus when Apply is pressed with a valid value', () => {
    mockBonuses = [
      {
        classEntryId: 'fighter-id',
        featureName: 'Bravery',
        featureLevel: 2,
        bonusType: BonusType.MORALE,
        target: 'save.will',
        value: 2,
      },
    ];
    const entry = makeEntry();
    const { rerender } = render(<ClassFeatureGapsSection entry={entry} />);
    setHookStateAt(0, unmodelledFeatures);
    setHookStateAt(1, true);
    const newTree = rerender();
    const applyBtn = findByLabel(newTree, 'Apply bonus');
    expect(applyBtn).not.toBeNull();
    fireEvent.press(applyBtn!);
    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: expect.stringContaining('setManualFeatureBonus') }),
    );
  });

  it('dispatches clearManualFeatureBonus when Clear is pressed', () => {
    mockBonuses = [
      {
        classEntryId: 'fighter-id',
        featureName: 'Bravery',
        featureLevel: 2,
        bonusType: BonusType.MORALE,
        target: 'save.will',
        value: 2,
      },
    ];
    const entry = makeEntry();
    const { rerender } = render(<ClassFeatureGapsSection entry={entry} />);
    setHookStateAt(0, unmodelledFeatures);
    setHookStateAt(1, true);
    const newTree = rerender();
    const clearBtn = findByLabel(newTree, 'Clear bonus');
    expect(clearBtn).not.toBeNull();
    fireEvent.press(clearBtn!);
    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({ type: expect.stringContaining('clearManualFeatureBonus') }),
    );
  });

  it('uses entry.name as entryId for legacy entries without id', () => {
    // Legacy entries have no id; the component falls back to entry.name
    mockBonuses = [
      {
        classEntryId: 'Fighter', // keyed by name, not by id
        featureName: 'Bravery',
        featureLevel: 2,
        bonusType: BonusType.MORALE,
        target: 'save.will',
        value: 2,
      },
    ];
    const entry = makeEntry({ id: undefined });
    const { rerender } = render(<ClassFeatureGapsSection entry={entry} />);
    setHookStateAt(0, unmodelledFeatures);
    setHookStateAt(1, true);
    const newTree = rerender();
    // The bonus matched via name fallback, so the row starts expanded
    const applyBtn = findByLabel(newTree, 'Apply bonus');
    expect(applyBtn).not.toBeNull();
  });
});
