import React from 'react';
import { render, fireEvent, type RenderedNode } from '../../helpers/testUtils';
import {
  ArchetypeChipsSection,
  type ArchetypeChipsSectionProps,
} from '@/components/character/direct-entry/ClassEntryCard';

const mockColors = {
  text: { primary: '#000', secondary: '#333', tertiary: '#999' },
};

function makeProps(
  overrides: Partial<ArchetypeChipsSectionProps> = {},
): ArchetypeChipsSectionProps {
  return {
    archetypes: [],
    hasArchetypes: true,
    onRemoveArchetype: jest.fn(),
    onAddArchetype: jest.fn(),
    colors: mockColors,
    isDark: false,
    ...overrides,
  };
}

function findByLabel(node: RenderedNode, label: string): RenderedNode | null {
  if (node.props.accessibilityLabel === label) return node;
  for (const child of node.children) {
    if (typeof child !== 'string') {
      const result = findByLabel(child, label);
      if (result) return result;
    }
  }
  return null;
}

function findAllText(node: RenderedNode): string[] {
  const texts: string[] = [];
  for (const child of node.children) {
    if (typeof child === 'string') {
      texts.push(child);
    } else {
      texts.push(...findAllText(child));
    }
  }
  return texts;
}

describe('ArchetypeChipsSection', () => {
  describe('loading state', () => {
    it('shows ellipsis when hasArchetypes is null', () => {
      const { getByText } = render(
        <ArchetypeChipsSection {...makeProps({ hasArchetypes: null })} />,
      );
      expect(getByText('…')).toBeTruthy();
    });

    it('add archetype button is disabled when hasArchetypes is null', () => {
      const tree = render(
        <ArchetypeChipsSection {...makeProps({ hasArchetypes: null })} />,
      ).rerender();
      const addBtn = findByLabel(tree, 'Add archetype');
      expect(addBtn?.props.disabled).toBe(true);
    });
  });

  describe('no archetypes selected', () => {
    it('shows "none 🔍" placeholder', () => {
      const { getByText } = render(<ArchetypeChipsSection {...makeProps()} />);
      expect(getByText('none 🔍')).toBeTruthy();
    });

    it('shows "Archetype" label', () => {
      const { getByText } = render(<ArchetypeChipsSection {...makeProps()} />);
      expect(getByText('Archetype')).toBeTruthy();
    });

    it('shows the add archetype link', () => {
      const { getByText } = render(<ArchetypeChipsSection {...makeProps()} />);
      expect(getByText('+ Add archetype')).toBeTruthy();
    });

    it('pressing the add link calls onAddArchetype', () => {
      const onAddArchetype = jest.fn();
      const { getByLabelText } = render(
        <ArchetypeChipsSection {...makeProps({ onAddArchetype })} />,
      );
      fireEvent.press(getByLabelText('Add archetype'));
      expect(onAddArchetype).toHaveBeenCalledTimes(1);
    });
  });

  describe('with selected archetypes', () => {
    const archetypes = [
      { id: 'cav-dc', name: 'Daring Champion' },
      { id: 'cav-lw', name: 'Lore Warden' },
    ];

    it('renders a chip for each selected archetype', () => {
      const tree = render(<ArchetypeChipsSection {...makeProps({ archetypes })} />).rerender();
      const allText = findAllText(tree);
      expect(allText).toContain('Daring Champion');
      expect(allText).toContain('Lore Warden');
    });

    it('renders a remove button for each chip', () => {
      const tree = render(<ArchetypeChipsSection {...makeProps({ archetypes })} />).rerender();
      expect(findByLabel(tree, 'Remove Daring Champion archetype')).toBeTruthy();
      expect(findByLabel(tree, 'Remove Lore Warden archetype')).toBeTruthy();
    });

    it('pressing the X on a chip calls onRemoveArchetype with the archetype id', () => {
      const onRemoveArchetype = jest.fn();
      const { getByLabelText } = render(
        <ArchetypeChipsSection {...makeProps({ archetypes, onRemoveArchetype })} />,
      );
      fireEvent.press(getByLabelText('Remove Daring Champion archetype'));
      expect(onRemoveArchetype).toHaveBeenCalledWith('cav-dc');
    });

    it('shows the add archetype link below the chips', () => {
      const { getByText } = render(<ArchetypeChipsSection {...makeProps({ archetypes })} />);
      expect(getByText('+ Add archetype')).toBeTruthy();
    });

    it('does not show "none 🔍" when archetypes are selected', () => {
      const tree = render(<ArchetypeChipsSection {...makeProps({ archetypes })} />).rerender();
      const allText = findAllText(tree);
      expect(allText).not.toContain('none 🔍');
    });

    it('pressing add archetype calls onAddArchetype', () => {
      const onAddArchetype = jest.fn();
      const { getByLabelText } = render(
        <ArchetypeChipsSection {...makeProps({ archetypes, onAddArchetype })} />,
      );
      fireEvent.press(getByLabelText('Add archetype'));
      expect(onAddArchetype).toHaveBeenCalledTimes(1);
    });
  });

  describe('dark mode', () => {
    it('renders without error in dark mode', () => {
      const archetypes = [{ id: 'arch-1', name: 'Daring Champion' }];
      const { getByText } = render(
        <ArchetypeChipsSection {...makeProps({ archetypes, isDark: true })} />,
      );
      expect(getByText('Daring Champion')).toBeTruthy();
    });
  });
});
