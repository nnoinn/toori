'use client';

// 메뉴의 디자이너 고르기 (S-414). [메뉴 추가]·[수정] 창과 메뉴판 사진 초안 표(S-109)가 같이 쓴다.
// - 보이는 디자이너 목록에서 한 명, 또는 '정하지 않음'('정하지 않음'은 같은 시간의 모든 매물과 묶인다, S-110)
// - 마지막 '+ 새 디자이너'를 고르면 이름 칸이 열린다. 메뉴를 저장할 때 이름만 있는 디자이너를 같이 더한다(사진·소개는 설정 > 디자이너에서).
//   메뉴를 등록하다가 설정으로 옮겨 가지 않게 하려는 것이다(명세 S-414 🟡)
// - 보이는 디자이너가 없는 샵(1인 샵)은 고르는 칸 대신 작은 [+ 디자이너 고르기]만 보인다(DESIGNER-07)
// 오류 문구는 지금 쓰는 칸(고르기, 새 이름이면 이름 칸)에 id로 잇는다. 같은 id로 FieldError를 그리면 된다.

import { cn } from 'cn';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DESIGNER_NAME_MAX } from '@/server/policy';

import { fieldA11y, NATIVE_SELECT_CLASS } from '../../../form-field';
import { type MenuDesignerChoice, NO_DESIGNER } from './menu';

/** 고르는 목록의 디자이너. hidden은 고치는 메뉴의 지금 디자이너가 숨긴 디자이너일 때만 true(그 메뉴에서만 그대로 둘 수 있다) */
export type DesignerOption = { id: string; name: string; title: string | null; hidden?: boolean };

/** 목록에 보이는 이름. 직급이 있으면 '김민지 · 실장' */
export function designerOptionLabel(designer: DesignerOption): string {
  const label = designer.title ? `${designer.name} · ${designer.title}` : designer.name;
  return designer.hidden ? `${label} (숨긴 디자이너)` : label;
}

const NONE_VALUE = '';
const NEW_VALUE = 'new';

/** 고르는 칸의 값. 디자이너 id는 uuid라 NEW_VALUE와 겹치지 않는다 */
function selectValue(choice: MenuDesignerChoice): string {
  if (choice.kind === 'pick') return choice.id;
  return choice.kind === 'new' ? NEW_VALUE : NONE_VALUE;
}

export function DesignerPicker({
  id,
  designers,
  value,
  onChange,
  error,
  disabled = false,
  label,
  ariaLabel,
}: {
  /** 지금 쓰는 칸의 id. 오류 문구(FieldError)를 같은 id로 그린다 */
  id: string;
  designers: readonly DesignerOption[];
  value: MenuDesignerChoice;
  onChange: (choice: MenuDesignerChoice) => void;
  error?: string;
  disabled?: boolean;
  /** 보이는 라벨([메뉴 추가] 창). 없으면 ariaLabel을 쓴다(사진 초안 표 칸) */
  label?: string;
  /** 표 칸처럼 라벨을 보이지 않을 때 화면 읽기 프로그램이 읽는 이름 */
  ariaLabel?: string;
}) {
  const adding = value.kind === 'new';
  // 새 이름을 적는 동안에는 이름 칸이 오류를 받는다
  const listId = adding ? `${id}-list` : id;
  const nameLabel = label ? '새 디자이너 이름' : `${ariaLabel ?? '디자이너'} 새 이름`;
  const nameInput = adding ? (
    <Input
      {...fieldA11y(id, error)}
      aria-label={label ? undefined : nameLabel}
      placeholder="예: 김민지"
      maxLength={DESIGNER_NAME_MAX}
      value={value.name}
      disabled={disabled}
      onChange={(event) => onChange({ kind: 'new', name: event.target.value })}
    />
  ) : null;

  // 1인 샵: 고르는 칸 없이 작은 버튼만. 누르면 이름 칸이 열리고, [취소]로 '정하지 않음'으로 돌아간다
  if (designers.length === 0) {
    if (!adding) {
      return (
        <Button
          type="button"
          variant="link"
          size="sm"
          className="self-start px-0"
          disabled={disabled}
          onClick={() => onChange({ kind: 'new', name: '' })}
        >
          + 디자이너 고르기
        </Button>
      );
    }
    return (
      <div className="flex flex-col gap-2">
        {label ? <Label htmlFor={id}>{nameLabel}</Label> : null}
        <div className="flex items-center gap-2">
          <div className="flex-1">{nameInput}</div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="디자이너 정하기 취소"
            disabled={disabled}
            onClick={() => onChange(NO_DESIGNER)}
          >
            취소
          </Button>
        </div>
        {label ? <NewDesignerHint /> : null}
      </div>
    );
  }

  return (
    <div className={cn('flex flex-col', label ? 'gap-2' : 'gap-1.5')}>
      {label ? <Label htmlFor={listId}>{label}</Label> : null}
      <select
        {...(adding ? { id: listId } : fieldA11y(id, error))}
        aria-label={label ? undefined : ariaLabel}
        value={selectValue(value)}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          if (next === NEW_VALUE) onChange({ kind: 'new', name: '' });
          else if (next === NONE_VALUE) onChange(NO_DESIGNER);
          else onChange({ kind: 'pick', id: next });
        }}
        className={NATIVE_SELECT_CLASS}
      >
        <option value={NONE_VALUE}>정하지 않음</option>
        {designers.map((designer) => (
          <option key={designer.id} value={designer.id}>
            {designerOptionLabel(designer)}
          </option>
        ))}
        <option value={NEW_VALUE}>+ 새 디자이너</option>
      </select>
      {adding ? (
        <>
          {label ? <Label htmlFor={id}>{nameLabel}</Label> : null}
          {nameInput}
          {label ? <NewDesignerHint /> : null}
        </>
      ) : null}
    </div>
  );
}

function NewDesignerHint() {
  return (
    <p className="text-sm text-muted-foreground">
      메뉴를 저장하면 디자이너 목록에도 더해져요. 사진·소개는 설정 &gt; 디자이너에서 넣어 주세요.
    </p>
  );
}
