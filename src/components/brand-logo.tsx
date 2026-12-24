interface BrandLogoProps {
  size?: number;
  className?: string;
}

/** Shared monochrome obsidian benchmark mark matching the app favicon. */
export function BrandLogo({ size = 18, className = '' }: BrandLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden="true"
      className={`shrink-0 ${className}`.trim()}
    >
      <rect
        x="1"
        y="1"
        width="30"
        height="30"
        rx="7"
        fill="#111111"
        stroke="#3F3F46"
        strokeWidth="1.4"
      />
      <rect x="8.5" y="15.5" width="3" height="8" rx="1.5" fill="#A1A1AA" />
      <rect x="14.5" y="8.5" width="3" height="15" rx="1.5" fill="#FFFFFF" />
      <rect x="20.5" y="12" width="3" height="11.5" rx="1.5" fill="#E4E4E7" />
    </svg>
  );
}
