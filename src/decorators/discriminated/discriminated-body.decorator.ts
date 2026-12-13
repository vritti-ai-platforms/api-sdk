import { applyDecorators, Body } from '@nestjs/common';
import { ApiBody, ApiExtraModels, getSchemaPath } from '@nestjs/swagger';
import { type DiscriminatedSubTypes, DiscriminatorPipe } from './discriminator.pipe';

// The body of an HTTP endpoint whose fields depend on one of them, validated against the DTO that field's value names
export function DiscriminatedBody(property: string, subTypes: DiscriminatedSubTypes): ParameterDecorator {
  return Body(new DiscriminatorPipe({ property, subTypes, convertTypes: true, label: 'Invalid Request' }));
}

// Documents such a body: one of the DTOs, picked by the field's value
export function ApiDiscriminatedBody(property: string, subTypes: DiscriminatedSubTypes): MethodDecorator {
  const dtos = Object.values(subTypes);
  return applyDecorators(
    ApiExtraModels(...dtos),
    ApiBody({
      schema: {
        oneOf: dtos.map((dto) => ({ $ref: getSchemaPath(dto) })),
        discriminator: {
          propertyName: property,
          mapping: Object.fromEntries(Object.entries(subTypes).map(([name, dto]) => [name, getSchemaPath(dto)])),
        },
      },
    }),
  );
}
