'use client';

// 디자이너 더하기 흐름 창(S-414 '디자이너 더하기 흐름', 12/20 nnoinn). 새 디자이너를 저장하면 이 창으로 이어진다.
// 단계: ('정하지 않음' 메뉴 묻기) → 서비스(기존 메뉴에서 가져오기 / 새 메뉴 만들기 / 나중에) → 계정 초대 → 매물 올리기 바로가기.
// 모양은 4단계(디자인 통일)에서 다시 본다. PC 기준

import { useState, useTransition } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { formatDuration, formatWon } from '@/lib/format';
import { createShopInvite } from '@/server/members/invites';
import { serviceTypeLabel, serviceTypesOf, type ShopCategory } from '@/server/policy';

import { fieldA11y, NATIVE_SELECT_CLASS } from '../../../form-field';
import type { DesignerOption } from '../menu/designer-picker';
import {
  formatPriceInput,
  MENU_DEFAULT_DURATION_MINUTES,
  MENU_DURATION_OPTIONS,
  type MenuFieldErrors,
} from '../menu/menu';
import { MenuDialog } from '../menu/menu-manager';
import type { MenuItem } from '../menu/menu-store';
import { importMenusToDesigner, moveUnassignedMenus, saveDesigner } from './actions';
import {
  ADD_FLOW_TEXTS as T,
  movesFromChoices,
  ownerProfileInput,
  slotFormHref,
  unassignedMenus,
  type UnassignedChoice,
} from './add-flow';

type Step = 'ask' | 'services' | 'import' | 'invite' | 'done';

/** 가져오기 표의 한 줄: 고르기와 고친 정가(입력칸 그대로)·소요 시간 */
type ImportRow = { picked: boolean; listPrice: string; durationMinutes: number };

