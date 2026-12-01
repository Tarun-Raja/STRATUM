import { createContext, useContext, useLayoutEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Moon, Sun } from 'lucide-react'
import { Button, Tooltip } from '../components/ui/controls'

type Theme = 'dark' | 'light'
const key = 'stratum-theme'
const ThemeContext = createContext<{ theme: Theme; toggle: () => void } | null>(null)

function initialTheme(): Theme {
  try {
    return localStorage.getItem(key) === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState(initialTheme)
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem(key, theme)
    } catch {
      // Storage can be disabled. The current theme still applies.
    }
  }, [theme])
  return <ThemeContext.Provider value={{ theme, toggle: () => setTheme((value) => value === 'dark' ? 'light' : 'dark') }}>{children}</ThemeContext.Provider>
}

export function ThemeSwitch() {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('ThemeProvider is required')
  const label = context.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
  return <Tooltip label={label}><Button className="theme-switch" variant="icon" aria-label={label} onClick={context.toggle}>{context.theme === 'dark' ? <Sun /> : <Moon />}</Button></Tooltip>
}
