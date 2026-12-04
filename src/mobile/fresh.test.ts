import { expect, test } from 'bun:test'

import { entryScript, isNewBuild } from './fresh'

const page = (src: string) =>
  `<!doctype html><head><script type="module" crossorigin src="${src}"></script></head>`

test('reads the entry script of a built page', () => {
  expect(entryScript(page('/assets/index-abc.js'))).toBe('/assets/index-abc.js')
  expect(entryScript('<html></html>')).toBeNull()
})

test('a new build only when the entry changed', () => {
  expect(isNewBuild(page('/assets/index-new.js'), '/assets/index-old.js')).toBe(true)
  expect(isNewBuild(page('/assets/index-old.js'), '/assets/index-old.js')).toBe(false)
  expect(isNewBuild('<html>relay error</html>', '/assets/index-old.js')).toBe(false)
  expect(isNewBuild(page('/assets/index-new.js'), null)).toBe(false)
})
