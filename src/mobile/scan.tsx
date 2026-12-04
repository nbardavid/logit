// The phone's first screens: pairing with the Mac (its code scanned with the camera), and on
// iOS in Safari the step that puts the app on the Home Screen.
import { CameraOffIcon, ShareIcon, SquarePlusIcon, XIcon } from 'lucide-react'
import { type ReactNode, useEffect, useRef, useState } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** The app's mark, as on the Home Screen. */
function Mark() {
  return (
    <img
      src="/icon-192.png"
      alt=""
      className="size-16 rounded-[15px] shadow-[0_0_0_1px_rgb(0_0_0/0.08),0_1px_3px_rgb(0_0_0/0.06)]"
    />
  )
}

/** A first-run screen: the mark, a title, what to do, and its button at the thumb. */
function Welcome({
  action,
  children,
  title,
}: {
  title: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="pt-safe pb-safe animate-in fade-in flex h-full flex-col px-6 duration-200">
      <div className="flex flex-1 flex-col items-center justify-center gap-5 text-center">
        <Mark />
        <div className="flex flex-col gap-2">
          <h1 className="text-foreground text-[22px] leading-7 font-semibold tracking-[-0.01em]">
            {title}
          </h1>
          <div className="text-muted-foreground mx-auto max-w-[320px] text-[15px] text-balance leading-[22px]">
            {children}
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-2 pb-2">{action}</div>
    </div>
  )
}

/** The big touch button of these screens. */
const BIG = 'h-12 w-full rounded-xl text-[17px] font-semibold'

type Camera =
  | { kind: 'off' }
  | { kind: 'starting' }
  | { kind: 'on' }
  | { kind: 'error'; message: string }

const cameraError = (error: unknown) => {
  const name = error instanceof DOMException ? error.name : ''
  if (name === 'NotAllowedError')
    return 'The camera is off for this app. Allow it in Settings, then try again.'
  if (name === 'NotFoundError') return 'This device has no camera.'
  return 'The camera could not start.'
}

/**
 * Not paired (or no longer): open logit's Settings › Mobile on the Mac and scan its code. The
 * camera fills the screen while it looks; a code that is not logit's says so and keeps looking.
 */
