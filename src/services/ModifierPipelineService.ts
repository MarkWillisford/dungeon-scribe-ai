import type { Character } from '@/types';
import {
  BonusType,
  type Bonus,
  type Effect,
  type EffectCondition,
  type VerificationStatus,
} from '@/types/base';
import type { AbilityScores } from '@/types/abilities';
import { Size, SaveProgression } from '@/types/base';
import { FormulaService, type FormulaContext } from './FormulaService';
import { FeatRegistryService } from './FeatRegistryService';
import { FlawRegistryService } from './FlawRegistryService';
import { ResourcePoolService } from './ResourcePoolService';
import { HitDiceService } from './HitDiceService';
import { ConditionEvaluatorService } from './ConditionEvaluatorService';

// ---- Pipeline target registry ----

// Exhaustive set of targets the pipeline reads via this.get(stacked, target).
// ClassFeatureEffectGenerator uses this to gate TARGET_MAP so the two cannot drift.
// Skill targets are handled via the skill.${key} pattern (not enumerable here).
const PIPELINE_APPLIED_TARGETS = new Set([
  'save.fortitude',
  'save.reflex',
  'save.will',
  'save.all',
  'ac.armor',
  'ac.shield',
  'ac.natural',
  'ac.deflection',
  'ac.dodge',
  'ac',
  'initiative',
  'attack.melee',
  'attack.ranged',
  'attack.all',
  'cmb',
  'cmd',
  'hp',
  'hp.per_level',
  'speed.base',
]);

/** Returns true when target is consumed by ModifierPipelineService.recalculate(). */
export function isPipelineTarget(target: string): boolean {
  if (PIPELINE_APPLIED_TARGETS.has(target)) return true;
  if (target.startsWith('skill.')) return true;
  if (target.startsWith('ability.')) return true;
  return false;
}

// ---- Resolved Effect (after formula evaluation) ----

export interface ResolvedEffect {
  target: string;
  bonusType: BonusType;
  value: number;
  source: string;
  condition?: EffectCondition;
  verificationStatus?: VerificationStatus;
  conditional: boolean;
}

// ---- Stat Breakdown (for UI tooltips) ----

export interface StatBreakdown {
  base: number;
  bonuses: {
    type: BonusType;
    value: number;
    source: string;
    stacked: boolean;
    verificationStatus?: VerificationStatus;
    conditional: boolean;
  }[];
  total: number;
}

// ---- Stacked Result ----

interface StackedResult {
  total: number;
  contributions: ResolvedEffect[];
}

// ---- Size Modifier Tables ----

const SIZE_AC_ATTACK: Record<string, number> = {
  [Size.Fine]: 8,
  [Size.Diminutive]: 4,
  [Size.Tiny]: 2,
  [Size.Small]: 1,
  [Size.Medium]: 0,
  [Size.Large]: -1,
  [Size.Huge]: -2,
  [Size.Gargantuan]: -4,
  [Size.Colossal]: -8,
};

const SIZE_CMB_CMD: Record<string, number> = {
  [Size.Fine]: -8,
  [Size.Diminutive]: -4,
  [Size.Tiny]: -2,
  [Size.Small]: -1,
  [Size.Medium]: 0,
  [Size.Large]: 1,
  [Size.Huge]: 2,
  [Size.Gargantuan]: 4,
  [Size.Colossal]: 8,
};

