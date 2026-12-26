// An icon that was fetched anew is new everywhere, not only on the desktop.
import React from 'react';
import { afterEach, expect, it } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import AppIcon from '../src/ui/AppIcon.jsx';
import { iconRenewed, useIconVersions } from '../src/ui/iconVersions.js';

afterEach(() => {
  cleanup();
  useIconVersions.setState({}, true);
  window.localStorage.clear();
});

it('every place that shows the app asks for the new icon, and keeps doing so after a reload', () => {
  const { container } = render(<><AppIcon pkg="com.a" size={16} /><AppIcon pkg="com.a" size={34} /><AppIcon pkg="com.b" /></>);
  const sources = () => [...container.querySelectorAll('img')].map((img) => img.getAttribute('src'));
  expect(sources().some((src) => src.includes('v='))).toBe(false);
  act(() => iconRenewed('com.a'));
  const [title, taskbar, other] = sources();
  expect(title).toMatch(/com\.a\?v=\d+/);
  expect(taskbar).toBe(title);
  expect(other).not.toContain('v=');
  expect(JSON.parse(window.localStorage.getItem('opendex.iconVersions'))['com.a']).toBe(useIconVersions.getState()['com.a']);
});
