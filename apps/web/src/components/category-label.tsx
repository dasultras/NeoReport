import { cn } from "cn";
import { categoryOf, type CategoryId } from "@/mock/data";

export function CategoryLabel({ category, className }: { category: CategoryId; className?: string }) {
  const { label, swatch } = categoryOf(category);
  return (
    <span className={cn("inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground", className)}>
      <span aria-hidden="true" className={cn("size-2.5 shrink-0 rounded-[3px]", swatch)} />
      {label}
    </span>
  );
}
