import { useEffect, useState } from "react"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { themeScheme } from "../../features/settings/themes"

function currentTheme(): "light" | "dark" {
  return themeScheme(document.documentElement.dataset.theme)
}

/** Toaster that follows the app theme (`data-theme` on the root element). @adr ADR-0065.D2 */
function Toaster(props: ToasterProps) {
  const [theme, setTheme] = useState(currentTheme)
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
    const observer = new MutationObserver(() => setTheme(currentTheme()))
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] })
    return () => observer.disconnect()
  }, [])
  // Sonner reads computed styles while rendering, so it only renders in a real document.
  if (!mounted) return null
  return <Sonner theme={theme} position="bottom-right" closeButton {...props} />
}

/** @adr ADR-0065.D2 */
export { Toaster }
