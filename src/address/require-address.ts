import { BadRequestException } from '@vritti/api-sdk/exceptions';
import { type Address, type AddressInput, checkAddress } from '@vritti/country-rules/address';

// Checks an address against its country's rules and returns it tidied, or refuses it with each problem on its own
// field (address.city, address.postalCode, …) so a form shows every message under its part
export function requireAddress(input: AddressInput, field = 'address'): Address {
  const check = checkAddress(input);
  if (check.valid) return check.address;
  throw new BadRequestException({
    label: 'Invalid Address',
    detail: 'Some parts of the address are missing or not in the format its country uses.',
    errors: check.issues.map((issue) => ({ field: `${field}.${issue.part}`, message: issue.message })),
  });
}
