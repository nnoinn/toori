import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * 운영자 목록의 검색 칸(#1075). 거르기 줄(FilterForm)과 떨어진 자리에 두고, formId의 거르기 조건과 검색어를 한 번에 보낸다.
 * 검색하면 1쪽부터 다시 본다
 */
export function SearchField({
  formId,
  query,
  label,
  placeholder,
}: {
  formId: string;
  query: string;
  label: string;
  placeholder: string;
}) {
  return (
    <div className="flex w-full max-w-md gap-2">
      {/* 메뉴를 다시 눌러 검색어 없는 목록으로 가면 칸도 비운다 */}
      <Input
        key={query}
        form={formId}
        name="q"
        defaultValue={query}
        maxLength={50}
        placeholder={placeholder}
        aria-label={label}
      />
      <Button type="submit" form={formId} variant="outline">
        검색
      </Button>
    </div>
  );
}
