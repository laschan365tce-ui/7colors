import type { SVGProps } from 'react';
import { CLASS_LABELS, type CardClass } from '../engine/types.ts';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

const base = (size = 16): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 2.4,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
});

export function IconChevronLeft({ size = 16, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.8} {...p}>
      <polyline points="15 18 9 12 15 6" />
    </svg>
  );
}

export function IconChevronRight({ size = 16, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.8} {...p}>
      <polyline points="9 18 15 12 9 6" />
    </svg>
  );
}

export function IconArrowLeft({ size = 15, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="19" y1="12" x2="5" y2="12" />
      <polyline points="12 19 5 12 12 5" />
    </svg>
  );
}

export function IconArrowRight({ size = 15, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="5" y1="12" x2="19" y2="12" />
      <polyline points="12 5 19 12 12 19" />
    </svg>
  );
}

export function IconPlay({ size = 18, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
      <polygon points="6 4 20 12 6 20 6 4" />
    </svg>
  );
}

export function IconClose({ size = 15, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.6} {...p}>
      <line x1="18" y1="6" x2="6" y2="18" />
      <line x1="6" y1="6" x2="18" y2="18" />
    </svg>
  );
}

export function IconPlus({ size = 14, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.8} {...p}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconMinus({ size = 14, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.8} {...p}>
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconSortAsc({ size = 14, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="12" y1="19" x2="12" y2="5" />
      <polyline points="6 11 12 5 18 11" />
    </svg>
  );
}

export function IconSortDesc({ size = 14, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <polyline points="18 13 12 19 6 13" />
    </svg>
  );
}

export function IconSliders({ size = 15, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <line x1="4" y1="6" x2="20" y2="6" />
      <line x1="4" y1="12" x2="20" y2="12" />
      <line x1="4" y1="18" x2="20" y2="18" />
      <circle cx="9" cy="6" r="2" fill="currentColor" />
      <circle cx="15" cy="12" r="2" fill="currentColor" />
      <circle cx="10" cy="18" r="2" fill="currentColor" />
    </svg>
  );
}

export function IconDeck({ size = 15, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <rect x="6" y="4" width="12" height="16" rx="2" />
      <path d="M4 8v10a2 2 0 0 0 2 2h8" />
    </svg>
  );
}

export function IconCode({ size = 15, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <polyline points="16 18 22 12 16 6" />
      <polyline points="8 6 2 12 8 18" />
    </svg>
  );
}

export function IconSave({ size = 15, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z" />
      <polyline points="17 21 17 13 7 13 7 21" />
      <polyline points="7 3 7 8 15 8" />
    </svg>
  );
}

export function IconSparkles({ size = 12, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
      <path d="M12 2l2.2 6.8L21 11l-6.8 2.2L12 20l-2.2-6.8L3 11l6.8-2.2L12 2z" />
    </svg>
  );
}

export function IconVolumeOn({ size = 18, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  );
}

export function IconVolumeOff({ size = 18, ...p }: IconProps) {
  return (
    <svg {...base(size)} {...p}>
      <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5" fill="currentColor" />
      <line x1="23" y1="9" x2="17" y2="15" />
      <line x1="17" y1="9" x2="23" y2="15" />
    </svg>
  );
}

export function IconPause({ size = 16, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
      <rect x="6" y="4" width="4.5" height="16" rx="1" />
      <rect x="13.5" y="4" width="4.5" height="16" rx="1" />
    </svg>
  );
}

export function IconSkipBack({ size = 15, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
      <rect x="4" y="5" width="2.6" height="14" rx="1" />
      <polygon points="20 5 9 12 20 19 20 5" />
    </svg>
  );
}

export function IconSkipForward({ size = 15, ...p }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" {...p}>
      <polygon points="4 5 15 12 4 19 4 5" />
      <rect x="17.4" y="5" width="2.6" height="14" rx="1" />
    </svg>
  );
}

export function IconMusic({ size = 16, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.2} {...p}>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </svg>
  );
}

export function IconRepeat({ size = 14, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.2} {...p}>
      <polyline points="17 1 21 5 17 9" />
      <path d="M3 11V9a4 4 0 0 1 4-4h14" />
      <polyline points="7 23 3 19 7 15" />
      <path d="M21 13v2a4 4 0 0 1-4 4H3" />
    </svg>
  );
}

