import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Card } from '@astryxdesign/core/Card';
import { HStack } from '@astryxdesign/core/HStack';
import { Overlay } from '@astryxdesign/core/Overlay';
import { Spinner } from '@astryxdesign/core/Spinner';
import { Text } from '@astryxdesign/core/Text';
import { useTheme } from '@astryxdesign/core/theme';
import { VStack } from '@astryxdesign/core/VStack';
import type { Region } from '../../../lib/workspace/graphics';
import { loadImage, type LoadedImage } from '../../../lib/workspace/image/file';
import { drawOriginal, drawOverlay, type ViewMode } from '../../../lib/workspace/image/render';
import { useWorkspaceText } from '../use-text';

export interface DrawnBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OverlayViewerProps {
  source: Blob;
  width: number;
  height: number;
  regions: readonly Region[];
  mode: ViewMode;
  zoom: number | 'fit';
  selected?: number | null;
  onSelect?: (index: number | null) => void;
  isDrawing?: boolean;
  onDraw?: (box: DrawnBox) => void;
  onFitScale?: (scale: number) => void;
}

const GAP = 12;
const PAD = 12;
// A drag or a drawn box smaller than this many screen pixels is a click, not a gesture.
const MIN_DRAG = 4;
const MIN_BOX = 8;
const REDRAW_DELAY_MS = 60;

interface LayerProps {
  naturalW: number;
  naturalH: number;
  displayW: number;
  regions: readonly Region[];
  selected: number | null | undefined;
  isDrawing?: boolean;
  onSelect?: (index: number | null) => void;
  onDraw?: (box: DrawnBox) => void;
}

/** The frames of the text blocks drawn over an image; a click picks one, a drag draws a new frame while drawing. */
function RegionLayer({ naturalW, naturalH, displayW, regions, selected, isDrawing, onSelect, onDraw }: LayerProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  const { token } = useTheme();
  const accent = token('--color-accent');
  const warning = token('--color-warning');
  const drag = useRef<{ x0: number; y0: number; x1: number; y1: number; moved: boolean } | null>(null);
  const displayH = Math.round((displayW * naturalH) / naturalW);
  const k = displayW / naturalW;

  const redraw = useCallback(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const context = canvas.getContext('2d')!;
    context.clearRect(0, 0, canvas.width, canvas.height);
    regions.forEach((region, index) => {
      const isSelected = index === selected;
      context.lineWidth = isSelected ? 2 : 1;
      context.strokeStyle = accent;
      if (isSelected) {
        context.fillStyle = accent;
        context.globalAlpha = 0.15;
        context.fillRect(region.x * k, region.y * k, region.w * k, region.h * k);
      }
      context.globalAlpha = isSelected ? 1 : 0.35;
      context.strokeRect(region.x * k, region.y * k, region.w * k, region.h * k);
    });
    context.globalAlpha = 1;
    const current = drag.current;
    if (current && isDrawing) {
      const x = Math.min(current.x0, current.x1) * k;
      const y = Math.min(current.y0, current.y1) * k;
      const w = Math.abs(current.x1 - current.x0) * k;
      const h = Math.abs(current.y1 - current.y0) * k;
      context.setLineDash([6, 4]);
      context.lineWidth = 2;
      context.strokeStyle = warning;
      context.fillStyle = warning;
      context.globalAlpha = 0.15;
      context.fillRect(x, y, w, h);
      context.globalAlpha = 1;
      context.strokeRect(x, y, w, h);
      context.setLineDash([]);
    }
  }, [regions, selected, k, isDrawing, accent, warning]);

  useLayoutEffect(redraw, [redraw, displayW, displayH]);

  const toNatural = (event: React.PointerEvent) => {
    const rect = ref.current!.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(naturalW, ((event.clientX - rect.left) / rect.width) * naturalW)),
      y: Math.max(0, Math.min(naturalH, ((event.clientY - rect.top) / rect.height) * naturalH)),
    };
  };

  const finish = (event: React.PointerEvent) => {
    const current = drag.current;
    drag.current = null;
    if (!current) return;
    if (isDrawing) {
      redraw();
      const box = { x: Math.min(current.x0, current.x1), y: Math.min(current.y0, current.y1), w: Math.abs(current.x1 - current.x0), h: Math.abs(current.y1 - current.y0) };
      if (current.moved && box.w * k >= MIN_BOX && box.h * k >= MIN_BOX) {
        onDraw?.({ x: Math.round(box.x), y: Math.round(box.y), w: Math.round(box.w), h: Math.round(box.h) });
      }
      return;
    }
    if (current.moved) return;
    const point = toNatural(event);
    let hit = -1;
    let hitArea = Infinity;
    regions.forEach((region, index) => {
      const inside = point.x >= region.x && point.x <= region.x + region.w && point.y >= region.y && point.y <= region.y + region.h;
      // Of the frames under the pointer the smallest wins, so a block inside another stays reachable.
      if (inside && region.w * region.h < hitArea) {
        hit = index;
        hitArea = region.w * region.h;
      }
    });
    onSelect?.(hit >= 0 ? hit : null);
  };

  return (
    <canvas
      ref={ref}
      width={displayW}
      height={displayH}
      // Overlay pads its content by --spacing-3; the negative margin puts the canvas back exactly over the image.
      style={{ display: 'block', flexShrink: 0, maxWidth: 'none', margin: 'calc(var(--spacing-3) * -1)', cursor: isDrawing ? 'crosshair' : 'pointer', touchAction: 'none' }}
      onPointerDown={(event) => {
        const point = toNatural(event);
        drag.current = { x0: point.x, y0: point.y, x1: point.x, y1: point.y, moved: false };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        const current = drag.current;
        if (!current) return;
        const point = toNatural(event);
        current.x1 = point.x;
        current.y1 = point.y;
        if (Math.hypot((current.x1 - current.x0) * k, (current.y1 - current.y0) * k) > MIN_DRAG) current.moved = true;
        if (isDrawing) redraw();
      }}
      onPointerUp={finish}
      onPointerCancel={() => {
        drag.current = null;
        redraw();
      }}
    />
  );
}

