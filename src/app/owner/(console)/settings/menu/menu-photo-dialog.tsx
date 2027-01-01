'use client';

// 사진으로 메뉴 등록 창 (S-109). 사진 고르기 → 한 장씩 읽기(readMenuPhoto) → 초안 표에서 고르고 고치기 → 한꺼번에 저장(saveMenus).
// 읽은 결과는 [N개 저장]을 누르기 전에는 메뉴에 들어가지 않는다(명세). 사진은 브라우저에서 줄여 한 장씩 보내고, 서버는 저장하지 않는다.
// 디자이너는 사진에서 읽지 않고 '정하지 않음'으로 시작해 줄마다 고른다. 표 위 '디자이너 모두 바꾸기'로 한꺼번에 바꿀 수 있다(S-414).
// 보이는 디자이너가 없는 샵(1인 샵)은 디자이너 칸을 그리지 않는다(DESIGNER-07).
// PC 기준(10/25 결정). 폰 배치는 사이클 5단계에서 다듬는다.

import { Fragment, useEffect, useRef, useState, useTransition } from 'react';
import { ImagePlus, Plus, X } from 'lucide-react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { formatDuration } from '@/lib/format';
import { cn } from '@/lib/utils';
import { serviceTypesOf, type ShopCategory, UPLOAD_ALLOWED_TYPES } from '@/server/policy';

import { focusFirstError } from '../../../focus-first-error';
import { fieldA11y, FieldError, NATIVE_SELECT_CLASS } from '../../../form-field';
import { isAllowedImageType, resizeImage } from '../images/resize-image';
import { readMenuPhoto, saveMenus } from './actions';
import { type DesignerOption, designerOptionLabel, DesignerPicker } from './designer-picker';
import {
  formatPriceInput,
  MENU_DURATION_OPTIONS,
  MENU_LIMITS,
  MENU_RESULT_UNKNOWN,
  type MenuDesignerChoice,
  type MenuField,
  type MenuFieldErrors,
  NO_DESIGNER,
} from './menu';
import { ExtraOptionsField } from './extra-options-field';
import { emptyOptionInput } from './menu-options';
import {
  changeDraftRow,
  closesFromOutside,
  draftCheckText,
  DRAFT_NO_DURATION,
  type MenuDraftInput,
  MENU_PHOTO_LIMITS,
  type MenuDraftRow,
  type MenuRowErrors,
  type ReadMenuItem,
  toMenuDraft,
  validateMenus,
} from './menu-photo';

const ACCEPT = UPLOAD_ALLOWED_TYPES.join(',');

type Stage =
  { kind: 'pick' } | { kind: 'reading'; current: number; total: number } | { kind: 'review' };

/** 보낼 사진을 만든다: 줄이고, 너무 크면 한 번 더 줄인다. 보낼 수 없으면 문구 */
async function preparePhoto(file: File): Promise<Blob | string> {
  if (!isAllowedImageType(file.type)) return 'JPG·PNG·WEBP 사진만 올릴 수 있어요';
  let blob = await resizeImage(file);
  if (blob && blob.size > MENU_PHOTO_LIMITS.maxBytes) {
    blob = await resizeImage(file, MENU_PHOTO_LIMITS.smallerLongSide);
  }
  if (!blob) return '사진을 열 수 없어요. 다른 사진을 골라 주세요';
  if (blob.size > MENU_PHOTO_LIMITS.maxBytes) return '사진이 너무 커요. 다른 사진을 골라 주세요';
  return blob;
}

