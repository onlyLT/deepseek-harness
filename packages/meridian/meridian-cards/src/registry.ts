/**
 * Card discovery over ordered root directories: every immediate subdirectory
 * holding a `card.json` is one card, and the first root supplying an id wins.
 * @module @deepseek-ai/dsh-meridian-cards/registry
 */

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { errorChain } from '@deepseek-ai/dsh-llm'
import { parseCardDef } from './card-schema.ts'
import type { CardDef } from './types.ts'

/** The one logging method the registry uses to report skipped cards. */
export interface CardRegistryLogger {
  warn(message: string): void
}

/** Ordered `card.json` discovery; reads the filesystem on every call. */
export class CardRegistry {
  /**
   * @param roots - absolute directories scanned in precedence order.
   * @param logger - receives one warning per unreadable or invalid card.
   */
  constructor(
    private readonly roots: readonly string[],
    private readonly logger: CardRegistryLogger,
  ) {}

  /**
   * Scan every root.
   * @returns the valid cards in root order, then directory-name order; a duplicate id keeps the first root's card.
   */
  list(): CardDef[] {
    const cards = new Map<string, CardDef>()
    for (const root of this.roots) {
      for (const card of this.scan(root)) {
        if (!cards.has(card.id)) cards.set(card.id, card)
      }
    }
    return [...cards.values()]
  }

  /**
   * Find one card by id.
   * @param id - the card id.
   * @returns the card, or `undefined` when no root supplies it.
   */
  get(id: string): CardDef | undefined {
    return this.list().find(card => card.id === id)
  }

  private scan(root: string): CardDef[] {
    let entries: string[]
    try {
      entries = readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name)
        .sort()
    } catch (_missingRoot: unknown) {
      // A missing or unreadable root contributes no cards; users create it on demand.
      return []
    }
    const cards: CardDef[] = []
    for (const name of entries) {
      const path = join(root, name, 'card.json')
      // Directories without card.json are not cards (for example skill folders without a form).
      if (!statSync(path, { throwIfNoEntry: false })?.isFile()) continue
      try {
        cards.push(parseCardDef(JSON.parse(readFileSync(path, 'utf8'))))
      } catch (error: unknown) {
        this.logger.warn(`meridian-cards: 跳过 ${path}：${errorChain(error)}`)
      }
    }
    return cards
  }
}
