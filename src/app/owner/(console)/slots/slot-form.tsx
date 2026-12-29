'use client';

// 매물 3탭 등록 ① 서비스 ② 시간 (O4) ③ 할인율·확인 (O5). 고를 수 없는 시각(지난 시각·14일 밖·겹침)은 화면에서 막고,
// [다음]을 누르면 서버가 다시 확인한다. [등록하기]를 누르면 서버가 ①②③을 다시 검증하고 저장한다.
// 매물 수정(O10, S-206)도 이 화면을 쓴다(edit). 지금 값을 채워서 열고(서버 확인이 되면 ③부터, #23 B2),
// 고치는 매물 자신은 겹침으로 보지 않는다. 화면을 연 사이 다른 사람이 고쳤으면 저장하지 않고 [새로 보기]로 지금 값을 다시 채운다(SLOT-19).
// 화면을 연 사이 메뉴의 정가·옵션 등이 바뀌었으면 한 번 멈춰서 알리고 지금 값을 다시 받는다. 한 번 더 누르면 그 값으로 저장된다(SLOT-20).
// 올라갔는데 답을 받지 못해 다시 눌렀으면 "이미 올라간 매물이에요"와 대시보드로 가는 버튼을 보여 준다(SLOT-21).
// 새로 올릴 때는 맨 위 "지난 매물로 빠르게 올리기"(S-207 매물 복제)를 누르면 ①③ 값을 채우고 ② 시간부터 연다.
// 주간 권유 알림으로 열면(S-411) 그 위 "이번 주 권하는 매물"의 첫 권유를 ①②③ 다 채운 채로 ③부터 연다.
// 다른 권유를 누르면 그 값으로 바꾸고 서버가 ①②를 확인한 뒤 ③을 연다. 권유 목록은 화면을 열 때 받은 것을 그대로 쓴다
// (올린 뒤 서버가 다시 계산하면 방금 올린 날의 남은 권유가 빠지므로). 올린 권유는 "올렸어요"로 잠근다.
// 이 파일은 고른 값과 단계 이동·확인·저장을 맡고, 단계 버튼과 ①②③ 카드는 slot-form-steps.tsx,
// 저장 완료 카드는 slot-saved-card.tsx가 그린다.
// 입력 칸 옆(PC는 오른쪽, 폰은 아래)에 지금 고른 값으로 손님 카드 미리보기를 둔다(#839 ①, slot-card-preview-panel.tsx).

import { useMemo, useState, useTransition } from 'react';
import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { useRefresh } from '@/components/ui/use-refresh';
import type { BusinessHours } from '@/db/schema/shops';
import { SLOT_STATUS_LABELS } from '@/features/slot-status/slot-status';
import type { SuggestedSlot } from '@/features/weekly-suggest/weekly-suggest';
import { formatKst, kstDateKey } from '@/lib/time';
import type { DiscountRate, ExtraOption } from '@/server/policy';
import { previewSettlement } from '@/server/settlements';

import { EDITED_BY_OTHER } from '../edited-by-other';
import { checkSlotEdit, updateSlot } from './actions';
import { RESULT_UNKNOWN_MESSAGE } from './already-posted';
import type { DesignerPick } from './designer-filter';
import { useFreshAfterLeave } from './fresh-after-leave';
import { CHOSEN_MENU_GONE_MESSAGE, chosenMenusGone, needsFreshMenus } from './menu-gone';
import { checkSlotDraft, createSlot } from './new/actions';
import {
  canOpenStep,
  ChosenSummary,
  DiscountStep,
  MenuStep,
  type StepDone,
  StepNav,
  type StepNumber,
  TimeStep,
} from './slot-form-steps';
import { SlotPresetPicker } from './slot-preset-picker';
import type { SlotPreset } from './slot-presets';
import { seenMenu } from './seen-menu';
import { SavedCard, type SavedSummary } from './slot-saved-card';
import { CHOSEN_START_PASSED_MESSAGE, isStartPassedCode, mustRechooseStart } from './start-passed';
import type { OpenedSlot } from './slot-edit';
import { postedSuggestion, type SuggestionChip, toSuggestionChips } from './slot-suggestions';
import {
  groupByKstDate,
  publishPlan,
  slotEnd,
  startCandidates,
  type StartWindow,
} from './slot-time';
import { useMinuteNow } from './use-minute-now';
import { WeeklySuggestPicker } from './weekly-suggest-picker';
import type { SlotPreviewShop } from './slot-card-preview';
import { SlotCardPreviewPanel } from './slot-card-preview-panel';
import { STEP_ACTION_BAR_SCROLL, StepActionBar } from './step-action-bar';

