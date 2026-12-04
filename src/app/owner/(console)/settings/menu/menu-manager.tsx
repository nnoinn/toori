'use client';

// 메뉴 목록·추가·수정·숨김·순서 바꾸기 (O3, S-106). 저장 전에 화면에서 한 번 검사하고, 서버 함수가 다시 검사한다.
// 순서는 줄 왼쪽 손잡이를 끌어서 바꾼다(#358 2번, 공통 UI SortableList). 놓으면 바로 저장한다.

import { useOptimistic, useState, useTransition } from 'react';
import { cn } from 'cn';
import { Camera, Plus } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { SortableList } from '@/components/ui/sortable-list';
import { EmptyState } from '@/components/ui/state';
import { Textarea } from '@/components/ui/textarea';
import { formatDuration, formatWon } from '@/lib/format';
import {
  DESIGNER_NAME_MAX,
  serviceTypeLabel,
  serviceTypesOf,
  type ShopCategory,
} from '@/server/policy';

import { fieldA11y, FormField, NATIVE_SELECT_CLASS } from '../../../form-field';
import { ChoiceChips } from '../../choice-chips';
import { reorderMenus, saveMenu, setMenuHidden } from './actions';
import {
  formatPriceInput,
  MENU_DEFAULT_DURATION_MINUTES,
  MENU_DURATION_OPTIONS,
  MENU_LIMITS,
  type MenuField,
  type MenuFieldErrors,
  type MenuInput,
  validateMenu,
} from './menu';
import { designerChoices } from '../../slots/designer-filter';
import { MenuPhotoDialog } from './menu-photo-dialog';
import type { MenuItem } from './menu-store';

/** 열 때마다 key를 새로 줘서 창 안 입력값이 이전 것을 이어받지 않게 한다 */
type Editing = { key: number; menuId: string | null; input: MenuInput } | null;

