'use client';

// 메뉴 목록·추가·수정·숨김·순서 바꾸기 (O3, S-106). 저장 전에 화면에서 한 번 검사하고, 서버 함수가 다시 검사한다.
// 순서는 줄 왼쪽 손잡이를 끌어서 바꾼다(#358 2번, 공통 UI SortableList). 놓으면 바로 저장한다.

import { useOptimistic, useState, useTransition } from 'react';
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
import { useRefresh } from '@/components/ui/use-refresh';
import { formatDuration, formatWon } from '@/lib/format';
import { serviceTypeLabel, serviceTypesOf, type ShopCategory } from '@/server/policy';

import { fieldA11y, FieldError, FormField, NATIVE_SELECT_CLASS } from '../../../form-field';
import { ChoiceChips } from '../../choice-chips';
import { EDITED_BY_OTHER } from '../../edited-by-other';
import { PREVIEW_DIALOG_CLASS, PREVIEW_DIALOG_COLUMNS_CLASS } from '../customer-preview';
import { reorderMenus, saveMenu, setMenuHidden } from './actions';
import {
  formatPriceInput,
  MENU_DEFAULT_DURATION_MINUTES,
  MENU_DURATION_OPTIONS,
  MENU_LIMITS,
  MENU_RESULT_UNKNOWN,
  type MenuField,
  type MenuFieldErrors,
  type MenuInput,
  NO_DESIGNER,
  renameMenu,
  typeFollowsName,
  validateMenu,
} from './menu';
import { type DesignerOption, DesignerPicker } from './designer-picker';
import { ExtraOptionsField } from './extra-options-field';
import { type OpenedMenu, openedMenu } from './menu-edit';
import { optionInputsFrom } from './menu-options';
import { MenuPhotoDialog } from './menu-photo-dialog';
import { MenuPreviewPanel } from './menu-preview-panel';
import type { MenuItem } from './menu-store';

/**
 * 열 때마다 key를 새로 줘서 창 안 입력값이 이전 것을 이어받지 않게 한다.
 * menu는 고치는 메뉴([메뉴 추가]면 null). 디자이너 목록은 여기 담아 두지 않고 그릴 때 정한다. 창을 연 채 설정 > 디자이너에서
 * 디자이너를 더하고 돌아오면(앞 화면의 창과 적던 값이 남아 있다) 바로 고를 수 있게 하려는 것이다
 */
type Editing = {
  key: number;
  menu: MenuItem | null;
  input: MenuInput;
} | null;

