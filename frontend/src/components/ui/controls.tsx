import * as DialogPrimitive from '@radix-ui/react-dialog'
import * as MenuPrimitive from '@radix-ui/react-dropdown-menu'
import * as TooltipPrimitive from '@radix-ui/react-tooltip'
import { ChevronDown, X } from 'lucide-react'
import type { ComponentProps, ReactElement, ReactNode } from 'react'

type Variant = 'primary' | 'secondary' | 'icon' | 'quiet'

export function buttonClass(variant: Variant = 'primary') {
  return `button button--${variant}`
}

export function Button({ variant, className = '', type = 'button', ...props }: ComponentProps<'button'> & { variant?: Variant }) {
  return <button type={type} className={`${buttonClass(variant)} ${className}`} {...props} />
}

export function Input({ className = '', ...props }: ComponentProps<'input'>) {
  return <input className={`input ${className}`} {...props} />
}

export function Select({ className = '', children, ...props }: ComponentProps<'select'>) {
  return <span className="select"><select className={`input ${className}`} {...props}>{children}</select><ChevronDown aria-hidden="true" /></span>
}

export function Tooltip({ label, children }: { label: string; children: ReactElement }) {
  return (
    <TooltipPrimitive.Root>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal><TooltipPrimitive.Content className="tooltip" sideOffset={8}>{label}</TooltipPrimitive.Content></TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  )
}

export const TooltipProvider = TooltipPrimitive.Provider

export function Dialog({ trigger, title, children }: { trigger: ReactElement; title: string; children: ReactNode }) {
  return (
    <DialogPrimitive.Root>
      <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-overlay" />
        <DialogPrimitive.Content className="dialog-content" aria-describedby={undefined}>
          <DialogPrimitive.Title>{title}</DialogPrimitive.Title>
          <DialogPrimitive.Close asChild><Button variant="icon" aria-label="Close dialog"><X /></Button></DialogPrimitive.Close>
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}

export function Dropdown({ trigger, children }: { trigger: ReactElement; children: ReactNode }) {
  return (
    <MenuPrimitive.Root>
      <MenuPrimitive.Trigger asChild>{trigger}</MenuPrimitive.Trigger>
      <MenuPrimitive.Portal><MenuPrimitive.Content className="dropdown" align="end" sideOffset={8}>{children}</MenuPrimitive.Content></MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  )
}

export const MenuItem = MenuPrimitive.Item
export const MenuLabel = MenuPrimitive.Label
