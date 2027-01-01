/**
 * Golden-file suite for ClassFeatureEffectGenerator (issue #394).
 *
 * Each test case is pinned to a specific expected output so regressions in the
 * pattern-matching logic surface immediately. The three scenarios from the
 * acceptance criteria are marked with their AC reference.
 *
 * Phases under test:
 *   Phase 1 — flat, unconditional (fixed numeric value)
 *   Phase 2 — level-scaling (formula string referencing classLevel variable)
 *   Phase 3 — conditional (EffectCondition carried on the Effect)
 */

import {
  ClassFeatureEffectGenerator,
  TARGET_MAP,
  AC_BONUS_TYPE_TO_TARGET,
} from '@/services/ClassFeatureEffectGenerator';
import { isPipelineTarget } from '@/services/ModifierPipelineService';
import { BonusType } from '@/types/base';
import type { ClassFeatureData } from '@/data/classes/types';

// ---- Helpers ----------------------------------------------------------------

function nimbleFeature(): ClassFeatureData {
  // Inlined from the Daring Champion archetype — avoids importing seeding data arrays
  // (CLAUDE.md prohibits non-seeding imports from src/data/).
  return {
    name: 'Nimble',
    level: 9,
    description:
      'At 9th level, the daring champion gains a +1 dodge bonus to AC while wearing light armor or no armor. This bonus increases by 1 for every 4 levels beyond 9th.',
    effects: [],
  };
}

function flatFeature(description: string, name = 'Test Feature'): ClassFeatureData {
  return { name, level: 1, description, effects: [] };
}

// ---- AC: Golden file — Nimble (Phase 2 + Phase 3) ---------------------------

describe('Nimble — dodge bonus to AC scaling as 1 + floor((cavalierLevel - 9) / 4)', () => {
  let effects: ReturnType<typeof ClassFeatureEffectGenerator.generateEffects>;

  beforeAll(() => {
    effects = ClassFeatureEffectGenerator.generateEffects(nimbleFeature(), 'Cavalier');
  });

  it('produces exactly one effect', () => {
    expect(effects).toHaveLength(1);
  });

  it('is a bonus effect', () => {
    expect(effects[0].type).toBe('bonus');
  });

  it('has DODGE bonus type', () => {
    expect(effects[0].bonusType).toBe(BonusType.DODGE);
  });

  it('targets ac.dodge', () => {
    expect(effects[0].target).toBe('ac.dodge');
  });

  it('formula resolves as 1 + floor((cavalierLevel - 9) / 4)', () => {
    expect(effects[0].value).toBe('1 + floor((cavalierLevel - 9) / 4)');
  });

  it('source is the feature name', () => {
    expect(effects[0].source).toBe('Nimble');
  });

  it('carries verificationStatus: needs_review', () => {
    expect(effects[0].verificationStatus).toBe('needs_review');
  });

  it('carries an armor_type condition (Phase 3)', () => {
    expect(effects[0].condition).toBeDefined();
    expect(effects[0].condition?.type).toBe('armor_type');
    expect(effects[0].condition?.params.maxArmor).toBe('light');
  });
});

// ---- AC: Golden file — flat, unconditional bonus (Phase 1) ------------------

describe('flat bonus — fixed numeric Effect with no formula and no condition', () => {
  const feature = flatFeature(
    'At 4th level, the fighter gains a +2 competence bonus on Perception checks.',
    'Tactical Awareness',
  );

  let effects: ReturnType<typeof ClassFeatureEffectGenerator.generateEffects>;

  beforeAll(() => {
    effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
  });

  it('produces exactly one effect', () => {
    expect(effects).toHaveLength(1);
  });

  it('is a bonus effect', () => {
    expect(effects[0].type).toBe('bonus');
  });

  it('has COMPETENCE bonus type', () => {
    expect(effects[0].bonusType).toBe(BonusType.COMPETENCE);
  });

  it('targets skill.perception', () => {
    expect(effects[0].target).toBe('skill.perception');
  });

  it('value is the fixed number 2', () => {
    expect(effects[0].value).toBe(2);
  });

  it('carries verificationStatus: needs_review', () => {
    expect(effects[0].verificationStatus).toBe('needs_review');
  });

  it('has no condition (unconditional)', () => {
    expect(effects[0].condition).toBeUndefined();
  });
});

