import React from 'react';

interface PixelTrophyProps {
  size?: number;
  calm?: boolean;
}

/**
 * Original 16-bit pixel-art arcade trophy SVG (crispEdges).
 * Warm arcade orange/amber for the winner, calm dusty-cream/graphite for the runner-up.
 */
export const PixelTrophy: React.FC<PixelTrophyProps> = ({
  size = 84,
  calm = false,
}) => {
  const main = calm ? '#D8D4C8' : '#FF8A16';
  const hi = calm ? '#F4F3EF' : '#FFF0D0';
  const shade = calm ? '#94989E' : '#C95E08';
  const base = calm ? '#55585C' : '#3A3D42';
  const ink = '#161820';

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      shapeRendering="crispEdges"
      aria-hidden={true}
      focusable={false}
      style={{ display: 'block' }}
    >
      {/* Cup outline */}
      <rect x="6" y="2" width="12" height="2" fill={ink} />
      <rect x="5" y="4" width="14" height="8" fill={ink} />
      <rect x="7" y="12" width="10" height="2" fill={ink} />
      {/* Left & Right handles */}
      <rect x="2" y="5" width="3" height="2" fill={ink} />
      <rect x="2" y="7" width="2" height="3" fill={ink} />
      <rect x="3" y="9" width="2" height="2" fill={ink} />
      <rect x="19" y="5" width="3" height="2" fill={ink} />
      <rect x="20" y="7" width="2" height="3" fill={ink} />
      <rect x="19" y="9" width="2" height="2" fill={ink} />
      {/* Handle inner pixels */}
      <rect x="3" y="6" width="2" height="1" fill={main} />
      <rect x="3" y="7" width="1" height="2" fill={main} />
      <rect x="19" y="6" width="2" height="1" fill={shade} />
      <rect x="20" y="7" width="1" height="2" fill={shade} />
      {/* Cup body fill */}
      <rect x="6" y="4" width="12" height="7" fill={main} />
      <rect x="8" y="11" width="8" height="2" fill={main} />
      {/* Specular highlight & right shading */}
      <rect x="7" y="5" width="2" height="5" fill={hi} />
      <rect x="15" y="4" width="3" height="7" fill={shade} />
      <rect x="13" y="11" width="3" height="2" fill={shade} />
      {/* Stem */}
      <rect x="9" y="14" width="6" height="3" fill={ink} />
      <rect x="10" y="14" width="4" height="3" fill={main} />
      <rect x="12" y="14" width="2" height="3" fill={shade} />
      {/* Base */}
      <rect x="6" y="17" width="12" height="5" fill={ink} />
      <rect x="7" y="18" width="10" height="3" fill={base} />
      <rect x="8" y="18" width="8" height="1" fill="#7C8087" />
      <rect x="10" y="19" width="4" height="1" fill={hi} />
    </svg>
  );
};
