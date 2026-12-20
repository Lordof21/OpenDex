// The small round buttons that take the place of a notification's time while the pointer (or the keyboard) is on it:
// open its page in this computer's browser · mark read · dismiss. One place for the card (the heads-up toast, the calendar
// panel) and the notification center's rows, which are laid out differently but must not drift apart.
//
// "PC'de aç" appears only for a notification that carries a web page (`model.webUrl`, chosen and verified on the phone) and only
// where the caller can open it (`onOpenOnPc`). Its tooltip names the site — unless private mode hides what the notification says.
import React from 'react';
import { Check, ExternalLink, X } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

const LOOK = {
  card: { size: 'size-5', idle: 'text-notification-foreground/60', hover: 'hover:bg-notification-hover', close: 'hover:text-notification-foreground' },
  row: { size: 'size-6', idle: 'text-muted-foreground', hover: 'hover:bg-muted', close: 'hover:text-foreground' },
};

const stop = (fn) => (event) => {
  event.stopPropagation();
  fn?.(event);
};

export default function NotificationActionButtons({ model, look = 'card', privacy = false, onOpenOnPc, onMarkRead, onDismiss }) {
  const style = LOOK[look] || LOOK.card;
  const base = cn('grid place-items-center rounded-full transition-colors', style.size, style.idle, style.hover);
  const pcLabel = privacy || !model.webHost ? t('links.pc_de_ac') : t('links.pc_de_ac_site', { host: model.webHost });
  return (
    <>
      {model.webUrl && onOpenOnPc && (
        <button
          type="button"
          data-testid="notification-open-pc"
          onClick={stop(() => onOpenOnPc(model))}
          className={cn(base, 'hover:text-notification-accent')}
          aria-label={pcLabel}
          title={pcLabel}
        >
          <ExternalLink className="size-3" strokeWidth={2.4} />
        </button>
      )}
      {model.unread && onMarkRead && (
        <button
          type="button"
          onClick={stop(() => onMarkRead(model))}
          className={cn(base, 'hover:text-status-active')}
          aria-label={t('notifications.okundu_olarak_isaretle')}
          title={t('notifications.okundu')}
        >
          <Check className="size-3" strokeWidth={2.4} />
        </button>
      )}
      <button
        type="button"
        onClick={stop(() => onDismiss?.(model))}
        className={cn(base, style.close)}
        aria-label={t('notifications.bildirimi_kapat')}
        title={t('common.kapat')}
      >
        <X className="size-3" strokeWidth={2.4} />
      </button>
    </>
  );
}
