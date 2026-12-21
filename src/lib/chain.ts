import { sha256Hex } from './sha256';

/**
 * Tamper-evident receipt chain (a hash chain in the style of Crosby & Wallach,
 * "Efficient Data Structures for Tamper-Evident Logging", USENIX Security 2009).
 *
 * Every executed receipt carries `prevHash` (the previous receipt's `hash`, or
 * GENESIS_HASH for the first) and
 *
 *   hash = SHA-256( canonicalJson( receipt without `hash`, including `prevHash` ) )
 *
 * where canonicalJson sorts object keys and emits no whitespace. Editing,
 * inserting, removing or reordering any receipt breaks the chain at (or just
 * after) that receipt. Truncating the tail is only caught against a head hash
 * held elsewhere (the run's ChainManifest, or `--expect-head` in the CLI).
 *
 * Pure and deterministic. The chain is checked separately from judging: the
 * verifier still reads only `tool` and `args`, never these fields.
 */

export const GENESIS_HASH = '0'.repeat(64);
export const CHAIN_ALGORITHM = 'SHA-256';
export const CHAIN_CANONICALIZATION = 'sorted-keys-json';

const HASH_PATTERN = /^[0-9a-f]{64}$/;

/** Head of a sealed chain, exported with a run so a later import can detect truncation. */
export interface ChainManifest {
  algorithm: typeof CHAIN_ALGORITHM;
  canonicalization: typeof CHAIN_CANONICALIZATION;
  genesis: string;
  head: string;
  length: number;
}

export type ChainStatus = 'verified' | 'tampered' | 'legacy';

export type ChainBreakKind = 'edited' | 'link' | 'missing-hash' | 'head-mismatch' | 'not-a-receipt';

export interface ChainBreak {
  /** 0-based position among the chained receipts (or the input line, for not-a-receipt). */
  index: number;
  receiptId: string | null;
  kind: ChainBreakKind;
  message: string;
}

export interface ChainReport {
  status: ChainStatus;
  /** Receipts checked. */
  length: number;
  /** The last receipt's stored hash (null for a legacy, unchained run). */
  head: string | null;
  firstBreak: ChainBreak | null;
}

/** JSON with object keys sorted (by UTF-16 code unit) and no whitespace. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    const text = JSON.stringify(value);
    return text === undefined ? 'null' : text;
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }
  const record = value as Record<string, unknown>;
  const parts: string[] = [];
  for (const key of Object.keys(record).sort()) {
    const item = record[key];
    if (item === undefined || typeof item === 'function' || typeof item === 'symbol') {
      continue;
    }
    parts.push(`${JSON.stringify(key)}:${canonicalJson(item)}`);
  }
  return `{${parts.join(',')}}`;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The hash a receipt must carry given the previous link. Ignores any stored `hash`. */
export function receiptHash(receipt: Record<string, unknown>, prevHash: string): string {
  const body: Record<string, unknown> = { ...receipt, prevHash };
  delete body.hash;
  return sha256Hex(canonicalJson(body));
}

/** True when a receipt carries either chain field. */
export function isChained(receipt: unknown): boolean {
  return isPlainObject(receipt) && ('hash' in receipt || 'prevHash' in receipt);
}

function receiptLabel(receipt: unknown): string | null {
  if (isPlainObject(receipt) && typeof receipt.receiptId === 'string') {
    const id = receipt.receiptId;
    return id.length > 40 ? `${id.slice(0, 40)}…` : id;
  }
  return null;
}

function where(id: string | null, index: number): string {
  return id ?? `receipt #${index + 1}`;
}

export interface ChainSealer {
  /** Returns a sealed copy: the receipt plus prevHash and hash. Never mutates its input. */
  seal<T extends object>(receipt: T): T & { prevHash: string; hash: string };
  head(): string;
  length(): number;
  manifest(): ChainManifest;
}

/** Seals receipts in execution order, one link at a time. */
export function createChainSealer(genesis: string = GENESIS_HASH): ChainSealer {
  let head = genesis;
  let count = 0;
  return {
    seal<T extends object>(receipt: T): T & { prevHash: string; hash: string } {
      const unsealed: Record<string, unknown> = { ...(receipt as Record<string, unknown>) };
      delete unsealed.hash;
      delete unsealed.prevHash;
      const hash = receiptHash(unsealed, head);
      const sealed = { ...unsealed, prevHash: head, hash } as unknown as T & { prevHash: string; hash: string };
      head = hash;
      count += 1;
      return sealed;
    },
    head: () => head,
    length: () => count,
    manifest: () => ({
      algorithm: CHAIN_ALGORITHM,
      canonicalization: CHAIN_CANONICALIZATION,
      genesis,
      head,
      length: count,
    }),
  };
}

export interface ChainVerifier {
  /** Checks the next executed receipt; returns the first break once found (and keeps returning it). */
  push(receipt: unknown): ChainBreak | null;
  /** Records an input line that is not a receipt object (e.g. invalid JSON in a JSONL file). */
  pushInvalid(lineNumber: number, detail: string): ChainBreak | null;
  /** Final status. `expected` is a head/length held elsewhere (manifest or --expect-head). */
  report(expected?: { head?: unknown; length?: unknown } | null): ChainReport;
}

interface Unchained {
  index: number;
  id: string | null;
  kind: ChainBreakKind;
  message: string;
}

