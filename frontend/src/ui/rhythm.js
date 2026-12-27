// The one measure of every panel and dialog (the tray panel's Phone tab is where it was first worked out). Each value is
// written here once; a part that needs it imports it instead of writing its own.
//
//   Primary row     48 px pill; the discs inside it (switch, button, cover, play) are 40 px, 4 px from its edge
//                   (1 px border + 3 px padding). Round controls standing alone are 48 px too.
//   Secondary row   40 px pill (clipboard, shortcuts, actions under a page); its discs are 32 px.
//   Card row        44 px (a section's head, a list row); a value pill in it is 28 px.
//   Icon button     32 px, round (header gear, ⋯, close, back).
//   Corners         a card 16 px, a part inside a card 12 px, pills and buttons fully round.
//   Type            title 12–12.5 semibold, line 11, second line 10.5; a label over a group 11.5 semibold, sentence case;
//                   a chip 10. Nothing smaller, nothing in capitals.
// The tiles of the panels (corner 18 px, panel 400×580) and what ink means there: ui/Bento.jsx. How a tile opens: ui/Morph.jsx.
export const PILL_ROW = 'flex h-12 items-center rounded-full border border-border/70 bg-card p-[3px] shadow-xs';
export const PILL_ROW_SM = 'flex h-10 items-center rounded-full border border-border/70 bg-card p-[3px] shadow-xs';
export const DISC = 'size-10 rounded-full';
export const DISC_SM = 'size-8 rounded-full';
export const CARD_ROW = 'h-11';
export const INSET = 'rounded-xl';

export const TEXT = {
  title: 'text-[12.5px] font-semibold tracking-[-0.01em]',
  line: 'text-[11px]',
  sub: 'text-[11px]',
  label: 'text-[11.5px] font-semibold text-muted-foreground',
  chip: 'text-[11px] font-semibold',
};
