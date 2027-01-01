import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import { Alignment, BonusType, Size } from '@/types/base';
import { ClassChoice } from '@/types/classes';
import type {
  CompanionInstance,
  CompanionGrant,
  CompanionFeat,
  CompanionAbilityIncrease,
  TrickName,
} from '@/types/companions';
import type { AppliedTemplate } from '@/types/templates';
import type { TemplateDefinition } from '@/data/templates/types';
import { resolveTemplateChoice as resolveTemplateChoicePure } from '@/services/TemplateChoiceService';
import type { CharacterMagicItem, ItemSlot } from '@/types/magicItems';
import {
  characterLevelForClassLevel,
  computeFeatSlots,
  parseClassFeatSlotId,
} from '@/utils/characterComputations';
import type { AbilityKey } from '@/types/abilities';
import type { FlexibleAbilityBonus } from '@/data/races/types';
import type { RacialChoice } from '@/types/racialChoices';
import type { Character, ManualAbilityBonus, ManualFeatureBonus } from '@/types';
import type { LevelIncrementSlot } from '@/types/character';
import type { CharacterFeat, Feats } from '@/types/feats';
import type {
  ClassEntry,
  CharacterClasses,
  FavoredClassBonusSelection,
  HitDieSource,
} from '@/types/classes';
import type { CharacterTrait } from '@/types/traits';
import type { CharacterFlaw } from '@/types/flaws';
import type { SpellcastingAdvancement, SpellcastingPool } from '@/types/spells';
import type { EditorEquipmentItem, EditorEquippedSlot } from '@/types/character';
import type {
  DraftEidolon,
  EidolonEdition,
  EidolonForm,
  EidolonSubtype,
  SelectedEvolutionMetadata,
} from '@/types/eidolon';
import { CharacterService } from '@/services/CharacterService';
import { computeCompanionEffectiveLevel } from '@/services/CompanionService';
import { ModifierPipelineService } from '@/services/ModifierPipelineService';
import { HitDiceService } from '@/services/HitDiceService';
import { resolveArchetype, checkClash } from '@/services/ArchetypeResolver';
import type { ArchetypeData, ClassFeatureData } from '@/data/classes/types';

// ---- Supporting types ----

export type EntryTabKey =
  | 'identity'
  | 'abilities'
  | 'classes'
  | 'combat'
  | 'skills'
  | 'traits'
  | 'flaws'
  | 'feats'
  | 'spells'
  | 'equipment'
  | 'notes';

export type EntryMode = 'new' | 'import' | 'edit';

export type TabStatus = 'complete' | 'warnings' | 'empty';

export interface EntryValidationWarning {
  id: string;
  section: EntryTabKey;
  message: string;
  detail?: string;
  isAcknowledged: boolean;
}

// ---- Feat slot helpers ----

// Canonical source string format: "{source}_{level}" e.g. "level_3", "racial_1".
// Class-granted slots are the exception — they carry their own composite id
// ("class:{classId}:{featureSlug}:{classLevel}") because a level alone can't
// distinguish Fighter 4 from Wizard 4.
function makeFeatSource(source: 'racial' | 'level' | 'bonus' | 'mythic', level: number): string {
  return `${source}_${level}`;
}

// Class slots are computed on read from Firestore-backed class data, which the
// slice has no access to. It can still tell when one has gone stale: the class
// entry was deleted, or its level dropped below the level that granted it.
function isClassFeatSlotStillGranted(character: Character, slotId: string): boolean {
  const parsed = parseClassFeatSlotId(slotId);
  if (!parsed) return false;
  const cls = character.classes.classes.find((c) => (c.id ?? c.name) === parsed.classId);
  return !!cls && cls.level >= parsed.classLevel;
}

function syncFeatSlotsFromClasses(character: Character): void {
  const raceName = character.info.race?.name ?? '';
  const generated = computeFeatSlots(
    character.classes.classes,
    raceName,
    character.flaws?.flaws ?? [],
  );

  // Build set of source keys already in character feats
  const existingKeys = new Set(character.feats.feats.map((f) => f.source));

  for (const slot of generated) {
    // Class-granted slots are computed on read from Firestore class data the
    // slice can't see, so they're never generated here and need no placeholder.
    if (slot.source === 'class') continue;
    const isFlawSlot = slot.id.startsWith('flaw-feat-');
    const key = isFlawSlot ? slot.id : makeFeatSource(slot.source, slot.availableAtLevel);
    if (existingKeys.has(key)) continue;
    // Add an "empty" feat entry as a placeholder slot marker
    // We only add truly new slots (not already in feats.feats)
    character.feats.feats.push({
      featId: '',
      name: '',
      source: key,
      grantedAtLevel: slot.availableAtLevel,
      active: true,
      choices: {},
    });
  }
  // Slots are computed on read — we just need to ensure assigned feats stay in sync.
  // Remove feat entries whose slots no longer exist
  // Class slots are excluded: their feats key off the composite class slot id
  // and are validated by isClassFeatSlotStillGranted below, not by this set.
  const validKeys = new Set<string>();
  for (const s of generated) {
    if (s.source === 'class') continue;
    validKeys.add(
      s.id.startsWith('flaw-feat-') ? s.id : makeFeatSource(s.source, s.availableAtLevel),
    );
  }
  character.feats.feats = character.feats.feats.filter((f) => {
    if (!f.featId) return false; // Remove empty placeholders
    if (f.source.startsWith('bonus_')) return true; // Keep bonus feats regardless
    if (f.source.startsWith('class:')) return isClassFeatSlotStillGranted(character, f.source);
    // f.source is already the full key e.g. "level_3" — compare directly
    return validKeys.has(f.source);
  });
}

function syncLevelIncrementSlots(character: Character): void {
  const totalHD = character.classes.classes.reduce((sum, c) => sum + c.level, 0);
  const existing = character.levelIncrementSlots;
  const updated: LevelIncrementSlot[] = [];
  for (let hd = 4; hd <= totalHD; hd += 4) {
    const prev = existing.find((s) => s.atHD === hd);
    updated.push({ atHD: hd, ability: prev?.ability ?? null });
  }
  character.levelIncrementSlots = updated;
  // Recount levelIncrements on each ability score from the (possibly pruned) slots
  for (const key of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as AbilityKey[]) {
    character.abilityScores[key].levelIncrements = updated.filter((s) => s.ability === key).length;
  }
}

const ABILITY_KEYS: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const MENTAL_KEYS: AbilityKey[] = ['int', 'wis', 'cha'];
const PHYSICAL_KEYS: AbilityKey[] = ['str', 'dex', 'con'];

function applyFlexChoices(
  abilityScores: Record<AbilityKey, { racial: number }>,
  bonuses: FlexibleAbilityBonus[],
  choices: string[],
) {
  ABILITY_KEYS.forEach((k) => {
    abilityScores[k].racial = 0;
  });
  bonuses.forEach((bonus, i) => {
    const choice = choices[i];
    if (!choice) return;
    if (bonus.count === 'all' && bonus.group === 'any') {
      const pool = choice === 'mental' ? MENTAL_KEYS : PHYSICAL_KEYS;
      pool.forEach((k) => {
        abilityScores[k].racial += bonus.modifier;
      });
    } else if (bonus.count === 1) {
      const pool =
        bonus.group === 'other'
          ? choices[0] === 'mental'
            ? PHYSICAL_KEYS
            : MENTAL_KEYS
          : ABILITY_KEYS;
      const k = choice as AbilityKey;
      if (pool.includes(k)) abilityScores[k].racial += bonus.modifier;
    }
  });
}

// ---- Slice state ----

interface CharacterEntryState {
  character: Character;
  mode: EntryMode;
  activeTab: EntryTabKey;
  isDirty: boolean;
  dirtyGeneration: number;
  sessionId: number;
  isSaving: boolean;
  saveError: string | null;
  originalCharacterId: string | null;
  lastValidatedAt: number | null;
  validationWarnings: EntryValidationWarning[];
}

const initialState: CharacterEntryState = {
  character: CharacterService.createBlankCharacter(),
  mode: 'new',
  activeTab: 'identity',
  isDirty: false,
  dirtyGeneration: 0,
  sessionId: 0,
  isSaving: false,
  saveError: null,
  originalCharacterId: null,
  lastValidatedAt: null,
  validationWarnings: [],
};

// Marks the character as dirty and bumps the generation counter. Every
// reducer that represents a user edit calls this instead of setting isDirty
// directly, so the thunk can detect changes that arrived while a save was
// in flight.
function setDirty(state: { isDirty: boolean; dirtyGeneration: number }): void {
  state.isDirty = true;
  state.dirtyGeneration += 1;
}

// ---- Slice ----