export function MenuManager({
  shopId,
  category,
  menus,
  photoReadable = false,
}: {
  shopId: string;
  category: ShopCategory;
  menus: MenuItem[];
  /** 사진으로 메뉴 등록(S-109)을 쓸 수 있으면 true. 읽기 함수가 없으면 버튼을 숨긴다 */
  photoReadable?: boolean;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const visible = menus.filter((menu) => !menu.hidden);
  const hidden = menus.filter((menu) => menu.hidden);
  // 이 샵에서 이미 적은 디자이너 이름(S-110 🟡). 숨긴 메뉴의 이름도 넣는다(다시 보이게 할 수 있어서)
  const designerNames = designerChoices(menus);
  // 이름이 있는 서비스와 빈 서비스가 섞였으면 안내한다(S-110 🟡): 빈 서비스는 누가 할지 몰라 모든 디자이너와 묶인다
  const someUnnamed =
    visible.some((menu) => menu.designerName) && visible.some((menu) => !menu.designerName);
  // 끌어 놓은 순서를 저장하는 동안 먼저 보여준다. 저장이 끝나면 서버가 새로 그린 목록으로,
  // 실패하면 원래 목록(visible)으로 저절로 돌아간다
  const [ordered, setOrdered] = useOptimistic(visible);

  /** [메뉴 추가]: 업종의 첫 서비스 종류, 기본 소요 시간(60분)으로 빈 창을 연다 */
  function openNew() {
    setMessage(null);
    setEditing({
      key: Date.now(),
      menuId: null,
      input: {
        serviceType: serviceTypesOf(category)[0].key,
        name: '',
        listPrice: '',
        durationMinutes: MENU_DEFAULT_DURATION_MINUTES,
        description: '',
        designerName: '',
      },
    });
  }

  /** [수정]: 저장된 값으로 창을 연다. 정가는 입력 칸 모양(천 단위 쉼표)으로 바꿔 넣는다 */
  function openEdit(menu: MenuItem) {
    setMessage(null);
    setEditing({
      key: Date.now(),
      menuId: menu.id,
      input: {
        serviceType: menu.serviceType,
        name: menu.name,
        listPrice: menu.listPrice.toLocaleString('ko-KR'),
        durationMinutes: menu.durationMinutes,
        description: menu.description ?? '',
        designerName: menu.designerName ?? '',
      },
    });
  }

  /** 숨기기·다시 보이기. 실패하면 문구를 보여준다 */
  function run(action: () => Promise<{ ok: boolean; error?: { message: string } }>) {
    setMessage(null);
    startTransition(async () => {
      const result = await action();
      if (!result.ok) setMessage(result.error?.message ?? '잠시 후 다시 시도해 주세요');
    });
  }

  /** 손잡이를 끌어 놓은 순서를 바로 보여주고 저장한다 */
  function reorder(menuIds: string[]) {
    const byId = new Map(visible.map((menu) => [menu.id, menu]));
    run(async () => {
      setOrdered(menuIds.flatMap((id) => byId.get(id) ?? []));
      return reorderMenus(shopId, menuIds);
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-semibold">메뉴 {visible.length}개</h2>
          {visible.length > 1 ? (
            <p className="text-sm text-muted-foreground">
              줄 왼쪽 손잡이를 위아래로 끌어서 순서를 바꿔요
            </p>
          ) : null}
        </div>
        <div className="flex gap-2">
          {photoReadable ? (
            <Button
              size="lg"
              variant="outline"
              onClick={() => {
                setMessage(null);
                setPhotoOpen(true);
              }}
            >
              <Camera aria-hidden />
              사진으로 등록
            </Button>
          ) : null}
          <Button size="lg" onClick={openNew}>
            <Plus aria-hidden />
            메뉴 추가
          </Button>
        </div>
      </div>

      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}

      {someUnnamed ? (
        <p className="rounded-md bg-muted px-4 py-3 text-sm text-muted-foreground">
          디자이너 이름이 빈 서비스는 누가 할지 몰라서 모든 디자이너와 같은 시간으로 묶여요.
          디자이너가 여럿이면 서비스마다 이름을 적어 주세요.
        </p>
      ) : null}

      {visible.length === 0 ? (
        <Card>
          <EmptyState
            title="메뉴를 먼저 등록해 주세요"
            description="매물은 등록한 메뉴 중에서 골라 올려요"
            action={<Button onClick={openNew}>메뉴 추가</Button>}
          />
        </Card>
      ) : (
        <Card className="gap-0 py-0">
          {/* 끄는 줄이 다른 줄 위로 지나가도 비쳐 보이지 않게 줄마다 카드 바탕색을 깐다 */}
          <SortableList
            items={ordered}
            getId={(menu) => menu.id}
            getName={(menu) => menu.name}
            onReorder={reorder}
            disabled={pending}
            className="gap-0 divide-y"
            renderItem={(menu, handle) => (
              <div className="flex items-center gap-3 bg-card px-4 py-3">
                {handle}
                <MenuSummary menu={menu} />
                <Button variant="outline" onClick={() => openEdit(menu)} disabled={pending}>
                  수정
                </Button>
                {/* 목록 줄 버튼은 테두리 버튼으로 맞춘다(대시보드 [수정]·[마감], 숨긴 메뉴 [다시 보이기]와 같게) */}
                <Button
                  variant="outline"
                  onClick={() => run(() => setMenuHidden(shopId, menu.id, true))}
                  disabled={pending}
                >
                  숨기기
                </Button>
              </div>
            )}
          />
        </Card>
      )}

      {hidden.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold text-muted-foreground">숨긴 메뉴 {hidden.length}개</h2>
          <p className="text-sm text-muted-foreground">
            숨긴 메뉴는 매물을 올릴 때 고를 수 없어요. 이미 올린 매물은 그대로예요.
          </p>
          <Card className="gap-0 py-0">
            <ul className="divide-y">
              {hidden.map((menu) => (
                <li key={menu.id} className="flex items-center gap-3 px-4 py-3 opacity-70">
                  <MenuSummary menu={menu} />
                  <Button
                    variant="outline"
                    onClick={() => run(() => setMenuHidden(shopId, menu.id, false))}
                    disabled={pending}
                  >
                    다시 보이기
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}

      {editing ? (
        <MenuDialog
          key={editing.key}
          shopId={shopId}
          category={category}
          menuId={editing.menuId}
          initial={editing.input}
          designerNames={designerNames}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {photoOpen ? (
        <MenuPhotoDialog
          shopId={shopId}
          category={category}
          existing={visible}
          onClose={() => setPhotoOpen(false)}
        />
      ) : null}
    </div>
  );
}

function MenuSummary({ menu }: { menu: MenuItem }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1">
      <div className="flex items-center gap-2">
        <Badge variant="secondary" className="bg-accent text-accent-foreground">
          {serviceTypeLabel(menu.serviceType)}
        </Badge>
        <span className="truncate font-semibold">{menu.name}</span>
        {menu.designerName ? (
          <span className="shrink-0 text-sm text-muted-foreground">{menu.designerName}</span>
        ) : null}
      </div>
      <span className="text-sm text-muted-foreground">
        {formatWon(menu.listPrice)} · {formatDuration(menu.durationMinutes)}
        {menu.description ? ` · ${menu.description}` : ''}
      </span>
    </div>
  );
}

/** 메뉴 추가·수정 창 */
function MenuDialog({
  shopId,
  category,
  menuId,
  initial,
  designerNames,
  onClose,
}: {
  shopId: string;
  category: ShopCategory;
  menuId: string | null;
  initial: MenuInput;
  /** 이 샵에서 이미 적은 디자이너 이름(S-110 🟡). 눌러서 채운다 */
  designerNames: readonly string[];
  onClose: () => void;
}) {
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState<MenuFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  /** 칸 하나를 바꾼다. 칸 오류는 여기서 지우지 않고, 다시 [저장]할 때 새로 검사해서 바꾼다 */
  function update<K extends keyof MenuInput>(key: K, value: MenuInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  /**
   * 화면에서 먼저 검사하고 저장한다. 성공하면 창을 닫는다.
   * 목록은 서버 함수가 화면을 새로 그려(refresh) 바뀐 메뉴가 보인다
   */
  function save() {
    const checked = validateMenu(category, form);
    if (!checked.ok) {
      setErrors(checked.fieldErrors);
      return;
    }
    setErrors({});
    setFormError(null);
    startTransition(async () => {
      const result = await saveMenu(shopId, menuId, form);
      if (result.ok) {
        onClose();
        return;
      }
      setErrors(result.error.fieldErrors ?? {});
      setFormError(result.error.message);
    });
  }

  // 칸 id 앞에 menu-를 붙여 샵 정보 칸(name, description)과 겹치지 않게 한다.
  // 앞서 연 화면이 숨은 채 남아 있을 수 있어서(Activity) id가 겹치면 라벨·오류가 엉뚱한 칸에 이어진다
  const idOf = (field: MenuField) => `menu-${field}`;
  const fieldProps = (field: MenuField) => fieldA11y(idOf(field), errors[field]);

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{menuId ? '메뉴 수정' : '메뉴 추가'}</DialogTitle>
          <DialogDescription>
            {menuId ? '고쳐도 이미 올린 매물은 그대로예요' : '매물을 올릴 때 이 메뉴를 고르면 돼요'}
          </DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-col gap-4 overflow-y-auto"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <ChoiceChips
            legend="서비스 종류"
            name="serviceType"
            options={serviceTypesOf(category)}
            value={form.serviceType}
            onChange={(key) => update('serviceType', key)}
            errorId={idOf('serviceType')}
            error={errors.serviceType}
          />

          <FormField label="서비스 이름" id={idOf('name')} error={errors.name}>
            <Input
              {...fieldProps('name')}
              placeholder="예: 디자인 커트"
              maxLength={MENU_LIMITS.name}
              value={form.name}
              onChange={(event) => update('name', event.target.value)}
            />
          </FormField>

          <FormField
            label="디자이너 이름 (선택)"
            id={idOf('designerName')}
            error={errors.designerName}
          >
            <Input
              {...fieldProps('designerName')}
              placeholder="예: 김민지 실장"
              maxLength={DESIGNER_NAME_MAX}
              value={form.designerName ?? ''}
              onChange={(event) => update('designerName', event.target.value)}
            />
          </FormField>
          <NameChoices
            label="이미 적은 이름"
            names={designerNames}
            value={form.designerName ?? ''}
            onPick={(name) => update('designerName', name)}
            hint="이름과 직급을 같이 적어 주세요(예: 김민지 실장, 지수 디자이너). 같은 디자이너는 같은 이름으로 적어 주세요. 글자가 같아야 같은 사람으로 봐요. 혼자 하는 샵은 비워 두어도 돼요."
          />

          <div className="flex gap-4">
            <FormField
              label="정가(원)"
              id={idOf('listPrice')}
              error={errors.listPrice}
              className="flex-1"
            >
              <Input
                {...fieldProps('listPrice')}
                inputMode="numeric"
                placeholder="예: 33,500"
                value={form.listPrice}
                onChange={(event) => update('listPrice', formatPriceInput(event.target.value))}
              />
            </FormField>
            <FormField
              label="소요 시간"
              id={idOf('durationMinutes')}
              error={errors.durationMinutes}
              className="flex-1"
            >
              {/* 가입·정산 계좌의 고르기 칸과 같은 모양(오류면 빨간 테두리, #23 디자인 A8) */}
              <select
                {...fieldProps('durationMinutes')}
                value={form.durationMinutes}
                onChange={(event) => update('durationMinutes', Number(event.target.value))}
                className={NATIVE_SELECT_CLASS}
              >
                {MENU_DURATION_OPTIONS.map((minutes) => (
                  <option key={minutes} value={minutes}>
                    {formatDuration(minutes)}
                  </option>
                ))}
              </select>
            </FormField>
          </div>

          <FormField label="상세 설명 (선택)" id={idOf('description')} error={errors.description}>
            <Textarea
              {...fieldProps('description')}
              rows={3}
              placeholder="예: 샴푸·드라이 포함"
              maxLength={MENU_LIMITS.description}
              value={form.description}
              onChange={(event) => update('description', event.target.value)}
            />
          </FormField>

          {formError ? (
            <p role="alert" className="text-sm text-destructive">
              {formError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" size="lg" onClick={onClose} disabled={pending}>
              취소
            </Button>
            <Button type="submit" size="lg" disabled={pending}>
              {pending ? '저장 중…' : '저장'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * 이미 적은 이름 고르기(S-110 🟡): 입력칸 아래 이름 버튼. 누르면 그 이름으로 채운다(12/1 정민석 결정, 옵션 묶음 이름도 같은 모양).
 * 지금 칸의 값(앞뒤 공백 뺀 것)과 같은 이름은 눌린 모양으로 보인다. 이름이 없으면 안내 문구만 보인다
 */
function NameChoices({
  label,
  names,
  value,
  onPick,
  hint,
}: {
  label: string;
  names: readonly string[];
  value: string;
  onPick: (name: string) => void;
  hint: string;
}) {
  const current = value.trim();
  return (
    <div className="-mt-2 flex flex-col gap-2">
      {names.length > 0 ? (
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={label}>
          <span className="text-sm text-muted-foreground">{label}</span>
          {names.map((name) => (
            <Button
              key={name}
              type="button"
              size="sm"
              variant="outline"
              aria-pressed={current === name}
              className={cn(current === name && 'border-primary bg-primary/10')}
              onClick={() => onPick(name)}
            >
              {name}
            </Button>
          ))}
        </div>
      ) : null}
      <p className="text-sm text-muted-foreground">{hint}</p>
    </div>
  );
}