export class ModifierPipelineService {
  /**
   * Recalculate ALL derived stats on a character.
   * Call this whenever anything changes.
   * Returns a new Character with all computed fields updated.
   * Pure function — no side effects.
   */
  static recalculate(character: Character): Character {
    const c = JSON.parse(JSON.stringify(character)) as Character;

    // JSON.stringify turns Dates into ISO strings and JSON.parse leaves them
    // that way, so every Date on the character came out of the clone as a
    // string. That is how saving crashed the character list: the summary
    // carried a string and CharacterCard called toLocaleDateString on it (#376).
    // Put the real Date instances back.
    c.lastUpdated = character.lastUpdated;
    c.createdAt = character.createdAt;

    // Phase 1: Collect all active effects from every source
    const allEffects = this.collectAllEffects(c);

    // Phase 2: Build formula context from base ability scores
    const context = this.buildBaseContext(c);

    // Phase 3: Resolve formulas to numbers
    const resolved = this.resolveEffects(allEffects, context, c);

    // Phase 4: Apply stacking rules per target
    const stacked = this.applyStackingRules(resolved);

    // Phase 5: Calculate final stats in dependency order
    this.applyAbilityScores(c, stacked);
    this.applySavingThrows(c, stacked);
    this.applyArmorClass(c, stacked);
    this.applyInitiative(c, stacked);
    this.applyAttackBonuses(c, stacked);
    this.applyCombatManeuvers(c, stacked);
    this.applyHitPoints(c, stacked);
    this.applySkills(c, stacked);
    this.applyMovement(c, stacked);

    // Phase 6: Compute resource pools (derived from class features, feats, equipment).
    // FCB resource pool contributions are not included here because computePools requires
    // a pre-loaded fcbEntries registry (Firestore data). Those contributions are applied
    // by callers that have already loaded the registry (e.g. FirebaseCharacterService).
    c.resources = ResourcePoolService.computePools(c);

    return c;
  }

  /**
   * Get a detailed breakdown of all bonuses contributing to a specific stat.
   */
  static getBreakdown(character: Character, target: string): StatBreakdown {
    const allEffects = this.collectAllEffects(character);
    const context = this.buildBaseContext(character);
    const resolved = this.resolveEffects(allEffects, context, character).filter(
      (e) => e.target === target,
    );

    // Group by bonus type and apply stacking
    const byType = new Map<BonusType, ResolvedEffect[]>();
    for (const e of resolved) {
      const list = byType.get(e.bonusType) ?? [];
      list.push(e);
      byType.set(e.bonusType, list);
    }

    const bonuses: StatBreakdown['bonuses'] = [];
    let total = 0;

    for (const [bonusType, effects] of byType) {
      if (bonusType === BonusType.DODGE || bonusType === BonusType.UNTYPED) {
        for (const e of effects) {
          total += e.value;
          bonuses.push({
            type: bonusType,
            value: e.value,
            source: e.source,
            stacked: true,
            verificationStatus: e.verificationStatus,
            conditional: e.conditional,
          });
        }
      } else {
        const best = effects.reduce((max, e) => (e.value > max.value ? e : max), effects[0]);
        total += best.value;
        for (const e of effects) {
          bonuses.push({
            type: bonusType,
            value: e.value,
            source: e.source,
            stacked: e === best,
            verificationStatus: e.verificationStatus,
            conditional: e.conditional,
          });
        }
      }
    }

    // For specific save targets, include the player's manual adjustment so that
    // getBreakdown().total matches the character's actual save total.
    const saveManualMiscMap: Record<string, () => number> = {
      'save.fortitude': () => character.combatStats.savingThrows.fortitude.manualMisc ?? 0,
      'save.reflex': () => character.combatStats.savingThrows.reflex.manualMisc ?? 0,
      'save.will': () => character.combatStats.savingThrows.will.manualMisc ?? 0,
    };
    const getManualMisc = saveManualMiscMap[target];
    if (getManualMisc) {
      const manualMisc = getManualMisc();
      if (manualMisc !== 0) {
        bonuses.push({
          type: BonusType.UNTYPED,
          value: manualMisc,
          source: 'Manual',
          stacked: true,
          conditional: false,
        });
        total += manualMisc;
      }
    }

    return { base: 0, bonuses, total };
  }

  // ============================================================
  // Phase 1: Effect Collection
  // ============================================================

