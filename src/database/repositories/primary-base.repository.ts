import { Logger } from '@nestjs/common';
import {
  and,
  asc,
  desc,
  eq,
  getColumns,
  getTableName,
  getViewName,
  type InferInsertModel,
  type InferSelectModel,
  type InferSelectViewModel,
  ilike,
  inArray,
  is,
  notInArray,
  or,
  SQL,
  type Subquery,
  sql,
} from 'drizzle-orm';
import type { PgColumn, PgSequence, PgTable, SelectedFields } from 'drizzle-orm/pg-core';
import type { AnyPgAsyncSelect } from 'drizzle-orm/pg-core/async';
import { PgViewBase } from 'drizzle-orm/pg-core/view-base';
import { BadRequestException } from '../../exceptions/bad-request.exception';
import type {
  FindForSelectAdditionalJoin,
  FindForSelectConfig,
  RepositoryJoin,
  SelectAdditionalDefinition,
  SelectAdditionalDefinitions,
  SelectAdditionalValue,
  SelectFieldChoice,
  SelectFieldSource,
  SelectGroupChoice,
  SelectGrouping,
  SelectQueryGroup,
  SelectQueryResult,
  SelectQueryResultOf,
  SelectSortChoice,
  SelectSortColumn,
  SelectSortDirection,
} from '../../select';
import { isComputedAdditional } from '../../select/computed-additional';
import type { TypedDrizzleClient } from '../schema.registry';
import { PrimaryDatabaseService } from '../services/primary-database.service';

// Converts snake_case string to camelCase
function snakeToCamel(str: string): string {
  return str.replace(/_([a-z])/g, (_, letter) => letter.toUpperCase());
}

type RelationsWhereFilter = Record<string, unknown>;

interface TypedRelationalQueryBuilder<TSelect> {
  findFirst(config?: {
    where?: RelationsWhereFilter;
    with?: Record<string, unknown>;
    columns?: Record<string, boolean>;
  }): Promise<TSelect | undefined>;

  findMany(config?: {
    where?: RelationsWhereFilter;
    orderBy?: Record<string, 'asc' | 'desc'>;
    limit?: number;
    offset?: number;
    with?: Record<string, unknown>;
    columns?: Record<string, boolean>;
  }): Promise<TSelect[]>;
}

// How findAllAndCount totals the rows: a count query beside the page (the default — cheap where the page reads a few
// index entries and the count scans only an index), or a window count on the page query itself, for a table whose
// filter costs more to run twice than reading every row it matches does
export type CountMode = 'separate' | 'window';

// A page of rows with computed columns, joins, grouping and ordering, and how its total is counted
export interface FindAllAndCountOptions {
  select?: Record<string, unknown>;
  joins?: RepositoryJoin[];
  where?: SQL;
  orderBy?: SQL[];
  limit?: number;
  offset?: number;
  groupBy?: (PgColumn | SQL)[];
  countMode?: CountMode;
}

// The column the window count rides on, dropped from each row before it is returned
const WINDOW_TOTAL = '__total';

// Adds the joins in the order given, each a left join unless it says inner; a lateral join with no condition joins on
// true
function applyJoins(query: AnyPgAsyncSelect, joins: readonly RepositoryJoin[] | undefined): AnyPgAsyncSelect {
  let joined = query;
  for (const join of joins ?? []) {
    const inner = join.type === 'inner';
    if (join.lateral) {
      const on = join.on ?? sql`true`;
      joined = (
        inner ? joined.innerJoinLateral(join.table as Subquery, on) : joined.leftJoinLateral(join.table as Subquery, on)
      ) as AnyPgAsyncSelect;
    } else {
      joined = (
        inner ? joined.innerJoin(join.table as PgTable, join.on) : joined.leftJoin(join.table as PgTable, join.on)
      ) as AnyPgAsyncSelect;
    }
  }
  return joined;
}

export abstract class PrimaryBaseRepository<
  TTable extends PgTable | PgViewBase,
  TInsert = TTable extends PgTable ? InferInsertModel<TTable> : never,
  TSelect = TTable extends PgTable
    ? InferSelectModel<TTable>
    : TTable extends PgViewBase
      ? InferSelectViewModel<TTable>
      : never,
