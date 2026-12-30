import { getUnmodelledFeaturesForLevel } from '@/components/character/direct-entry/ClassFeatureGapsSection';
import type { ClassFeatureData } from '@/data/classes/types';

const catalogFeatures: ClassFeatureData[] = [
  { name: 'Level 1 Feature', level: 1, description: '+1 to saves', effectsStatus: 'unmodelled' },
  { name: 'Narrative Only', level: 2, description: 'No bonuses', effectsStatus: 'none' },
  { name: 'Level 5 Feature', level: 5, description: '+2 AC', effectsStatus: 'unmodelled' },
  { name: 'Level 9 Feature', level: 9, description: '+3 attack', effectsStatus: 'unmodelled' },
  { name: 'Level 10 Feature', level: 10, description: '+4 saves', effectsStatus: 'unmodelled' },
];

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
