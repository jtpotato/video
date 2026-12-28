/** @layout Frosted-plate stacked place labels shared by the buramsan scenes */

import type { Frame, Vec2 } from '@video/renderer';

export interface PlaceLabel {
  korean: string;
  latin: string;
}

function labelStyles(f: Frame, alpha: number) {
  return {
    korean: {
      fontSize: 46,
      weight: 800,
      fontFamily: '"Noto Sans KR", sans-serif',
      color: f.theme.foreground,
      alpha,
    },
    latin: {
      fontSize: 24,
      weight: 500,
      fontFamily: f.theme.fontSans,
      color: f.theme.muted,
      letterSpacing: 2.6,
      alpha,
    },
  };
}

export function drawPlaceLabel(f: Frame, at: Vec2, label: PlaceLabel, alpha: number): void {
  const styles = labelStyles(f, alpha);
  const padX = 28;
  const padY = 18;
  const gap = 8;
  const width =
    Math.max(f.measureText(label.korean, styles.korean), f.measureText(label.latin, styles.latin)) +
    padX * 2;
  const height = styles.korean.fontSize + gap + styles.latin.fontSize + padY * 2;
  const cx = at[0];
  const cy = at[1] - 178;
  f.plate(
    [cx - width / 2, cy - height / 2, width, height],
    {
      radius: 16,
      alpha,
      shadowColor: 'rgba(28, 36, 48, 0.18)',
      shadowBlur: 16,
      shadowOffsetY: 5,
    },
    () => {
      f.text(label.korean, cx, cy - (styles.latin.fontSize + gap) / 2, styles.korean);
      f.text(label.latin, cx, cy + (styles.korean.fontSize + gap) / 2, styles.latin);
    },
  );
}
