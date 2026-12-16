import type { ModelEffort, Register } from 'claude-code'

type Choice = { model: string; effort: ModelEffort; why: string }

const MODELS: Record<string, string> = {
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
}
const EFFORTS: readonly ModelEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']

// Kwaliteit boven kosten: bij twijfel of fouten altijd het sterkste model.
const FALLBACK: Choice = { model: 'opus', effort: 'high', why: 'standaard (geen oordeel)' }

const ROUTER = `Je bent een router voor een AI-codeerassistent. Kies voor het verzoek hieronder het model en effort-niveau dat het JUISTE, volledige antwoord oplevert. Kwaliteit gaat voor: kies alleen een lichter model of lagere effort als dat de kwaliteit aantoonbaar niet raakt.

Modellen:
- opus: het sterkste model. Standaard voor alles met code, analyse, schrijven, plannen, debuggen, onderzoek, of meerdere stappen.
- sonnet: alleen voor eenvoudige, eenduidige vragen of kleine bewerkingen waar elk sterk model hetzelfde juiste antwoord geeft.
- haiku: alleen voor een groet of bedankje waar geen werk op volgt. Een bevestiging ("ja", "doe maar", "gedaan", "ingelogd") zet een taak voort: kies dan wat die taak nodig heeft.

Effort (hoe diep het model nadenkt):
- low: triviaal
- medium: eenvoudig
- high: normaal werk (standaard bij twijfel)
- xhigh: lastig: lastige bugs, architectuur, meerstaps-taken, subtiele logica
- max: zeer moeilijk: wiskunde/bewijzen, security, grote refactors, kritieke correctheid

Twijfel je? Kies hoger. Antwoord met ALLEEN JSON: {"model":"opus|sonnet|haiku","effort":"low|medium|high|xhigh|max","why":"max 8 woorden"}`

// Handmatige override: prompt begint met "+" plus model en/of effort,
// bijv. "+max", "+opus xhigh", "+sonnet". Ontbreekt het model, dan opus;
// ontbreekt de effort, dan high. Onbekende woorden ("+belangrijk") laten de prompt ongemoeid.
const WORD = '(opus|sonnet|haiku|low|medium|high|xhigh|max)'
const OVERRIDE = new RegExp(`^\\+\\s*${WORD}(?:[\\s/·,]+${WORD})?(?=\\s|$)`, 'i')

// De app kan systeemmeldingen (<system-reminder>…) vóór de getypte tekst zetten;
// die slaan we over bij het zoeken naar de prefix en laten we daarna staan.
const LEAD = /^(?:\s*<system-reminder>[\s\S]*?<\/system-reminder>)*\s*/