> {
  protected readonly logger: Logger;
  protected readonly sequence?: PgSequence;

  private readonly tableName: string;
  private readonly isView: boolean;

  protected get db(): TypedDrizzleClient {
    return this.database.drizzleClient;
  }

  protected get model(): TypedRelationalQueryBuilder<TSelect> {
    if (this.isView) {
      throw new Error(
        `${this.constructor.name}: relational queries (.model) are not supported on the view '${this.tableName}'. Use findForSelect / findAllAndCount instead.`,
      );
    }

    const query = this.database.drizzleClient.query;
    const queryKeys = Object.keys(query || {});
    this.logger.debug(`Looking for '${this.tableName}' in query keys: [${queryKeys.join(', ')}]`);

    const model = query[this.tableName as keyof TypedDrizzleClient['query']];
    if (!model) {
      this.logger.error(`Table '${this.tableName}' not found in query object. Available: [${queryKeys.join(', ')}]`);
    }

    return model as unknown as TypedRelationalQueryBuilder<TSelect>;
  }

  constructor(
    protected readonly database: PrimaryDatabaseService,
    protected readonly table: TTable,
    options?: {
      sequence?: PgSequence;
    },
  ) {
    // Convert snake_case table/view name to camelCase to match Drizzle query object keys
    this.isView = is(table, PgViewBase);
    const dbTableName = this.isView ? getViewName(table as PgViewBase) : getTableName(table as PgTable);
    this.tableName = snakeToCamel(dbTableName);
    this.sequence = options?.sequence;
    this.logger = new Logger(this.constructor.name);
    this.logger.debug(`Initialized ${this.constructor.name}`);
    this.logger.debug(`Table name: '${dbTableName}' -> query key: '${this.tableName}'`);
  }

  // Returns next value from configured sequence, or an explicitly passed sequence
  protected async nextSequenceValue(sequence?: PgSequence): Promise<number> {
    const resolvedSequence = sequence ?? this.sequence;
    if (!resolvedSequence) {
      throw new Error(`${this.constructor.name}: sequence is required for nextSequenceValue`);
    }

    const sequenceName = resolvedSequence.schema
      ? `${resolvedSequence.schema}.${resolvedSequence.seqName}`
      : resolvedSequence.seqName;

    const result = await this.db.execute<{ sequence_value: number }>(
      sql`select nextval(${sequenceName}::regclass) as sequence_value`,
    );
    const rows = (result as { rows?: Array<{ sequence_value: number | string }> }).rows ?? [];
    return Number(rows[0]?.sequence_value ?? 1);
  }

  // Creates a new record and returns it
  async create(data: TInsert, tx?: TypedDrizzleClient): Promise<TSelect> {
    this.logger.log('Creating record');
    const db = tx ?? this.db;
    const results = (await db
      .insert(this.table as PgTable)
      .values(data as Record<string, unknown>)
      .returning()) as TSelect[];
    const record = results[0];
    if (!record) throw new Error(`${this.tableName}: database operation returned no record`);
    return record;
  }

  // Finds a single record by primary key ID. Given select (and joins) the row carries computed columns too —
  // scalar subqueries, CASE expressions, joined values — none of which the relational builder's column pick-list can
  // express. A where narrows the match further (ANDed with the id), so a row that fails it reads as not found.
  // Without options this is the plain relational read, so a caller that wants the bare row passes nothing.
  async findById<TResult = TSelect>(
    id: string,
    options?: {
      select?: Record<string, unknown>;
      where?: SQL;
      joins?: RepositoryJoin[];
      groupBy?: (PgColumn | SQL)[];
    },
  ): Promise<TResult | undefined> {
    this.logger.debug(`Finding record by ID: ${id}`);
    if (!options || Object.keys(options).length === 0) {
      return this.model.findFirst({ where: { id } }) as Promise<TResult | undefined>;
    }
    const idColumn = (this.table as unknown as Record<string, PgColumn>).id;
    if (!idColumn) throw new Error(`Table '${this.tableName}' has no 'id' column`);
    const rows = (await this.buildSelectQuery({
      ...options,
      where: options.where ? and(eq(idColumn, id), options.where) : eq(idColumn, id),
      limit: 1,
    })) as unknown as TResult[];
    return rows[0];
  }

  // The list form: rows matching a SQL condition, with computed columns and no count query. findAllAndCount pays for
  // a second query to report a total that a caller which already has its ids does not need.
  async findAllWithSelect<TResult = TSelect>(options: {
    select?: Record<string, unknown>;
    where?: SQL;
    orderBy?: SQL[];
    joins?: RepositoryJoin[];
    groupBy?: (PgColumn | SQL)[];
  }): Promise<TResult[]> {
    return this.buildSelectQuery(options) as unknown as Promise<TResult[]>;
  }

  // Finds a single record matching the given where filter
  async findOne(where: RelationsWhereFilter): Promise<TSelect | undefined> {
    this.logger.debug('Finding record with custom query');
    return this.model.findFirst({ where });
  }

  // Finds multiple records with optional filtering, ordering, and pagination
  async findMany(options?: {
    where?: RelationsWhereFilter;
    orderBy?: Record<string, 'asc' | 'desc'>;
    limit?: number;
    offset?: number;
  }): Promise<TSelect[]> {
    this.logger.debug('Finding multiple records');
    return this.model.findMany(options);
  }

  // Builds a select query with optional custom fields, joins, filter, grouping, ordering, and pagination
  private buildSelectQuery(options?: {
    select?: Record<string, unknown>;
    where?: SQL;
    orderBy?: SQL[];
    limit?: number;
    offset?: number;
    joins?: RepositoryJoin[];
    groupBy?: (PgColumn | SQL)[];
  }) {
    // Type as the concrete async select and cast each reassignment — Drizzle's dynamic builder returns union types.
    let query = (
      options?.select
        ? this.db.select(options.select as SelectedFields).from(this.table as PgTable)
        : this.db.select().from(this.table as PgTable)
    ).$dynamic() as AnyPgAsyncSelect;

    query = applyJoins(query, options?.joins);
    if (options?.where) {
      query = query.where(options.where) as AnyPgAsyncSelect;
    }
    if (options?.groupBy?.length) {
      query = query.groupBy(...options.groupBy) as AnyPgAsyncSelect;
    }
    if (options?.orderBy?.length) {
      query = query.orderBy(...options.orderBy) as AnyPgAsyncSelect;
    }
    if (options?.limit) {
      query = query.limit(options.limit) as AnyPgAsyncSelect;
    }
    if (options?.offset) {
      query = query.offset(options.offset) as AnyPgAsyncSelect;
    }
    return query;
  }

  // Returns paginated result and total count, with optional custom select, LEFT JOINs, GROUP BY, and ordering
  async findAllAndCount<TResult = TSelect>(
    options?: FindAllAndCountOptions,
  ): Promise<{ result: TResult[]; count: number }> {
    if (options?.countMode === 'window') return this.findAllWithWindowCount<TResult>(options);
    const [countResult, result] = await Promise.all([
      this.buildCountQuery(options),
      this.buildSelectQuery(options) as unknown as Promise<TResult[]>,
    ]);
    return { result, count: countResult[0]?.count ?? 0 };
  }

  // One query for the page and its total: count(*) over () rides on every row, so the filter runs once. A page past the
  // end has no row to carry it, so only then is the total counted on its own
  private async findAllWithWindowCount<TResult>(
    options: FindAllAndCountOptions,
  ): Promise<{ result: TResult[]; count: number }> {
    const select = {
      ...(options.select ?? getColumns(this.table as PgTable)),
      [WINDOW_TOTAL]: sql<number>`count(*) over ()`.mapWith(Number),
    };
    const rows = (await this.buildSelectQuery({ ...options, select })) as unknown as Record<string, unknown>[];
    if (rows.length === 0) {
      if (!options.offset) return { result: [], count: 0 };
      const [countRow] = await this.buildCountQuery(options);
      return { result: [], count: countRow?.count ?? 0 };
    }
    const result = rows.map(({ [WINDOW_TOTAL]: _total, ...row }) => row) as TResult[];
    return { result, count: rows[0]?.[WINDOW_TOTAL] as number };
  }

  // Counts the rows the options match, mirroring their joins so a where on a joined column is valid; with a groupBy it
  // counts the groups
  private buildCountQuery(options?: FindAllAndCountOptions): Promise<{ count: number }[]> {
    if (options?.groupBy?.length) {
      let subq = applyJoins(
        this.db
          .select({ _: sql`1` })
          .from(this.table as PgTable)
          .$dynamic() as AnyPgAsyncSelect,
        options.joins,
      );
      if (options.where) {
        subq = subq.where(options.where) as AnyPgAsyncSelect;
      }
      subq = subq.groupBy(...options.groupBy) as AnyPgAsyncSelect;
      const named = subq.as('_count_subq');
      return this.db.select({ count: sql<number>`count(*)::int` }).from(named) as unknown as Promise<
        { count: number }[]
      >;
    }
    let countQuery = applyJoins(
      this.db
        .select({ count: sql<number>`count(*)::int` })
        .from(this.table as PgTable)
        .$dynamic() as AnyPgAsyncSelect,
      options?.joins,
    );
    if (options?.where) {
      countQuery = countQuery.where(options.where) as AnyPgAsyncSelect;
    }
    return countQuery as unknown as Promise<{ count: number }[]>;
  }

  // Fetches limit+1 rows for keyset pagination and trims, returning rows plus hasMore.
  async findKeyset<TResult = TSelect>(options: {
    select?: Record<string, unknown>;
    where?: SQL;
    orderBy: SQL[];
    limit: number;
    joins?: RepositoryJoin[];
    groupBy?: (PgColumn | SQL)[];
  }): Promise<{ rows: TResult[]; hasMore: boolean }> {
    // Floor the page at one row (limit+1 and the trim below need a positive integer), then fetch
    // limit+1 to detect hasMore
    const limit = Math.max(1, Math.trunc(options.limit) || 1);
    const rows = (await this.buildSelectQuery({
      ...options,
      limit: limit + 1,
    })) as unknown as TResult[];
    const hasMore = rows.length > limit;
    return { rows: hasMore ? rows.slice(0, limit) : rows, hasMore };
  }

  // Updates a record by ID and returns the updated record
  async update(id: string, data: Partial<TInsert>, tx?: TypedDrizzleClient): Promise<TSelect> {
    this.logger.log(`Updating record with ID: ${id}`);
    const db = tx ?? this.db;
    const idColumn = (this.table as unknown as Record<string, PgColumn>).id;
    if (!idColumn) throw new Error(`Table '${this.tableName}' has no 'id' column`);
    const results = (await db
      .update(this.table as PgTable)
      .set(data as Record<string, unknown>)
      .where(eq(idColumn, id))
      .returning()) as TSelect[];
    const record = results[0];
    if (!record) throw new Error(`${this.tableName}: database operation returned no record`);
    return record;
  }

  // Updates all records matching the SQL condition and returns the affected count
  async updateMany(where: SQL, data: Partial<TInsert>, tx?: TypedDrizzleClient): Promise<{ count: number }> {
    this.logger.log('Updating multiple records');
    const db = tx ?? this.db;
    const result = await db
      .update(this.table as PgTable)
      .set(data as Record<string, unknown>)
      .where(where);
    return { count: result.rowCount ?? 0 };
  }

  // Deletes a record by ID — only while it also matches `where`, when given — and returns the deleted record
  async delete(id: string, where?: SQL, tx?: TypedDrizzleClient): Promise<TSelect> {
    this.logger.log(`Deleting record with ID: ${id}`);
    const db = tx ?? this.db;
    const idColumn = (this.table as unknown as Record<string, PgColumn>).id;
    if (!idColumn) throw new Error(`Table '${this.tableName}' has no 'id' column`);
    const results = (await db
      .delete(this.table as PgTable)
      .where(and(eq(idColumn, id), where))
      .returning()) as TSelect[];
    const record = results[0];
    if (!record) throw new Error(`${this.tableName}: database operation returned no record`);
    return record;
  }

  // Deletes all records matching the SQL condition and returns the affected count
  async deleteMany(where: SQL, tx?: TypedDrizzleClient): Promise<{ count: number }> {
    this.logger.log('Deleting multiple records');
    const db = tx ?? this.db;
    const result = await db.delete(this.table as PgTable).where(where);
    return { count: result.rowCount ?? 0 };
  }

  // Counts records matching the optional SQL condition
  async count(where?: SQL): Promise<number> {
    this.logger.debug('Counting records');

    let query = this.db
      .select({ count: sql<number>`count(*)::int` })
      .from(this.table as PgTable)
      .$dynamic();

    if (where) {
      query = query.where(where);
    }

    const results = await query;
    return (results[0] as { count: number }).count;
  }

  // Returns true if at least one record matches the SQL condition
  async exists(where: SQL): Promise<boolean> {
    const count = await this.count(where);
    return count > 0;
  }

  // Executes the callback within a database transaction, applying the ALS RLS context once at BEGIN.
  async transaction<T>(callback: (tx: TypedDrizzleClient) => Promise<T>): Promise<T> {
    return this.database.runInTransaction(async () => callback(this.database.drizzleClient));
  }

  // Finds records formatted as select dropdown options with optional search, pagination, and grouping. Every field a
  // caller can shape is an allow-list the select declares, and the options' additionals are typed by additionals.allowed
  async findForSelect<const TAllowed extends SelectAdditionalDefinitions = Record<never, never>>(
    config: FindForSelectConfig<TAllowed>,
  ): Promise<SelectQueryResultOf<TAllowed>> {
    return (await this.selectOptions(config)) as SelectQueryResultOf<TAllowed>;
  }

  // The options of a select: each field from the allowed source the caller named, only the requested allowed
  // additionals, and the names of the groups the options fall in
  private async selectOptions(config: FindForSelectConfig): Promise<SelectQueryResult> {
    this.logger.debug('Finding records for select dropdown');

    const requested = config.requested ?? {};
    const valueSource = pickSelectSource('value', config.value, requested.valueKey);
    const labelSource = pickSelectSource('label', config.label, requested.labelKey);
    if (!valueSource || !labelSource) throw new Error('A select needs a value and a label.');
    const descriptionSource = pickSelectSource('description', config.description, requested.descriptionKey);
    const grouping = pickSelectGrouping(config.groupId, requested.groupIdKey);
    const additionals = pickSelectAdditionals(config.additionals?.allowed, requested.additionalKeys);
    const sort = pickSelectSort(config.orderBy, requested.orderByKey);
    if (config.distinct && Object.keys(config.orderBy.allowed).length > 1) {
      throw new Error('A distinct select cannot offer other sorts: SELECT DISTINCT orders only by what it selects.');
    }

    // Use selectDistinct when deduplication is needed (e.g., distinct app codes across versions)
    const selectFn = config.distinct ? this.db.selectDistinct.bind(this.db) : this.db.select.bind(this.db);

    interface SelectRow {
      value: string | number | boolean;
      label: string;
      description?: string;
      groupId?: string | number;
    }
    interface SelectRowWithCount extends SelectRow {
      totalCount: number;
    }

    const parsedValues = splitSelectList(config.values);
    const parsedExcludeIds = splitSelectList(config.excludeIds) ?? [];

    const tableColumns = this.table as unknown as Record<string, PgColumn>;
    const joinTables = config.joins?.map((join) => join.table as unknown as Record<string, PgColumn>) ?? [];
    const resolveColumn = (key: string): PgColumn | undefined => {
      if (tableColumns[key]) return tableColumns[key];
      for (const joinColumns of joinTables) {
        if (joinColumns[key]) return joinColumns[key];
      }
      return undefined;
    };

    // The selector's scope — equality on a column of the table or a join, plus raw conditions — bounds both the search
    // and the lookup of already-picked values, so a picked value outside the scope is never resolved
    const scopeConditions: SQL[] = [];
    for (const [field, val] of Object.entries(config.where ?? {})) {
      const column = resolveColumn(field);
      if (!column) throw new Error(`Where column '${field}' not found in table '${this.tableName}' or its joins`);
      scopeConditions.push(eq(column, val));
    }
    scopeConditions.push(...(config.conditions ?? []));

    const additionalAlias = (key: string) => `__additional_${key}`;
    const selectFields: Record<string, SelectFieldSource> = { value: valueSource, label: labelSource };
    if (descriptionSource) selectFields.description = descriptionSource;
    if (grouping) selectFields.groupId = grouping.value;
    for (const entry of additionals.entries) {
      selectFields[additionalAlias(entry.key)] = entry.source;
    }

    const baseJoinTables = new Set<unknown>(config.joins?.map((join) => join.table));
    const joinedSelect = (fields: Record<string, SelectFieldSource>) => {
      let query = selectFn(fields as SelectedFields)
        .from(this.table as PgTable)
        .$dynamic();
      // In the order given, so a lateral subquery reads the table and every join before it; one with no condition joins
      // on true
      for (const join of [...(config.joins ?? []), ...additionals.joins.filter((j) => !baseJoinTables.has(j.table))]) {
        const inner = 'type' in join && join.type === 'inner';
        if (join.lateral) {
          const on = join.on ?? sql`true`;
          query = inner
            ? query.innerJoinLateral(join.table as Subquery, on)
            : query.leftJoinLateral(join.table as Subquery, on);
        } else {
          query = inner ? query.innerJoin(join.table, join.on) : query.leftJoin(join.table, join.on);
        }
      }
      return query;
    };

    // Driver-parsed json passes through untouched; only a value with no JSON shape (a Date, a Buffer) is stringified
    const isSelectAdditionalValue = (value: unknown): value is SelectAdditionalValue =>
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      Array.isArray(value) ||
      (typeof value === 'object' && value.constructor === Object);

    const toOption = (row: SelectRow) => ({
      value: row.value,
      label: String(row.label),
      ...(descriptionSource && row.description != null ? { description: String(row.description) } : {}),
      ...(grouping && row.groupId != null ? { groupId: row.groupId } : {}),
      ...(additionals.entries.length > 0
        ? {
            additionals: additionals.entries.reduce<Record<string, SelectAdditionalValue>>((acc, entry) => {
              const value = (row as unknown as Record<string, unknown>)[additionalAlias(entry.key)];
              if (value !== undefined) {
                acc[entry.key] = isSelectAdditionalValue(value) ? value : String(value);
              }
              return acc;
            }, {}),
          }
        : {}),
    });

    // When values are provided, fetch those specific options by value (skip search/pagination)
    if (parsedValues && parsedValues.length > 0) {
      const rows = await joinedSelect(selectFields).where(
        and(inArray(valueSource as PgColumn, parsedValues), ...scopeConditions),
      );
      const options = (rows as unknown as SelectRow[]).map(toOption);
      const groups = grouping ? await this.selectGroups(grouping, options) : undefined;
      return { options, hasMore: false, ...(groups ? { groups } : {}) };
    }

    // One row past the page tells whether there is a next one. The total is counted only on request: a count over every
    // match is a full pass, and a window count also makes Postgres work out each match's selected expressions before the
    // limit instead of after it. A window count runs before DISTINCT, so a distinct select counts in a separate query
    const countByWindow = config.withTotalCount && !config.distinct;
    const pageFields: Record<string, SelectFieldSource> = {
      ...selectFields,
      ...(countByWindow ? { totalCount: sql<number>`count(*) over()`.mapWith(Number) } : {}),
    };

    const conditions: SQL[] = [];
    if (config.search) {
      const searchSources: SelectFieldSource[] = config.searchKeys?.length
        ? config.searchKeys.map((key) => {
            const col = resolveColumn(key);
            if (!col) throw new Error(`Search column '${key}' not found in table '${this.tableName}' or its joins`);
            return col;
          })
        : [labelSource];
      const matches = searchSources.map((source) => ilike(source as PgColumn, `%${config.search}%`));
      conditions.push(or(...matches) as SQL);
    }
    if (parsedExcludeIds.length > 0) {
      conditions.push(notInArray(valueSource as PgColumn, parsedExcludeIds));
    }
    conditions.push(...scopeConditions);

    const orderClauses: SQL[] = [];
    if (grouping) orderClauses.push(asc(grouping.value));
    for (const column of sort) {
      const direction = column.direction ?? requested.orderDirection ?? 'asc';
      orderClauses.push(direction === 'desc' ? desc(column.source) : asc(column.source));
    }
    orderClauses.push(asc(valueSource));
    const limit = Number(config.limit) || 20;
    const offset = Number(config.offset) || 0;

    // The options' rows: the table with its joins, narrowed by the search, the exclusions and the scope
    const filteredSelect = () => {
      const filtered = joinedSelect(pageFields);
      return conditions.length > 0 ? filtered.where(and(...conditions) as SQL) : filtered;
    };

    const [pageAndOne, distinctCount] = await Promise.all([
      filteredSelect()
        .orderBy(...orderClauses)
        .limit(limit + 1)
        .offset(offset),
      config.withTotalCount && config.distinct
        ? this.db.select({ count: sql<number>`count(*)::int` }).from(filteredSelect().as('distinct_options'))
        : undefined,
    ]);
    const hasMore = pageAndOne.length > limit;
    const rows = pageAndOne.slice(0, limit);
    const totalCount = distinctCount
      ? (distinctCount[0]?.count ?? 0)
      : countByWindow
        ? ((pageAndOne[0] as unknown as SelectRowWithCount | undefined)?.totalCount ?? 0)
        : undefined;

    const options = (rows as unknown as SelectRow[]).map(toOption);
    const groups = grouping ? await this.selectGroups(grouping, options) : undefined;

    return {
      options,
      hasMore,
      ...(totalCount !== undefined ? { totalCount } : {}),
      ...(groups ? { groups } : {}),
    };
  }

  // The names of the groups the options fall in — read from the grouping's table for just those groups, or kept from its
  // fixed list; none when the grouping has no names
  private async selectGroups(
    grouping: SelectGrouping,
    options: { groupId?: string | number }[],
  ): Promise<SelectQueryGroup[] | undefined> {
    if (!grouping.groups) return undefined;
    const groupIds = [...new Set(options.flatMap((option) => (option.groupId == null ? [] : [option.groupId])))];
    if (Array.isArray(grouping.groups)) {
      const present = new Set(groupIds.map(String));
      return grouping.groups.filter((group) => present.has(String(group.id)));
    }
    if (groupIds.length === 0) return [];
    const { table, id, label } = grouping.groups;
    const rows = await this.db
      .select({ id, name: label } as unknown as SelectedFields)
      .from(table)
      .where(inArray(id, groupIds))
      .orderBy(asc(label));
    return (rows as unknown as { id: string | number; name: unknown }[]).map((row) => ({
      id: row.id,
      name: String(row.name),
    }));
  }
}

