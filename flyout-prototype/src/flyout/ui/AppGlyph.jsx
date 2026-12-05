// Telefon uygulaması simgesi. Gerçek üründe telefondan çekilen simge (AppIcon) gelir; burada renk + işaretle çizilir.
import { useId } from 'react';
import {
  AppWindow,
  AudioLines,
  Briefcase,
  Calculator,
  Camera,
  Clock,
  Contact,
  GraduationCap,
  Images,
  KeyRound,
  Landmark,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Music,
  Phone,
  Play,
  Send,
  Settings,
  Smartphone,
  StickyNote,
  Triangle,
  Users,
  Utensils,
  Video,
} from 'lucide-react';
import { appByPkg, PHONE_SCREEN } from '../../mock/apps.js';
import { cn } from '../../lib/cn.js';

// Yalnız kullanılan simgeler (tüm lucide paketini içeri almamak için).
const ICONS = {
  AppWindow,
  AudioLines,
  Briefcase,
  Calculator,
  Camera,
  Clock,
  Contact,
  GraduationCap,
  Images,
  KeyRound,
  Landmark,
  Mail,
  MapPin,
  MessageCircle,
  MessageSquare,
  Music,
  Phone,
  Play,
  Send,
  Settings,
  Smartphone,
  StickyNote,
  Triangle,
  Users,
  Utensils,
  Video,
};

export function AppGlyph({ pkg, app: appProp, size = 32, className, badge }) {
  const app = appProp ?? appByPkg(pkg) ?? PHONE_SCREEN;
  const g = app.glyph;
  const radius = g.round ? size / 2 : Math.round(size * 0.27);
  const light = g.bg === '#ffffff';

  let inner = null;
  let background = g.bg;
  if (g.kind === 'icon') {
    const Icon = ICONS[g.icon] ?? AppWindow;
    inner = <Icon style={{ width: size * 0.56, height: size * 0.56, color: g.fg }} strokeWidth={2.2} fill={g.fill ? g.fg : 'none'} />;
  } else if (g.kind === 'text') {
    inner = (
      <span style={{ color: g.fg, fontSize: size * (g.size ?? 0.5), lineHeight: 1 }} className="font-extrabold tracking-[-0.03em]">
        {g.text}
      </span>
    );
  } else if (g.kind === 'chrome') {
    background = '#ffffff';
    inner = <ChromeMark size={size * 0.74} />;
  } else if (g.kind === 'playstore') {
    background = '#ffffff';
    inner = <PlayStoreMark size={size * 0.62} />;
  } else if (g.kind === 'instagram') {
    background = 'radial-gradient(circle at 30% 107%, #fdf497 0%, #fdf497 5%, #fd5949 45%, #d6249f 60%, #285AEB 90%)';
    inner = <InstagramMark size={size * 0.6} />;
  }

  return (
    // Simge süstür: ekran okuyucu adı zaten satırdan/kutucuktan okur (harf simgeleri "N Netflix" diye okunmasın).
    <span className={cn('relative inline-flex shrink-0', className)} style={{ width: size, height: size }} aria-hidden="true">
      <span
        className="flex size-full items-center justify-center overflow-hidden"
        style={{
          borderRadius: radius,
          background,
          boxShadow: light || g.kind === 'chrome' || g.kind === 'playstore' ? 'inset 0 0 0 1px rgb(0 0 0 / 0.09)' : 'inset 0 0 0 1px rgb(0 0 0 / 0.05)',
        }}
      >
        {inner}
      </span>
      {badge && <GlyphBadge kind={badge} size={size} />}
    </span>
  );
}

/** Simgenin sağ alt köşesindeki durum rozeti: ses çalıyor ya da telefonda bekliyor. */
function GlyphBadge({ kind, size }) {
  const d = Math.max(12, Math.round(size * 0.39)); // 36 → 14 px, 32 → 12 px
  const Icon = kind === 'playing' ? AudioLines : Smartphone;
  return (
    <span
      className="absolute flex items-center justify-center rounded-full bg-primary text-primary-foreground ring-2 ring-flyout"
      style={{ width: d, height: d, right: -Math.round(d * 0.25), bottom: -Math.round(d * 0.25) }}
      aria-hidden="true"
    >
      <Icon style={{ width: Math.round(d * 0.58), height: Math.round(d * 0.58) }} strokeWidth={2.6} />
    </span>
  );
}

function ChromeMark({ size }) {
  return (
    <span
      className="relative block rounded-full"
      style={{ width: size, height: size, background: 'conic-gradient(from -60deg, #db4437 0 120deg, #f4b400 0 240deg, #0f9d58 0 360deg)' }}
    >
      <span className="absolute inset-[27%] rounded-full bg-white" />
      <span className="absolute inset-[34%] rounded-full" style={{ background: '#4285f4' }} />
    </span>
  );
}

function PlayStoreMark({ size }) {
  const id = useId();
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}a`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#00c3ff" />
          <stop offset="0.45" stopColor="#00e48a" />
          <stop offset="0.75" stopColor="#ffd500" />
          <stop offset="1" stopColor="#ff3d55" />
        </linearGradient>
      </defs>
      <path d="M5 2.8c-.5.3-.8.8-.8 1.5v15.4c0 .7.3 1.2.8 1.5l9.6-9.2L5 2.8Z" fill={`url(#${id}a)`} />
      <path d="m14.6 12 3 2.9 3.2-1.8c.9-.5.9-1.7 0-2.2l-3.2-1.8-3 2.9Z" fill="#ffc400" />
      <path d="M5 21.2c.4.2.9.2 1.4-.1l11.2-6.2-3-2.9L5 21.2Z" fill="#ff3d55" />
      <path d="M5 2.8 14.6 12l3-2.9L6.4 2.9C5.9 2.6 5.4 2.6 5 2.8Z" fill="#00d26a" />
    </svg>
  );
}

function InstagramMark({ size }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="#fff" strokeWidth="2.2" aria-hidden="true">
      <rect x="3" y="3" width="18" height="18" rx="5.5" />
      <circle cx="12" cy="12" r="4.2" />
      <circle cx="17.3" cy="6.7" r="0.6" fill="#fff" stroke="none" />
    </svg>
  );
}
