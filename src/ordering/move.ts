import { BadRequestException } from '../exceptions';
import { compareKeys, keyBetween } from './keys';

export const MoveTypeValues = {
  BEFORE: 'BEFORE',
  AFTER: 'AFTER',
} as const;

export type MoveType = (typeof MoveTypeValues)[keyof typeof MoveTypeValues];

// Moves one row right before or right after another (its anchor)
export interface Move {
  id: string;
  anchorId: string;
  type: MoveType;
}

export interface KeyedRow {
  id: string;
  key: string;
}

// The moved row's new key. `rows` is the whole scope — every sibling, never only the rows a filtered or paged view
// showed — so the row lands right next to its anchor and the rows hidden from the view keep their places
export function moveToKey(rows: readonly KeyedRow[], move: Move): string {
  if (move.anchorId === move.id) throw new BadRequestException('A row cannot be moved next to itself.');
  if (!rows.some((row) => row.id === move.id)) throw new BadRequestException('The row to move is not in this list.');

  const others = rows.filter((row) => row.id !== move.id).sort((a, b) => compareKeys(a.key, b.key));
  const anchorIndex = others.findIndex((row) => row.id === move.anchorId);
  const anchor = others[anchorIndex];
  if (!anchor) throw new BadRequestException('The row to move next to is not in this list.');

  return move.type === MoveTypeValues.AFTER
    ? keyBetween(anchor.key, others[anchorIndex + 1]?.key ?? null)
    : keyBetween(others[anchorIndex - 1]?.key ?? null, anchor.key);
}
