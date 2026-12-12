import { ApiProperty } from '@nestjs/swagger';
import { IsIn, IsUUID } from 'class-validator';
import { type Move, type MoveType, MoveTypeValues } from './move';

const MOVE_TYPES = Object.values(MoveTypeValues);

export class MoveDto implements Move {
  @ApiProperty({ description: 'The row to move', format: 'uuid' })
  @IsUUID()
  id: string;

  @ApiProperty({ description: 'The row it goes next to', format: 'uuid' })
  @IsUUID()
  anchorId: string;

  @ApiProperty({ description: 'Whether it goes right before or right after the anchor', enum: MOVE_TYPES })
  @IsIn(MOVE_TYPES)
  type: MoveType;
}
