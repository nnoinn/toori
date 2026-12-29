'use client';

// 디자이너 더하기 흐름 창(S-414 '디자이너 더하기 흐름', 12/20 nnoinn, 12/22 바꿈 #942). 새 디자이너를 저장하면 이 창으로 이어진다.
// 단계: 서비스 고르기(한 화면) → 계정 초대 → 매물 올리기 바로가기. 모양은 4단계(디자인 통일)에서 다시 본다. PC 기준

import { useRef, useState, useTransition } from 'react';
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
import { serviceTypeLabel, type ShopCategory } from '@/server/policy';

import { fieldA11y, NATIVE_SELECT_CLASS } from '../../../form-field';
import { ignoreSecondPress, isSecondPress } from '../../../second-press';
import type { DesignerOption } from '../menu/designer-picker';
import {
  formatPriceInput,
  MENU_DEFAULT_DURATION_MINUTES,
  MENU_DURATION_OPTIONS,
  type MenuFieldErrors,
} from '../menu/menu';
import { MenuDialog } from '../menu/menu-manager';
import type { MenuItem } from '../menu/menu-store';
import { saveDesignerServices } from './actions';
import {
  ADD_FLOW_ERRORS,
  ADD_FLOW_TEXTS as T,
  type ServiceRow,
  serviceRows,
  slotFormHref,
} from './add-flow';

type Step = 'services' | 'invite' | 'done';

/** 서비스 고르기에서 손댄 줄: 고르기와 고친 정가(입력칸 그대로)·소요 시간 */
type RowEdit = { picked: boolean; listPrice: string; durationMinutes: number };
/** 메뉴 id(ServiceRow.menu) → 손댄 값. 손대지 않은 줄은 없다(메뉴 값 그대로, 고르지 않음) */
type RowEdits = Readonly<Record<string, RowEdit>>;

