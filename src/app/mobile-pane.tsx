import { invoke } from '@tauri-apps/api/core'
import { CheckIcon, QrCodeIcon, XIcon } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'

import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

import { Switch, TextField } from './settings-controls'

const groupTitle = 'text-label mb-2 px-1 text-xs font-medium'
const cardClass = 'bg-background divide-y overflow-hidden rounded-lg border'
const rowClass = 'flex min-h-11 items-center justify-between gap-6 px-4 py-2.5'
const groupFoot = 'text-faint mt-2 px-1 text-xs'
const fieldError = 'text-critical-ink text-xs wrap-anywhere'

interface Phone {
  id: string
  name: string
  addedAt: number
  lastSeen: number | null
}
interface Status {
  relay: string | null
  awake: boolean
  devices: Phone[]
}
interface Pairing {
  url: string
  svg: string
  expiresAt: number
}

const LOCAL = /^http:\/\/(localhost|127\.0\.0\.1):\d+$/

/** Why a relay address cannot be used, or null: https only, local http with a port for dev. */
export function relayError(url: string): string | null {
  const v = url.trim().replace(/\/$/, '')
  if (v === '') return null
  if (LOCAL.test(v)) return null
  if (/^https:\/\/[^/\s#?]+$/.test(v)) return null
  return v.startsWith('https://')
    ? 'Use the address alone, without a path.'
    : 'The address must start with https://'
}

/** The pairing token a code's URL carries (`…/#p=<room>.<host key>.<token>`). */
export const pairToken = (url: string) => url.slice(url.lastIndexOf('.') + 1)

/** When a phone last talked, in a few words: `Last seen 12 min ago`. */
export function lastSeenLabel(ms: number | null, now: number): string {
  if (ms === null) return 'Never connected'
  const min = Math.floor(Math.max(0, now - ms) / 60_000)
  if (min < 1) return 'Last seen just now'
  if (min < 60) return `Last seen ${min} min ago`
  const h = Math.floor(min / 60)
  if (h < 24) return `Last seen ${h} h ago`
  const d = Math.floor(h / 24)
  return `Last seen ${d} ${d === 1 ? 'day' : 'days'} ago`
}

const clock = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** Remove, asked twice, in place. */
function RemovePhone({ onRemove }: { onRemove: () => void }) {
  const [armed, setArmed] = useState(false)
  return (
    <Button
      variant="ghost"
      size="sm"
      className={cn(armed && 'text-critical-ink hover:text-critical-ink')}
      onBlur={() => setArmed(false)}
      onMouseLeave={() => setArmed(false)}
      onClick={() => (armed ? onRemove() : setArmed(true))}
    >
      <span key={String(armed)} className="animate-in fade-in duration-120 ease-out">
        {armed ? 'Remove phone?' : 'Remove'}
      </span>
    </Button>
  )
}

/** The QR, its countdown, and "Paired" once a new phone shows in the list. */
function PairCard({ paired, pairing }: { paired: boolean; pairing: Pairing }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(t)
  }, [])
  const left = pairing.expiresAt - now
  return (
    <div className="animate-in fade-in flex flex-col items-center gap-3 px-4 py-5 duration-150 ease-out">
      {paired && (
        <div className="flex size-44 flex-col items-center justify-center gap-2">
          <CheckIcon className="size-6" />
          <span className="text-sm">Paired</span>
        </div>
      )}
      {!paired && left > 0 && (
        <>
          <div
            role="img"
            aria-label="Pairing QR code"
            className="size-44 [&>svg]:size-full"
            dangerouslySetInnerHTML={{ __html: pairing.svg }}
          />
          <div className="flex flex-col items-center gap-0.5">
            <span className="text-sm">Scan with your phone&apos;s camera</span>
            <span className="text-faint text-xs tabular-nums">Valid for {clock(left)}</span>
          </div>
        </>
      )}
      {!paired && left <= 0 && (
        <span className="text-muted-foreground text-sm">This code expired.</span>
      )}
    </div>
  )
}

