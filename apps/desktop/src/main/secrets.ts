export interface SecretCodec {
  encrypt(plain: string): string;
  decrypt(cipher: string): string;
}

export interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

/** Codec produksi: memakai Electron safeStorage (DPAPI di Windows, Keychain di macOS). */
export function createElectronCodec(safeStorage: SafeStorageLike): SecretCodec {
  return {
    encrypt(plain: string): string {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Penyimpanan aman OS tidak tersedia; token tidak bisa disimpan.');
      }
      return safeStorage.encryptString(plain).toString('base64');
    },
    decrypt(cipher: string): string {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error('Penyimpanan aman OS tidak tersedia; token tidak bisa dibaca.');
      }
      return safeStorage.decryptString(Buffer.from(cipher, 'base64'));
    },
  };
}

/** Hanya untuk unit test — JANGAN dipakai di produksi. */
export function createTestCodec(): SecretCodec {
  return {
    encrypt: (plain) => `test:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) => {
      if (!cipher.startsWith('test:')) throw new Error('Cipher tidak valid');
      return Buffer.from(cipher.slice(5), 'base64').toString('utf8');
    },
  };
}