export function DesignerAddFlow({
  shopId,
  category,
  designer,
  ownerProfile,
  menus,
  designers,
  canInvite,
  onClose,
}: {
  shopId: string;
  category: ShopCategory;
  /** 방금 저장한 디자이너 */
  designer: DesignerOption;
  /** [원장님 프로필 만들기]로 만든 원장님 본인 프로필이면 '정하지 않음' 메뉴를 옮기고, 계정 초대 단계가 없다 */
  ownerProfile: boolean;
  /** 샵의 메뉴(숨긴 메뉴 포함, serviceRows가 고른다) */
  menus: readonly MenuItem[];
  /** 고를 수 있는 디자이너(새 메뉴 만들기 창). 방금 저장한 디자이너가 아직 없으면 더한다 */
  designers: readonly DesignerOption[];
  /** 초대는 원장님만 한다(매니저에게는 안내만) */
  canInvite: boolean;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>('services');
  // 단계가 바뀐 시각. 창이 작아져서 이어 누른 두 번째가 창 밖에 닿아도 닫지 않는다(SLOT-25)
  const stepChangedAt = useRef(0);
  // 저장한 서비스 수. 다음 단계 위에 한 번 알린다
  const [savedCount, setSavedCount] = useState(0);
  // 새 메뉴 만들기 창을 다녀와도 고르던 것이 남게 여기 둔다
  const [edits, setEdits] = useState<RowEdits>({});
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const label = designer.title ? `${designer.name} · ${designer.title}` : designer.name;

  function goTo(next: Step) {
    stepChangedAt.current = Date.now();
    setStep(next);
  }

  return (
    <>
      <Dialog open={!newMenuOpen} onOpenChange={(isOpen) => !isOpen && onClose()}>
        <DialogContent
          className="sm:max-w-2xl"
          onPointerDownOutside={(event) => {
            if (isSecondPress(stepChangedAt.current, Date.now())) event.preventDefault();
          }}
        >
          <DialogHeader>
            <DialogTitle>{titleOf(step, designer.name)}</DialogTitle>
            <DialogDescription>{label}</DialogDescription>
          </DialogHeader>
          {step !== 'services' && savedCount > 0 ? (
            <p role="status" className="text-sm font-medium text-primary">
              서비스 {savedCount}개를 {designer.name}의 메뉴로 정했어요
            </p>
          ) : null}
          {step === 'services' ? (
            <ServicesStep
              shopId={shopId}
              designer={designer}
              ownerProfile={ownerProfile}
              menus={menus}
              edits={edits}
              onEditsChange={setEdits}
              onNewMenu={() => setNewMenuOpen(true)}
              onDone={(count) => {
                setSavedCount(count);
                goTo(ownerProfile ? 'done' : 'invite');
              }}
            />
          ) : null}
          {step === 'invite' ? (
            <InviteStep
              shopId={shopId}
              designerId={designer.id}
              canInvite={canInvite}
              onNext={() => goTo('done')}
            />
          ) : null}
          {step === 'done' ? (
            <div className="flex flex-col gap-4">
              <p className="text-sm text-muted-foreground">
                {designer.name}의 매물을 바로 올리거나, 나중에 매물 등록에서 디자이너를 골라 올려요.
              </p>
              <div className="flex justify-end gap-2" onClickCapture={ignoreSecondPress}>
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
        </DialogContent>
      </Dialog>
      {newMenuOpen ? (
        <MenuDialog
          shopId={shopId}
          category={category}
          menuId={null}
          initial={{
            serviceType: '',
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
          onClose={() => setNewMenuOpen(false)}
        />
      ) : null}
    </>
  );
}

function titleOf(step: Step, name: string): string {
  if (step === 'services') return T.servicesTitle;
  if (step === 'invite') return T.inviteButton;
  return `${name} 디자이너를 더했어요`;
}

/**
 * 서비스 고르기(한 화면, 12/22). 샵의 보이는 메뉴를 이름마다 한 줄로 바로 보여 주고, 이 디자이너가 하는 것을 모두 고른다.
 * 고른 줄은 정가·소요 시간을 고칠 수 있다. 옮길지 하나 더 만들지는 저장할 때 서버가 같은 규칙(serviceRows)으로 정한다
 */
function ServicesStep({
  shopId,
  designer,
  ownerProfile,
  menus,
  edits,
  onEditsChange,
  onNewMenu,
  onDone,
}: {
  shopId: string;
  designer: DesignerOption;
  /** 원장님 본인 프로필이면 '정하지 않음' 메뉴를 옮긴다. 아니면 원래 메뉴를 두고 하나 더 만든다 */
  ownerProfile: boolean;
  menus: readonly MenuItem[];
  edits: RowEdits;
  onEditsChange: (edits: RowEdits) => void;
  onNewMenu: () => void;
  /** 저장한 서비스 수. [나중에]·[다음]이면 0 */
  onDone: (count: number) => void;
}) {
  const [rowErrors, setRowErrors] = useState<Record<string, MenuFieldErrors>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const rows = serviceRows(menus, designer.id, ownerProfile);
  const picked = rows.filter((row) => edits[row.menu.id]?.picked);
  // [새 메뉴 만들기]로 이미 만든 이 디자이너의 메뉴
  const mine = menus.filter((menu) => !menu.hidden && menu.designerId === designer.id);

  function update(menu: MenuItem, change: Partial<RowEdit>) {
    onEditsChange({ ...edits, [menu.id]: { ...editOf(menu, edits), ...change } });
  }

  function pickAll(checked: boolean) {
    onEditsChange({
      ...edits,
      ...Object.fromEntries(
        rows.map(({ menu }) => [menu.id, { ...editOf(menu, edits), picked: checked }]),
      ),
    });
  }

  function save() {
    setError(null);
    setRowErrors({});
    const picks = picked.map(({ menu }) => {
      const { listPrice, durationMinutes } = editOf(menu, edits);
      return { menuId: menu.id, listPrice, durationMinutes };
    });
    startTransition(async () => {
      try {
        const result = await saveDesignerServices(shopId, designer.id, picks, ownerProfile);
        if (result.ok) {
          onDone(result.data.count);
          return;
        }
        const errors: Record<string, MenuFieldErrors> = {};
        result.error.rows?.forEach((row, index) => {
          if (row) errors[picks[index].menuId] = row;
        });
        setRowErrors(errors);
        setError(result.error.message);
      } catch {
        // 연결이 끊겨도 고르던 것을 그대로 두고 그 자리에서 알린다
        setError(ADD_FLOW_ERRORS.RESULT_UNKNOWN);
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      {rows.length > 0 ? (
        <>
          <p className="text-sm text-muted-foreground">
            이 디자이너가 하는 서비스를 모두 골라 주세요. 디자이너마다 가격이나 시간이 다르면 고른
            뒤 고쳐 주세요.
          </p>
          {rows.some((row) => row.action === 'move') ? (
            <p className="rounded-lg bg-muted/50 px-4 py-3 text-sm">{T.unassignedNotice}</p>
          ) : null}
          <div className="flex flex-col rounded-lg border">
            <label className="flex items-center gap-3 border-b px-4 py-2 text-sm font-medium">
              <input
                type="checkbox"
                className="size-4 accent-primary"
                checked={picked.length === rows.length}
                disabled={pending}
                onChange={(event) => pickAll(event.target.checked)}
              />
              {T.pickAll}
            </label>
            <ul className="flex max-h-96 flex-col divide-y overflow-y-auto">
              {rows.map((row) => (
                <ServiceRowItem
                  key={row.menu.id}
                  row={row}
                  edit={editOf(row.menu, edits)}
                  errors={rowErrors[row.menu.id] ?? {}}
                  disabled={pending}
                  onChange={(change) => update(row.menu, change)}
                />
              ))}
            </ul>
          </div>
        </>
      ) : mine.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          아직 메뉴가 없어요. 이 디자이너가 하는 메뉴를 만들어 주세요.
        </p>
      ) : null}
      {mine.length > 0 ? (
        <p role="status" className="text-sm font-medium text-primary">
          이 디자이너의 메뉴: {mine.map((menu) => menu.name).join(', ')}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-2">
        <Button variant="outline" onClick={onNewMenu} disabled={pending}>
          {T.newMenuButton}
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={() => onDone(0)} disabled={pending}>
            {mine.length > 0 && picked.length === 0 ? '다음' : T.later}
          </Button>
          {rows.length > 0 ? (
            <Button onClick={save} disabled={pending || picked.length === 0}>
              {pending ? T.saving : picked.length > 0 ? `${picked.length}개 저장` : '저장'}
            </Button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

/** 그 줄의 지금 값. 손대지 않았으면 옮기거나 본뜰 메뉴의 값이다 */
function editOf(menu: MenuItem, edits: RowEdits): RowEdit {
  return (
    edits[menu.id] ?? {
      picked: false,
      listPrice: formatPriceInput(String(menu.listPrice)),
      durationMinutes: menu.durationMinutes,
    }
  );
}

function ServiceRowItem({
  row: { menu, designerNames },
  edit,
  errors,
  disabled,
  onChange,
}: {
  row: ServiceRow;
  edit: RowEdit;
  errors: MenuFieldErrors;
  disabled: boolean;
  onChange: (change: Partial<RowEdit>) => void;
}) {
  const priceId = `service-${menu.id}-price`;
  // 고칠 수 있는 칸(정가·소요 시간) 오류가 먼저다. 다른 칸이 막히면(업종을 바꿔 빠진 서비스 종류 등) 메뉴·가격표에서 고친다
  const rowError =
    errors.listPrice ??
    errors.durationMinutes ??
    (Object.keys(errors).length > 0 ? '이 메뉴는 메뉴·가격표에서 먼저 고쳐 주세요' : null);
  return (
    <li className="flex flex-col gap-1 px-4 py-2">
      <div className="flex items-center gap-3">
        {/* 이름을 눌러도 고르게 label로 감싼다 */}
        <label className="flex min-w-0 flex-1 items-center gap-3">
          <input
            type="checkbox"
            className="size-4 shrink-0 accent-primary"
            aria-label={`${menu.name} 고르기`}
            checked={edit.picked}
            disabled={disabled}
            onChange={(event) => onChange({ picked: event.target.checked })}
          />
          <span className="flex min-w-0 flex-col">
            <span className="truncate font-medium">{menu.name}</span>
            <span className="text-xs text-muted-foreground">
              {serviceTypeLabel(menu.serviceType)} · {formatWon(menu.listPrice)} ·{' '}
              {formatDuration(menu.durationMinutes)} ·{' '}
              {designerNames.map((name) => name ?? T.unassigned).join(', ')}
            </span>
          </span>
        </label>
        <Input
          aria-label={`${menu.name} 정가(원)`}
          inputMode="numeric"
          className="w-28 text-right"
          value={edit.listPrice}
          disabled={disabled || !edit.picked}
          onChange={(event) => onChange({ listPrice: formatPriceInput(event.target.value) })}
          {...fieldA11y(priceId, errors.listPrice)}
        />
        <select
          aria-label={`${menu.name} 소요 시간`}
          className={`${NATIVE_SELECT_CLASS} w-32`}
          value={edit.durationMinutes}
          disabled={disabled || !edit.picked}
          onChange={(event) => onChange({ durationMinutes: Number(event.target.value) })}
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
      let link: string;
      try {
        const result = await createShopInvite(shopId, { designerId, grantManager: false });
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        link = result.data.url;
      } catch {
        setError(ADD_FLOW_ERRORS.RESULT_UNKNOWN);
        return;
      }
      setUrl(link);
      try {
        await navigator.clipboard.writeText(link);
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
      <div className="flex justify-end gap-2" onClickCapture={ignoreSecondPress}>
        {canInvite && !url ? (
          <>
            <Button variant="ghost" onClick={onNext} disabled={pending}>
              {T.later}
            </Button>
            <Button onClick={invite} disabled={pending}>
              {pending ? T.inviting : T.inviteButton}
            </Button>
          </>
        ) : (
          <Button onClick={onNext}>다음</Button>
        )}
      </div>
    </div>
  );
}
