# phala mcp

Run a local [Model Context Protocol](https://modelcontextprotocol.io) server over stdio, so an AI agent (Claude Code, Claude Desktop, Cursor, and other MCP clients) can look at and manage your CVMs.

The server uses the same credential as the rest of the CLI. It lists only the tools that credential can call. A tool that needs a person's approval says so in its description, and waits for that approval when it is called.

## Usage

```bash
phala mcp [options]
```

The command speaks the protocol on standard input and output. Run it from an MCP client, not by hand. Messages for you, such as the number of tools it serves, go to standard error.

## Options

| Flag                      | Default                  | Description                                                                                       |
| ------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------- |
| `--api-token <token>`     |                          | API key to use instead of the logged-in credential (alias `--api-key`)                            |
| `--approval-wait <secs>`  | `300`                    | How long a tool call waits for a person to approve it. `0` returns at once with the approval id    |
| `--openapi-url <url>`     | published Phala Cloud API document | OpenAPI document that lists the scopes each operation needs (also `PHALA_OPENAPI_URL`)     |

## Add it to an MCP client

Most clients take a command and its arguments. For Claude Code:

```bash
claude mcp add phala -- phala mcp
```

For a client configured with a JSON file:

```json
{
  "mcpServers": {
    "phala": {
      "command": "phala",
      "args": ["mcp"]
    }
  }
}
```

## Authentication

`phala mcp` resolves its credential the way every other command does, in this order:

1. `--api-token` / `--api-key`
2. the `PHALA_CLOUD_API_KEY` environment variable
3. the profile you logged in with (`phala login`), or the one chosen with `--profile` or `PHALA_CLOUD_PROFILE`

To give an agent less than your full power, create an API key with only the scopes it needs, then pass it to the server:

```json
{
  "mcpServers": {
    "phala": {
      "command": "phala",
      "args": ["mcp"],
      "env": { "PHALA_CLOUD_API_KEY": "phak_..." }
    }
  }
}
```

At startup the server asks the API what the credential may do (`GET /auth/credential`) and checks the scopes each operation needs. A tool the credential cannot call is not listed. A key without scopes keeps the full power of its owner, so every tool is listed.

If the scope list cannot be loaded, every tool is listed and the API still refuses what the key may not do.

## Tools

| Tool                    | What it does                                                         |
| ----------------------- | -------------------------------------------------------------------- |
| `list_cvms`             | List CVMs with filters                                               |
| `get_cvm`               | Show one CVM                                                         |
| `get_cvm_state`         | Show the state of a CVM (running, stopped, boot progress)            |
| `get_cvm_stats`         | Show CPU, memory and disk use                                        |
| `get_cvm_logs`          | Read the last lines of a container log or a CVM channel              |
| `list_apps`             | List apps                                                            |
| `get_app`               | Show one app                                                         |
| `list_app_cvms`         | List the CVMs that run an app                                        |
| `provision_cvm`         | First step of creating a CVM: check the compose file, get a token    |
| `commit_cvm_provision`  | Second step of creating a CVM: create it from the token              |
| `update_cvm`            | Change compose file, resources or settings                           |
| `update_cvm_envs`       | Replace the encrypted environment variables                          |
| `start_cvm`             | Start a stopped CVM                                                  |
| `shutdown_cvm`          | Shut a CVM down gracefully                                           |
| `stop_cvm`              | Force-stop a CVM                                                     |
| `restart_cvm`           | Restart a CVM                                                        |
| `delete_cvm`            | Delete a CVM and its data (destructive)                              |
| `check_approval`        | Resume waiting for an approval that has not been decided yet         |

Tool arguments are the request fields of the matching SDK action, and a tool call runs that action.

## Approvals

A scoped API key can hold a scope in `approve` mode. A call that needs such a scope does not run until a person approves it in the Phala Cloud console. Tool descriptions say "Needs human approval in the Phala Cloud console".

When the agent calls such a tool:

1. The API refuses the request and gives an approval link.
2. The server reports the link and its expiry to the agent (as a log and progress message) and starts polling.
3. A person opens the link in the console, checks the exact operation and approves or denies it. Approving needs a fresh two-factor code.
4. On approval the server sends the identical request again, with the approval attached, and returns the result. On denial or expiry it returns that outcome and nothing runs.

If the wait set by `--approval-wait` ends before anyone decides, the tool returns the approval link and the approval id. The agent can call `check_approval` with that id later: it polls again and runs the request once it is approved. An approval works once. If the request was already run, the server says so and never sends it again.

There is no tool that approves. An API key can never approve a request, and neither can the agent: approval happens only in the console, by a person signed in.

## Exit codes

- `0` - the client closed the connection
- `1` - not authenticated, or the credential could not be read

## See also

- [`api`](./api.md) - make authenticated API requests
- [`login`](./login.md) - authenticate with Phala Cloud