export function MenuManager({
  shopId,
  category,
  menus,
  designers,
  photoReadable = false,
}: {
  shopId: string;
  category: ShopCategory;
  menus: MenuItem[];
  /** 샵의 보이는 디자이너(S-414). 메뉴마다 이 중에서 고른다. 없으면 1인 샵(고르는 칸이 없다) */
  designers: readonly DesignerOption[];
  /** 사진으로 메뉴 등록(S-109)을 쓸 수 있으면 true. 읽기 함수가 없으면 버튼을 숨긴다 */
  photoReadable?: boolean;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [photoOpen, setPhotoOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const visible = menus.filter((menu) => !menu.hidden);
  const hidden = menus.filter((menu) => menu.hidden);
  // 디자이너를 고른 메뉴와 '정하지 않음' 메뉴가 섞였으면 안내한다(S-110 🟡): '정하지 않음'은 누가 할지 몰라 모든 디자이너와 묶인다
  const someUnassigned =
    visible.some((menu) => menu.designerId) && visible.some((menu) => !menu.designerId);
  // 끌어 놓은 순서를 저장하는 동안 먼저 보여준다. 저장이 끝나면 서버가 새로 그린 목록으로,
  // 실패하면 원래 목록(visible)으로 저절로 돌아간다
  const [ordered, setOrdered] = useOptimistic(visible);

  /** [메뉴 추가]: 기본 소요 시간(60분)으로 빈 창을 연다. 서비스 종류는 이름을 적으면 정해진다 */
  function openNew() {
    setMessage(null);
    setEditing({
      key: Date.now(),
      menu: null,
      input: {
        serviceType: '',
        name: '',
        listPrice: '',
        durationMinutes: MENU_DEFAULT_DURATION_MINUTES,
        description: '',
        designer: NO_DESIGNER,
        extraOptions: [],
      },
    });
  }

  /** [수정]: 저장된 값으로 창을 연다. 정가는 입력 칸 모양(천 단위 쉼표)으로 바꿔 넣는다 */
  function openEdit(menu: MenuItem) {
    setMessage(null);
    setEditing({
      key: Date.now(),
      menu,
      input: {
        serviceType: menu.serviceType,
        name: menu.name,
        listPrice: menu.listPrice.toLocaleString('ko-KR'),
        durationMinutes: menu.durationMinutes,
        description: menu.description ?? '',
        designer: menu.designerId ? { kind: 'pick', id: menu.designerId } : NO_DESIGNER,
        extraOptions: optionInputsFrom(menu.extraOptions),
      },
    });
  }

  /** 숨기기·다시 보이기. 실패하면 문구를 보여준다 */
  function run(action: () => Promise<{ ok: boolean; error?: { message: string } }>) {
    setMessage(null);
    startTransition(async () => {
      try {
        const result = await action();
        if (!result.ok) setMessage(result.error?.message ?? '잠시 후 다시 시도해 주세요');
      } catch {
        // 숨기기·다시 보이기·순서는 이미 저장됐어도 다시 누르면 같은 결과라 다시 누르게 한다
        setMessage(MENU_RESULT_UNKNOWN.retry);
      }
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

      {someUnassigned ? (
        <p className="rounded-md bg-muted px-4 py-3 text-sm text-muted-foreground">
          디자이너를 정하지 않은 메뉴는 같은 시간의 모든 매물과 묶여요. 디자이너가 여럿이면 메뉴마다
          디자이너를 골라 주세요.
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
                <li key={menu.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex min-w-0 flex-1 opacity-70">
                    <MenuSummary menu={menu} />
                  </div>
                  {/* 숨긴 디자이너의 메뉴는 디자이너를 바꿔야 다시 보이게 할 수 있다(MENU-13) */}
                  <Button variant="outline" onClick={() => openEdit(menu)} disabled={pending}>
                    수정
                  </Button>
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
          menuId={editing.menu?.id ?? null}
          initial={editing.input}
          opened={editing.menu ? openedMenu(editing.menu) : undefined}
          designers={editing.menu ? withCurrentDesigner(designers, editing.menu) : designers}
          onClose={() => setEditing(null)}
        />
      ) : null}

      {photoOpen ? (
        <MenuPhotoDialog
          shopId={shopId}
          category={category}
          existing={visible}
          designers={designers}
          onClose={() => setPhotoOpen(false)}
        />
      ) : null}
    </div>
  );
}

/**
 * 고치는 메뉴의 디자이너가 보이는 목록에 없으면(그사이 디자이너를 숨김) 그 디자이너를 목록 끝에 '숨긴 디자이너'로 넣는다.
 * 그 메뉴에서는 그대로 둘 수 있고(DESIGNER-13), 다른 메뉴에서는 고를 수 없다
 */
function withCurrentDesigner(
  designers: readonly DesignerOption[],
  menu: MenuItem,
): readonly DesignerOption[] {
  const { designerId, designerName } = menu;
  if (!designerId || !designerName || designers.some((designer) => designer.id === designerId))
    return designers;
  return [...designers, { id: designerId, name: designerName, title: null, hidden: true }];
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
        {menu.extraOptions.length > 0 ? ` · 옵션 ${menu.extraOptions.length}개` : ''}
        {menu.description ? ` · ${menu.description}` : ''}
      </span>
    </div>
  );
}

/** 메뉴 추가·수정 창 */
export function MenuDialog({
  shopId,
  category,
  menuId,
  initial,
  opened,
  designers,
  onClose,
}: {
  shopId: string;
  category: ShopCategory;
  menuId: string | null;
  initial: MenuInput;
  /** 고칠 때 창을 연 때의 값. 그사이 다른 사람이 고쳤는지 서버가 본다(SLOT-19) */
  opened?: OpenedMenu;
  /** 고를 수 있는 디자이너(S-414). 없으면 1인 샵 */
  designers: readonly DesignerOption[];
  onClose: () => void;
}) {
  const [form, setForm] = useState(initial);
  // 종류가 이름을 따라가는지. 원장님이 [바꾸기]로 고르면 그 뒤에 이름을 고쳐도 고른 종류를 그대로 둔다(S-414)
  const [followsName, setFollowsName] = useState(() => typeFollowsName(category, initial));
  const [choosingType, setChoosingType] = useState(false);
  const [errors, setErrors] = useState<MenuFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  // 다른 사람이 먼저 바꿔서 막힌 채인지. [취소] 자리에 [새로 보기]를 두고, 창을 닫으면 목록을 새로 읽는다
  const [stale, setStale] = useState(false);
  const [pending, startTransition] = useTransition();
  const refresh = useRefresh();

  function close() {
    onClose();
    if (stale) void refresh();
  }

  /** 칸 하나를 바꾼다. 칸 오류는 여기서 지우지 않고, 다시 [저장]할 때 새로 검사해서 바꾼다 */
  function update<K extends keyof MenuInput>(key: K, value: MenuInput[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  /** 이름을 고친다. 종류가 이름을 따라가는 동안은 종류도 다시 정한다 */
  function rename(name: string) {
    setForm((prev) => renameMenu(category, prev, name, followsName));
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
      try {
        const result = await saveMenu(shopId, menuId, form, opened);
        if (result.ok) {
          onClose();
          return;
        }
        setErrors(result.error.fieldErrors ?? {});
        setFormError(result.error.message);
        if (result.error.code === EDITED_BY_OTHER.code) setStale(true);
      } catch {
        setFormError(menuId ? MENU_RESULT_UNKNOWN.retry : MENU_RESULT_UNKNOWN.add);
      }
    });
  }

  // 칸 id 앞에 menu-를 붙여 샵 정보 칸(name, description)과 겹치지 않게 한다.
  // 앞서 연 화면이 숨은 채 남아 있을 수 있어서(Activity) id가 겹치면 라벨·오류가 엉뚱한 칸에 이어진다
  const idOf = (field: MenuField) => `menu-${field}`;
  const fieldProps = (field: MenuField) => fieldA11y(idOf(field), errors[field]);
  const showTypes = form.name.trim() !== '' && (choosingType || errors.serviceType !== undefined);

  return (
    <Dialog open onOpenChange={(open) => !open && !pending && close()}>
      <DialogContent className={PREVIEW_DIALOG_CLASS}>
        <DialogHeader>
          <DialogTitle>{menuId ? '메뉴 수정' : '메뉴 추가'}</DialogTitle>
          <DialogDescription>
            {menuId ? '고쳐도 이미 올린 매물은 그대로예요' : '매물을 올릴 때 이 메뉴를 고르면 돼요'}
          </DialogDescription>
        </DialogHeader>
        <div className={PREVIEW_DIALOG_COLUMNS_CLASS}>
          <form
            className="flex min-w-0 flex-col gap-4"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              save();
            }}
          >
            <div className="flex flex-col gap-2">
              <FormField label="서비스 이름" id={idOf('name')} error={errors.name}>
                <Input
                  {...fieldProps('name')}
                  placeholder="예: 디자인 커트"
                  maxLength={MENU_LIMITS.name}
                  value={form.name}
                  onChange={(event) => rename(event.target.value)}
                />
              </FormField>
              {/* 종류는 이름으로 저절로 정하고, 틀릴 때만 [바꾸기]로 고른다. 이름이 비어 있으면 보여 주지 않는다 */}
              {form.name.trim() ? (
                <div className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
                  <span>
                    종류:{' '}
                    <span className="font-medium text-foreground">
                      {serviceTypeLabel(form.serviceType)}
                    </span>
                  </span>
                  <Button
                    type="button"
                    variant="link"
                    className="h-auto p-0"
                    aria-expanded={showTypes}
                    aria-label="서비스 종류 바꾸기"
                    onClick={() => setChoosingType((open) => !open)}
                  >
                    바꾸기
                  </Button>
                </div>
              ) : null}
              {showTypes ? (
                <ChoiceChips
                  legend="서비스 종류"
                  name="serviceType"
                  options={serviceTypesOf(category)}
                  value={form.serviceType}
                  onChange={(key) => {
                    setFollowsName(false);
                    update('serviceType', key);
                  }}
                  errorId={idOf('serviceType')}
                  error={errors.serviceType}
                />
              ) : null}
            </div>

            <div className="flex flex-col gap-2">
              <DesignerPicker
                id={idOf('designer')}
                label="디자이너"
                designers={designers}
                value={form.designer ?? NO_DESIGNER}
                onChange={(designer) => update('designer', designer)}
                error={errors.designer}
              />
              <FieldError id={idOf('designer')} error={errors.designer} />
            </div>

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

            <ExtraOptionsField
              rows={form.extraOptions ?? []}
              rowErrors={errors.optionRows}
              error={errors.extraOptions}
              onChange={(rows) => update('extraOptions', rows)}
            />

            {formError ? (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" size="lg" onClick={close} disabled={pending}>
                {stale ? '새로 보기' : '취소'}
              </Button>
              <Button type="submit" size="lg" disabled={pending}>
                {pending ? '저장 중…' : '저장'}
              </Button>
            </div>
          </form>
          <MenuPreviewPanel input={form} designers={designers} className="md:sticky md:top-0" />
        </div>
      </DialogContent>
    </Dialog>
  );
}