// A comma-separated list from a query, or an array as given
function splitSelectList(input: string | (string | number | boolean)[] | undefined) {
  if (input === undefined) return undefined;
  return typeof input === 'string'
    ? input
        .split(',')
        .map((value) => value.trim())
        .filter(Boolean)
    : input;
}

// The source a field is filled from: the one the caller named, else the field's default, which must be allowed. Naming
// a source the select does not allow — or any source for a field the select does not have — is a bad request
function pickSelectSource(
  field: 'value' | 'label' | 'description',
  choice: SelectFieldChoice<string | null> | undefined,
  key: string | undefined,
): SelectFieldSource | undefined {
  const named = key || undefined;
  if (!choice) {
    if (named) throw new BadRequestException(`This select has no ${field} to choose; leave ${field}Key out.`);
    return undefined;
  }
  const sources = new Map(Object.entries(choice.allowed));
  if (choice.default !== null && !sources.has(choice.default)) {
    throw new Error(`The ${field} default '${choice.default}' is not among the select's allowed ${field} sources.`);
  }
  const picked = named ?? choice.default;
  if (picked === null) return undefined;
  const source = sources.get(picked);
  if (!source) {
    throw new BadRequestException(
      `Unknown ${field} '${picked}'; this select offers ${[...sources.keys()].join(', ') || 'none'}.`,
    );
  }
  return selectExpression(source);
}

