'use client';

// 디자이너 목록·추가·수정·순서 바꾸기 (S-414). 저장 전에 화면에서 한 번 검사하고, 서버 함수가 다시 검사한다.
// 순서는 줄 왼쪽 손잡이를 끌어서 바꾸고, 놓으면 바로 저장한다(메뉴와 같은 공통 UI SortableList).
// 사진: 고르면 브라우저에서 줄여 미리 보여 주고(designer-photo-picker, 디자이너 본인의 내 프로필과 같이 쓴다),
// [저장]할 때 샵 사진 업로드 주소로 그 샵 폴더에 올린 뒤 경로를 저장한다.

import { useOptimistic, useState, useTransition } from 'react';
import { Plus } from 'lucide-react';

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
import { DesignerAvatar } from '@/features/designer-profile/designer-avatar';
import {
  DESIGNER_INTRO_MAX,
  DESIGNER_NAME_MAX,
  DESIGNER_TITLE_MAX,
  type ShopCategory,
} from '@/server/policy';
import { shopImageUrl } from '@/server/storage/browser';
import { createShopImageUploadUrl } from '@/server/storage/upload';

import { fieldA11y, FormField } from '../../../form-field';
import { RESULT_UNKNOWN_MESSAGE } from '../../../result-unknown';
import { PREVIEW_DIALOG_CLASS, PREVIEW_DIALOG_COLUMNS_CLASS } from '../customer-preview';
import type { MenuItem } from '../menu/menu-store';
import { reorderDesigners, saveDesigner, showDesigner } from './actions';
import { ADD_FLOW_TEXTS, canMakeOwnerProfile, ownerProfileInput } from './add-flow';
import { DesignerAddFlow } from './designer-add-flow';
import { DesignerHideDialog } from './designer-hide-dialog';
import {
  DesignerPhotoPicker,
  type PickedPhoto,
  uploadPickedPhoto,
  usePickedPhoto,
} from './designer-photo-picker';
import { DesignerPreviewPanel } from './designer-preview-panel';
import { HIDE_TEXTS, hiddenNotice, shownNotice } from './designer-hide-texts';
import type { DesignerItem } from './designer-store';
import {
  DESIGNER_ERRORS,
  DESIGNER_PHOTO_CONSENT,
  type DesignerField,
  type DesignerFieldErrors,
  type DesignerInput,
  designerLabel,
  type DesignerPhotoChange,
  type DesignerValues,
  validateDesigner,
} from './designers';
import { designerListDone, type LostListChange, type LostSave, savedDesigner } from './lost-result';

/**
 * 열 때마다 key를 새로 줘서 창 안 입력값이 이전 것을 이어받지 않게 한다.
 * ownerProfile: [원장님 프로필 만들기]로 연 창(원장님 이름·직급 '원장'을 채워 연다)
 */
type Editing = { key: number; designer: DesignerItem | null; ownerProfile?: boolean } | null;

/** 새 디자이너를 저장한 뒤 이어지는 더하기 흐름(S-414) */
type Adding = {
  designer: { id: string; name: string; title: string | null };
  ownerProfile: boolean;
} | null;

/** 답을 받지 못한 일. 목록을 바꾼 일은 끝난 것을 알았을 때 보여 줄 안내를 같이 둔다(순서는 안내가 없다) */
type Lost =
  | { kind: 'save'; save: LostSave }
  | { kind: 'list'; change: LostListChange; doneNotice: string | null };

