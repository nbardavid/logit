// Codex's side of the mock: the models `codex_models` gives.

const CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']

/** What `codex_models` answers: Codex's own list, as `codex.rs` shapes it. */
export const CODEX_MODELS = {
  models: [
    ['gpt-6.3-astra', 'GPT-6.3-Astra', 'Our most capable and intuitive model.'],
    ['gpt-6.2-astra', 'GPT-6.2-Astra', 'Previous generation model for complex coding.'],
    ['gpt-6.2-sol', 'GPT-6.2-Sol', 'Fast, go-to model for coding and everyday work.'],
    ['gpt-6.1-terra', 'GPT-6.1 Terra', 'Excels at visual understanding and computer use.'],
    ['gpt-6-luna', 'GPT-6-Luna', 'Fast and affordable model for easier tasks.'],
  ].map(([id, displayName, description]) => ({
    description,
    displayName,
    supportedEffortLevels: CODEX_EFFORTS,
    value: `codex:${id}`,
  })),
}
