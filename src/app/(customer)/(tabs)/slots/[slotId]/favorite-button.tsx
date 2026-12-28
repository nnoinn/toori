'use client';

import { useLayoutEffect, useState } from 'react';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { Check, Plus } from 'lucide-react';

import { Button } from '@/components/ui/button';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { useRefresh } from '@/components/ui/use-refresh';
import { maintenanceMessageOf } from '@/lib/maintenance-message';
import { customerJoinPath, loginPath } from '@/server/auth/paths';

import { setFavorite } from '../../home/favorites/actions';
import { FOLLOW_SAVE_FAILED, followButtonView } from '../../home/favorites/follow-rules';
import { valueNow } from '../../home/favorites/saved-marks';
import { rememberMark, useSavedMarks } from '../../home/favorites/use-saved-marks';
import { AreaDevicePush } from '../../home/list/area-device-push';
import { ConsentResult, useOptionalConsent } from '../../me/consent-switch';
import { FAVORITE_ALERT_NOTE, FAVORITE_NEEDS_CONSENT } from '../../me/interest-area-rules';

/**
 * 샵 [팔로우] 버튼 (#215 2장, C-209, C-211. 12/19 회의에서 샵은 '팔로우', 매물은 '관심'으로 이름을 나눴다, #932).
 * 저장하는 곳(favorites 표)과 함수 이름(setFavorite)은 예전 이름(찜) 그대로다. 누르면 바로 팔로우한 모양(초록 ✓, 눌림 표시)으로 바꿔 보여주고
 * 서버에 저장한다. 글자는 늘 [팔로우]다(12/23 nnoinn). 실패하면 원래대로 돌아오고 안내를 띄운다.
 * 로그인 안 함·원장님 모드면 로그인 화면으로, 고객 계정이 없으면 약관 동의로 보내고 이 화면(매물·시간대 상세)으로 돌아온다(예약하기와 같게).
 * 팔로우했는데 관심 동네·팔로우한 샵 알림 동의가 없으면 그 순간에만 동의를 권하고, 동의하면 이 기기 푸시 알림 켜기를 보여준다(#270 3번).
 * 팔로우 저장은 동의와 상관없이 된다.
 * 매물 상세를 보다가 샵 프로필에서 팔로우하고 돌아와도 맞게 보이게, 이 화면을 그린 뒤에 저장한 값이 있으면 그 값을 쓴다(SHOW-48)
 */
export function FavoriteButton({
  shopId,
  returnPath,
  favorite,
  serverNow,
  interestAlertAgreed,
}: {
  shopId: string;
  /** 로그인·약관 동의 뒤 돌아올 주소(지금 보고 있는 상세) */
  returnPath: string;
  /** 서버가 본 지금 팔로우 여부. 고객으로 로그인하지 않았으면 false */
  favorite: boolean;
  /** 서버가 준 "지금"(ISO). favorite을 읽은 때 */
  serverNow: string;
  /** 관심 동네·팔로우한 샵 새 매물 알림에 동의했는지 */
  interestAlertAgreed: boolean;
}) {
  const router = useRouter();
  const following = valueNow(useSavedMarks(), 'follow', shopId, { on: favorite, serverNow });
  /** 저장하는 동안 먼저 보여 줄 모양. 끝나면 비워서 저장된 값을 보여 준다 */
  const [saving, setSaving] = useState<boolean | null>(null);
  const shown = saving ?? following;
  const refresh = useRefresh();
  const { pending, run, move } = useLeavableTask({ keepWaiting: true });
  const [error, setError] = useState<string | null>(null);
  const consent = useOptionalConsent('interest_alert', interestAlertAgreed);
  /** 이번에 팔로우해서 알림 동의를 권하는 중인지. 이미 팔로우한 샵을 다시 볼 때는 권하지 않는다 */
  const [askConsent, setAskConsent] = useState(false);
  // 상세를 떠나면 Next.js가 이 화면을 숨겨 두었다가 그대로 다시 보여준다(Activity). 지난 실패 문구와 동의 권유는 떠날 때 지운다
  useLayoutEffect(
    () => () => {
      setError(null);
      setAskConsent(false);
    },
    [],
  );

  const view = followButtonView(shown);

  function toggle() {
    const next = !shown;
    setError(null);
    if (!next) setAskConsent(false);
    run(async (signal) => {
      setSaving(next);
      try {
        const result = await setFavorite({ shopId, favorite: next });
        if (result.ok) {
          rememberMark({ kind: 'follow', id: shopId, on: next, savedAt: result.data.savedAt });
          // 답을 기다리다 떠났으면 동의는 권하지 않고, 저장되기 전에 연 팔로우한 샵 목록이 맞게 나오게 새로 읽는다
          if (signal.aborted) void refresh();
          else if (next && !consent.agreed) setAskConsent(true);
          return;
        }
        // 떠난 뒤에 온 답이면 보던 화면을 옮기지 않고 안내만 남긴다
        if (!signal.aborted) {
          switch (result.error.code) {
            case 'UNAUTHENTICATED':
            case 'WRONG_MODE':
              move(() => router.push(loginPath('customer', returnPath)));
              return;
            case 'NO_CUSTOMER_ACCOUNT':
              move(() => router.push(customerJoinPath(returnPath)));
              return;
          }
        }
        setError(result.error.message);
      } catch (caught) {
        unstable_rethrow(caught);
        setError(maintenanceMessageOf(caught) ?? FOLLOW_SAVE_FAILED);
      } finally {
        setSaving(null);
      }
    });
  }

  return (
    // 폰에서는 이 묶음을 풀어서(contents) 버튼은 샵 이름 옆에, 실패 문구·동의 안내는 아래 줄 전체에 둔다
    <div className="flex flex-col items-end gap-1 max-md:contents">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        aria-pressed={view.pressed}
        onClick={toggle}
        className="gap-1 max-md:h-10 max-md:px-3"
      >
        {/* 글자는 늘 [팔로우]이고 상태는 앞 아이콘(+ → 초록 ✓)과 aria-pressed로만 알린다(12/23 nnoinn).
            매물의 [관심 매물] 하트와 헷갈리지 않게 하트를 쓰지 않는다 */}
        {view.icon === 'check' ? (
          <Check className="size-4 text-primary" aria-hidden />
        ) : (
          <Plus className="size-4" aria-hidden />
        )}
        {view.label}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive max-md:order-last max-md:w-full">
          {error}
        </p>
      ) : null}
      {askConsent && shown ? (
        <div className="flex w-72 max-w-full flex-col items-start gap-2 rounded-xl border bg-card p-3 text-sm max-md:order-last max-md:w-full">
          {consent.agreed ? (
            <AreaDevicePush />
          ) : (
            <>
              <p className="font-medium">{FAVORITE_NEEDS_CONSENT}</p>
              <p className="text-xs text-muted-foreground">{FAVORITE_ALERT_NOTE}</p>
              <Button
                type="button"
                size="sm"
                className="max-md:h-10"
                disabled={consent.pending}
                onClick={() => consent.change(true)}
              >
                {consent.pending ? '처리하는 중…' : '동의하고 알림 받기'}
              </Button>
            </>
          )}
          <ConsentResult message={consent.message} />
        </div>
      ) : null}
    </div>
  );
}
