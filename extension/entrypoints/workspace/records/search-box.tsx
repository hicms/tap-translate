import { TextInput } from '@astryxdesign/core/TextInput';

export function SearchBox({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return (
    <TextInput label={label} isLabelHidden type="search" placeholder={label} startIcon="search" hasClear value={value} onChange={onChange} width={280} />
  );
}