export type SlotMenuOption = {
  id: string;
  serviceType: string;
  name: string;
  listPrice: number;
  durationMinutes: number;
  /** 디자이너 이름(S-110). 등록 화면의 디자이너 고르기와 확인 단계에 쓴다. 없으면 null */
  designerName: string | null;
  /** 디자이너(S-414). 부분 마감이 고른 디자이너를 서버에 보낼 때 쓴다. 비어 있으면 '정하지 않음' */
  designerId: string | null;
  /** 추가 요금 옵션(S-111 ①). 등록 확인 단계에 '손님이 고를 수 있는 옵션'으로 보인다. 없으면 빈 목록 */
  extraOptions: ExtraOption[];
};

/** 매물 수정(O10)이면 고치는 매물과 지금 값. 없으면 새로 등록한다 */
export type SlotEditTarget = {
  slotId: string;
  /** 매물의 메뉴. 숨겼거나 지금 업종에 없는 메뉴면 null(다시 고른다) */
  menuId: string | null;
  startAt: string;
  discountRate: DiscountRate;
  newCustomerOnly: boolean;
  /** 화면을 연 때의 값. 저장할 때 그대로 보내서 그사이 다른 사람이 고쳤는지 본다(SLOT-19) */
  opened: OpenedSlot;
  /** 고를 수 있는 시작 시각 범위. 이미 고객에게 보이는(게시중) 매물이면 48시간 안(editStartWindow) */
  startWindow: StartWindow;
  /** 처음 열 단계. 열 때 서버가 ①② 값을 확인해서 문제없으면 ③(할인율)부터 연다(#23 B2) */
  openStep: StepNumber;
  /** 열 때 ①② 확인에 걸린 이유. 걸린 단계(openStep)에서 보여준다 */
  problem: string | null;
};

type SlotFormProps = {
  shopId: string;
  /** 처음에 골라 둘 디자이너 이름(디자이너 더하기 흐름의 [이 디자이너로 매물 올리기], S-414). 없으면 전체 */
  initialDesigners?: DesignerPick;

  nowIso: string;
  /** 샵 영업시간(O2). 입력하지 않은 요일은 24시간 다 보여준다 */
  businessHours: BusinessHours;
  menus: SlotMenuOption[];
  /** 디자이너 계정인지(S-415). 자기 메뉴뿐이라 디자이너 고르기를 두지 않는다 */
  ownOnly: boolean;
  /** 같은 샵의 게시예정·게시중·예약됨 매물 시간(ISO). 수정이면 고치는 매물은 뺀다 */
  busy: { start: string; end: string }[];
  /** 손님 카드 미리보기에 쓸 샵 이름·업종·대표 사진(#839 ①) */
  previewShop: SlotPreviewShop;
  edit?: SlotEditTarget;
  /** 지난 매물 구성(S-207). 새로 올릴 때만 쓴다 */
  presets?: readonly SlotPreset[];
  /**
   * 주간 권유 알림으로 열었으면 이번 주 권하는 매물(S-411, 날짜·시각 순서). 권할 것이 없으면 빈 목록이고,
   * 알림으로 열지 않았으면 넘기지 않는다. 새로 올릴 때만 쓴다
   */
  suggested?: readonly SuggestedSlot[];
};

/**
 * 매물 등록·수정 3탭 화면. edit를 넘기면 수정이다.
 * 저장을 마치고 다른 화면에 갔다 돌아오면 완료 카드가 아니라 처음 상태로 연다(#534, fresh-after-leave.ts).
 * 다른 사람이 먼저 고쳐서 [새로 보기]를 누르면, 서버가 보낸 지금 값이 온 뒤 그 값으로 다시 연다(SLOT-19)
 */
