import { expect, test } from 'claude-code/testing'
import { geminiFromCommand, geminiLabel, override } from './register'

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

test('Gemini-aanroepen in Bash worden herkend met model', () => {
  expect(geminiFromCommand('gem -f a.pdf -o out.md "vat samen"')).toBe('gemini-4-neon-high')
  expect(geminiFromCommand('~/.local/bin/gem -a claude-opus-5-5-high "denk na"')).toBe('claude-opus-5-5-high')
  expect(geminiFromCommand('gem -w "x"')).toBe('gemini-4-hydrogen')
  expect(geminiFromCommand('gem -i -o beeld.jpg "een kat"')).toBe('nano-banana')
  expect(geminiFromCommand('cd x && agy -p "hoi" --model gemini-4-carbon-low')).toBe('gemini-4-carbon-low')
  expect(geminiFromCommand('gemcli-safe chat "hoi" -m gemini-4-hydrogen -o x')).toBe('gemini-4-hydrogen')
  expect(geminiFromCommand('agy models')).toBeUndefined()
  expect(geminiFromCommand('gemcli-safe guard-status')).toBeUndefined()
  expect(geminiFromCommand('tegoed --snel')).toBeUndefined()
  expect(geminiFromCommand('git commit -m "gem fix"')).toBeUndefined()
  expect(geminiFromCommand('ls ~/.gemini')).toBeUndefined()
})

test('label: model en effort leesbaar', () => {
  expect(geminiLabel('gemini-4-neon-high')).toBe('gemini neon · high')
  expect(geminiLabel('gemini-4-hydrogen')).toBe('gemini hydrogen')
  expect(geminiLabel('claude-opus-5-5-high')).toBe('opus (google) · high')
  expect(geminiLabel('nano-banana')).toBe('gemini beeld')
})
