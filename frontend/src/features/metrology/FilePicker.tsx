import { FileUp } from 'lucide-react'
import { useId, useRef } from 'react'
import type { ReactNode } from 'react'
import { Button } from '../../components/ui/controls'

export function FilePicker({ kind, fileName, accept, disabled, help, status, drop, onSelect, onRemove }: {
  kind: 'JSON' | 'CSV'
  fileName?: string
  accept: string
  disabled?: boolean
  help: ReactNode
  status?: ReactNode
  drop?: boolean
  onSelect: (files: FileList) => void
  onRemove: () => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const picker = useRef<HTMLButtonElement>(null)
  const helpId = useId()
  return <div className="metrology-file-picker" onDragOver={drop ? event => event.preventDefault() : undefined}
    onDrop={drop ? event => {
      event.preventDefault()
      if (!disabled) onSelect(event.dataTransfer.files)
    } : undefined}>
    <input ref={input} hidden type="file" accept={accept} aria-label={kind + ' file'} disabled={disabled}
      onChange={event => {
        const { files } = event.currentTarget
        if (files?.length) onSelect(files)
        event.currentTarget.value = ''
      }} />
    <div id={helpId}>{help}</div>
    <div role="status" className="metrology-file-status">{fileName && <>
      {status}
      <span className="mono metrology-filename">{fileName}</span>
    </>}</div>
    <div className="metrology-actions">
      <Button ref={picker} variant="secondary" disabled={disabled} aria-describedby={helpId}
        onClick={() => input.current?.click()}><FileUp aria-hidden="true" />{fileName ? 'Replace file' : `Choose ${kind} file`}</Button>
      {fileName && <Button variant="quiet" disabled={disabled} aria-describedby={helpId} onClick={() => {
        onRemove()
        picker.current?.focus()
      }}>Remove file</Button>}
    </div>
  </div>
}
