import type { ModelEffort, Register } from 'claude-code'

type Choice = { model: string; effort: ModelEffort; why: string }

const MODELS: Record<string, string> = {
  opus: 'claude-opus-5-5',
  sonnet: 'claude-sonnet-5-5',
  haiku: 'claude-haiku-5-5',
}
const EFFORTS: readonly ModelEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']

// Kwaliteit boven kosten: bij twijfel het sterkste model op normale effort.
const FALLBACK: Choice = { model: 'opus', effort: 'high', why: 'standaard' }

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
  const base = m?.[1] ?? model
  const effort = m?.[2]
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
// Daarom houden we dan de vorige keuze. Alleen een los bedankje gaat naar haiku.
const FOLLOW_UP_MAX = 60
const THANKS = /^(bedankt|dank ?je( wel)?|dankjewel|dank u( wel)?|thanks|thank you|thx|merci|top,? (bedankt|dank je))[\s!.,]*$/i

export function followUp(text: string, lastWork: Choice | undefined): Choice | undefined {
  if (!lastWork) return undefined
  const body = text.replace(LEAD, '').trim()
  if (body === '' || body.length > FOLLOW_UP_MAX) return undefined
  if (THANKS.test(body)) return { model: 'haiku', effort: 'low', why: 'bedankje' }
  return { ...lastWork, why: 'vervolg: vorige keuze' }
}

// Midden in een sessie niet naar sonnet wisselen: de hele context moet dan opnieuw de cache in.
// Gemeten (9-16 dec 2026): sonnet-beurten kostten zo samen meer dan dezelfde beurten op opus.
// Opus met de gekozen effort is dan beter en goedkoper.
export function keepModel(choice: Choice, lastWork: Choice | undefined): Choice {
  if (lastWork && lastWork.model === 'opus' && choice.model === 'sonnet') {
    return { ...choice, model: 'opus', why: `${choice.why} (opus gehouden)`.trim() }
  }
  return choice
}

