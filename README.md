# Fabrik CLI

The command line for [Fabrik](https://app.fbrk.cloud), the webhook workflow tool.

```sh
npm install -g @fbrk/cli
fabrik login
```

## Set secrets without showing them

`fabrik env set` reads the value from stdin, or asks for it without echoing. It never takes a value as an argument, so secrets stay out of shell history and out of an AI agent's context.

```sh
# Type it at a hidden prompt
fabrik env set STRIPE_KEY production --secret

# Pipe it from a secret store or a dotenv file
op read op://Dev/Stripe/key | fabrik env set STRIPE_KEY all --secret --yes
read-dot-env LINEAR_WEBHOOK_SECRET | fabrik env set LINEAR_WEBHOOK_SECRET preview --secret
```

Secrets are encrypted and write-only. Nobody can read them back, including through the CLI.

## Commands

| Command | What it does |
| --- | --- |
| `fabrik login` | Sign in through your browser and pick an organisation. |
| `fabrik logout` | Sign out and revoke this device's access. |
| `fabrik whoami` | Show who you're signed in as. |
| `fabrik open` | Open the app. |
| `fabrik env ls` | List env vars. Secret values are never shown. |
| `fabrik env set KEY <production\|preview\|all>` | Create or update one. `--secret` encrypts it. |
| `fabrik env rm KEY` | Delete one. |
| `fabrik workflows ls` | List workflows. |
| `fabrik tools` | List Fabrik's MCP tools. |
| `fabrik call TOOL [json]` | Call any of them. Arguments can come from stdin. |

Every list command takes `--json`. Changes to Production ask first; pass `--yes` when running from a script or an agent, after the person has agreed.

## Environment

| Variable | Use |
| --- | --- |
| `FABRIK_URL` | The Fabrik app to talk to. Defaults to `https://app.fbrk.cloud`. |
| `FABRIK_TOKEN` | An access token to use instead of the saved login. |
| `NO_COLOR` | Turn off colour. |

## How it works

The CLI signs in through Fabrik's OAuth server, the same one MCP clients use, and runs every command as a call to Fabrik's MCP server. Credentials are stored in `~/.config/fabrik/auth.json`, readable only by you.

## License

MIT