export function IconShuffle({ size = 14, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.2} {...p}>
      <polyline points="16 3 21 3 21 8" />
      <line x1="4" y1="20" x2="21" y2="3" />
      <polyline points="21 16 21 21 16 21" />
      <line x1="15" y1="15" x2="21" y2="21" />
      <line x1="4" y1="4" x2="9" y2="9" />
    </svg>
  );
}

export function IconTrash({ size = 13, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.2} {...p}>
      <polyline points="3 6 5 6 21 6" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

export function IconExternalLink({ size = 13, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.2} {...p}>
      <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
      <polyline points="15 3 21 3 21 9" />
      <line x1="10" y1="14" x2="21" y2="3" />
    </svg>
  );
}

/* 4 Class Icons (Sol / Luna / Comet / Stella) */
export function IconClassSol({ size = 18, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.1} {...p}>
      <circle cx="12" cy="12" r="4.5" />
      <line x1="12" y1="2" x2="12" y2="4.5" />
      <line x1="12" y1="19.5" x2="12" y2="22" />
      <line x1="2" y1="12" x2="4.5" y2="12" />
      <line x1="19.5" y1="12" x2="22" y2="12" />
      <line x1="4.9" y1="4.9" x2="6.7" y2="6.7" />
      <line x1="17.3" y1="17.3" x2="19.1" y2="19.1" />
      <line x1="4.9" y1="19.1" x2="6.7" y2="17.3" />
      <line x1="17.3" y1="6.7" x2="19.1" y2="4.9" />
    </svg>
  );
}

export function IconClassLuna({ size = 18, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.1} {...p}>
      <path d="M20 14.5A8.5 8.5 0 0 1 9.5 4a8.5 8.5 0 1 0 10.5 10.5z" />
    </svg>
  );
}

export function IconClassComet({ size = 18, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.1} {...p}>
      <circle cx="16.5" cy="7.5" r="3.5" />
      <line x1="13" y1="11" x2="4" y2="20" />
      <line x1="11" y1="7.5" x2="4.5" y2="14" />
      <line x1="16.5" y1="13" x2="10" y2="19.5" />
    </svg>
  );
}

export function IconClassStella({ size = 18, ...p }: IconProps) {
  return (
    <svg {...base(size)} strokeWidth={2.1} {...p}>
      <polygon points="12 2.5 14.9 8.6 21.5 9.5 16.7 14.1 17.9 20.7 12 17.5 6.1 20.7 7.3 14.1 2.5 9.5 9.1 8.6 12 2.5" />
    </svg>
  );
}

export const CLASS_ICON_COLORS: Record<CardClass, string> = {
  sol: '#e11d48',
  luna: '#2563eb',
  comet: '#0d9488',
  stella: '#d97706',
};

export function renderCardClassIcon(cls: CardClass, size = 15) {
  if (cls === 'sol') return <IconClassSol size={size} />;
  if (cls === 'luna') return <IconClassLuna size={size} />;
  if (cls === 'comet') return <IconClassComet size={size} />;
  return <IconClassStella size={size} />;
}

/**
 * Shows class marks with text labels on desktop, and mark-only on mobile portrait.
 */
export function ClassMarks({
  classes,
  size = 14,
  inheritColor = false,
  className = '',
}: {
  classes: CardClass[];
  size?: number;
  inheritColor?: boolean;
  className?: string;
}) {
  return (
    <span className={`class-marks-inline ${className}`.trim()}>
      {classes.map((cls, i) => (
        <span
          key={cls}
          className="class-mark-item"
          title={CLASS_LABELS[cls]}
          aria-label={CLASS_LABELS[cls]}
        >
          {i > 0 && <span className="class-text-label">・</span>}
          <span
            className="class-mark-svg"
            style={inheritColor ? undefined : { color: CLASS_ICON_COLORS[cls] }}
          >
            {renderCardClassIcon(cls, size)}
          </span>
          <span className="class-text-label">{CLASS_LABELS[cls]}</span>
        </span>
      ))}
    </span>
  );
}
