# phala deploy

Deploy a new CVM or update an existing one.

## Usage

```bash
phala deploy [options]
```

Creates a new CVM by default. If `--cvm-id` is provided or `phala.toml` contains a CVM ID, updates the existing CVM instead.

## Deploy one app to multiple nodes

Run `phala deploy` once to create the app and its first CVM. Add more CVMs under that app with `phala instances add`:

```bash
set -euo pipefail

phala deploy --name my-app --node node-a --wait

for node in node-b node-c node-d; do
  phala instances add --app-id <app-id> --node "$node"
done
```

Do not run concurrent `phala deploy` commands with the same compose file in one workspace. They share one in-progress compose commit and can invalidate each other's commit token. `phala instances add` is the supported fan-out path and reuses the app's existing compose revision.

## Basic Options

| Flag                               | Default                   | Description                                                                                                                                                                                                                                         |
| ---------------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-n, --name <name>`                | directory name            | CVM name                                                                                                                                                                                                                                            |
| `-c, --compose <path>`             | docker-compose.yml        | Docker Compose file path                                                                                                                                                                                                                            |
| `-t, --instance-type <type>`       | auto-selected             | Instance type (e.g., tdx.small, tdx.medium)                                                                                                                                                                                                         |
| `--gpu-rental` / `--no-gpu-rental` | on for GPU instance types | Create only: deploy as a GPU rental order with default terms. Workspaces with reserved GPUs still get a CVM directly. `--no-gpu-rental` deploys without an order. See [Deploy a GPU instance type](#deploy-a-gpu-instance-type)                     |
| `-y, --yes`                        | false                     | Place a GPU rental order without asking for confirmation. Only an interactive terminal asks                                                                                                                                                         |
| `-r, --region <region>`            | auto-selected             | Preferred region (e.g., us-west, eu-central)                                                                                                                                                                                                        |
| `-e, --env <value>`                |                           | Environment variable (KEY=VALUE) or path to .env file. Repeatable                                                                                                                                                                                   |
| `--kms <slug>`                     | phala                     | KMS contract slug (e.g., `phala`, `eth`, `fast-eth`, `base` — run `phala kms list` to see available contracts)                                                                                                                                      |
| `--confirm-close <8090\|22\|all>`  |                           | Confirm that the `[port_policy]` table newly blocks port 8090, port 22, or every port. Repeatable. Needed when deploy cannot ask, such as in a script. See [Gateway port policy](#gateway-port-policy)                                              |
| `--wait`                           | false                     | Wait for the deployment to finish and fail if it failed. New CVM: wait until it is running. Update (`--cvm-id`): wait until the CVM is running again, or stays stopped if it was not running before the update. Not supported for GPU rental orders |
| `--dev` (alias `--dev-os`)         | false                     | Enable SSH access. Without `--image`: newest release for a new CVM, current OS image on update. On 0.6+ it adds a `dev-box` service to your compose file; below 0.6 with `--image` it deploys the dev image. An update re-adds the dev box          |
| `--upgrade-dev-box`                | false                     | With `--dev` on an update, reset the dev box to the Phala Cloud template (legacy box, own CA, or rotated CA)                                                                                                                                        |
| `--ssh-ca <path\|key>`             |                           | With `--dev`, make the dev box trust your own SSH CA. See [Your own SSH CA](#your-own-ssh-ca)                                                                                                                                                       |
| `--public-logs`                    | true                      | Make CVM logs publicly accessible                                                                                                                                                                                                                   |
| `--no-public-logs`                 |                           | Disable public log access                                                                                                                                                                                                                           |
| `--public-sysinfo`                 | true                      | Make CVM system info publicly accessible                                                                                                                                                                                                            |
| `--no-public-sysinfo`              |                           | Disable public system info access                                                                                                                                                                                                                   |
| `--listed`                         | false                     | List CVM on Phala Trust Center                                                                                                                                                                                                                      |
| `--no-listed`                      |                           | Don't list CVM on Trust Center                                                                                                                                                                                                                      |

## Advanced Options

| Flag                         | Default                 | Description                                                                                                                                                                                     |
| ---------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--cvm-id <id>`              |                         | CVM ID for updating existing deployment                                                                                                                                                         |
| `--disk-size <size>`         | 20G                     | Disk size with unit (e.g., 50G, 100G)                                                                                                                                                           |
| `--image <image>`            | newest production image | OS image name. Without it, the CLI asks for a production image, as the web console does; to use a development image, name it (run `phala os-images`)                                            |
| `--node <name>`              |                         | Deploy to specific physical node name                                                                                                                                                           |
| `--custom-app-id <id>`       |                         | Use custom App ID (requires --nonce for PHALA KMS)                                                                                                                                              |
| `--nonce <nonce>`            |                         | Nonce for deterministic app_id generation                                                                                                                                                       |
| `--pre-launch-script <path>` |                         | Path to pre-launch script. An empty file is treated as unspecified and keeps the Phala Cloud default                                                                                            |
| `--no-pre-launch-script`     | false                   | Deploy without any pre-launch script (do not use the Phala Cloud default); cannot be combined with `--pre-launch-script`                                                                        |
| `--private-key <key>`        |                         | Private key for on-chain KMS (ethereum/base)                                                                                                                                                    |
| `--rpc-url <url>`            |                         | RPC URL for blockchain interaction                                                                                                                                                              |
| `--runner <runner>`          | docker-compose          | App runner: `docker-compose`, `nerdctl-compose` or `bash`. With `bash`, `--compose` is the script to run. `nerdctl-compose` and `bash` need the `compose_advanced` feature                      |
| `--app-compose <path>`       |                         | Whole app-compose JSON file, sent instead of `--compose` and the compose flags. Needs the `compose_advanced` feature                                                                            |
| `--init-script <name>`       |                         | Init script provided by Phala Cloud to run on every boot (repeatable), e.g. `docker_cleanup`. Run `phala cvms init-scripts <cvm>` to see what is available. On update, replaces the current set |
| `--launch-token <token>`     |                         | Launch token (at least 32 bytes) the CVM must boot with                                                                                                                                         |
| `--generate-launch-token`    | false                   | Gate the CVM with a launch token Phala Cloud generates for a new app (printed once), or with the app's existing token                                                                           |
| `--clear-init-scripts`       | false                   | Update only: remove every init script; cannot be combined with `--init-script`                                                                                                                  |
| `--launch-token-hash <hash>` |                         | Update only: set `requirements.launch_token_hash` and restart the CVM now; `""` removes it. To stage the change instead, use `phala apps launch-token set`                                      |
| `--event-log-version <1\|2>` |                         | Event log digest format (dstack OS 0.6.0+)                                                                                                                                                      |
| `--ephemeral-data-disk`      |                         | Format the data disk on every boot (dstack OS 0.6.3+); `--no-ephemeral-data-disk` sets it to false                                                                                              |
| `--gpu-policy <preset>`      |                         | GPU CVMs: set `requirements.gpu_policy` to `attestation-off` or `devtools`. On update, replaces the stored policy. See [gpu-policy](./gpu-policy.md)                                            |
| `--gpu-policy-file <path>`   |                         | GPU CVMs: set `requirements.gpu_policy` to the JSON object in the file, sent exactly as written. Cannot be combined with `--gpu-policy`                                                         |
| `--platform <name>`          |                         | Attestation platform the CVM may boot on (repeatable); sets `requirements.platforms` (dstack OS 0.6.0+). See [Restricting attestation platforms](#restricting-attestation-platforms)            |
| `--gateway` / `--no-gateway` | true                    | Route the CVM through the gateway                                                                                                                                                               |
| `--confirm-data-wipe`        | false                   | Confirm an update that turns on `docker_cleanup`, `runtime_tmpfs` or `--ephemeral-data-disk`, which erase data or leave existing container data on disk unused                                  |
| `--debug`                    | false                   | Enable debug logging                                                                                                                                                                            |

## Deprecated Options

The following options are deprecated and will be removed in future versions:

- `--vcpu <count>` - Use `--instance-type` instead
- `--memory <size>` - Use `--instance-type` instead
- `--env-file <path>` - Use `-e <path>` instead
- `--uuid <uuid>` - Use `--custom-app-id` instead
- `--ssh-pubkey <path>` - Register the key with `phala ssh-keys add` and manage per-CVM access with `phala ssh-keys grant`. Provision already authorizes all of your account keys by default.

`--ssh-pubkey` still injects `DSTACK_AUTHORIZED_KEYS` into the encrypted env. That path only works when the CVM compose includes the platform pre-launch script, and it has no effect on images that do not ship an SSH server.

### Removed options

- `--kms-id <id>` is removed. Passing it fails before any request is sent, on a new deploy and on an update. Use `--kms <slug>` instead; run `phala kms list` to see available KMS contracts.

## Updating an existing CVM

With `--cvm-id` (or a CVM ID in `phala.toml`), deploy sends the compose file and these flags to the CVM update:

- `--instance-type`, `--vcpu`, `--memory`, `--disk-size`, `--image`
- `--public-logs`, `--public-sysinfo`, `--public-tcbinfo` and their `--no-` forms
- `--pre-launch-script`, `--no-pre-launch-script`, `-e`, `--force-stop`, `--prepare-only`
- `--secure-time`, `--gateway` / `--no-gateway`, `--event-log-version`, `--ephemeral-data-disk` / `--no-ephemeral-data-disk` (sent as a compose merge patch)
- `--gpu-policy` and `--gpu-policy-file` (replace the whole GPU policy; to remove the policy use `phala gpu-policy reset`)
- `--init-script` (replaces the CVM's init scripts), `--clear-init-scripts` (removes them all) and `--confirm-data-wipe`
- `--launch-token-hash` (must be the hash of a token the app has issued; `""` removes it)
- `--platform` (replaces `requirements.platforms`)

Turning on an init script or `--ephemeral-data-disk` that erases data or leaves existing container data on disk unused needs `--confirm-data-wipe`. If you leave it out, the server rejects the update and the CLI tells you to rerun with the flag. Turning the gateway off removes the CVM from the gateway after the update.

A flag you leave out keeps the CVM's current value. In particular, an update without `--pre-launch-script` or `--no-pre-launch-script` keeps the CVM's current pre-launch script; it does not switch to the Phala Cloud default.

`--prepare-only` never applies the update and never restarts the CVM. Phala Cloud checks the change and returns the compose hash. When the hash needs on-chain registration, the CLI also requests a commit token for the multisig flow. Otherwise it reports the hash and why no token is needed: the hash is unchanged, it is already allowed on-chain, or the CVM does not use on-chain KMS. In JSON mode that report has `prepare_only: true`, `compose_hash`, `compose_hash_changed`, `onchain_kms` and `message`. Run a normal deploy to submit the update. If Phala Cloud reports that nothing changed, the CLI says so and creates no commit token. An older Phala Cloud server may apply the update during preparation; the CLI then reports an error, so check the CVM status before retrying.

`--listed` / `--no-listed` changes the Trust Center listing through its own request, sent only after the update is accepted (or, for on-chain KMS, after it is confirmed or committed with `--commit`). It is not sent with `--prepare-only`. The listing applies to the whole app, and its endpoint needs an API key or a login session: GitHub Actions OIDC tokens are not accepted for it.

These flags set how a CVM is created and cannot be changed afterwards: `--name`, `--region`, `--node`, `--custom-app-id`, `--nonce`, `--key-provider-mode`, `--ssh-pubkey`, `--fs`, `--skip-gateway`, `--kms`, `--kms-contract`, `--kms-contract-id`, `--experimental-key-provider-type`, `--runner`, `--app-compose`, `--launch-token`, `--generate-launch-token` and `--gpu-rental` / `--no-gpu-rental`. An update that passes any of them fails before any request is sent.

`--dev` is not in that list: it also applies to an update, because on dstack 0.6+ the dev box is part of the compose a deployment sends. The CLI records how `--dev-os` was satisfied for a CVM (dstack 0.6+ dev box, or a pre-0.6 dev image) in `~/.phala-cloud/state.json`, keyed by the CVM's `vm_uuid` — the one id a create and an update agree on, however you spell the `--cvm-id`. An update without the flag repeats that choice; the record is written only after the API accepts the change, so a failed deploy leaves it untouched. Pass `--dev` to set it explicitly on an update or `--no-dev-os` to drop it, which removes the record once the update is applied.

## Raw app compose

`--app-compose <path>` sends a whole app-compose JSON file. Phala Cloud parses it with the same rules as a compose built from flags, so the deployed bytes and compose hash follow its canonical form, not the file's bytes. The compose flags (`--compose`, `--runner`, `--pre-launch-script`, `--no-pre-launch-script`, `--fs`, `--secure-time`, `--public-*`, `--event-log-version`, `--ephemeral-data-disk`, `--gpu-policy`, `--gpu-policy-file`, `--platform`, `--gateway`, `--experimental-key-provider-type`) cannot be combined with it; set those fields in the file. `-e` still encrypts the env values; their keys must be in the file's `allowed_envs`.

## manifest_version

Phala Cloud sets the app compose's `manifest_version` from the OS image, whatever the request or an `--app-compose` file carries: the integer `2` below dstack 0.6.0 and the string `"3"` from 0.6.0 on. dstack 0.5.x guests accept integer manifest versions and refuse to boot `"3"`, so a compose with an integer `manifest_version` also boots on every 0.5.x OS image the KMS admits, development images with sshd included. Deploy reports this as a warning when it can tell the CVM runs a dstack OS below 0.6.0: an `--image` the OS image catalog places there, or, for an update without `--image`, the CVM's current OS. The deployment still goes ahead; move to a dstack 0.6.0+ image to get `"3"`.

## Restricting attestation platforms

`requirements.platforms` lists the attestation platforms a compose may boot on: `dstack-tdx`, `dstack-gcp-tdx`, `dstack-amd-sev-snp`, `dstack-nitro-enclave` and `dstack-aws-nitro-tpm`. The guest checks it at boot and refuses to start anywhere else. Unset, the compose boots on any platform the KMS admits. It is part of the compose hash and needs dstack OS 0.6.0+, whose app compose carries the string `manifest_version` `"3"`; Phala Cloud rejects a compose that sets it on OS images below dstack 0.6.0 at deploy time. The CLI sends each platform once, sorted, so flag order does not change the compose hash.

Deploy leaves it unset unless you pass `--platform` or set `platforms` in [phala.toml](./phala.toml.md), so existing composes and their hashes do not change. Pass the platform the CVM runs on, repeating the flag — or separating values with commas — to allow more than one. The flag also takes short aliases: `tdx` (`dstack-tdx`), `gcp` (`dstack-gcp-tdx`), `sev` or `snp` (`dstack-amd-sev-snp`), `nitro` (`dstack-nitro-enclave`) and `tpm` (`dstack-aws-nitro-tpm`).

```bash
phala deploy -c docker-compose.yml --image <0.6.0+ image> --platform tdx
phala deploy -c docker-compose.yml --image <0.6.0+ image> --platform tdx,snp
```

A list that leaves out the platform the CVM is placed on makes it fail to boot. On update, `--platform` replaces the list. To remove it, stage `{"compose": {"requirements": {"platforms": null}}}` with `phala cvms draft stage <cvm> --patch-file <file>`. In an `--app-compose` file, set `requirements.platforms` directly.

## Launch token

`--launch-token` or `--generate-launch-token` makes the guest check a launch token on every boot before it gets its keys. For a new app, the token is printed once, after the CVM is created; store it. If the app already has tokens, `--launch-token` must be one it issued and `--generate-launch-token` reuses its newest token, so nothing is printed. Phala Cloud and the node operator can read the token, so it only protects against parties who know the public compose. To turn an app's token on or off with staged drafts and no immediate restart, see `phala apps launch-token` in [apps](./apps.md). `--launch-token-hash` has no staging mode: it applies the change and restarts the CVM right away.

## Pre-launch script behavior

By default, deploy leaves the pre-launch script field out of the request. When creating a CVM, Phala Cloud then uses its official default script; when updating one, the current script is kept (see [Updating an existing CVM](#updating-an-existing-cvm)). Use `--pre-launch-script <path>` to supply a script. If that file is empty, the field is still omitted: a new CVM gets the default script, and an updated CVM keeps its current script. To explicitly deploy with no pre-launch script, use `--no-pre-launch-script`; it cannot be combined with `--pre-launch-script`.

When creating a CVM, deploy only puts a key into `DSTACK_AUTHORIZED_KEYS` (and so into `allowed_envs`) when you ask for one: `--ssh-pubkey <path>`, or a dev OS image below dstack 0.6 (`--dev` on that release, or `--image` naming the dev image), which has no other key channel and falls back to `~/.ssh/id_rsa.pub`, `id_ed25519.pub`, `id_ecdsa.pub` or `id_dsa.pub`, failing if there is none. Otherwise no local key is read; account keys reach the CVM through Phala Cloud. `--no-dev-os` disables the variable, and cannot be combined with a dev OS image. The platform pre-launch script is what installs the key, so with `--no-pre-launch-script` the variable only adds an unused entry to `allowed_envs`.

```bash
$ phala deploy --no-pre-launch-script
```

## Gateway port policy

A port policy tells the gateway which guest ports of the CVM it may forward.
Declare it in a top-level `[port_policy]` table in `phala.toml`:

```toml
[port_policy]
restrict_mode = true
ports = [{ port = 8090 }, { port = 8080 }]
```

Deploy sends the whole table, on create and on update. It does not merge it
with the policy the CVM already has. If you leave the table out, an existing
CVM keeps its policy and a new CVM gets the Phala Cloud default. Do not use the
table together with `--app-compose`.

Some changes need an extra confirmation: newly blocking port `8090`, newly
blocking port `22` on an existing CVM, or blocking every port. In a terminal,
the CLI asks. In a script, pass `--confirm-close 8090`, `--confirm-close 22`,
or `--confirm-close all`. When the policy blocks every port, only
`--confirm-close all` works, and it also covers `8090` and `22`.

After an update, the CLI warns about each published port that the policy
leaves closed. See [Gateway port policy](./port-policy.md) for what closing
port `8090` or `22` does, and the [`phala.toml` reference](./phala.toml.md#port_policy)
for the table format.

## Examples

### Simplest deployment (auto-select everything)

```bash
$ phala deploy
Analyzing docker-compose.yml...
Selected instance type: tdx.small
Selected region: us-west
Deploying CVM...
✓ CVM deployed successfully
App ID: app_abc123
URL: https://app_abc123.phala.cloud
```

### Specify instance type and region

```bash
$ phala deploy -t tdx.medium -r us-west
```

### Deploy a GPU instance type

```bash
$ phala deploy --instance-type h200.small
```

A new CVM on a GPU instance type is placed as a GPU rental order with default terms (on demand). If your workspace has reserved GPUs, the CVM is created on them directly, as with any other instance type. The CLI looks the instance type up in the catalog (`phala instance-types`); a type the catalog does not list, or a catalog the CLI cannot read, deploys without an order.

Before the order is placed, the CLI prints the hourly rate, the upfront charge (provisioning fee and prepaid usage) and your available balance; when the balance does not cover the upfront charge, it says the full upfront charge is paid by card through a payment link and the balance is not used. In an interactive terminal it then asks `Place this GPU rental order? [y/N]`; any answer but yes stops the deployment before anything is charged. `--yes` skips the question. With `--json`, or when the CLI does not run in a terminal (for example in a script), it does not ask.

- If your balance covers the upfront charge, the order is placed at once.
- If it does not, nothing is taken from your balance. The CLI prints a payment link for the full upfront charge, paid by card. Open it in a browser and pay; the CLI waits until the payment is confirmed or the link expires.
- With `--json`, the CLI does not wait. It prints the payment details and exits with code 3 (see [Exit codes](#exit-codes)). Nothing is ordered until the link is paid.

```json
{
	"success": false,
	"error_code": "ERR-04-402",
	"message": "Pay with payment_url to place the GPU rental order. Nothing is ordered until it is paid.",
	"deployment_name": "my-app",
	"status": "staged",
	"stage_id": "gord_...",
	"payment_url": "https://cloud.phala.com/pay/gpu-order/<token>",
	"expires_at": "2026-12-16T12:00:00Z",
	"amount": "7.98",
	"currency": "USD",
	"breakdown": { "provisioning_fee": "3.99", "prepaid_usage": "3.99" },
	"stage_status_url": "https://cloud-api.phala.com/api/v1/gpu-rental/stages/<token>/status",
	"check_orders_command": "phala api /gpu-rental/orders"
}
```

`stage_status_url` uses the same token as `payment_url` and needs no credentials. It returns `status` and `order_id`: `staged` while the link is unpaid; once paid, the order status (`pending`, then `provisioning` and `active` as an operator provisions it) with its `order_id`; `expired` or `cancelled` if the link was never paid, with no `order_id`. The field is left out if Phala Cloud returned an unexpected status path. After payment the order also shows in `phala api /gpu-rental/orders`. A deployment that registered an app on-chain also carries `transaction_hash` and `app_contract_address`.

Once the order is placed, the CLI prints the order ID and how to check it, and exits. An operator then provisions the GPUs and creates the CVM, which can take a while. `--wait` does not apply to a rental order: the CLI says so and exits the same way. Check the order with:

```bash
$ phala api /gpu-rental/orders/<order-id>
```

If the deploy used a profile other than the current one (`--profile`, `PHALA_CLOUD_PROFILE` or `profile` in `phala.toml`), both printed commands, this one and `check_orders_command` in the `--json` output, carry `--profile <name>`, so they query the same workspace as the deploy.

`--generate-launch-token` also deploys without a rental order, because a rental launch accepts only a launch token you supply (`--launch-token`); passing `--gpu-rental` with it is refused by Phala Cloud. Pass `--no-gpu-rental` to deploy without a rental order; without reserved or free GPUs that deployment fails. Placing an order needs a verified account and, for an API key with scopes, the `gpu_rental:write` scope.

### Deploy with environment variables

```bash
$ phala deploy -e DATABASE_URL=postgres://... -e API_KEY=secret
```

### Deploy with .env file

```bash
$ phala deploy -e .env
```

### Deploy and wait for completion

```bash
$ phala deploy --wait
Deploying CVM...
Waiting for CVM to start...
✓ CVM is running
✓ All containers are healthy
```

### Update existing CVM

```bash
$ phala deploy --cvm-id app_abc123 --wait
Updating CVM app_abc123...
✓ CVM updated successfully
```

### Deploy with custom name

```bash
$ phala deploy -n my-production-app
```

### Deploy with larger disk

```bash
$ phala deploy --disk-size 100G
```

### OS image

Without `--image`, `phala deploy` asks Phala Cloud for a production OS image
(it sends `prefer_dev: false`), the same choice the web console makes, and
prints the image that was used (`OS image:  <name>`, or `os_image` in the
`--json` result). It never falls back to a development image on its own: when
the selected node offers no production image, the deploy fails with the API's
"no resources" error and a hint on how to name a development image. To use a development image, name it with `--image`, for example
`--image dstack-dev-0.5.9`; `phala os-images` lists the images. Updating an
existing CVM with `--cvm-id` does not change its OS image unless you pass
`--image`.

### Deploy with SSH access

`--dev` (also spelled `--dev-os`) on a new CVM without `--image` deploys the
newest dstack release that supports SSH through the dev box, and prints which image it picked
(`--dev picked <slug> (the newest dstack release with dev-box support); pass
--image to choose another.`). When several images share that release, the one
that does not require a GPU is used. Deploy fails when the catalog has no such
image. Pass `--image` to choose the release yourself; run `phala os-images` to
list the available images. With `--image`, deploy fails instead of guessing when
the image is unknown.

An update with `--cvm-id` and no `--image` never changes the CVM's OS image.
`--dev` uses the dev box on dstack 0.6 and newer, and the image's own SSH server
on a dev OS image below 0.6. On a production image below 0.6 the update fails
before sending anything and names an image you can pass with `--image`.

On dstack 0.6 and newer there is no dev OS image. `--dev` adds the
certificate-only `dev-box` service to your compose. This privileged container
shares the host PID, network and UTS namespaces. It mounts the host filesystem,
Docker socket, guest-agent socket, shared terminals, and persistent host-key and
home volumes. Do not combine it with `docker_cleanup`, which removes those volumes.

The gateway sends the client address over PROXY protocol v2 to `go-mmproxy`
on port 22. The proxy forwards the connection to a separate local SSH server.
Phala Cloud enables this protocol for port 22 in your existing or default port
policy, preserving the other ports and the restriction mode.

A certificate-only dev box requires at least one registered SSH account key on
a new deployment, or at least one key already authorized for the CVM on an
update. Add a key with `phala ssh-keys add` and, for an existing CVM, authorize
it with `phala ssh-keys grant` before deploying. The CLI refuses certificate
mode when the required key is missing. `--ssh-pubkey` and environment values
cannot register or authorize a key and are not used by this dev box. Use
`phala ssh` to connect; it requests and renews a certificate for an authorized
local identity.

The CLI refuses compose files it would have to overwrite: a conflicting
service using the dev-box image, a service named `dev-box` that is something
else, the four dev-box keys on another service, or a top-level volume named
`ssh-host-keys` or `home`. A compose that already declares a usable platform
service is left untouched, whichever way it is written (anchors, merge keys,
flow mappings and inline comments included). Compose files the CLI cannot read
as YAML are refused instead of extended, so a file never ends up with duplicate
dev-box services. Existing 0.5 dev images, previously deployed legacy dev boxes,
and custom dev-box images are not rewritten automatically.

Below 0.6 sshd lives in the image, so `--dev --image <slug>` deploys the dev variant of the
release you named. The backend ignores `prefer_dev` when the request names an
image, and a production image of that release would deploy a CVM without sshd:
the CLI resolves the variant from the OS image catalog and fails, listing the
catalog, when that release has none.

`--dev` edits your local compose file. When it adds the dev box, the CLI
writes the new compose back to the file you passed with `-c` (or that
`phala.toml` names) before deploying, prints a unified diff of the change on
stderr, and submits the file for preparation. There is no confirmation prompt.
The file is replaced atomically and keeps its line endings and trailing newline;
a symlink is followed, so the link stays. The local service has no `environment`
block. Phala Cloud adds the SSH CA public keys and prepares the port policy
before computing the final app compose hash. Review the prepared manifest and
use its hash for on-chain authorization, not a hash of the local file.

With `--json`, stdout stays a single JSON document and the
result carries `compose_file_updated` with the path that was written. A compose
that already has the dev box is not touched. Nothing is written for a pre-0.6
dev image, for an `--app-compose` document, or when the compose file is not a
regular file (for example a pipe); in the last two cases the CLI deploys the
compose with the dev box and notes that it is not in your local file.

A create records how `--dev` was satisfied in
`~/.phala-cloud/state.json`, keyed by the CVM's `vm_uuid`. On a later update,
the CLI keeps a dev-box service already present in the compose being submitted.
If the record says a dev box exists but the local compose omits that service,
the CLI refuses to reconstruct it from a different template: add the exact
deployed service to the compose, pass `--dev` to explicitly choose the current
dev configuration for this OS image, or pass `--no-dev-os` to remove dev-box
access. Records are committed only
after the API accepts the change: a failed deploy never changes what the next
one does.

A legacy dev box is the exception. When the deployed compose has a service on an
older `dstack-dev-box` image and the compose you submit leaves it out, the update
sends the deployed service along unchanged, with or without `--dev`, so SSH keys
keep working. Your local file is not edited. To move to the certificate dev box,
pass `--dev --upgrade-dev-box`, or put the new service in your compose. The flag
also replaces a legacy dev-box service that your compose still includes, keeping
its name. The update is refused if your compose uses one of the dev box's volumes
for something else. SSH login
then uses certificates.

#### Your own SSH CA

By default the certificate dev box trusts the Phala Cloud SSH CA. To have it
trust yours instead, pass the CA's public key:

```bash
phala deploy --dev --ssh-ca ./team_ca.pub
```

`--ssh-ca` takes a file with one `ssh-ed25519` public key per line, or a single
key. Private keys are refused. The CLI writes the keys to
`SSH_USER_CA_KEYS` on the dev-box service and saves it to your compose file. No
SSH key on your account is needed.

Sign a user key and connect:

```bash
ssh-keygen -s team_ca -I alice -n <app_id> -V +1h id_ed25519.pub
phala ssh <app_id> -- -i id_ed25519
```

On a CVM that already has the certificate dev box, `--ssh-ca` replaces the CA,
with or without `--dev`. Updates without it keep the deployed CA. To move a
legacy dev box to your CA, add `--dev --upgrade-dev-box`. Dev OS images (below
dstack 0.6) take SSH keys, not a CA.

A new CVM deployed with `--ssh-ca` gets no default restrict-mode port policy, so
all its ports stay open. Set a [port policy](#gateway-port-policy) if you want
them restricted.

If your compose has the certificate dev box without `environment` and the
deployed box has a CA, the update sends the deployed `environment` as it is.

`--dev --upgrade-dev-box` resets the dev box to the Phala Cloud template and
keeps the CVM's OS image, which must be dstack 0.6 or newer (otherwise pass
`--image`). Use it to go back from your own CA. A carried CA is
not updated when Phala Cloud rotates its CA; run `phala deploy --cvm-id <id>
--dev --upgrade-dev-box` to reset to the current Phala Cloud CA.

An `--app-compose` update sends the dev-box settings as that document gives them;
nothing is carried over from the deployed box.

A missing record is not read as "turn SSH off". When the CVM was deployed from
another machine, or before this CLI kept records, the update checks the deployed
compose. If it finds a dev-box service missing from the local compose, the CLI
requires you to add that service or explicitly choose `--dev` or `--no-dev-os`;
it will not substitute a new service silently. When the server does not return
the compose while reporting SSH access, the CLI also requires an explicit
choice rather than silently dropping it.

Legacy SSH behavior remains for pre-0.6 dev images and previously deployed
legacy dev boxes. Their existing authorized-key and environment settings are
not rewritten by this CLI.

```bash
$ phala deploy --dev
$ phala deploy --dev --image dstack-0.6.0
```

### Deploy with Ethereum KMS

```bash
$ phala deploy --kms eth \
  --private-key 0x1234... \
  --rpc-url https://eth-mainnet.g.alchemy.com/v2/...
```

### Deploy with Fast Ethereum KMS

```bash
$ phala deploy --kms fast-eth \
  --private-key 0x1234... \
  --rpc-url https://eth-mainnet.g.alchemy.com/v2/...
```

### Deploy with Base KMS

```bash
$ phala deploy --kms base \
  --private-key 0x1234... \
  --rpc-url https://base-mainnet.g.alchemy.com/v2/...
```

### Deploy with custom App ID

```bash
$ phala deploy --custom-app-id app_custom123 --nonce 42
```

### Deploy to specific node

```bash
$ phala deploy --node usw5
```

### Deploy with pre-launch script

```bash
$ phala deploy --pre-launch-script ./setup.sh
```

An empty script file keeps the default Phala Cloud script. To explicitly disable all pre-launch scripts instead:

```bash
$ phala deploy --no-pre-launch-script
```

### Deploy unlisted CVM (private)

```bash
$ phala deploy --no-listed --no-public-logs --no-public-sysinfo
```

## Exit codes

- `0`: the CVM was deployed or updated, or a GPU rental order was submitted.
- `1`: the deployment failed, or a GPU rental order was declined at the confirmation.
- `3`: with `--json`, a GPU rental order needs payment first. stdout carries `payment_url`; see [Deploy a GPU instance type](#deploy-a-gpu-instance-type).

## Error Codes

Common deployment errors:

| Code     | Description                               | Solution                                                 |
| -------- | ----------------------------------------- | -------------------------------------------------------- |
| ERR-1001 | Instance type not found                   | Check available types with `phala instance-types`        |
| ERR-1002 | No available resources match requirements | Try different instance type or region                    |
| ERR-1003 | Insufficient CPU capacity                 | Reduce CPU requirements or try different region          |
| ERR-1004 | Insufficient memory                       | Reduce memory requirements or try different region       |
| ERR-2003 | OS image not available                    | Use `--image` to specify valid image version             |
| ERR-2005 | Node not accessible                       | Node may be offline, try different node or omit `--node` |

## Instance Types

Common instance types:

- `tdx.small` - 2 vCPU, 4GB RAM
- `tdx.medium` - 4 vCPU, 8GB RAM
- `tdx.large` - 8 vCPU, 16GB RAM
- `tdx.xlarge` - 16 vCPU, 32GB RAM

See all types: `phala instance-types`

## Regions

Available regions:

- `us-west` - US West Coast
- `us-east` - US East Coast
- `eu-central` - Central Europe
- `ap-southeast` - Southeast Asia

## KMS Contracts

Run `phala kms list` to view available KMS contract slugs, or `phala kms info <slug>` to inspect a contract.

### Phala KMS (Default)

Managed by Phala Cloud:

```bash
$ phala deploy --kms phala
```

### Ethereum KMS

Use Ethereum wallet for key management (`--kms ethereum` is a deprecated alias for `--kms eth`):

```bash
$ phala deploy --kms eth \
  --private-key 0x... \
  --rpc-url https://eth-mainnet.g.alchemy.com/v2/...
```

### Fast Ethereum KMS

Use the fast-finality Ethereum KMS contract:

```bash
$ phala deploy --kms fast-eth \
  --private-key 0x... \
  --rpc-url https://eth-mainnet.g.alchemy.com/v2/...
```

### Base KMS

Use Base network wallet:

```bash
$ phala deploy --kms base \
  --private-key 0x... \
  --rpc-url https://base-mainnet.g.alchemy.com/v2/...
```