// The grouping the caller named, else the select's default one; naming one the select does not allow is a bad request
function pickSelectGrouping(
  choice: SelectGroupChoice | undefined,
  key: string | undefined,
): SelectGrouping | undefined {
  const named = key || undefined;
  if (!choice) {
    if (named) throw new BadRequestException('This select has no grouping to choose; leave groupIdKey out.');
    return undefined;
  }
  const groupings = new Map(Object.entries(choice.allowed));
  if (choice.default !== null && !groupings.has(choice.default)) {
    throw new Error(`The grouping default '${choice.default}' is not among the select's allowed groupings.`);
  }
  const picked = named ?? choice.default;
  if (picked === null) return undefined;
  const grouping = groupings.get(picked);
  if (!grouping) {
    throw new BadRequestException(
      `Unknown grouping '${picked}'; this select offers ${[...groupings.keys()].join(', ') || 'none'}.`,
    );
  }
  return { ...grouping, value: selectExpression(grouping.value) };
}

// The allowed additionals the caller asked for, each with the source to select, and the joins they read through (each
// once); asking for an additional the select does not allow is a bad request
function pickSelectAdditionals(
  allowed: SelectAdditionalDefinitions | undefined,
  input: string | string[] | undefined,
): { entries: { key: string; source: SelectFieldSource }[]; joins: FindForSelectAdditionalJoin[] } {
  const keys = [
    ...new Set((Array.isArray(input) ? input : (input ?? '').split(',')).map((key) => key.trim()).filter(Boolean)),
  ];
  const definitions = new Map(Object.entries(allowed ?? {}));
  const unknown = keys.filter((key) => !definitions.has(key));
  if (unknown.length > 0) {
    throw new BadRequestException(
      `Unknown additional ${unknown.map((key) => `'${key}'`).join(', ')}; this select returns ${
        definitions.size > 0 ? [...definitions.keys()].join(', ') : 'no additionals'
      }.`,
    );
  }

  const wanted = new Set(keys);
  for (const key of keys) {
    const definition = definitions.get(key);
    if (!isComputedAdditional(definition)) continue;
    for (const needed of definition.needs) {
      if (!definitions.has(needed) || isComputedAdditional(definitions.get(needed))) {
        throw new Error(
          `The computed additional '${key}' needs '${needed}', which is not an allowed selected additional.`,
        );
      }
      wanted.add(needed);
    }
  }
  const joins = new Map<unknown, FindForSelectAdditionalJoin>();
  const entries = [...definitions]
    .filter(([key, definition]) => wanted.has(key) && !isComputedAdditional(definition))
    .map(([key, definition]) => {
      if (!isJoinedAdditional(definition)) return { key, source: selectExpression(definition as SelectFieldSource) };
      if (!joins.has(definition.join.table)) joins.set(definition.join.table, definition.join);
      return { key, source: selectExpression(definition.value) };
    });
  return { entries, joins: [...joins.values()] };
}

