# phala apps

List deployed CVMs (Confidential Virtual Machines).

## Usage

```bash
phala apps [options]
```

## Options

| Flag                     | Default | Description                                                            |
| ------------------------ | ------- | ---------------------------------------------------------------------- |
| `--page <number>`        | 1       | Page number for pagination                                             |
| `--page-size <number>`   | 50      | Number of items per page (max: 100)                                    |
| `--search <query>`       |         | Search by name, app_id, vm_uuid, or instance_id                        |
| `--status <status>`      |         | Filter by CVM status (repeatable)                                      |
| `--listed`               |         | Filter to only listed CVMs                                             |
| `--no-listed`            |         | Filter to only unlisted CVMs                                           |
| `--base-image <name>`    |         | Filter by base OS image name                                           |
| `--instance-type <type>` |         | Filter by instance type                                                |
| `--kms <slug>`           |         | Filter by KMS contract slug (e.g., `phala`, `eth`, `fast-eth`, `base`) |
| `--kms-type <type>`      |         | [Deprecated] Filter by KMS type (use `--kms` instead)                  |
| `--node <name>`          |         | Filter by node name                                                    |
| `--region <region>`      |         | Filter by region                                                       |
| `-j, --json`             | false   | Output in JSON format                                                  |

## CVM Status Values

Common status values for filtering:

- `pending` - CVM is being created
- `starting` - CVM is starting up
- `running` - CVM is running normally
- `stopped` - CVM has been stopped
- `error` - CVM encountered an error
- `terminated` - CVM has been terminated

## Examples

### List all CVMs

```bash
$ phala apps
CVMs (3 total):

  app_abc123  my-production-app   running   tdx.medium  us-west
  app_def456  staging-api         running   tdx.small   us-east
  app_ghi789  test-app            stopped   tdx.small   eu-central
```

### Search by name

```bash
$ phala apps --search production
CVMs (1 total):

  app_abc123  my-production-app   running   tdx.medium  us-west
```

### Filter by status

```bash
$ phala apps --status running
CVMs (2 total):

  app_abc123  my-production-app   running   tdx.medium  us-west
  app_def456  staging-api         running   tdx.small   us-east
```

### Filter by multiple statuses

```bash
$ phala apps --status running --status starting
```

### Filter by instance type

```bash
$ phala apps --instance-type tdx.medium
CVMs (1 total):

  app_abc123  my-production-app   running   tdx.medium  us-west
```

### Filter by region

```bash
$ phala apps --region us-west
CVMs (1 total):

  app_abc123  my-production-app   running   tdx.medium  us-west
```

### Filter by KMS contract slug

```bash
$ phala apps --kms fast-eth
```

### Show only listed CVMs

```bash
$ phala apps --listed
```

### Show only unlisted CVMs

```bash
$ phala apps --no-listed
```

### JSON output

```bash
$ phala apps --json
{
  "apps": [
    {
      "app_id": "app_abc123",
      "name": "my-production-app",
      "status": "running",
      "instance_type": "tdx.medium",
      "region": "us-west",
      "vcpu": 4,
      "memory_gb": 8,
      "created_at": "2026-01-15T10:30:00Z",
      "url": "https://app_abc123.phala.cloud"
    }
  ],
  "total": 3,
  "page": 1,
  "page_size": 50
}
```

### Pagination

```bash
$ phala apps --page 2 --page-size 10
```

### Extract specific field with jq

```bash
$ phala apps --json | jq -r '.apps[] | .app_id'
app_abc123
app_def456
app_ghi789
```

### Count running CVMs

```bash
$ phala apps --status running --json | jq '.total'
2
```

### List all CVM URLs

```bash
$ phala apps --json | jq -r '.apps[] | .url'
https://app_abc123.phala.cloud
https://app_def456.phala.cloud
https://app_ghi789.phala.cloud
```

### Find CVMs using specific base image

```bash
$ phala apps --base-image ubuntu-22.04
```

### Search by app ID

```bash
$ phala apps --search app_abc123
```

