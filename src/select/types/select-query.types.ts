import type { Column, GetColumnData, SQL, Subquery } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { SelectComputedAdditional } from '../computed-additional';

export type SelectAdditionalValue = string | number | boolean | null | object;

export type SelectAdditionals = Record<string, SelectAdditionalValue>;

export interface SelectQueryOption<TAdditionals extends object = SelectAdditionals> {
  value: string | number | boolean;
  label: string;
  description?: string;
  // A json/jsonb expression arrives already parsed, so an additional may be an object or array — it is passed
  // through rather than stringified, which would make it unusable
  additionals?: TAdditionals;
  groupId?: string | number;
}

export interface SelectQueryGroup {
  id: string | number;
  name: string;
}

export interface SelectQueryResult<TAdditionals extends object = SelectAdditionals> {
  options: SelectQueryOption<TAdditionals>[];
  groups?: SelectQueryGroup[];
  hasMore: boolean;
  totalCount?: number;
}

// One join of a repository read: a table, or a subquery such as an aggregate per row of the table; a left join unless
// `type` says inner. Joins apply in the order given, so a lateral subquery may read the table and every join before it,
// and joins on true when it has no condition
export interface RepositoryJoin {
  table: PgTable | Subquery;
  on: SQL | undefined;
  type?: 'left' | 'inner';
  lateral?: boolean;
}

export type SelectFieldSource = Column | SQL | SQL.Aliased;

export interface SelectFieldChoice<TDefault extends string | null = string> {
  default: TDefault;
  allowed: Record<string, SelectFieldSource>;
}

export type SelectSortDirection = 'asc' | 'desc';

export type SelectSortColumn = SelectFieldSource | { by: SelectFieldSource; direction: SelectSortDirection };

export type SelectSort = SelectSortColumn | readonly SelectSortColumn[];

export interface SelectSortChoice {
  default: string;
  allowed: Record<string, SelectSort>;
}

export interface SelectAdditionalsChoice<TAllowed extends SelectAdditionalDefinitions = SelectAdditionalDefinitions> {
  allowed: TAllowed;
}

export interface SelectGroupTable {
  table: PgTable;
  id: Column;
  label: SelectFieldSource;
}

export interface SelectGrouping {
  value: SelectFieldSource;
  groups?: SelectGroupTable | SelectQueryGroup[];
}

export interface SelectGroupChoice {
  default: string | null;
  allowed: Record<string, SelectGrouping>;
}

export interface SelectRequestedKeys {
  valueKey?: string;
  labelKey?: string;
  descriptionKey?: string;
  groupIdKey?: string;
  additionalKeys?: string | string[];
  orderByKey?: string;
  orderDirection?: SelectSortDirection;
}

export interface FindForSelectAdditionalJoin {
  table: PgTable | Subquery;
  on: SQL | undefined;
  lateral?: boolean;
}

export type SelectAdditionalDefinition =
  | SelectFieldSource
  | { value: SelectFieldSource; join: FindForSelectAdditionalJoin }
  | SelectComputedAdditional<unknown>;

export type SelectAdditionalDefinitions = Record<string, SelectAdditionalDefinition>;

type SelectAdditionalSourceValue<TSource> = TSource extends Column
  ? GetColumnData<TSource>
  : TSource extends SQL<infer TData>
    ? TData
    : TSource extends SQL.Aliased<infer TData>
      ? TData
      : never;

export type SelectAdditionalsOf<TAllowed extends SelectAdditionalDefinitions> = {
  [Key in keyof TAllowed]?: TAllowed[Key] extends SelectComputedAdditional<infer TValue>
    ? TValue
    : TAllowed[Key] extends { value: infer TSource; join: FindForSelectAdditionalJoin }
      ? SelectAdditionalSourceValue<TSource> | null
      : SelectAdditionalSourceValue<TAllowed[Key]>;
};

export type SelectQueryResultOf<TAllowed extends SelectAdditionalDefinitions> =
  Record<never, never> extends TAllowed ? SelectQueryResult : SelectQueryResult<SelectAdditionalsOf<TAllowed>>;

export interface FindForSelectConfig<TAllowed extends SelectAdditionalDefinitions = SelectAdditionalDefinitions> {
  requested?: SelectRequestedKeys;
  value: SelectFieldChoice;
  label: SelectFieldChoice;
  description?: SelectFieldChoice<string | null>;
  groupId?: SelectGroupChoice;
  additionals?: SelectAdditionalsChoice<TAllowed>;
  orderBy: SelectSortChoice;
  search?: string;
  searchKeys?: string[];
  limit?: number;
  offset?: number;
  where?: Record<string, unknown>;
  values?: string | (string | number | boolean)[];
  excludeIds?: string | (string | number | boolean)[];
  joins?: RepositoryJoin[];
  conditions?: SQL[];
  distinct?: boolean;
  // Counts every matching option into totalCount; off by default, since the count adds a full pass over the matches
  withTotalCount?: boolean;
}
