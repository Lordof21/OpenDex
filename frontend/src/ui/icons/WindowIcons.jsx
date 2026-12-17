// Pencere başlığının iki ÖZEL ikonu (lucide'de karşılığı yok). 24×24 ızgara, çizgi `currentColor`, lucide ile aynı çizgi kalınlığı/uç
// biçimi: yan yana duran lucide ikonlarından ayırt edilmez ama anlamları ayrışır. `className` ile boyut verilir (size-4 …).
// Seçim 125% ölçekte, 16 px'te, açık ve koyu zeminde yan yana denenerek yapıldı:
//   PcReturnIcon   — "telefondan PC penceresine geri al": hedef olan MONİTÖR + içeri giren kalın ok. "Telefona aktar" düğmesinin
//                    ikonu telefondur (varılacak yer); geri alırken varılacak yer PC penceresidir — düğme aynı kalıpta, ters yönde.
//   PhoneSoundIcon — "ses telefonda çalıyor": bir telefon ve yanından yayılan iki ses dalgası. Dalgalar onu yanındaki
//                    "telefona aktar" düğmesinin düz telefonundan ayırır; koni + telefon yan yana 16 px'te iki ayrı parça gibi okunuyordu.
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
      <rect x="3" y="3" width="9" height="18" rx="2.2" />
      <path d="M6.5 17.6h2" />
      <path d="M15.6 9.3a4.2 4.2 0 0 1 0 5.4" />
      <path d="M18.9 6.6a8 8 0 0 1 0 10.8" />
    </Glyph>
  );
}
