/** Exact original-byte comparisons reuse fingerprints only while the opened file identity is unchanged. */
import { createHash } from 'node:crypto'
import { constants } from 'node:fs'
import { open } from 'node:fs/promises'

/** Bounded file hashing for duplicate admission; callers supply already-confined paths. */
export class KnowledgeFingerprints {
  private readonly cache = new Map<string, { version: string; hash: string }>()

  /**
   * Compare a confined regular file with uploaded bytes, detecting concurrent changes.
   * @param path - sourceFile-validated original path.
   * @param bytes - uploaded original bytes.
   * @param hash - SHA-256 digest of those bytes.
   * @param signal - library disposal observed between reads.
   * @returns whether the original has the same bytes.
   */
  async matches(path: string, bytes: number, hash: string, signal: AbortSignal): Promise<boolean> {
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
    try {
      const info = await handle.stat({ bigint: true })
      if (!info.isFile()) throw new Error('Duplicate checking requires a regular original file.')
      if (info.size !== BigInt(bytes)) return false
      const version = [info.dev, info.ino, info.size, info.mtimeNs, info.ctimeNs].join(':')
      const cached = this.cache.get(path)
      if (cached?.version === version) return cached.hash === hash
      const digest = createHash('sha256')
      const buffer = Buffer.alloc(Math.min(bytes + 1, 64 * 1024))
      let length = 0
      for (;;) {
        signal.throwIfAborted()
        const part = await handle.read(buffer, 0, Math.min(buffer.length, bytes + 1 - length), null)
        if (part.bytesRead === 0) break
        length += part.bytesRead
        if (length > bytes) throw new Error('Original changed during duplicate checking; refresh and retry.')
        digest.update(buffer.subarray(0, part.bytesRead))
      }
      const after = await handle.stat({ bigint: true })
      if (length !== bytes || [after.dev, after.ino, after.size, after.mtimeNs, after.ctimeNs].join(':') !== version) {
        throw new Error('Original changed during duplicate checking; refresh and retry.')
      }
      const value = digest.digest('hex')
      this.cache.set(path, { version, hash: value })
      return value === hash
    } finally { await handle.close() }
  }
}
