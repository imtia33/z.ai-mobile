/**
 * Ambient declaration for `tweetnacl` — the registry used by this environment
 * has no @types/tweetnacl (404), so the minimal surface used by lib/license.ts
 * (Ed25519 signed-response verification) is declared here.
 */
declare module 'tweetnacl' {
  export interface NaclKeyPair {
    publicKey: Uint8Array;
    secretKey: Uint8Array;
  }

  const nacl: {
    sign: {
      detached: {
        sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array;
        verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean;
      };
      keyPair: {
        (): NaclKeyPair;
        fromSeed(seed: Uint8Array): NaclKeyPair;
        fromSecretKey(secretKey: Uint8Array): NaclKeyPair;
      };
      open(signedMessage: Uint8Array, publicKey: Uint8Array): Uint8Array | null;
      sign(message: Uint8Array, secretKey: Uint8Array): Uint8Array;
      publicKeyLength: number;
      secretKeyLength: number;
      seedLength: number;
      signatureLength: number;
    };
    hash(message: Uint8Array): Uint8Array;
    randomBytes(length: number): Uint8Array;
    verify(a: Uint8Array, b: Uint8Array): boolean;
  };

  export default nacl;
}
