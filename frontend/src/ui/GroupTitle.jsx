// The name over a group of tiles: whose settings these are.
import React from 'react';
import { cn } from '../lib/utils.js';

export default function GroupTitle({ children, hint, className, ...rest }) {
  return (
    <h3 className={cn('flex h-[18px] shrink-0 items-baseline gap-1.5 px-1 text-[12px] font-semibold tracking-[-0.01em]', className)} {...rest}>
      {children}
      {hint && <span className="min-w-0 truncate text-[11px] font-medium tracking-normal text-muted-foreground">{hint}</span>}
    </h3>
  );
}
