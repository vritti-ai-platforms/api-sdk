import { type DynamicModule, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { CRYPTO_MODULE_OPTIONS, DEFAULT_ENCRYPTION_KEY_NAME, DEFAULT_HMAC_KEY_NAME } from './constants';
import { type CryptoModuleOptions, CryptoService } from './crypto.service';

@Module({})
export class CryptoModule {
  // Registers a global CryptoService reading ENCRYPTION_KEY and HMAC_KEY (or the names given) on first use
  static forRoot(options: CryptoModuleOptions = {}): DynamicModule {
    return {
      module: CryptoModule,
      global: true,
      imports: [ConfigModule],
      providers: [
        {
          provide: CRYPTO_MODULE_OPTIONS,
          useValue: {
            encryptionKeyName: options.encryptionKeyName ?? DEFAULT_ENCRYPTION_KEY_NAME,
            hmacKeyName: options.hmacKeyName ?? DEFAULT_HMAC_KEY_NAME,
          },
        },
        CryptoService,
      ],
      exports: [CryptoService],
    };
  }
}