const characterEntrySlice = createSlice({
  name: 'characterEntry',
  initialState,
  reducers: {
    // ---- Session management ----

    loadCharacter(
      state,
      action: PayloadAction<{ character: Character; mode: EntryMode; characterId?: string }>,
    ) {
      state.character = action.payload.character;
      // Characters saved before per-level HP entry existed carry empty
      // hitDieResults. Backfill them so max HP is not silently zero.
      HitDiceService.sync(state.character);
      state.mode = action.payload.mode;
      state.originalCharacterId = action.payload.characterId ?? null;
      state.activeTab = 'identity';
      state.isDirty = false;
      state.dirtyGeneration = 0;
      state.sessionId += 1;
      state.isSaving = false;
      state.saveError = null;
      state.lastValidatedAt = null;
      state.validationWarnings = [];
    },

    resetDraft(state) {
      state.character = CharacterService.createBlankCharacter();
      state.mode = 'new';
      state.activeTab = 'identity';
      state.isDirty = false;
      state.dirtyGeneration = 0;
      state.sessionId += 1;
      state.isSaving = false;
      state.saveError = null;
      state.originalCharacterId = null;
      state.lastValidatedAt = null;
      state.validationWarnings = [];
    },

    setActiveTab(state, action: PayloadAction<EntryTabKey>) {
      state.activeTab = action.payload;
    },

    markDirty(state) {
      setDirty(state);
    },

    setSaving(state, action: PayloadAction<boolean>) {
      state.isSaving = action.payload;
    },

    setSaveError(state, action: PayloadAction<string | null>) {
      state.saveError = action.payload;
    },

    /**
     * Settle the entry session after a successful save, for both create and
     * update. Dispatched on every save path so the two behave identically.
     *
     * Binding: a 'new' or 'import' session starts with no originalCharacterId,
     * so saveCharacter routes it to create(). Without recording the resulting
     * ID the session stayed in that state, and every later save created another
     * document — the character silently multiplied on each save (#355). Once it
     * exists in Firestore the session is no longer a draft, so mode flips to
     * 'edit' and later saves update in place. Re-binding an already-bound
     * session to the same ID is a harmless no-op.
     *
     * Clean: isDirty is set by 107 reducers but was previously cleared only by
     * loadCharacter and resetDraft — never by a save. The header therefore kept
     * showing 'Save*' and navigating back kept warning about unsaved changes
     * even immediately after a successful save.
     */
    markSaved(
      state,
      action: PayloadAction<{
        characterId: string;
        savedAtGeneration: number;
        savedSessionId: number;
      }>,
    ) {
      // Discard completions from a superseded session. loadCharacter and
      // resetDraft both increment sessionId, so an in-flight save that started
      // before the user switched characters cannot overwrite the new session's
      // originalCharacterId or mode.
      if (state.sessionId !== action.payload.savedSessionId) return;
      state.originalCharacterId = action.payload.characterId;
      state.mode = 'edit';
      // Only clear isDirty when no new edits arrived after the save snapshot was
      // taken. If dirtyGeneration has advanced, those edits are not in the saved
      // document and the character must stay dirty until a later save includes them.
      if (state.dirtyGeneration === action.payload.savedAtGeneration) {
        state.isDirty = false;
      }
      state.saveError = null;
    },

    // Applied by the recalculate middleware — do NOT trigger another recalc
    applyComputedStats(state, action: PayloadAction<Character>) {
      state.character = action.payload;
    },

    // ---- Validation ----

    setValidationWarnings(state, action: PayloadAction<EntryValidationWarning[]>) {
      state.validationWarnings = action.payload;
      state.lastValidatedAt = Date.now();
    },

    acknowledgeWarning(state, action: PayloadAction<string>) {
      const warning = state.validationWarnings.find((w) => w.id === action.payload);
      if (warning) {
        warning.isAcknowledged = true;
      }
    },

    clearValidation(state) {
      state.validationWarnings = [];
      state.lastValidatedAt = null;
    },

    // ---- Identity ----

    setName(state, action: PayloadAction<string>) {
      state.character.info.name = action.payload;
      setDirty(state);
    },

    setPlayer(state, action: PayloadAction<string>) {
      state.character.info.player = action.payload;
      setDirty(state);
    },

    setRace(
      state,
      action: PayloadAction<{
        raceId: string;
        raceName: string;
        racialBonuses: Partial<Record<AbilityKey, number>>;
        hasFlexBonus?: boolean;
        flexibleAbilityBonuses?: FlexibleAbilityBonus[];
        baseSpeed?: number;
        size?: Size;
      }>,
    ) {
      state.character.info.race = {
        ...state.character.info.race,
        name: action.payload.raceName,
        abilityModifiers: action.payload.racialBonuses as Record<string, number>,
        // Speed and size were never carried across, so every character kept the
        // placeholder race's Medium/30 however small and slow the race actually
        // was — a Gnome walked 30 feet and was Medium for AC, attack and CMD.
        ...(action.payload.baseSpeed !== undefined ? { baseSpeed: action.payload.baseSpeed } : {}),
        ...(action.payload.size !== undefined ? { sizeMod: action.payload.size } : {}),
      };
      if (action.payload.size !== undefined) {
        // The pipeline reads info.size, not race.sizeMod, for AC/attack/CMB/CMD.
        state.character.info.size = action.payload.size;
      }
      if (action.payload.baseSpeed !== undefined) {
        state.character.combatStats.movement.base = action.payload.baseSpeed;
      }
      const bonuses = action.payload.flexibleAbilityBonuses ?? [];
      state.character.info.racialFlexBonuses = bonuses.length > 0 ? bonuses : undefined;
      state.character.info.racialFlexChoices = bonuses.length > 0 ? [] : undefined;
      state.character.info.racialChoices = undefined;
      state.character.info.selectedAlternateRacialTraits = undefined;
      // Apply fixed racial bonuses (zero out flex contributions first)
      ABILITY_KEYS.forEach((k) => {
        state.character.abilityScores[k].racial = action.payload.racialBonuses[k] ?? 0;
      });
      syncFeatSlotsFromClasses(state.character);
      setDirty(state);
    },

    setRacialFlexChoice(state, action: PayloadAction<{ index: number; value: string }>) {
      const bonuses = state.character.info.racialFlexBonuses ?? [];
      if (!state.character.info.racialFlexChoices) {
        state.character.info.racialFlexChoices = [];
      }
      state.character.info.racialFlexChoices[action.payload.index] = action.payload.value;
      applyFlexChoices(
        state.character.abilityScores as Record<AbilityKey, { racial: number }>,
        bonuses,
        state.character.info.racialFlexChoices,
      );
      setDirty(state);
    },

    upsertRacialChoice(state, action: PayloadAction<RacialChoice>) {
      if (!state.character.info.racialChoices) {
        state.character.info.racialChoices = [];
      }
      const idx = state.character.info.racialChoices.findIndex(
        (c) => c.featureName === action.payload.featureName,
      );
      if (idx >= 0) {
        state.character.info.racialChoices[idx] = action.payload;
      } else {
        state.character.info.racialChoices.push(action.payload);
      }
      setDirty(state);
    },

    toggleAlternateRacialTrait(state, action: PayloadAction<string>) {
      if (!state.character.info.selectedAlternateRacialTraits) {
        state.character.info.selectedAlternateRacialTraits = [];
      }
      const artName = action.payload;
      const idx = state.character.info.selectedAlternateRacialTraits.indexOf(artName);
      if (idx >= 0) {
        state.character.info.selectedAlternateRacialTraits.splice(idx, 1);
      } else {
        state.character.info.selectedAlternateRacialTraits.push(artName);
      }
      setDirty(state);
    },

    setAlignment(state, action: PayloadAction<Alignment>) {
      state.character.info.alignment = action.payload;
      setDirty(state);
    },

    setDeity(state, action: PayloadAction<string>) {
      const previousDeity = state.character.info.deity;
      state.character.info.deity = action.payload;
      // Clear stale domain selections when deity changes
      if (previousDeity !== action.payload) {
        for (const cls of state.character.classes.classes) {
          if (cls.classChoices) {
            cls.classChoices = cls.classChoices.filter((c) => c.featureName !== 'Domain');
          }
        }
      }
      setDirty(state);
    },

    setGender(state, action: PayloadAction<string>) {
      state.character.info.gender = action.payload;
      setDirty(state);
    },

    setAge(state, action: PayloadAction<string>) {
      state.character.info.age = parseInt(action.payload, 10) || 0;
      setDirty(state);
    },

    setHeight(state, action: PayloadAction<string>) {
      state.character.info.height = action.payload;
      setDirty(state);
    },

    setWeight(state, action: PayloadAction<string>) {
      state.character.info.weight = action.payload;
      setDirty(state);
    },

    setHair(state, action: PayloadAction<string>) {
      state.character.info.hair = action.payload;
      setDirty(state);
    },

    setEyes(state, action: PayloadAction<string>) {
      state.character.info.eyes = action.payload;
      setDirty(state);
    },

    setSkin(state, action: PayloadAction<string>) {
      state.character.info.skin = action.payload;
      setDirty(state);
    },

    setBackground(state, action: PayloadAction<string>) {
      state.character.info.background = action.payload;
      setDirty(state);
    },

    setPortrait(state, action: PayloadAction<string>) {
      state.character.info.portrait = action.payload;
      setDirty(state);
    },

    // ---- Abilities ----

    setAbilityBase(state, action: PayloadAction<{ ability: AbilityKey; value: number }>) {
      state.character.abilityScores[action.payload.ability].base = action.payload.value;
      setDirty(state);
    },

    setAbilityInherent(state, action: PayloadAction<{ ability: AbilityKey; value: number }>) {
      state.character.abilityScores[action.payload.ability].inherent = action.payload.value;
      setDirty(state);
    },

    addOtherBonus(state, action: PayloadAction<ManualAbilityBonus>) {
      if (!state.character.manualAbilityBonuses) state.character.manualAbilityBonuses = [];
      state.character.manualAbilityBonuses.push(action.payload);
      setDirty(state);
    },

    removeOtherBonus(state, action: PayloadAction<{ ability: AbilityKey; index: number }>) {
      if (!state.character.manualAbilityBonuses) return;
      const { ability, index } = action.payload;
      // Compute the global index by counting how many items before it match the ability.
      // This avoids indexOf (object identity), which can delete the wrong entry in Immer
      // when two bonuses have identical field values.
      let abilityCount = 0;
      const globalIndex = state.character.manualAbilityBonuses.findIndex((b) => {
        if (b.ability !== ability) return false;
        if (abilityCount === index) return true;
        abilityCount++;
        return false;
      });
      if (globalIndex !== -1) state.character.manualAbilityBonuses.splice(globalIndex, 1);
      setDirty(state);
    },

    updateOtherBonus(
      state,
      action: PayloadAction<{ ability: AbilityKey; index: number } & ManualAbilityBonus>,
    ) {
      if (!state.character.manualAbilityBonuses) return;
      const { ability, index } = action.payload;
      // Compute the global index by counting how many items before it match the ability.
      // This avoids indexOf (object identity), which can update the wrong entry in Immer
      // when two bonuses have identical field values.
      let abilityCount = 0;
      const globalIndex = state.character.manualAbilityBonuses.findIndex((b) => {
        if (b.ability !== ability) return false;
        if (abilityCount === index) return true;
        abilityCount++;
        return false;
      });
      if (globalIndex === -1) return;
      state.character.manualAbilityBonuses[globalIndex] = {
        ability: action.payload.ability,
        bonusType: action.payload.bonusType,
        value: action.payload.value,
        source: action.payload.source,
      };
      setDirty(state);
    },

    setManualFeatureBonus(state, action: PayloadAction<ManualFeatureBonus>) {
      if (!state.character.manualFeatureBonuses) state.character.manualFeatureBonuses = [];
      const idx = state.character.manualFeatureBonuses.findIndex(
        (b) =>
          b.classEntryId === action.payload.classEntryId &&
          b.featureName === action.payload.featureName,
      );
      if (idx >= 0) {
        state.character.manualFeatureBonuses[idx] = action.payload;
      } else {
        state.character.manualFeatureBonuses.push(action.payload);
      }
      state.isDirty = true;
    },

    clearManualFeatureBonus(
      state,
      action: PayloadAction<{ classEntryId: string; featureName: string }>,
    ) {
      if (!state.character.manualFeatureBonuses) return;
      const prevLength = state.character.manualFeatureBonuses.length;
      state.character.manualFeatureBonuses = state.character.manualFeatureBonuses.filter(
        (b) =>
          !(
            b.classEntryId === action.payload.classEntryId &&
            b.featureName === action.payload.featureName
          ),
      );
      if (state.character.manualFeatureBonuses.length < prevLength) {
        state.isDirty = true;
      }
    },

    setLevelIncrementAbility(
      state,
      action: PayloadAction<{ atHD: number; ability: AbilityKey | null }>,
    ) {
      const slot = state.character.levelIncrementSlots.find((s) => s.atHD === action.payload.atHD);
      if (slot) {
        slot.ability = action.payload.ability;
        // Recalculate levelIncrements counts on all abilities
        const keys: AbilityKey[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
        keys.forEach((k) => {
          state.character.abilityScores[k].levelIncrements =
            state.character.levelIncrementSlots.filter((s) => s.ability === k).length;
        });
      }
      setDirty(state);
    },

    setLevelIncrementSlots(state, action: PayloadAction<LevelIncrementSlot[]>) {
      state.character.levelIncrementSlots = action.payload;
      setDirty(state);
    },

    // ---- Classes ----

    addClass(state, action: PayloadAction<ClassEntry>) {
      // Ensure every class entry has a stable id so reducers can target it
      // reliably. Without this guarantee, gestalt builds with two classes of
      // the same name would silently collide on the name-based fallback.
      if (!action.payload.id) {
        action.payload.id = Math.random().toString(36).slice(2) + Date.now().toString(36);
      }
      state.character.classes.classes.push(action.payload);
      state.character.classes.totalLevel = state.character.classes.classes.reduce(
        (sum, c) => sum + c.level,
        0,
      );
      if (state.character.classes.levelOrder) {
        const id = action.payload.id;
        for (let i = 0; i < action.payload.level; i++) {
          state.character.classes.levelOrder.push(id);
        }
      }
      syncFeatSlotsFromClasses(state.character);
      syncLevelIncrementSlots(state.character);
      HitDiceService.sync(state.character);
      setDirty(state);
    },

    removeClass(state, action: PayloadAction<string>) {
      const removedId = action.payload;
      state.character.classes.classes = state.character.classes.classes.filter(
        (c) => (c.id ?? c.name) !== removedId,
      );
      state.character.classes.totalLevel = state.character.classes.classes.reduce(
        (sum, c) => sum + c.level,
        0,
      );

      // Cascade: clear advancement pointers that targeted the removed class.
      // Pointers are set to '' intentionally — empty string is a sentinel so the validator
      // fires a "missing target" warning instead of silently dropping the advancement entry.
      for (const entry of state.character.classes.classes) {
        const adv = entry.spellcastingAdvancement;
        if (!adv) continue;
        if (adv.mode === 'single') {
          adv.perLevel = adv.perLevel.map((p) =>
            p.baseClassEntryId === removedId ? { baseClassEntryId: '' } : p,
          );
        } else {
          adv.perLevel = adv.perLevel.map((p) => ({
            arcaneBaseClassEntryId:
              p.arcaneBaseClassEntryId === removedId ? '' : p.arcaneBaseClassEntryId,
            divineBaseClassEntryId:
              p.divineBaseClassEntryId === removedId ? '' : p.divineBaseClassEntryId,
          }));
        }
      }

      // Remove the spellcasting pool anchored to this class (if any)
      state.character.spellcasting.pools = state.character.spellcasting.pools.filter(
        (p) => p.baseClassEntryId !== removedId,
      );

      // Sweep companions granted by this class.
      state.character.companions = (state.character.companions ?? []).filter(
        (c) => !(c.grantedBy.type === 'class' && c.grantedBy.classEntryId === removedId),
      );

      if (state.character.classes.levelOrder) {
        state.character.classes.levelOrder = state.character.classes.levelOrder.filter(
          (id) => id !== removedId,
        );
      }

      // Remove manual feature bonuses tied to the removed class entry.
      if (state.character.manualFeatureBonuses) {
        state.character.manualFeatureBonuses = state.character.manualFeatureBonuses.filter(
          (b) => b.classEntryId !== removedId,
        );
      }

      syncFeatSlotsFromClasses(state.character);
      syncLevelIncrementSlots(state.character);
      setDirty(state);
    },

    updateClassLevel(state, action: PayloadAction<{ id: string; level: number }>) {
      const cls = state.character.classes.classes.find(
        (c) => (c.id ?? c.name) === action.payload.id,
      );
      if (!cls) return;

      const oldLevel = cls.level;
      const newLevel = action.payload.level;
      cls.level = newLevel;
      state.character.classes.totalLevel = state.character.classes.classes.reduce(
        (sum, c) => sum + c.level,
        0,
      );

      // Prune favored class bonus selections that are now beyond the new level.
      if (cls.favoredClassBonuses && newLevel < oldLevel) {
        cls.favoredClassBonuses = cls.favoredClassBonuses.filter((s) => s.level <= newLevel);
      }

      // Keep levelOrder in sync when levels are directly adjusted.
      if (state.character.classes.levelOrder) {
        const classId = action.payload.id;
        if (newLevel > oldLevel) {
          for (let i = 0; i < newLevel - oldLevel; i++) {
            state.character.classes.levelOrder.push(classId);
          }
        } else if (newLevel < oldLevel) {
          let toRemove = oldLevel - newLevel;
          for (let i = state.character.classes.levelOrder.length - 1; i >= 0 && toRemove > 0; i--) {
            if (state.character.classes.levelOrder[i] === classId) {
              state.character.classes.levelOrder.splice(i, 1);
              toRemove--;
            }
          }
        }
      }

      // Resize advancement perLevel to match the new class level.
      // New rows default to the previous row's targets so the common
      // "all levels advance the same base class" case stays cheap.
      const adv = cls.spellcastingAdvancement;
      if (adv) {
        if (adv.mode === 'single') {
          if (newLevel > oldLevel) {
            const template = adv.perLevel[adv.perLevel.length - 1] ?? { baseClassEntryId: '' };
            for (let i = 0; i < newLevel - oldLevel; i++) {
              adv.perLevel.push({ ...template });
            }
          } else if (newLevel < oldLevel) {
            adv.perLevel.length = newLevel;
          }
        } else {
          if (newLevel > oldLevel) {
            const template = adv.perLevel[adv.perLevel.length - 1] ?? {
              arcaneBaseClassEntryId: '',
              divineBaseClassEntryId: '',
            };
            for (let i = 0; i < newLevel - oldLevel; i++) {
              adv.perLevel.push({ ...template });
            }
          } else if (newLevel < oldLevel) {
            adv.perLevel.length = newLevel;
          }
        }
      }

      // Recalculate effectiveProgressionLevel for all class-granted companions.
      // This handles both direct changes (more druid levels → druid's companion
      // advances) and stacking changes (more Nature Warden levels → druid's
      // companion also advances via advancesCompanionOf).
      for (const companion of state.character.companions) {
        const grant = companion.grantedBy;
        if (grant.type !== 'class') continue;
        const grantingCls = state.character.classes.classes.find(
          (c) => (c.id ?? c.name) === grant.classEntryId,
        );
        if (grantingCls) {
          companion.effectiveProgressionLevel = computeCompanionEffectiveLevel(
            grantingCls,
            state.character.classes.classes,
          );
        }
      }

      syncFeatSlotsFromClasses(state.character);
      syncLevelIncrementSlots(state.character);
      HitDiceService.sync(state.character);
      setDirty(state);
    },

    /**
     * Set one level's hit die value. `source` records how the value was
     * arrived at so the UI can label it, and so a re-roll knows what it is
     * replacing. Rolling happens in the caller — reducers stay pure.
     */
    setClassHitDie(
      state,
      action: PayloadAction<{
        id: string;
        levelIndex: number;
        value: number;
        source: HitDieSource;
      }>,
    ) {
      const { id, levelIndex, value, source } = action.payload;
      const cls = state.character.classes.classes.find((c) => (c.id ?? c.name) === id);
      if (!cls) return;
      if (levelIndex < 0 || levelIndex >= cls.level) return;

      HitDiceService.sync(state.character);
      const clamped = Math.max(1, Math.min(cls.hitDieSize, Math.floor(value)));
      cls.hitDieResults[levelIndex] = clamped;
      (cls.hitDieSources ??= [])[levelIndex] = source;
      setDirty(state);
    },

    /** Replace every level of one class entry at once (roll all / average all). */
    setClassHitDiceAll(
      state,
      action: PayloadAction<{ id: string; values: number[]; source: HitDieSource }>,
    ) {
      const { id, values, source } = action.payload;
      const cls = state.character.classes.classes.find((c) => (c.id ?? c.name) === id);
      if (!cls) return;

      cls.hitDieResults = values
        .slice(0, cls.level)
        .map((v) => Math.max(1, Math.min(cls.hitDieSize, Math.floor(v))));
      cls.hitDieSources = cls.hitDieResults.map(() => source);
      // A short values array still has to leave the class fully populated.
      HitDiceService.sync(state.character);
      setDirty(state);
    },

    updateClassArchetype(
      state,
      action: PayloadAction<{
        id: string;
        archetypeId?: string;
        archetypeName?: string;
        baseFeatures?: ClassFeatureData[];
        outgoingArchetypeData?: ArchetypeData;
      }>,
    ) {
      const cls = state.character.classes.classes.find(
        (c) => (c.id ?? c.name) === action.payload.id,
      );
      if (cls) {
        cls.archetypeId = action.payload.archetypeId;
        cls.archetypeName = action.payload.archetypeName;
        // Clear the new archetypes array whenever the deprecated fields are cleared.
        if (!action.payload.archetypeId && !action.payload.archetypeName) {
          const { baseFeatures, outgoingArchetypeData } = action.payload;
          if (baseFeatures && baseFeatures.length > 0) {
            // Restore base catalog features, keeping choice-granted/manual extras.
            const baseNames = new Set(baseFeatures.map((f) => f.name));
            const prevGrantedNames = new Set(
              (cls.archetypes ?? []).flatMap(
                (a) =>
                  a.grantedFeatures ??
                  // Legacy entry without grantedFeatures: use the catalog data to
                  // identify what the outgoing archetype added so only those features
                  // are removed, not the player's choice-granted or manual features.
                  outgoingArchetypeData?.newFeatures.map((f) => f.name) ??
                  [],
              ),
            );
            const extraFeatures = cls.classFeatures.filter(
              (f) => !baseNames.has(f.name) && !prevGrantedNames.has(f.name),
            );
            const restoredBase = baseFeatures
              .filter((f) => f.level <= cls.level)
              .map((f) => ({
                id: f.id,
                name: f.name,
                description: f.description,
                shortDescription: f.shortDescription,
                activationMode: f.activationMode,
                level: f.level,
                effects: f.effects ?? [],
                resourcePool: f.resourcePool,
                activationCost: f.activationCost,
                maintenanceCost: f.maintenanceCost,
              }));
            const baseRestoredNames = new Set(restoredBase.map((f) => f.name));
            cls.classFeatures = [
              ...restoredBase,
              ...extraFeatures.filter((f) => !baseRestoredNames.has(f.name)),
            ];
          }
          cls.archetypes = [];
          cls.archetype = [];
        }
        setDirty(state);
      }
    },

    addClassArchetype(
      state,
      action: PayloadAction<{
        classId: string;
        archetypeId: string;
        archetype: ArchetypeData;
        baseFeatures: ClassFeatureData[];
        outgoingArchetypeData?: ArchetypeData;
      }>,
    ) {
      const { classId, archetypeId, archetype, baseFeatures, outgoingArchetypeData } =
        action.payload;
      const cls = state.character.classes.classes.find((c) => (c.id ?? c.name) === classId);
      if (!cls) return;
      if (archetype.className.toLowerCase() !== cls.name.toLowerCase()) return;

      // Safety net: reject the archetype if it clashes with any REMAINING (non-replaced)
      // archetypes. Single archetype per class (this PR): any new archetype replaces all
      // existing ones, so the remaining set is empty. For stacking (#404), pass the
      // archetypes that will not be replaced.
      const clashResult = checkClash(archetype, []);
      if (clashResult.status === 'clash-hardblock') return;

      const baseAsFeatures = baseFeatures
        .filter((f) => f.level <= cls.level)
        .map((f) => ({
          id: f.id,
          name: f.name,
          description: f.description,
          shortDescription: f.shortDescription,
          activationMode: f.activationMode,
          level: f.level,
          effects: f.effects ?? [],
          resourcePool: f.resourcePool,
          activationCost: f.activationCost,
          maintenanceCost: f.maintenanceCost,
        }));

      if (baseFeatures.length > 0) {
        // Catalog loaded: start from base, preserve choice-granted/manual features.
        // Features not in the base catalog and not granted by the outgoing archetype are extras.
        const baseNames = new Set(baseFeatures.map((f) => f.name));
        const prevGrantedNames = new Set(
          (cls.archetypes ?? []).flatMap(
            (a) =>
              a.grantedFeatures ??
              // Legacy entry without grantedFeatures: use the catalog data to
              // identify what the outgoing archetype added so only those features
              // are removed, not the player's choice-granted or manual features.
              outgoingArchetypeData?.newFeatures.map((f) => f.name) ??
              [],
          ),
        );
        const extraFeatures = cls.classFeatures.filter(
          (f) => !baseNames.has(f.name) && !prevGrantedNames.has(f.name),
        );
        const resolution = resolveArchetype(baseAsFeatures, archetype);
        const resolvedNames = new Set(resolution.features.map((f) => f.name));
        cls.classFeatures = [
          ...resolution.features.filter((f) => f.level <= cls.level),
          ...extraFeatures.filter((f) => f.level <= cls.level && !resolvedNames.has(f.name)),
        ];
      } else {
        // Catalog not yet loaded: best-effort, apply archetype to current features.
        const resolution = resolveArchetype(cls.classFeatures, archetype);
        cls.classFeatures = resolution.features.filter((f) => f.level <= cls.level);
      }

      // Replace the archetype (single archetype per class for this PR; stacking is #404).
      cls.archetypes = [
        {
          id: archetypeId,
          name: archetype.name,
          replacedFeatures: archetype.replacedFeatures,
          modifiedFeatures: archetype.modifiedFeatures,
          grantedFeatures: archetype.newFeatures.map((f) => f.name),
        },
      ];
      cls.archetype = [];
      // Keep deprecated scalar fields in sync for backward compat consumers.
      cls.archetypeId = archetypeId;
      cls.archetypeName = archetype.name;
      setDirty(state);
    },

    updateClassSpellcastingAdvancement(
      state,
      action: PayloadAction<{
        id: string;
        advancement: ClassEntry['spellcastingAdvancement'];
      }>,
    ) {
      const cls = state.character.classes.classes.find(
        (c) => (c.id ?? c.name) === action.payload.id,
      );
      if (cls) {
        cls.spellcastingAdvancement = action.payload.advancement;
        setDirty(state);
      }
    },

    upsertClassChoice(
      state,
      action: PayloadAction<{
        classId: string;
        choiceIndex: number;
        choice: ClassChoice;
        grantedFeature?: { name: string; description: string; level: number };
        removedFeatureName?: string;
        removedFeatureLevel?: number;
      }>,
    ) {
      const cls = state.character.classes.classes.find(
        (c) => (c.id ?? c.name) === action.payload.classId,
      );
      if (cls) {
        if (!cls.classChoices) cls.classChoices = [];
        const { choiceIndex, choice, grantedFeature, removedFeatureName, removedFeatureLevel } =
          action.payload;
        const sameFeatureIndices = cls.classChoices
          .map((ch, i) => ({ ch, i }))
          .filter(({ ch }) => ch.featureName === choice.featureName)
          .map(({ i }) => i);
        if (sameFeatureIndices[choiceIndex] !== undefined) {
          cls.classChoices[sameFeatureIndices[choiceIndex]] = choice;
        } else {
          cls.classChoices.push(choice);
        }
        if (removedFeatureName) {
          cls.classFeatures = (cls.classFeatures ?? []).filter(
            (f) =>
              f.name !== removedFeatureName ||
              (removedFeatureLevel !== undefined && f.level !== removedFeatureLevel),
          );
          if (state.character.manualFeatureBonuses) {
            state.character.manualFeatureBonuses = state.character.manualFeatureBonuses.filter(
              (b) =>
                !(
                  b.classEntryId === action.payload.classId && b.featureName === removedFeatureName
                ),
            );
          }
        }
        if (grantedFeature) {
          if (!cls.classFeatures) cls.classFeatures = [];
          if (!cls.classFeatures.some((f) => f.name === grantedFeature.name)) {
            cls.classFeatures.push({ ...grantedFeature, effects: [] });
          }
        }
        setDirty(state);
      }
    },

    toggleClassPrereqOverride(state, action: PayloadAction<string>) {
      const cls = state.character.classes.classes.find((c) => (c.id ?? c.name) === action.payload);
      if (cls) {
        cls.prereqOverride = !cls.prereqOverride;
        setDirty(state);
      }
    },

    setAdvancesCompanionOf(
      state,
      action: PayloadAction<{ id: string; advancesCompanionOf: 'all' | string | undefined }>,
    ) {
      const cls = state.character.classes.classes.find(
        (c) => (c.id ?? c.name) === action.payload.id,
      );
      if (!cls) return;
      cls.advancesCompanionOf = action.payload.advancesCompanionOf;
      // Recalculate all companion effective levels — stacking changed.
      for (const companion of state.character.companions) {
        const grant = companion.grantedBy;
        if (grant.type !== 'class') continue;
        const grantingCls = state.character.classes.classes.find(
          (c) => (c.id ?? c.name) === grant.classEntryId,
        );
        if (grantingCls) {
          companion.effectiveProgressionLevel = computeCompanionEffectiveLevel(
            grantingCls,
            state.character.classes.classes,
          );
        }
      }
      setDirty(state);
    },

    // ---- Companions ----------------------------------------------------
    //
    // Animal companions and special mounts. The slice owns the raw list;
    // CompanionService derives effective level + stat blocks at render time.
    // `grantedBy` is the durable link back to the granting class/template.

    addCompanion(
      state,
      action: PayloadAction<{
        instanceId: string;
        sourceEntryId: string;
        name: string;
        grantedBy: CompanionGrant;
        effectiveProgressionLevel: number;
        isMount?: boolean;
      }>,
    ) {
      const { instanceId, sourceEntryId, name, grantedBy, effectiveProgressionLevel, isMount } =
        action.payload;
      const companion: CompanionInstance = {
        instanceId,
        sourceEntryId,
        name,
        grantedBy,
        effectiveProgressionLevel,
        ...(isMount ? { isMount: true } : {}),
        abilityScoreOverrides: {},
        hdAbilityIncreases: [],
        hp: { max: 0, current: 0, temp: 0, nonlethal: 0 },
        appliedTemplates: [],
        feats: [],
        tricks: [],
        skillRanks: {},
        equipment: {
          armor: [],
          weapons: [],
          magicItems: [],
          gear: [],
          equippedSlots: {},
        },
        notes: '',
        background: '',
      };
      state.character.companions.push(companion);
      setDirty(state);
    },

    removeCompanion(state, action: PayloadAction<string>) {
      const instanceId = action.payload;
      state.character.companions = state.character.companions.filter(
        (c) => c.instanceId !== instanceId,
      );
      setDirty(state);
    },

    renameCompanion(state, action: PayloadAction<{ instanceId: string; name: string }>) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (comp) {
        comp.name = action.payload.name;
        setDirty(state);
      }
    },

    updateCompanionEffectiveLevel(
      state,
      action: PayloadAction<{ instanceId: string; effectiveProgressionLevel: number }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (comp) {
        comp.effectiveProgressionLevel = action.payload.effectiveProgressionLevel;
        setDirty(state);
      }
    },

    // When a granting class changes ID (drag-reorder or class-replace), sweep
    // any companions whose grantedBy.classEntryId references the old ID. Kept
    // internal-ish — only the migration helpers + integration tests call it.
    removeCompanionsGrantedByClass(state, action: PayloadAction<string>) {
      const classId = action.payload;
      const before = state.character.companions.length;
      state.character.companions = state.character.companions.filter(
        (c) => !(c.grantedBy.type === 'class' && c.grantedBy.classEntryId === classId),
      );
      if (state.character.companions.length !== before) setDirty(state);
    },

    // Set or clear a single ability score override on a companion. Pass
    // `value: undefined` (via omitting or JSON null) to clear; any number sets.
    setCompanionAbilityOverride(
      state,
      action: PayloadAction<{
        instanceId: string;
        ability: 'STR' | 'DEX' | 'CON' | 'INT' | 'WIS' | 'CHA';
        value: number | null;
      }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { ability, value } = action.payload;
      if (value === null) {
        delete comp.abilityScoreOverrides[ability];
      } else {
        comp.abilityScoreOverrides[ability] = value;
      }
      setDirty(state);
    },

    setCompanionHP(
      state,
      action: PayloadAction<{
        instanceId: string;
        field: 'max' | 'current' | 'temp' | 'nonlethal';
        value: number;
      }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      comp.hp[action.payload.field] = action.payload.value;
      setDirty(state);
    },

    // Swap the companion form (e.g. Druid Nature Bond changes from Wolf to
    // Leopard). Preserves overrides, feats, templates, tricks, and name.
    // Player can manually reset overrides if the new form's base stats make
    // them stale.
    swapCompanionForm(state, action: PayloadAction<{ instanceId: string; sourceEntryId: string }>) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      comp.sourceEntryId = action.payload.sourceEntryId;
      setDirty(state);
    },

    setCompanionNotes(state, action: PayloadAction<{ instanceId: string; notes: string }>) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      comp.notes = action.payload.notes;
      setDirty(state);
    },

    // Phase 1.6: companion feats. Slots are derived from effective level via
    // CompanionService.computeFeatSlots; the slice just owns the assigned list.
    // Duplicate featIds are allowed (e.g. Toughness) so the UI can stack them.
    addCompanionFeat(state, action: PayloadAction<{ instanceId: string; feat: CompanionFeat }>) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      comp.feats.push(action.payload.feat);
      setDirty(state);
    },

    // Removes the feat at a specific index so duplicates (e.g. two Toughness
    // picks) can be removed independently.
    removeCompanionFeatAt(state, action: PayloadAction<{ instanceId: string; index: number }>) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { index } = action.payload;
      if (index < 0 || index >= comp.feats.length) return;
      comp.feats.splice(index, 1);
      setDirty(state);
    },

    // Toggle a trick on/off. Tricks are a set; no duplicates. The UI enforces
    // the known-tricks cap, not the slice.
    toggleCompanionTrick(state, action: PayloadAction<{ instanceId: string; trick: TrickName }>) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { trick } = action.payload;
      const idx = comp.tricks.indexOf(trick);
      if (idx === -1) comp.tricks.push(trick);
      else comp.tricks.splice(idx, 1);
      setDirty(state);
    },

    // Set skill ranks for a given skill. Passing 0 clears the key so the
    // companion's skillRanks map doesn't accumulate noise.
    setCompanionSkillRank(
      state,
      action: PayloadAction<{ instanceId: string; skill: string; ranks: number }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { skill, ranks } = action.payload;
      if (ranks <= 0) {
        delete comp.skillRanks[skill];
      } else {
        comp.skillRanks[skill] = ranks;
      }
      setDirty(state);
    },

    // Phase 1.7: long-form narrative. Kept separate from `notes` (short
    // handler's memo on the Identity tab) so the two surfaces don't overwrite
    // each other and the Notes tab has room to breathe.
    setCompanionBackground(
      state,
      action: PayloadAction<{ instanceId: string; background: string }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      comp.background = action.payload.background;
      setDirty(state);
    },

    setCompanionHDAbilityIncrease(
      state,
      action: PayloadAction<{
        instanceId: string;
        atLevel: number;
        ability: CompanionAbilityIncrease['ability'];
      }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const existing = comp.hdAbilityIncreases.find((i) => i.atLevel === action.payload.atLevel);
      if (existing) {
        existing.ability = action.payload.ability;
      } else {
        comp.hdAbilityIncreases.push({
          atLevel: action.payload.atLevel,
          ability: action.payload.ability,
        });
      }
      setDirty(state);
    },

    // Phase 1.7: applied templates. Companion-side mirror of the character's
    // template flow, but uses the canonical `AppliedTemplate` shape (plan
    // character-system-redesign.md § Template System Design). Removal and
    // update target by index to stay stable when a duplicate template is
    // applied (e.g. Half-Celestial + Half-Fiend on the same companion, or
    // two instances of the same HD-tiered template).
    addCompanionTemplate(
      state,
      action: PayloadAction<{ instanceId: string; template: AppliedTemplate }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      comp.appliedTemplates.push(action.payload.template);
      setDirty(state);
    },

    removeCompanionTemplateAt(state, action: PayloadAction<{ instanceId: string; index: number }>) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { index } = action.payload;
      if (index < 0 || index >= comp.appliedTemplates.length) return;
      comp.appliedTemplates.splice(index, 1);
      setDirty(state);
    },

    updateCompanionTemplateAt(
      state,
      action: PayloadAction<{
        instanceId: string;
        index: number;
        patch: Partial<AppliedTemplate>;
      }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { index, patch } = action.payload;
      if (index < 0 || index >= comp.appliedTemplates.length) return;
      comp.appliedTemplates[index] = { ...comp.appliedTemplates[index], ...patch };
      setDirty(state);
    },

    // Phase 1.7: companion equipment. Scoped to wondrous/magic-item-style
    // slots — weapons, rods, staves, and wands require the canGrasp pathway
    // and are deferred to a follow-up. Equipping an item populates two
    // places at once: the magicItems array (authoritative list) and the
    // equippedSlots map (slot → instanceId lookup). Swapping in a new item
    // automatically unequips whatever was in the slot previously, which
    // keeps the map tidy and matches how the body-shape table works (one
    // item per slot; ring is a single slot in the companion table even
    // though characters track left/right separately).
    equipCompanionMagicItem(
      state,
      action: PayloadAction<{
        instanceId: string;
        slot: ItemSlot;
        item: CharacterMagicItem;
      }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { slot, item } = action.payload;

      // Displace any existing item in this slot.
      const existingInstanceId = comp.equipment.equippedSlots[slot];
      if (existingInstanceId) {
        comp.equipment.magicItems = comp.equipment.magicItems.filter(
          (m) => m.instanceId !== existingInstanceId,
        );
      }

      // Ensure the new item carries the slot and equipped flag so downstream
      // readers don't have to cross-reference the record.
      const placed: CharacterMagicItem = {
        ...item,
        equipped: true,
        equippedSlot: slot === 'ring' ? 'ring_left' : (slot as Exclude<ItemSlot, 'ring'>),
      };
      comp.equipment.magicItems.push(placed);
      comp.equipment.equippedSlots[slot] = placed.instanceId;
      setDirty(state);
    },

    unequipCompanionMagicItem(
      state,
      action: PayloadAction<{ instanceId: string; slot: ItemSlot }>,
    ) {
      const comp = state.character.companions.find(
        (c) => c.instanceId === action.payload.instanceId,
      );
      if (!comp) return;
      const { slot } = action.payload;
      const instanceIdInSlot = comp.equipment.equippedSlots[slot];
      if (!instanceIdInSlot) return;
      comp.equipment.magicItems = comp.equipment.magicItems.filter(
        (m) => m.instanceId !== instanceIdInSlot,
      );
      delete comp.equipment.equippedSlots[slot];
      setDirty(state);
    },

    toggleFavoredClass(state, action: PayloadAction<string>) {
      const target = state.character.classes.classes.find(
        (c) => (c.id ?? c.name) === action.payload,
      );
      if (!target) return;
      const wasAlreadyFavored = target.isFavoredClass;
      // Clear favored (and stale FCB data) on all classes first
      for (const cls of state.character.classes.classes) {
        if (cls.isFavoredClass) {
          cls.isFavoredClass = false;
          cls.favoredClassBonuses = undefined;
        }
      }
      if (!wasAlreadyFavored) {
        target.isFavoredClass = true;
        if (!target.favoredClassBonuses) {
          target.favoredClassBonuses = [];
        }
      } else {
        target.favoredClassBonuses = undefined;
      }
      setDirty(state);
    },

    setFavoredClassBonuses(
      state,
      action: PayloadAction<{ id: string; selections: FavoredClassBonusSelection[] }>,
    ) {
      const cls = state.character.classes.classes.find(
        (c) => (c.id ?? c.name) === action.payload.id,
      );
      if (cls) {
        cls.favoredClassBonuses = action.payload.selections.filter((s) => s.level <= cls.level);
        setDirty(state);
      }
    },

    reorderClasses(state, action: PayloadAction<string[]>) {
      const map = new Map(state.character.classes.classes.map((c) => [c.id ?? c.name, c]));
      state.character.classes.classes = action.payload
        .map((id) => map.get(id))
        .filter(Boolean) as ClassEntry[];
      setDirty(state);
    },

    initLevelOrder(state) {
      const order: string[] = [];
      for (const cls of state.character.classes.classes) {
        // id is guaranteed by addClass; fall back only for legacy persisted
        // entries that pre-date this guarantee.
        const id = cls.id ?? cls.name;
        for (let i = 0; i < cls.level; i++) {
          order.push(id);
        }
      }
      state.character.classes.levelOrder = order;
      setDirty(state);
    },

    swapLevelSlot(state, action: PayloadAction<{ charLevel: number; newClassId: string }>) {
      const order = state.character.classes.levelOrder;
      if (!order) return;

      const { charLevel, newClassId } = action.payload;
      const idx = charLevel - 1;
      const oldClassId = order[idx];
      if (!oldClassId || oldClassId === newClassId) return;

      const oldCls = state.character.classes.classes.find((c) => (c.id ?? c.name) === oldClassId);
      const newCls = state.character.classes.classes.find((c) => (c.id ?? c.name) === newClassId);
      if (!oldCls || !newCls) return;

      order[idx] = newClassId;

      oldCls.level -= 1;
      newCls.level += 1;

      // Prune FCBs that are now beyond the reduced level
      if (oldCls.favoredClassBonuses) {
        oldCls.favoredClassBonuses = oldCls.favoredClassBonuses.filter(
          (s) => s.level <= oldCls.level,
        );
      }

      // Shrink spellcasting advancement arrays if the old class lost a level
      const oldAdv = oldCls.spellcastingAdvancement;
      if (oldAdv) {
        oldAdv.perLevel.length = oldCls.level;
      }

      // Grow spellcasting advancement arrays if the new class gained a level
      const newAdv = newCls.spellcastingAdvancement;
      if (newAdv) {
        if (newAdv.mode === 'single') {
          const template = newAdv.perLevel[newAdv.perLevel.length - 1] ?? { baseClassEntryId: '' };
          newAdv.perLevel.push({ ...template });
        } else {
          const template = newAdv.perLevel[newAdv.perLevel.length - 1] ?? {
            arcaneBaseClassEntryId: '',
            divineBaseClassEntryId: '',
          };
          newAdv.perLevel.push({ ...template });
        }
      }

      state.character.classes.totalLevel = state.character.classes.classes.reduce(
        (sum, c) => sum + c.level,
        0,
      );
      syncFeatSlotsFromClasses(state.character);
      syncLevelIncrementSlots(state.character);
      setDirty(state);
    },

    splitClass(
      state,
      action: PayloadAction<{ classId: string; firstRunLevel: number; newEntryId: string }>,
    ) {
      const { classId, firstRunLevel, newEntryId } = action.payload;
      const idx = state.character.classes.classes.findIndex((c) => (c.id ?? c.name) === classId);
      if (idx === -1) return;

      const original = state.character.classes.classes[idx];
      const totalLevel = original.level;
      const secondRunLevel = totalLevel - firstRunLevel;
      if (firstRunLevel < 1 || secondRunLevel < 1) return;

      // Mark the original as part of a split group (or reuse existing group)
      const groupId = original.splitGroup ?? newEntryId;
      original.splitGroup = groupId;
      original.level = firstRunLevel;

      // Prune FCBs beyond the new reduced level
      if (original.favoredClassBonuses) {
        original.favoredClassBonuses = original.favoredClassBonuses.filter(
          (s) => s.level <= firstRunLevel,
        );
      }

      // Split spellcasting advancement perLevel between the two runs
      let secondAdvancement: ClassEntry['spellcastingAdvancement'];
      const origAdv = original.spellcastingAdvancement;
      if (origAdv) {
        secondAdvancement = {
          mode: origAdv.mode,
          perLevel: origAdv.perLevel.slice(firstRunLevel) as typeof origAdv.perLevel,
        } as ClassEntry['spellcastingAdvancement'];
        origAdv.perLevel = origAdv.perLevel.slice(0, firstRunLevel) as typeof origAdv.perLevel;
      }

      // Split classChoices — choices taken at levels > firstRunLevel move to the second run
      let secondChoices: ClassEntry['classChoices'] = [];
      if (original.classChoices?.length) {
        secondChoices = original.classChoices
          .filter((c) => c.takenAtLevel > firstRunLevel)
          .map((c) => ({ ...c, takenAtLevel: c.takenAtLevel - firstRunLevel }));
        original.classChoices = original.classChoices.filter(
          (c) => c.takenAtLevel <= firstRunLevel,
        );
      }

      // Build the second entry as a shallow copy of the original, overriding level-specific data
      const secondEntry: ClassEntry = {
        ...original,
        id: newEntryId,
        splitGroup: groupId,
        level: secondRunLevel,
        hitDieResults: [],
        favoredClassBonuses: [],
        classChoices: secondChoices,
        spellcastingAdvancement: secondAdvancement,
        isFavoredClass: false,
      };

      // Insert the second card immediately after the first
      state.character.classes.classes.splice(idx + 1, 0, secondEntry);

      // Keep levelOrder in sync: replace the last (secondRunLevel) occurrences of classId
      // with the new entry's id
      if (state.character.classes.levelOrder) {
        let toReplace = secondRunLevel;
        for (let i = state.character.classes.levelOrder.length - 1; i >= 0 && toReplace > 0; i--) {
          if (state.character.classes.levelOrder[i] === classId) {
            state.character.classes.levelOrder[i] = newEntryId;
            toReplace--;
          }
        }
      }

      state.character.classes.totalLevel = state.character.classes.classes.reduce(
        (sum, c) => sum + c.level,
        0,
      );
      syncFeatSlotsFromClasses(state.character);
      syncLevelIncrementSlots(state.character);
      setDirty(state);
    },

    // ---- Templates ----

    addTemplate(state, action: PayloadAction<AppliedTemplate>) {
      // Ensure every template entry has a stable id so removeTemplate and
      // reorderTemplates can reliably target it by id.
      const stableId =
        action.payload.id ?? Math.random().toString(36).slice(2) + Date.now().toString(36);
      const template = { ...action.payload, id: stableId };
      if (template.isFreeGrant) {
        state.character.grantedBonuses.push({
          id: stableId,
          name: template.name,
          description: template.freeGrantNote ?? '',
          grantedBy: template.grantedBy ?? '',
        });
      } else {
        state.character.appliedTemplates.push(template);
      }
      setDirty(state);
    },

    removeTemplate(state, action: PayloadAction<string>) {
      const removedId = action.payload;
      state.character.appliedTemplates = state.character.appliedTemplates.filter(
        (t) => t.id !== removedId,
      );
      state.character.grantedBonuses = state.character.grantedBonuses.filter(
        (t) => t.id !== removedId,
      );

      // Sweep companions granted by this template.
      state.character.companions = (state.character.companions ?? []).filter(
        (c) => !(c.grantedBy.type === 'template' && c.grantedBy.templateId === removedId),
      );

      setDirty(state);
    },

    updateTemplate(state, action: PayloadAction<AppliedTemplate>) {
      if (action.payload.isFreeGrant) {
        const idx = state.character.grantedBonuses.findIndex((t) => t.id === action.payload.id);
        if (idx >= 0) {
          state.character.grantedBonuses[idx] = {
            id: action.payload.id ?? '',
            name: action.payload.name,
            description: action.payload.freeGrantNote ?? '',
            grantedBy: action.payload.grantedBy ?? '',
          };
          setDirty(state);
        }
      } else {
        const idx = state.character.appliedTemplates.findIndex((t) => t.id === action.payload.id);
        if (idx >= 0) {
          state.character.appliedTemplates[idx] = action.payload;
          setDirty(state);
        }
      }
    },

    reorderTemplates(state, action: PayloadAction<string[]>) {
      const map = new Map(state.character.appliedTemplates.map((t) => [t.id ?? t.name, t]));
      state.character.appliedTemplates = action.payload
        .map((id) => map.get(id))
        .filter(Boolean) as AppliedTemplate[];
      setDirty(state);
    },

    setTemplateAcquiredAtECL(
      state,
      action: PayloadAction<{ id: string; acquiredAtECL: number | undefined }>,
    ) {
      const t = state.character.appliedTemplates.find((t) => t.id === action.payload.id);
      if (t) {
        t.acquiredAtCharacterLevel = action.payload.acquiredAtECL;
        setDirty(state);
      }
    },

    resolveTemplateChoice(
      state,
      action: PayloadAction<{
        appliedTemplateId: string;
        templateDefinition: TemplateDefinition;
        choiceId: string;
        selectionId: string;
      }>,
    ) {
      const { appliedTemplateId, templateDefinition, choiceId, selectionId } = action.payload;
      const idx = state.character.appliedTemplates.findIndex((t) => t.id === appliedTemplateId);
      if (idx < 0) return;
      const applied = state.character.appliedTemplates[idx];
      const existingChoice = applied.templateChoices?.find((c) => c.choiceId === choiceId);
      if (existingChoice?.selection === selectionId) return;
      const { newTemplateChoices, newFeatures } = resolveTemplateChoicePure(
        templateDefinition,
        applied,
        choiceId,
        selectionId,
      );
      if (newTemplateChoices === applied.templateChoices && newFeatures === applied.features) {
        return;
      }
      state.character.appliedTemplates[idx] = {
        ...applied,
        templateChoices: newTemplateChoices,
        features: newFeatures,
      };
      setDirty(state);
    },

    // ---- Combat stats ----

    setCombatField(
      state,
      action: PayloadAction<{
        field:
          | 'currentHP'
          | 'nonlethalDamage'
          | 'tempHP'
          | 'maxHPOverride'
          | 'acMiscBonus'
          | 'saveFortMisc'
          | 'saveRefMisc'
          | 'saveWillMisc'
          | 'meleeAttackMisc'
          | 'rangedAttackMisc'
          | 'cmbMisc'
          | 'speedLand'
          | 'speedFly'
          | 'speedSwim'
          | 'speedClimb';
        value: number | undefined;
      }>,
    ) {
      const cs = state.character.combatStats;
      const { field, value } = action.payload;
      switch (field) {
        case 'currentHP':
          cs.hitPoints.current = value ?? 0;
          // Mark it deliberate, so a recalc cannot mistake a genuine 0 HP for
          // "never set" and snap the character back to full health.
          cs.hitPoints.currentInitialized = true;
          break;
        case 'nonlethalDamage':
          cs.hitPoints.nonlethal = value ?? 0;
          break;
        case 'tempHP':
          cs.hitPoints.temporary = value ?? 0;
          break;
        case 'maxHPOverride':
          // undefined clears the override — that is how the UI reverts to the
          // calculated value. Writing to hitPoints.other instead (as this once
          // did) was futile: the pipeline owns that field and overwrote the
          // user's entry on the very next recalculation.
          cs.hitPoints.manualMax = value ?? null;
          break;
        case 'acMiscBonus':
          cs.armorClass.misc = value ?? 0;
          break;
        case 'saveFortMisc':
          cs.savingThrows.fortitude.manualMisc = value ?? 0;
          break;
        case 'saveRefMisc':
          cs.savingThrows.reflex.manualMisc = value ?? 0;
          break;
        case 'saveWillMisc':
          cs.savingThrows.will.manualMisc = value ?? 0;
          break;
        case 'meleeAttackMisc':
          cs.attackBonuses.miscMods.melee = [
            { value: value ?? 0, source: 'misc', type: BonusType.UNTYPED },
          ];
          break;
        case 'rangedAttackMisc':
          cs.attackBonuses.miscMods.ranged = [
            { value: value ?? 0, source: 'misc', type: BonusType.UNTYPED },
          ];
          break;
        case 'cmbMisc':
          cs.combatManeuver.bonus.miscMods = [
            { value: value ?? 0, source: 'misc', type: BonusType.UNTYPED },
          ];
          break;
        case 'speedLand':
          cs.movement.base = value ?? 30;
          cs.movement.current = value ?? 30;
          break;
        case 'speedFly':
          cs.movement.fly = value ?? 0;
          break;
        case 'speedSwim':
          cs.movement.swim = value ?? 0;
          break;
        case 'speedClimb':
          cs.movement.climb = value ?? 0;
          break;
      }
      setDirty(state);
    },

    // ---- Skills ----

    setSkillEntry(
      state,
      action: PayloadAction<{ skillKey: string; entry: { ranks: number; misc: number } }>,
    ) {
      const skillsMap = state.character.skills as Record<string, { ranks: number; misc: number }>;
      const skill = skillsMap[action.payload.skillKey];
      if (skill && typeof skill === 'object' && 'ranks' in skill) {
        skill.ranks = action.payload.entry.ranks;
        skill.misc = action.payload.entry.misc;
      } else {
        // New specialty key (e.g. "craft (cooking)") — create the entry
        skillsMap[action.payload.skillKey] = {
          ranks: action.payload.entry.ranks,
          misc: action.payload.entry.misc,
        };
      }
      setDirty(state);
    },

    removeSkillEntry(state, action: PayloadAction<string>) {
      const skill = (state.character.skills as Record<string, { ranks: number; misc: number }>)[
        action.payload
      ];
      if (skill && typeof skill === 'object' && 'ranks' in skill) {
        skill.ranks = 0;
        skill.misc = 0;
        setDirty(state);
      }
    },

    // ---- Traits ----

    addTrait(state, action: PayloadAction<CharacterTrait>) {
      state.character.traits.traits.push(action.payload);
      setDirty(state);
    },

    removeTrait(state, action: PayloadAction<string>) {
      state.character.traits.traits = state.character.traits.traits.filter(
        (t) => (t.id ?? t.traitId) !== action.payload,
      );
      setDirty(state);
    },

    // ---- Flaws ----

    addFlaw(state, action: PayloadAction<CharacterFlaw>) {
      state.character.flaws.flaws.push(action.payload);
      syncFeatSlotsFromClasses(state.character);
      setDirty(state);
    },

    removeFlaw(state, action: PayloadAction<string>) {
      state.character.flaws.flaws = state.character.flaws.flaws.filter(
        (f) => f.flawId !== action.payload,
      );
      syncFeatSlotsFromClasses(state.character);
      setDirty(state);
    },

    // ---- Feats ----

    syncFeatSlots(state) {
      syncFeatSlotsFromClasses(state.character);
      setDirty(state);
    },

    addFeatSlot(
      state,
      action: PayloadAction<{
        id: string;
        source: 'racial' | 'level' | 'bonus' | 'mythic';
        availableAtLevel: number;
        availableAt: string;
        sourceLabel?: string;
      }>,
    ) {
      // Bonus feat slots are stored as empty CharacterFeat entries (featId = '')
      // so the slot displays in the UI as an empty assignable slot
      const slot = action.payload;
      state.character.feats.feats.push({
        featId: '',
        name: '',
        source: makeFeatSource(slot.source, slot.availableAtLevel),
        grantedAtLevel: slot.availableAtLevel,
        active: true,
        choices: {},
        ...(slot.sourceLabel ? { sourceLabel: slot.sourceLabel } : {}),
      });
      state.character.feats.feats.sort((a, b) => a.grantedAtLevel - b.grantedAtLevel);
      setDirty(state);
    },

    removeFeatSlot(state, action: PayloadAction<string>) {
      // action.payload is the slot id, which is exactly what f.source stores
      state.character.feats.feats = state.character.feats.feats.filter(
        (f) => f.source !== action.payload,
      );
      setDirty(state);
    },

    assignFeat(
      state,
      action: PayloadAction<{
        slotId: string;
        featId: string;
        featName: string;
        sourceLabel?: string;
      }>,
    ) {
      // slotId is "{source}_{level}" ("level_3"), or the composite class key
      // "class:{classId}:{featureSlug}:{classLevel}".
      const slotId = action.payload.slotId;
      const classSlot = parseClassFeatSlotId(slotId);
      // grantedAtLevel is a character level everywhere it's consumed, so a
      // class slot resolves its class level through the level order.
      const grantedAtLevel = classSlot
        ? (characterLevelForClassLevel(
            classSlot.classId,
            classSlot.classLevel,
            state.character.classes.levelOrder,
          ) ?? classSlot.classLevel)
        : parseInt(slotId.split('_').pop() ?? '', 10);
      const existing = state.character.feats.feats.find((f) => f.source === slotId);
      if (existing) {
        existing.featId = action.payload.featId;
        existing.name = action.payload.featName;
        if (action.payload.sourceLabel) existing.sourceLabel = action.payload.sourceLabel;
      } else {
        state.character.feats.feats.push({
          featId: action.payload.featId,
          name: action.payload.featName,
          source: action.payload.slotId,
          grantedAtLevel,
          active: true,
          choices: {},
          ...(action.payload.sourceLabel ? { sourceLabel: action.payload.sourceLabel } : {}),
        });
      }
      setDirty(state);
    },

    unassignFeat(state, action: PayloadAction<string>) {
      // action.payload is slotId = "{source}_{level}" e.g. "level_3"
      // f.source already contains the full slotId string, so compare directly
      const feat = state.character.feats.feats.find((f) => f.source === action.payload);
      if (feat) {
        feat.featId = '';
        feat.name = '';
      }
      setDirty(state);
    },

    setFeatChoices(
      state,
      action: PayloadAction<{ slotId: string; choices: Record<string, string> }>,
    ) {
      const feat = state.character.feats.feats.find((f) => f.source === action.payload.slotId);
      if (feat) {
        feat.choices = action.payload.choices;
        setDirty(state);
      }
    },

    toggleFeatPrereqOverride(state, action: PayloadAction<string>) {
      const feat = state.character.feats.feats.find(
        (f) => f.source === action.payload || f.source + '_' + f.grantedAtLevel === action.payload,
      );
      if (feat) {
        feat.prereqOverride = !feat.prereqOverride;
        setDirty(state);
      }
    },

    // ---- Spellcasting ----

    addSpellcastingPool(state, action: PayloadAction<SpellcastingPool>) {
      state.character.spellcasting.pools.push(action.payload);
      setDirty(state);
    },

    removeSpellcastingPool(state, action: PayloadAction<string>) {
      state.character.spellcasting.pools = state.character.spellcasting.pools.filter(
        (p) => p.id !== action.payload,
      );
      setDirty(state);
    },

    updatePoolCastingAbility(state, action: PayloadAction<{ poolId: string; ability: string }>) {
      const pool = state.character.spellcasting.pools.find((p) => p.id === action.payload.poolId);
      if (pool) {
        pool.spellAbility = action.payload.ability.toUpperCase() as typeof pool.spellAbility;
        setDirty(state);
      }
    },

    setSpellsPerDayMisc(
      state,
      action: PayloadAction<{ poolId: string; spellLevel: number; value: number }>,
    ) {
      const pool = state.character.spellcasting.pools.find((p) => p.id === action.payload.poolId);
      if (pool) {
        pool.spellsPerDay.misc[action.payload.spellLevel] = action.payload.value;
        setDirty(state);
      }
    },

    // ---- Equipment ----

    addEquipment(state, action: PayloadAction<EditorEquipmentItem>) {
      if (!state.character.editorEquipment) state.character.editorEquipment = [];
      state.character.editorEquipment.push(action.payload);
      state.character = ModifierPipelineService.recalculate(state.character);
      setDirty(state);
    },

    removeEquipment(state, action: PayloadAction<string>) {
      if (state.character.editorEquipment) {
        state.character.editorEquipment = state.character.editorEquipment.filter(
          (e) => e.id !== action.payload,
        );
        state.character = ModifierPipelineService.recalculate(state.character);
        setDirty(state);
      }
    },

    updateEquipment(state, action: PayloadAction<EditorEquipmentItem>) {
      if (state.character.editorEquipment) {
        const idx = state.character.editorEquipment.findIndex((e) => e.id === action.payload.id);
        if (idx >= 0) {
          state.character.editorEquipment[idx] = action.payload;
          state.character = ModifierPipelineService.recalculate(state.character);
          setDirty(state);
        }
      }
    },

    assignEquipmentSlot(state, action: PayloadAction<{ id: string; slot: EditorEquippedSlot }>) {
      const item = state.character.editorEquipment?.find((e) => e.id === action.payload.id);
      if (item) {
        item.slot = action.payload.slot;
        item.containerId = undefined;
        item.unequippedFromSlot = undefined;
        state.character = ModifierPipelineService.recalculate(state.character);
        setDirty(state);
      }
    },

    unassignEquipmentSlot(state, action: PayloadAction<string>) {
      const item = state.character.editorEquipment?.find((e) => e.id === action.payload);
      if (item) {
        item.unequippedFromSlot = item.slot;
        const firstContainer = state.character.editorEquipment?.find(
          (e) => e.isContainer && !e.slot,
        );
        if (firstContainer) {
          item.containerId = firstContainer.id;
        }
        item.slot = undefined;
        state.character = ModifierPipelineService.recalculate(state.character);
        setDirty(state);
      }
    },

    reequipFromContainer(state, action: PayloadAction<string>) {
      const item = state.character.editorEquipment?.find((e) => e.id === action.payload);
      if (!item?.unequippedFromSlot) return;
      const targetSlot = item.unequippedFromSlot;
      // Displace anything currently in that slot back into a container
      const displaced = state.character.editorEquipment?.find(
        (e) => e.slot === targetSlot && e.id !== item.id,
      );
      if (displaced) {
        const firstContainer = state.character.editorEquipment?.find(
          (e) => e.isContainer && !e.slot && e.id !== item.id,
        );
        displaced.slot = undefined;
        if (firstContainer) {
          displaced.containerId = firstContainer.id;
        }
      }
      item.slot = targetSlot;
      item.unequippedFromSlot = undefined;
      item.containerId = undefined;
      state.character = ModifierPipelineService.recalculate(state.character);
      setDirty(state);
    },

    assignEquipmentContainer(state, action: PayloadAction<{ id: string; containerId: string }>) {
      const item = state.character.editorEquipment?.find((e) => e.id === action.payload.id);
      if (item) {
        item.containerId = action.payload.containerId;
        item.slot = undefined;
        item.isOrbiting = false;
        state.character = ModifierPipelineService.recalculate(state.character);
        setDirty(state);
      }
    },

    // ---- Eidolons ----

    addEidolon(
      state,
      action: PayloadAction<{
        classEntryId: string;
        edition: EidolonEdition;
        baseForm: EidolonForm;
        subtype?: EidolonSubtype;
        name?: string;
      }>,
    ) {
      // Make sure the owner class entry exists.
      const owner = state.character.classes.classes.find(
        (c) => c.id === action.payload.classEntryId,
      );
      if (!owner) return;
      const id = `eidolon-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      const newEidolon: DraftEidolon = {
        id,
        name: action.payload.name?.trim() || 'Eidolon',
        summonerClassEntryId: action.payload.classEntryId,
        edition: action.payload.edition,
        baseForm: action.payload.baseForm,
        subtype: action.payload.subtype,
        selectedEvolutions: [],
      };
      state.character.eidolons.push(newEidolon);
      setDirty(state);
    },

    removeEidolon(state, action: PayloadAction<string>) {
      const before = state.character.eidolons.length;
      state.character.eidolons = state.character.eidolons.filter((e) => e.id !== action.payload);
      if (state.character.eidolons.length !== before) setDirty(state);
    },

    renameEidolon(state, action: PayloadAction<{ eidolonId: string; name: string }>) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (eid) {
        eid.name = action.payload.name;
        setDirty(state);
      }
    },

    setEidolonBaseForm(
      state,
      action: PayloadAction<{
        eidolonId: string;
        baseForm: EidolonForm;
        removeEvolutionInstanceIds?: string[];
      }>,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      eid.baseForm = action.payload.baseForm;
      if (
        action.payload.removeEvolutionInstanceIds &&
        action.payload.removeEvolutionInstanceIds.length > 0
      ) {
        const toRemove = new Set(action.payload.removeEvolutionInstanceIds);
        eid.selectedEvolutions = eid.selectedEvolutions.filter((s) => !toRemove.has(s.instanceId));
      }
      setDirty(state);
    },

    setEidolonSubtype(
      state,
      action: PayloadAction<{
        eidolonId: string;
        subtype: EidolonSubtype | undefined;
        removeEvolutionInstanceIds?: string[];
      }>,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      eid.subtype = action.payload.subtype;
      if (
        action.payload.removeEvolutionInstanceIds &&
        action.payload.removeEvolutionInstanceIds.length > 0
      ) {
        const toRemove = new Set(action.payload.removeEvolutionInstanceIds);
        eid.selectedEvolutions = eid.selectedEvolutions.filter((s) => !toRemove.has(s.instanceId));
      }
      setDirty(state);
    },

    addSelectedEvolution(
      state,
      action: PayloadAction<{
        eidolonId: string;
        evolutionId: string;
        metadata?: SelectedEvolutionMetadata;
      }>,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      // Defense-in-depth: 30 is far beyond any real EP budget (largest pool ~30 at
      // level 20 with all extras, but every evolution costs at least 1 pt, so
      // ≥ 30 selections is impossible in a valid character).
      if (eid.selectedEvolutions.length >= 30) return;
      const instanceId = `evo-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      eid.selectedEvolutions.push({
        instanceId,
        evolutionId: action.payload.evolutionId,
        metadata: action.payload.metadata,
      });
      setDirty(state);
    },

    removeSelectedEvolution(
      state,
      action: PayloadAction<{ eidolonId: string; instanceId: string }>,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      const before = eid.selectedEvolutions.length;
      eid.selectedEvolutions = eid.selectedEvolutions.filter(
        (s) => s.instanceId !== action.payload.instanceId,
      );
      if (eid.selectedEvolutions.length !== before) setDirty(state);
    },

    updateEvolutionMetadata(
      state,
      action: PayloadAction<{
        eidolonId: string;
        instanceId: string;
        metadata?: SelectedEvolutionMetadata;
      }>,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      const sel = eid.selectedEvolutions.find((s) => s.instanceId === action.payload.instanceId);
      if (sel) {
        sel.metadata = action.payload.metadata;
        setDirty(state);
      }
    },

    setEidolonPoolOverride(
      state,
      action: PayloadAction<
        { eidolonId: string; clear: true } | { eidolonId: string; value: number; note: string }
      >,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      if ('clear' in action.payload) {
        eid.poolOverride = undefined;
      } else {
        eid.poolOverride = { value: action.payload.value, note: action.payload.note };
      }
      setDirty(state);
    },

    // ---- Broodmaster shared evolutions (live on the DraftClassEntry) ----

    setBroodmasterShared(
      state,
      action: PayloadAction<{
        classEntryId: string;
        evolutionId: string;
        metadata?: SelectedEvolutionMetadata;
      }>,
    ) {
      const cls = state.character.classes.classes.find((c) => c.id === action.payload.classEntryId);
      if (!cls) return;
      if (!cls.summonerBroodmaster) {
        cls.summonerBroodmaster = { sharedEvolutions: [] };
      }
      const instanceId = `brood-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      cls.summonerBroodmaster.sharedEvolutions.push({
        instanceId,
        evolutionId: action.payload.evolutionId,
        metadata: action.payload.metadata,
      });
      setDirty(state);
    },

    removeBroodmasterShared(
      state,
      action: PayloadAction<{ classEntryId: string; instanceId: string }>,
    ) {
      const cls = state.character.classes.classes.find((c) => c.id === action.payload.classEntryId);
      if (!cls?.summonerBroodmaster) return;
      const before = cls.summonerBroodmaster.sharedEvolutions.length;
      cls.summonerBroodmaster.sharedEvolutions = cls.summonerBroodmaster.sharedEvolutions.filter(
        (s) => s.instanceId !== action.payload.instanceId,
      );
      if (cls.summonerBroodmaster.sharedEvolutions.length !== before) setDirty(state);
    },

    // ---- Aspect / Greater Aspect (live on the DraftEidolon) ----

    setAspectDivert(state, action: PayloadAction<{ eidolonId: string; divertedPoints: number }>) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      if (!eid.aspectTransfer) {
        eid.aspectTransfer = { divertedPoints: 0, summonerEvolutions: [] };
      }
      // Clamp to [0, 6]. The absolute maximum is 6 (Greater Aspect at L18).
      // Aspect (L10) caps at 2, but the UI enforces that; the reducer uses the
      // game-wide ceiling so it remains valid for both abilities without knowing
      // which one the summoner has.
      eid.aspectTransfer.divertedPoints = Math.min(6, Math.max(0, action.payload.divertedPoints));
      setDirty(state);
    },

    addSummonerAspectEvolution(
      state,
      action: PayloadAction<{
        eidolonId: string;
        evolutionId: string;
        metadata?: SelectedEvolutionMetadata;
      }>,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid) return;
      if (!eid.aspectTransfer) {
        eid.aspectTransfer = { divertedPoints: 0, summonerEvolutions: [] };
      }
      const instanceId = `asp-${Date.now()}-${Math.floor(Math.random() * 10000)}`;
      eid.aspectTransfer.summonerEvolutions.push({
        instanceId,
        evolutionId: action.payload.evolutionId,
        metadata: action.payload.metadata,
      });
      setDirty(state);
    },

    removeSummonerAspectEvolution(
      state,
      action: PayloadAction<{ eidolonId: string; instanceId: string }>,
    ) {
      const eid = state.character.eidolons.find((e) => e.id === action.payload.eidolonId);
      if (!eid?.aspectTransfer) return;
      const before = eid.aspectTransfer.summonerEvolutions.length;
      eid.aspectTransfer.summonerEvolutions = eid.aspectTransfer.summonerEvolutions.filter(
        (s) => s.instanceId !== action.payload.instanceId,
      );
      if (eid.aspectTransfer.summonerEvolutions.length !== before) setDirty(state);
    },

    // ---- Notes ----

    setNotes(state, action: PayloadAction<string>) {
      state.character.info.notes = action.payload;
      setDirty(state);
    },

    // Legacy aliases — kept so existing callers compile unchanged
    setCharacterNotes(state, action: PayloadAction<string>) {
      state.character.info.notes = action.payload;
      setDirty(state);
    },
  },
});

export const {
  loadCharacter,
  resetDraft,
  setActiveTab,
  markDirty,
  setSaving,
  setSaveError,
  markSaved,
  applyComputedStats,
  setValidationWarnings,
  acknowledgeWarning,
  clearValidation,
  setName,
  setPlayer,
  setRace,
  setRacialFlexChoice,
  upsertRacialChoice,
  toggleAlternateRacialTrait,
  setAlignment,
  setDeity,
  setGender,
  setAge,
  setHeight,
  setWeight,
  setHair,
  setEyes,
  setSkin,
  setBackground,
  setPortrait,
  setAbilityBase,
  setAbilityInherent,
  addOtherBonus,
  removeOtherBonus,
  updateOtherBonus,
  setManualFeatureBonus,
  clearManualFeatureBonus,
  setLevelIncrementAbility,
  setLevelIncrementSlots,
  addClass,
  removeClass,
  updateClassLevel,
  setClassHitDie,
  setClassHitDiceAll,
  updateClassArchetype,
  addClassArchetype,
  updateClassSpellcastingAdvancement,
  upsertClassChoice,
  toggleClassPrereqOverride,
  setAdvancesCompanionOf,
  addCompanion,
  removeCompanion,
  renameCompanion,
  updateCompanionEffectiveLevel,
  removeCompanionsGrantedByClass,
  setCompanionAbilityOverride,
  setCompanionHP,
  swapCompanionForm,
  setCompanionNotes,
  addCompanionFeat,
  removeCompanionFeatAt,
  toggleCompanionTrick,
  setCompanionSkillRank,
  setCompanionBackground,
  setCompanionHDAbilityIncrease,
  addCompanionTemplate,
  removeCompanionTemplateAt,
  updateCompanionTemplateAt,
  equipCompanionMagicItem,
  unequipCompanionMagicItem,
  toggleFavoredClass,
  setFavoredClassBonuses,
  reorderClasses,
  initLevelOrder,
  swapLevelSlot,
  splitClass,
  addTemplate,
  removeTemplate,
  updateTemplate,
  reorderTemplates,
  setTemplateAcquiredAtECL,
  resolveTemplateChoice,
  setCombatField,
  setSkillEntry,
  removeSkillEntry,
  addTrait,
  removeTrait,
  addFlaw,
  removeFlaw,
  syncFeatSlots,
  addFeatSlot,
  removeFeatSlot,
  assignFeat,
  unassignFeat,
  setFeatChoices,
  toggleFeatPrereqOverride,
  addSpellcastingPool,
  removeSpellcastingPool,
  updatePoolCastingAbility,
  setSpellsPerDayMisc,
  addEquipment,
  removeEquipment,
  updateEquipment,
  assignEquipmentSlot,
  unassignEquipmentSlot,
  reequipFromContainer,
  assignEquipmentContainer,
  addEidolon,
  removeEidolon,
  renameEidolon,
  setEidolonBaseForm,
  setEidolonSubtype,
  addSelectedEvolution,
  removeSelectedEvolution,
  updateEvolutionMetadata,
  setEidolonPoolOverride,
  setBroodmasterShared,
  removeBroodmasterShared,
  setAspectDivert,
  addSummonerAspectEvolution,
  removeSummonerAspectEvolution,
  setNotes,
  setCharacterNotes,
} = characterEntrySlice.actions;

export default characterEntrySlice.reducer;
