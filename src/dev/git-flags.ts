// What staging, unstaging and discarding do to the preview's files.
import type { FileChange } from '../app/use-git'

import { GIT_STATUS } from './fixtures'

export function setGitFlags(path: string, files: string[] | 'all', patch: Partial<FileChange>) {
  for (const f of GIT_STATUS[path] ?? []) {
    if (files === 'all' || files.includes(f.path)) Object.assign(f, patch)
  }
}