export function SlotForm(props: SlotFormProps) {
  const { generation, markSaved } = useFreshAfterLeave();
  const [reloads, setReloads] = useState(0);
  // [새로 보기]를 누른 때의 값. 서버가 새 값을 보내면 edit가 다른 객체로 바뀐다
  const [stale, setStale] = useState<SlotEditTarget | null>(null);
  if (stale && props.edit !== stale) {
    setStale(null);
    setReloads(reloads + 1);
  }
  return (
    <SlotFormBody
      key={`${generation}-${reloads}`}
      {...props}
      onSaved={markSaved}
      onReload={() => setStale(props.edit ?? null)}
    />
  );
}

function SlotFormBody({
  shopId,
  initialDesigners = null,
  nowIso,
  businessHours,
  menus,
  ownOnly,
  busy,
  previewShop,
  edit,
  presets = [],
  suggested,
  onSaved,
  onReload,
}: SlotFormProps & {
  /** 저장을 마쳤으면 true, 완료 카드에서 하나 더 올리기 시작하면 false */
  onSaved: (saved: boolean) => void;
  /** 서버에서 지금 값을 받으면 그 값으로 다시 연다 */
  onReload: () => void;
}) {
  const refresh = useRefresh();
  const now = useMinuteNow(nowIso);
  const busyRanges = useMemo(
    () => busy.map((range) => ({ start: new Date(range.start), end: new Date(range.end) })),
    [busy],
  );
  const startWindow = edit?.startWindow ?? 'advance';
  const days = useMemo(() => groupByKstDate(startCandidates(now, startWindow)), [now, startWindow]);

  // 주간 권유 버튼(S-411). 화면을 열 때 받은 권유를 그대로 쓴다: 올린 뒤 서버가 화면 값을 새로 보내도
  // (refresh) 다시 계산한 권유로 바꾸지 않는다. 알림으로 열지 않았으면 null
  const [chips] = useState<SuggestionChip[] | null>(() =>
    edit || !suggested
      ? null
      : toSuggestionChips(
          suggested,
          menus.map((item) => item.id),
          new Date(nowIso),
        ),
  );
  // 처음에 채울 권유: 첫 권유를 ①②③ 다 채워 ③부터 연다(화면을 열 때 서버가 막히지 않는 시각만 골랐다)
  const first = chips?.[0];
  // 이 화면에서 올린 권유의 시작 시각
  const [posted, setPosted] = useState<ReadonlySet<string>>(() => new Set());

  const [step, setStep] = useState<StepNumber>(edit?.openStep ?? (first ? 3 : 1));
  const [menuId, setMenuId] = useState<string | null>(edit?.menuId ?? first?.menuId ?? null);
  // ① 디자이너 고르기(S-110, 펼치는 이름 목록)에서 고른 디자이너. 처음은 전체이거나 주소로 받은 디자이너다(S-414 더하기 흐름). 단계를 오가도 남게 여기 둔다
  const [designers, setDesigners] = useState<DesignerPick>(initialDesigners);
  // 달력에서 고른 날짜. 새로 올릴 때는 비워 두고 원장님이 고르면 그 아래에 시작 시각을 보여준다.
  // 수정이면 매물 날짜(지금 고를 수 있는 날짜일 때), 권유를 채우면 권유 날짜
  const [dateKey, setDateKey] = useState(
    () =>
      (edit && days.find((item) => item.dateKey === kstDateKey(new Date(edit.startAt))))?.dateKey ??
      first?.date ??
      '',
  );
  // 메뉴를 다시 골라야 하면 소요 시간이 달라지므로 시각도 다시 고른다. 지금 고를 수 없는 시각(범위 밖)이어도 다시 고른다
  const [startIso, setStartIso] = useState<string | null>(() =>
    edit?.menuId &&
    days.some((item) => item.starts.some((candidate) => candidate.toISOString() === edit.startAt))
      ? edit.startAt
      : (first?.startIso ?? null),
  );
  const [discountRate, setDiscountRate] = useState<DiscountRate | null>(
    edit?.discountRate ?? first?.discountRate ?? null,
  );
  const [newCustomerOnly, setNewCustomerOnly] = useState(
    edit?.newCustomerOnly ?? first?.newCustomerOnly ?? false,
  );
  // 저장한 매물(완료 카드에 보여준다)
  const [saved, setSaved] = useState<SavedSummary | null>(null);
  const [message, setMessage] = useState<string | null>(edit?.problem ?? null);
  const [pending, startTransition] = useTransition();
  // 화면을 연 때의 매물 값(SLOT-19). 메뉴가 바뀌어 화면 값을 다시 받으면 edit도 새 값으로 바뀌므로 처음 값을 잡아 둔다.
  // 안 그러면 그사이 다른 사람이 고친 매물을 알리지 않고 덮어쓴다
  const [opened] = useState(edit?.opened);

  // 고른 메뉴를 숨기고 돌아왔으면 ①부터 다시 고르게 한다(SLOT-23). 메뉴마다 소요 시간이 달라서 시각도 비우고, 할인율은 둔다
  if (!saved && menuId !== null && chosenMenusGone(menus, [menuId])) {
    setMenuId(null);
    setStartIso(null);
    setStep(1);
    setMessage(CHOSEN_MENU_GONE_MESSAGE);
  } else if (
    // 화면을 열어 둔 사이 고른 시각이 시작 20분 안으로 들어왔다(SLOT-27). 저장하는 중이거나 다른 안내가 보이면 덮지 않고,
    // 다시 누를 때 서버의 답으로 정한다("이미 올라간 매물이에요"가 지워지면 같은 매물을 다른 시각에 또 올릴 수 있다)
    !saved &&
    !pending &&
    message === null &&
    mustRechooseStart(startIso, now, edit?.startAt)
  ) {
    clearPassedStart();
  }
  const menu = menus.find((item) => item.id === menuId) ?? null;
  const start = startIso ? new Date(startIso) : null;
  const preview =
    menu && discountRate !== null
      ? previewSettlement({ listPrice: menu.listPrice, discountRate })
      : null;

  /** 지난 시각만 비우고 ②에서 다시 고르게 한다. 메뉴와 할인율은 둔다. ①을 보고 있으면 그대로 둔다 */
  function clearPassedStart() {
    setStartIso(null);
    setStep((current) => (current === 3 ? 2 : current));
    setMessage(CHOSEN_START_PASSED_MESSAGE);
  }

  /** ① 메뉴를 고른다. 메뉴가 바뀌면 소요 시간이 달라져서 고른 시각을 다시 고르게 한다 */
  function chooseMenu(id: string) {
    setMenuId(id);
    setStartIso(null);
    setMessage(null);
  }

  // 고른 단계. 앞 단계를 다 골라야 다음 단계 버튼을 누를 수 있다
  const stepDone: StepDone = {
    1: menu !== null,
    2: menu !== null && start !== null,
    3: menu !== null && start !== null && discountRate !== null,
  };

  /** 단계 버튼. ③으로 갈 때는 [다음]처럼 서버가 ①② 값을 다시 확인한다 */
  function goTo(target: StepNumber) {
    if (!canOpenStep(target, stepDone) || target === step) return;
    setMessage(null);
    if (target === 3) next();
    else setStep(target);
  }

  /**
   * ②의 [다음]: 고른 메뉴·시각을 서버가 확인한 뒤 ③으로 간다. 화면을 연 뒤에 다른 탭에서 같은 시간에
   * 매물을 올렸거나 메뉴를 숨겼으면 여기서 알려 주므로, ③까지 다 고른 뒤에야 막히는 일이 줄어든다
   */
  function next() {
    if (!menu || !start) return;
    confirmTime({ menuId: menu.id, startAt: start.toISOString() });
  }

  /** 메뉴·시각을 서버가 확인하면 ③을 연다. 막히면 ② 시간에 이유를 보여준다 */
  function confirmTime(draft: { menuId: string; startAt: string }) {
    setMessage(null);
    startTransition(async () => {
      let result;
      try {
        result = edit
          ? await checkSlotEdit(shopId, edit.slotId, draft)
          : await checkSlotDraft(shopId, draft);
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
        return;
      }
      if (!result.ok) {
        if (isStartPassedCode(result.error.code)) return clearPassedStart();
        setMessage(result.error.message);
        // 다른 사람이 그 메뉴를 숨겼으면 지금 목록을 받는다. 받으면 ①이 열린다(SLOT-23)
        if (needsFreshMenus(result.error.code)) await refresh();
        return;
      }
      setStep(3);
    });
  }

  /** ③의 [등록하기]·[저장하기]. 서버가 ①②③을 다시 검증하고 할인가를 계산해 돌려준다 */
  function submit() {
    if (!menu || !start || discountRate === null || !preview) return;
    setMessage(null);
    startTransition(async () => {
      const input = {
        menuId: menu.id,
        startAt: start.toISOString(),
        discountRate,
        newCustomerOnly,
        seen: seenMenu(menu),
      };
      let result;
      try {
        result = edit
          ? await updateSlot(shopId, edit.slotId, { ...input, opened })
          : await createSlot(shopId, input);
      } catch {
        // 연결이 끊겼다. 서버에서는 저장됐을 수도 있다. 고른 값은 그대로 두고 다시 누르게 한다(SLOT-21)
        setMessage(RESULT_UNKNOWN_MESSAGE);
        return;
      }
      if (!result.ok) {
        if (isStartPassedCode(result.error.code)) return clearPassedStart();
        setMessage(result.error.message);
        // 메뉴가 바뀌었거나 숨겨졌으면 지금 값을 받아 보여 준다. 받을 때까지 버튼이 잠겨서, 한 번 더 누르면 보이는 값으로 저장된다
        if (needsFreshMenus(result.error.code)) await refresh();
        return;
      }
      setSaved({
        menuName: menu.name,
        start,
        end: slotEnd(start, menu.durationMinutes),
        listPrice: menu.listPrice,
        salePrice: result.data.salePrice,
        discountRate,
        newCustomerOnly,
        publishAt: result.data.publishAt ? new Date(result.data.publishAt) : null,
      });
      // 권유를 올렸으면 그 권유 버튼을 "올렸어요"로 잠근다
      const postedChip = chips
        ? postedSuggestion(chips, { menuId: menu.id, startIso: start.toISOString() })
        : null;
      if (postedChip) setPosted((current) => new Set(current).add(postedChip.startIso));
      onSaved(true);
    });
  }

  /** 다른 사람이 먼저 고쳤을 때 [새로 보기]. 지금 값이 올 때까지 버튼을 잠근다 */
  function reload() {
    onReload();
    startTransition(() => refresh());
  }

  /**
   * 주간 권유를 고른다(S-411). ①②③ 값을 다 채우고, 서버가 메뉴·시각을 확인하면 ③ 할인율·확인을 연다
   * (화면을 연 뒤에 그 시간에 매물을 올렸거나 시간이 지났으면 ② 시간에 이유를 보여준다).
   * 등록 완료 카드에서 누르면 하나 더 올리기처럼 완료 카드를 닫는다
   */
  function chooseSuggestion(chip: SuggestionChip) {
    if (saved) {
      onSaved(false);
      setSaved(null);
    }
    setMenuId(chip.menuId);
    setDateKey(chip.date);
    setStartIso(chip.startIso);
    setDiscountRate(chip.discountRate);
    setNewCustomerOnly(chip.newCustomerOnly);
    setStep(2);
    confirmTime({ menuId: chip.menuId, startAt: chip.startIso });
  }

  /**
   * 지난 매물 구성을 고른다(S-207). 서비스·할인율·신규 고객 전용을 채우고 ② 시간부터 연다.
   * 메뉴가 바뀌면 소요 시간이 달라지므로 고른 시각은 다시 고른다(고른 날짜는 둔다)
   */
  function choosePreset(preset: SlotPreset) {
    setMenuId(preset.menuId);
    setDiscountRate(preset.discountRate);
    setNewCustomerOnly(preset.newCustomerOnly);
    setStartIso(null);
    setMessage(null);
    setStep(2);
  }

  /** 완료 카드에서 하나 더 올리기. 고른 메뉴는 남기고 시각·할인율부터 다시 고른다 */
  function startOver() {
    onSaved(false);
    setSaved(null);
    setStartIso(null);
    setDiscountRate(null);
    setNewCustomerOnly(false);
    setMessage(null);
    setStep(2);
  }

  const saveLabel = edit ? '저장' : '등록';
  const publishNote = start ? publishNoteOf(start, now, startWindow, saveLabel) : null;
  const suggestionPicker = chips ? (
    <WeeklySuggestPicker
      chips={chips}
      menus={menus}
      chosen={{ menuId, startIso, discountRate, newCustomerOnly }}
      posted={posted}
      disabled={pending}
      onChoose={chooseSuggestion}
    />
  ) : null;
  if (saved) {
    // 권유로 열었으면 완료 카드 위에 권유를 남겨 남은 권유를 바로 올리게 한다
    return (
      <div className="flex flex-col gap-4">
        {suggestionPicker}
        <SavedCard saved={saved} edited={edit !== undefined} onAgain={startOver} />
      </div>
    );
  }

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start">
      <div className={cn('flex min-w-0 flex-col gap-4', STEP_ACTION_BAR_SCROLL)}>
        {suggestionPicker}
        {!edit && presets.length > 0 ? (
          <SlotPresetPicker
            presets={presets}
            menus={menus}
            chosen={{ menuId, discountRate, newCustomerOnly }}
            disabled={pending}
            onChoose={choosePreset}
          />
        ) : null}
        <StepNav
          step={step}
          done={stepDone}
          pending={pending}
          onGoTo={goTo}
          tourTarget={edit ? undefined : 'slot-steps'}
        />

        {step === 1 ? (
          <MenuStep
            menus={menus}
            ownOnly={ownOnly}
            menuId={menuId}
            onChoose={chooseMenu}
            designers={designers}
            onDesignersChange={setDesigners}
          />
        ) : null}

        {step === 2 && menu ? (
          <TimeStep
            menu={menu}
            days={days}
            todayKey={kstDateKey(now)}
            startWindow={startWindow}
            dateKey={dateKey}
            businessHours={businessHours}
            busyRanges={busyRanges}
            startIso={startIso}
            onChooseDate={setDateKey}
            onChooseStart={(iso) => {
              setStartIso(iso);
              setMessage(null);
            }}
          />
        ) : null}

        {step === 3 && menu && start ? (
          <DiscountStep
            menu={menu}
            discountRate={discountRate}
            newCustomerOnly={newCustomerOnly}
            preview={preview}
            onChooseRate={(rate) => {
              setDiscountRate(rate);
              setMessage(null);
            }}
            onChangeNewCustomerOnly={setNewCustomerOnly}
          />
        ) : null}

        {menu ? <ChosenSummary menu={menu} start={start} publishNote={publishNote} /> : null}

        <StepActionBar
          message={message}
          messageAction={
            edit && message === EDITED_BY_OTHER.message ? (
              <Button type="button" variant="outline" size="sm" onClick={reload} disabled={pending}>
                새로 보기
              </Button>
            ) : null
          }
        >
          {step > 1 ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => setStep(step === 3 ? 2 : 1)}
              disabled={pending}
            >
              이전
            </Button>
          ) : null}
          {step === 1 ? (
            <Button type="button" size="lg" disabled={!menu} onClick={() => setStep(2)}>
              다음
            </Button>
          ) : null}
          {step === 2 ? (
            <Button type="button" size="lg" disabled={!start || pending} onClick={next}>
              {pending ? '확인 중…' : '다음'}
            </Button>
          ) : null}
          {step === 3 ? (
            <Button type="button" size="lg" disabled={!stepDone[3] || pending} onClick={submit}>
              {pending ? `${saveLabel} 중…` : `${saveLabel}하기`}
            </Button>
          ) : null}
        </StepActionBar>
      </div>
      <aside className="lg:sticky lg:top-6">
        <SlotCardPreviewPanel
          shop={previewShop}
          menu={menu}
          start={start}
          discountRate={discountRate}
          now={now}
          newCustomerOnly={newCustomerOnly}
        />
      </aside>
    </div>
  );
}

/**
 * 고른 시각이면 언제 고객에게 보이는지(S-205). 지금 시각(now, 1분마다 바뀐다)으로 미리 알려 주고,
 * 저장할 때는 서버가 그때 시각으로 다시 정한다(완료 카드는 서버가 돌려준 값을 쓴다).
 * 게시중 매물을 고칠 때는 48시간 안만 고르므로 늘 바로 보인다
 */
function publishNoteOf(
  start: Date,
  now: Date,
  startWindow: StartWindow,
  saveLabel: string,
): string {
  const plan = startWindow === 'advance' ? publishPlan(start, now) : null;
  return plan?.status === 'scheduled'
    ? `${SLOT_STATUS_LABELS.scheduled} 상태로 올라가요. ${formatKst(plan.publishAt)}부터 고객에게 보여요`
    : `${saveLabel}하면 바로 고객에게 보여요`;
}
