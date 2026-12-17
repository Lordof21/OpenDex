// What a window is called: the tail of a package name ("vending") is never a name.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api.js', () => ({ api: { get: vi.fn(), post: vi.fn() } }));

import { appTitleFor, prettifyPackage, resolveAppDisplayName } from '../src/desktop/appRegistry.js';

describe('appTitleFor — what a window\'s title says', () => {
  it('Play Store is "Play Store", not the tail of com.android.vending', () => {
    expect(appTitleFor('com.android.vending')).toBe('Play Store');
    expect(appTitleFor('com.android.vending', 'vending')).toBe('Play Store');       // the tail handed in as a "label"
  });

  it('a real label that was handed in (the phone\'s own) is kept', () => {
    expect(appTitleFor('com.example.notes', 'Daily notes')).toBe('Daily notes');
    expect(appTitleFor('com.android.vending', 'Google Play Store')).toBe('Google Play Store');
  });

  it('a package that nothing knows is tidied, not left as its raw tail or the whole package', () => {
    expect(appTitleFor('com.example.my_notes')).toBe('My notes');
    expect(appTitleFor('com.example.my_notes', 'my_notes')).toBe('My notes');
    expect(appTitleFor('com.example.my_notes', 'com.example.my_notes')).toBe('My notes');
  });

  it('the built-in apps keep their own names', () => {
    expect(appTitleFor('com.opendex.files')).toBe('Dosyalar');
  });
});

describe('resolveAppDisplayName keeps its contract', () => {
  it('an app nothing knows comes back as its package (callers tidy it their own way)', () => {
    expect(resolveAppDisplayName('com.example.zzz')).toBe('com.example.zzz');
  });
});

describe('prettifyPackage', () => {
  it('capitalises the last part and spaces it out', () => {
    expect(prettifyPackage('com.android.vending')).toBe('Vending');
    expect(prettifyPackage('com.some.photo-editor')).toBe('Photo editor');
    expect(prettifyPackage('')).toBe('');
  });
});
