// 손님·원장님 화면에 보일 점검 문구(A-117, #881). 서버 컴포넌트에서만 부른다. 요청 시각을 읽으므로 <Suspense> 안에 둔다(Cache Components).
// 문구만 보여 주는 것이라 30초에 한 번 읽은 값(remembered.ts)을 쓴다. 실제로 막는 것은 서버 함수가 누를 때마다 다시 확인한다(status.ts)

import 'server-only';

import { getRequestNow } from '@/lib/request-time';

import { rememberedMaintenance } from './remembered';
import {
  holdPauseOf,
  maintenanceBannerText,
  type MaintenancePause,
  type MaintenanceWindow,
  nextScreenChange,
  pauseLabel,
  paymentPauseOf,
} from './rules';
import { switchedPause } from './status';

async function labelOf(
  pauseOf: (window: MaintenanceWindow | null, now: Date) => MaintenancePause | null,
): Promise<string | null> {
  const now = await getRequestNow();
  const pause = switchedPause() ?? pauseOf(await rememberedMaintenance(now), now);
  return pause && pauseLabel(pause, now);
}

/**
 * [예약하기] 자리에 보일 점검 문구. 막지 않으면 null.
 * 새 홀딩은 예약한 점검 시작 10분 전부터 막으므로, 그때는 "곧 결제 점검을 시작해요 · 04:00까지"다
 */
export function getHoldPauseLabel(): Promise<string | null> {
  return labelOf(holdPauseOf);
}

/** 결제하기·환불이 따르는 취소처럼 돈이 움직이는 버튼 자리에 보일 점검 문구. 예: "결제 점검 중이에요 · 04:00까지". 막지 않으면 null */
export function getPaymentPauseLabel(): Promise<string | null> {
  return labelOf(paymentPauseOf);
}

/** 화면 위 점검 배너에 그릴 것. 시각은 ISO 문자열이다 */
export type MaintenanceBannerView = {
  text: string;
  /** 이 배너를 만든 서버 시각 */
  serverNow: string;
  /** 열어 둔 화면이 스스로 새로 읽을 시각(rules.ts nextScreenChange). 비상 스위치로 켰으면 끝을 알 수 없어서 null */
  refreshAt: string | null;
};

/** 화면 위 점검 배너. 보일 것이 없으면 null. 공통 UI NoticeBannerSlot이 부른다 */
export async function getMaintenanceBanner(): Promise<MaintenanceBannerView | null> {
  const now = await getRequestNow();
  const serverNow = now.toISOString();
  const switched = switchedPause();
  if (switched) return { text: pauseLabel(switched, now), serverNow, refreshAt: null };

  const window = await rememberedMaintenance(now);
  const text = maintenanceBannerText(window, now);
  if (!window || !text) return null;
  return { text, serverNow, refreshAt: nextScreenChange(window, now)?.toISOString() ?? null };
}
