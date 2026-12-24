// Parts of the Workspace task hub (WorkspaceTaskHub.jsx): group names, rows and tiles. The window Hub has a form of its own (HubPanel.jsx).
import React from 'react';
import { Check } from 'lucide-react';
import { Kick } from '../../ui/Kick.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

/** The task hub's width. */
export const HUB_PANEL_WIDTH_PX = 320;

/** A group's name over its card: sentence case, like every panel's. */
export function HubSection({ children }) {
  return <p className="px-2 pb-0.5 pt-1.5 text-[11.5px] font-semibold leading-4 text-muted-foreground">{children}</p>;
}

/** Groups are cards now; between two of them a little air is enough. */
export function HubDivider() {
  return <div className="h-1.5" aria-hidden="true" />;
}

// Satır: `choice` = seçmeli (aria-pressed; `checked` = seçili, tik gösterir). `destructive`: geri alınamaz eylem.
// `compact`: tek satır, açıklama yalnız ipucunda. `dense`: açıklama görünür ama satır alçak (küçük simge kutusu).
export function HubAction({ icon, label, detail, onClick, trailing, emphasized = false, disabled = false, destructive = false, choice = false, checked = false, compact = false, dense = false, testId }) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      aria-busy={disabled || undefined}
      aria-pressed={choice ? checked : undefined}
      title={compact ? detail : undefined}
      className={cn(
        'group/action flex h-auto w-full items-center justify-start gap-2.5 rounded-xl px-2 text-left transition-colors hover:bg-accent cursor-pointer disabled:cursor-progress disabled:opacity-70 disabled:hover:bg-transparent',
        compact ? 'py-1.5' : dense ? 'py-1' : 'py-2.5',
        (emphasized || checked) && 'bg-secondary',
        destructive && 'hover:bg-destructive/10'
      )}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
    >
      <span className={cn('grid shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition-transform duration-200 group-hover/action:-rotate-6 group-hover/action:scale-105', dense || compact ? 'size-8' : 'size-9', destructive && 'bg-destructive/10 text-destructive')}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[12px] font-semibold', destructive && 'text-destructive')}>{label}</span>
        {detail && !compact && <span className="block truncate text-[11px] font-normal text-muted-foreground">{detail}</span>}
      </span>
      {checked && (
        <span className="grid size-4 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden="true">
          <Check className="size-2.5" strokeWidth={3.5} />
        </span>
      )}
      {trailing && <span className="text-muted-foreground">{trailing}</span>}
    </button>
  );
}

/**
 * Karo. `size`: 'tile' (büyük, simge üstte), 'mini' (küçük, simge üstte, tek sırada dörde kadar), 'row' (tek satır). `toggle`: açık/kapalı
 * bir ayar (aria-pressed, açıkken nokta); false → tek seferlik eylem. `hint` yalnız ipucunda (mini) ya da altta (tile) görünür.
 */
export function HubTile({ icon, label, hint, active = false, onClick, className, badge, testId, compact = false, size, toggle = true, disabled = false }) {
  const kind = size || (compact ? 'row' : 'tile');
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      aria-busy={disabled || undefined}
      title={kind === 'mini' ? (hint ? `${label} — ${hint}` : label) : undefined}
      className={cn(
        'relative flex min-w-0 overflow-hidden rounded-xl text-center transition-[background-color,color,transform] duration-150 cursor-pointer active:scale-[0.97] disabled:cursor-progress disabled:opacity-70',
        kind === 'row' && 'min-h-10 flex-row items-center justify-center gap-2 px-2 py-2',
        kind === 'tile' && 'min-h-[74px] flex-col items-center justify-center gap-1.5 px-2 py-2',
        kind === 'mini' && 'min-h-[52px] flex-col items-center justify-center gap-0.5 px-1 py-1',
        toggle && active
          ? 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground'
          : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        className
      )}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
      aria-pressed={toggle ? active : undefined}
      aria-label={toggle ? `${label}: ${active ? t('common.acik') : t('common.kapali')}` : label}
    >
      {/* A switch that turns on gives its icon a turn (the panels' moving icons). */}
      <span className={cn('grid shrink-0 place-items-center rounded-full bg-background/20', kind === 'tile' ? 'size-7' : 'size-6')}>
        {toggle ? <Kick on={active}>{icon}</Kick> : icon}
      </span>
      <span className={cn(
        'whitespace-normal font-semibold',
        kind === 'row' ? 'min-w-0 truncate text-[11px] leading-[14px]'
          : 'line-clamp-2 w-full text-[11px] leading-[13px]',
      )}
      >
        {label}
      </span>
      {hint && kind === 'tile' && <span className="-mt-1 line-clamp-2 w-full whitespace-normal text-[11px] leading-[13px] opacity-80">{hint}</span>}
      {badge != null && (
        <span className="absolute left-1.5 top-1.5 min-w-4 rounded-full bg-background/30 px-1 text-center font-mono text-[11px] font-bold leading-4" aria-hidden="true">
          {badge}
        </span>
      )}
      {toggle && active && (
        <span
          className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-status-active ring-2 ring-primary-foreground/70"
          aria-hidden="true"
        />
      )}
    </button>
  );
}