// The columns the options sort by: the allowed sort the caller named by orderByKey, else the select's default, which
// must be allowed. Each column keeps the direction it fixes; the others take the caller's orderDirection. Naming a sort
// the select does not allow is a bad request
function pickSelectSort(
  choice: SelectSortChoice,
  key: string | undefined,
): { source: SelectFieldSource; direction?: SelectSortDirection }[] {
  const sorts = new Map(Object.entries(choice.allowed));
  if (!sorts.has(choice.default)) {
    throw new Error(`The sort default '${choice.default}' is not among the select's allowed sorts.`);
  }
  const named = key || undefined;
  const sort = sorts.get(named ?? choice.default);
  if (!sort) {
    throw new BadRequestException(`Unknown sort '${named}'; this select sorts by ${[...sorts.keys()].join(', ')}.`);
  }
  const columns: readonly SelectSortColumn[] = Array.isArray(sort) ? sort : [sort as SelectSortColumn];
  return columns.map((column) =>
    isDirectedSortColumn(column)
      ? { source: selectExpression(column.by), direction: column.direction }
      : { source: selectExpression(column) },
  );
}

// A sort column that fixes its own direction is the { by, direction } pair; anything else is a source sorted the way the
// caller asks
function isDirectedSortColumn(
  column: SelectSortColumn,
): column is { by: SelectFieldSource; direction: SelectSortDirection } {
  return typeof column === 'object' && column !== null && 'by' in column && 'direction' in column;
}

// The expression a source stands for in a query: an expression given its own alias is read through its SQL, since the
// alias alone means nothing in WHERE or ORDER BY; a subquery's field keeps its alias, which names its column there
function selectExpression(source: SelectFieldSource): SelectFieldSource {
  if (!is(source, SQL.Aliased)) return source;
  return (source as SQL.Aliased & { isSelectionField?: boolean }).isSelectionField ? source : source.sql;
}

// An additional read through a join is the { value, join } pair; anything else — a column, an expression, an aliased
// subquery field — is selected as it is
function isJoinedAdditional(
  definition: SelectAdditionalDefinition,
): definition is { value: SelectFieldSource; join: FindForSelectAdditionalJoin } {
  return typeof definition === 'object' && definition !== null && 'join' in definition && 'value' in definition;
}