/** Settings › Mobile: the relay, pairing a phone, the phones paired, keeping the Mac awake. */
export function MobilePane() {
  const [status, setStatus] = useState<Status | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [pairing, setPairing] = useState<Pairing | null>(null)
  const [paired, setPaired] = useState(false)
  const [base, setBase] = useState(0)
  const reload = useCallback(
    () =>
      invoke<Status>('mobile_status')
        .then(setStatus)
        .catch(() => {}),
    []
  )
  useEffect(() => void reload(), [reload])
  // While a code is shown, look for the phone that scans it.
  const showing = pairing !== null && !paired
  useEffect(() => {
    if (!showing) return
    const t = setInterval(() => void reload(), 2000)
    return () => clearInterval(t)
  }, [showing, reload])
  const count = status?.devices.length ?? 0
  useEffect(() => {
    if (showing && count > base) setPaired(true)
  }, [showing, count, base])
  useEffect(() => {
    if (!paired) return
    const t = setTimeout(() => setPairing(null), 2500)
    return () => clearTimeout(t)
  }, [paired])
  useEffect(() => {
    if (pairing === null || paired) return
    const t = setTimeout(() => setPairing(null), Math.max(0, pairing.expiresAt - Date.now()) + 3000)
    return () => clearTimeout(t)
  }, [pairing, paired])

  const setRelay = (url: string) => {
    const bad = relayError(url)
    setError(bad)
    if (bad !== null) return
    setStatus((s) => s && { ...s, relay: url.trim().replace(/\/$/, '') })
    invoke('mobile_set_relay', { url })
      .catch((error_: unknown) => setError(String(error_)))
      .finally(() => void reload())
  }
  const pair = () => {
    setError(null)
    setPaired(false)
    setBase(count)
    invoke<Pairing>('mobile_pair')
      .then(setPairing)
      .catch((error_: unknown) => setError(String(error_)))
  }
  const cancel = () => {
    // The code pairs nothing once closed, not for the rest of its five minutes.
    if (pairing !== null)
      void invoke('mobile_cancel_pair', { token: pairToken(pairing.url) }).catch(() => {})
    setPairing(null)
  }
  if (status === null) return null
  const hasRelay = status.relay !== null && status.relay !== ''
  const now = Date.now()
  return (
    <div className="flex flex-col gap-8">
      <section>
        <h2 className={groupTitle}>Relay</h2>
        <div className={cardClass}>
          <div className={rowClass}>
            <span className="text-sm">Relay address</span>
            <TextField
              label="Relay address"
              mono
              placeholder="https://relay.example.com"
              value={status.relay ?? ''}
              onChange={setRelay}
            />
          </div>
        </div>
        {error !== null && <div className={cn(fieldError, 'mt-2 px-1')}>{error}</div>}
        {!hasRelay && <p className={groupFoot}>Run your own relay: see relay/README.md</p>}
      </section>
      {hasRelay && (
        <section>
          <h2 className={groupTitle}>Phones</h2>
          <div className={cardClass}>
            {status.devices.map((d) => (
              <div key={d.id} className={rowClass}>
                <div className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-sm">{d.name === '' ? 'New phone' : d.name}</span>
                  <span className="text-muted-foreground text-xs">
                    {lastSeenLabel(d.lastSeen, now)}
                  </span>
                </div>
                <RemovePhone
                  onRemove={() => {
                    setStatus((s) => s && { ...s, devices: s.devices.filter((p) => p.id !== d.id) })
                    void invoke('mobile_remove', { id: d.id }).finally(() => void reload())
                  }}
                />
              </div>
            ))}
            {pairing !== null && <PairCard paired={paired} pairing={pairing} />}
            <div className={rowClass}>
              <span className="text-muted-foreground text-sm">
                {count === 0 ? 'No phone paired yet' : 'Another phone'}
              </span>
              <Button variant="outline" size="sm" onClick={showing ? cancel : pair}>
                {showing ? <XIcon /> : <QrCodeIcon />}
                {showing ? 'Cancel' : 'Pair a phone'}
              </Button>
            </div>
          </div>
          <p className={groupFoot}>
            Phones reach this Mac through your relay, end to end encrypted. Run the relay on a
            server you control: it serves the phone app.
          </p>
        </section>
      )}
      {hasRelay && (
        <section>
          <h2 className={groupTitle}>Availability</h2>
          <div className={cardClass}>
            <div className={rowClass}>
              <span className="text-sm">Stay awake while plugged in</span>
              <Switch
                checked={status.awake}
                label="Stay awake while plugged in"
                onChange={(on) => {
                  setStatus((s) => s && { ...s, awake: on })
                  void invoke('mobile_set_awake', { on }).finally(() => void reload())
                }}
              />
            </div>
          </div>
          <p className={groupFoot}>So a phone can reach this Mac when you are away from it.</p>
        </section>
      )}
    </div>
  )
}
