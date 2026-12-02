import React from 'react';

export type OnlineIconName =
  | 'envelope'
  | 'key'
  | 'duel'
  | 'linked-players'
  | 'history';

interface OnlineIconProps {
  name: OnlineIconName;
  color: string;
  size?: number;
}

/**
 * Crisp 2px-stroke pixel-style SVG icons for Play Online & Game History.
 */
export const OnlineIcon: React.FC<OnlineIconProps> = ({
  name,
  color,
  size = 20,
}) => {
  const common: React.SVGProps<SVGSVGElement> = {
    width: size,
    height: size,
    viewBox: '0 0 20 20',
    fill: 'none',
    shapeRendering: 'crispEdges',
    'aria-hidden': true,
    focusable: false,
    style: { display: 'block' },
  };

  switch (name) {
    case 'envelope':
      return (
        <svg {...common}>
          <rect x="2" y="4" width="16" height="12" stroke={color} strokeWidth="2" />
          <path d="M3 5L10 11L17 5" stroke={color} strokeWidth="2" strokeLinejoin="miter" />
        </svg>
      );

    case 'key':
      return (
        <svg {...common}>
          <rect x="2" y="6" width="7" height="7" stroke={color} strokeWidth="2" />
          <rect x="9" y="9" width="9" height="2" fill={color} />
          <rect x="13" y="11" width="2" height="3" fill={color} />
          <rect x="16" y="11" width="2" height="4" fill={color} />
        </svg>
      );

    case 'duel':
      return (
        <svg {...common}>
          <rect x="2" y="4" width="6" height="6" stroke={color} strokeWidth="2" />
          <rect x="12" y="4" width="6" height="6" stroke={color} strokeWidth="2" />
          <rect x="1" y="12" width="8" height="4" stroke={color} strokeWidth="2" />
          <rect x="11" y="12" width="8" height="4" stroke={color} strokeWidth="2" />
        </svg>
      );

    case 'linked-players':
      return (
        <svg {...common}>
          {/* Left pixel player */}
          <rect x="2" y="4" width="5" height="5" stroke={color} strokeWidth="2" />
          <rect x="1" y="11" width="7" height="5" stroke={color} strokeWidth="2" />
          {/* Center link bridge */}
          <rect x="8" y="8" width="4" height="2" fill={color} />
          {/* Right pixel player */}
          <rect x="13" y="4" width="5" height="5" stroke={color} strokeWidth="2" />
          <rect x="12" y="11" width="7" height="5" stroke={color} strokeWidth="2" />
        </svg>
      );

    case 'history':
      return (
        <svg {...common}>
          <rect x="3" y="3" width="14" height="14" stroke={color} strokeWidth="2" />
          <rect x="9" y="6" width="2" height="5" fill={color} />
          <rect x="9" y="10" width="5" height="2" fill={color} />
        </svg>
      );
  }
};
