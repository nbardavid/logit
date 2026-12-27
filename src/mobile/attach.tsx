// Pictures from the phone (its library, its camera, its files) into a prompt: the button that
// asks for them, and what it says while they are read or when one can't be.
import { ImagePlusIcon } from 'lucide-react'
import { useRef, useState } from 'react'

import { IconButton } from '@/components/ui/icon-button'
import { Input } from '@/components/ui/input'
import { Swap } from '@/lib/presence'

import type { Image } from '../chat/model'

import { readImage } from '../app/pasted-images'
import { Dot } from '../app/status-dot'

export function AttachButton({
  disabled = false,
  onFailed,
  onImages,
}: {
  disabled?: boolean
  onImages: (images: Image[]) => void
  /** Why some could not be added; null once a new pick starts. */
  onFailed: (reason: string | null) => void
}) {
  const field = useRef<HTMLInputElement>(null)
  const [reading, setReading] = useState(false)
  const add = async (input: HTMLInputElement) => {
    const files = [...(input.files ?? [])]
    if (files.length === 0) return
    onFailed(null)
    setReading(true)
    // One at a time: a dozen photos opened together is more than a phone's memory takes.
    const read: Image[] = []
    for (const file of files)
      await readImage(file).then(
        (image) => read.push(image),
        () => {}
      )
    // Emptied only now: until then a new build does not reload the page over them (`fresh.ts`).
    input.value = ''
    setReading(false)
    if (read.length > 0) onImages(read)
    const lost = files.length - read.length
    if (lost > 0) onFailed(lost === 1 ? 'One image can’t be read' : `${lost} images can’t be read`)
  }
  return (
    <>
      <IconButton
        label={reading ? 'Adding images' : 'Add images'}
        size="icon-send"
        variant="touch"
        tip={false}
        disabled={disabled || reading}
        className="disabled:opacity-100"
        onClick={() => field.current?.click()}
      >
        <Swap on={reading} className="text-muted-foreground grid place-items-center">
          {reading ? <Dot tone="working" /> : <ImagePlusIcon />}
        </Swap>
      </IconButton>
      <Input
        ref={field}
        type="file"
        accept="image/*"
        multiple
        tabIndex={-1}
        aria-label="Images"
        className="hidden"
        onChange={(e) => void add(e.currentTarget)}
      />
    </>
  )
}
