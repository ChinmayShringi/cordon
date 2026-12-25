// Decrypts values for one account. The account signs one permit, and every value is decrypted once.
export type Hex = `0x${string}`;
export type Reader = (handles: readonly Hex[]) => Promise<bigint[]>;

/** The part of the @fhevm/sdk client that is used here. The real client and the local test client both have it. */
export type DecryptClient = {
  generateTransportKeyPair(): Promise<any>;
  signDecryptionPermit(parameters: any): Promise<any>;
  decryptValues(parameters: any): Promise<readonly { value: unknown }[]>;
};

export const EMPTY: Hex = `0x${"0".repeat(64)}`;

const PERMIT_SECONDS = 86_400;
const CLOCK_MARGIN = 60;
/** One request may carry 2,048 encrypted bits, which is 32 values of 64 bits. */
const PER_REQUEST = 32;

export type ReaderOptions = {
  client: DecryptClient;
  contractAddress: string;
  signerAddress: string;
  signer: unknown;
  /** A value written a moment ago can be decrypted about 12 seconds later, so a failed read is repeated. */
  retryForMs?: number;
  retryEveryMs?: number;
};

const REFUSED = /not allowed|not authorized|unauthorized|not permitted/i;

function isFinal(error: unknown): boolean {
  return (error as { code?: number }).code === 4001 || REFUSED.test(String((error as Error)?.message ?? error));
}

export function createReader(options: ReaderOptions): Reader {
  const { client, contractAddress, signerAddress, signer, retryForMs = 60_000, retryEveryMs = 3_000 } = options;
  const known = new Map<Hex, bigint>([[EMPTY, 0n]]);
  let permit: Promise<{ transportKeyPair: unknown; signedPermit: unknown; until: number }> | undefined;

  async function askForPermit() {
    const start = Math.floor(Date.now() / 1000);
    const transportKeyPair = await client.generateTransportKeyPair();
    const signedPermit = await client.signDecryptionPermit({
      contractAddresses: [contractAddress],
      startTimestamp: start - CLOCK_MARGIN,
      durationSeconds: PERMIT_SECONDS,
      signerAddress,
      signer,
      transportKeyPair,
    });
    return { transportKeyPair, signedPermit, until: start + PERMIT_SECONDS - 2 * CLOCK_MARGIN };
  }

  async function currentPermit() {
    const held = await permit;
    if (held && held.until > Date.now() / 1000) return held;
    const asked = askForPermit();
    permit = asked;
    // A rejected signature must not block the next attempt.
    asked.catch(() => (permit = undefined));
    return asked;
  }

  async function decrypt(handles: Hex[]) {
    const { transportKeyPair, signedPermit } = await currentPermit();
    const deadline = Date.now() + retryForMs;
    for (;;) {
      try {
        const values = await client.decryptValues({ encryptedValues: handles, contractAddress, transportKeyPair, signedPermit });
        handles.forEach((h, i) => known.set(h, BigInt(values[i]!.value as bigint)));
        return;
      } catch (error) {
        if (isFinal(error) || Date.now() + retryEveryMs > deadline) throw error;
        await new Promise((resolve) => setTimeout(resolve, retryEveryMs));
      }
    }
  }

  return async (handles) => {
    const missing = [...new Set(handles)].filter((h) => !known.has(h));
    for (let i = 0; i < missing.length; i += PER_REQUEST) await decrypt(missing.slice(i, i + PER_REQUEST));
    return handles.map((h) => known.get(h)!);
  };
}
