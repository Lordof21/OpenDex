// The QR code on screen as the backend sees it (event `pairing_state`): waiting → scanned → connected, or expired / failed.
// Kept by the code's service name, so an event about an older code never touches the one being shown.
import { create } from 'zustand';

export const usePairingStore = create(() => ({ service: null, state: null, reason: null }));

export function applyPairingState(payload) {
  if (!payload?.service_name || !payload.state) return;
  usePairingStore.setState({ service: payload.service_name, state: payload.state, reason: payload.reason ?? null });
}
