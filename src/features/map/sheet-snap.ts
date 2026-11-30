// 홈 지도 아래 목록 시트가 붙을 곳 (폰, 11/7). 시트는 내림(손잡이만) / 반 / 전체 3단계다.
// 높이 계산·붙을 곳 정하기만 모은 규칙이라 화면 없이 테스트한다(sheet-snap.test.ts). 손가락 따라오기는 sheet-drag.ts

export type SheetSize = 'min' | 'half' | 'full';

/** 시트 단계별 높이(px). min은 손잡이 높이, full은 지도+시트 전체 칸 높이 */
export type SheetPoints = Record<SheetSize, number>;

const ORDER: SheetSize[] = ['min', 'half', 'full'];

/** 이만큼(px) 안 움직이고 떼면 끈 것이 아니라 누른 것으로 본다 */
export const SHEET_TAP_SLOP = 8;

/** 놓기 직전 이 빠르기(px/ms)보다 빠르면 가까운 쪽이 아니라 튕긴 쪽으로 붙인다 */
export const SHEET_FLICK_SPEED = 0.5;

/** 끄는 동안 시트 높이는 내림(손잡이만)과 전체 사이에서만 움직인다 */
export function clampSheetHeight(height: number, points: SheetPoints): number {
  return Math.min(points.full, Math.max(points.min, height));
}

/**
 * 놓았을 때 붙을 단계. velocity는 놓기 직전 손가락 빠르기(px/ms, 아래로 +, 위로 −).
 * 빠르게 위로 튕기면 지금 높이보다 큰 다음 단계, 아래로 튕기면 작은 다음 단계, 아니면 가장 가까운 단계
 */
export function snapSheet({
  height,
  points,
  velocity,
}: {
  height: number;
  points: SheetPoints;
  velocity: number;
}): SheetSize {
  if (velocity <= -SHEET_FLICK_SPEED) return ORDER.find((s) => points[s] > height) ?? 'full';
  if (velocity >= SHEET_FLICK_SPEED) {
    return [...ORDER].reverse().find((s) => points[s] < height) ?? 'min';
  }
  return ORDER.reduce((best, s) =>
    Math.abs(points[s] - height) < Math.abs(points[best] - height) ? s : best,
  );
}

/** 손잡이를 그냥 눌렀을 때: 내림 → 반, 반 → 전체, 전체 → 반 */
export function nextSheetOnTap(sheet: SheetSize): SheetSize {
  return sheet === 'half' ? 'full' : 'half';
}