  static collectAllEffects(character: Character): Effect[] {
    const effects: Effect[] = [];

    // 1. Racial traits
    // Tolerate a race with no traits array. recalculate() runs inside reducers,
    // where a throw discards the whole Immer draft — including the loading flag
    // that was being cleared — and leaves the UI stuck mid-operation (#356).
    for (const trait of character.info.race.traits ?? []) {
      for (const effect of trait.effects ?? []) {
        effects.push(effect);
      }
    }

    // 2. Class features
    for (const cls of character.classes.classes) {
      for (const feature of cls.classFeatures) {
        for (const effect of feature.effects) {
          effects.push({
            ...effect,
            source: feature.name,
            verificationStatus: effect.verificationStatus ?? feature.verificationStatus,
          });
        }
      }
    }

    // 3. Feats (only active toggle feats; passive and conditional always included)
    for (const charFeat of character.feats.feats) {
      const featDef = FeatRegistryService.getFeat(charFeat.featId);
      if (!featDef) continue;

      if (featDef.activationMode === 'toggle' && !charFeat.active) {
        continue;
      }

      for (const effect of featDef.effects) {
        // Substitute choice placeholders into target and source
        let target = effect.target;
        let source = effect.source;
        for (const [key, val] of Object.entries(charFeat.choices)) {
          target = target.replace(`{${key}}`, val) as typeof effect.target;
          source = source.replace(`{${key}}`, val);
        }

        // For toggle feats, check individual effect activation too
        if (effect.activation?.type === 'toggle' && !charFeat.active) {
          continue;
        }

        // Override activation.active with charFeat.active so the pipeline respects toggle state
        const activation = effect.activation
          ? { ...effect.activation, active: charFeat.active }
          : undefined;
        effects.push({
          ...effect,
          target,
          source,
          activation,
          verificationStatus: effect.verificationStatus ?? featDef.verificationStatus,
        });
      }
    }

    // 4. Equipment (equipped items)
    effects.push(...this.collectEquipmentEffects(character));

    // 5. Active buffs
    effects.push(...this.collectBuffEffects(character));

    // 6. Conditions
    for (const condition of character.conditions.activeConditions) {
      for (const effect of condition.effects) {
        effects.push(effect);
      }
    }

    // 6b. Flaws
    for (const charFlaw of character.flaws.flaws) {
      const flawDef = FlawRegistryService.getFlaw(charFlaw.flawId);
      if (!flawDef) continue;
      for (const effect of flawDef.effects) {
        effects.push(effect);
      }
    }

    // 7. Character traits — effects resolved via trait registry (future)
    // CharacterTrait stores traitId; effects will be looked up from TraitRegistryService

    // 8. Applied templates — ability score changes snapshotted at add-time
    const ABILITY_KEY: Record<string, string> = {
      STR: 'str',
      DEX: 'dex',
      CON: 'con',
      INT: 'int',
      WIS: 'wis',
      CHA: 'cha',
    };
    for (const tpl of character.appliedTemplates ?? []) {
      for (const change of tpl.abilityScoreChanges ?? []) {
        const ab = ABILITY_KEY[change.ability];
        if (!ab) continue;
        effects.push({
          type: 'bonus',
          bonusType: BonusType.UNTYPED,
          target: `ability.${ab}`,
          value: change.change,
          source: tpl.name,
        });
      }
    }

    // 9. User-entered typed bonuses (morale, sacred, insight, etc. added via ability score UI)
    for (const b of character.manualAbilityBonuses ?? []) {
      effects.push({
        type: 'bonus',
        bonusType: b.bonusType,
        target: `ability.${b.ability}`,
        value: b.value,
        source: b.source ?? 'Manual',
      });
    }

    // 10. Player-entered bonuses for unmodelled class features (ADR 0005)
    for (const b of character.manualFeatureBonuses ?? []) {
      if (b.featureLevel !== undefined) {
        const entry = character.classes.classes.find((c) => (c.id ?? c.name) === b.classEntryId);
        if (entry && entry.level < b.featureLevel) continue;
      }
      effects.push({
        type: 'bonus',
        bonusType: b.bonusType,
        target: b.target,
        value: b.value,
        source: b.featureName,
      });
    }

    return effects;
  }

