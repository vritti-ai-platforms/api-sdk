import type { SelectOptionsQueryDto } from './dto/select-options-query.dto';
import type { FindForSelectConfig } from './types/select-query.types';

type SelectPageKey = 'search' | 'limit' | 'offset' | 'values' | 'excludeIds' | 'withTotalCount';

export type SelectPageOptions = Pick<FindForSelectConfig, SelectPageKey | 'requested'>;

type SelectQuery = Pick<
  SelectOptionsQueryDto,
  | SelectPageKey
  | 'valueKey'
  | 'labelKey'
  | 'descriptionKey'
  | 'groupIdKey'
  | 'additionalKeys'
  | 'orderByKey'
  | 'orderDirection'
>;

// What a select query carries on every select endpoint — paging, search, and the keys the caller asked for — spread into
// a FindForSelectConfig beside the endpoint's own allow-lists, which decide what those keys may name
export function selectPageOptions(query: SelectQuery): SelectPageOptions {
  return {
    search: query.search,
    limit: query.limit,
    offset: query.offset,
    values: query.values,
    excludeIds: query.excludeIds,
    withTotalCount: query.withTotalCount,
    requested: {
      valueKey: query.valueKey,
      labelKey: query.labelKey,
      descriptionKey: query.descriptionKey,
      groupIdKey: query.groupIdKey,
      additionalKeys: query.additionalKeys,
      orderByKey: query.orderByKey,
      orderDirection: query.orderDirection,
    },
  };
}