// ---- AC: Golden file — no numeric bonus yields nothing ----------------------

describe('description with no numeric bonus yields empty array', () => {
  const feature = flatFeature(
    'At 5th level, a barbarian can no longer be flanked.',
    'Improved Uncanny Dodge',
  );

  it('returns an empty array', () => {
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Barbarian');
    expect(effects).toHaveLength(0);
  });
});

// ---- Phase 1: additional flat bonus cases -----------------------------------

describe('Phase 1 — additional flat bonus patterns', () => {
  it('extracts a morale bonus on Will saves', () => {
    const feature = flatFeature(
      'The character gains a +4 morale bonus on Will saves.',
      'Steadfast',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Barbarian');
    expect(effects).toHaveLength(1);
    expect(effects[0].bonusType).toBe(BonusType.MORALE);
    expect(effects[0].target).toBe('save.will');
    expect(effects[0].value).toBe(4);
    expect(effects[0].condition).toBeUndefined();
  });

  it('extracts an insight bonus on attack rolls', () => {
    const feature = flatFeature(
      'The warrior gains a +1 insight bonus on attack rolls.',
      'Prescience',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(1);
    expect(effects[0].bonusType).toBe(BonusType.INSIGHT);
    expect(effects[0].target).toBe('attack.all');
    expect(effects[0].value).toBe(1);
  });

  it('extracts an untyped bonus on saving throws', () => {
    const feature = flatFeature('The rogue gains a +2 bonus on saving throws.', 'Hardy');
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Rogue');
    expect(effects).toHaveLength(1);
    expect(effects[0].bonusType).toBe(BonusType.UNTYPED);
    expect(effects[0].target).toBe('save.all');
    expect(effects[0].value).toBe(2);
  });

  it('extracts a luck bonus on initiative', () => {
    const feature = flatFeature(
      'The swashbuckler gains a +2 luck bonus on initiative checks.',
      'Quick Reactions',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Swashbuckler');
    expect(effects).toHaveLength(1);
    expect(effects[0].bonusType).toBe(BonusType.LUCK);
    expect(effects[0].target).toBe('initiative');
  });

  it('extracts a deflection bonus to AC', () => {
    const feature = flatFeature('The paladin gains a +1 deflection bonus to AC.', 'Divine Shield');
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Paladin');
    expect(effects).toHaveLength(1);
    expect(effects[0].bonusType).toBe(BonusType.DEFLECTION);
    expect(effects[0].target).toBe('ac.deflection');
    expect(effects[0].value).toBe(1);
  });

  it('yields nothing for a purely qualitative ability', () => {
    const feature = flatFeature(
      'The wizard can prepare one additional spell per day.',
      'Arcane Reservoir',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Wizard');
    expect(effects).toHaveLength(0);
  });
});

// ---- Phase 2: level-scaling formula cases -----------------------------------

describe('Phase 2 — level-scaling formula', () => {
  it('builds the formula for a clean bonus that increases every four levels (word-number interval)', () => {
    const feature = flatFeature(
      'Starting at 2nd level, the fighter gains a +1 bonus on Will saves. This bonus increases by +1 for every four levels beyond 2nd.',
      'Bravery (clean)',
    );
    // "four" is normalised to "4" before pattern matching, so the formula is generated.
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(1);
    expect(effects[0].value).toBe('1 + floor((fighterLevel - 2) / 4)');
  });

  it('emits bonus with custom condition when the bonus has an unrecognised restriction ("against fear")', () => {
    // The original Bravery description has "against fear" — an unrecognised restriction.
    // The bonus is emitted with the restriction as a custom condition for human review.
    const feature = flatFeature(
      'Starting at 2nd level, a fighter gains a +1 bonus on Will saves against fear. This bonus increases by +1 for every four levels beyond 2nd.',
      'Bravery',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('save.will');
    expect(effects[0].value).toBe('1 + floor((fighterLevel - 2) / 4)');
    expect(effects[0].condition).toEqual({
      type: 'custom',
      params: { text: 'against fear' },
      description: 'against fear',
    });
  });

  it('builds the formula when the step is expressed as a digit', () => {
    const feature = flatFeature(
      'At 4th level, the rogue gains a +1 luck bonus on saving throws. This bonus increases by 1 for every 4 levels beyond 4th.',
      'Fortunate',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Rogue');
    expect(effects).toHaveLength(1);
    expect(effects[0].value).toBe('1 + floor((rogueLevel - 4) / 4)');
  });

  it('incorporates an increment greater than 1', () => {
    const feature = flatFeature(
      'At 1st level, the barbarian gains a +2 morale bonus on Fortitude saves. This bonus increases by 2 for every 3 levels beyond 1st.',
      'Resilient',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Barbarian');
    expect(effects).toHaveLength(1);
    expect(effects[0].value).toBe('2 + floor((barbarianLevel - 1) / 3) * 2');
  });

  it('uses the correct class variable for multi-word class names', () => {
    const feature = flatFeature(
      'At 3rd level, the holy vindicator gains a +1 sacred bonus on saving throws. This bonus increases by 1 for every 3 levels beyond 3rd.',
      'Sacred Grace',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Holy Vindicator');
    expect(effects).toHaveLength(1);
    expect(effects[0].value).toBe('1 + floor((holyVindicatorLevel - 3) / 3)');
  });
});

// ---- Phase 3: conditional cases ---------------------------------------------

describe('Phase 3 — conditional bonuses', () => {
  it('attaches an armor_type condition for "while wearing light armor or no armor"', () => {
    const feature = flatFeature(
      'At 1st level, the scout gains a +1 dodge bonus to AC while wearing light armor or no armor.',
      'Light Step',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Rogue');
    expect(effects).toHaveLength(1);
    expect(effects[0].condition).toEqual({
      type: 'armor_type',
      params: { maxArmor: 'light' },
      description: 'while wearing light armor or no armor',
    });
  });

  it('attaches an armor_type condition for "in light or no armor" with correct description', () => {
    const feature = flatFeature(
      'The warrior gains a +2 dodge bonus to AC in light or no armor.',
      'Nimble Defense',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('ac.dodge');
    expect(effects[0].condition).toBeDefined();
    expect(effects[0].condition?.type).toBe('armor_type');
    expect(effects[0].condition?.params.maxArmor).toBe('light');
    expect(effects[0].condition?.description).toBe('in light or no armor');
  });

  it('a level-scaling conditional has both formula and condition', () => {
    // Replicates Nimble structure: scaling + condition in the same feature
    const feature = flatFeature(
      'At 5th level, the duelist gains a +1 dodge bonus to AC while wearing light armor or no armor. This bonus increases by 1 for every 5 levels beyond 5th.',
      'Acrobatic Charge',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Duelist');
    expect(effects).toHaveLength(1);
    expect(typeof effects[0].value).toBe('string');
    expect(effects[0].value).toBe('1 + floor((duelistLevel - 5) / 5)');
    expect(effects[0].condition?.type).toBe('armor_type');
    expect(effects[0].condition?.params.maxArmor).toBe('light');
  });
});

// ---- Multi-bonus safety (issue #394 fix B) ----------------------------------

describe('multi-bonus features', () => {
  it('when two bonuses are present with an unattributed scaling clause, emits both at base values with scaling noted as custom condition', () => {
    // Attribution is unresolvable from prose alone; emit flat base values and attach
    // the scaling clause as a custom condition so reviewers see it immediately.
    const feature = flatFeature(
      'At 1st level, the fighter gains a +1 morale bonus on Will saves. ' +
        'This bonus increases by 1 for every 4 levels beyond 1st. ' +
        'The fighter also gains a +2 dodge bonus to AC.',
      'Dual Benefit',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(2);
    const willEffect = effects.find((e) => e.target === 'save.will');
    const acEffect = effects.find((e) => e.target === 'ac.dodge');
    expect(willEffect).toBeDefined();
    expect(acEffect).toBeDefined();
    expect(willEffect?.value).toBe(1);
    expect(acEffect?.value).toBe(2);
    expect(willEffect?.condition).toEqual({
      type: 'custom',
      params: { text: 'This bonus increases by 1 for every 4 levels beyond 1st' },
      description: 'This bonus increases by 1 for every 4 levels beyond 1st',
    });
    expect(acEffect?.condition).toEqual({
      type: 'custom',
      params: { text: 'This bonus increases by 1 for every 4 levels beyond 1st' },
      description: 'This bonus increases by 1 for every 4 levels beyond 1st',
    });
  });

  it('when two bonuses are present with no scaling clause, both are emitted flat and unconditional', () => {
    // Without a scaling clause there is nothing ambiguous to attribute; both bonuses
    // are emitted at their flat base values so the reviewer sees them immediately.
    const feature = flatFeature(
      'The fighter gains a +1 morale bonus on Will saves and a +2 dodge bonus to AC.',
      'Two Benefits',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(2);
    const willEffect = effects.find((e) => e.target === 'save.will');
    const acEffect = effects.find((e) => e.target === 'ac.dodge');
    expect(willEffect).toBeDefined();
    expect(acEffect).toBeDefined();
    expect(willEffect?.value).toBe(1);
    expect(acEffect?.value).toBe(2);
    expect(willEffect?.condition).toBeUndefined();
    expect(acEffect?.condition).toBeUndefined();
  });

  it('emits both bonuses in a multi-bonus feature; restricted bonus carries custom condition', () => {
    // "+1 on saves against fear" emits with a custom condition; "+2 dodge to AC" is unconditional.
    const feature = flatFeature(
      'The fighter gains a +1 morale bonus on Will saves against fear and a +2 dodge bonus to AC.',
      'Selective Benefit',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(2);
    const willEffect = effects.find((e) => e.target === 'save.will');
    const acEffect = effects.find((e) => e.target === 'ac.dodge');
    expect(willEffect).toBeDefined();
    expect(acEffect).toBeDefined();
    expect(willEffect?.condition).toEqual({
      type: 'custom',
      params: { text: 'against fear' },
      description: 'against fear',
    });
    expect(acEffect?.condition).toBeUndefined();
    expect(acEffect?.value).toBe(2);
  });

  it('attaches a condition to the bonus whose afterText names it, leaves the other flat (452.4)', () => {
    // "+1 dodge to AC" afterText begins with "and a" — no restriction attributed to it.
    // "+1 Reflex" afterText begins with "while wearing light armor or no armor" — parseable
    // armor_type condition; that condition is attributed to and emitted with that bonus.
    // Emitting both flat/unconditional was the pre-fix behaviour this test guards against.
    const feature = flatFeature(
      'At 3rd level, the duelist gains a +1 dodge bonus to AC and a +1 bonus on Reflex saves while wearing light armor or no armor.',
      'Dual Defense',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Duelist');
    expect(effects).toHaveLength(2);
    const acEffect = effects.find((e) => e.target === 'ac.dodge');
    const reflexEffect = effects.find((e) => e.target === 'save.reflex');
    expect(acEffect).toBeDefined();
    expect(reflexEffect).toBeDefined();
    expect(acEffect?.condition).toBeUndefined();
    expect(reflexEffect?.condition).toEqual({
      type: 'armor_type',
      params: { maxArmor: 'light' },
      description: 'while wearing light armor or no armor',
    });
  });

  it('emits attack bonus with custom condition for combined target "against" restriction (452.4)', () => {
    // attack.all is a pipeline target; damage rolls are not, so only the attack effect is emitted.
    // The restriction clause is preserved as a custom condition rather than dropping the bonus.
    const feature = flatFeature(
      'The paladin gains a +1 bonus on attack and damage rolls against evil outsiders.',
      'Smite Variant',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Paladin');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('attack.all');
    expect(effects[0].condition).toEqual({
      type: 'custom',
      params: { text: 'against evil outsiders' },
      description: 'against evil outsiders',
    });
  });
});

// ---- verificationStatus propagation -----------------------------------------

describe('verificationStatus: needs_review on all generated effects', () => {
  it('every generated Effect carries needs_review regardless of phase', () => {
    const features: Array<[ClassFeatureData, string]> = [
      [flatFeature('The fighter gains a +1 morale bonus on Will saves.', 'Steadfast'), 'Fighter'],
      [
        flatFeature(
          'At 1st level, the rogue gains a +1 luck bonus on saving throws. This bonus increases by 1 for every 2 levels beyond 1st.',
          'Lucky',
        ),
        'Rogue',
      ],
      [nimbleFeature(), 'Cavalier'],
    ];

    for (const [feature, className] of features) {
      const effects = ClassFeatureEffectGenerator.generateEffects(feature, className);
      for (const effect of effects) {
        expect(effect.verificationStatus).toBe('needs_review');
      }
    }
  });
});

// ---- Unrecognised restriction guard (issue #394 must-fix 452.2) -------------

describe('unrecognised restriction guard', () => {
  it('emits with custom condition for a single bonus followed by "against fear"', () => {
    const feature = flatFeature(
      'The fighter gains a +2 morale bonus on Will saves against fear.',
      'Bravery (restricted)',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Fighter');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('save.will');
    expect(effects[0].value).toBe(2);
    expect(effects[0].condition).toEqual({
      type: 'custom',
      params: { text: 'against fear' },
      description: 'against fear',
    });
  });

  it('emits with custom condition for a single bonus followed by "against enchantments"', () => {
    const feature = flatFeature(
      'The character gains a +4 bonus on saving throws against enchantments.',
      'Hardy Mind',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Rogue');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('save.all');
    expect(effects[0].value).toBe(4);
    expect(effects[0].condition).toEqual({
      type: 'custom',
      params: { text: 'against enchantments' },
      description: 'against enchantments',
    });
  });
});

// ---- Leading-restriction guard (issue #394 must-fix 452.5) -----------------

describe('leading-restriction guard (452.5)', () => {
  it('attaches an armor_type condition when the restriction clause precedes the bonus', () => {
    // "While wearing light armor or no armor" appears before the bonus target.
    // afterText is "." — the condition must be read from the start of the description.
    const feature = flatFeature(
      'While wearing light armor or no armor, the swashbuckler gains a +1 dodge bonus to AC.',
      'Swashbuckler AC',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Swashbuckler');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('ac.dodge');
    expect(effects[0].condition).toEqual({
      type: 'armor_type',
      params: { maxArmor: 'light' },
      description: 'while wearing light armor or no armor',
    });
  });

  it('emits with custom condition for "in dim light" (unrecognized mid-sentence restriction)', () => {
    // The restriction is unrecognized so the bonus is emitted with it as a custom condition.
    const feature = flatFeature(
      'The character gains a +2 bonus on Perception checks in dim light.',
      'Low-light Awareness',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Rogue');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('skill.perception');
    expect(effects[0].value).toBe(2);
    expect(effects[0].condition).toEqual({
      type: 'custom',
      params: { text: 'in dim light' },
      description: 'in dim light',
    });
  });

  it('emits with custom condition when a leading clause is an unparseable restriction', () => {
    // "When raging" is a leading restriction extractCondition cannot parse;
    // the bonus is emitted with it as a custom condition rather than dropped.
    const feature = flatFeature(
      'When raging, the barbarian gains a +2 bonus on Will saves.',
      'Rage Will',
    );
    const effects = ClassFeatureEffectGenerator.generateEffects(feature, 'Barbarian');
    expect(effects).toHaveLength(1);
    expect(effects[0].target).toBe('save.will');
    expect(effects[0].value).toBe(2);
    expect(effects[0].condition).toEqual({
      type: 'custom',
      params: { text: 'When raging' },
      description: 'When raging',
    });
  });
});

// ---- TARGET_MAP / pipeline synchronisation (issue #394 must-fix 452.3) -----

describe('TARGET_MAP and AC_BONUS_TYPE_TO_TARGET are in sync with the pipeline', () => {
  it('every TARGET_MAP value is applied by ModifierPipelineService', () => {
    for (const [phrase, target] of Object.entries(TARGET_MAP)) {
      expect(isPipelineTarget(target)).toBe(true);
    }
  });

  it('every AC_BONUS_TYPE_TO_TARGET value is applied by ModifierPipelineService', () => {
    for (const [bonusType, target] of Object.entries(AC_BONUS_TYPE_TO_TARGET)) {
      if (target) {
        expect(isPipelineTarget(target)).toBe(true);
      }
    }
  });
});
