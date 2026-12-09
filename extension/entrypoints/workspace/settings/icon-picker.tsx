import { useMemo, useState } from 'react';
import { Button } from '@astryxdesign/core/Button';
import { Dialog } from '../../../ui/dialog';
import { Input } from '../../../ui/fields';
import { useLocale } from '../../../ui/locale';
import { ProviderIcon } from '../../../ui/provider-icon';
import { searchLobeIcons } from '../../../lib/provider/icons';

interface IconPickerProps {
  icon: string | undefined;
  apiBase: string;
  /** undefined chooses the automatic icon. */
  onSelect: (icon: string | undefined) => void;
}

function IconChoices({ icon, apiBase, onSelect }: IconPickerProps) {
  const { t } = useLocale();
  const [query, setQuery] = useState('');
  const results = useMemo(() => searchLobeIcons(query), [query]);
  return (
    <>
      <Input
        id="iconSearch"
        type="search"
        label={t('searchIcons')}
        hideLabel
        placeholder={t('searchIcons')}
        autoComplete="off"
        autoFocus
        value={query}
        onChange={setQuery}
      />
      <div className="icon-grid">
        <Button
          variant="ghost"
          className="icon-choice icon-choice-auto"
          label={t('iconAuto')}
          data-icon-id=""
          aria-pressed={icon === undefined}
          onClick={() => onSelect(undefined)}
        >
          <span className="icon-choice-content">
            <ProviderIcon apiBase={apiBase} />
            <span>{t('iconAuto')}</span>
          </span>
        </Button>
        {results.map((item) => (
          <Button
            key={item.id}
            variant="ghost"
            className="icon-choice"
            label={item.name}
            data-icon-id={item.id}
            aria-pressed={icon === item.id}
            onClick={() => onSelect(item.id)}
          >
            <ProviderIcon icon={item.id} />
          </Button>
        ))}
      </div>
      <p id="iconNoResults" className="hint" role="status" hidden={results.length > 0}>
        {t('iconNoResults')}
      </p>
    </>
  );
}

/** The ~350 choices are mounted only while the dialog is open, so the settings page stays light. */
export function IconPicker({ open, onClose, ...choices }: IconPickerProps & { open: boolean; onClose: () => void }) {
  const { t } = useLocale();
  return (
    <Dialog id="iconPickerDialog" title={t('chooseIcon')} open={open} onClose={onClose}>
      {open ? <IconChoices {...choices} /> : null}
    </Dialog>
  );
}
