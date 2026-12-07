'use client';

// 이미 적은 이름 고르기(S-110 🟡): 입력칸 아래 이름 버튼. 누르면 그 이름으로 채운다(12/1 정민석 결정).
// 메뉴 창의 디자이너 이름이 쓴다. 추가 요금 옵션의 묶음 이름은 입력칸 오른쪽 펼치는 목록으로 바꿨다(12/4 nnoinn, #695).

import { cn } from 'cn';

import { Button } from '@/components/ui/button';

/** 지금 칸의 값(앞뒤 공백 뺀 것)과 같은 이름은 눌린 모양으로 보인다. 이름이 없으면 안내 문구만(있으면) 보인다 */
export function NameChoices({
  label,
  names,
  value,
  onPick,
  hint,
  className,
}: {
  label: string;
  names: readonly string[];
  value: string;
  onPick: (name: string) => void;
  hint?: string;
  className?: string;
}) {
  const current = value.trim();
  if (names.length === 0 && !hint) return null;
  return (
    <div className={cn('flex flex-col gap-2', className)}>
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
      {hint ? <p className="text-sm text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