### Combine multiple filters

```bash
$ phala apps --status running \
  --instance-type tdx.medium \
  --region us-west
```

## Launch token

The launch token gates every boot of a CVM whose compose carries `requirements.launch_token_hash`. An app keeps every token it has issued and never deletes one; the newest token is the one you stage. A CVM boots with the token its compose names, so older revisions that name an older token keep booting. Turning the token on or off changes each CVM's compose, so every change is staged as a CVM draft first. Nothing restarts until you apply a draft. To revoke a leaked token, remove its compose hash from the KMS allowlist.

```bash
phala apps launch-token status <app_id> [--json]
phala apps launch-token set <app_id> [--token <token>] [--no-stage]
phala apps launch-token stage <app_id> [--target newest|none] [--dry-run]
phala apps launch-token cancel <app_id>
```

- `status` shows the app's state: `off` (no CVM carries a hash and no draft sets one), `on` (every CVM carries the same hash and no draft changes it) or `changing`. While a change is under way it shows where the CVMs are going and how many are already there. For each CVM it shows whether the compose requires a token (`unknown` when the compose could not be read), the hash it carries, and the hash its staged draft sets or removes.
- `set` issues a token and prints it once; store it. Without `--token` (at least 32 bytes), Phala Cloud generates one. It then previews the stage with a dry run and stages a draft on every CVM, and shows the per-CVM results with the compose diff (the preview alone when no CVM would change). `--no-stage` only issues the token.
- `stage` stages the newest token's hash (`--target newest`, the default) or the removal of the hash (`--target none`) on every CVM. `--dry-run` previews without storing any draft. A CVM that fails is reported in its own result and does not stop the others.
- `cancel` removes the staged launch token entries from every CVM's draft. Other staged changes and all tokens stay, and repeating it changes nothing.

Turn the launch token on, or move to a newer token, in two steps:

```bash
# 1. Issue a token and stage its hash on every CVM
phala apps launch-token set 0123456789abcdef0123456789abcdef01234567

# 2. Review and apply each CVM's draft. Applying restarts the CVM.
phala cvms draft show <cvm_id>
phala cvms draft apply <cvm_id> --wait
```

When every CVM has applied its draft, `phala apps launch-token status <app_id>` reports the state `on`.

To turn the launch token off, stage the removal of the hash and apply each CVM's draft. Once every CVM has applied it, the state is `off`:

```bash
phala apps launch-token stage 0123456789abcdef0123456789abcdef01234567 --target none
phala cvms draft apply <cvm_id> --wait
```

The next steps list every CVM that holds a staged draft, including drafts from an earlier run. A CVM whose compose could not be read gets its own line instead.

With `--json`, any failure is a failure envelope (`success: false`) and exit code 1. This includes CVMs that could not be staged. `set` always puts `launch_token` and `launch_token_hash` under `details` of a failure after the token was created, because the token is shown only once.

A staged compose change can need an on-chain registration on a contract-owned KMS; the results mark those CVMs, and `phala cvms draft apply` takes the signing key.

`phala deploy --cvm-id <id> --launch-token-hash <hash>` still sets a CVM's hash directly, but it applies the change and restarts the CVM immediately. Phala Cloud and the node operator can read the token, so it only protects against parties who know the public compose.

## List and revoke registered compose hashes

    phala apps compose-hashes list 0123456789abcdef0123456789abcdef01234567
    phala apps compose-hashes revoke <app-id> <compose-hash>

The list shows registered compose hashes that are outside a CVM's running or previous versions. It reads registration from the latest block, not what the KMS honors yet. A hash marked `pending` may still be used by a draft or deployment. You can revoke only a hash marked `unused`.

To revoke, set `PRIVATE_KEY` to the app owner's wallet key. Review the hash, app contract, and chain before confirming. Use `--yes` to confirm in a script or with `--json`. Revocation cannot take back keys already released.

The command waits for a transaction receipt, not finality. It reports the block that includes the revocation. It does not check whether the KMS has stopped honoring the hash.
