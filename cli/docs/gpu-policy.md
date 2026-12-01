# phala gpu-policy

Show or change the GPU policy of a GPU CVM.

The GPU policy is part of the CVM's app compose (`requirements.gpu_policy`). The guest measures the object exactly as sent, so changing it changes the compose hash. A running CVM restarts; a stopped CVM stays stopped.

## Supported configurations

| Configuration   | Policy                                          | GPU mode              | Trade-off                                                                                                    |
| --------------- | ----------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------ |
| Default         | none                                            | Platform default      | Full GPU attestation                                                                                         |
| Attestation off | `{"attest_gpu": false}`                         | Platform default      | GPU memory is still protected, but there is no GPU evidence. Use it to recover from GPU attestation failures |
| DevTools        | `{"allow_devtools": true, "attest_gpu": false}` | DevTools (B200, B300) | Profiling and debug tools work. GPU memory loses confidentiality and there is no GPU evidence                |

Platform default: confidential computing on; an 8-GPU H200 machine uses protected PCIe instead. Only DevTools changes the GPU mode.

`allow_debug`, `allow_insecure_boot` and `rego` are also accepted through `--file` or `--stdin`, but they are not promoted. With the current GPU attestation tool, `allow_debug` and `allow_insecure_boot` have no effect.

The policy needs a GPU instance type and dstack OS 0.6.0 or later.

## Usage

    phala gpu-policy show [options]
    phala gpu-policy set [attestation-off|devtools] [options]
    phala gpu-policy reset [options]

All three commands take the CVM from `--cvm-id`, `--interactive`, or the CVM ID in `phala.toml`.

## show

Prints the stored policy (or "not set"), the configuration it maps to, the GPU mode Phala Cloud expects, the mode observed on each GPU, the OS image and whether it supports a GPU policy, and any staged draft entry that changes the policy.

| Flag            | Default | Description                                         |
| --------------- | ------- | --------------------------------------------------- |
| `--cvm-id <id>` |         | CVM identifier (UUID, app_id, instance_id, or name) |
| `--json` / `-j` | false   | JSON output                                         |

## set

Replaces the whole policy. The request carries the full object, so nothing is merged with the stored policy and there is no read-modify-write.

Give exactly one policy source:

| Source                  | Sends                                                                                         |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `attestation-off`       | `{"attest_gpu": false}`                                                                       |
| `devtools`              | `{"allow_devtools": true, "attest_gpu": false}`                                               |
| `--file <path>`         | The JSON object in the file, exactly as written                                               |
| `--file -` or `--stdin` | The JSON object read from stdin. Needs `--yes`, because stdin is taken and the CLI cannot ask |

The CLI checks a policy file before it sends anything: it must be a non-empty JSON object that uses only `allow_debug`, `allow_devtools`, `allow_insecure_boot`, `attest_gpu` (all booleans) and `rego` (a non-empty string), with no `null` values. `{}` and `null` are refused; use `phala gpu-policy reset` to return to the default policy. An explicit default such as `{"attest_gpu": true}` is sent as written and measures differently from no policy.

## reset

Removes the policy, so the CVM returns to the default policy (GPU attestation on).

## Write options

Both `set` and `reset` take these options.

| Flag                        | Default | Description                                                                                                                                                                                          |
| --------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `--yes`                     | false   | Skip the confirmation prompt. Required when the CLI cannot ask (no terminal, `--json`, or stdin carries the policy)                                                                                  |
| `--wait`                    | false   | Wait for the update to finish, including on-chain finality when required                                                                                                                             |
| `--stage`                   | false   | Stage the change in the CVM draft instead of applying it. Apply it later with `phala cvms draft apply`. Cannot be combined with `--wait`, `--prepare-only`, `--compose-hash` or `--transaction-hash` |
| `--prepare-only`            | false   | On-chain KMS: prepare the update and print the compose hash without signing                                                                                                                          |
| `--compose-hash <hash>`     |         | On-chain KMS: confirm a prepared update (use with `--transaction-hash`, without a policy source)                                                                                                     |
| `--transaction-hash <hash>` |         | Transaction that registered the compose hash, or `already-registered`                                                                                                                                |
| `--private-key <key>`       |         | Private key for on-chain KMS (or `PRIVATE_KEY`)                                                                                                                                                      |
| `--rpc-url <url>`           |         | RPC URL for on-chain KMS (or `ETH_RPC_URL`)                                                                                                                                                          |

If the stored policy already equals the requested one (same keys and values), the command prints "No change" and exits 0 without restarting the CVM. The comparison includes the key set: `{"attest_gpu": false}` and `{"attest_gpu": false, "allow_devtools": false}` measure differently, so the second one restarts the CVM.

## Recover a CVM whose GPUs fail to start

A CVM whose guest rejects its GPUs (for example an attestation failure) ends up `stopped`. Turn GPU attestation off on the stopped CVM and start it again:

    $ phala gpu-policy set attestation-off --cvm-id <id> --yes && phala cvms start <id>

The update keeps the CVM stopped; `phala cvms start` boots it with the new policy. If a start is still in progress, stop the CVM first with `phala cvms stop`.

## Examples

    $ phala gpu-policy show --cvm-id my-cvm
    $ phala gpu-policy set attestation-off --cvm-id my-cvm
    $ phala gpu-policy set devtools --cvm-id my-cvm --wait
    $ phala gpu-policy set --file gpu-policy.json --cvm-id my-cvm
    $ cat gpu-policy.json | phala gpu-policy set --stdin --yes --cvm-id my-cvm
    $ phala gpu-policy reset --cvm-id my-cvm
    $ phala gpu-policy set devtools --cvm-id my-cvm --stage && phala cvms draft apply my-cvm

## Deploy

`phala deploy` sets the same policy when it creates or updates a CVM:

    $ phala deploy --compose docker-compose.yml --instance-type <gpu-instance-type> --gpu-policy attestation-off
    $ phala deploy --cvm-id my-cvm --compose docker-compose.yml --gpu-policy-file gpu-policy.json

See [deploy](./deploy.md).
