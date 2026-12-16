import { strict as assert } from 'node:assert';
import { describe, it } from 'node:test';
import { BadRequestException } from '../exceptions';
import { requireAddress } from './require-address';

describe('requireAddress', () => {
  it('returns the address tidied', () => {
    assert.deepEqual(
      requireAddress({
        countryCode: 'in',
        line1: ' 12 MG Road ',
        city: 'Hyderabad',
        region: 'telangana',
        postalCode: '500 001',
      }),
      { countryCode: 'IN', line1: '12 MG Road', city: 'Hyderabad', region: 'Telangana', postalCode: '500001' },
    );
  });

  it('refuses an invalid address with each problem on its part, under the field it was sent in', () => {
    try {
      requireAddress({ countryCode: 'IN', line1: 'x', region: 'Telangana', postalCode: '110034' }, 'billingAddress');
      assert.fail('expected a refusal');
    } catch (error) {
      const response = (error as BadRequestException).getResponse() as { errors: { field: string; message: string }[] };
      assert.deepEqual(response.errors, [
        { field: 'billingAddress.city', message: 'City is required' },
        { field: 'billingAddress.postalCode', message: 'This PIN code is not in Telangana' },
      ]);
    }
  });
});
