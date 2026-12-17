import { invoke } from '@tauri-apps/api/core'
import { useEffect, useState } from 'react'

import { parseCommands, type SlashCommand } from '../chat/model'
import { FALLBACK_MODELS, type ModelInfo, parseModels } from '../model/agents'

const KEY = 'logit.models'
const CODEX_KEY = 'logit.codexModels'

/** Codex's models as it last listed them (`codex_models`): none when it is not installed. */
function cachedCodex(): ModelInfo[] {
  try {
    const raw = localStorage.getItem(CODEX_KEY)
    return raw === null ? [] : parseModels(raw)
  } catch {
    return []
  }
}

interface Offer {
  models: ModelInfo[]
  /** Claude's `/` commands from `$HOME`, for a chat that has not answered yet. */
  commands: SlashCommand[]
}

function parse(json: string): Offer {
  const answer = JSON.parse(json) as { commands?: unknown } | null
  return { commands: parseCommands(answer?.commands), models: parseModels(json) }
}

function cached(): Offer {
  // The last answer Claude Code gave, so the pickers are right before it answers again.
  try {
    const raw = localStorage.getItem(KEY)
    const offer = raw === null ? { commands: [], models: [] } : parse(raw)
    return offer.models.length > 0 ? offer : { ...offer, models: FALLBACK_MODELS }
  } catch {
    return { commands: [], models: FALLBACK_MODELS }
  }
}

/** The models and commands Claude Code offers, then Codex's models, asked once per launch. */
export function useModels() {
  const [offer, setOffer] = useState(cached)
  const [codex, setCodex] = useState(cachedCodex)
  useEffect(() => {
    // A Codex the user removed takes its models with it: the rail then says how to get it.
    const ask = () =>
      void invoke<string>('codex_models')
        .then((json) => {
          setCodex(parseModels(json))
          localStorage.setItem(CODEX_KEY, json)
        })
        .catch(() => {
          setCodex([])
          localStorage.removeItem(CODEX_KEY)
        })
    const timer = setTimeout(ask, cachedCodex().length === 0 ? 0 : 6000)
    return () => clearTimeout(timer)
  }, [])
  useEffect(() => {
    const ask = () =>
      void invoke<string>('claude_models')
        .then((json) => {
          const answer = parse(json)
          if (answer.models.length === 0) return
          setOffer(answer)
          try {
            localStorage.setItem(KEY, json)
          } catch {
            // The cache only saves a fallback list on the next launch.
          }
        })
        .catch(() => {})
    // It boots a whole Claude Code: with last launch's answer in hand, it waits until the
    // window and its chat are up instead of competing with them.
    const timer = setTimeout(ask, cached().models === FALLBACK_MODELS ? 0 : 5000)
    return () => clearTimeout(timer)
  }, [])
  return { commands: offer.commands, models: [...offer.models, ...codex] }
}
