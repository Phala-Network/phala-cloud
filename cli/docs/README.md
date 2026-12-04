# Phala Cloud CLI — Command Reference

Complete reference for all `phala` CLI commands.

For installation and quick start, see the [README](../README.md).

## Authentication

| Command                   | Description                   |
| ------------------------- | ----------------------------- |
| [login](./login.md)       | Authenticate with Phala Cloud |
| [logout](./logout.md)     | Remove stored API key         |
| [status](./status.md)     | Check authentication status   |
| [whoami](./whoami.md)     | Print the current user        |
| [profiles](./profiles.md) | List auth profiles            |
| [switch](./switch.md)     | Switch auth profiles          |

## Deployment

| Command                               | Description                           |
| ------------------------------------- | ------------------------------------- |
| [deploy](./deploy.md)                 | Deploy new CVM or update existing one |
| [instance-types](./instance-types.md) | List available instance types         |

## App Management

| Command                         | Description                                             |
| ------------------------------- | ------------------------------------------------------- |
| [apps](./apps.md)               | List deployed CVMs                                      |
| [cvms](./cvms.md)               | Manage CVMs (start, stop, restart, delete, resize, ...) |
| [gpu-policy](./gpu-policy.md)   | Show or change the GPU policy of a GPU CVM              |
| [link](./link.md)               | Link a local directory to a CVM                         |
| [domains](./domains.md)         | Manage custom domains and the dstack-ingress sidecar    |
| [port-policy](./port-policy.md) | Read or change a CVM's gateway port policy              |
| [nodes](./nodes.md)             | List TEE worker nodes                                   |
| [kms](./kms.md)                 | List and inspect KMS contracts                          |
| [ssh-keys](./ssh-keys.md)       | Manage account SSH keys and per-CVM authorization       |

## CVM Operations

| Command                               | Description                                              |
| ------------------------------------- | -------------------------------------------------------- |
| [logs](./logs.md)                     | Fetch logs from a CVM (container, serial, stdout/stderr) |
| [ps](./ps.md)                         | List containers of a CVM                                 |
| [ssh](./ssh.md)                       | Connect to a CVM via SSH                                 |
| [cp](./cp.md)                         | Copy files to/from a CVM via SCP                         |
| [runtime-config](./runtime-config.md) | Show CVM runtime configuration                           |
| [annotations](./annotations.md)       | Show or set CVM annotations for host-side tools          |

## Advanced

| Command                       | Description                         |
| ----------------------------- | ----------------------------------- |
| [api](./api.md)               | Make authenticated API requests     |
| [self](./self.md)             | CLI self-management (update)        |
| [config](./config.md)         | Manage local CLI configuration      |
| [simulator](./simulator.md)   | Local TEE simulator for development |
| [completion](./completion.md) | Generate shell completion scripts   |

## Environment Variables

| Variable                          | Description                                                                     |
| --------------------------------- | ------------------------------------------------------------------------------- |
| `PHALA_CLOUD_API_KEY`             | Override the stored API key                                                     |
| `PHALA_CLOUD_API_PREFIX`          | Override the API base URL                                                       |
| `PHALA_CLOUD_REQUESTS_PER_MINUTE` | Pace request starts per credential (default: `180`; must be a positive integer) |
| `PHALA_CLOUD_PROFILE`             | Use this auth profile instead of the current one (same as `--profile`)          |
| `PHALA_CLOUD_DIR`                 | Override the credentials directory (default: `~/.phala-cloud`)                  |
| `PHALA_UPDATE_CHANNEL`            | Release channel for `self update` (e.g., `latest`, `beta`)                      |

## Configuration

- Project config: [`phala.toml`](./phala.toml.md) in the working directory
- Credentials: `~/.phala-cloud/`