  /**
   * Convert equipment into Effects for the pipeline.
   */
  private static collectEquipmentEffects(character: Character): Effect[] {
    const effects: Effect[] = [];

    // Equipped armor → AC bonus
    for (const armor of character.equipment.armor.filter((a) => a.equipped)) {
      const totalAc = armor.acBonus + armor.enhancement;
      if (totalAc > 0) {
        effects.push({
          type: 'bonus',
          bonusType: BonusType.ARMOR,
          target: 'ac.armor',
          value: totalAc,
          source: armor.name,
        });
      }
    }

    // Equipped shields → AC bonus
    for (const shield of character.equipment.shields.filter((s) => s.equipped)) {
      const totalAc = shield.acBonus + shield.enhancement;
      if (totalAc > 0) {
        effects.push({
          type: 'bonus',
          bonusType: BonusType.SHIELD,
          target: 'ac.shield',
          value: totalAc,
          source: shield.name,
        });
      }
    }

    // Equipped weapons with enhancement bonuses → attack bonus
    for (const weapon of character.equipment.weapons.filter((w) => w.equipped)) {
      if (weapon.enhancement > 0) {
        const target = weapon.isRanged ? 'attack.ranged' : 'attack.melee';
        effects.push({
          type: 'bonus',
          bonusType: BonusType.ENHANCEMENT,
          target,
          value: weapon.enhancement,
          source: weapon.name,
        });
      }
      if (weapon.masterwork && weapon.enhancement === 0) {
        const target = weapon.isRanged ? 'attack.ranged' : 'attack.melee';
        effects.push({
          type: 'bonus',
          bonusType: BonusType.ENHANCEMENT,
          target,
          value: 1,
          source: `${weapon.name} (masterwork)`,
        });
      }
    }

    // Magic items added via the direct-entry editor — effects snapshotted at pick time.
    for (const item of character.editorEquipment ?? []) {
      // Orbiting ioun stones have isOrbiting:true and slot:undefined — they are actively
      // worn and must flow through the pipeline. True slotless inventory items (wands,
      // containers, carried gear) have neither a slot nor isOrbiting and are excluded.
      if (!item.slot && !item.isOrbiting) continue;

      if (item.effects?.length) {
        for (const effect of item.effects) {
          effects.push({ ...effect, source: effect.source || item.name });
        }
      }

      // Feats granted by this equipped item
      for (const grant of item.grantedFeats ?? []) {
        const featDef = FeatRegistryService.getFeat(grant.featId);
        if (!featDef) continue;

        if (featDef.activationMode === 'toggle' && !grant.active) continue;

        const choices = grant.choices ?? {};

        for (const effect of featDef.effects) {
          let target = effect.target;
          for (const [key, val] of Object.entries(choices)) {
            target = target.replace(`{${key}}`, val) as typeof effect.target;
          }

          const activation = effect.activation
            ? { ...effect.activation, active: !!grant.active }
            : undefined;

          effects.push({
            ...effect,
            target,
            source: item.name,
            activation,
            verificationStatus: effect.verificationStatus ?? featDef.verificationStatus,
          });
        }
      }
    }

    return effects;
  }

  /**
   * Collect active buff effects directly into the pipeline.
   * Buffs now carry Effect[] natively — no conversion mapping needed.
   */
  private static collectBuffEffects(character: Character): Effect[] {
    const effects: Effect[] = [];
    for (const buff of character.buffs) {
      if (!buff.isActive) continue;
      for (const effect of buff.effects) {
        effects.push({ ...effect, source: effect.source || buff.name });
      }
    }
    return effects;
  }

  // ============================================================
  // Phase 2: Build Context
  // ============================================================

