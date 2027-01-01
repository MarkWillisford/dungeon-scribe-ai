import { BonusType, type Effect, type EffectCondition, type EffectTarget } from '@/types/base';
import type { ClassFeatureData } from '@/data/classes/types';
import { FormulaService } from './FormulaService';

// ---- Target mapping ----

// Map normalised description target phrases to EffectTarget strings.
// Keys must be lowercase and have trailing "checks"/"rolls"/"throws" stripped.
// INVARIANT: every value here must be handled by ModifierPipelineService (isPipelineTarget).
// Remove entries for targets the pipeline does not yet apply rather than emit silent no-ops.
export const TARGET_MAP: Readonly<Record<string, string>> = {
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
  // Attacks (melee, ranged, all — thrown has no pipeline handler yet)
  'attack rolls': 'attack.all',
  'melee attack rolls': 'attack.melee',
  'ranged attack rolls': 'attack.ranged',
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
};

// When the target is "AC", bonus type determines the sub-component.
// Only include types that ModifierPipelineService actually reads — insight/sacred/profane
// AC sub-slots have no pipeline handler yet and fall through to the general 'ac' (misc) bucket.
export const AC_BONUS_TYPE_TO_TARGET: Readonly<Partial<Record<BonusType, EffectTarget>>> = {
  [BonusType.DODGE]: 'ac.dodge',
  [BonusType.DEFLECTION]: 'ac.deflection',
  [BonusType.NATURAL]: 'ac.natural',
  [BonusType.ARMOR]: 'ac.armor',
  [BonusType.SHIELD]: 'ac.shield',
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
  afterText: string; // text immediately following the captured target (for restriction detection)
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

    // Multi-bonus + unattributed scaling: emit nothing. When multiple bonuses
    // appear in one description and a scaling clause is present, we cannot
    // determine which bonus it applies to from prose alone. Emitting flat values
    // for all bonuses would silently under-report at higher levels, which is
    // exactly the class of error needs_review is meant to prevent — so we return
    // nothing and leave attribution to the reviewer.
    if (bonuses.length > 1 && this.extractLevelScaling(description) !== null) {
      return [];
    }

    // Only apply level-scaling when exactly one bonus is present. If multiple
    // bonuses are described, a single scaling clause ("this bonus increases…")
    // likely applies to only one of them, and we cannot determine which one
    // reliably from prose alone. Falling back to flat values for all bonuses in
    // multi-bonus features is safer — the needs_review flag ensures review.
    const scaling = bonuses.length === 1 ? this.extractLevelScaling(description) : null;

    const effects: Effect[] = [];

    for (const bonus of bonuses) {
      const target = this.mapTarget(bonus.rawTarget, bonus.bonusType);
      if (!target) continue;

      // Drop bonuses whose restriction the condition extractor cannot parse.
      // Emitting an unconditional effect when the rule restricts it would make
      // the sheet wrong — return nothing instead (the no-bonus golden case).
      if (this.hasUnrecognizedRestriction(bonus.afterText, description)) continue;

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

      // Attribute the condition to this specific bonus by reading its afterText.
      // A restriction phrase at the start of afterText belongs to this bonus; a
      // restriction elsewhere in the description does not. This allows multi-bonus
      // descriptions to carry per-bonus conditions rather than losing them all.
      const bonusCondition = this.extractBonusCondition(bonus.afterText, description);
      if (bonusCondition) {
        effect.condition = bonusCondition;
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
    const results: ExtractedBonus[] = [];

    // Pre-pass: detect "+N [type] bonus to attack and damage rolls" combined targets.
    // The main regex stops at the bare "and" in "attack and damage", capturing only
    // "attack" (which mapTarget cannot resolve), dropping the bonus entirely. We
    // handle this form explicitly and track its start indices so the main pass skips it.
    const combinedPattern =
      /\+(\d+)\s+(?:(\w+)(?:\s+\w+)?\s+)?bonus\s+(?:to|on)\s+attack\s+and\s+damage\s+rolls?/gi;
    const combinedIndices = new Set<number>();
    let cm: RegExpExecArray | null;
    while ((cm = combinedPattern.exec(description)) !== null) {
      combinedIndices.add(cm.index);
      const baseValue = parseInt(cm[1], 10);
      const typeWord = cm[2]?.toLowerCase();
      const bonusType = typeWord
        ? (BONUS_TYPE_KEYWORDS[typeWord] ?? BonusType.UNTYPED)
        : BonusType.UNTYPED;
      // Capture afterText so restriction detection (hasUnrecognizedRestriction) works
      // for combined-target descriptions like "+1 bonus on attack and damage rolls
      // against evil outsiders". Without this, 'against evil outsiders' is invisible
      // to the per-bonus check and both effects emit unconditional.
      const combinedAfterText = description.slice(cm.index + cm[0].length).trimStart();
      results.push({
        baseValue,
        bonusType,
        rawTarget: 'attack rolls',
        afterText: combinedAfterText,
      });
      results.push({
        baseValue,
        bonusType,
        rawTarget: 'damage rolls',
        afterText: combinedAfterText,
      });
    }

    // Main pass: match all other "+N [type] bonus to/on <target>" patterns.
    // Group 1: numeric value
    // Group 2: optional bonus-type keyword (e.g. "dodge", "morale", "natural")
    // Group 3: target phrase (stops before condition prepositions, punctuation, or end)
    //
    // Stop words in the lookahead: while, when, against, if, during, made, in (prepositional
    // condition start), "and a" / "against a" (second-effect conjunctions), bare "and".
    const pattern =
      /\+(\d+)\s+(?:(\w+)(?:\s+\w+)?\s+)?bonus\s+(?:to|on)\s+([\w\s\(\)]+?)(?=\s+(?:while|when|against|if|during|made|\bin\b|and\s+a|against\s+a|\band\b)|[.,;]|$)/gi;

    let match: RegExpExecArray | null;

    while ((match = pattern.exec(description)) !== null) {
      if (combinedIndices.has(match.index)) continue;

      const baseValue = parseInt(match[1], 10);

      // Group 2 may be undefined when no type keyword is present
      const typeWord = match[2]?.toLowerCase();
      const bonusType = typeWord
        ? (BONUS_TYPE_KEYWORDS[typeWord] ?? BonusType.UNTYPED)
        : BonusType.UNTYPED;

      const rawTarget = match[3].trim().toLowerCase();
      // Capture the text that immediately follows the target capture (the stop
      // word and everything after it). Used by hasUnrecognizedRestriction to
      // detect restriction phrases the condition extractor cannot parse.
      const afterText = description.slice(match.index + match[0].length).trimStart();
      results.push({ baseValue, bonusType, rawTarget, afterText });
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

  // Map number words to digits so "every four levels" matches the numeric patterns.
  private static normalizeNumberWords(text: string): string {
    const words: Record<string, string> = {
      one: '1',
      two: '2',
      three: '3',
      four: '4',
      five: '5',
      six: '6',
      seven: '7',
      eight: '8',
      nine: '9',
      ten: '10',
      eleven: '11',
      twelve: '12',
    };
    return text.replace(
      /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/gi,
      (m) => words[m.toLowerCase()],
    );
  }

  /**
   * Detects patterns like:
   *   "increases by N for every K levels beyond Yth"
   *   "increases by N every K levels after Y"
   *   "increases by N at every K levels beyond Y"
   *   "increases by N at Yth level and every K levels thereafter"
   * Also handles:
   *   - Optional "+" prefix on the increment (e.g. "increases by +1")
   *   - Number words for the interval (e.g. "every four levels" → "every 4 levels")
   *   - Ordinal suffixes on the threshold (e.g. "9th", "2nd" — \d+ stops at the suffix)
   */
  private static extractLevelScaling(description: string): LevelScaling | null {
    const normalised = this.normalizeNumberWords(description);

    // Pattern A: "increases by [+]N [for] every K levels beyond/after Y[th]"
    const patternA =
      /increases?\s+by\s+\+?(\d+)\s+(?:for\s+every|every|at\s+every)\s+(\d+)\s+levels?\s+(?:beyond|after|beyond\s+the)\s+(\d+)/i;
    const matchA = patternA.exec(normalised);
    if (matchA) {
      return {
        increment: parseInt(matchA[1], 10),
        perLevels: parseInt(matchA[2], 10),
        startLevel: parseInt(matchA[3], 10),
      };
    }

    // Pattern B: "increases by [+]N at Y[th] level and every K levels thereafter"
    const patternB =
      /increases?\s+by\s+\+?(\d+)\s+at\s+(\d+)(?:st|nd|rd|th)?\s+level\s+and\s+every\s+(\d+)\s+levels?\s+thereafter/i;
    const matchB = patternB.exec(normalised);
    if (matchB) {
      return {
        increment: parseInt(matchB[1], 10),
        startLevel: parseInt(matchB[2], 10),
        perLevels: parseInt(matchB[3], 10),
      };
    }

    return null;
  }

  private static buildFormula(baseValue: number, scaling: LevelScaling, classVar: string): string {
    const { startLevel, increment, perLevels } = scaling;
    const floorExpr = `floor((${classVar} - ${startLevel}) / ${perLevels})`;
    if (increment === 1) {
      return `${baseValue} + ${floorExpr}`;
    }
    return `${baseValue} + ${floorExpr} * ${increment}`;
  }

  // ---- Restriction detection ----

  /**
   * Returns true when the text after a captured target indicates a restriction
   * that extractCondition cannot parse. In that case the bonus must be dropped
   * rather than emitted unconditionally — an incorrect unconditional effect is
   * worse than no effect (it silently inflates the character sheet).
   *
   * @param afterText  The text immediately following the captured target in the
   *                   description (the stop word and everything after it).
   * @param description The full feature description, passed to extractCondition
   *                   so that recognised conditions (armor-type phrases) are
   *                   correctly allowed through.
   */
  private static hasUnrecognizedRestriction(afterText: string, description: string): boolean {
    // "against X" always signals an unrecognized restriction (against fear, disease, etc.).
    // extractCondition has no handler for "against" phrases.
    if (/^against\b/i.test(afterText)) return true;
    // "in X" / "while / when / if / during" may signal a restriction. Only recognized
    // when extractCondition can parse the full description into an EffectCondition.
    if (/^(?:in|while|when|if|during)\b/i.test(afterText)) {
      return this.extractCondition(description) === null;
    }
    // Leading-clause restriction: the description itself begins with a condition keyword.
    // If extractCondition cannot parse it, the restriction is unrecognized and the bonus
    // must be dropped rather than emitted unconditionally.
    if (/^(?:while|when|if|during|in)\b/i.test(description)) {
      return this.extractCondition(description) === null;
    }
    return false;
  }

  /**
   * Returns the EffectCondition for a specific bonus, or null if the bonus has
   * no attributed condition. Called only after hasUnrecognizedRestriction has
   * confirmed the bonus should not be dropped.
   *
   * A condition is attributed to this bonus when its afterText begins with a
   * recognizable condition keyword (while / when / if / during). At that point
   * extractCondition is guaranteed to return non-null (hasUnrecognizedRestriction
   * already returned false, which means it succeeded).
   */
  private static extractBonusCondition(
    afterText: string,
    description: string,
  ): EffectCondition | null {
    if (/^(?:while|when|if|during|in)\b/i.test(afterText)) {
      return this.extractCondition(description);
    }
    // Leading-clause condition: the description begins with a recognizable condition
    // phrase that governs all bonuses it contains. hasUnrecognizedRestriction already
    // confirmed extractCondition returns non-null for this description.
    if (/^(?:while|when|if|during|in)\b/i.test(description)) {
      return this.extractCondition(description);
    }
    return null;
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
