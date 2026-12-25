import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * 운영자 목록의 검색 칸(#1075). 검색하면 1쪽부터 다시 본다.
 * hidden은 검색해도 지킬 거르기·정렬(주소에 적는 이름과 값)이고, 비어 있으면 주소에 넣지 않는다
 */
export function SearchForm({
  action,
  query,
  label,
  placeholder,
  hidden = {},
}: {
  action: string;
  query: string;
  label: string;
  placeholder: string;
  hidden?: Record<string, string | null | undefined>;
}) {
  return (
    <form action={action} className="flex w-full max-w-md gap-2">
      {Object.entries(hidden).map(([name, value]) =>
        value ? <input key={name} type="hidden" name={name} value={value} /> : null,
      )}
      {/* 메뉴를 다시 눌러 검색어 없는 목록으로 가면 칸도 비운다 */}
      <Input
        key={query}
        name="q"
        defaultValue={query}
        maxLength={50}
        placeholder={placeholder}
        aria-label={label}
      />
      <Button type="submit" variant="outline">
        검색
      </Button>
    </form>
  );
}
