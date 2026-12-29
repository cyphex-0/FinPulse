import { KNOWN_ENTITY_ICON_IDS } from './entity-icon-options';
import { ShieldIcon, WalletsIcon } from './Icons';

export function EntityGlyph({ icon, className = 'h-4 w-4' }: { icon: string; className?: string }) {
  if (!KNOWN_ENTITY_ICON_IDS.has(icon)) {
    return (
      <span aria-hidden="true" className="text-sm leading-none">
        {icon}
      </span>
    );
  }

  const svgProps = {
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 1.75,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    'aria-hidden': true,
    className,
  };

  switch (icon) {
    case 'wallet':
      return <WalletsIcon className={className} />;
    case 'shield':
      return <ShieldIcon className={className} />;
    case 'smartphone':
      return (
        <svg {...svgProps}>
          <rect x="6" y="2.5" width="12" height="19" rx="2" />
          <path d="M12 18h.01" />
        </svg>
      );
    case 'piggy-bank':
      return (
        <svg {...svgProps}>
          <path d="M19 10c0-3-2.9-5-6.5-5S6 7 6 10c0 1.4.6 2.6 1.5 3.6L7 19h3l.5-2h4l.5 2h3l-.5-4.2C18.4 13.7 19 12 19 10Z" />
          <path d="M6 10H4a1 1 0 0 0 0 2h2" />
          <circle cx="15" cy="9" r="0.75" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'landmark':
      return (
        <svg {...svgProps}>
          <path d="M3 10h18" />
          <path d="M5 10v8" />
          <path d="M9 10v8" />
          <path d="M15 10v8" />
          <path d="M19 10v8" />
          <path d="M2 20h20" />
          <path d="M12 3 3 8h18l-9-5Z" />
        </svg>
      );
    case 'bar-chart-3':
      return (
        <svg {...svgProps}>
          <path d="M4 20h16" />
          <path d="M7 16v-5" />
          <path d="M12 16V7" />
          <path d="M17 16v-8" />
        </svg>
      );
    case 'utensils':
      return (
        <svg {...svgProps}>
          <path d="M4 3v7a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2V3" />
          <path d="M6.5 3v18" />
          <path d="M17 3v18" />
          <path d="M17 3c2 0 3 2.5 3 5.5S19 13 17 13" />
        </svg>
      );
    case 'bus':
      return (
        <svg {...svgProps}>
          <rect x="4" y="3" width="16" height="14" rx="2" />
          <path d="M4 11h16" />
          <path d="M8 17v3" />
          <path d="M16 17v3" />
          <circle cx="8" cy="14" r="0.8" fill="currentColor" stroke="none" />
          <circle cx="16" cy="14" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'home':
      return (
        <svg {...svgProps}>
          <path d="M3 10.5 12 3l9 7.5" />
          <path d="M5 10v10h14V10" />
        </svg>
      );
    case 'wifi':
      return (
        <svg {...svgProps}>
          <path d="M2 8.5a16 16 0 0 1 20 0" />
          <path d="M5.5 12.5a11 11 0 0 1 13 0" />
          <path d="M9 16.5a6 6 0 0 1 6 0" />
          <circle cx="12" cy="19.5" r="0.8" fill="currentColor" stroke="none" />
        </svg>
      );
    case 'zap':
      return (
        <svg {...svgProps}>
          <path d="M13 2 4 14h7l-1 8 10-12h-7l1-8Z" />
        </svg>
      );
    case 'lightbulb':
      return (
        <svg {...svgProps}>
          <path d="M9 18h6" />
          <path d="M10 21h4" />
          <path d="M12 3a6 6 0 0 0-3.5 10.9c.7.5 1 1.2 1 2.1h5c0-.9.3-1.6 1-2.1A6 6 0 0 0 12 3Z" />
        </svg>
      );
    case 'repeat':
      return (
        <svg {...svgProps}>
          <path d="m17 2 4 4-4 4" />
          <path d="M3 11V9a4 4 0 0 1 4-4h14" />
          <path d="m7 22-4-4 4-4" />
          <path d="M21 13v2a4 4 0 0 1-4 4H3" />
        </svg>
      );
    case 'sparkles':
      return (
        <svg {...svgProps}>
          <path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8L12 3Z" />
        </svg>
      );
    case 'heart-pulse':
      return (
        <svg {...svgProps}>
          <path d="M20 9.5a5 5 0 0 0-8-4 5 5 0 0 0-8 4c0 5 8 10.5 8 10.5S20 14.5 20 9.5Z" />
          <path d="M8 11h2l1.5-2.5 2 5L15 11h1" />
        </svg>
      );
    case 'book-open':
      return (
        <svg {...svgProps}>
          <path d="M12 6a4 4 0 0 0-4-2H3v14h5a4 4 0 0 1 4 2 4 4 0 0 1 4-2h5V4h-5a4 4 0 0 0-4 2Z" />
          <path d="M12 6v14" />
        </svg>
      );
    case 'film':
      return (
        <svg {...svgProps}>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <path d="M7 4v16" />
          <path d="M17 4v16" />
          <path d="M3 12h18" />
        </svg>
      );
    case 'receipt':
      return (
        <svg {...svgProps}>
          <path d="M5 3h14v18l-2.5-1.5L14 21l-2-1.5L10 21l-2.5-1.5L5 21V3Z" />
          <path d="M9 8h6" />
          <path d="M9 12h6" />
        </svg>
      );
    case 'trending-up':
      return (
        <svg {...svgProps}>
          <path d="m3 17 6-6 4 4 8-8" />
          <path d="M15 7h6v6" />
        </svg>
      );
    case 'graduation-cap':
      return (
        <svg {...svgProps}>
          <path d="m2 10 10-5 10 5-10 5-10-5Z" />
          <path d="M6 12v5c0 1.5 2.7 3 6 3s6-1.5 6-3v-5" />
        </svg>
      );
    case 'briefcase':
      return (
        <svg {...svgProps}>
          <rect x="3" y="7" width="18" height="13" rx="2" />
          <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
          <path d="M3 12h18" />
        </svg>
      );
    case 'percent':
      return (
        <svg {...svgProps}>
          <path d="M19 5 5 19" />
          <circle cx="7" cy="7" r="2.2" />
          <circle cx="17" cy="17" r="2.2" />
        </svg>
      );
    case 'plus-circle':
      return (
        <svg {...svgProps}>
          <circle cx="12" cy="12" r="9" />
          <path d="M12 8v8" />
          <path d="M8 12h8" />
        </svg>
      );
    case 'circle':
    default:
      return (
        <svg {...svgProps}>
          <circle cx="12" cy="12" r="6" />
        </svg>
      );
  }
}

export function EntityBadge({
  icon,
  color,
  size = 'md',
}: {
  icon: string;
  color: string;
  size?: 'sm' | 'md';
}) {
  const dim = size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-9 w-9 rounded-lg';
  const glyphSize = size === 'sm' ? 'h-4 w-4' : 'h-[18px] w-[18px]';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center ${dim}`}
      style={{
        backgroundColor: `${color}20`,
        color,
      }}
    >
      <EntityGlyph icon={icon} className={glyphSize} />
    </span>
  );
}
