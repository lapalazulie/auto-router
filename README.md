# auto-router

Claude Code mod that picks the model and effort level for each prompt, favouring quality over cost.

## Install

```bash
/plugin marketplace add lapalazulie/auto-router
/plugin install auto-router@auto-router
```

## Use

- Each prompt is routed by a local rule set, without any extra model call (0 tokens): greetings and thanks go to Haiku, code and debugging to Opus high, architecture/security/refactors to Opus xhigh, long or multi-step requests and advice to Opus high, work that Gemini does (look up, summarise, translate, brainstorm) and short questions to Sonnet medium; anything else to Opus high.
- Short follow-ups ("ja", "gedaan") keep the previous choice; mid-session a Sonnet choice stays on Opus so the cache is not rebuilt.
- When `~/.cache/claude-usage.json` shows the 5-hour window above 80%, the effort drops one step (status line shows `(zuinig)`).
- Routing is skipped entirely when `AUTO_ROUTER_OFF=1` is set or when `--model` is given on the command line (scripts, `claude -p --model haiku`). The desktop app always passes `--model` itself, so that does not count.
- If anything fails, the turn falls back to Opus at high effort.
- The chosen pair shows in the status line, e.g. `auto: opus · high`.
- Override one prompt by starting it with `+` plus a model and/or effort: `+max fix this`, `+opus xhigh refactor that`, `+sonnet/low quick question`. A missing model means Opus, a missing effort means high. The prefix is removed before the prompt reaches the model; unknown words (`+important`) leave the prompt untouched. `!` is not used because Claude Code reserves it for bash mode. The status line then shows e.g. `handmatig: opus · max`.
- `/autoroute` shows status, `/autoroute uit` turns it off, `/autoroute aan` turns it on.
- Subagents keep their own settings.

Effort only applies to models that support it.
