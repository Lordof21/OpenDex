/**
 * Reads the few gestures that are not the pad's while they are learned: those on a live picture and on the tab bar. The pad's own are
 * read by the pad itself (`practice` of PadViewNativeComponent.ts). Lengths in dp, times in milliseconds. The numbers are those of
 * GlassGrip.java and TabBar.tsx.
 */
export type TouchKind = 'glass' | 'zoom' | 'bar';
export type Touch = Readonly<{ id: string; x: number; y: number }>;

const REST_MS = 200;
const REST = 12;
const SPREAD = 32;           // so much wider or narrower is meant
export const HOLD_MS = 220;
const MEANT = 12;
const SLID = 42;             // half a tab
const GIVE_UP = 40;

const spanOf = ([a, b]: readonly Touch[]) => (a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0);

export class TouchReader {
  /** How much the picture is enlarged, 1 to 4. */
  scale = 1;
  /** Of the finger on the bar, sideways, once it slides; null before. */
  slid: number | null = null;
  /** The list of the held tab is open. */
  isListed = false;

  private first: (Touch & { time: number }) | null = null;
  private hasRested = false;
  private last: Touch | null = null;
  private span = 0;
  private from = 1;
  private count = 0;
  private isOver = false;    // it has its name, or was given up

  constructor(private readonly kind: TouchKind) {}

  /** After a finger landed or lifted, and after each movement. The name of the gesture, once. */
  read(touches: readonly Touch[], time: number): string | null {
    const had = this.count;
    this.count = touches.length;
    if (touches.length === 0) return had > 0 ? this.end() : null;
    if (had === 0) this.begin(touches[0]!, time);
    this.last = touches[0]!;
    return this.kind === 'bar' ? this.along(touches[0]!) : this.spread(touches, had, time);
  }

  /** The finger has been on the bar for {@link HOLD_MS}. */
  held(): boolean {
    this.isListed = this.kind === 'bar' && this.count > 0 && !this.isOver && this.slid === null;
    return this.isListed;
  }

  private begin(touch: Touch, time: number): void {
    this.first = { ...touch, time };
    this.hasRested = false;
    this.isOver = this.isListed = false;
    this.slid = null;
  }

  private spread(touches: readonly Touch[], had: number, time: number): string | null {
    const first = this.first!;
    if (this.kind === 'glass') {
      const thumb = touches.find((touch) => touch.id === first.id);
      // It has to rest before the others land; three that land together are the PC's.
      if (had === 1 && touches.length > 1) this.hasRested = time - first.time >= REST_MS;
      if (!thumb || Math.hypot(thumb.x - first.x, thumb.y - first.y) > REST) this.hasRested = false;
    }
    const two = this.kind === 'glass' ? touches.filter((touch) => touch.id !== first.id) : touches;
    if (two.length !== 2 || (this.kind === 'glass' && !this.hasRested)) {
      this.span = 0;
      return null;
    }
    const span = spanOf(two);
    if (this.span === 0 || touches.length !== had) {
      this.span = Math.max(1, span);
      this.from = this.scale;
      return null;
    }
    this.scale = Math.min(4, Math.max(1, this.from * (span / this.span)));
    if (this.isOver || Math.abs(span - this.span) < SPREAD) return null;
    this.isOver = true;
    return this.kind;
  }

  private along(touch: Touch): string | null {
    const dx = touch.x - this.first!.x;
    const dy = touch.y - this.first!.y;
    if (this.isOver) return null;
    if (this.isListed ? Math.abs(dx) >= 2 * MEANT && dy > -MEANT : Math.abs(dx) > MEANT) {
      this.isListed = false;
      this.slid = dx;
    }
    if (this.slid === null) return null;
    this.slid = dx;
    if (dy > -GIVE_UP) return null;
    this.slid = null;
    this.isOver = true;
    return 'tab_kept';
  }

  private end(): string | null {
    const slid = this.slid;
    const isUp = this.last !== null && this.first !== null && this.last.y - this.first.y < -MEANT;
    const wasListed = this.isListed;
    this.slid = null;
    this.isListed = false;
    this.last = null;
    if (this.kind !== 'bar' || this.isOver) return null;
    if (slid !== null) return Math.abs(slid) >= SLID ? 'tab_slide' : null;
    return wasListed && isUp ? 'tab_peek' : null;
  }
}
