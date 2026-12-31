import { BonusType, type Effect, type EffectCondition, type EffectTarget } from '@/types/base';
import type { ClassFeatureData } from '@/data/classes/types';
import { FormulaService } from './FormulaService';

// ---- Target mapping ----

// Map normalised description target phrases to EffectTarget strings.
// Keys must be lowercase and have trailing "checks"/"rolls"/"throws" stripped.
const TARGET_MAP: Readonly<Record<string, string>> = {
  // AC (resolved per bonus type in mapTarget)
  ac: 'ac',
  'armor class': 'ac',
  // Saves
  'will saves': 'save.will',
  'will saving throws': 'save.will',
  'fortitude saves': 'save.fortitude',
  'fortitude saving throws': 'save.fortitude',
  'reflex saves': 'save.reflex',
  'reflex saving throws': 'save.reflex',
  'saving throws': 'save.all',
  'all saving throws': 'save.all',
  // Attacks
  'attack rolls': 'attack.all',
  'melee attack rolls': 'attack.melee',
  'ranged attack rolls': 'attack.ranged',
  'thrown attack rolls': 'attack.thrown',
  // Damage
  'damage rolls': 'damage.all',
  'melee damage rolls': 'damage.melee',
  'ranged damage rolls': 'damage.ranged',
  // Combat stats
  initiative: 'initiative',
  'initiative checks': 'initiative',
  cmb: 'cmb',
  cmd: 'cmd',
  // Skills
  acrobatics: 'skill.acrobatics',
  appraise: 'skill.appraise',
  bluff: 'skill.bluff',
  climb: 'skill.climb',
  diplomacy: 'skill.diplomacy',
  'disable device': 'skill.disable_device',
  disguise: 'skill.disguise',
  'escape artist': 'skill.escape_artist',
  fly: 'skill.fly',
  'handle animal': 'skill.handle_animal',
  heal: 'skill.heal',
  intimidate: 'skill.intimidate',
  'knowledge (arcana)': 'skill.knowledge_arcana',
  'knowledge (dungeoneering)': 'skill.knowledge_dungeoneering',
  'knowledge (engineering)': 'skill.knowledge_engineering',
  'knowledge (geography)': 'skill.knowledge_geography',
  'knowledge (history)': 'skill.knowledge_history',
  'knowledge (local)': 'skill.knowledge_local',
  'knowledge (nature)': 'skill.knowledge_nature',
  'knowledge (nobility)': 'skill.knowledge_nobility',
  'knowledge (planes)': 'skill.knowledge_planes',
  'knowledge (religion)': 'skill.knowledge_religion',
  linguistics: 'skill.linguistics',
  perception: 'skill.perception',
  ride: 'skill.ride',
  'sense motive': 'skill.sense_motive',
  'sleight of hand': 'skill.sleight_of_hand',
  spellcraft: 'skill.spellcraft',
  stealth: 'skill.stealth',
  survival: 'skill.survival',
  swim: 'skill.swim',
  'use magic device': 'skill.use_magic_device',
  // Spells
  'spell save dcs': 'spell.save_dc',
  'caster level': 'spell.caster_level',
  'concentration checks': 'spell.concentration',
};

// When the target is "AC", bonus type determines the sub-component.
const AC_BONUS_TYPE_TO_TARGET: Readonly<Partial<Record<BonusType, EffectTarget>>> = {
  [BonusType.DODGE]: 'ac.dodge',
  [BonusType.DEFLECTION]: 'ac.deflection',
  [BonusType.NATURAL]: 'ac.natural',
  [BonusType.ARMOR]: 'ac.armor',
  [BonusType.SHIELD]: 'ac.shield',
  [BonusType.INSIGHT]: 'ac.insight',
  [BonusType.SACRED]: 'ac.sacred',
  [BonusType.PROFANE]: 'ac.profane',
};

// Map bonus-type keywords in descriptions to BonusType enum values.
const BONUS_TYPE_KEYWORDS: Readonly<Record<string, BonusType>> = {
  alchemical: BonusType.ALCHEMICAL,
  armor: BonusType.ARMOR,
  circumstance: BonusType.CIRCUMSTANCE,
  competence: BonusType.COMPETENCE,
  deflection: BonusType.DEFLECTION,
  dodge: BonusType.DODGE,
  enhancement: BonusType.ENHANCEMENT,
  inherent: BonusType.INHERENT,
  insight: BonusType.INSIGHT,
  luck: BonusType.LUCK,
  morale: BonusType.MORALE,
  natural: BonusType.NATURAL,
  profane: BonusType.PROFANE,
  racial: BonusType.RACIAL,
  resistance: BonusType.RESISTANCE,
  sacred: BonusType.SACRED,
  shield: BonusType.SHIELD,
  size: BonusType.SIZE,
  trait: BonusType.TRAIT,
};

