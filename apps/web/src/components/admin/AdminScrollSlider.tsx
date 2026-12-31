'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronUp, ChevronDown } from 'lucide-react';

interface ScrollMetrics {
  pos: number;
  max: number;
}

/**
 * Tracks scroll offset and maximum scrollable distance on a container along
 * either the X or Y axis and keeps a range slider synchronized with it.
 */
export function useSyncedScrollSlider(
  containerRef: React.RefObject<HTMLElement | null>,
  axis: 'x' | 'y',
  depKey?: unknown
) {
  const [metrics, setMetrics] = useState<ScrollMetrics>({ pos: 0, max: 0 });

  const measure = useCallback(() => {
    const el = containerRef.current;
    if (!el) return;
    const max =
      axis === 'x'
        ? Math.max(0, Math.round(el.scrollWidth - el.clientWidth))
        : Math.max(0, Math.round(el.scrollHeight - el.clientHeight));
    const rawPos = axis === 'x' ? el.scrollLeft : el.scrollTop;
    const pos = Math.min(max, Math.max(0, Math.round(rawPos)));
    setMetrics((prev) => (prev.pos === pos && prev.max === max ? prev : { pos, max }));
  }, [containerRef, axis]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    measure();
    const raf = requestAnimationFrame(measure);

    const onScroll = () => measure();
    el.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', measure);

    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(measure);
      ro.observe(el);
      if (el.firstElementChild) {
        ro.observe(el.firstElementChild);
      }
    }

    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', measure);
      ro?.disconnect();
    };
  }, [containerRef, measure, depKey]);

  const setSliderValue = useCallback(
    (nextValue: number) => {
      const el = containerRef.current;
      if (!el) return;
      if (axis === 'x') {
        el.scrollLeft = nextValue;
      } else {
        el.scrollTop = nextValue;
      }
      measure();
    },
    [containerRef, axis, measure]
  );

  const stepBy = useCallback(
    (delta: number) => {
      const el = containerRef.current;
      if (!el) return;
      el.scrollBy({
        left: axis === 'x' ? delta : 0,
        top: axis === 'y' ? delta : 0,
        behavior: 'smooth',
      });
    },
    [containerRef, axis]
  );

  return {
    scrollPos: metrics.pos,
    maxScroll: metrics.max,
    setSliderValue,
    stepBy,
    remeasure: measure,
  };
}

interface AdminHorizontalSliderProps {
  children: React.ReactNode;
  ariaLabel?: string;
  className?: string;
  contentClassName?: string;
  sliderClassName?: string;
  depKey?: unknown;
  stepPx?: number;
  hideControlsOnDesktop?: boolean;
}

/**
 * Wraps horizontally overflowing admin menus, tabs, or tables with a visible
 * touch scrollbar and a synchronized interactive range slider for iPhone Duo (< lg).
 */
export function AdminHorizontalSlider({
  children,
  ariaLabel = 'Scroll horizontally',
  className = '',
  contentClassName = '',
  sliderClassName = '',
  depKey,
  stepPx = 180,
  hideControlsOnDesktop = true,
}: AdminHorizontalSliderProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { scrollPos, maxScroll, setSliderValue, stepBy } = useSyncedScrollSlider(
    scrollRef,
    'x',
    depKey
  );

  return (
    <div className={`min-w-0 ${className}`}>
      <div
        ref={scrollRef}
        className={`overflow-x-auto admin-duo-scroll ${contentClassName}`}
      >
        {children}
      </div>
      {maxScroll > 4 && (
        <div
          className={`${
            hideControlsOnDesktop ? 'lg:hidden' : ''
          } mt-1.5 flex items-center gap-2 px-1 ${sliderClassName}`}
        >
          <button
            type="button"
            onClick={() => stepBy(-stepPx)}
            disabled={scrollPos <= 1}
            aria-label={`${ariaLabel} left`}
            className="p-1 rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-100 disabled:opacity-35 shrink-0"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={0}
            max={maxScroll}
            value={scrollPos}
            onChange={(e) => setSliderValue(Number(e.target.value))}
            aria-label={ariaLabel}
            className="admin-range-slider flex-1 min-w-0"
          />
          <button
            type="button"
            onClick={() => stepBy(stepPx)}
            disabled={scrollPos >= maxScroll - 1}
            aria-label={`${ariaLabel} right`}
            className="p-1 rounded-md border border-gray-200 bg-white text-gray-600 hover:bg-gray-100 disabled:opacity-35 shrink-0"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

interface AdminVerticalSliderBarProps {
  scrollPos: number;
  maxScroll: number;
  onSlide: (next: number) => void;
  onStep: (delta: number) => void;
  ariaLabel?: string;
  variant?: 'sidebar' | 'light';
  className?: string;
}

/**
 * Compact thumb-friendly vertical scroll slider control for overflowing admin
 * menus on short viewports (e.g., iPhone Duo folded/unfolded landscape).
 */
export function AdminVerticalSliderBar({
  scrollPos,
  maxScroll,
  onSlide,
  onStep,
  ariaLabel = 'Scroll menu vertically',
  variant = 'sidebar',
  className = '',
}: AdminVerticalSliderBarProps) {
  if (maxScroll <= 4) return null;

  const isSidebar = variant === 'sidebar';
  const btnClasses = isSidebar
    ? 'p-1 rounded bg-white/10 text-white hover:bg-white/20 disabled:opacity-35 shrink-0'
    : 'p-1 rounded border border-gray-200 bg-white text-gray-700 hover:bg-gray-100 disabled:opacity-35 shrink-0';

  return (
    <div
      className={`flex items-center gap-2 px-3 py-2 ${
        isSidebar ? 'border-t border-forest-700 bg-[#14331e]' : 'border-t border-gray-200 bg-gray-50'
      } ${className}`}
    >
      <button
        type="button"
        onClick={() => onStep(-140)}
        disabled={scrollPos <= 1}
        aria-label="Scroll menu up"
        className={btnClasses}
      >
        <ChevronUp className="w-3.5 h-3.5" />
      </button>
      <input
        type="range"
        min={0}
        max={maxScroll}
        value={scrollPos}
        onChange={(e) => onSlide(Number(e.target.value))}
        aria-label={ariaLabel}
        className={`admin-range-slider flex-1 min-w-0 ${
          isSidebar ? 'admin-range-slider--sidebar' : ''
        }`}
      />
      <button
        type="button"
        onClick={() => onStep(140)}
        disabled={scrollPos >= maxScroll - 1}
        aria-label="Scroll menu down"
        className={btnClasses}
      >
        <ChevronDown className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}
