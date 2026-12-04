import { expect, test } from 'bun:test'

import { parseTarget } from './deploy-relay'

test('reads host:/path targets', () => {
  expect(parseTarget('homeserver:/srv/logit-relay\n')).toEqual({
    host: 'homeserver',
    path: '/srv/logit-relay',
  })
  expect(parseTarget('me@vps:/opt/logit/')).toEqual({ host: 'me@vps', path: '/opt/logit' })
  expect(parseTarget('/srv/logit-relay')).toBeNull()
  expect(parseTarget('vps:relative')).toBeNull()
})
