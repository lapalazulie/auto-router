import { expect, test } from 'claude-code/testing'
import { busy, classify, duo, explicitModel, followUp, geminiFromCommand, geminiLabel, keepModel, lower, offReason, override } from './register'

test('lokale regelset: groet en bedankje naar haiku', () => {
  expect(classify('hoi')).toEqual({ model: 'haiku', effort: 'low', why: 'groet of bedankje' })
  expect(classify('Bedankt!').model).toBe('haiku')
  expect(classify('<system-reminder>\nx\n</system-reminder>\n\ngoedemorgen').model).toBe('haiku')
})

test('lokale regelset: code en debuggen naar opus high, zwaar werk naar xhigh', () => {
  expect(classify('fix de bug in register.ts')).toEqual({ model: 'opus', effort: 'high', why: 'code of debuggen' })
  expect(classify('Traceback (most recent call last): KeyError')).toMatchObject({ model: 'opus', effort: 'high' })
  expect(classify('waarom crasht mijn script?')).toMatchObject({ model: 'opus', effort: 'high' })
  expect(classify('refactor de hele sync-laag')).toMatchObject({ model: 'opus', effort: 'xhigh' })
  expect(classify('denk na over de architectuur van de app')).toMatchObject({ model: 'opus', effort: 'xhigh' })
})

test('lokale regelset: Gemini-werk en korte vragen naar sonnet medium', () => {
  expect(classify('zoek de openingstijden van de gemeente op')).toEqual({ model: 'sonnet', effort: 'medium', why: 'Gemini-werk aansturen' })
  expect(classify('vat deze pdf samen')).toMatchObject({ model: 'sonnet', effort: 'medium' })
  expect(classify('vertaal dit naar het Engels: tot morgen')).toMatchObject({ model: 'sonnet' })
  expect(classify('wanneer is de SOJP kerstmarkt?')).toEqual({ model: 'sonnet', effort: 'medium', why: 'korte vraag' })
})

test('lokale regelset: afweging, lange en meerstaps-verzoeken blijven op opus', () => {
  expect(classify('moet ik een tweede bedrijf starten?')).toMatchObject({ model: 'opus', effort: 'high' })
  expect(classify('zoek uit welke zorgverzekering het beste is')).toMatchObject({ model: 'opus' })
  expect(classify('doe dit:\n1. mail lezen\n2. antwoord opstellen\n3. agenda bijwerken')).toMatchObject({ model: 'opus', effort: 'high' })
  expect(classify('x'.repeat(1600))).toMatchObject({ model: 'opus', effort: 'high' })
  expect(classify('maak een caption voor mijn nieuwe reel over de Twentse midwinterhoorn')).toEqual({ model: 'opus', effort: 'high', why: 'standaard' })
})

test('Bravo Beveiliging is geen security-werk', () => {
  expect(classify('maak de factuur voor Bravo Beveiliging klaar')).toMatchObject({ effort: 'high' })
})

test('5 uur boven 80%: effort een stap lager, daarna of zonder data niet', () => {
  const nu = 1_800_000_000
  expect(busy({ five_hour: { used_percentage: 85, resets_at: nu + 600 } }, nu)).toBe(true)
  expect(busy({ five_hour: { used_percentage: 80, resets_at: nu + 600 } }, nu)).toBe(false)
  expect(busy({ five_hour: { used_percentage: 95, resets_at: nu - 1 } }, nu)).toBe(false)
  expect(busy(undefined, nu)).toBe(false)
  expect(lower({ model: 'opus', effort: 'xhigh', why: 'zwaar werk' })).toEqual({ model: 'opus', effort: 'high', why: 'zwaar werk, zuinig (5u > 80%)' })
  expect(lower({ model: 'haiku', effort: 'low', why: 'x' }).effort).toBe('low')
})

test('router uit bij AUTO_ROUTER_OFF of een expliciete --model, niet bij de desktop-app', () => {
  expect(offReason('1', '')).toBe('AUTO_ROUTER_OFF')
  expect(offReason('0', '')).toBeUndefined()
  expect(offReason(undefined, 'claude -p --model haiku --strict-mcp-config ok')).toBe('--model')
  expect(offReason(undefined, '/Users/x/.local/bin/claude -p --model=sonnet hoi')).toBe('--model')
  expect(offReason(undefined, 'claude -p hoi')).toBeUndefined()
  expect(explicitModel('claude --output-format stream-json --verbose --input-format stream-json --model=claude-opus-5-5 --effort=xhigh')).toBe(false)
  expect(explicitModel('claude --input-format stream-json --model=default')).toBe(false)
  expect(explicitModel('claude --model default')).toBe(false)
})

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

test('tekst met een backtick ervoor is geen Gemini-aanroep', () => {
  expect(geminiFromCommand("python3 - <<'EOF'\nnew = 'Antigravity Claude (`gem -a claude-sonnet-5-5-high`)'\nEOF")).toBeUndefined()
})

const opusHigh = { model: 'opus', effort: 'high' as const, why: 'code' }

test('kort vervolgbericht houdt de vorige keuze, een bedankje gaat naar haiku', () => {
  expect(followUp('ja', opusHigh)).toEqual({ model: 'opus', effort: 'high', why: 'vervolg: vorige keuze' })
  expect(followUp('Ingelogd', opusHigh)?.model).toBe('opus')
  expect(followUp('Neem scherm over', opusHigh)?.model).toBe('opus')
  expect(followUp('<system-reminder>\nx\n</system-reminder>\n\nja doe maar', opusHigh)?.model).toBe('opus')
  expect(followUp('Bedankt!', opusHigh)).toEqual({ model: 'haiku', effort: 'low', why: 'bedankje' })
  expect(followUp('ja', undefined)).toBeUndefined()
  expect(followUp('schrijf een uitgebreid plan voor de nieuwe website met alle paginas', opusHigh)).toBeUndefined()
})

test('midden in een opus-sessie wordt sonnet opus met dezelfde effort', () => {
  expect(keepModel({ model: 'sonnet', effort: 'low', why: 'simpel' }, opusHigh)).toEqual({ model: 'opus', effort: 'low', why: 'simpel (opus gehouden)' })
  expect(keepModel({ model: 'sonnet', effort: 'low', why: 'simpel' }, undefined).model).toBe('sonnet')
  expect(keepModel({ model: 'haiku', effort: 'low', why: 'groet' }, opusHigh).model).toBe('haiku')
})

test('+duo zet opus max en voegt de duo-instructie toe', () => {
  const d = duo('+duo moet ik een tweede bedrijf starten?')
  expect(d?.choice).toEqual({ model: 'opus', effort: 'max', why: 'duo' })
  expect(d?.rest.startsWith('[Duo-modus]')).toBe(true)
  expect(d?.rest.endsWith('moet ik een tweede bedrijf starten?')).toBe(true)
  expect(duo('+duo')).toBeUndefined()
  expect(duo('+duol x')).toBeUndefined()
  expect(duo('gewone vraag')).toBeUndefined()
})
