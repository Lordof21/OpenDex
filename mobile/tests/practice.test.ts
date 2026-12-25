import { LESSONS, madeInstead, nextLesson } from '../src/lib/gestures';
import { TouchReader, type Touch } from '../src/lib/practice';

const at = (...places: [number, number][]): Touch[] => places.map(([x, y], id) => ({ id: String(id), x, y }));

test('one finger that rests and two that spread enlarge the picture', () => {
  const touch = new TouchReader('glass');
  expect(touch.read(at([50, 300]), 0)).toBeNull();
  expect(touch.read(at([50, 300], [200, 300]), 300)).toBeNull();
  expect(touch.read(at([50, 300], [200, 300], [300, 300]), 340)).toBeNull();
  expect(touch.read(at([50, 300], [150, 300], [350, 300]), 400)).toBe('glass');
  expect(touch.scale).toBeCloseTo(2);
  expect(touch.read(at([50, 300], [100, 300], [400, 300]), 420)).toBeNull();     // its name is said once
  expect(touch.scale).toBeCloseTo(3);
});

test('three fingers that land together are not that', () => {
  const touch = new TouchReader('glass');
  touch.read(at([50, 300]), 0);
  touch.read(at([50, 300], [200, 300], [300, 300]), 40);
  expect(touch.read(at([50, 300], [100, 300], [400, 300]), 600)).toBeNull();
});

test('two fingers are enough on a mouse’s picture', () => {
  const touch = new TouchReader('zoom');
  touch.read(at([100, 300], [200, 300]), 0);
  expect(touch.read(at([80, 300], [220, 300]), 20)).toBe('zoom');
});

test('along the bar, up from it, and into the list of a held tab', () => {
  const along = new TouchReader('bar');
  along.read(at([100, 20]), 0);
  along.read(at([160, 20]), 50);
  expect(along.slid).toBe(60);
  expect(along.read([], 90)).toBe('tab_slide');

  const up = new TouchReader('bar');
  up.read(at([100, 60]), 0);
  up.read(at([130, 60]), 50);
  expect(up.read(at([130, 10]), 80)).toBe('tab_kept');
  expect(up.read([], 90)).toBeNull();

  const list = new TouchReader('bar');
  list.read(at([100, 60]), 0);
  expect(list.held()).toBe(true);
  list.read(at([102, 10]), 400);
  expect(list.read([], 420)).toBe('tab_peek');

  const short = new TouchReader('bar');
  short.read(at([100, 60]), 0);
  expect(short.read([], 90)).toBeNull();
});

test('the next lesson is one that is not known, and none is left at the end', () => {
  const [first, second, third] = LESSONS;
  expect(nextLesson((lesson) => lesson === first)).toBe(second);
  expect(nextLesson((lesson) => lesson === second, first)).toBe(third);
  expect(nextLesson((lesson) => lesson !== first, third)).toBe(first);
  expect(nextLesson(() => true)).toBeNull();
  expect(madeInstead('tap2')?.name).toBe('gesture.tap2');
  expect(madeInstead('move')).toBeUndefined();
});
