import * as React from "react";
import { cn } from "cn";

// INVARIANT: with `stacked`, every body cell except an empty-state cell carries `data-label`, shown as its label below 640px
const stackedClasses =
  "max-sm:[&_thead]:hidden max-sm:[&_tr]:relative max-sm:[&_tr]:grid max-sm:[&_tr]:gap-1 max-sm:[&_tr]:py-2.5 max-sm:[&_[data-label]]:grid max-sm:[&_[data-label]]:grid-cols-[6.5rem_minmax(0,1fr)] max-sm:[&_[data-label]]:items-start max-sm:[&_[data-label]]:gap-2 max-sm:[&_[data-label]]:p-0 max-sm:[&_[data-label]>*]:justify-self-start max-sm:[&_[data-label]]:before:text-[11px] max-sm:[&_[data-label]]:before:leading-[1.8] max-sm:[&_[data-label]]:before:font-semibold max-sm:[&_[data-label]]:before:text-muted-foreground max-sm:[&_[data-label]]:before:content-[attr(data-label)] max-sm:[&_[data-row-link]]:after:absolute max-sm:[&_[data-row-link]]:after:inset-0 max-sm:[&_tr:has([data-row-link]:active)]:bg-muted max-sm:[&_[data-row-link]:focus-visible]:outline-none max-sm:[&_[data-row-link]:focus-visible]:after:outline-2 max-sm:[&_[data-row-link]:focus-visible]:after:outline-offset-2 max-sm:[&_[data-row-link]:focus-visible]:after:outline-ring max-sm:[&_[data-row-link]:focus-visible]:after:outline-solid";

function Table({ className, stacked, ...props }: React.ComponentProps<"table"> & { stacked?: boolean }) {
  return (
    <div
      data-slot="table-container"
      className={cn("relative w-full overflow-x-auto", stacked && "max-sm:overflow-x-visible")}
    >
      <table
        data-slot="table"
        className={cn("w-full caption-bottom text-sm", stacked && stackedClasses, className)}
        {...props}
      />
    </div>
  );
}

function TableHeader({ className, ...props }: React.ComponentProps<"thead">) {
  return <thead data-slot="table-header" className={cn("[&_tr]:border-b", className)} {...props} />;
}

function TableBody({ className, ...props }: React.ComponentProps<"tbody">) {
  return <tbody data-slot="table-body" className={className} {...props} />;
}

function TableFooter({ className, ...props }: React.ComponentProps<"tfoot">) {
  return (
    <tfoot
      data-slot="table-footer"
      className={cn("border-t bg-muted/50 font-medium [&>tr]:last:border-b-0", className)}
      {...props}
    />
  );
}

function TableRow({ className, ...props }: React.ComponentProps<"tr">) {
  return (
    <tr
      data-slot="table-row"
      className={cn("border-b has-aria-expanded:bg-muted/50 data-[state=selected]:bg-muted", className)}
      {...props}
    />
  );
}

function TableHead({ className, ...props }: React.ComponentProps<"th">) {
  return (
    <th
      data-slot="table-head"
      className={cn(
        "p-2 text-left align-middle text-[11px] leading-[1.3] font-semibold whitespace-nowrap text-muted-foreground [&:has([role=checkbox])]:pr-0",
        className,
      )}
      {...props}
    />
  );
}

function TableCell({ className, ...props }: React.ComponentProps<"td">) {
  return (
    <td
      data-slot="table-cell"
      className={cn("p-2 align-middle whitespace-nowrap [&:has([role=checkbox])]:pr-0", className)}
      {...props}
    />
  );
}

function TableCaption({ className, ...props }: React.ComponentProps<"caption">) {
  return (
    <caption data-slot="table-caption" className={cn("mt-4 text-sm text-muted-foreground", className)} {...props} />
  );
}

export { Table, TableHeader, TableBody, TableFooter, TableHead, TableRow, TableCell, TableCaption };