export function DesignerManager({
  shopId,
  designers,
  linkedAccounts = {},
  category,
  menus,
  ownerName,
  canInvite,
}: {
  shopId: string;
  designers: DesignerItem[];
  /** 디자이너 id → 연결된 계정 이름. 숨기기 창에서 그 연결도 끝난다고 알린다 */
  linkedAccounts?: Record<string, string>;
  /** 더하기 흐름의 새 메뉴 만들기 창(서비스 종류 목록) */
  category: ShopCategory;
  /** 샵 메뉴(숨긴 메뉴 포함). 더하기 흐름의 서비스 고르기에 쓴다 */
  menus: MenuItem[];
  /** 원장님 계정 이름. [원장님 프로필 만들기]의 처음 이름. 매니저가 열면 null이고 그 버튼을 보이지 않는다(S-415) */
  ownerName: string | null;
  /** 계정 초대는 원장님만 한다 */
  canInvite: boolean;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [adding, setAdding] = useState<Adding>(null);
  const [message, setMessage] = useState<string | null>(null);
  // 숨기기·다시 보이게가 끝난 뒤 안내(오류가 아니다)
  const [notice, setNotice] = useState<string | null>(null);
  const [hiding, setHiding] = useState<DesignerItem | null>(null);
  const [lost, setLost] = useState<Lost | null>(null);
  const [pending, startTransition] = useTransition();
  const refresh = useRefresh();

  const visible = designers.filter((designer) => !designer.hidden);
  const hidden = designers.filter((designer) => designer.hidden);
  const showOwnerProfile =
    ownerName !== null &&
    canMakeOwnerProfile(
      menus,
      visible.map((designer) => designer.name),
      ownerName,
    );
  // 끌어 놓은 순서를 저장하는 동안 먼저 보여준다. 실패하면 원래 목록(visible)으로 저절로 돌아간다
  const [ordered, setOrdered] = useOptimistic(visible);

  // 답만 끊기고 서버에서는 끝난 일이면, 새로 읽은 목록을 보고 답을 받은 때처럼 이어 간다
  if (lost?.kind === 'save') {
    const saved = savedDesigner(lost.save, designers);
    if (saved) {
      setLost(null);
      if (lost.save.designerId === null) created(saved);
      else setEditing(null);
    }
  } else if (lost && designerListDone(lost.change, designers)) {
    setLost(null);
    setMessage(null);
    setNotice(lost.doneNotice);
    if (lost.change.kind === 'hide') setHiding(null);
  }

  /** 새 디자이너를 저장하면 그 디자이너의 서비스 고르기로 바로 이어진다 */
  function created({ id, name, title }: { id: string; name: string; title: string | null }) {
    setEditing(null);
    setAdding({ designer: { id, name, title }, ownerProfile: editing?.ownerProfile ?? false });
  }

  function start() {
    setMessage(null);
    setNotice(null);
    setLost(null);
  }

  function open(designer: DesignerItem | null, ownerProfile = false) {
    start();
    setEditing({ key: Date.now(), designer, ownerProfile });
  }

  function startHide(designer: DesignerItem) {
    start();
    setHiding(designer);
  }

  /** 숨긴 디자이너를 보이는 목록 맨 뒤로 되돌린다. 같은 이름이 보이는 목록에 있으면 서버가 막고 이유를 준다 */
  function show(designer: DesignerItem) {
    start();
    startTransition(async () => {
      try {
        const result = await showDesigner(shopId, designer.id);
        if (result.ok) setNotice(shownNotice(designer.name));
        else setMessage(result.error.message);
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
        setLost({
          kind: 'list',
          change: { kind: 'show', designerId: designer.id },
          doneNotice: shownNotice(designer.name),
        });
        await refresh();
      }
    });
  }

  /** 손잡이를 끌어 놓은 순서를 바로 보여주고 저장한다 */
  function reorder(designerIds: string[]) {
    const byId = new Map(visible.map((designer) => [designer.id, designer]));
    setMessage(null);
    setLost(null);
    startTransition(async () => {
      setOrdered(designerIds.flatMap((id) => byId.get(id) ?? []));
      try {
        const result = await reorderDesigners(shopId, designerIds);
        if (!result.ok) setMessage(result.error.message);
      } catch {
        setMessage(RESULT_UNKNOWN_MESSAGE);
        setLost({
          kind: 'list',
          change: { kind: 'order', designerIds },
          doneNotice: null,
        });
        await refresh();
      }
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h2 className="font-semibold">디자이너 {visible.length}명</h2>
          {visible.length > 1 ? (
            <p className="text-sm text-muted-foreground">
              줄 왼쪽 손잡이를 위아래로 끌어서 순서를 바꿔요. 손님 화면도 이 순서예요
            </p>
          ) : null}
        </div>
        <Button size="lg" onClick={() => open(null)}>
          <Plus aria-hidden />
          디자이너 추가
        </Button>
      </div>

      {message ? (
        <p role="alert" className="text-sm text-destructive">
          {message}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="text-sm font-medium text-primary">
          {notice}
        </p>
      ) : null}

      {visible.length === 0 ? (
        <Card>
          <EmptyState
            title="아직 등록한 디자이너가 없어요"
            description={
              ownerName === null
                ? '디자이너가 여럿이면 등록해 주세요.'
                : `디자이너가 여럿이면 등록해 주세요. ${ADD_FLOW_TEXTS.ownerProfileHint}`
            }
            action={
              ownerName === null ? (
                <Button onClick={() => open(null)}>디자이너 추가</Button>
              ) : (
                <div className="flex flex-wrap justify-center gap-2">
                  <Button onClick={() => open(null, true)}>
                    {ADD_FLOW_TEXTS.ownerProfileButton}
                  </Button>
                  <Button variant="outline" onClick={() => open(null)}>
                    디자이너 추가
                  </Button>
                </div>
              )
            }
          />
        </Card>
      ) : null}

      {/* 직원을 먼저 더한 원장님도 '정하지 않음' 메뉴가 남아 있으면 자기 프로필을 만들며 한 번에 붙일 수 있다(DESIGNER-17) */}
      {visible.length > 0 && showOwnerProfile ? (
        <Card className="flex-row items-center justify-between gap-4 px-4 py-3">
          <p className="text-sm text-muted-foreground">{ADD_FLOW_TEXTS.ownerProfileHint}</p>
          <Button variant="outline" onClick={() => open(null, true)} disabled={pending}>
            {ADD_FLOW_TEXTS.ownerProfileButton}
          </Button>
        </Card>
      ) : null}

      {visible.length > 0 ? (
        <Card className="gap-0 py-0">
          {/* 끄는 줄이 다른 줄 위로 지나가도 비쳐 보이지 않게 줄마다 카드 바탕색을 깐다 */}
          <SortableList
            items={ordered}
            getId={(designer) => designer.id}
            getName={(designer) => designer.name}
            onReorder={reorder}
            disabled={pending}
            className="gap-0 divide-y"
            renderItem={(designer, handle) => (
              <div className="flex items-center gap-3 bg-card px-4 py-3">
                {handle}
                <DesignerSummary designer={designer} />
                <Button
                  variant="ghost"
                  onClick={() => startHide(designer)}
                  disabled={pending}
                  aria-label={`${designer.name} ${HIDE_TEXTS.hide}`}
                >
                  {HIDE_TEXTS.hide}
                </Button>
                <Button variant="outline" onClick={() => open(designer)} disabled={pending}>
                  수정
                </Button>
              </div>
            )}
          />
        </Card>
      ) : null}

      {hidden.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h2 className="font-semibold text-muted-foreground">숨긴 디자이너 {hidden.length}명</h2>
          <p className="text-sm text-muted-foreground">
            지난 매물·예약에 이름이 남은 디자이너예요. 메뉴·매물을 올릴 때 고를 수 없고 손님
            화면에도 나오지 않아요.
          </p>
          <Card className="gap-0 py-0">
            <ul className="divide-y">
              {hidden.map((designer) => (
                <li key={designer.id} className="flex items-center gap-3 px-4 py-3">
                  <div className="flex min-w-0 flex-1 opacity-70">
                    <DesignerSummary designer={designer} />
                  </div>
                  <Button
                    variant="outline"
                    onClick={() => show(designer)}
                    disabled={pending}
                    aria-label={`${designer.name} ${HIDE_TEXTS.show}`}
                  >
                    {HIDE_TEXTS.show}
                  </Button>
                </li>
              ))}
            </ul>
          </Card>
        </section>
      ) : null}

      {hiding ? (
        <DesignerHideDialog
          key={`hide-${hiding.id}`}
          shopId={shopId}
          designer={{ id: hiding.id, name: hiding.name }}
          linkedAccountName={linkedAccounts[hiding.id] ?? null}
          onClose={() => {
            setHiding(null);
            setLost(null);
          }}
          onHidden={(counts) => {
            setNotice(hiddenNotice(hiding.name, counts));
            setHiding(null);
            setLost(null);
          }}
          onReplyLost={(counts) =>
            setLost({
              kind: 'list',
              change: { kind: 'hide', designerId: hiding.id },
              doneNotice: counts ? hiddenNotice(hiding.name, counts) : null,
            })
          }
        />
      ) : null}

      {editing ? (
        <DesignerDialog
          key={`edit-${editing.key}`}
          shopId={shopId}
          designer={editing.designer}
          initial={
            editing.ownerProfile && ownerName !== null ? ownerProfileInput(ownerName) : undefined
          }
          onClose={() => {
            setEditing(null);
            setLost(null);
          }}
          onCreated={(designer) => {
            setLost(null);
            created(designer);
          }}
          onReplyLost={(values, photo) =>
            setLost({
              kind: 'save',
              save: {
                designerId: editing.designer?.id ?? null,
                values,
                photo,
                knownIds: designers.map((designer) => designer.id),
              },
            })
          }
        />
      ) : null}
      {adding ? (
        <DesignerAddFlow
          key={`add-${adding.designer.id}`}
          shopId={shopId}
          category={category}
          designer={adding.designer}
          ownerProfile={adding.ownerProfile}
          menus={menus}
          designers={visible.map((designer) => ({
            id: designer.id,
            name: designer.name,
            title: designer.title,
          }))}
          canInvite={canInvite}
          onClose={() => setAdding(null)}
        />
      ) : null}
    </div>
  );
}

function DesignerSummary({ designer }: { designer: DesignerItem }) {
  return (
    <div className="flex min-w-0 flex-1 items-center gap-3">
      <DesignerAvatar
        photoUrl={designer.photoPath ? shopImageUrl(designer.photoPath) : null}
        sizes="48px"
        className="size-12"
      />
      <div className="flex min-w-0 flex-col gap-1">
        <span className="truncate font-semibold">{designerLabel(designer)}</span>
        {designer.intro ? (
          <span className="truncate text-sm text-muted-foreground">{designer.intro}</span>
        ) : null}
      </div>
    </div>
  );
}

/** 새로 고른 사진. 줄인 사진과 미리 보기 주소 */
/** 디자이너 추가·수정 창 */
function DesignerDialog({
  shopId,
  designer,
  initial,
  onClose,
  onCreated,
  onReplyLost,
}: {
  shopId: string;
  designer: DesignerItem | null;
  /** 새 디자이너 창의 처음 값([원장님 프로필 만들기]) */
  initial?: DesignerInput;
  onClose: () => void;
  /** 새 디자이너를 저장했을 때(더하기 흐름으로 이어진다). 고칠 때는 onClose */
  onCreated: (designer: { id: string; name: string; title: string | null }) => void;
  /** 저장했는데 답을 받지 못했을 때. 새로 읽은 목록에서 이미 저장됐으면 부른 쪽이 다음으로 넘어간다 */
  onReplyLost: (values: DesignerValues, photo: DesignerPhotoChange) => void;
}) {
  const refresh = useRefresh();
  const [form, setForm] = useState<DesignerInput>({
    name: designer?.name ?? initial?.name ?? '',
    title: designer?.title ?? initial?.title ?? '',
    intro: designer?.intro ?? initial?.intro ?? '',
  });
  const [errors, setErrors] = useState<DesignerFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  // 사진: 새로 고른 사진(picked), 지금 사진을 뺌(removed). 둘 다 아니면 그대로
  const [picked, setPicked] = usePickedPhoto();
  const [removed, setRemoved] = useState(false);
  const [consent, setConsent] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const currentPhoto = designer?.photoPath && !removed ? shopImageUrl(designer.photoPath) : null;

  function update(field: DesignerField, value: string) {
    setForm((prev) => ({ ...prev, [field]: value }));
  }

  /** 새 사진을 그 샵 폴더에 올리고 경로를 돌려준다. 실패하면 보여 줄 문구 */
  function upload(photo: PickedPhoto) {
    return uploadPickedPhoto(photo, (file) => createShopImageUploadUrl({ shopId, ...file }));
  }

  /**
   * 화면에서 먼저 검사하고(새 사진이면 동의 확인까지) 사진을 올린 뒤 저장한다. 성공하면 창을 닫는다.
   * 목록은 서버 함수가 화면을 새로 그려(refresh) 바뀐 디자이너가 보인다
   */
  function save() {
    const checked = validateDesigner(form);
    setErrors(checked.ok ? {} : checked.fieldErrors);
    setPhotoError(picked && !consent ? DESIGNER_ERRORS.PHOTO_CONSENT : null);
    if (!checked.ok || (picked && !consent)) return;
    setFormError(null);
    startTransition(async () => {
      let photo: DesignerPhotoChange = { kind: removed ? 'remove' : 'keep' };
      let sent = false;
      try {
        if (picked) {
          const uploaded = await upload(picked);
          if ('error' in uploaded) {
            setPhotoError(uploaded.error);
            return;
          }
          photo = { kind: 'set', path: uploaded.path, consent };
        }
        sent = true;
        const result = await saveDesigner(shopId, designer?.id ?? null, form, photo);
        if (result.ok) {
          if (designer) onClose();
          else {
            onCreated({
              id: result.designerId,
              name: checked.data.name,
              title: checked.data.title,
            });
          }
          return;
        }
        // 칸 오류(이름 겹침 등)는 그 칸 아래에만 보여 준다. 같은 문구를 창 아래에 또 보여 주지 않는다
        setErrors(result.error.fieldErrors ?? {});
        if (result.error.code === 'PHOTO_CONSENT') setPhotoError(result.error.message);
        else if (!result.error.fieldErrors) setFormError(result.error.message);
      } catch {
        setFormError(RESULT_UNKNOWN_MESSAGE);
        // 사진을 올리다 끊겼으면 아직 저장을 부르지 않아서 목록을 볼 것이 없다
        if (sent) onReplyLost(checked.data, photo);
        await refresh();
      }
    });
  }

  // 칸 id 앞에 designer-를 붙여 다른 설정 화면 칸(name 등)과 겹치지 않게 한다(숨은 채 남은 화면이 있을 수 있다, Activity)
  const idOf = (field: DesignerField) => `designer-${field}`;
  const fieldProps = (field: DesignerField) => fieldA11y(idOf(field), errors[field]);

  return (
    <Dialog open onOpenChange={(isOpen) => !isOpen && !pending && onClose()}>
      <DialogContent className={PREVIEW_DIALOG_CLASS}>
        <DialogHeader>
          <DialogTitle>{designer ? '디자이너 수정' : '디자이너 추가'}</DialogTitle>
          <DialogDescription>
            사진·직급·소개는 손님에게 보이는 디자이너 프로필에 나와요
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
            <div className="flex gap-4">
              <FormField label="이름" id={idOf('name')} error={errors.name} className="flex-1">
                <Input
                  {...fieldProps('name')}
                  placeholder="예: 민지"
                  maxLength={DESIGNER_NAME_MAX}
                  value={form.name}
                  onChange={(event) => update('name', event.target.value)}
                />
              </FormField>
              <FormField
                label="직급 (선택)"
                id={idOf('title')}
                error={errors.title}
                className="w-40"
              >
                <Input
                  {...fieldProps('title')}
                  placeholder="예: 실장"
                  maxLength={DESIGNER_TITLE_MAX}
                  value={form.title}
                  onChange={(event) => update('title', event.target.value)}
                />
              </FormField>
            </div>
            <FormField label="소개 (선택)" id={idOf('intro')} error={errors.intro}>
              <Textarea
                {...fieldProps('intro')}
                rows={3}
                placeholder="예: 펌·염색 10년, 손상모 케어를 잘해요"
                maxLength={DESIGNER_INTRO_MAX}
                value={form.intro}
                onChange={(event) => update('intro', event.target.value)}
              />
            </FormField>

            <fieldset className="flex flex-col gap-2">
              <legend className="text-sm font-medium">사진 (선택)</legend>
              <DesignerPhotoPicker
                currentSrc={currentPhoto}
                currentAlt="지금 사진"
                picked={picked}
                error={photoError}
                disabled={pending}
                onPick={(photo) => {
                  setPicked(photo);
                  setConsent(false);
                }}
                onClear={() => {
                  setPicked(null);
                  setConsent(false);
                  setPhotoError(null);
                  setRemoved(Boolean(designer?.photoPath));
                }}
                onError={setPhotoError}
              >
                {picked ? (
                  <label className="flex items-start gap-3 rounded-xl border p-4 text-sm">
                    <input
                      type="checkbox"
                      className="mt-0.5 size-5 shrink-0 accent-primary"
                      checked={consent}
                      onChange={(event) => {
                        setConsent(event.target.checked);
                        if (event.target.checked) setPhotoError(null);
                      }}
                    />
                    <span className="flex flex-col gap-1">
                      <span className="font-medium">{DESIGNER_PHOTO_CONSENT}</span>
                      <span className="text-muted-foreground">
                        손님 화면의 디자이너 프로필에 보여요.
                      </span>
                    </span>
                  </label>
                ) : null}
              </DesignerPhotoPicker>
            </fieldset>

            {formError ? (
              <p role="alert" className="text-sm text-destructive">
                {formError}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                size="lg"
                onClick={onClose}
                disabled={pending}
              >
                취소
              </Button>
              <Button type="submit" size="lg" disabled={pending}>
                {pending ? '저장 중…' : '저장'}
              </Button>
            </div>
          </form>
          <DesignerPreviewPanel
            {...form}
            photoUrl={picked?.previewUrl ?? currentPhoto}
            className="md:sticky md:top-0"
          />
        </div>
      </DialogContent>
    </Dialog>
  );
}
