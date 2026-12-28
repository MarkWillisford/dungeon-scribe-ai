import React, { useMemo, useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet } from 'react-native';
import { useTheme } from '@/hooks/useTheme';
import { useAppDispatch, useAppSelector } from '@/store/hooks';
import { setCombatField } from '@/store/slices/characterEntrySlice';
import { AutoComputedValue } from '@/components/ui/AutoComputedValue';
import { ModifierPipelineService } from '@/services/ModifierPipelineService';
import { HitDiceService } from '@/services/HitDiceService';
import { BonusType } from '@/types/base';

// ---- Helpers ----

function fmtSign(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

const BONUS_TYPE_LABELS: Partial<Record<BonusType, string>> = {
  [BonusType.RESISTANCE]: 'Resist',
  [BonusType.MORALE]: 'Morale',
  [BonusType.LUCK]: 'Luck',
  [BonusType.SACRED]: 'Sacred',
  [BonusType.PROFANE]: 'Profane',
  [BonusType.INSIGHT]: 'Insight',
  [BonusType.COMPETENCE]: 'Compet.',
  [BonusType.CIRCUMSTANCE]: 'Circ.',
  [BonusType.ALCHEMICAL]: 'Alchm.',
  [BonusType.DODGE]: 'Dodge',
};

interface SaveBonusRow {
  type: BonusType;
  label: string;
  value: number;
  unverified: boolean;
  conditional: boolean;
}

export function getSaveBonusRows(
  allSaveBreakdown: ReturnType<typeof ModifierPipelineService.getBreakdown>,
  specificBreakdown: ReturnType<typeof ModifierPipelineService.getBreakdown>,
): SaveBonusRow[] {
  // Merge contributions from save.all and save-specific target, take max per type
  const byType = new Map<BonusType, { total: number; unverified: boolean; conditional: boolean }>();
  for (const b of [...allSaveBreakdown.bonuses, ...specificBreakdown.bonuses]) {
    if (!b.stacked) continue;
    if (b.source === 'Manual') continue; // shown in the editable Misc field, not as a bonus row
    const existing = byType.get(b.type) ?? { total: 0, unverified: false, conditional: false };
    byType.set(b.type, {
      total: existing.total + b.value,
      unverified:
        existing.unverified ||
        b.verificationStatus === 'needs_review' ||
        b.verificationStatus === 'stub',
      conditional: existing.conditional || b.conditional,
    });
  }
  return Array.from(byType.entries())
    .filter(([, v]) => v.total !== 0)
    .map(([bt, { total, unverified, conditional }]) => ({
      type: bt,
      label: BONUS_TYPE_LABELS[bt] ?? bt,
      value: total,
      unverified,
      conditional,
    }));
}

// ---- Numeric inline input ----

interface NumInputProps {
  value: number | undefined;
  onCommit: (n: number | undefined) => void;
  placeholder?: string;
  width?: number;
  signed?: boolean;
}

function NumInput({
  value,
  onCommit,
  placeholder = '0',
  width = 52,
  signed = false,
}: NumInputProps) {
  const { colors, isDark } = useTheme();
  const [localText, setLocalText] = useState<string>('');
  const [focused, setFocused] = useState(false);

  // While focused: show the locally buffered text (allows clearing mid-type without committing).
  // While blurred: show the externally controlled value.
  const displayValue = focused ? localText : value !== undefined ? String(value) : '';

  return (
    <TextInput
      value={displayValue}
      onFocus={() => {
        setFocused(true);
        setLocalText(value !== undefined ? String(value) : '');
      }}
      onChangeText={(t) => {
        setLocalText(t);
        if (t === '' || t === '-') return; // don't commit while clearing
        const n = parseInt(t, 10);
        if (!isNaN(n)) onCommit(n);
      }}
      onBlur={() => {
        setFocused(false);
        if (localText === '' || localText === '-') {
          onCommit(undefined); // cleared — signal to parent (e.g., reset to auto)
        }
      }}
      keyboardType={signed ? 'numbers-and-punctuation' : 'number-pad'}
      selectTextOnFocus
      placeholder={placeholder}
      placeholderTextColor={colors.text.tertiary}
      style={[
        styles.numInput,
        {
          width,
          color: colors.text.primary,
          borderColor: colors.border.DEFAULT,
          backgroundColor: isDark ? colors.bg.tertiary : colors.bg.secondary,
        },
      ]}
    />
  );
}

// ---- Section panel ----

interface PanelProps {
  title: string;
  children: React.ReactNode;
}

function Panel({ title, children }: PanelProps) {
  const { colors, fantasy, isDark } = useTheme();
  return (
    <View
      style={[
        styles.panel,
        {
          backgroundColor: isDark ? colors.bg.secondary : colors.bg.primary,
          borderColor: colors.border.DEFAULT,
        },
      ]}
    >
      <Text style={[styles.panelTitle, { color: isDark ? fantasy.gold : fantasy.darkWood }]}>
        {title}
      </Text>
      {children}
    </View>
  );
}

// ---- Main section ----

type CombatFieldKey =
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

export function CombatStatsSection() {
  const { colors } = useTheme();
  const dispatch = useAppDispatch();
  const character = useAppSelector((state) => state.characterEntry.character);
  const cs = character.combatStats;

  const saveBreakdowns = useMemo(
    () => ({
      all: ModifierPipelineService.getBreakdown(character, 'save.all'),
      fort: ModifierPipelineService.getBreakdown(character, 'save.fortitude'),
      ref: ModifierPipelineService.getBreakdown(character, 'save.reflex'),
      will: ModifierPipelineService.getBreakdown(character, 'save.will'),
    }),
    [character],
  );

  const set = (field: CombatFieldKey, value: number | undefined) =>
    dispatch(setCombatField({ field, value }));

  const babArray = cs.attackBonuses.baseAttack;
  const babString = babArray.length > 0 ? babArray.map(fmtSign).join('/') : '+0';

  const strMod = cs.attackBonuses.strengthMod;
  const dexMod = cs.armorClass.dexterity;
  const baseFort = cs.savingThrows.fortitude.base;
  const baseRef = cs.savingThrows.reflex.base;
  const baseWill = cs.savingThrows.will.base;
  const conMod = cs.savingThrows.fortitude.ability;
  const wisMod = cs.savingThrows.will.ability;

  const totalFort = cs.savingThrows.fortitude.total;
  const totalRef = cs.savingThrows.reflex.total;
  const totalWill = cs.savingThrows.will.total;

  // Max HP: the pipeline stores the computed value, but the user can pin an
  // override on top of it. Showing what they would revert TO is the whole point
  // of the revert affordance, so compute it from the same helper the pipeline uses.
  const hpOverridden = cs.hitPoints.manualMax != null;
  const calculatedMaxHP = HitDiceService.calculatedMax(cs.hitPoints, character.classes.totalLevel);
  const hpBreakdown = [
    `${cs.hitPoints.base} from hit dice`,
    `${fmtSign(cs.hitPoints.constitution)} Con`,
    cs.hitPoints.favoredClass ? `${fmtSign(cs.hitPoints.favoredClass)} favored class` : null,
    cs.hitPoints.other ? `${fmtSign(cs.hitPoints.other)} other` : null,
  ]
    .filter(Boolean)
    .join(' ');

  const meleeMisc = cs.attackBonuses.miscMods.melee[0]?.value ?? 0;
  const rangedMisc = cs.attackBonuses.miscMods.ranged[0]?.value ?? 0;
  const cmbMisc = cs.combatManeuver.bonus.miscMods[0]?.value ?? 0;

  const totalMelee = cs.attackBonuses.meleeTotal;
  const totalRanged = cs.attackBonuses.rangedTotal;
  const totalCMB = cs.combatManeuver.bonus.total;
  const totalCMD = cs.combatManeuver.defense.total;

  return (
    <View style={styles.container}>
      {/* Hit Points */}
      <Panel title="Hit Points">
        <View style={styles.row}>
          <Text style={styles.fieldLabel}>Max HP</Text>
          <NumInput
            value={hpOverridden ? (cs.hitPoints.manualMax ?? calculatedMaxHP) : calculatedMaxHP}
            onCommit={(n) => set('maxHPOverride', n)}
            width={64}
          />
          <Text style={styles.fieldLabel}>Current</Text>
          <NumInput
            value={cs.hitPoints.current}
            onCommit={(n) => set('currentHP', n ?? 0)}
            width={64}
          />
        </View>
        <View style={styles.row}>
          {hpOverridden ? (
            <Pressable
              onPress={() => set('maxHPOverride', undefined)}
              accessibilityRole="button"
              accessibilityLabel="Revert max HP to the calculated value"
              hitSlop={6}
            >
              <Text style={[styles.hpBreakdown, { color: colors.text.accent }]}>
                {`↺ Revert to calculated (${calculatedMaxHP})`}
              </Text>
            </Pressable>
          ) : (
            <Text style={[styles.hpBreakdown, { color: colors.text.tertiary }]}>{hpBreakdown}</Text>
          )}
        </View>
        <View style={styles.row}>
          <Text style={styles.fieldLabel}>Nonlethal</Text>
          <NumInput
            value={cs.hitPoints.nonlethal}
            onCommit={(n) => set('nonlethalDamage', n ?? 0)}
            width={56}
          />
          <Text style={styles.fieldLabel}>Temp HP</Text>
          <NumInput
            value={cs.hitPoints.temporary}
            onCommit={(n) => set('tempHP', n ?? 0)}
            width={56}
          />
        </View>
      </Panel>

      {/* Armor Class */}
      <Panel title="Armor Class">
        <View style={styles.row}>
          <AutoComputedValue value={String(cs.armorClass.total)} label="Total" />
          <AutoComputedValue value={String(cs.armorClass.touch)} label="Touch" />
          <AutoComputedValue value={String(cs.armorClass.flatFooted)} label="Flat-footed" />
        </View>
        <Text style={styles.saveBreak}>
          {`10 + armor ${cs.armorClass.armor} + shield ${cs.armorClass.shield} + dex ${fmtSign(dexMod)}` +
            (cs.armorClass.natural ? ` + nat ${cs.armorClass.natural}` : '') +
            (cs.armorClass.deflection ? ` + defl ${cs.armorClass.deflection}` : '') +
            (cs.armorClass.dodge ? ` + dodge ${cs.armorClass.dodge}` : '') +
            (cs.armorClass.size ? ` + size ${fmtSign(cs.armorClass.size)}` : '') +
            (cs.armorClass.misc ? ` + misc ${fmtSign(cs.armorClass.misc)}` : '')}
        </Text>
        <View style={styles.row}>
          <Text style={styles.fieldLabel}>Misc AC bonus</Text>
          <NumInput
            value={cs.armorClass.misc}
            onCommit={(n) => set('acMiscBonus', n ?? 0)}
            signed
            width={56}
          />
        </View>
      </Panel>

      {/* Saving Throws */}
      <Panel title="Saving Throws">
        <View style={styles.saveRow}>
          <View style={styles.saveCol}>
            <AutoComputedValue value={fmtSign(totalFort)} label="Fort total" />
            <Text style={styles.saveBreak}>
              base {fmtSign(baseFort)} + CON {fmtSign(conMod)}
            </Text>
            {getSaveBonusRows(saveBreakdowns.all, saveBreakdowns.fort).map((row) => (
              <View key={row.type} style={styles.miscRow}>
                <Text style={styles.miscLabel}>
                  {row.label}
                  {row.conditional ? ' (cond.)' : ''}
                  {row.unverified ? ' (unverified)' : ''}
                </Text>
                <AutoComputedValue value={fmtSign(row.value)} />
              </View>
            ))}
            <View style={styles.miscRow}>
              <Text style={styles.miscLabel}>Misc</Text>
              <NumInput
                value={cs.savingThrows.fortitude.manualMisc}
                onCommit={(n) => set('saveFortMisc', n ?? 0)}
                signed
                width={52}
              />
            </View>
          </View>

          <View style={styles.saveCol}>
            <AutoComputedValue value={fmtSign(totalRef)} label="Ref total" />
            <Text style={styles.saveBreak}>
              base {fmtSign(baseRef)} + DEX {fmtSign(dexMod)}
            </Text>
            {getSaveBonusRows(saveBreakdowns.all, saveBreakdowns.ref).map((row) => (
              <View key={row.type} style={styles.miscRow}>
                <Text style={styles.miscLabel}>
                  {row.label}
                  {row.conditional ? ' (cond.)' : ''}
                  {row.unverified ? ' (unverified)' : ''}
                </Text>
                <AutoComputedValue value={fmtSign(row.value)} />
              </View>
            ))}
            <View style={styles.miscRow}>
              <Text style={styles.miscLabel}>Misc</Text>
              <NumInput
                value={cs.savingThrows.reflex.manualMisc}
                onCommit={(n) => set('saveRefMisc', n ?? 0)}
                signed
                width={52}
              />
            </View>
          </View>

          <View style={styles.saveCol}>
            <AutoComputedValue value={fmtSign(totalWill)} label="Will total" />
            <Text style={styles.saveBreak}>
              base {fmtSign(baseWill)} + WIS {fmtSign(wisMod)}
            </Text>
            {getSaveBonusRows(saveBreakdowns.all, saveBreakdowns.will).map((row) => (
              <View key={row.type} style={styles.miscRow}>
                <Text style={styles.miscLabel}>
                  {row.label}
                  {row.conditional ? ' (cond.)' : ''}
                  {row.unverified ? ' (unverified)' : ''}
                </Text>
                <AutoComputedValue value={fmtSign(row.value)} />
              </View>
            ))}
            <View style={styles.miscRow}>
              <Text style={styles.miscLabel}>Misc</Text>
              <NumInput
                value={cs.savingThrows.will.manualMisc}
                onCommit={(n) => set('saveWillMisc', n ?? 0)}
                signed
                width={52}
              />
            </View>
          </View>
        </View>
      </Panel>

      {/* Attack */}
      <Panel title="Attack">
        <View style={styles.row}>
          <AutoComputedValue value={babString} label="BAB" />
        </View>
        <View style={styles.attackGrid}>
          <View style={styles.attackCell}>
            <AutoComputedValue value={fmtSign(totalMelee)} label="Melee" />
            <View style={styles.miscRow}>
              <Text style={styles.miscLabel}>Misc</Text>
              <NumInput
                value={meleeMisc}
                onCommit={(n) => set('meleeAttackMisc', n ?? 0)}
                signed
                width={52}
              />
            </View>
          </View>

          <View style={styles.attackCell}>
            <AutoComputedValue value={fmtSign(totalRanged)} label="Ranged" />
            <View style={styles.miscRow}>
              <Text style={styles.miscLabel}>Misc</Text>
              <NumInput
                value={rangedMisc}
                onCommit={(n) => set('rangedAttackMisc', n ?? 0)}
                signed
                width={52}
              />
            </View>
          </View>

          <View style={styles.attackCell}>
            <AutoComputedValue value={fmtSign(totalCMB)} label="CMB" />
            <View style={styles.miscRow}>
              <Text style={styles.miscLabel}>Misc</Text>
              <NumInput
                value={cmbMisc}
                onCommit={(n) => set('cmbMisc', n ?? 0)}
                signed
                width={52}
              />
            </View>
          </View>

          <View style={styles.attackCell}>
            <AutoComputedValue value={String(totalCMD)} label="CMD" />
          </View>
        </View>
      </Panel>

      {/* Movement */}
      <Panel title="Movement">
        <View style={styles.speedGrid}>
          {[
            { label: 'Land', field: 'speedLand' as CombatFieldKey, value: cs.movement.base },
            { label: 'Fly', field: 'speedFly' as CombatFieldKey, value: cs.movement.fly },
            { label: 'Swim', field: 'speedSwim' as CombatFieldKey, value: cs.movement.swim },
            { label: 'Climb', field: 'speedClimb' as CombatFieldKey, value: cs.movement.climb },
          ].map(({ label, field, value }) => (
            <View key={field} style={styles.speedCell}>
              <Text style={styles.speedLabel}>{label}</Text>
              <NumInput value={value} onCommit={(n) => set(field, n)} placeholder="—" width={52} />
              <Text style={styles.speedUnit}>ft</Text>
            </View>
          ))}
        </View>
      </Panel>
    </View>
  );
}

// ---- Styles ----

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  panel: {
    borderRadius: 10,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  panelTitle: {
    fontFamily: 'Cinzel',
    fontSize: 12,
    fontWeight: '700',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
    marginBottom: 2,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
  hpBreakdown: {
    fontSize: 12,
    fontStyle: 'italic',
  },
  fieldLabel: {
    fontFamily: 'LibreBaskerville',
    fontSize: 13,
    color: '#888',
  },
  numInput: {
    fontFamily: 'LibreBaskerville',
    fontSize: 16,
    fontWeight: '700',
    borderWidth: 1,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 6,
    textAlign: 'center',
    minHeight: 38,
  },
  saveRow: {
    flexDirection: 'row',
    gap: 8,
  },
  saveCol: {
    flex: 1,
    gap: 4,
    alignItems: 'center',
  },
  saveBreak: {
    fontFamily: 'LibreBaskerville',
    fontSize: 10,
    color: '#888',
    textAlign: 'center',
  },
  miscRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  miscLabel: {
    fontFamily: 'LibreBaskerville',
    fontSize: 11,
    color: '#888',
  },
  attackGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  attackCell: {
    alignItems: 'center',
    gap: 4,
    minWidth: 72,
  },
  speedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 12,
  },
  speedCell: {
    alignItems: 'center',
    gap: 4,
    minWidth: 72,
  },
  speedLabel: {
    fontFamily: 'LibreBaskerville',
    fontSize: 12,
    color: '#888',
  },
  speedUnit: {
    fontFamily: 'LibreBaskerville',
    fontSize: 11,
    color: '#888',
  },
});