  private static buildBaseContext(character: Character): FormulaContext {
    return FormulaService.buildContext(character);
  }

  // ============================================================
  // Phase 3: Resolve Formulas
  // ============================================================

  private static resolveEffects(
    effects: Effect[],
    context: FormulaContext,
    character: Character,
  ): ResolvedEffect[] {
    const resolved: ResolvedEffect[] = [];

    for (const effect of effects) {
      // Skip inactive effects
      if (effect.activation && !effect.activation.active) continue;
      if (effect.duration && effect.duration.remaining <= 0 && effect.duration.type !== 'permanent')
        continue;

      // Skip effects whose condition is not satisfied for this character
      if (!ConditionEvaluatorService.evaluate(effect.condition, character)) continue;

      try {
        const value = FormulaService.resolveValue(effect.value, context);
        const conditional = effect.condition !== undefined && effect.condition.type !== 'always';
        resolved.push({
          target: effect.target,
          bonusType: (effect.bonusType as BonusType) ?? BonusType.UNTYPED,
          value,
          source: effect.source,
          condition: effect.condition,
          verificationStatus: effect.verificationStatus,
          conditional,
        });
      } catch {
        // Skip effects with invalid formulas rather than crashing
      }
    }

    return resolved;
  }

  // ============================================================
  // Phase 4: Stacking Rules
  // ============================================================

  private static applyStackingRules(effects: ResolvedEffect[]): Map<string, StackedResult> {
    const byTarget = new Map<string, ResolvedEffect[]>();
    for (const effect of effects) {
      const list = byTarget.get(effect.target) ?? [];
      list.push(effect);
      byTarget.set(effect.target, list);
    }

    const result = new Map<string, StackedResult>();

    for (const [target, targetEffects] of byTarget) {
      const byType = new Map<BonusType, ResolvedEffect[]>();
      for (const e of targetEffects) {
        const list = byType.get(e.bonusType) ?? [];
        list.push(e);
        byType.set(e.bonusType, list);
      }

      let total = 0;
      const contributions: ResolvedEffect[] = [];

      for (const [bonusType, typeEffects] of byType) {
        if (bonusType === BonusType.DODGE || bonusType === BonusType.UNTYPED) {
          for (const e of typeEffects) {
            total += e.value;
            contributions.push(e);
          }
        } else {
          const best = typeEffects.reduce(
            (max, e) => (e.value > max.value ? e : max),
            typeEffects[0],
          );
          total += best.value;
          contributions.push(best);
        }
      }

      result.set(target, { total, contributions });
    }

    return result;
  }

  // ============================================================
  // Phase 5: Apply to Character
  // ============================================================

  private static get(stacked: Map<string, StackedResult>, target: string): number {
    return stacked.get(target)?.total ?? 0;
  }

  private static applyAbilityScores(c: Character, stacked: Map<string, StackedResult>): void {
    const abilities = ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const;
    for (const ab of abilities) {
      const score = c.abilityScores[ab];
      const result = stacked.get(`ability.${ab}`);
      // levelIncrements is the count of +1s allocated here from the every-4-HD
      // slots. The UI has always shown it as its own "Level +1s" row, but the
      // total left it out, so a level 20 character was quietly short up to five
      // points of ability score — and every stat derived from them.
      score.total =
        score.base + score.racial + score.inherent + score.levelIncrements + (result?.total ?? 0);
      score.tempTotal = Math.max(0, score.total - score.damage - score.drain);
      score.modifier = Math.floor((score.total - 10) / 2);
      score.tempModifier = Math.floor((score.tempTotal - 10) / 2);

      // Populate per-bonusType breakdown so the UI can show "+6 Enhancement" etc.
      for (const key of Object.keys(score.bonuses) as (keyof typeof score.bonuses)[]) {
        score.bonuses[key] = [];
      }
      for (const contrib of result?.contributions ?? []) {
        const key = contrib.bonusType as string;
        if (key in score.bonuses) {
          (score.bonuses as Record<string, Bonus[]>)[key].push({
            type: contrib.bonusType as BonusType,
            value: contrib.value,
            source: contrib.source,
          });
        }
      }
    }
  }