export function DesignerAddFlow({
  shopId,
  category,
  designer,
  ownerProfile,
  ask,
  menus,
  designers,
  ownerName,
  canInvite,
  onClose,
}: {
  shopId: string;
  category: ShopCategory;
  /** 방금 저장한 디자이너 */
  designer: DesignerOption;
  /** [원장님 프로필 만들기]로 만든 원장님 본인 프로필이면 계정 초대 단계가 없다 */
  ownerProfile: boolean;
  /** '정하지 않음' 메뉴를 물을지(shouldAskUnassigned) */
  ask: boolean;
  /** 샵의 메뉴(숨긴 메뉴 포함, 화면이 고른다) */
  menus: readonly MenuItem[];
  /** 고를 수 있는 디자이너(새 메뉴 만들기 창). 방금 저장한 디자이너가 아직 없으면 더한다 */
  designers: readonly DesignerOption[];
  /** 원장님 계정 이름(묻기에서 '원장님'을 고르면 이 이름으로 원장님 프로필을 만든다) */
  ownerName: string;
  /** 초대는 원장님만 한다(매니저에게는 안내만) */
  canInvite: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>(ask ? 'ask' : 'services');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const label = designer.title ? `${designer.name} · ${designer.title}` : designer.name;

  function afterServices() {
    setError(null);
    setNotice(null);
    setStep(ownerProfile ? 'done' : 'invite');
  }

  return (
    <>
      <Dialog open={!newMenuOpen} onOpenChange={(isOpen) => !isOpen && onClose()}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{titleOf(step, designer.name)}</DialogTitle>
            <DialogDescription>{label}</DialogDescription>
          </DialogHeader>
          {step === 'ask' ? (
            <AskStep
              shopId={shopId}
              designer={designer}
              ownerProfile={ownerProfile}
              menus={unassignedMenus(menus)}
              ownerName={ownerName}
              onDone={(moved) => {
                setNotice(moved > 0 ? `메뉴 ${moved}개의 디자이너를 정했어요` : null);
                setStep('services');
              }}
            />
          ) : null}
          {step === 'services' ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                이 디자이너가 하는 서비스를 메뉴로 정해 두면 매물을 올릴 때 바로 고를 수 있어요.
              </p>
              {notice ? (
                <p role="status" className="text-sm font-medium text-primary">
                  {notice}
                </p>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setStep('import')}>{T.importButton}</Button>
                <Button variant="outline" onClick={() => setNewMenuOpen(true)}>
                  {T.newMenuButton}
                </Button>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="ghost" onClick={afterServices}>
                  {notice ? '다음' : T.later}
                </Button>
              </div>
            </div>
          ) : null}
          {step === 'import' ? (
            <ImportStep
              shopId={shopId}
              designerId={designer.id}
              menus={menus.filter((menu) => !menu.hidden && menu.designerId !== designer.id)}
              onBack={() => setStep('services')}
              onImported={(count) => {
                setNotice(`메뉴 ${count}개를 가져왔어요`);
                setStep('services');
              }}
            />
          ) : null}
          {step === 'invite' ? (
            <InviteStep
              shopId={shopId}
              designerId={designer.id}
              canInvite={canInvite}
              onNext={() => setStep('done')}
            />
          ) : null}
          {step === 'done' ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                {designer.name}의 매물을 바로 올리거나, 나중에 매물 등록에서 디자이너를 골라 올려요.
              </p>
              <div className="flex justify-end gap-2">
                {/* 창 오른쪽 위 ✕의 이름이 '닫기'라서 겹치지 않게 '완료'로 둔다 */}
                <Button variant="outline" onClick={onClose}>
                  완료
                </Button>
                <Button asChild>
                  <Link href={slotFormHref(designer.id)}>{T.slotButton}</Link>
                </Button>
              </div>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
        </DialogContent>
      </Dialog>
      {newMenuOpen ? (
        <MenuDialog
          shopId={shopId}
          category={category}
          menuId={null}
          initial={{
            serviceType: serviceTypesOf(category)[0].key,
            name: '',
            listPrice: '',
            durationMinutes: MENU_DEFAULT_DURATION_MINUTES,
            description: '',
            designer: { kind: 'pick', id: designer.id },
            extraOptions: [],
          }}
          designers={
            designers.some((option) => option.id === designer.id)
              ? designers
              : [...designers, designer]
          }
          onClose={() => {
            setNewMenuOpen(false);
            setNotice('새 메뉴는 메뉴·가격표에서도 고칠 수 있어요');
          }}
        />
      ) : null}
    </>
  );
}

function titleOf(step: Step, name: string): string {
  if (step === 'ask') return '디자이너를 정하지 않은 메뉴';
  if (step === 'import') return T.importButton;
  if (step === 'invite') return T.inviteButton;
  if (step === 'done') return `${name} 디자이너를 더했어요`;
  return `${name}의 서비스`;
}

/** '정하지 않음' 메뉴 묻기. 이 디자이너 / 원장님 / 그대로 두기를 한 번에 고르고 메뉴마다 바꾼다 */
function AskStep({
  shopId,
  designer,
  ownerProfile,
  menus,
  ownerName,
  onDone,
}: {
  shopId: string;
  designer: DesignerOption;
  ownerProfile: boolean;
  menus: readonly MenuItem[];
  ownerName: string;
  onDone: (moved: number) => void;
}) {
  const [choices, setChoices] = useState<Record<string, UnassignedChoice>>(() =>
    Object.fromEntries(menus.map((menu) => [menu.id, 'keep' as UnassignedChoice])),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  // 원장님 본인 프로필을 더하는 중이면 '이 디자이너'가 곧 원장님이라 '원장님'은 두지 않는다
  const options: { value: UnassignedChoice; label: string }[] = [
    { value: 'designer', label: `${designer.name}(이 디자이너)` },
    ...(ownerProfile ? [] : [{ value: 'owner' as const, label: '원장님' }]),
    { value: 'keep', label: '그대로 두기' },
  ];

  function setAll(value: string) {
    if (!options.some((option) => option.value === value)) return;
    setChoices(Object.fromEntries(menus.map((menu) => [menu.id, value as UnassignedChoice])));
  }

  function save() {
    setError(null);
    startTransition(async () => {
      let ownerDesignerId: string | null = null;
      if (Object.values(choices).includes('owner')) {
        // 원장님 프로필을 먼저 만든다(이름은 원장님 계정 이름, 직급 '원장'). 사진·소개는 설정 > 디자이너에서 넣는다
        const created = await saveDesigner(shopId, null, ownerProfileInput(ownerName), {
          kind: 'keep',
        });
        if (!created.ok) {
          setError(`원장님 프로필을 만들지 못했어요. ${created.error.message}`);
          return;
        }
        ownerDesignerId = created.designerId;
      }
      const moves = movesFromChoices(choices, designer.id, ownerDesignerId);
      if (!moves || moves.length === 0) {
        onDone(0);
        return;
      }
      const moved = await moveUnassignedMenus(shopId, moves);
      if (!moved.ok) {
        setError(moved.error.message);
        return;
      }
      onDone(moved.data.count);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="rounded-lg bg-muted/50 px-4 py-3 text-sm">
        <p className="font-medium">{T.unassignedNotice}</p>
        <p className="text-muted-foreground">{T.unassignedQuestion}</p>
      </div>
      <div className="flex items-center gap-2">
        <label htmlFor="add-flow-all" className="text-sm font-medium">
          모두
        </label>
        <select
          id="add-flow-all"
          className={`${NATIVE_SELECT_CLASS} w-48`}
          value=""
          disabled={pending}
          onChange={(event) => setAll(event.target.value)}
        >
          <option value="">한꺼번에 고르기</option>
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </div>
      <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-lg border">
        {menus.map((menu) => (
          <li key={menu.id} className="flex items-center gap-3 px-4 py-2">
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="truncate font-medium">{menu.name}</span>
              <span className="text-xs text-muted-foreground">
                {serviceTypeLabel(menu.serviceType)} · {formatWon(menu.listPrice)}
              </span>
            </div>
            <select
              aria-label={`${menu.name} 디자이너`}
              className={`${NATIVE_SELECT_CLASS} w-48`}
              value={choices[menu.id]}
              disabled={pending}
              onChange={(event) =>
                setChoices((prev) => ({
                  ...prev,
                  [menu.id]: event.target.value as UnassignedChoice,
                }))
              }
            >
              {options.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </li>
        ))}
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button onClick={save} disabled={pending}>
          다음
        </Button>
      </div>
    </div>
  );
}

/** [기존 메뉴에서 가져오기]: 보이는 메뉴를 골라 이 디자이너의 새 메뉴로 복사한다. 줄마다 정가·소요 시간을 고칠 수 있다 */
function ImportStep({
  shopId,
  designerId,
  menus,
  onBack,
  onImported,
}: {
  shopId: string;
  designerId: string;
  menus: readonly MenuItem[];
  onBack: () => void;
  onImported: (count: number) => void;
}) {
  const [rows, setRows] = useState<Record<string, ImportRow>>(() =>
    Object.fromEntries(
      menus.map((menu) => [
        menu.id,
        {
          picked: false,
          listPrice: formatPriceInput(String(menu.listPrice)),
          durationMinutes: menu.durationMinutes,
        },
      ]),
    ),
  );
  const [rowErrors, setRowErrors] = useState<Record<string, MenuFieldErrors>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const picked = menus.filter((menu) => rows[menu.id]?.picked);

  function update(menuId: string, change: Partial<ImportRow>) {
    setRows((prev) => ({ ...prev, [menuId]: { ...prev[menuId], ...change } }));
  }

  function save() {
    setError(null);
    if (picked.length === 0) {
      setError('가져올 메뉴를 하나 이상 골라 주세요');
      return;
    }
    const items = picked.map((menu) => ({
      menuId: menu.id,
      listPrice: rows[menu.id].listPrice,
      durationMinutes: rows[menu.id].durationMinutes,
    }));
    startTransition(async () => {
      const result = await importMenusToDesigner(shopId, designerId, items);
      if (result.ok) {
        onImported(result.data.count);
        return;
      }
      const errors: Record<string, MenuFieldErrors> = {};
      result.error.rows?.forEach((row, index) => {
        if (row) errors[picked[index].id] = row;
      });
      setRowErrors(errors);
      setError(result.error.message);
    });
  }

  if (menus.length === 0) {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-muted-foreground">가져올 메뉴가 없어요.</p>
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={onBack}>
            돌아가기
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-muted-foreground">
        고른 메뉴를 이 디자이너의 새 메뉴로 복사해요. 원래 메뉴는 그대로예요. 직급마다 가격이 다르면
        정가와 소요 시간을 고쳐 주세요.
      </p>
      <ul className="flex max-h-96 flex-col divide-y overflow-y-auto rounded-lg border">
        {menus.map((menu) => {
          const row = rows[menu.id];
          const errors = rowErrors[menu.id] ?? {};
          const priceId = `import-${menu.id}-price`;
          const durationId = `import-${menu.id}-duration`;
          // 고칠 수 있는 칸(정가·소요 시간) 오류가 먼저다. 다른 칸이 막히면(업종을 바꿔 빠진 서비스 종류 등) 메뉴·가격표에서 고친다
          const rowError =
            errors.listPrice ??
            errors.durationMinutes ??
            (Object.keys(errors).length > 0 ? '이 메뉴는 메뉴·가격표에서 먼저 고쳐 주세요' : null);
          return (
            <li key={menu.id} className="flex flex-col gap-1 px-4 py-2">
              <div className="flex items-center gap-3">
                <input
                  type="checkbox"
                  className="size-4 accent-primary"
                  aria-label={`${menu.name} 가져오기`}
                  checked={row.picked}
                  disabled={pending}
                  onChange={(event) => update(menu.id, { picked: event.target.checked })}
                />
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate font-medium">{menu.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {serviceTypeLabel(menu.serviceType)} · {menu.designerName ?? '정하지 않음'} ·{' '}
                    {formatWon(menu.listPrice)} · {formatDuration(menu.durationMinutes)}
                  </span>
                </div>
                <Input
                  aria-label={`${menu.name} 정가(원)`}
                  inputMode="numeric"
                  className="w-28 text-right"
                  value={row.listPrice}
                  disabled={pending || !row.picked}
                  onChange={(event) =>
                    update(menu.id, { listPrice: formatPriceInput(event.target.value) })
                  }
                  {...fieldA11y(priceId, errors.listPrice)}
                />
                <select
                  id={durationId}
                  aria-label={`${menu.name} 소요 시간`}
                  className={`${NATIVE_SELECT_CLASS} w-32`}
                  value={row.durationMinutes}
                  disabled={pending || !row.picked}
                  onChange={(event) =>
                    update(menu.id, { durationMinutes: Number(event.target.value) })
                  }
                >
                  {MENU_DURATION_OPTIONS.map((minutes) => (
                    <option key={minutes} value={minutes}>
                      {formatDuration(minutes)}
                    </option>
                  ))}
                </select>
              </div>
              {rowError ? (
                <p className="pl-7 text-sm text-destructive" id={`${priceId}-error`}>
                  {rowError}
                </p>
              ) : null}
            </li>
          );
        })}
      </ul>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={onBack} disabled={pending}>
          돌아가기
        </Button>
        <Button onClick={save} disabled={pending}>
          {picked.length > 0 ? `${picked.length}개 가져오기` : '가져오기'}
        </Button>
      </div>
    </div>
  );
}

/** 계정 초대 단계. 원장님은 초대 링크를 만들어 복사하고, 매니저에게는 안내만 보여 준다 */
function InviteStep({
  shopId,
  designerId,
  canInvite,
  onNext,
}: {
  shopId: string;
  designerId: string;
  canInvite: boolean;
  onNext: () => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function invite() {
    setError(null);
    startTransition(async () => {
      const result = await createShopInvite(shopId, { designerId, grantManager: false });
      if (!result.ok) {
        setError(result.error.message);
        return;
      }
      setUrl(result.data.url);
      try {
        await navigator.clipboard.writeText(result.data.url);
        setCopied(true);
      } catch {
        setCopied(false);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {canInvite ? (
        <p className="text-sm text-muted-foreground">
          디자이너가 투리 앱으로 자기 매물·예약을 보게 하려면 초대 링크를 보내 주세요. 앱을 쓰지
          않는 디자이너는 나중에 해도 돼요.
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{T.inviteOwnerOnly}</p>
      )}
      {url ? (
        <div className="flex flex-col gap-1">
          <Input readOnly aria-label="초대 링크" value={url} onFocus={(e) => e.target.select()} />
          <p role="status" className="text-sm font-medium text-primary">
            {copied
              ? '초대 링크를 복사했어요. 디자이너에게 보내 주세요'
              : '링크를 눌러 복사한 뒤 디자이너에게 보내 주세요'}
          </p>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end gap-2">
        {canInvite && !url ? (
          <>
            <Button variant="ghost" onClick={onNext} disabled={pending}>
              {T.later}
            </Button>
            <Button onClick={invite} disabled={pending}>
              {T.inviteButton}
            </Button>
          </>
        ) : (
          <Button onClick={onNext}>다음</Button>
        )}
      </div>
    </div>
  );
}