// ---- Extracted bonus data ----

interface ExtractedBonus {
  baseValue: number;
  bonusType: BonusType;
  rawTarget: string;
}

interface LevelScaling {
  startLevel: number;
  increment: number;
  perLevels: number;
}

// ---- Generator ----

/**
 * Offline generator that derives Effect proposals from ClassFeature description prose.
 *
 * All generated effects carry verificationStatus: 'needs_review'. They apply to the
 * character sheet immediately through the existing modifier pipeline and are labelled
 * unverified in the breakdown until a human confirms them.
 *
 * Phase coverage (matches issue #394):
 *   Phase 1 — flat, unconditional bonuses (fixed numeric value, no formula, no condition)
 *   Phase 2 — level-scaling bonuses (value is a formula referencing classLevel)
 *   Phase 3 — conditional bonuses (effect carries an EffectCondition)
 */
export class ClassFeatureEffectGenerator {
  /**
   * Generate Effect proposals from a class feature description.
   *
   * Returns an empty array when no recognisable numeric bonus is found — it is
   * always preferable to return nothing than to return an incorrect proposal.
   *
   * @param feature   The class feature whose description is parsed.
   * @param className The owning class name (e.g. "Cavalier"); used to build
   *                  per-class level formula variables (e.g. "cavalierLevel").
   */
  static generateEffects(feature: ClassFeatureData, className: string): Effect[] {
    const description = feature.description;
    const classVar = `${FormulaService.toClassId(className)}Level`;

    const bonuses = this.extractBonuses(description);
    if (bonuses.length === 0) return [];

    // Only apply level-scaling when exactly one bonus is present. If multiple
    // bonuses are described, a single scaling clause ("this bonus increases…")
    // likely applies to only one of them, and we cannot determine which one
    // reliably from prose alone. Falling back to flat values for all bonuses in
    // multi-bonus features is safer — the needs_review flag ensures review.
    const scaling = bonuses.length === 1 ? this.extractLevelScaling(description) : null;
    const condition = this.extractCondition(description);

    const effects: Effect[] = [];

    for (const bonus of bonuses) {
      const target = this.mapTarget(bonus.rawTarget, bonus.bonusType);
      if (!target) continue;

      const value = scaling
        ? this.buildFormula(bonus.baseValue, scaling, classVar)
        : bonus.baseValue;

      const effect: Effect = {
        type: 'bonus',
        bonusType: bonus.bonusType,
        target,
        value,
        source: feature.name,
        verificationStatus: 'needs_review',
      };

      if (condition) {
        effect.condition = condition;
      }

      effects.push(effect);
    }

    return effects;
  }

  // ---- Bonus extraction ----

  /**
   * Find all "+N [bonusType] bonus to/on <target>" patterns in the description.
   * The bonus type keyword is optional — omitting it produces an UNTYPED bonus.
   * One optional intermediate word is allowed before "bonus" to handle phrases
   * like "natural armor bonus" where "natural" is the type and "armor" is prose.
   * The target string is cleaned of trailing condition phrases before returning.
   */
  private static extractBonuses(description: string): ExtractedBonus[] {
    // Group 1: numeric value
    // Group 2: optional bonus-type keyword (e.g. "dodge", "morale", "natural")
    // Group 3: target phrase (stops before condition prepositions, punctuation, or end)
    //
    // Stop words in the lookahead: while, when, against, if, during, made, in (prepositional
    // condition start), "and a" / "against a" (second-effect conjunctions), bare "and".
    const pattern =
      /\+(\d+)\s+(?:(\w+)(?:\s+\w+)?\s+)?bonus\s+(?:to|on)\s+([\w\s\(\)]+?)(?=\s+(?:while|when|against|if|during|made|\bin\b|and\s+a|against\s+a|\band\b)|[.,;]|$)/gi;

    const results: ExtractedBonus[] = [];
    let match: RegExpExecArray | null;

    while ((match = pattern.exec(description)) !== null) {
      const baseValue = parseInt(match[1], 10);

      // Group 2 may be undefined when no type keyword is present
      const typeWord = match[2]?.toLowerCase();
      const bonusType = typeWord
        ? (BONUS_TYPE_KEYWORDS[typeWord] ?? BonusType.UNTYPED)
        : BonusType.UNTYPED;

      const rawTarget = match[3].trim().toLowerCase();
      results.push({ baseValue, bonusType, rawTarget });
    }

    return results;
  }

