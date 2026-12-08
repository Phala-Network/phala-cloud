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

The launch token gates every boot of a CVM whose compose carries `requirements.launch_token_hash`. An app holds two token slots: the active token, which its CVMs boot with, and a pending token being rotated in. Rotating or removing a token changes each CVM's compose, so every step is staged as a CVM draft first. Nothing restarts until you apply a draft.

```bash
phala apps launch-token status <app_id> [--json]
phala apps launch-token set <app_id> [--token <token>] [--no-stage]
phala apps launch-token stage <app_id> [--target pending|none] [--dry-run]
phala apps launch-token promote <app_id>
phala apps launch-token discard <app_id>
phala apps launch-token clear <app_id>
```

- `status` shows the active and pending hashes and which slot each CVM's compose carries: `active`, `pending`, `none` (no hash), `stale` (a hash neither token opens, so the CVM cannot boot) or `unknown` (the compose could not be read). A staged draft that changes the hash is listed too.
- `set` creates the pending token and prints it once; store it. Without `--token` (at least 32 bytes), Phala Cloud generates one. It then previews the stage with a dry run and stages a draft on every CVM, and shows the per-CVM results (the preview alone when no CVM would change). `--no-stage` only creates the pending token. It fails if CVMs already carry the current pending hash.
- `stage` stages the pending token's hash (`--target pending`, the default) or the removal of the hash (`--target none`) on every CVM. `--dry-run` previews without storing any draft. A CVM that fails is reported in its own result and does not stop the others.
- `promote` makes the pending token the active one. It is refused while a CVM still carries the old active hash.
- `discard` drops the pending token and keeps the active one. It is refused while a CVM carries its hash or a CVM's draft sets it; the error names those CVMs. Apply their drafts and promote, or drop a draft first with `phala cvms draft discard <cvm_id>` (this drops all of that CVM's staged changes).
- `clear` removes both tokens. While a CVM carries a hash or a CVM's draft sets one, it stages the removal of the hash on those CVMs instead and prints the next steps. In that case it exits with code 1, because the tokens are not cleared yet; apply the drafts and run it again.

Rotate a token in three steps:

```bash
# 1. Create the pending token and stage its hash on every CVM
phala apps launch-token set 0123456789abcdef0123456789abcdef01234567

# 2. Review and apply each CVM's draft. Applying restarts the CVM.
phala cvms draft show <cvm_id>
phala cvms draft apply <cvm_id> --wait

# 3. After every CVM has applied its draft
phala apps launch-token promote 0123456789abcdef0123456789abcdef01234567
```

The next steps list every CVM that holds a staged draft, including drafts from an earlier run. A CVM whose hash neither token opens (`stale`), or whose compose could not be read (`unknown`), gets its own line instead.

With `--json`, any failure is a failure envelope (`success: false`) and exit code 1. This includes CVMs that could not be staged and a `clear` that only staged. `set` always puts `launch_token` and `launch_token_hash` under `details` of a failure after the token was created, because the token is shown only once.

A staged compose change can need an on-chain registration on a contract-owned KMS; the results mark those CVMs, and `phala cvms draft apply` takes the signing key.

To remove the token, run `phala apps launch-token clear <app_id>`, apply each CVM's draft, then run `clear` again.

`phala deploy --cvm-id <id> --launch-token-hash <hash>` still sets a CVM's hash directly, but it applies the change and restarts the CVM immediately. Phala Cloud and the node operator can read the token, so it only protects against parties who know the public compose.

## List and revoke registered compose hashes

    phala apps compose-hashes list 0123456789abcdef0123456789abcdef01234567
    phala apps compose-hashes revoke <app-id> <compose-hash>

The list shows registered compose hashes that are outside a CVM's running or previous versions. It reads registration from the latest block, not what the KMS honors yet. A hash marked `pending` may still be used by a draft or deployment. You can revoke only a hash marked `unused`.

To revoke, set `PRIVATE_KEY` to the app owner's wallet key. Review the hash, app contract, and chain before confirming. Use `--yes` to confirm in a script or with `--json`. Revocation cannot take back keys already released.

The command waits for a transaction receipt, not finality. It reports the block that includes the revocation. It does not check whether the KMS has stopped honoring the hash.
