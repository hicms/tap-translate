import { LOBE_ICONS, type LobeIcon } from './lobe-icons.generated';

const BY_ID = new Map(LOBE_ICONS.map((icon) => [icon.id, icon]));

export function findLobeIcon(id: string | undefined): LobeIcon | undefined {
  return id === undefined ? undefined : BY_ID.get(id);
}

export function lobeIconPath(icon: LobeIcon): string {
  return `icons/lobe/${icon.id}.svg`;
}

/** Every word must appear in the icon's name or id; case is ignored. */
export function searchLobeIcons(query: string): readonly LobeIcon[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return LOBE_ICONS;
  return LOBE_ICONS.filter((icon) => {
    const text = `${icon.id} ${icon.name}`.toLowerCase();
    return words.every((word) => text.includes(word));
  });
}
