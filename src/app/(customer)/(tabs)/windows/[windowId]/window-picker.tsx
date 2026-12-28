'use client';

import { useId, useLayoutEffect, useState } from 'react';
import { unstable_rethrow, useRouter } from 'next/navigation';
import { Clock } from 'lucide-react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Price } from '@/components/ui/price';
import { SlotBadges } from '@/components/ui/slot-badge';
import { DesignerNameButton } from '@/features/designer-profile/designer-name-button';
import type { DesignerProfile } from '@/features/designer-profile/types';
import { startEndText, windowRangeParts } from '@/features/map/slot-list/window-range';
import { useServerClock } from '@/lib/server-clock';
import { formatKst, formatKstTime } from '@/lib/time';
import { customerJoinPath, loginPath } from '@/server/auth/paths';
import { getSlotTimeFlags } from '@/server/policy';
import type { SlotWindowDetail } from '@/server/slot-windows';
import { holdWindowSlot } from '@/server/slot-windows/actions';
import { announceHoldChange } from '../../../hold-changed';
import { NO_RESTORE } from '../../../no-restore';
import { StartCountdown } from '../../../start-countdown';
import { HoldSwitchDialog, useHoldSwitch } from '../../hold-switch-dialog';
import { HoldWatcher } from '../../hold-watcher';

import { MenuName } from '@/components/ui/menu-name';
import { useLeavableTask } from '@/components/ui/use-leavable-task';
import { useRefresh } from '@/components/ui/use-refresh';
import { formatDuration } from '@/lib/format';
import { ok } from '@/lib/result';
import { RefundPolicyDetails } from '@/features/slot-detail/detail-parts';
import { EXTRA_OPTIONS_HINT } from '../../slots/[slotId]/extra-options';
import { ExtraOptionsList } from '@/features/slot-detail/extra-options-list';
import { checkoutPath } from '../../slots/[slotId]/reserve-button';
import { checkWindowHolds } from './actions';
import {
  closedPickNotice,
  firstOpenMenuId,
  groupDesignerProfile,
  openMenusAt,
  reserveHint,
  resolvePick,
  windowMenuGroups,
  windowMenuGroupTitle,
} from './window-texts';
import { maintenanceMessageOf } from '@/lib/maintenance-message';

const HOLD_FAILED_MESSAGE = '예약을 시작하지 못했어요. 잠시 후 다시 시도해 주세요';
const MINUTE_MS = 60_000;

type Pick = { menuId: string | null; startAt: string | null };

/**
 * 시간대 상세의 고르기·예약 (#308, C-404).
 * 서비스를 고르면 그 서비스로 지금 시작할 수 있는 시각(서버가 계산한 starts)이 나오고, 시각을 고르면 [예약하기]가 열린다.
 * [예약하기]는 holdWindowSlot으로 그 서비스·시각의 매물 한 칸을 만들어 10분 홀딩하고 지금 예약 확인 화면(/checkout/[slotId])으로 간다.
 * 다른 고객이 먼저 그 시각을 골랐으면(TIME_TAKEN) 화면을 다시 불러와 남은 시각을 보여준다.
 * 다른 매물을 결제 중이면 한 시술 매물처럼 그 매물을 적은 고르는 창을 띄운다(12/6 nnoinn).
 * 화면을 열어 둔 사이 시작 20분 전이 지난 시각은 빠지고, 6시간 안으로 들어온 시각에는 '환불 불가'가 붙는다(손 점검 30번).
 * 다른 손님이 결제 중이라 빠져 있던 시각은 결제하지 않고 풀리면 저절로 다시 보인다(#1012).
 * 답을 기다리는 동안에도 [뒤로]와 다른 링크로 나갈 수 있고, 떠난 뒤에 자리가 잡히면 위의 결제 중 표시로 알린다(HOLD-21).
 * PC 오른쪽 상자와 폰 아래 고정 예약 바가 같은 고른 값을 쓴다
 */
