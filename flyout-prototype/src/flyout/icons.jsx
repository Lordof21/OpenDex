// Özel simgeler. PcReturnIcon ve PhoneSoundIcon frontend/src/ui/icons/WindowIcons.jsx'ten birebir.
import { useId } from 'react';

function Glyph({ name, className, strokeWidth = 2, children, ...rest }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
      data-icon={name}
      {...rest}
    >
      {children}
    </svg>
  );
}

export function PcReturnIcon(props) {
  return (
    <Glyph name="pc-return" {...props}>
      <rect x="2" y="3.5" width="14" height="10.5" rx="2" />
      <path d="M6 19h6M9 14v5" />
      <path d="M22 8.75H11.5" />
      <path d="m15 5.25-3.5 3.5L15 12.25" />
    </Glyph>
  );
}

export function PhoneSoundIcon(props) {
  return (
    <Glyph name="phone-sound" {...props}>
      <path d="M2.5 9.3v5.4h3.2l3.8 3.4V5.9L5.7 9.3H2.5Z" />
      <rect x="14" y="5" width="7.5" height="14" rx="2" />
      <path d="M16.9 16.3h1.7" />
    </Glyph>
  );
}

/** "Yansıtırken telefon ekranını kapat": telefon + çapraz çizgi. */
export function PhoneScreenOffIcon(props) {
  return (
    <Glyph name="phone-screen-off" {...props}>
      <rect x="6" y="2.5" width="12" height="19" rx="2.4" />
      <path d="M11 18.2h2" />
      <path d="M3 3l18 18" />
    </Glyph>
  );
}

/** OpenDeX işareti: masaüstü penceresi + sağ alt köşesine binen telefon (tepsi ikonu, bildirim başlığı). */
export function OpenDexMark({ className, strokeWidth = 1.8 }) {
  const id = useId();
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <defs>
        <mask id={id}>
          <rect width="24" height="24" fill="white" />
          <rect x="11.6" y="7.6" width="11.3" height="15.8" rx="3" fill="black" />
        </mask>
      </defs>
      <g mask={`url(#${id})`}>
        <rect x="1.8" y="3.2" width="16.4" height="12.6" rx="2.2" />
        <path d="M1.8 6.8h16.4" />
      </g>
      <rect x="13.4" y="9.4" width="7.8" height="12.4" rx="1.8" />
      <path d="M16.4 19.2h1.8" />
    </svg>
  );
}

export function WindowsLogo({ className }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <defs>
        <linearGradient id="win-logo" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4cc2ff" />
          <stop offset="1" stopColor="#0f6cbd" />
        </linearGradient>
      </defs>
      <path fill="url(#win-logo)" d="M3 3h8.5v8.5H3zM12.5 3H21v8.5h-8.5zM3 12.5h8.5V21H3zM12.5 12.5H21V21h-8.5z" />
    </svg>
  );
}

/** Wi-Fi gücü (0-3 çubuk), Windows'taki gibi dolu/soluk yaylar. */
export function SignalArcs({ level = 3, className }) {
  const arcs = ['M12 19.2h.01', 'M8.6 15.6a4.8 4.8 0 0 1 6.8 0', 'M5.4 12.4a9.3 9.3 0 0 1 13.2 0', 'M2.2 9.2a13.8 13.8 0 0 1 19.6 0'];
  return (
    <svg viewBox="0 0 24 24" className={className} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      {arcs.map((d, i) => (
        <path key={d} d={d} opacity={i === 0 || i <= level ? 1 : 0.28} strokeWidth={i === 0 ? 3 : 2} />
      ))}
    </svg>
  );
}
