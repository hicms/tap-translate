import { useState, type ReactNode } from 'react';
import { HStack } from '@astryxdesign/core/HStack';
import { StackItem } from '@astryxdesign/core/Stack';
import { Text } from '@astryxdesign/core/Text';
import { VStack } from '@astryxdesign/core/VStack';
import { useMediaQuery } from '@astryxdesign/core/hooks';
import type { Region } from '../../../lib/workspace/graphics';
import type { ViewMode } from '../../../lib/workspace/image/render';
import { useWorkspaceText } from '../use-text';
import { OverlayViewer, type DrawnBox } from './overlay-viewer';
import { RegionList } from './region-list';
import { ViewerToolbar } from './viewer-toolbar';

const WIDE_QUERY = '(min-width: 1000px)';
const PANEL_WIDTH = 360;
// The least height the image area keeps in a window too short for everything else.
const MIN_AREA_HEIGHT = 240;

export interface WorkbenchImage {
  blob: Blob;
  width: number;
  height: number;
}

interface Props {
  image: WorkbenchImage;
  regions: readonly Region[];
  /** Reading or translating is running. */
  busy: boolean;
  /** Blocks being translated one at a time. */
  busyIndices?: ReadonlySet<number>;
  isSrcEditable?: boolean;
  onChange: (index: number, patch: Partial<Region>) => void;
  onDelete: (index: number) => void;
  onRetranslate?: (index: number) => void;
  /** A frame drawn on the image; leave out to hide the drawing switch. */
  onDraw?: (box: DrawnBox) => void;
  /** Sits at the right of the blocks list header. */
  headerAction?: ReactNode;
}

/** The image with its text blocks beside it: view mode, zoom, a list of editable blocks and drawing new ones. */
export function ImageWorkbench({ image, regions, busy, busyIndices, isSrcEditable, onChange, onDelete, onRetranslate, onDraw, headerAction }: Props) {
  const t = useWorkspaceText();
  const wide = useMediaQuery(WIDE_QUERY);
  const [mode, setMode] = useState<ViewMode>('translated');
  const [zoom, setZoom] = useState<number | 'fit'>('fit');
  const [fitScale, setFitScale] = useState(1);
  const [selected, setSelected] = useState<number | null>(null);
  const [drawing, setDrawing] = useState(false);
  const hasTranslation = regions.some((region) => region.dst.trim());
  const shown: ViewMode = hasTranslation ? mode : 'original';

  const viewer = (
    <OverlayViewer
      source={image.blob}
      width={image.width}
      height={image.height}
      regions={regions}
      mode={shown}
      zoom={zoom}
      selected={selected}
      onSelect={setSelected}
      isDrawing={drawing}
      onDraw={(box) => {
        setDrawing(false);
        onDraw?.(box);
      }}
      onFitScale={setFitScale}
    />
  );
  const list = (
    <RegionList
      regions={regions}
      selected={selected}
      onSelect={setSelected}
      onChange={onChange}
      onDelete={(index) => {
        setSelected(null);
        onDelete(index);
      }}
      onRetranslate={onRetranslate}
      busy={busyIndices}
      isSrcEditable={isSrcEditable}
      emptyText={t(busy ? 'regionsReading' : 'regionsEmpty')}
    />
  );
  const panel = (
    <VStack gap={2} height={wide ? '100%' : '40%'} width={wide ? PANEL_WIDTH : undefined}>
      <HStack justify="between" align="center" gap={2}>
        <Text weight="semibold">{t('regionsTitle', [regions.length])}</Text>
        {headerAction}
      </HStack>
      <StackItem size="fill" isScrollable>{list}</StackItem>
    </VStack>
  );

  return (
    <VStack gap={3} height="100%">
      <ViewerToolbar
        mode={shown}
        onModeChange={setMode}
        hasTranslation={hasTranslation}
        zoom={zoom}
        onZoomChange={setZoom}
        fitScale={fitScale}
        isDrawing={drawing}
        onDrawingChange={setDrawing}
        isDrawDisabled={!onDraw || busy}
      />
      <StackItem size="fill" style={{ minHeight: MIN_AREA_HEIGHT }}>
        {wide ? (
          <HStack gap={4} align="stretch" height="100%">
            <StackItem size="fill">{viewer}</StackItem>
            {panel}
          </HStack>
        ) : (
          <VStack gap={4} height="100%">
            <StackItem size="fill">{viewer}</StackItem>
            {panel}
          </VStack>
        )}
      </StackItem>
    </VStack>
  );
}