  private static applySavingThrows(c: Character, stacked: Map<string, StackedResult>): void {
    const saves = c.combatStats.savingThrows;
    const allSaveBonus = this.get(stacked, 'save.all');

    // Calculate base saves from class progressions
    c.classes.baseFortSave = this.calculateBaseSave(c, 'fort');
    c.classes.baseRefSave = this.calculateBaseSave(c, 'ref');
    c.classes.baseWillSave = this.calculateBaseSave(c, 'will');

    saves.fortitude.base = c.classes.baseFortSave;
    saves.fortitude.ability = c.abilityScores.con.tempModifier;
    saves.fortitude.misc = this.get(stacked, 'save.fortitude') + allSaveBonus;
    saves.fortitude.total =
      saves.fortitude.base +
      saves.fortitude.ability +
      saves.fortitude.magic +
      saves.fortitude.misc +
      (saves.fortitude.manualMisc ?? 0) +
      saves.fortitude.temporary;

    saves.reflex.base = c.classes.baseRefSave;
    saves.reflex.ability = c.abilityScores.dex.tempModifier;
    saves.reflex.misc = this.get(stacked, 'save.reflex') + allSaveBonus;
    saves.reflex.total =
      saves.reflex.base +
      saves.reflex.ability +
      saves.reflex.magic +
      saves.reflex.misc +
      (saves.reflex.manualMisc ?? 0) +
      saves.reflex.temporary;

    saves.will.base = c.classes.baseWillSave;
    saves.will.ability = c.abilityScores.wis.tempModifier;
    saves.will.misc = this.get(stacked, 'save.will') + allSaveBonus;
    saves.will.total =
      saves.will.base +
      saves.will.ability +
      saves.will.magic +
      saves.will.misc +
      (saves.will.manualMisc ?? 0) +
      saves.will.temporary;
  }

  private static applyArmorClass(c: Character, stacked: Map<string, StackedResult>): void {
    const ac = c.combatStats.armorClass;
    const sizeMod = SIZE_AC_ATTACK[c.info.size] ?? 0;

    ac.base = 10;
    ac.dexterity = Math.min(c.abilityScores.dex.tempModifier, c.equipment.maxDexBonus);
    ac.armor = this.get(stacked, 'ac.armor');
    ac.shield = this.get(stacked, 'ac.shield');
    ac.natural = this.get(stacked, 'ac.natural');
    ac.deflection = this.get(stacked, 'ac.deflection');
    ac.dodge = this.get(stacked, 'ac.dodge');
    ac.size = sizeMod;
    ac.misc = this.get(stacked, 'ac');

    ac.total =
      ac.base +
      ac.armor +
      ac.shield +
      ac.dexterity +
      ac.size +
      ac.natural +
      ac.deflection +
      ac.dodge +
      ac.misc;
    ac.touch = ac.base + ac.dexterity + ac.size + ac.deflection + ac.dodge + ac.misc;
    ac.flatFooted = ac.base + ac.armor + ac.shield + ac.size + ac.natural + ac.deflection + ac.misc;
  }

  private static applyInitiative(c: Character, stacked: Map<string, StackedResult>): void {
    c.combatStats.initiative.dexterity = c.abilityScores.dex.tempModifier;
    c.combatStats.initiative.misc = this.get(stacked, 'initiative');
    c.combatStats.initiative.total =
      c.combatStats.initiative.dexterity + c.combatStats.initiative.misc;
  }

