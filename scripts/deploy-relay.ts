// `bun run deploy:relay`: builds the phone app and ships it, with the relay, to your server,
// then restarts the relay only when its own code changed (the phones' links drop for a
// second and come back). Phones pick the new app up the next time they come to the front.
//
// Where: `LOGIT_RELAY_DEPLOY` or the git-ignored `.relay-deploy` file, as `ssh-host:/path`
// (the folder holding `dist-mobile/` and `relay/`; see relay/README.md). The systemd unit is
// `logit-relay`. `bun bump` runs it after a release when a target is set.
import { $ } from 'bun'

/** `host:/path` split, or null when it is not one. */
export function parseTarget(raw: string): { host: string; path: string } | null {
  const match = /^([^:\s]+):(\/\S*?)\/?$/.exec(raw.trim())
  return match === null ? null : { host: match[1], path: match[2] }
}

/** The configured target, or null when this checkout deploys nowhere. */
export async function deployTarget(): Promise<{ host: string; path: string } | null> {
  const file = Bun.file('.relay-deploy')
  const raw = process.env.LOGIT_RELAY_DEPLOY ?? ((await file.exists()) ? await file.text() : '')
  return raw.trim() === '' ? null : parseTarget(raw)
}

export async function deployRelay() {
  const target = await deployTarget()
  if (target === null) throw new Error('no target: set LOGIT_RELAY_DEPLOY or .relay-deploy')
  const { host, path } = target
  await $`bun run build:mobile`
  await $`rsync -az --delete dist-mobile/ ${`${host}:${path}/dist-mobile/`}`
  const relay = ['relay/server.ts', 'relay/rooms.ts']
  const changed = await $`rsync -az --itemize-changes ${relay} ${`${host}:${path}/relay/`}`.text()
  if (changed.trim() !== '') {
    await $`ssh ${host} sudo systemctl restart logit-relay`
    await $`echo relay restarted`
  }
  await $`ssh ${host} systemctl is-active logit-relay`
  await $`echo ${`phone app deployed to ${host}:${path}`}`
}

if (import.meta.main) await deployRelay()
