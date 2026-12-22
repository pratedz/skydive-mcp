# skydive-mcp

Let Claude Code, Codex or any MCP client hand a Mac task to [OpenAI Skydive](https://openai.com/index/meet-skydive/) and get
the answer back as text.

```text
You:     What is 311 + 137? Use the Calculator app.
Agent:   skydive_run { app: "Calculator", task: "Compute 311 + 137 and return the number." }
Result:  { "state": "done", "answer": "448" }
```

- **Returns the answer.** It reads Skydive's own record of that exact task. No match means no success.
- **Asks before risky tasks.** Sending, posting, liking, deleting, buying or changing settings opens a dialog on your Mac.
  The check understands English and Thai. The agent cannot approve its own task.
- **Waits its turn.** Several agents can use it at once. It also waits while you use Skydive yourself.
- **Leaves your text alone.** It never overwrites something you typed in the Skydive box.
- **Small.** One Swift file, two JavaScript files, no packages to install.

Experimental and unofficial. Not affiliated with OpenAI.

## Install

You need a Mac with Skydive set up, Node 22.13 or newer, and the Xcode command line tools.

```bash
git clone https://github.com/pratedz/skydive-mcp && cd skydive-mcp
npm run build
claude mcp add -s user skydive -- node "$PWD/server.mjs"
```

For Codex: `codex mcp add skydive -- node "$PWD/server.mjs"`

Then allow the app that runs your agent in **System Settings > Privacy & Security > Accessibility**.

## Tools

| Tool | What it does |
|---|---|
| `skydive_run` | Runs one task and returns the answer. Options: `app`, `wait_seconds`, `queue_seconds` |
| `skydive_result` | Gets the answer of a task that was still running |
| `skydive_status` | Says whether Skydive is open and free |
| `skydive_stop` | Stops what Skydive is doing now |

States: `done` · `failed` · `running` · `unverified` (finished without a readable answer) · `not_found`.

**Tip:** put the whole job in one task and say what to return. Each task costs a few extra seconds.

## Limits

- The answer is what Skydive says it did. Check important results yourself.
- The risk check looks for words. It is a safety net, not a sandbox, and only knows English and Thai.
- Tasks that mention passwords, codes or card numbers are refused.
- Skydive has no public API. This reads its window and its local task file, so a Skydive update can break it.
- Mac only.

## Development

```bash
npm test
```

The tests use a fake Skydive and never touch your screen. See [CONTRIBUTING.md](CONTRIBUTING.md) and [SECURITY.md](SECURITY.md).

[MIT](LICENSE)