export function Scan({ onCode }: { onCode: (url: string) => Promise<void> }) {
  const [camera, setCamera] = useState<Camera>({ kind: 'off' })
  const [wrong, setWrong] = useState<string | null>(null)
  const video = useRef<HTMLVideoElement>(null)
  const scanning = camera.kind === 'starting' || camera.kind === 'on'

  useEffect(() => {
    if (!scanning) return
    let live = true
    let stream: MediaStream | null = null
    let frame = 0
    const canvas = document.createElement('canvas')
    const context = canvas.getContext('2d', { willReadFrequently: true })
    let busy = false
    const look = async () => {
      const el = video.current
      if (!live || !el || !context) return
      if (el.readyState >= el.HAVE_ENOUGH_DATA && !busy) {
        // A third of the full frame is plenty for a code held up to a screen.
        const scale = Math.min(1, 640 / Math.max(el.videoWidth, el.videoHeight))
        canvas.width = Math.round(el.videoWidth * scale)
        canvas.height = Math.round(el.videoHeight * scale)
        context.drawImage(el, 0, 0, canvas.width, canvas.height)
        const image = context.getImageData(0, 0, canvas.width, canvas.height)
        const { default: jsQR } = await import('jsqr')
        const found = jsQR(image.data, image.width, image.height, {
          inversionAttempts: 'dontInvert',
        })
        if (found !== null && live) {
          busy = true
          try {
            await onCode(found.data)
            return
          } catch {
            setWrong('This is not a logit code. Scan the one in Settings › Mobile.')
          }
          busy = false
        }
      }
      if (live) frame = requestAnimationFrame(() => void look())
    }
    navigator.mediaDevices
      .getUserMedia({ audio: false, video: { facingMode: 'environment' } })
      .then(async (s) => {
        stream = s
        if (!live) return
        const el = video.current
        if (!el) return
        el.srcObject = s
        await el.play()
        setCamera({ kind: 'on' })
        frame = requestAnimationFrame(() => void look())
      })
      .catch((error: unknown) => {
        if (live) setCamera({ kind: 'error', message: cameraError(error) })
      })
    return () => {
      live = false
      cancelAnimationFrame(frame)
      for (const track of stream?.getTracks() ?? []) track.stop()
    }
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- one camera per scan
  }, [scanning])

  if (scanning)
    return (
      <div className="animate-in fade-in fixed inset-0 bg-black duration-200">
        <video
          ref={video}
          playsInline
          muted
          className={cn(
            'absolute inset-0 size-full object-cover transition-opacity duration-200',
            camera.kind === 'on' ? 'opacity-100' : 'opacity-0'
          )}
        />
        {/* The square to aim at: the code reads anywhere in the frame, it only guides. */}
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="size-[248px] rounded-[28px] shadow-[0_0_0_200vmax_rgb(0_0_0/0.45)] ring-2 ring-white/90" />
        </div>
        <div className="pt-safe absolute inset-x-0 top-0 flex justify-end px-3">
          <button
            type="button"
            aria-label="Cancel"
            className="mt-2 grid size-11 place-items-center rounded-full bg-black/40 text-white backdrop-blur-md"
            onClick={() => {
              setWrong(null)
              setCamera({ kind: 'off' })
            }}
          >
            <XIcon className="size-5" />
          </button>
        </div>
        <div className="pb-safe absolute inset-x-0 bottom-0 flex flex-col items-center gap-1 px-6 pb-6 text-center text-white">
          <span className="text-[17px] font-semibold">Scan the code on your Mac</span>
          <span className={cn('text-[15px] text-white/75', wrong !== null && 'text-[#ffb4a8]')}>
            {wrong ?? 'logit › Settings › Mobile'}
          </span>
        </div>
      </div>
    )

  return (
    <Welcome
      title="Pair with your Mac"
      action={
        <Button
          className={BIG}
          onClick={() => {
            setWrong(null)
            setCamera({ kind: 'starting' })
          }}
        >
          Scan
        </Button>
      }
    >
      {camera.kind === 'error' ? (
        <span className="text-critical-ink inline-flex items-start gap-2 text-left">
          <CameraOffIcon className="mt-[3px] size-4 flex-none" />
          {camera.message}
        </span>
      ) : (
        <>
          Open <span className="text-foreground font-medium">logit › Settings › Mobile</span> and
          scan the code.
        </>
      )}
    </Welcome>
  )
}

/** One step of the install: its number, its words and the icon Safari shows for it. */
function Step({ children, n }: { n: number; children: ReactNode }) {
  return (
    <li className="flex min-h-11 items-center gap-3 text-left">
      <span className="bg-active text-foreground grid size-7 flex-none place-items-center rounded-full text-[13px] font-semibold tabular-nums">
        {n}
      </span>
      <span className="text-foreground flex flex-wrap items-center gap-x-1.5 text-[15px] leading-[22px]">
        {children}
      </span>
    </li>
  )
}

const ICON_CHIP =
  'border-border bg-background inline-grid size-7 place-items-center rounded-md border align-middle text-[#007aff]'

/**
 * The Mac's code opened in Safari on an iPhone: notifications and the full screen need the app
 * on the Home Screen, whose storage is its own, so pairing happens there. Safari's Share menu
 * does it; nothing is paired here.
 */
export function AddToHome() {
  return (
    <Welcome title="Add logit to your Home Screen">
      <p className="mb-6">From the Home Screen, logit opens full screen and can notify you.</p>
      <ol className="mx-auto flex w-fit flex-col gap-2">
        <Step n={1}>
          Tap
          <span className={ICON_CHIP} aria-label="Share">
            <ShareIcon className="size-4" strokeWidth={2} />
          </span>
          below
        </Step>
        <Step n={2}>
          Choose
          <span className={ICON_CHIP} aria-hidden="true">
            <SquarePlusIcon className="size-4" strokeWidth={2} />
          </span>
          <span className="font-medium">Add to Home Screen</span>
        </Step>
      </ol>
      <p className="mt-6">Then open logit from your Home Screen and scan the code again.</p>
    </Welcome>
  )
}
