/** Decorative knowledge-library glyph; the sidebar owns its label and button. */
import type { ReactNode } from 'react'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * Render a book and its linked reference at the sidebar's requested size.
 * @param props - sidebar icon presentation.
 * @returns decorative SVG.
 */
export function KnowledgePanelIcon({ size }: PropsRuntime<'sidebar.panellist'>): ReactNode {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path d="M3.5 4.5h6A3.5 3.5 0 0 1 13 8v13a4 4 0 0 0-4-2.5H3.5zM13 8a3.5 3.5 0 0 1 3.5-3.5H21v8M7 9h3M7 12h3" />
    <circle cx="19" cy="17" r="3" /><path d="m21 19 2 3" />
  </svg>
}
