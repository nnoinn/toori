'use client';

// 시간대 매물 할인율 수정 창 (11/16 정민석). 대시보드 시간대 줄의 [수정]을 누르면 뜬다.
// 서비스마다 할인율(10~50%)만 바꾼다. 시간은 바꿀 수 없어서 맨 위에 "마감하고 새로 등록"을 안내한다.
// 할인율 칩은 등록 화면(slots/window/window-steps.tsx RateChips)과 같고, 할인가는 등록과 같은 계산(calcSalePrice)이다.
// 이미 예약됐거나 손님이 결제 중인 칸은 그 가격 그대로라고 알려 준다. 저장하면 대시보드를 다시 읽고 창을 닫는다.
// 바꾼 서비스만 보낸다. 창을 연 사이 다른 사람이 바꾼 다른 서비스의 할인율을 되돌리지 않게(#1034 원-4).
// 같은 서비스를 다른 사람이 먼저 바꿨으면 저장하지 않고 알려 주고, [취소] 자리가 새로고침 아이콘이 된다. 누르거나 창을 닫으면
// 대시보드를 다시 읽어 지금 할인율로 다시 열게 한다(SLOT-19)

import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Price } from '@/components/ui/price';
import { useRefresh } from '@/components/ui/use-refresh';
import { formatWon } from '@/lib/format';
import { calcSalePrice, type DiscountRate } from '@/server/policy';

import { RESULT_UNKNOWN_MESSAGE } from '../../result-unknown';
import { EDITED_BY_OTHER } from '../edited-by-other';
import { RefreshIconButton } from '../refresh-icon-button';
import { updateWindowRates } from '../slots/window/actions';
import {
  changedWindowRates,
  WINDOW_TIME_LOCKED_NOTICE,
  type WindowRatesInput,
  windowRatesSaved,
} from '../slots/window/window-rates';
import { RateChips } from '../slots/window/window-steps';
import { windowRange } from './close-window-dialog';
import { changedMeanwhile, type DashboardWindow } from './dashboard';

export function EditWindowDialog({
  shopId,
  window,
  latest,
  onDone,
}: {
  shopId: string;
  /** 고칠 시간대. null이면 창을 닫는다 */
  window: DashboardWindow | null;
  /** 대시보드가 새로 읽은 그 시간대의 지금 값. 답만 끊겼을 때 이미 저장됐는지 본다 */
  latest: DashboardWindow | undefined;
  onDone: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const refresh = useRefresh();
  // 다른 사람이 먼저 바꿔서 막혔는지. 그러면 화면의 할인율이 예전 값이라 창을 닫을 때 다시 읽는다
  const [stale, setStale] = useState(false);

  // 결과를 받지 못한 시간대와 보낸 할인율(close-slot-dialog.tsx와 같은 방법)
  const [lost, setLost] = useState<{
    window: DashboardWindow;
    rates: WindowRatesInput['rates'];
  } | null>(null);
  const saved =
    lost?.window === window && latest !== undefined && windowRatesSaved(latest.menus, lost.rates);
  const shown = saved ? null : window;

  function close() {
    onDone();
    if (!stale) return;
    setStale(false);
    void refresh();
  }

  return (
    <Dialog open={shown !== null} onOpenChange={(open) => !open && !pending && close()}>
      {shown ? (
        // 시간대가 바뀌면 고른 할인율을 그 시간대 값으로 다시 채운다
        <EditWindowForm
          key={shown.id}
          shopId={shopId}
          window={shown}
          pending={pending}
          startTransition={startTransition}
          stale={stale}
          onStale={() => setStale(true)}
          onLost={(rates) => setLost(rates && { window: shown, rates })}
          onDone={close}
        />
      ) : null}
    </Dialog>
  );
}

function EditWindowForm({
  shopId,
  window,
  pending,
  startTransition,
  stale,
  onStale,
  onLost,
  onDone,
}: {
  shopId: string;
  window: DashboardWindow;
  pending: boolean;
  startTransition: React.TransitionStartFunction;
  /** 다른 사람이 먼저 바꿔서 막힌 채인지. [취소] 자리에 새로고침 아이콘을 둔다(하는 일은 같다) */
  stale: boolean;
  /** 다른 사람이 먼저 바꿔서 저장하지 못했을 때 */
  onStale: () => void;
  /** 결과를 받지 못했으면 보낸 할인율, 다시 누르면 null */
  onLost: (rates: WindowRatesInput['rates'] | null) => void;
  onDone: () => void;
}) {
  const refresh = useRefresh();
  const [rates, setRates] = useState<Record<string, number>>(() =>
    Object.fromEntries(window.menus.map((menu) => [menu.menuId, menu.discountRate])),
  );
  const [message, setMessage] = useState<string | null>(null);
  const changed = changedWindowRates(window.menus, rates);

  function submit() {
    setMessage(null);
    onLost(null);
    startTransition(async () => {
      let result;
      try {
        result = await updateWindowRates(shopId, { windowId: window.id, rates: changed });
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
        onLost(changed);
        await refresh();
        return;
      }
      if (!result.ok) {
        setMessage(result.error.message);
        if (result.error.code === EDITED_BY_OTHER.code) onStale();
        else if (changedMeanwhile(result.error.code)) await refresh();
        return;
      }
      onDone();
    });
  }

  return (
    <DialogContent className="sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>시간대 매물 할인율 수정</DialogTitle>
        <DialogDescription>
          {windowRange(window)} · {WINDOW_TIME_LOCKED_NOTICE}
        </DialogDescription>
      </DialogHeader>
      <ul className="flex flex-col divide-y rounded-lg border" aria-label="서비스별 할인율">
        {window.menus.map((menu) => {
          const rate = rates[menu.menuId] as DiscountRate;
          return (
            <li key={menu.menuId} className="flex items-center gap-4 p-3">
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="truncate font-medium">{menu.name}</span>
                <span className="text-xs text-muted-foreground">
                  정가 {formatWon(menu.listPrice)}
                </span>
              </div>
              <RateChips
                label={`${menu.name} 할인율`}
                value={rate}
                size="default"
                onChoose={(value) => {
                  setRates((prev) => ({ ...prev, [menu.menuId]: value }));
                  setMessage(null);
                }}
              />
              <div className="flex w-36 justify-end">
                <Price
                  listPrice={menu.listPrice}
                  salePrice={calcSalePrice(menu.listPrice, rate)}
                  discountRate={rate}
                  size="sm"
                />
              </div>
            </li>
          );
        })}
      </ul>
      <p className="text-sm text-muted-foreground">
        이미 예약됐거나 손님이 결제 중인 칸은 그때 가격 그대로예요. 바꾼 할인율은 다음 예약부터
        적용돼요.
      </p>
      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {stale ? (
          <RefreshIconButton disabled={pending} onClick={onDone} />
        ) : (
          <Button type="button" variant="outline" size="lg" disabled={pending} onClick={onDone}>
            취소
          </Button>
        )}
        <Button type="button" size="lg" disabled={changed.length === 0 || pending} onClick={submit}>
          {pending ? '저장하는 중…' : '저장'}
        </Button>
      </div>
    </DialogContent>
  );
}
