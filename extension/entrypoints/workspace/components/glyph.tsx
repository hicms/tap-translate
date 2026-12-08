export type GlyphName =
  | 'arrow-right' | 'check' | 'clock' | 'close' | 'copy' | 'edit' | 'external' | 'glossary' | 'more' | 'mute' | 'paste' | 'plus'
  | 'sparkle' | 'star' | 'star-fill' | 'swap' | 'volume';

/** Small decorative icon sized to sit inside Astryx buttons; the button's label names the action. */
export function Glyph({ name, size = 18 }: { name: GlyphName; size?: number }) {
  return <img src={`workspace/icons/${name}.png`} alt="" width={size} height={size} draggable={false} />;
}
