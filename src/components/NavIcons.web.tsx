import React from 'react';
import type { TabId } from '../types/app';

interface NavIconProps {
  tab: TabId;
  color: string;
  size?: number;
}

/**
 * Original 16-bit pixel-style line icons (20×20 grid, 2px crisp strokes)
 * for the five navigation tabs: PHOTOS, BOARDS, HOME, SHOP, MORE.
 */
export const NavIcon: React.FC<NavIconProps> = ({
  tab,
  color,
  size = 18,
}) => {
  switch (tab) {
    case 'photos':
      // Crisp framed photo outline with pixel mountain peaks & sun dot
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          shapeRendering="crispEdges"
          aria-hidden="true"
          style={{ display: 'block' }}
        >
          <rect x="2" y="3" width="16" height="14" stroke={color} strokeWidth="2" />
          <rect x="12" y="6" width="2" height="2" fill={color} />
          <path
            d="M3 15 L7 10 L10 13 L13 10 L17 15"
            stroke={color}
            strokeWidth="2"
            strokeLinejoin="miter"
          />
        </svg>
      );

    case 'boards':
      // Crisp 2×2 sliding tray outline with open bottom-right gap
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          shapeRendering="crispEdges"
          aria-hidden="true"
          style={{ display: 'block' }}
        >
          <rect x="2" y="2" width="7" height="7" stroke={color} strokeWidth="2" />
          <rect x="11" y="2" width="7" height="7" stroke={color} strokeWidth="2" />
          <rect x="2" y="11" width="7" height="7" stroke={color} strokeWidth="2" />
          <rect x="12" y="12" width="2" height="2" fill={color} />
          <rect x="16" y="12" width="2" height="2" fill={color} />
          <rect x="12" y="16" width="2" height="2" fill={color} />
          <rect x="16" y="16" width="2" height="2" fill={color} />
        </svg>
      );

    case 'home':
      // Crisp stepped pixel house / arcade cabinet home outline
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          shapeRendering="crispEdges"
          aria-hidden="true"
          style={{ display: 'block' }}
        >
          <path
            d="M2 10 L10 3 L18 10"
            stroke={color}
            strokeWidth="2"
            strokeLinejoin="miter"
          />
          <path
            d="M4 9 V17 H16 V9"
            stroke={color}
            strokeWidth="2"
            strokeLinejoin="miter"
          />
          <rect x="8" y="12" width="4" height="5" stroke={color} strokeWidth="2" />
        </svg>
      );

    case 'shop':
      // Crisp pixel arcade shop bag / coin tag outline
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          shapeRendering="crispEdges"
          aria-hidden="true"
          style={{ display: 'block' }}
        >
          <rect x="3" y="6" width="14" height="11" stroke={color} strokeWidth="2" />
          <path
            d="M7 6 V4 H13 V6"
            stroke={color}
            strokeWidth="2"
            strokeLinejoin="miter"
          />
          <rect x="9" y="10" width="2" height="4" fill={color} />
          <rect x="8" y="11" width="4" height="2" fill={color} />
        </svg>
      );

    case 'more':
      // Crisp three horizontal pixel menu bars
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 20 20"
          fill="none"
          shapeRendering="crispEdges"
          aria-hidden="true"
          style={{ display: 'block' }}
        >
          <rect x="3" y="4" width="14" height="2" fill={color} />
          <rect x="3" y="9" width="14" height="2" fill={color} />
          <rect x="3" y="14" width="14" height="2" fill={color} />
        </svg>
      );
  }
};
