// What the codex-limits mod keeps for its ring above the prompt.

/** One limit window as shown: percentage used, and the words for its reset. */
export type CodexWindow = { used: number; resets: string }

/** The two windows, or null when Codex has no reading on this PC. */
export type CodexView = { fiveHour: CodexWindow | null; week: CodexWindow | null } | null

// Shaped is the engine's own, in scope inside its module.
declare module 'claude-code' {
  interface PluginState {
    // view: what the ring shows. besideCache: the cache-clock mod is set to its
    // one collapsed line, so once that line is drawn the ring sits at its right
    // end instead of taking a row of its own.
    'codex-limits': { view: Shaped<CodexView>; besideCache: boolean }
    // cache-clock's own, read only: when the last reply ended, 0 before one.
    'cache-clock': { clock: { lastEnd: number } | null }
  }
}
