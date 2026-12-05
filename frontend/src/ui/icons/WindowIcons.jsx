// Pencere başlığının iki ÖZEL ikonu (lucide'de karşılığı yok). 24×24 ızgara, çizgi `currentColor`, lucide ile aynı çizgi kalınlığı/uç
// biçimi: yan yana duran lucide ikonlarından ayırt edilmez ama anlamları ayrışır. `className` ile boyut verilir (size-4 …).
// Seçim 125% ölçekte, 16 px'te, açık ve koyu zeminde yan yana denenerek yapıldı:
//   PcReturnIcon   — "telefondan PC penceresine geri al": hedef olan MONİTÖR + içeri giren kalın ok. "Telefona aktar" düğmesinin
//                    ikonu telefondur (varılacak yer); geri alırken varılacak yer PC penceresidir — düğme aynı kalıpta, ters yönde.
//   PhoneSoundIcon — "ses telefonda çalıyor": hoparlör konisi + telefon. Yalnız telefon çizmek yanındaki "telefona aktar" ikonuyla
//                    karışıyordu; koni sesi, telefon yerini söyler.
import React from 'react';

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
