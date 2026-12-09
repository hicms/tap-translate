import { Button } from '@astryxdesign/core/Button';
import { HStack } from '@astryxdesign/core/HStack';
import { IconButton } from '@astryxdesign/core/IconButton';
import { SegmentedControl, SegmentedControlItem } from '@astryxdesign/core/SegmentedControl';
import { Text } from '@astryxdesign/core/Text';
import type { ViewMode } from '../../../lib/workspace/image/render';
import { Glyph } from '../components/glyph';
import { useWorkspaceText } from '../use-text';

const ZOOMS = [0.1, 0.25, 0.33, 0.5, 0.67, 0.75, 1, 1.25, 1.5, 2, 3, 4];
const ZOOM_EPSILON = 0.01;

interface Props {
  mode: ViewMode;
  onModeChange: (mode: ViewMode) => void;
  /** The translated and compare views need at least one translated block. */
  hasTranslation: boolean;
  zoom: number | 'fit';
  onZoomChange: (zoom: number | 'fit') => void;
  fitScale: number;
  isDrawing: boolean;
  onDrawingChange: (drawing: boolean) => void;
  isDrawDisabled?: boolean;
}

/** View mode, zoom and the "select a text area" switch above the image. */
export function ViewerToolbar({ mode, onModeChange, hasTranslation, zoom, onZoomChange, fitScale, isDrawing, onDrawingChange, isDrawDisabled }: Props) {
  const t = useWorkspaceText();
  const now = zoom === 'fit' ? fitScale : zoom;
  const step = (direction: 1 | -1) => {
    const next = direction > 0
      ? ZOOMS.find((value) => value > now + ZOOM_EPSILON)
      : [...ZOOMS].reverse().find((value) => value < now - ZOOM_EPSILON);
    if (next) onZoomChange(next);
  };
  return (
    <HStack gap={3} wrap="wrap" align="center">
      <SegmentedControl label={t('imageViewLabel')} size="sm" value={mode} onChange={(value) => onModeChange(value as ViewMode)} isDisabled={!hasTranslation}>
        <SegmentedControlItem value="original" label={t('imageViewOriginal')} />
        <SegmentedControlItem value="translated" label={t('imageViewTranslated')} />
        <SegmentedControlItem value="compare" label={t('imageViewCompare')} />
      </SegmentedControl>
      <HStack gap={0.5} align="center">
        <IconButton label={t('imageZoomOut')} tooltip={t('imageZoomOut')} size="sm" variant="ghost" icon={<Glyph name="zoom-out" />} onClick={() => step(-1)} />
        <Text type="supporting" hasTabularNumbers>{`${Math.round(now * 100)}%`}</Text>
        <IconButton label={t('imageZoomIn')} tooltip={t('imageZoomIn')} size="sm" variant="ghost" icon={<Glyph name="zoom-in" />} onClick={() => step(1)} />
        <IconButton label={t('imageZoomFit')} tooltip={t('imageZoomFit')} size="sm" variant={zoom === 'fit' ? 'secondary' : 'ghost'} icon={<Glyph name="fit" />} onClick={() => onZoomChange('fit')} />
        <Button label="100%" size="sm" variant="ghost" onClick={() => onZoomChange(1)} />
      </HStack>
      <Button
        label={t(isDrawing ? 'imageDrawCancel' : 'imageDraw')}
        size="sm"
        variant={isDrawing ? 'secondary' : 'ghost'}
        isDisabled={isDrawDisabled}
        onClick={() => onDrawingChange(!isDrawing)}
      />
    </HStack>
  );
}
