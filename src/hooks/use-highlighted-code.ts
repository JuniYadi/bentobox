import * as React from "react"

import { loadHighlighter } from "@/lib/highlighter"

/** @adr ADR-0059.D2 */
export function useHighlightedCode(value: string, language: string) {
  // A trailing newline would render as an extra empty line.
  const code = value.endsWith("\n") ? value.slice(0, -1) : value
  const [loaded, setLoaded] = React.useState<{
    language: string
    highlighter: Awaited<ReturnType<typeof loadHighlighter>>
  } | null>(null)
  const highlighter = loaded?.language === language ? loaded.highlighter : null
  const [failure, setFailure] = React.useState<{ language: string; message: string } | null>(null)
  const tooLarge = code.split("\n").length > 20_000

  React.useEffect(() => {
    let cancelled = false

    if (tooLarge) return
    loadHighlighter(language)
      .then((next) => {
        if (!cancelled) {
          setFailure(null)
          setLoaded({ language, highlighter: next })
        }
      })
      .catch((error: unknown) => { if (!cancelled) setFailure({ language, message: String(error) }) })

    return () => {
      cancelled = true
    }
  }, [language, tooLarge])

  // The complete lines, highlighted. While the code streams, only the new
  // lines are tokenized, starting from the grammar state of the last one.
  const [done, setDone] = React.useState<{
    highlighter: typeof highlighter
    text: string
    lines: React.ReactNode[]
    state?: Parameters<NonNullable<typeof highlighter>["highlight"]>[1]
  }>({ highlighter: null, text: "", lines: [] })

  let next = done

  if (next.highlighter !== highlighter || !code.startsWith(next.text)) {
    next = { highlighter, text: "", lines: [] }
  }

  const end = code.lastIndexOf("\n") + 1

  if (highlighter && !tooLarge && end > next.text.length) {
    // @adr ADR-0070.D5: carry grammar state across bounded chunks.
    const pending = code.slice(next.text.length, end - 1).split("\n")
    const chunkSize = code.split("\n").length > 5_000 ? 2_000 : pending.length
    let state = next.state
    const lines = [...next.lines]
    for (let i = 0; i < pending.length; i += chunkSize) {
      const result = highlighter.highlight(pending.slice(i, i + chunkSize).join("\n"), state)
      lines.push(...result.lines)
      state = result.state
    }
    next = { highlighter, text: code.slice(0, end), lines, state }
  }

  if (next !== done) {
    setDone(next)
  }

  // The last line is still being written, so it is tokenized on every render.
  const tail = code.slice(end)

  const lines = React.useMemo(() => {
    if (!highlighter || tooLarge) {
      return code.split("\n")
    }

    return [...next.lines, highlighter.highlight(tail, next.state).lines[0]]
  }, [code, highlighter, next, tail, tooLarge])
  return { lines, notice: tooLarge ? "Highlighting skipped for files over 20,000 lines." : failure?.language === language ? `Highlighting unavailable: ${failure.message}` : null }
}
