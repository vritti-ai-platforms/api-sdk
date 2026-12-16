// Re-exports @vritti/country-rules/address (each country's address format, the address check and its lines), with
// the request DTO and the check that refuses an invalid address field by field
export * from '@vritti/country-rules/address';
export { AddressDto } from './address.dto';
export { requireAddress } from './require-address';
