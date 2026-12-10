import {
  type ColumnDef,
  type RowData,
  createPaginatedRowModel,
  createSortedRowModel,
  rowPaginationFeature,
  rowSortingFeature,
  sortFn_alphanumeric,
  sortFn_text,
  tableFeatures,
  useTable,
} from "@tanstack/react-table";
import { cn } from "cn";
import { ArrowDown, ArrowUp, ArrowUpDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const dataTableFeatures = tableFeatures({
  rowSortingFeature,
  sortedRowModel: createSortedRowModel(),
  sortFns: { alphanumeric: sortFn_alphanumeric, text: sortFn_text },
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
});

export type DataTableFeatures = typeof dataTableFeatures;

const sortIcons = { asc: ArrowUp, desc: ArrowDown };
const ariaSort = { asc: "ascending", desc: "descending" } as const;
const entries: [string, string] = ["Eintrag", "Einträgen"];

type DataTableProps<TData extends RowData> = {
  label: string;
  columns: ColumnDef<DataTableFeatures, TData, any>[];
  data: TData[];
  getRowId: (row: TData) => string;
  emptyText: string;
  pageSize?: number;
  selectedRowId?: string;
  unit?: [singular: string, plural: string];
};

export function DataTable<TData extends RowData>({
  label,
  columns,
  data,
  getRowId,
  emptyText,
  pageSize = 10,
  selectedRowId,
  unit = entries,
}: DataTableProps<TData>) {
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data,
    getRowId,
    initialState: { pagination: { pageIndex: 0, pageSize } },
  });
  const rows = table.getRowModel().rows;
  const { pageIndex } = table.state.pagination;
  const total = data.length;
  const first = pageIndex * pageSize + 1;
  const last = Math.min(total, first + rows.length - 1);

  return (
    <div className="flex flex-col">
      <Table aria-label={label}>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const SortIcon = sorted ? sortIcons[sorted] : ArrowUpDown;
                return (
                  <TableHead key={header.id} aria-sort={sorted ? ariaSort[sorted] : undefined}>
                    {header.isPlaceholder ? null : header.column.getCanSort() ? (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="-ml-2.5"
                        onClick={header.column.getToggleSortingHandler()}
                      >
                        <table.FlexRender header={header} />
                        <SortIcon data-icon="inline-end" className={cn(!sorted && "text-muted-foreground")} />
                      </Button>
                    ) : (
                      <table.FlexRender header={header} />
                    )}
                  </TableHead>
                );
              })}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {rows.length > 0 ? (
            rows.map((row) => (
              <TableRow key={row.id} data-state={row.id === selectedRowId ? "selected" : undefined}>
                {row.getAllCells().map((cell) => (
                  <TableCell key={cell.id} className="align-top whitespace-normal">
                    <table.FlexRender cell={cell} />
                  </TableCell>
                ))}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={columns.length} className="h-24 text-center text-muted-foreground">
                {emptyText}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
      {table.getPageCount() > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t px-2 pt-3 text-sm text-muted-foreground">
          <span aria-live="polite">
            {first}–{last} von {total} {total === 1 ? unit[0] : unit[1]}
          </span>
          <span className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={!table.getCanPreviousPage()}
              onClick={() => table.previousPage()}
            >
              Zurück
            </Button>
            <Button variant="outline" size="sm" disabled={!table.getCanNextPage()} onClick={() => table.nextPage()}>
              Weiter
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
