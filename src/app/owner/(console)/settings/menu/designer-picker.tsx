'use client';

// 메뉴의 디자이너 고르기 (S-414). [메뉴 추가]·[수정] 창과 메뉴판 사진 초안 표(S-109)가 같이 쓴다.
// - 보이는 디자이너 목록에서 한 명, 또는 '정하지 않음'('정하지 않음'은 같은 시간의 모든 매물과 묶인다, S-110)
// - 여기서 새 디자이너를 만들지 않는다. 사진·소개 없이 이름만 있거나 오타로 두 번 만든 디자이너가 생기지 않게
//   설정 > 디자이너에서 먼저 만든다(12/22 nnoinn, #933)
// - 보이는 디자이너가 없는 샵(1인 샵)은 고르는 칸 대신 먼저 더하라는 안내와 그 화면 링크만 보인다(DESIGNER-07)
// 오류 문구는 고르는 칸에 id로 잇는다. 같은 id로 FieldError를 그리면 된다.

import Link from 'next/link';
import { cn } from 'cn';

import { Label } from '@/components/ui/label';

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
  /** 고르는 칸의 id. 오류 문구(FieldError)를 같은 id로 그린다 */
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
  // 고를 사람이 아무도 없으면 칸을 그리지 않는다. 숨긴 디자이너의 메뉴를 고칠 때는 그 디자이너가 있어서 칸이 보인다
  if (designers.length === 0) {
    return (
      <>
        {label ? <p className="text-sm font-medium">{label}</p> : null}
        <AddDesignerFirst />
      </>
    );
  }

  return (
    <div className={cn('flex flex-col', label ? 'gap-2' : 'gap-1.5')}>
      {label ? <Label htmlFor={id}>{label}</Label> : null}
      <select
        {...fieldA11y(id, error)}
        aria-label={label ? undefined : ariaLabel}
        value={value.kind === 'pick' ? value.id : NONE_VALUE}
        disabled={disabled}
        onChange={(event) => {
          const next = event.target.value;
          onChange(next === NONE_VALUE ? NO_DESIGNER : { kind: 'pick', id: next });
        }}
        className={NATIVE_SELECT_CLASS}
      >
        <option value={NONE_VALUE}>정하지 않음</option>
        {designers.map((designer) => (
          <option key={designer.id} value={designer.id}>
            {designerOptionLabel(designer)}
          </option>
        ))}
      </select>
      {designers.every((designer) => designer.hidden) ? <AddDesignerFirst /> : null}
    </div>
  );
}

/** 보이는 디자이너가 없을 때의 안내(명세 S-414 '메뉴') */
function AddDesignerFirst() {
  return (
    <p className="text-sm text-muted-foreground">
      디자이너는{' '}
      <Link href="/owner/settings/designers" className="font-medium underline">
        설정 &gt; 디자이너
      </Link>
      에서 먼저 더해 주세요
    </p>
  );
}