/** The original image and/or the translated one, at the chosen zoom, with the frames of the text blocks over them. */
export function OverlayViewer({ source, width, height, regions, mode, zoom, selected, onSelect, isDrawing, onDraw, onFitScale }: OverlayViewerProps) {
  const t = useWorkspaceText();
  const [loaded, setLoaded] = useState<LoadedImage | null>(null);
  const [failed, setFailed] = useState(false);
  const scrollRef = useRef<HTMLElement>(null);
  const [containerW, setContainerW] = useState(0);
  const originalRef = useRef<HTMLCanvasElement>(null);
  const translatedRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let alive = true;
    let image: LoadedImage | null = null;
    setLoaded(null);
    setFailed(false);
    loadImage(source).then(
      (result) => {
        if (!alive) return result.close();
        image = result;
        setLoaded(result);
      },
      () => alive && setFailed(true),
    );
    return () => {
      alive = false;
      image?.close();
    };
  }, [source]);

  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    const update = () => setContainerW(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const naturalW = loaded?.width ?? width;
  const naturalH = loaded?.height ?? height;
  const showOriginal = mode !== 'translated';
  const showTranslated = mode !== 'original';
  const views = (showOriginal ? 1 : 0) + (showTranslated ? 1 : 0);
  const available = Math.max(120, containerW - 2 * PAD - GAP * (views - 1));
  const fitW = Math.max(60, Math.min(Math.floor(available / views), naturalW));
  const viewW = zoom === 'fit' ? fitW : Math.max(40, Math.round(naturalW * zoom));
  const fitScale = fitW / naturalW;

  useEffect(() => {
    if (containerW > 0) onFitScale?.(fitScale);
  }, [fitScale, containerW, onFitScale]);

  useEffect(() => {
    if (loaded && showOriginal && originalRef.current) drawOriginal(originalRef.current, loaded.source, loaded.width, loaded.height);
  }, [loaded, showOriginal]);

  // Typing in a translation redraws on every key; the delay keeps that to one repaint.
  useEffect(() => {
    if (!loaded || !showTranslated) return;
    const timer = setTimeout(() => {
      if (translatedRef.current) drawOverlay(translatedRef.current, loaded.source, loaded.width, loaded.height, regions);
    }, REDRAW_DELAY_MS);
    return () => clearTimeout(timer);
  }, [loaded, showTranslated, regions]);

  const layer = (
    <RegionLayer
      naturalW={naturalW}
      naturalH={naturalH}
      displayW={viewW}
      regions={regions}
      selected={selected}
      isDrawing={isDrawing}
      onSelect={onSelect}
      onDraw={onDraw}
    />
  );
  const canvasStyle = { display: 'block', width: viewW, height: 'auto' } as const;
  const overflows = views * viewW + GAP * (views - 1) + 2 * PAD > containerW;

  return (
    <Card variant="muted" padding={0} height="100%">
      <VStack ref={scrollRef} isScrollable height="100%">
        {failed ? (
          <VStack padding={6} align="center"><Text color="secondary">{t('imageLoadFailed')}</Text></VStack>
        ) : !loaded ? (
          <VStack padding={6} align="center"><Spinner label={t('imageLoading')} /></VStack>
        ) : (
          <HStack gap={3} padding={3} align="start" justify={overflows ? 'start' : 'center'}>
            {showOriginal && (
              <VStack gap={1} width={viewW}>
                {mode === 'compare' && <Text type="supporting">{t('imageOriginalCaption')}</Text>}
                <Overlay isOpen scrim={false} align="start" content={showTranslated ? null : layer}>
                  <canvas ref={originalRef} width={naturalW} height={naturalH} style={canvasStyle} />
                </Overlay>
              </VStack>
            )}
            {showTranslated && (
              <VStack gap={1} width={viewW}>
                {mode === 'compare' && <Text type="supporting">{t('imageTranslatedCaption')}</Text>}
                <Overlay isOpen scrim={false} align="start" content={layer}>
                  <canvas ref={translatedRef} width={naturalW} height={naturalH} style={canvasStyle} />
                </Overlay>
              </VStack>
            )}
          </HStack>
        )}
      </VStack>
    </Card>
  );
}
