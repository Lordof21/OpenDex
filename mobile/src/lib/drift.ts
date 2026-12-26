import { useEffect } from 'react';
import { create } from 'zustand';

const MOST = 3;                 // dp
const EVERY_MS = 60_000;

/** On a black screen that stays on for hours nothing may stand still. What stands together moves together, so all of it asks here. */
export const useDrift = create<{ x: number; y: number }>(() => ({ x: 0, y: 0 }));

export function useDrifting(): void {
  useEffect(() => {
    const any = () => Math.round((Math.random() * 2 - 1) * MOST);
    const timer = setInterval(() => useDrift.setState({ x: any(), y: any() }), EVERY_MS);
    return () => clearInterval(timer);
  }, []);
}