export function MenuPhotoDialog({
  shopId,
  category,
  existing,
  designers,
  onClose,
}: {
  shopId: string;
  category: ShopCategory;
  /** 지금 보이는 메뉴. 이름·가격이 같은 줄은 "이미 있는 메뉴"로 빼 둔다 */
  existing: readonly { name: string; listPrice: number }[];
  /** 샵의 보이는 디자이너(S-414). 없으면 디자이너 칸을 그리지 않는다 */
  designers: readonly DesignerOption[];
  onClose: () => void;
}) {
  const [stage, setStage] = useState<Stage>({ kind: 'pick' });
  const [files, setFiles] = useState<File[]>([]);
  const [rows, setRows] = useState<MenuDraftRow[]>([]);
  const [rowErrors, setRowErrors] = useState<Record<string, MenuFieldErrors>>({});
  const [notices, setNotices] = useState<string[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  const draftTable = useRef<HTMLDivElement>(null);
  // 저장이 막히면 처음 틀린 칸으로 옮긴다. 메뉴가 많으면 빨간 칸이 표에서 가려져 보이지 않는다(MENU-16).
  // 저장하는 동안은 칸이 잠겨 초점을 둘 수 없어서, 서버가 막은 때는 끝난 뒤에 옮긴다
  useEffect(() => {
    if (!saving) focusFirstError(draftTable.current);
  }, [rowErrors, saving]);
  // 읽는 동안 창을 닫으면 남은 사진을 읽지 않는다
  const closed = useRef(false);

  const busy = stage.kind === 'reading' || saving;
  const included = rows.filter((row) => row.include);

  function close() {
    if (busy) return;
    closed.current = true;
    onClose();
  }

  /** 바깥 누르기·Esc로 닫으면 안 되는 단계면 막는다. X와 [취소]는 그대로 닫는다 */
  function keepOpen(event: Event) {
    if (!closesFromOutside(stage.kind)) event.preventDefault();
  }

  /** 고른 사진을 더한다. 한도를 넘는 사진은 빼고 알린다 */
  function addFiles(list: FileList | null) {
    if (!list) return;
    const next = [...files, ...Array.from(list)];
    setFormError(
      next.length > MENU_PHOTO_LIMITS.photos
        ? `사진은 한 번에 ${MENU_PHOTO_LIMITS.photos}장까지라 앞의 ${MENU_PHOTO_LIMITS.photos}장만 골랐어요`
        : null,
    );
    setFiles(next.slice(0, MENU_PHOTO_LIMITS.photos));
  }

  /**
   * 고른 사진을 한 장씩 읽는다. 한 장이 실패해도 나머지는 읽고, 실패한 사진은 초안 위에 알린다.
   * 하나도 읽지 못하면 사진 고르기로 돌아간다
   */
  async function readAll() {
    setFormError(null);
    const items: ReadMenuItem[] = [];
    const problems: string[] = [];
    for (const [index, file] of files.entries()) {
      setStage({ kind: 'reading', current: index + 1, total: files.length });
      const label = files.length > 1 ? `${index + 1}번째 사진` : '사진';
      const photo = await preparePhoto(file);
      if (typeof photo === 'string') {
        problems.push(`${label}: ${photo}`);
        continue;
      }
      const form = new FormData();
      form.set('photo', photo, 'menu.jpg');
      try {
        const result = await readMenuPhoto(shopId, form);
        if (result.ok) items.push(...result.data);
        else problems.push(`${label}: ${result.error.message}`);
      } catch {
        problems.push(`${label}: 잠시 후 다시 시도해 주세요`);
      }
      if (closed.current) return;
    }

    const draft = toMenuDraft(category, items, existing);
    if (draft.rows.length === 0) {
      setStage({ kind: 'pick' });
      setFormError(
        problems.length > 0
          ? problems.join('\n')
          : '사진에서 메뉴를 찾지 못했어요. 메뉴 이름과 가격이 잘 보이는 사진을 골라 주세요',
      );
      return;
    }
    if (draft.dropped > 0) {
      problems.push(
        `메뉴가 많아 ${MENU_PHOTO_LIMITS.rows}개까지만 담았어요. 저장한 뒤 나머지 사진을 다시 올려 주세요`,
      );
    }
    setRows(draft.rows);
    setRowErrors({});
    setNotices(problems);
    setStage({ kind: 'review' });
  }

  function updateRow(key: string, patch: Partial<MenuDraftInput>) {
    setRows((prev) =>
      prev.map((row) => (row.key === key ? changeDraftRow(category, row, patch) : row)),
    );
  }

  /** 표 위 '디자이너 모두 바꾸기': 모든 줄의 디자이너를 한꺼번에 바꾼다 */
  function setAllDesigners(designer: MenuDesignerChoice) {
    setRows((prev) => prev.map((row) => ({ ...row, input: { ...row.input, designer } })));
  }

  function setInclude(key: string, include: boolean) {
    setRows((prev) => prev.map((row) => (row.key === key ? { ...row, include } : row)));
  }

  /** 담은 줄 순서대로 온 줄별 오류를 줄 key에 붙인다 */
  function showErrors(targets: MenuDraftRow[], errors: MenuRowErrors) {
    setRowErrors(
      Object.fromEntries(
        targets.flatMap((row, index) => (errors[index] ? [[row.key, errors[index]]] : [])),
      ),
    );
  }

  /** 담은 줄을 화면에서 먼저 검사하고 한꺼번에 저장한다. 성공하면 창을 닫는다(목록은 서버 함수가 새로 그린다) */
  function save() {
    const inputs = included.map((row) => row.input);
    const checked = validateMenus(category, inputs);
    if (!checked.ok) {
      showErrors(included, checked.rowErrors);
      setFormError(checked.message);
      return;
    }
    setRowErrors({});
    setFormError(null);
    startSaving(async () => {
      try {
        const result = await saveMenus(shopId, inputs);
        if (result.ok) {
          closed.current = true;
          onClose();
          return;
        }
        showErrors(included, result.error.rowErrors ?? []);
        setFormError(result.error.message);
      } catch {
        setFormError(MENU_RESULT_UNKNOWN.add);
      }
    });
  }

  function backToPick() {
    setStage({ kind: 'pick' });
    setRows([]);
    setRowErrors({});
    setNotices([]);
    setFormError(null);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && close()}>
      <DialogContent
        className={cn(stage.kind === 'review' && 'max-w-6xl')}
        onInteractOutside={keepOpen}
        onEscapeKeyDown={keepOpen}
      >
        <DialogHeader>
          <DialogTitle>
            {stage.kind === 'review' ? '읽은 메뉴 확인' : '사진으로 메뉴 등록'}
          </DialogTitle>
          <DialogDescription>
            {stage.kind === 'review'
              ? '담을 메뉴를 고르고 칸을 고친 뒤 저장해 주세요. 저장하기 전에는 메뉴에 들어가지 않아요'
              : '메뉴판 사진이나 네이버 가격표 캡처에서 서비스 이름과 가격을 읽어 초안을 만들어요'}
          </DialogDescription>
        </DialogHeader>

        {stage.kind === 'pick' ? (
          <div className="flex flex-col gap-4">
            <ul className="list-disc pl-5 text-muted-foreground">
              <li>메뉴판 글자가 잘 보이게 반듯하게 찍어 주세요</li>
              <li>긴 가격표 캡처는 화면 한 장씩 나눠 올려 주세요</li>
              <li>사진은 메뉴를 읽는 데만 쓰고 저장하지 않아요</li>
            </ul>

            {/* 파일 고르기 칸은 숨기고 버튼으로 연다. 같은 파일을 다시 골라도 열리게 고른 뒤 값을 비운다 */}
            <input
              ref={fileInput}
              type="file"
              accept={ACCEPT}
              multiple
              className="hidden"
              onChange={(event) => {
                addFiles(event.target.files);
                event.target.value = '';
              }}
            />
            <div className="flex items-center justify-between gap-4">
              <span className="font-semibold">
                고른 사진 {files.length}/{MENU_PHOTO_LIMITS.photos}장
              </span>
              <Button
                variant="outline"
                onClick={() => fileInput.current?.click()}
                disabled={files.length >= MENU_PHOTO_LIMITS.photos}
              >
                <ImagePlus aria-hidden />
                사진 고르기
              </Button>
            </div>
            {files.length > 0 ? (
              <ul className="flex flex-col divide-y rounded-lg border">
                {files.map((file, index) => (
                  <li key={`${index}-${file.name}`} className="flex items-center gap-3 px-3 py-2">
                    <span className="min-w-0 flex-1 truncate">
                      {index + 1}. {file.name}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      onClick={() => {
                        setFormError(null);
                        setFiles((prev) => prev.filter((_, at) => at !== index));
                      }}
                    >
                      <X aria-hidden />
                      <span className="sr-only">{index + 1}번째 사진 빼기</span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}

            {formError ? (
              <p role="alert" className="whitespace-pre-line text-destructive">
                {formError}
              </p>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button variant="outline" size="lg" onClick={close}>
                취소
              </Button>
              <Button size="lg" onClick={readAll} disabled={files.length === 0}>
                메뉴 읽기
              </Button>
            </div>
          </div>
        ) : null}

        {stage.kind === 'reading' ? (
          <div className="flex flex-col items-center gap-2 py-10 text-center" aria-live="polite">
            <p className="font-semibold">
              메뉴판을 읽고 있어요
              {stage.total > 1 ? ` (${stage.current}/${stage.total}장)` : ''}
            </p>
            <p className="text-muted-foreground">
              사진 한 장에 몇 초 걸려요. 창을 닫지 말고 기다려 주세요
            </p>
          </div>
        ) : null}

        {stage.kind === 'review' ? (
          <div className="flex min-h-0 flex-col gap-4">
            {notices.length > 0 ? (
              <ul className="flex flex-col gap-1 rounded-lg bg-warning/25 px-3 py-2 text-warning-foreground">
                {notices.map((notice) => (
                  <li key={notice}>{notice}</li>
                ))}
              </ul>
            ) : null}

            {designers.length > 0 ? (
              <AllDesigners designers={designers} disabled={saving} onPick={setAllDesigners} />
            ) : null}

            <div ref={draftTable} className="min-h-0 overflow-y-auto rounded-lg border">
              <table className="w-full border-collapse">
                <thead className="sticky top-0 z-10 bg-muted text-left text-muted-foreground">
                  <tr>
                    <th className="w-14 px-3 py-2 font-medium">담기</th>
                    <th className="w-36 px-2 py-2 font-medium">서비스 종류</th>
                    <th className="px-2 py-2 font-medium">서비스 이름</th>
                    <th className="w-32 px-2 py-2 font-medium">정가(원)</th>
                    <th className="w-32 px-2 py-2 font-medium">소요 시간</th>
                    <th className="px-2 py-2 font-medium">상세 설명 (선택)</th>
                    {designers.length > 0 ? (
                      <th className="w-44 px-2 py-2 font-medium">디자이너</th>
                    ) : null}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row, index) => (
                    <DraftRow
                      key={row.key}
                      row={row}
                      place={index + 1}
                      category={category}
                      designers={designers}
                      errors={rowErrors[row.key] ?? {}}
                      disabled={saving}
                      onInclude={(include) => setInclude(row.key, include)}
                      onChange={(patch) => updateRow(row.key, patch)}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            {formError ? (
              <p role="alert" className="text-destructive">
                {formError}
              </p>
            ) : null}

            <div className="flex items-center justify-between gap-4">
              <span className="font-semibold">
                담은 메뉴 {included.length}개 / 읽은 메뉴 {rows.length}개
              </span>
              <div className="flex gap-2">
                <Button variant="outline" size="lg" onClick={backToPick} disabled={saving}>
                  사진 다시 고르기
                </Button>
                <Button variant="outline" size="lg" onClick={close} disabled={saving}>
                  취소
                </Button>
                <Button size="lg" onClick={save} disabled={saving || included.length === 0}>
                  {saving ? '저장 중…' : `${included.length}개 저장`}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

// '디자이너 모두 바꾸기' 고르는 칸의 값. 디자이너 id는 uuid라 겹치지 않는다
const PICK_PLACEHOLDER = '';
const ALL_NONE = 'none';

/** 표 위 '디자이너 모두 바꾸기'. 고르면 모든 줄에 넣고 다시 '고르기'로 돌아간다 */
function AllDesigners({
  designers,
  disabled,
  onPick,
}: {
  designers: readonly DesignerOption[];
  disabled: boolean;
  onPick: (designer: MenuDesignerChoice) => void;
}) {
  return (
    <div className="flex items-center gap-3">
      <Label htmlFor="menu-photo-all-designers">디자이너 모두 바꾸기</Label>
      <select
        id="menu-photo-all-designers"
        value=""
        disabled={disabled}
        onChange={(event) => {
          const id = event.target.value;
          if (id === PICK_PLACEHOLDER) return;
          onPick(id === ALL_NONE ? NO_DESIGNER : { kind: 'pick', id });
        }}
        className={cn(NATIVE_SELECT_CLASS, 'w-56')}
      >
        <option value={PICK_PLACEHOLDER} disabled>
          고르기
        </option>
        <option value={ALL_NONE}>정하지 않음</option>
        {designers.map((designer) => (
          <option key={designer.id} value={designer.id}>
            {designerOptionLabel(designer)}
          </option>
        ))}
      </select>
    </div>
  );
}

/** 초안 한 줄: 칸 줄과, 확인할 것·오류가 있으면 그 아래 안내 줄 */
export function DraftRow({
  row,
  place,
  category,
  designers,
  errors,
  disabled,
  onInclude,
  onChange,
}: {
  row: MenuDraftRow;
  place: number;
  category: ShopCategory;
  designers: readonly DesignerOption[];
  errors: MenuFieldErrors;
  disabled: boolean;
  onInclude: (include: boolean) => void;
  onChange: (patch: Partial<MenuDraftInput>) => void;
}) {
  // 사진에서 추가 요금을 읽은 줄은 추가 요금 칸을 처음부터 펼쳐 두고, 읽지 못한 줄은 [옵션 추가]를 누르면 펼친다(12/21 회의).
  // 원장님이 줄을 다 지워도 칸은 남긴다
  const [hasOptionArea, setHasOptionArea] = useState(row.input.extraOptions.length > 0);
  const optionArea = useRef<HTMLFieldSetElement>(null);
  const openedByButton = useRef(false);
  // [옵션 추가]는 누르면 사라지므로 새로 생긴 옵션 이름 칸으로 옮겨 바로 적게 한다
  useEffect(() => {
    if (hasOptionArea && openedByButton.current)
      optionArea.current?.querySelector('input')?.focus();
  }, [hasOptionArea]);
  // 칸 id 앞에 menu-photo-와 줄 key를 붙여 [메뉴 추가] 창의 칸(menu-name 등)·다른 줄과 겹치지 않게 한다
  const idOf = (field: MenuField) => `menu-photo-${row.key}-${field}`;
  const fieldProps = (field: MenuField, label: string) => ({
    ...fieldA11y(idOf(field), errors[field]),
    'aria-label': `${place}번째 메뉴 ${label}`,
    disabled: disabled || !row.include,
  });
  const hasDesigners = designers.length > 0;
  const fields: MenuField[] = [
    'serviceType',
    'name',
    'listPrice',
    'durationMinutes',
    'description',
    ...(hasDesigners ? (['designer'] as const) : []),
  ];
  // 담기 칸 다음에 오는 칸 수. 옵션·안내 줄이 이만큼 걸쳐 그려진다
  const span = fields.length;
  const hasErrors = row.include && fields.some((field) => errors[field]);
  const notes = row.checks.map((check) => draftCheckText(check, row));

  return (
    <Fragment>
      <tr className={cn('border-t align-top', !row.include && 'text-muted-foreground opacity-60')}>
        <td className="px-3 py-2">
          <input
            type="checkbox"
            className="mt-2.5 size-4 accent-primary"
            checked={row.include}
            onChange={(event) => onInclude(event.target.checked)}
            disabled={disabled}
            aria-label={`${place}번째 메뉴 담기: ${row.input.name}`}
          />
        </td>
        <td className="px-2 py-2">
          <select
            {...fieldProps('serviceType', '서비스 종류')}
            value={row.input.serviceType}
            onChange={(event) => onChange({ serviceType: event.target.value })}
            className={NATIVE_SELECT_CLASS}
          >
            {/* 이름을 못 읽은 줄만 비어 있다. 이름을 적으면 종류가 저절로 정해진다 */}
            {row.input.serviceType === '' ? <option value="">고르기</option> : null}
            {serviceTypesOf(category).map((type) => (
              <option key={type.key} value={type.key}>
                {type.label}
              </option>
            ))}
          </select>
        </td>
        <td className="px-2 py-2">
          <Input
            {...fieldProps('name', '서비스 이름')}
            maxLength={MENU_LIMITS.name}
            value={row.input.name}
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </td>
        <td className="px-2 py-2">
          <Input
            {...fieldProps('listPrice', '정가(원)')}
            inputMode="numeric"
            value={row.input.listPrice}
            onChange={(event) => onChange({ listPrice: formatPriceInput(event.target.value) })}
          />
        </td>
        <td className="px-2 py-2">
          <select
            {...fieldProps('durationMinutes', '소요 시간')}
            value={row.input.durationMinutes}
            onChange={(event) => onChange({ durationMinutes: Number(event.target.value) })}
            className={NATIVE_SELECT_CLASS}
          >
            {/* 사진에서 읽지 못한 소요 시간은 비워 두고 원장님이 고르게 한다(12/13 읽는 규칙) */}
            {row.input.durationMinutes === DRAFT_NO_DURATION ? (
              <option value={DRAFT_NO_DURATION} disabled>
                고르기
              </option>
            ) : null}
            {MENU_DURATION_OPTIONS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {formatDuration(minutes)}
              </option>
            ))}
          </select>
        </td>
        <td className="px-2 py-2">
          <Input
            {...fieldProps('description', '상세 설명')}
            maxLength={MENU_LIMITS.description}
            value={row.input.description}
            onChange={(event) => onChange({ description: event.target.value })}
          />
          {hasOptionArea ? null : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mt-1"
              disabled={disabled || !row.include}
              aria-label={`${place}번째 메뉴 옵션 추가`}
              onClick={() => {
                openedByButton.current = true;
                setHasOptionArea(true);
                onChange({ extraOptions: [emptyOptionInput()] });
              }}
            >
              <Plus aria-hidden />
              옵션 추가
            </Button>
          )}
        </td>
        {hasDesigners ? (
          <td className="px-2 py-2">
            <DesignerPicker
              id={idOf('designer')}
              ariaLabel={`${place}번째 메뉴 디자이너`}
              designers={designers}
              value={row.input.designer}
              onChange={(designer) => onChange({ designer })}
              error={errors.designer}
              disabled={disabled || !row.include}
            />
          </td>
        ) : null}
      </tr>
      {hasOptionArea ? (
        <tr className={cn(!row.include && 'opacity-60')}>
          <td />
          <td colSpan={span} className="px-2 pb-3">
            <fieldset
              ref={optionArea}
              disabled={disabled || !row.include}
              aria-label={`${place}번째 메뉴 추가 요금`}
              className="flex flex-col gap-2 rounded-md border px-3 py-2"
            >
              <ExtraOptionsField
                rows={row.input.extraOptions}
                rowErrors={row.include ? errors.optionRows : undefined}
                error={row.include ? errors.extraOptions : undefined}
                onChange={(extraOptions) => onChange({ extraOptions })}
              />
            </fieldset>
          </td>
        </tr>
      ) : null}
      {notes.length > 0 || hasErrors ? (
        <tr className={cn(!row.include && 'opacity-60')}>
          <td />
          <td colSpan={span} className="px-2 pb-3">
            <ul className="flex flex-col gap-0.5 text-warning-foreground">
              {notes.map((note) => (
                <li key={note}>· {note}</li>
              ))}
            </ul>
            {row.include
              ? fields.map((field) => (
                  <FieldError key={field} id={idOf(field)} error={errors[field]} />
                ))
              : null}
          </td>
        </tr>
      ) : null}
    </Fragment>
  );
}
