import { findLobeIcon, lobeIconPath } from '../lib/provider/icons';
import { findProviderPreset } from '../lib/provider/presets';

/** The chosen bundled icon, or the preset icon for the API address when none is chosen. */
export function ProviderIcon({ icon, apiBase = '', id }: { icon?: string; apiBase?: string; id?: string }) {
  const lobe = findLobeIcon(icon);
  if (lobe && !lobe.color) {
    // Mono artwork has no colour of its own; masking lets it follow the text colour in dark mode.
    return (
      <span
        id={id}
        className="provider-icon is-mono"
        style={{ maskImage: `url(${lobeIconPath(lobe)})`, WebkitMaskImage: `url(${lobeIconPath(lobe)})` }}
        aria-hidden="true"
      />
    );
  }
  return <img id={id} className="provider-icon" src={lobe ? lobeIconPath(lobe) : findProviderPreset(apiBase).iconPath} alt="" />;
}