// Lokale regelset (0 tokens): vervangt sinds 0.6.0 de aparte Sonnet-call per prompt.
// Volgorde: groet/bedankje, zwaar werk, code, lang/meerstaps, afweging, Gemini-werk, korte vraag, standaard.
const GREETING = /^(hoi|hallo|hey|hi|hoe gaat het|goedemorgen|goedemiddag|goedenavond|goeiemorgen|morgen|yo)[\s!.,?]*$/i
const HEAVY = /\b(architectuur|architecture|refactor\w*|security|kwetsbaar\w*|race ?conditions?|deadlocks?|geheugenlek\w*|memory leaks?|lastige bugs?|moeilijke bugs?)\b/i
const CODE = /```|\b(traceback|stack ?trace|exceptions?|errors?|bugs?|debug\w*|crash\w*|compil\w*|builds?|deploy\w*|commits?|merge|pull request|repo|scripts?|functies?|functions?|code|api|endpoints?|regex|sql|typescript|javascript|python|swift|bash|zsh|json|yaml|html|css|website|tests?|foutmelding\w*|werkt niet|kapot)\b|\b[\w~/-]+\.(?:tsx?|jsx?|py|swift|sh|json|ya?ml|html|css|plist|toml)\b/i
const DEEP = /\b(waarom|moet ik|zou ik|kan ik beter|advies|strategie\w*|plan|plannen|beslis\w*|afweg\w*|vergelijk\w*|analyse\w*|analyseer|beste)\b/i
const GEMINI = /\b(zoek\b[^.?!\n]{0,60}\b(?:op|uit)|opzoeken|uitzoeken|google\w*|vat\b[^.?!\n]{0,60}\bsamen|samenvat\w*|vertaal\w*|translate|brainstorm\w*|transcri\w*)\b/i
const STEP = /^\s*(?:\d+[.)]|[-*•])\s+\S/gm

/** Kiest model en effort voor een nieuw verzoek zonder modelcall. */
export function classify(text: string): Choice {
  const body = text.replace(LEAD, '').trim()
  if (body.length <= 40 && (THANKS.test(body) || GREETING.test(body))) return { model: 'haiku', effort: 'low', why: 'groet of bedankje' }
  if (HEAVY.test(body)) return { model: 'opus', effort: 'xhigh', why: 'zwaar werk' }
  if (CODE.test(body)) return { model: 'opus', effort: 'high', why: 'code of debuggen' }
  if (body.length > 1500 || (body.match(STEP) ?? []).length >= 3) return { model: 'opus', effort: 'high', why: 'lang of meerdere stappen' }
  if (DEEP.test(body)) return { model: 'opus', effort: 'high', why: 'afweging of advies' }
  if (GEMINI.test(body)) return { model: 'sonnet', effort: 'medium', why: 'Gemini-werk aansturen' }
  if (body.length <= 160 && !body.includes('\n') && body.endsWith('?')) return { model: 'sonnet', effort: 'medium', why: 'korte vraag' }
  return FALLBACK
}

// Zuinig bij krap tegoed: ~/.cache/claude-usage.json (claude-statusregel en claude-gebruik schrijven het).
export type Usage = { five_hour?: { used_percentage?: number; resets_at?: number } }

/** Of het 5-uursvenster boven 80% zit en nog niet gereset is. */
export function busy(u: Usage | undefined, nowSec: number): boolean {
  const f = u?.five_hour
  if (!f || typeof f.used_percentage !== 'number') return false
  if (typeof f.resets_at === 'number' && f.resets_at <= nowSec) return false
  return f.used_percentage > 80
}

/** Eén effort-stap lager; low blijft low. */
export function lower(c: Choice): Choice {
  const i = EFFORTS.indexOf(c.effort)
  const effort = EFFORTS[i - 1]
  if (i <= 0 || !effort) return c
  return { ...c, effort, why: `${c.why}, zuinig (5u > 80%)` }
}

// Uitzetten: AUTO_ROUTER_OFF=1 (scripts als claude-gebruik, vraag-claude, ClaudeBrug) of een expliciete
// --model op de opdrachtregel. De desktop-app geeft zelf altijd --model mee (ook "default"), samen met
// --input-format stream-json: dat telt niet als eigen keuze, anders routeert de app nooit meer.
export function explicitModel(cmdline: string): boolean {
  if (/(?:^|\s)--input-format(?:=|\s+)stream-json\b/.test(cmdline)) return false
  const m = cmdline.match(/(?:^|\s)--model(?:=|\s+)["']?([^\s"']+)/)
  const value = m?.[1]?.toLowerCase()
  return value !== undefined && value !== 'default'
}

/** Waarom de router uit moet ('AUTO_ROUTER_OFF' of '--model'), of undefined. */
export function offReason(env: string | undefined, cmdline: string): string | undefined {
  const v = env?.trim() ?? ''
  if (v !== '' && !/^(0|false|no|nee|uit|off)$/i.test(v)) return 'AUTO_ROUTER_OFF'
  if (explicitModel(cmdline)) return '--model'
  return undefined
}

export const register: Register = on => {
  let manual: boolean | undefined // /autoroute aan of uit; undefined = automatisch
  let off: Promise<string | undefined> = Promise.resolve(undefined)
  let reason: string | undefined
  let pending: Choice | undefined
  let current: { turnId: string; choice: Choice } | undefined
  let last: Choice | undefined
  let lastWork: Choice | undefined // laatste keuze voor echt werk (nooit haiku), zonder zuinig-stap
  let shown = '' // het auto-/handmatig-deel van de statusregel
  let gem: string[] = [] // Gemini-modellen in deze beurt

  const routing = () => manual ?? reason === undefined

  on('session.start', async ($, e, next) => {
    off = (async () => {
      try {
        const env = await $.env.get('AUTO_ROUTER_OFF')
        if (offReason(env, '')) return offReason(env, '')
        // De eigen opdrachtregel: ps van de ouder van deze shell (het claude-proces zelf).
        const ps = await $.process.run(['/bin/sh', '-c', 'ps -o args= -p $PPID'], { timeoutMs: 3000 })
        return offReason(undefined, ps.stdout)
      } catch {
        return undefined
      }
    })()
    reason = await off
    await $.command.register({
      name: 'autoroute',
      description: 'Automatische model/effort-keuze: aan, uit of status',
    })
    return next(e)
  })

  on('command.run', { command: 'autoroute' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'uit' || arg === 'off') {
      manual = false
      $.ui.status(undefined)
      return { text: 'Auto-router staat uit: de sessie gebruikt weer het gewone model en effort.' }
    }
    if (arg === 'aan' || arg === 'on') {
      manual = true
      return { text: 'Auto-router staat aan.' }
    }
    reason = await off
    const why = reason === '--model' ? ' (model gekozen met --model)' : reason ? ' (AUTO_ROUTER_OFF staat aan)' : ''
    const state = routing() ? 'aan' : `uit${manual === false ? '' : why}`
    const l = last ? `Laatste keuze: ${last.model} / ${last.effort} (${last.why}).` : 'Nog geen keuze gemaakt.'
    return {
      text: `Auto-router staat ${state}. Kiest lokaal met vaste regels, zonder extra modelcall. ${l} Gebruik /autoroute aan of /autoroute uit. Eén prompt zelf kiezen: begin met bijv. +max of +opus xhigh. Claude en Gemini laten sparren op het hoogste niveau: +duo <vraag>.`,
    }
  })

  on('prompt.submit', async ($, e, next) => {
    // Alleen echte, getypte prompts die een nieuwe beurt starten.
    if (e.command || e.isMeta || e.turnId || e.text.trim() === '') return next(e)
    reason = await off
    if (!routing()) return next(e)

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
    const base = f ?? keepModel(classify(e.text), lastWork)
    let usage: Usage | undefined
    try {
      const home = await $.env.get('HOME')
      if (home) usage = JSON.parse(await $.fs.read(`${home}/.cache/claude-usage.json`)) as Usage
    } catch {
      usage = undefined
    }
    const choice = busy(usage, Math.floor(Date.now() / 1000)) ? lower(base) : base
    pending = choice
    last = choice
    if (!f && base.model !== 'haiku') lastWork = base
    shown = `${f && f.why !== 'bedankje' ? 'vervolg' : 'auto'}: ${choice.model} · ${choice.effort}${choice !== base ? ' (zuinig)' : ''}`
    gem = []
    $.ui.status(statusText(shown, gem))
    return next(e)
  }).catch(($, e, next) => {
    // Gaat er iets mis, dan gaat de prompt gewoon door: met routing aan op het sterkste model.
    pending = routing() ? FALLBACK : undefined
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
    if (manual === false || e.agentId !== undefined || !current || current.turnId !== e.turnId) return yield* next(e)
    const { model, effort } = current.choice
    return yield* next({
      ...e,
      model: MODELS[model] ?? e.model,
      ...(e.effort !== undefined ? { effort } : {}),
    })
  })
}
