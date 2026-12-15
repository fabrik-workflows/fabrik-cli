# Fabrik CLI

`fabrik`, the command line for [Fabrik](https://app.fbrk.cloud). Published to npm as `@fbrk/cli`. Its main job is letting people and agents script Fabrik, above all setting secret env vars without the value passing through an agent's context.

## Sibling repos

Fabrik is three repos. A change in one often needs a change in another.

| Repo | Local path | What it is |
| --- | --- | --- |
| [fabrik-workflows/fabrik](https://github.com/fabrik-workflows/fabrik) (private) | `~/Projects/chain` | The app, MCP server, OAuth server, docs (`apps/docs`) and marketing site. |
| [fabrik-workflows/fabrik-skills](https://github.com/fabrik-workflows/fabrik-skills) | `~/Projects/fabrik-skills` | The Claude Code plugin and `fabrik` skill that teach agents to use Fabrik. |
| [fabrik-workflows/fabrik-cli](https://github.com/fabrik-workflows/fabrik-cli) | `~/Projects/fabrik-cli` | This repo. |

## How it works

- **Every command is an MCP tool call.** The CLI calls tools on the app's `/api/mcp` (`src/mcp.ts`). It has no API of its own, so it can't drift from what agents see, and the server's confirm rules hold here too.
- **Read the tool before wrapping it.** Tool names, inputs and outputs live in `~/Projects/chain/apps/web/src/server/mcp/tools.ts`. Never guess a field.
- **Sign-in is the app's OAuth server.** `fabrik login` uses the authorisation code flow with PKCE and a loopback redirect on `127.0.0.1` (`src/oauth.ts`). The client ID is the metadata document at `https://fbrk.cloud/cli/oauth-client.json`, served from `~/Projects/chain/apps/marketing/public/cli/oauth-client.json`. Until that's deployed, login falls back to dynamic registration, which consent shows as unverified.
- **Refresh runs under a lock** (`withAuthLock` in `src/config.ts`). Refresh tokens rotate, and the server revokes the grant when an old one comes back. Parallel commands would sign the person out without the lock.
- **Credentials** live in `~/.config/fabrik/auth.json`, mode 0600, one entry per host. `FABRIK_TOKEN` overrides them and is never refreshed.

## Rules

- **Values never come from arguments.** Secrets come from stdin or a hidden prompt (`readValue` in `src/input.ts`). Arguments end up in shell history, `ps` and agent transcripts.
- **Never print a stored value** in output, errors or `--json`, except plain values the MCP tool already returns.
- **Production changes need a yes:** a typed `y`, or `--yes` when stdin isn't a terminal. Pass `confirm: true` to the tool only after that.
- **Results go to stdout, everything else to stderr,** so output pipes cleanly. Every list command takes `--json`.
- **Exit codes:** 0 OK, 1 failure, 2 usage error, 130 cancelled.
- **Copy tone matches the app:** plain sentences, no IDs in messages where a name will do.

## When the app changes

- **An MCP tool the CLI wraps changes** (name, input, output): update the command here in the same piece of work.
- **A command is added or changed:** update the docs page in `~/Projects/chain/apps/docs` and the CLI notes in the skill repo (`skills/fabrik/SKILL.md`). Keep `get_reference` (`apps/web/src/server/mcp/reference.ts`) in step too.
- **Record it in Fabrik's `LOG.md`**, like other work.

## Develop

```sh
pnpm install
pnpm test                 # unit tests, plus login and refresh against a fake OAuth server
pnpm typecheck
FABRIK_URL=http://localhost:3100 pnpm dev whoami     # against the app's dev server (pnpm --filter @fabrik/web dev)
pnpm build && node dist/index.js --help
```

## Release

1. Bump `version` in `package.json` and add a line to `CHANGELOG.md`.
2. Commit in this repo.
3. **Ask Adam before pushing or publishing.** The repo and the npm package are public.
4. `pnpm publish --access public`, which runs the typecheck, tests and build first.
