import React from 'react';

interface CordaLogoMarkProps {
  size?: number;
  busy?: boolean;
  className?: string;
}

/**
 * Corda (#03 Swiss Minimalist Monoline) pure-vector geometric mark.
 * Three mathematically concentric rounded-cap C-chord arcs radiating from
 * a central electric-cobalt indelible memory node, optically tuned for 16–32px UI clarity.
 */
export const CordaLogoMark: React.FC<CordaLogoMarkProps> = ({
  size = 20,
  busy = false,
  className = '',
}) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 32 32"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={`corda-logo-mark ${busy ? 'is-busy' : ''} ${className}`.trim()}
    aria-hidden="true"
  >
    <g stroke="#FFFFFF" strokeWidth="2.1" strokeLinecap="round" fill="none">
      {/* Outer harmonic arc (R = 11.4, center 17.2, 16, +/-42 deg) */}
      <path className="corda-arc corda-arc-3" d="M 25.67 23.63 A 11.4 11.4 0 1 1 25.67 8.37" />
      {/* Middle harmonic arc (R = 7.9) */}
      <path className="corda-arc corda-arc-2" d="M 23.07 21.29 A 7.9 7.9 0 1 1 23.07 10.71" />
      {/* Inner primary arc (R = 4.4) */}
      <path className="corda-arc corda-arc-1" d="M 20.47 18.94 A 4.4 4.4 0 1 1 20.47 13.06" />
    </g>
    {/* Electric-cobalt central indelible memory core */}
    <circle className="corda-core-dot" cx="17.2" cy="16" r="1.95" fill="#2B6BFF" />
  </svg>
);