export function WindowPicker({
  window,
  designers = [],
  action,
  holdPauseLabel,
  payingSlotIds = [],
}: {
  window: SlotWindowDetail;
  /** 샵의 보이는 디자이너(C-312). 묶음 제목이 보이는 디자이너면 작은 사진과 함께 누르면 프로필 창이 열린다 */
  designers?: DesignerProfile[];
  /** 머리 오른쪽 위 버튼(관심 매물, C-211) */
  action?: React.ReactNode;
  /** 서비스 점검으로 새 홀딩을 막는 동안 [예약하기] 자리에 보일 문구(A-117, #919). 막지 않으면 null */
  holdPauseLabel: string | null;
  /** 이 화면을 그릴 때 다른 손님이 결제 중이라 시각이 빠져 있는 매물. 풀렸는지 이 매물들만 본다 */
  payingSlotIds?: string[];
}) {
  const router = useRouter();
  const refresh = useRefresh();
  // 시작 시각은 분 단위라서 분이 바뀔 때만 다시 센다
  const minute = useServerClock(window.serverNow, (now) => Math.floor(now.getTime() / MINUTE_MS));
  const menus = openMenusAt(window.menus, new Date(minute * MINUTE_MS));
  // 디자이너별 묶음(S-110). 처음 골라 둘 서비스도 보이는 순서(묶음 순서)로 찾는다
  const groups = windowMenuGroups(menus);
  const [pick, setPick] = useState<Pick>(() => ({
    menuId: firstOpenMenuId(groups.flatMap((group) => group.menus)),
    startAt: null,
  }));
  const task = useLeavableTask({ afterLeaving: announceHoldChange });
  const { pending } = task;
  const [error, setError] = useState<string | null>(null);
  // 다른 매물을 결제 중일 때 [예약하기]의 고르는 창(C-404, 12/6 nnoinn)
  const holdSwitch = useHoldSwitch(task);
  // 라디오 묶음 이름은 화면마다 따로 둔다. 다른 시간대 상세를 숨겨 둔 채로(Cache Components) 같은 이름을 쓰면 두 화면의 라디오가
  // 한 묶음이 되어, 고른 서비스는 바뀌어도 버튼이 선택된 것으로 보이지 않았다(11/22 nnoinn 손 점검)
  const radioGroup = useId();
  // 상세를 떠나면 Next.js가 이 화면을 숨겨 두었다가 그대로 다시 보여준다(Activity). 지난 실패 문구는 떠날 때 지운다
  useLayoutEffect(() => () => setError(null), []);

  // [예약하기]가 실패해 다시 불러온 목록에 고른 시각이 없을 수 있어서, 고른 값은 늘 지금 목록으로 다시 확인한다
  const { menu, start } = resolvePick(menus, pick);
  const hint = reserveHint(menu, start, holdPauseLabel);
  const nonRefundable = useServerClock(
    window.serverNow,
    (now) => start !== null && getSlotTimeFlags(new Date(start.startAt), now).nonRefundable,
  );

  function chooseMenu(menuId: string) {
    setError(null);
    setPick({ menuId, startAt: null });
  }

  function chooseStart(startAt: string) {
    setError(null);
    setPick((current) => ({ ...current, startAt }));
  }

  function reserve(event: React.MouseEvent<HTMLButtonElement>) {
    if (!menu || !start) return;
    holdSwitch.rememberButton(event.currentTarget);
    setError(null);
    const { menuId } = menu;
    const { startAt } = start;
    task.run((signal) => hold(signal, menuId, startAt));
  }

  /**
   * 고른 서비스·시각으로 홀딩해서 예약 확인으로 간다. 고르는 창의 [취소 후 예약하기]도 결제 중인 매물을 푼 뒤
   * 같은 서비스·시각으로 이것을 다시 부른다. retried: 결제 중인 매물이 그 사이 끝나서 한 번 다시 하는 중(holdSwitchStep)
   */
  async function hold(
    signal: AbortSignal,
    menuId: string,
    startAt: string,
    retried = false,
  ): Promise<void> {
    try {
      const result = await holdWindowSlot({ windowId: window.windowId, menuId, startAt });
      // 떠난 뒤에 온 답은 보던 화면을 옮기지 않고 안내도 남기지 않는다
      if (signal.aborted) return;
      if (result.ok) {
        task.move(() => router.push(checkoutPath(result.data.slotId)));
        return;
      }
      const here = `/windows/${window.windowId}`;
      switch (result.error.code) {
        case 'UNAUTHENTICATED':
        case 'WRONG_MODE':
          task.move(() => router.push(loginPath('customer', here)));
          return;
        case 'NO_CUSTOMER_ACCOUNT':
          task.move(() => router.push(customerJoinPath(here)));
          return;
        case 'ALREADY_HOLDING': {
          // 다른 매물을 결제 중이다. 그 매물을 적은 고르는 창을 띄운다(C-404, 12/6 nnoinn)
          const next = await holdSwitch.check(signal, retried, (again) =>
            hold(again, menuId, startAt),
          );
          if (signal.aborted || next === 'ask') return;
          if (next === 'retry') return hold(signal, menuId, startAt, true);
          break;
        }
        case 'TIME_TAKEN':
          // 그 시각은 이제 없다. 고른 시각을 비우고 남은 시각을 다시 불러온다
          setPick((current) => ({ ...current, startAt: null }));
          void refresh();
          break;
        case 'SLOT_NOT_AVAILABLE':
        case 'NEW_CUSTOMER_ONLY':
          // 시간대 상태가 바뀌었을 수 있다(마감, 시간이 지남 등). 화면을 다시 그린다(볼 수 없으면 404)
          void refresh();
          break;
      }
      showError(result.error.message);
    } catch (caught) {
      if (signal.aborted) return;
      unstable_rethrow(caught);
      showError(maintenanceMessageOf(caught) ?? HOLD_FAILED_MESSAGE);
    }
  }

  /** 실패 이유는 [예약하기] 아래에 보여 준다. 고르는 창에서 다시 했다가 실패했으면 창을 닫는다 */
  function showError(message: string) {
    holdSwitch.close();
    setError(message);
  }

  const range = windowRangeParts(window.startAt, window.endAt);
  const reserveBlock = (
    <ReserveBlock
      hint={hint}
      pending={pending}
      error={error ?? closedPickNotice(window.menus, menus, pick)}
      onReserve={reserve}
    />
  );

  return (
    <>
      <Card
        role="region"
        aria-label="서비스와 시작 시각 고르기"
        className="mx-4 gap-4 px-4 text-base md:sticky md:top-22 md:col-start-2 md:row-span-2 md:row-start-1 md:mx-0 md:max-h-[calc(100dvh-6.5rem)] md:overflow-y-auto md:p-5"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 flex-col gap-1.5">
              <p className="text-sm text-muted-foreground">{window.shop.name}</p>
              {/* 폰에서 두 줄이 되면 시각을 통째로 아랫줄에 둔다. 사파리 27은 "08:" / "30"처럼 시각 가운데에서도 줄을 바꾼다 */}
              <h1 className="text-xl font-bold">
                {range.date} <span className="inline-block">{range.time}</span>
              </h1>
            </div>
            {action}
          </div>
          <p className="text-sm text-muted-foreground">
            할인 시간대예요. 서비스와 시작 시각을 골라 예약해요.
          </p>
          {/* 신규 고객 전용 배지는 고객 화면에 보여 주지 않는다(11/16 nnoinn, #459) */}
          <SlotBadges kinds={nonRefundable ? ['nonRefundable'] : []} />
        </div>

        {/* fieldset은 그냥 두면 안의 가장 긴 낱말만큼 넓어진다(min-w-0). 띄어쓰기 없는 긴 이름이나 링크가 든 설명이
            예약 상자 밖으로 나가 옵션 금액이 안 보였다(#1012 18번) */}
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="mb-2 text-sm font-semibold">서비스</legend>
          {/* 디자이너별 묶음(S-110). 이름 있는 서비스가 하나도 없으면 제목 없이 지금처럼 보인다 */}
          {groups.map((group) => {
            const title = windowMenuGroupTitle(group, groups);
            const profile = groupDesignerProfile(group, designers);
            return (
              <div
                key={group.designerName === null ? 'unassigned' : `designer:${group.designerName}`}
                role={title ? 'group' : undefined}
                aria-label={title ?? undefined}
                className="flex flex-col gap-2"
              >
                {title ? (
                  <p className="pt-1 text-xs font-medium text-muted-foreground">
                    {profile ? (
                      <DesignerNameButton
                        designer={profile}
                        name={title}
                        size="sm"
                        exceptKey={`window:${window.windowId}`}
                      />
                    ) : (
                      title
                    )}
                  </p>
                ) : null}
                {group.menus.map((item) => {
                  const closed = item.starts.length === 0;
                  const picked = menu?.menuId === item.menuId;
                  return (
                    <div
                      key={item.menuId}
                      className={cn(
                        'rounded-xl border bg-background text-sm transition-colors',
                        'has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
                        closed && 'opacity-60',
                      )}
                    >
                      <label
                        className={cn(
                          'flex cursor-pointer flex-col gap-1 p-3',
                          closed && 'cursor-not-allowed',
                        )}
                      >
                        <span className="flex items-start justify-between gap-2">
                          <span className="flex min-w-0 items-center gap-2 font-medium">
                            <input
                              type="radio"
                              name={`${radioGroup}-menu`}
                              autoComplete={NO_RESTORE}
                              className="size-4 shrink-0 accent-primary"
                              checked={pick.menuId === item.menuId}
                              disabled={closed || pending}
                              onChange={() => chooseMenu(item.menuId)}
                            />
                            <span className="min-w-0">{item.name}</span>
                          </span>
                          {item.durationMinutes > 0 ? (
                            <span className="shrink-0 text-xs text-muted-foreground">
                              {formatDuration(item.durationMinutes)}
                            </span>
                          ) : null}
                        </span>
                        <Price
                          listPrice={item.listPrice}
                          salePrice={item.salePrice}
                          discountRate={item.discountRate}
                          size="sm"
                          className="pl-6"
                        />
                        {/* 고르지 않은 서비스는 옵션이 있다는 것만 작게(옵션 상자는 고른 서비스에만, 12/2 정찬형) */}
                        {!picked && item.extraOptions.length > 0 ? (
                          <span className="pl-6 text-xs text-muted-foreground">
                            {EXTRA_OPTIONS_HINT}
                          </span>
                        ) : null}
                        {closed ? (
                          <span className="pl-6 text-xs text-muted-foreground">
                            지금 고를 수 있는 시각이 없어요
                          </span>
                        ) : null}
                        {/* 원장님이 쓴 서비스 설명(S-106). 고른 서비스 칸 안에 보여서 어느 서비스의 설명인지 헷갈리지 않게 한다(11/22 손 점검) */}
                        {picked && item.description ? (
                          <span className="pt-1 pl-6 text-sm whitespace-pre-line text-muted-foreground">
                            {item.description}
                          </span>
                        ) : null}
                      </label>
                      {/* 추가 요금 옵션(S-111 ①): 고른 서비스 칸 안에서 가격 아래에. 옵션이 없으면 그리지 않는다 */}
                      {picked ? (
                        <ExtraOptionsList options={item.extraOptions} className="mx-3 mb-3" />
                      ) : null}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </fieldset>

        {menu && menu.starts.length > 0 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-semibold">시작 시각</legend>
            <div className="grid grid-cols-3 gap-2">
              {menu.starts.map((item) => (
                <label
                  key={item.startAt}
                  className={cn(
                    'flex cursor-pointer flex-col items-center rounded-lg border bg-background px-2 py-2 text-center transition-colors max-md:min-h-11',
                    'has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground',
                    'has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
                  )}
                >
                  <input
                    type="radio"
                    name={`${radioGroup}-start`}
                    autoComplete={NO_RESTORE}
                    className="sr-only"
                    checked={start?.startAt === item.startAt}
                    disabled={pending}
                    onChange={() => chooseStart(item.startAt)}
                  />
                  <span className="text-sm font-semibold tabular-nums">
                    {formatKstTime(new Date(item.startAt))}
                  </span>
                  <span className="text-xs opacity-80">{startEndText(item)}</span>
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}

        {menu && start ? (
          <div className="flex flex-col gap-2 rounded-xl bg-muted/60 p-3 text-sm">
            {/* 고른 서비스와 디자이너 이름(S-110, 적은 그대로 메뉴 옆에. 매물 상세 예약 상자와 같다) */}
            <p className="font-medium">
              <MenuName name={menu.name} designerName={menu.designerName} wrap />
            </p>
            <p className="flex items-center gap-2">
              <Clock className="size-4 text-muted-foreground" aria-hidden />
              <span>
                {formatKst(new Date(start.startAt))}
                {menu.durationMinutes > 0 ? ` · ${formatDuration(menu.durationMinutes)}` : ''}
              </span>
            </p>
            <StartCountdown
              startAt={start.startAt}
              serverNow={window.serverNow}
              nonRefundable={nonRefundable}
            />
            <Price
              listPrice={menu.listPrice}
              salePrice={menu.salePrice}
              discountRate={menu.discountRate}
            />
          </div>
        ) : null}

        <RefundPolicyDetails />
        {/* PC: 서비스가 많아 상자 안을 내려야 할 때도 [예약하기]가 상자 맨 아래에 늘 보이게 붙여 둔다 */}
        <div className="hidden md:sticky md:-bottom-5 md:-mx-5 md:block md:border-t md:bg-card md:px-5 md:py-3">
          {reserveBlock}
        </div>
      </Card>

      <div className="fixed inset-x-0 bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 mx-auto w-full max-w-[480px] border-t bg-background p-3 md:hidden">
        {reserveBlock}
      </div>
      <HoldSwitchDialog state={holdSwitch} />
      {payingSlotIds.length > 0 ? (
        // 결제 중인 매물이 바뀌면(key) 처음부터 다시 본다. 지난 실패 문구("그 시간은 방금 찼어요")는 시각이 다시 보이기 전에 지운다
        <HoldWatcher
          key={payingSlotIds.join()}
          // 확인하지 못하면(연결이 끊김) 아직 결제 중인 것으로 보고 화면을 그대로 둔다. 다음 차례에 다시 묻는다
          ask={() =>
            checkWindowHolds({ windowId: window.windowId, payingSlotIds }).catch(() =>
              ok('waiting' as const),
            )
          }
          onChanged={() => setError(null)}
        />
      ) : null}
    </>
  );
}

/** [예약하기]와 실패 안내. 다 고르기 전에는 무엇을 골라야 하는지 버튼에 적고 누를 수 없다 */
function ReserveBlock({
  hint,
  pending,
  error,
  onReserve,
}: {
  hint: string | null;
  pending: boolean;
  error: string | null;
  onReserve: (event: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Button
        type="button"
        size="lg"
        className="h-12 w-full text-base"
        disabled={hint !== null || pending}
        onClick={onReserve}
      >
        {pending ? '예약하는 중…' : (hint ?? '예약하기')}
      </Button>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}
