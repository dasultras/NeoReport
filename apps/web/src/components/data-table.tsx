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
import { ArrowDown, ArrowUp, ArrowUpDown, Search } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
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
  search?: { placeholder: string; emptyText: string; text: (row: TData) => string };
  filter?: {
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
  };
  initialSorting?: Sort;
  sortOptions?: (Sort & { label: string })[];
  stacked?: boolean;
};

type Sort = { id: string; desc: boolean };

export function DataTable<TData extends RowData>({
  label,
  columns,
  data,
  getRowId,
  emptyText,
  pageSize = 10,
  selectedRowId,
  unit = entries,
  search,
  filter,
  initialSorting,
  sortOptions,
  stacked,
}: DataTableProps<TData>) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase("de");
  const visible =
    search && needle ? data.filter((row) => search.text(row).toLocaleLowerCase("de").includes(needle)) : data;
  const [pagination, setPagination] = useState({ pageIndex: 0, pageSize });
  const lastPage = Math.max(0, Math.ceil(visible.length / pageSize) - 1);
  if (pagination.pageIndex > lastPage) setPagination({ ...pagination, pageIndex: lastPage });
  const table = useTable({
    features: dataTableFeatures,
    columns,
    data: visible,
    getRowId,
    enableSortingRemoval: false,
    // WHY: polling replaces `data`, which must not throw the reader back to page 1
    autoResetPageIndex: false,
    state: { pagination },
    onPaginationChange: setPagination,
    initialState: { sorting: initialSorting ? [initialSorting] : [] },
  });
  const rows = table.getRowModel().rows;
  const { pageIndex } = pagination;
  const [sorting] = table.state.sorting;
  const total = visible.length;
  const first = pageIndex * pageSize + 1;
  const last = Math.min(total, first + rows.length - 1);

  return (
    <div className="flex flex-col">
      {search || filter || sortOptions ? (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {search ? (
            <InputGroup className="grow basis-40">
              <InputGroupAddon>
                <Search />
              </InputGroupAddon>
              <InputGroupInput
                type="search"
                aria-label={`${label} durchsuchen`}
                placeholder={search.placeholder}
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  table.setPageIndex(0);
                }}
                // WHY: inside a sheet, Escape should clear the search before it closes the sheet
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query) event.stopPropagation();
                }}
              />
            </InputGroup>
          ) : null}
          {filter ? (
            <NativeSelect
              aria-label={filter.label}
              value={filter.value}
              onChange={(event) => {
                filter.onChange(event.target.value);
                table.setPageIndex(0);
              }}
            >
              {filter.options.map((option) => (
                <NativeSelectOption key={option.value} value={option.value}>
                  {option.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ) : null}
          {sortOptions ? (
            <NativeSelect
              aria-label="Sortierung"
              className="sm:hidden"
              value={sortOptions.findIndex((option) => option.id === sorting?.id && option.desc === sorting.desc)}
              onChange={(event) => {
                const option = sortOptions[Number(event.target.value)];
                if (!option) return;
                table.setSorting([{ id: option.id, desc: option.desc }]);
                table.setPageIndex(0);
              }}
            >
              {sortOptions.map((option, index) => (
                <NativeSelectOption key={option.label} value={index}>
                  {option.label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          ) : null}
        </div>
      ) : null}
      <Table aria-label={label} stacked={stacked}>
        <TableHeader>
          {table.getHeaderGroups().map((group) => (
            <TableRow key={group.id}>
              {group.headers.map((header) => {
                const sorted = header.column.getIsSorted();
                const SortIcon = sorted ? sortIcons[sorted] : ArrowUpDown;
                return (
                  <TableHead
                    key={header.id}
                    aria-sort={sorted ? ariaSort[sorted] : undefined}
                    className={cn(sorted && "text-foreground")}
                  >
                    {header.isPlaceholder ? null : header.column.getCanSort() ? (
                      <Button
                        variant="ghost"
                        className="-mx-1 -my-0.5 h-auto gap-1 rounded-sm border-0 px-1 py-0.5 text-[11px] leading-[1.3] font-semibold"
                        onClick={(event) => {
                          header.column.getToggleSortingHandler()?.(event);
                          table.setPageIndex(0);
                        }}
                      >
                        <table.FlexRender header={header} />
                        <SortIcon data-icon="inline-end" className="size-3" />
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
                {row.getAllCells().map((cell) => {
                  const header = cell.column.columnDef.header;
                  return (
                    <TableCell
                      key={cell.id}
                      data-label={stacked && typeof header === "string" ? header : undefined}
                      className="px-2 py-2.5 align-top whitespace-normal"
                    >
                      <table.FlexRender cell={cell} />
                    </TableCell>
                  );
                })}
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={columns.length} className="px-2 py-8 text-center text-muted-foreground">
                {search && needle ? search.emptyText : emptyText}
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
              focusableWhenDisabled
              onClick={() => table.previousPage()}
            >
              Zurück
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={!table.getCanNextPage()}
              focusableWhenDisabled
              onClick={() => table.nextPage()}
            >
              Weiter
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
