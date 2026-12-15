import { expect, test } from 'claude-code/testing'
import { override } from './register'

test('prefix kiest model en effort en wordt van de prompt gehaald', () => {
  expect(override('+max fix deze bug')).toEqual({
    choice: { model: 'opus', effort: 'max', why: 'handmatig' },
    rest: 'fix deze bug',
  })
  expect(override('+opus xhigh refactor dit')?.choice).toEqual({ model: 'opus', effort: 'xhigh', why: 'handmatig' })
  expect(override('+sonnet/low wat is 2+2')?.choice).toEqual({ model: 'sonnet', effort: 'low', why: 'handmatig' })
  expect(override('+haiku hoi')?.choice).toEqual({ model: 'haiku', effort: 'high', why: 'handmatig' })
  expect(override('  +XHIGH  check dit')).toEqual({
    choice: { model: 'opus', effort: 'xhigh', why: 'handmatig' },
    rest: 'check dit',
  })
})

test('geen override bij gewone tekst, onbekende woorden of een lege prompt', () => {
  expect(override('gewone prompt')).toBeUndefined()
  expect(override('+belangrijk lees dit')).toBeUndefined()
  expect(override('+max')).toBeUndefined()
  expect(override('+opus sonnet doe x')).toBeUndefined()
  expect(override('+max max doe x')).toBeUndefined()
  expect(override('+maximaal doe x')).toBeUndefined()
})

test('een uitroepteken is geen override meer (bash-modus)', () => {
  expect(override('!max doe x')).toBeUndefined()
})

test('systeemmeldingen vóór de prompt blijven staan en blokkeren de prefix niet', () => {
  const reminder = '<system-reminder>\nAn MCP server did not start.\n</system-reminder>\n\n'
  expect(override(reminder + '+max zeg hoi')).toEqual({
    choice: { model: 'opus', effort: 'max', why: 'handmatig' },
    rest: reminder + 'zeg hoi',
  })
  expect(override(reminder + 'gewone prompt')).toBeUndefined()
})