  // ---- Target mapping ----

  private static mapTarget(rawTarget: string, bonusType: BonusType): EffectTarget | null {
    // AC: delegate to bonus-type-specific sub-component (check before map lookup)
    if (rawTarget === 'ac' || rawTarget === 'armor class') {
      return AC_BONUS_TYPE_TO_TARGET[bonusType] ?? 'ac';
    }

    // Try the raw target exactly as captured (the regex already strips condition phrases)
    const direct = TARGET_MAP[rawTarget];
    if (direct) return direct as EffectTarget;

    // Fallback: strip trailing "checks/rolls/throws" in case a few slipped through
    const stripped = rawTarget.replace(/\s+(checks?|rolls?|throws?)\s*$/i, '').trim();
    if (stripped !== rawTarget) {
      // Check stripped form + also check AC after stripping
      if (stripped === 'ac' || stripped === 'armor class') {
        return AC_BONUS_TYPE_TO_TARGET[bonusType] ?? 'ac';
      }
      const afterStrip = TARGET_MAP[stripped];
      if (afterStrip) return afterStrip as EffectTarget;
    }

    // Normalise singular "save" → "saves" and "throw" → "throws" and retry
    const normalised = rawTarget
      .replace(/\bsaving throw\b/, 'saving throws')
      .replace(/\bwill save\b/, 'will saves')
      .replace(/\bfortitude save\b/, 'fortitude saves')
      .replace(/\breflex save\b/, 'reflex saves');
    if (normalised !== rawTarget) {
      const afterNorm = TARGET_MAP[normalised];
      if (afterNorm) return afterNorm as EffectTarget;
    }

    return null;
  }

  // ---- Level-scaling detection ----

  /**
   * Detects patterns like:
   *   "increases by N for every K levels beyond Yth"
   *   "increases by N every K levels after Y"
   *   "increases by N at every K levels beyond Y"
   */
  private static extractLevelScaling(description: string): LevelScaling | null {
    const pattern =
      /increases?\s+by\s+(\d+)\s+(?:for\s+every|every|at\s+every)\s+(\d+)\s+levels?\s+(?:beyond|after|beyond\s+the)\s+(\d+)/i;
    const match = pattern.exec(description);
    if (!match) return null;

    return {
      increment: parseInt(match[1], 10),
      perLevels: parseInt(match[2], 10),
      startLevel: parseInt(match[3], 10),
    };
  }

  private static buildFormula(baseValue: number, scaling: LevelScaling, classVar: string): string {
    const { startLevel, increment, perLevels } = scaling;
    const floorExpr = `floor((${classVar} - ${startLevel}) / ${perLevels})`;
    if (increment === 1) {
      return `${baseValue} + ${floorExpr}`;
    }
    return `${baseValue} + ${floorExpr} * ${increment}`;
  }

  // ---- Condition extraction ----

  /**
   * Phase 3: derive an EffectCondition from common condition phrases in the description.
   * Returns null for Phase 1 / Phase 2 features that have no condition.
   */
  private static extractCondition(description: string): EffectCondition | null {
    // Armor-type conditions — test each phrase separately so the description field
    // in the returned EffectCondition reflects the actual text that was matched.
    const lightArmorMatch = description.match(
      /while\s+wearing\s+(?:light\s+armor\s+or\s+no\s+armor|no\s+armor\s+or\s+light\s+armor)|while\s+in\s+light\s+armor\s+or\s+unarmored/i,
    );
    if (lightArmorMatch) {
      return {
        type: 'armor_type',
        params: { maxArmor: 'light' },
        description: lightArmorMatch[0].toLowerCase(),
      };
    }

    const inLightArmorMatch = description.match(/in\s+light\s+or\s+no\s+armor/i);
    if (inLightArmorMatch) {
      return {
        type: 'armor_type',
        params: { maxArmor: 'light' },
        description: inLightArmorMatch[0].toLowerCase(),
      };
    }

    if (
      /while\s+wearing\s+medium\s+or\s+lighter\s+armor|in\s+(?:light|medium)\s+or\s+no\s+armor/i.test(
        description,
      )
    ) {
      return {
        type: 'armor_type',
        params: { maxArmor: 'medium' },
        description: 'while wearing medium or lighter armor',
      };
    }

    return null;
  }
}