  private static applyAttackBonuses(c: Character, stacked: Map<string, StackedResult>): void {
    const atk = c.combatStats.attackBonuses;
    const sizeMod = SIZE_AC_ATTACK[c.info.size] ?? 0;

    // Recalculate BAB from class levels
    atk.baseAttack = this.calculateBAB(c);
    c.classes.baseAttackBonus = atk.baseAttack;

    atk.strengthMod = c.abilityScores.str.tempModifier;
    atk.sizeMod = sizeMod;

    const meleeBonus = this.get(stacked, 'attack.melee') + this.get(stacked, 'attack.all');
    const rangedBonus = this.get(stacked, 'attack.ranged') + this.get(stacked, 'attack.all');

    atk.meleeTotal = atk.baseAttack[0] + atk.strengthMod + atk.sizeMod + meleeBonus;
    atk.rangedTotal =
      atk.baseAttack[0] + c.abilityScores.dex.tempModifier + atk.sizeMod + rangedBonus;

    // Calculate iterative attacks
    atk.allAttacks.melee = atk.baseAttack.map(
      (bab) => bab + atk.strengthMod + atk.sizeMod + meleeBonus,
    );
    atk.allAttacks.ranged = atk.baseAttack.map(
      (bab) => bab + c.abilityScores.dex.tempModifier + atk.sizeMod + rangedBonus,
    );
  }

  private static applyCombatManeuvers(c: Character, stacked: Map<string, StackedResult>): void {
    const cmb = c.combatStats.combatManeuver;
    const bab = c.combatStats.attackBonuses.baseAttack[0];
    const sizeMod = SIZE_CMB_CMD[c.info.size] ?? 0;

    cmb.bonus.baseAttack = bab;
    cmb.bonus.strengthMod = c.abilityScores.str.tempModifier;
    cmb.bonus.sizeMod = sizeMod;
    cmb.bonus.total =
      cmb.bonus.baseAttack + cmb.bonus.strengthMod + cmb.bonus.sizeMod + this.get(stacked, 'cmb');

    cmb.defense.baseAttack = bab;
    cmb.defense.strengthMod = c.abilityScores.str.tempModifier;
    cmb.defense.dexterityMod = c.abilityScores.dex.tempModifier;
    cmb.defense.sizeMod = sizeMod;
    cmb.defense.total =
      10 +
      cmb.defense.baseAttack +
      cmb.defense.strengthMod +
      cmb.defense.dexterityMod +
      cmb.defense.sizeMod +
      this.get(stacked, 'cmd');
    cmb.defense.flatFooted = cmb.defense.total - cmb.defense.dexterityMod;
  }

