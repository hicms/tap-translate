export type GlyphName =
  | 'arrow-left' | 'arrow-right' | 'check' | 'clock' | 'close' | 'copy' | 'download' | 'edit' | 'external' | 'fit' | 'glossary' | 'more'
  | 'mute' | 'paste' | 'plus' | 'sparkle' | 'star' | 'star-fill' | 'swap' | 'text-size' | 'trash' | 'user' | 'volume' | 'zoom-in' | 'zoom-out'
  | 'database' | 'eye' | 'globe' | 'plug';

/** Small decorative icon sized to sit inside Astryx buttons; the button's label names the action. */
export function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }) {
  return <img src={`workspace/icons/${name}.png`} alt="" width={size} height={size} draggable={false} />;
}
