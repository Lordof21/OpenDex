// One icon per choice, shared by the settings sections and the Window tab's tiles.
import {
  Aperture, Ban, BadgeInfo, Clapperboard, Crop, Expand, Film, Frame, Leaf, Maximize, Minimize2, Monitor, MonitorUp, PictureInPicture2, PlaneLanding,
  Rocket, Scale, Scaling, Signal, SignalHigh, SignalLow, SignalMedium, Smartphone, Sparkles, SquareX, Tablet, TabletSmartphone, Zap,
} from 'lucide-react';

export const RESOLUTION_ICONS = {
  dynamic: Scaling, dynamic_fix: Frame, phone_scale: Smartphone, '1080p': Monitor, tablet: Tablet, '2k': MonitorUp, '2.5k': TabletSmartphone,
};
export const FIT_ICONS = { fit: Minimize2, fill: Expand, cover: Crop };
export const BITRATE_ICONS = { 4: SignalLow, 8: SignalMedium, 12: SignalHigh, 16: Signal, 20: Rocket };
export const FPS_ICONS = { 15: Leaf, 30: Scale, 60: Zap, 120: Rocket };
export const CODEC_ICONS = { auto: Sparkles, h265: Film, av1: Aperture, h264: Clapperboard };
export const HANDOFF_ICONS = { fullscreen: Maximize, freeform: PictureInPicture2 };
export const PRELANDING_ICONS = { auto: Sparkles, on: PlaneLanding, off: Ban };
export const CLOSE_ICONS = { keep: Smartphone, close: SquareX };
export const APP_CLOSED_ICONS = { close: SquareX, badge: BadgeInfo };

export const withIcons = (options, icons) => options.map((option) => ({ ...option, icon: icons[option.value] ?? option.icon }));