  private static applyHitPoints(c: Character, stacked: Map<string, StackedResult>): void {
    const hp = c.combatStats.hitPoints;
    const totalHD = c.classes.totalLevel;

    // Base HP from hit dice
    hp.base = 0;
    for (const cls of c.classes.classes) {
      hp.base += (cls.hitDieResults ?? []).reduce((sum, roll) => sum + roll, 0);
    }

    // CON applies once per Hit Die, and is recomputed from the CURRENT modifier
    // every pass. That is what makes a +4 CON belt worth +2 HP per HD the moment
    // it is equipped, and take it all back when it comes off.
    hp.constitution = c.abilityScores.con.tempModifier * totalHD;
    hp.other = this.get(stacked, 'hp') + this.get(stacked, 'hp.per_level') * totalHD;

    // Favored class HP.
    //
    // The selections the UI writes live on each CLASS ENTRY as
    // FavoredClassBonusSelection ({ level, type: 'hp' }) — that is what
    // setFavoredClassBonuses populates, and what computeMaxHP,
    // ResourcePoolService and CharacterValidationService all read. This
    // function was reading classes.favoredClassBonuses instead, a top-level
    // aggregate that NOTHING in the app ever writes, so it was permanently
    // empty and choosing "+1 hit point" did nothing at all.
    //
    // The legacy aggregate is still counted, for characters that carry one from
    // an import. The two are never both populated in practice.
    const perEntryHP = c.classes.classes.reduce(
      (sum, cls) => sum + (cls.favoredClassBonuses ?? []).filter((b) => b.type === 'hp').length,
      0,
    );
    const legacyHP = c.classes.favoredClassBonuses
      .filter((b) => b.bonusType === 'HP')
      .reduce((sum, b) => sum + b.value, 0);
    hp.favoredClass = perEntryHP + legacyHP;

    // The 1-HP-per-Hit-Die floor lives in HitDiceService so the UI can show the
    // same number when offering to revert an override. Applied to the total
    // rather than per level, which keeps the displayed base / constitution /
    // other breakdown intact.
    const floored = HitDiceService.calculatedMax(hp, totalHD);

    const previousMax = hp.max;
    hp.max = hp.manualMax != null ? hp.manualMax : floored;

    if (!hp.currentInitialized) {
      // A character who has never had current HP set starts at full health.
      // Once set, 0 is a legitimate value (disabled) and must survive a recalc.
      if (hp.max > 0) {
        hp.current = hp.max;
        hp.currentInitialized = true;
      }
    } else {
      // Gaining maximum HP grants the same amount of current HP, and losing it
      // takes the same away — a Constitution belt on a wounded character raises
      // both ends, it does not heal them to full. Without this, editing CON or a
      // hit die moved max while current sat where it was.
      if (previousMax > 0 && hp.max !== previousMax) {
        hp.current += hp.max - previousMax;
      }
      hp.current = Math.max(0, Math.min(hp.current, hp.max));
    }
  }

  private static applySkills(c: Character, stacked: Map<string, StackedResult>): void {
    const skillKeys = Object.keys(c.skills).filter(
      (k) => k !== 'totalRanks' && !Array.isArray(c.skills[k]),
    );

    for (const key of skillKeys) {
      const skill = c.skills[key];
      if (!skill || typeof skill !== 'object' || !('ability' in skill)) continue;

      const abilityMod = c.abilityScores[skill.ability as keyof AbilityScores]?.tempModifier ?? 0;
      skill.abilityMod = abilityMod;
      skill.classSkillBonus = skill.isClassSkill && skill.ranks > 0 ? 3 : 0;

      const pipelineBonus = this.get(stacked, `skill.${key}`);
      skill.total =
        skill.ranks +
        skill.abilityMod +
        skill.classSkillBonus +
        skill.racial +
        skill.trait +
        skill.item +
        pipelineBonus -
        Math.abs(skill.armorPenalty);
    }
  }

  private static applyMovement(c: Character, stacked: Map<string, StackedResult>): void {
    c.combatStats.movement.current =
      c.combatStats.movement.base + this.get(stacked, 'speed.base') - c.combatStats.movement.armor;
  }

  // ============================================================
  // Helper Calculations
  // ============================================================

  private static calculateBAB(character: Character): number[] {
    let totalBAB = 0;
    for (const cls of character.classes.classes) {
      switch (cls.babProgression) {
        case 'Full':
          totalBAB += cls.level;
          break;
        case 'Medium':
          totalBAB += Math.floor(cls.level * 0.75);
          break;
        case 'Low':
          totalBAB += Math.floor(cls.level * 0.5);
          break;
      }
    }

    // Generate iterative attacks
    const attacks = [totalBAB];
    let iterative = totalBAB - 5;
    while (iterative >= 1) {
      attacks.push(iterative);
      iterative -= 5;
    }

    return attacks;
  }

  private static calculateBaseSave(character: Character, save: 'fort' | 'ref' | 'will'): number {
    let total = 0;
    for (const cls of character.classes.classes) {
      const progression =
        save === 'fort'
          ? cls.fortProgression
          : save === 'ref'
            ? cls.refProgression
            : cls.willProgression;

      if (progression === SaveProgression.Good) {
        total += 2 + Math.floor(cls.level / 2);
      } else {
        total += Math.floor(cls.level / 3);
      }
    }
    return total;
  }
}
