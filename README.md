<div align="center">

# 🪂 Skydive MCP

### Your AI agent can write the code. Now it can click the buttons too.

Give Claude Code or Codex a pair of hands on your Mac.<br>
One request in, the whole job done in [OpenAI Skydive](https://openai.com/index/meet-skydive/), one clear answer back.

[![Release](https://img.shields.io/github/v/release/pratedz/skydive-mcp)](https://github.com/pratedz/skydive-mcp/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
![macOS](https://img.shields.io/badge/macOS-only-black)

**[Quick install](#install)** · [See it work](#see-it-work) · [Stay in control](#you-stay-in-control)

</div>

---

> **This repository was created by the tool inside it.**
> Claude sent one task. In Safari, Skydive checked the new repository's details, clicked *Create repository* and
> returned the link. It took 16 seconds. Then it published this README the same way.

## Your agent is brilliant, until it meets a button

It can refactor your app, but it can't press *Create* in a window that has no API. So you become the hands: copy, switch,
click, paste, go back, explain what happened.

Skydive MCP takes that part over. Your agent describes the job, Skydive does it on your real Mac, and the result comes back
as text your agent can use right away.

## See it work

```text
You     Add 311 and 137 in Calculator.

Agent   skydive_run {
          app:  "Calculator",
          task: "Compute 311 + 137 and return the number."
        }

Result  { "state": "done", "answer": "448" }
```

Now swap Calculator for the apps you use every day:

- *"Make a new note with today's meeting points."*
- *"Read the total in the open Numbers sheet and tell me."*
- *"Open this app's settings and list what is turned on."*

## Why you'll keep it installed

| | |
|---|---|
| 💬 **Real answers** | Get the result as text, not "I think it worked". The answer must match that exact task in Skydive's own record. |
| ⚡ **No extra pop-ups** | Your agent asks, Skydive acts. Claude Code and Codex already have their own permission settings. Want a second check? [Turn it on](#you-stay-in-control). |
| 🚦 **No fighting over the mouse** | Several agents can share one Mac. Each waits its turn, and waits for you too. |
| ✍️ **Your words are safe** | Already typing in the Skydive box? It leaves your text alone. |
| 🇹🇭 **Thai built in** | The password check and the optional dialog understand English and Thai. |
| 🪶 **Tiny** | Three source files. No packages to install. Read all of it over a coffee. |

## Install

You need a Mac with Skydive set up, Node 22.13 or newer, and the Xcode command line tools.

```bash
git clone https://github.com/pratedz/skydive-mcp && cd skydive-mcp
npm run build
claude mcp add -s user skydive -- node "$PWD/server.mjs"
```

Using Codex? Replace the last line with:

```bash
codex mcp add skydive -- node "$PWD/server.mjs"
```

Allow the app that runs your agent in **System Settings > Privacy & Security > Accessibility**, start a new chat, and say:

> **Use Skydive to add 311 and 137 in Calculator.**

## You stay in control

Skydive uses your real Mac and your logged-in accounts, so the limits are plain:

- **It does not ask before it acts.** Sending, deleting and buying run as soon as your agent asks. Your AI client's
  permission settings are the check. If you run it with permissions bypassed, nothing asks you.
- **Want a second check?** Set `SKYDIVE_MCP_ASK=1` for this server. A dialog on your Mac then asks before tasks with words such
  as *send*, *delete*, *buy*, *ส่ง* or *ลบ*. Unusual wording can get past it.
- **Your microphone may turn on for about a second.** Skydive's box only accepts programs after voice mode, so the server
  sometimes starts voice and turns it off again before it types. It checks that the mic is off, and sends nothing if it can't
  confirm that. Results show `mic_ms` when this happened. Set `SKYDIVE_MCP_MIC=0` to forbid it; some tasks will then not start.
- **Passwords, codes and card numbers are refused.**
- **Check important results yourself.** The answer is what Skydive reports.
- **It is experimental.** Skydive has no public API, so an update can break this. Codex setup is not tested yet.

More in [SECURITY.md](SECURITY.md).

## Four tools, nothing to learn

| Tool | What it does |
|---|---|
| `skydive_run` | Does one task and returns the answer |
| `skydive_result` | Picks up the answer of a longer task |
| `skydive_status` | Says whether Skydive is free |
| `skydive_stop` | Stops Skydive now |

**Pro tip:** put the whole job in one task and say what to return. One big task beats five small ones.

<details>
<summary>Options and result states</summary>

`skydive_run` takes `task`, and optionally `app`, `wait_seconds` (default 50) and `queue_seconds` (default 30).

`done` · `failed` · `running` · `unverified` (finished without a readable answer) · `not_found`

</details>

## Help it land

- ⭐ **Star it** if it saved you a click.
- 🐛 **[Tell me what broke](https://github.com/pratedz/skydive-mcp/issues)**, with your macOS and Skydive versions.
- 🌏 **Add your language** to the safety check. It's a great first contribution: see [CONTRIBUTING.md](CONTRIBUTING.md).

Run the tests with `npm test`. They use a fake Skydive and never touch your screen.

---

<div align="center">

[MIT](LICENSE) · Unofficial, not affiliated with OpenAI

</div>