// Gemini-gebruik herkennen: gem, agy, gemcli(-safe) in Bash en de gemini-web-mcp-tools.
const AGY_DEFAULT = 'gemini-4-neon-high' // wat agy zonder --model gebruikt
const BRIDGE_DEFAULT = 'gemini-4-hydrogen' // standaard van de oude brug
// Geen backtick als begin: `gem -a …` in gewone tekst (bijv. een heredoc) is geen aanroep.
const CLI = /(?:^|[\s;&|(])(?:\S*\/)?(gem|agy|gemcli-safe|gemcli)(?=\s|$)([^;&|\n`]*)/

function flag(args: string, ...names: string[]): string | undefined {
  for (const n of names) {
    const m = args.match(new RegExp(`(?:^|\\s)${n}(?:=|\\s+)["']?([\\w.-]+)`))
    if (m) return m[1]
  }
  return undefined
}

/** Welk Gemini-model een Bash-commando aanroept, of undefined als het geen Gemini is. */
export function geminiFromCommand(cmd: string): string | undefined {
  const m = cmd.match(CLI)
  if (!m) return undefined
  const [, bin, args = ''] = m
  if (/^\s*(models|login|--help|-h)\b/.test(args) || /^\s*(guard-status|limits)\b/.test(args)) return undefined
  if (bin === 'gem') {
    if (/(?:^|\s)-i(?=\s)/.test(args)) return 'nano-banana'
    if (/(?:^|\s)-w(?=\s)/.test(args)) return flag(args, '-m') ?? BRIDGE_DEFAULT
    return flag(args, '-a') ?? AGY_DEFAULT
  }
  if (bin === 'agy') return flag(args, '--model') ?? AGY_DEFAULT
  return flag(args, '-m', '--model') ?? BRIDGE_DEFAULT
}

/** "gemini-4-neon-high" → "gemini neon · high"; "claude-opus-5-5-high" → "opus (google) · high". */
export function geminiLabel(model: string): string {
  const m = model.match(/^(.*?)-(low|medium|high|xhigh)$/)
  const base = m ? m[1] : model
  const effort = m ? m[2] : undefined
  let name = base.replace(/^gemini-\d+(?:\.\d+)?-/, 'gemini ').replace(/^gemini-/, 'gemini ')
  const claude = base.match(/^claude-(opus|sonnet|haiku)/)
  if (claude) name = `${claude[1]} (google)`
  if (model === 'nano-banana') name = 'gemini beeld'
  return effort ? `${name} · ${effort}` : name
}

function addModel(list: string[], model: string): string[] {
  return list.includes(model) ? list : [...list, model]
}

/** De statusregel: "auto: opus · high  +  gemini neon · high". */
export function statusText(shown: string, gem: string[]): string | undefined {
  const g = gem.length ? `${shown ? '  +  ' : ''}${gem.map(geminiLabel).join(', ')}` : ''
  return shown + g || undefined
}

export function override(text: string): { choice: Choice; rest: string } | undefined {
  const lead = text.match(LEAD)?.[0] ?? ''
  const body = text.slice(lead.length)
  const m = body.match(OVERRIDE)
  if (!m) return undefined
  let model: string | undefined
  let effort: ModelEffort | undefined
  for (const w of [m[1], m[2]].filter((x): x is string => !!x).map(x => x.toLowerCase())) {
    if (w in MODELS && !model) model = w
    else if (EFFORTS.includes(w as ModelEffort) && !effort) effort = w as ModelEffort
    else return undefined
  }
  const after = body.slice(m[0].length).trim()
  if (after === '') return undefined
  return {
    choice: { model: model ?? 'opus', effort: effort ?? 'high', why: 'handmatig' },
    rest: lead.trim() ? lead + after : after,
  }
}

// Duo-modus: "+duo <vraag>" laat Claude (opus · max) in rondes sparren met Gemini op het hoogste niveau.
const DUO = /^\+\s*duo(?=\s|$)/i
export const DUO_SKILL = '~/AI-brein/.agents/skills/duo-onderzoek/SKILL.md'

export function duo(text: string): { choice: Choice; rest: string } | undefined {
  const lead = text.match(LEAD)?.[0] ?? ''
  const body = text.slice(lead.length)
  const m = body.match(DUO)
  if (!m) return undefined
  const after = body.slice(m[0].length).trim()
  if (after === '') return undefined
  const instr = `[Duo-modus] Lees eerst ${DUO_SKILL} en volg die: denk zelf op het hoogste niveau na en spar in rondes met Gemini op het hoogste niveau voordat je antwoordt.\n\n`
  return {
    choice: { model: 'opus', effort: 'max', why: 'duo' },
    rest: (lead.trim() ? lead : '') + instr + after,
  }
}

// Een kort vervolgbericht ("ja", "Ingelogd", "gedaan", "neem scherm over") zet de vorige taak voort.
// De router ziet alleen dit bericht en vond zulke berichten triviaal, waardoor haiku echt werk deed.
// Daarom houden we dan de vorige keuze. Alleen een los bedankje gaat naar haiku.
const FOLLOW_UP_MAX = 60
const THANKS = /^(bedankt|dank ?je( wel)?|dankjewel|dank u( wel)?|thanks|thank you|thx|merci)[\s!.,]*$/i

export function followUp(text: string, lastWork: Choice | undefined): Choice | undefined {
  if (!lastWork) return undefined
  const body = text.replace(LEAD, '').trim()
  if (body === '' || body.length > FOLLOW_UP_MAX) return undefined
  if (THANKS.test(body)) return { model: 'haiku', effort: 'low', why: 'bedankje' }
  return { ...lastWork, why: 'vervolg: vorige keuze' }
}

// Midden in een sessie niet naar sonnet wisselen: de hele context moet dan opnieuw de cache in.
// Gemeten (9-16 dec 2026): sonnet-beurten kostten zo samen meer dan dezelfde beurten op opus.
// Opus met de effort die de router koos is dan beter en goedkoper.
export function keepModel(choice: Choice, lastWork: Choice | undefined): Choice {
  if (lastWork && lastWork.model === 'opus' && choice.model === 'sonnet') {
    return { ...choice, model: 'opus', why: `${choice.why} (opus gehouden)`.trim() }
  }
  return choice
}

function parse(text: string): Choice | undefined {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) return undefined
  try {
    const j = JSON.parse(m[0]) as Partial<Choice>
    if (typeof j.model !== 'string' || !(j.model in MODELS)) return undefined
    if (!EFFORTS.includes(j.effort as ModelEffort)) return undefined
    return { model: j.model, effort: j.effort as ModelEffort, why: String(j.why ?? '').slice(0, 80) }
  } catch {
    return undefined
  }
}

export const register: Register = on => {
  let isOn = true
  let pending: Choice | undefined
  let current: { turnId: string; choice: Choice } | undefined
  let last: Choice | undefined
  let lastWork: Choice | undefined // laatste keuze voor echt werk (nooit haiku)
  let shown = '' // het auto-/handmatig-deel van de statusregel
  let gem: string[] = [] // Gemini-modellen in deze beurt


  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'autoroute',
      description: 'Automatische model/effort-keuze: aan, uit of status',
    })
    return next(e)
  })

  on('command.run', { command: 'autoroute' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'uit' || arg === 'off') {
      isOn = false
      $.ui.status(undefined)
      return { text: 'Auto-router staat uit: de sessie gebruikt weer het gewone model en effort.' }
    }
    if (arg === 'aan' || arg === 'on') {
      isOn = true
      return { text: 'Auto-router staat aan.' }
    }
    const state = isOn ? 'aan' : 'uit'
    const l = last ? `Laatste keuze: ${last.model} / ${last.effort} (${last.why}).` : 'Nog geen keuze gemaakt.'
    return {
      text: `Auto-router staat ${state}. ${l} Gebruik /autoroute aan of /autoroute uit. Eén prompt zelf kiezen: begin met bijv. +max of +opus xhigh. Claude en Gemini laten sparren op het hoogste niveau: +duo <vraag>.`,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    // Alleen echte, getypte prompts die een nieuwe beurt starten.
    if (!isOn || e.command || e.isMeta || e.turnId || e.text.trim() === '') return next(e)

    const d = duo(e.text)
    if (d) {
      pending = d.choice
      last = lastWork = pending
      shown = `duo: ${pending.model} · ${pending.effort}`
      gem = []
      $.ui.status(statusText(shown, gem))
      return next({ ...e, text: d.rest })
    }

    const o = override(e.text)
    if (o) {
      pending = o.choice
      last = pending
      if (pending.model !== 'haiku') lastWork = pending
      shown = `handmatig: ${pending.model} · ${pending.effort}`
      gem = []
      $.ui.status(statusText(shown, gem))
      return next({ ...e, text: o.rest })
    }

    const f = followUp(e.text, lastWork)
    if (f) {
      pending = f
      last = pending
      shown = `${f.why === 'bedankje' ? 'auto' : 'vervolg'}: ${pending.model} · ${pending.effort}`
      gem = []
      $.ui.status(statusText(shown, gem))
      return next(e)
    }

    const r = await $.model.complete({
      model: 'claude-sonnet-5-5',
      system: ROUTER,
      prompt: `Verzoek:\n"""\n${e.text.slice(0, 6000)}\n"""`,
      maxTokens: 200,
      effort: 'low',
      timeoutMs: 15000,
    }).catch(() => undefined)

    pending = keepModel((r && r.isAnswered && parse(r.text)) || FALLBACK, lastWork)
    last = pending
    if (pending.model !== 'haiku') lastWork = pending
    shown = `auto: ${pending.model} · ${pending.effort}`
    gem = []
    $.ui.status(statusText(shown, gem))
    return next(e)
  }).catch(($, e, next) => {
    // Faalt de router, dan gaat de prompt gewoon door op het sterkste model.
    pending = FALLBACK
    return next(e)
  })

  // Gemini via de terminal: gem, agy, gemcli-safe.
  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const model = geminiFromCommand(e.command)
    if (!model) return next(e)
    gem = addModel(gem, model)
    $.ui.status(statusText(shown, gem))
    const ran = await next(e)
    // gem valt bij een fout terug op de oude brug: toon dan dat model.
    if (ran.deny === undefined && !ran.isError && /\(via oude brug,/.test(String((ran.result as { stdout?: string } | undefined)?.stdout ?? ''))) {
      gem = gem.filter(x => x !== model)
      gem = addModel(gem, flag(e.command, '-m') ?? BRIDGE_DEFAULT)
      $.ui.status(statusText(shown, gem))
    }
    return ran
  }).catch(($, e, next) => next(e))

  // Gemini via de MCP-server van de oude brug.
  on('tool.call', ($, e, next) => {
    if (e.tool.startsWith('mcp__gemini-web-mcp__') && !/__(limits|file)$/.test(e.tool)) {
      const input = e as unknown as { model?: unknown }
      const kind = e.tool.split('__').pop()
      const model = typeof input.model === 'string' ? input.model : kind === 'image' ? 'nano-banana' : BRIDGE_DEFAULT
      gem = addModel(gem, model)
      $.ui.status(statusText(shown, gem))
    }
    return next(e)
  })

  on('turn.start', ($, e, next) => {
    if (e.agentId === undefined && pending) {
      current = { turnId: e.turnId, choice: pending }
      pending = undefined
    }
    return next(e)
  })

  on('turn.step', async function* ($, e, next) {
    // Alleen de hoofdlus; subagents houden hun eigen instellingen.
    if (!isOn || e.agentId !== undefined || !current || current.turnId !== e.turnId) return yield* next(e)
    const { model, effort } = current.choice
    return yield* next({
      ...e,
      model: MODELS[model] ?? e.model,
      ...(e.effort !== undefined ? { effort } : {}),
    })
  })
}
