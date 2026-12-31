# Phala Cloud CLI

Command-line tool for deploying and managing TEE (Trusted Execution Environment) applications on [Phala Cloud](https://cloud.phala.com).

## Install

```bash
npm install -g phala
```

Or run directly without installing:

```bash
npx phala <command>
bunx phala <command>
```

## Quick Start

```bash
# Authenticate (opens browser for device flow)
phala login

# Deploy from a directory with docker-compose.yml
phala deploy

# Link the directory to the CVM for future commands
phala link

# View container logs
phala logs

# SSH into the CVM
phala ssh
```

> **Tip:** Run `phala link` after your first deploy. It creates a `phala.toml` that binds the directory to the CVM, so subsequent commands (`deploy`, `logs`, `ssh`, `cp`, `ps`) work without specifying a CVM ID. `phala.toml` is safe to commit to version control.

By default, `phala deploy` uses the Phala Cloud pre-launch script. Use `--no-pre-launch-script` to deploy without one. An empty file passed to `--pre-launch-script` still selects the default; the two flags cannot be combined. See the [deploy reference](docs/deploy.md) for details.

## Commands

### Deploy

| Command                                    | Description                           |
| ------------------------------------------ | ------------------------------------- |
| [`deploy`](docs/deploy.md)                 | Deploy new CVM or update existing one |
| [`instance-types`](docs/instance-types.md) | List available instance types         |
| [`nodes`](docs/nodes.md)                   | List TEE worker nodes                 |

### Manage

| Command                          | Description                                             |
| -------------------------------- | ------------------------------------------------------- |
| [`apps`](docs/apps.md)           | List deployed CVMs                                      |
| [`cvms`](docs/cvms.md)           | Manage CVMs (start, stop, restart, delete, resize, ...) |
| [`link`](docs/link.md)           | Link a local directory to a CVM                         |
| [`simulator`](docs/simulator.md) | Local TEE simulator for development                     |

### CVM Operations

| Command                | Description                                              |
| ---------------------- | -------------------------------------------------------- |
| [`logs`](docs/logs.md) | Fetch logs from a CVM (container, serial, stdout/stderr) |
| [`ps`](docs/ps.md)     | List containers of a CVM                                 |
| [`ssh`](docs/ssh.md)   | Connect to a CVM via SSH                                 |
| [`cp`](docs/cp.md)     | Copy files to/from a CVM via SCP                         |

### Profile / Auth

| Command                        | Description                   |
| ------------------------------ | ----------------------------- |
| [`login`](docs/login.md)       | Authenticate with Phala Cloud |
| [`logout`](docs/logout.md)     | Remove stored API key         |
| [`status`](docs/status.md)     | Check authentication status   |
| [`whoami`](docs/whoami.md)     | Print the current user        |
| [`profiles`](docs/profiles.md) | List auth profiles            |
| [`switch`](docs/switch.md)     | Switch auth profiles          |

### Advanced

| Command                            | Description                       |
| ---------------------------------- | --------------------------------- |
| [`api`](docs/api.md)               | Make authenticated API requests   |
| [`self`](docs/self.md)             | CLI self-management (update)      |
| [`completion`](docs/completion.md) | Generate shell completion scripts |

## Configuration

### Project file (`phala.toml`)

Place a `phala.toml` in your project root to bind a directory to a CVM:

```toml
app_id = "app_abc123"
compose_file = "docker-compose.yml"
env_file = ".env"
public_logs = true
listed = false
```

When `phala.toml` exists, commands like `deploy`, `logs`, `ssh`, and `cp` automatically use the configured CVM. See the [`phala.toml` reference](docs/phala.toml.md) for all settings.

### Environment variables

| Variable                          | Description                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `PHALA_CLOUD_API_KEY`             | Override the stored API key                                                     |
| `PHALA_CLOUD_API_PREFIX`          | Override the API base URL                                                       |
| `PHALA_CLOUD_REQUESTS_PER_MINUTE` | Pace request starts per credential (default: `180`; must be a positive integer) |
| `PHALA_CLOUD_PROFILE`             | Use this auth profile instead of the current one (same as `--profile`)          |
| `PHALA_CLOUD_DIR`                 | Override the credentials directory (default: `~/.phala-cloud`)                  |
| `PHALA_UPDATE_CHANNEL`            | Release channel for `self update` (e.g., `latest`, `beta`)                      |

### Profiles

Manage multiple workspaces with named profiles:

```bash
phala login --profile work
phala login --profile personal
phala switch work
phala profiles

# Use another profile for one command without switching
phala cvms list --profile personal
PHALA_CLOUD_PROFILE=personal phala cvms list
```

Credentials are stored in `~/.phala-cloud/` with restricted file permissions.

### API keys that require approval

An API key can be set to require approval for changes, which can only be given in the Phala Cloud web console. With such a key, a command that changes something fails with a message and a non-zero exit code. The CLI does not support approvals: make the change in the web console, or use an API key without the approval requirement.

## Documentation

Full command reference with all options, arguments, and examples:

https://github.com/Phala-Network/phala-cloud/tree/main/cli/docs

## Development

```bash
bun install
bun run src/index.ts <command>

# Quality checks
bun run fmt        # Format with Biome
bun run lint       # Lint with Biome
bun run type-check # TypeScript type checking
bun run test       # Run tests
```

## How do I upgrade to these CLI changes?

- `phala deploy --cvm-id` (or a CVM ID in `phala.toml`) now fails before sending any request when a create-only flag is passed, instead of ignoring it: `--name`, `--region`, `--node`, `--custom-app-id`, `--nonce`, `--key-provider-mode`, `--ssh-pubkey`, `--secure-time`, `--fs`, `--skip-gateway`, `--kms`, `--kms-contract`, `--kms-contract-id` and `--experimental-key-provider-type`. Remove them from update invocations; they only apply when a new CVM is created.
- `phala deploy --kms` now accepts KMS contract slugs (e.g., `phala`, `eth`, `fast-eth`, `base` — run `phala kms list` to see available contracts). `--kms ethereum` is deprecated in favor of `--kms eth`. `--kms-id` is removed: passing it now fails with an error. Use `--kms <slug>` instead (see `phala kms list`).
- `--dev` (alias `--dev-os`) still applies to an update. On dstack 0.6+ the dev box is saved into your local compose file before it is deployed (a diff is printed, and `--json` reports `compose_file_updated`), and the choice is also recorded per CVM in `~/.phala-cloud/state.json`, keyed by the CVM's `vm_uuid`, and an update without the flag repeats it; `--dev` overrides it and `--no-dev-os` drops the dev box and the record. Records are written only after the API accepts the change. A missing record is never read as "turn SSH off": the CLI checks the deployed compose, keeps a dev box it finds there, and says so when the server does not return the compose.
- `phala deploy` without `--image` now asks for a production OS image, as the web console does, instead of leaving the choice to the API, which preferred a development image (for example `dstack-dev-0.5.9`). It prints the image it used. Pass `--image <name>` to deploy a development image. An update with `--cvm-id` is unchanged. If the selected node has no production image, the deploy fails with an error that says so instead of falling back to a development image.
- `--dev` without `--image` deploys a new CVM on the newest dstack release with dev-box support. An update keeps the CVM's OS image.
- Below dstack 0.6, `--dev` now deploys the dev variant of the release you pinned instead of the production image. The backend ignores `prefer_dev` when a request names an image, so `--dev-os --image dstack-0.5.7` used to deploy a CVM with no sshd; the CLI maps it to the release's dev image and fails when the catalog has none.
- Dev-box detection reads the parsed compose (anchors, merge keys, flow mappings, inline comments, YAML 1.1 booleans) instead of the text, and only a dev box on the exact image the CLI injects, with no `command`, `profiles` or `entrypoint` replacing sshd, counts as one. Compose files the CLI cannot parse are refused rather than extended.
- `phala cvms upgrade` now replaces only the Docker Compose file (and, with `--env-file`, the allowed env keys and encrypted env). It keeps the stored pre-launch script, visibility settings and allowed env keys instead of resetting them, and an unchanged compose does nothing.
- `phala cvms resize --allow-restart` is ignored and prints a warning (not in `--json` mode, which prints no warnings). The CVM restarts when the resize needs it. `phala cvms resize --json` no longer outputs `allow_restart`.

## License

[Apache-2.0](LICENSE)