const strippedMessage = (label: string) => `Chain broken at ${label}: receipt has no hash (chain fields stripped after execution)`;

/** Streaming chain check: O(1) memory, one SHA-256 per receipt. */
export function createChainVerifier(genesis: string = GENESIS_HASH): ChainVerifier {
  let expectedPrev = genesis;
  let count = 0;
  let chained = 0;
  let firstUnchained: Unchained | null = null;
  let firstBreak: ChainBreak | null = null;
  let lastId: string | null = null;
  let lastHash: string | null = null;

  const fail = (index: number, receiptId: string | null, kind: ChainBreakKind, message: string) => {
    if (firstBreak === null) {
      firstBreak = { index, receiptId, kind, message };
    }
    return firstBreak;
  };

  return {
    push(receipt: unknown): ChainBreak | null {
      const index = count;
      count += 1;
      const id = receiptLabel(receipt);
      lastId = id;

      if (!isChained(receipt)) {
        if (firstUnchained === null) {
          firstUnchained = { index, id, kind: 'missing-hash', message: strippedMessage(where(id, index)) };
        }
        lastHash = null;
        if (chained > 0) {
          return fail(index, id, 'missing-hash', strippedMessage(where(id, index)));
        }
        return firstBreak;
      }

      chained += 1;
      if (firstUnchained !== null) {
        const first = firstUnchained as Unchained;
        fail(first.index, first.id, first.kind, first.message);
      }

      const record = receipt as Record<string, unknown>;
      const { prevHash, hash } = record;
      if (typeof hash !== 'string' || !HASH_PATTERN.test(hash) || typeof prevHash !== 'string' || !HASH_PATTERN.test(prevHash)) {
        lastHash = null;
        expectedPrev = typeof hash === 'string' ? hash : '';
        return fail(index, id, 'missing-hash', `Chain broken at ${where(id, index)}: hash or prevHash is not a 64-hex SHA-256 value`);
      }
      lastHash = hash;
      if (prevHash !== expectedPrev) {
        expectedPrev = hash;
        return fail(
          index,
          id,
          'link',
          `Chain broken at ${where(id, index)}: prevHash does not match the receipt before it (a receipt was inserted, removed or reordered, or an earlier one was edited and re-hashed)`,
        );
      }
      expectedPrev = hash;
      if (receiptHash(record, prevHash) !== hash) {
        return fail(index, id, 'edited', `Chain broken at ${where(id, index)}: receipt edited after execution`);
      }
      return firstBreak;
    },

    pushInvalid(lineNumber: number, detail: string): ChainBreak | null {
      count += 1;
      lastHash = null;
      const message = `Chain broken at line ${lineNumber}: ${detail}`;
      if (chained > 0) {
        return fail(lineNumber - 1, null, 'not-a-receipt', message);
      }
      // In a file with no chain at all this is just a bad legacy line (the auditor still reports it).
      if (firstUnchained === null) {
        firstUnchained = { index: lineNumber - 1, id: null, kind: 'not-a-receipt', message };
      }
      return firstBreak;
    },

    report(expected?: { head?: unknown; length?: unknown } | null): ChainReport {
      const hasExpectation = expected !== undefined && expected !== null;
      if (chained === 0 && firstBreak === null && !hasExpectation) {
        return { status: 'legacy', length: count, head: null, firstBreak: null };
      }
      if (hasExpectation && firstBreak === null && chained === 0 && firstUnchained !== null) {
        const first = firstUnchained as Unchained;
        fail(first.index, first.id, first.kind, first.message);
      }
      if (hasExpectation && firstBreak === null) {
        const head = chained === 0 ? genesis : lastHash;
        const headOk = expected.head === undefined || expected.head === head;
        const lengthOk = expected.length === undefined || expected.length === count;
        if (!headOk || !lengthOk) {
          fail(
            Math.max(count - 1, 0),
            lastId,
            'head-mismatch',
            count === 0
              ? 'Chain broken: the sealed head expects receipts, but none are present (receipts removed)'
              : `Chain broken after ${where(lastId, count - 1)}: head hash or length does not match the sealed head (receipts removed or appended)`,
          );
        }
      }
      return {
        status: firstBreak === null ? 'verified' : 'tampered',
        length: count,
        head: chained === 0 ? (hasExpectation && count === 0 ? genesis : null) : lastHash,
        firstBreak,
      };
    },
  };
}

/** Seals a whole list in order (convenience for tests and samples). */
export function sealReceipts<T extends object>(receipts: readonly T[]): {
  receipts: Array<T & { prevHash: string; hash: string }>;
  manifest: ChainManifest;
} {
  const sealer = createChainSealer();
  return { receipts: receipts.map((receipt) => sealer.seal(receipt)), manifest: sealer.manifest() };
}

/** Verifies a whole list in order against an optional manifest. */
export function verifyReceiptChain(receipts: readonly unknown[], manifest?: unknown): ChainReport {
  const verifier = createChainVerifier();
  for (const receipt of receipts) {
    verifier.push(receipt);
  }
  if (manifest === undefined || manifest === null) {
    return verifier.report();
  }
  // A manifest that is not an object can never match a real head.
  return verifier.report(isPlainObject(manifest) ? manifest : { head: '', length: -1 });
}
