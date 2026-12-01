# GPU policy

Choose how a GPU CVM attests its GPUs, and recover a CVM whose GPUs fail to start.

The GPU policy is stored in the CVM's app compose as `requirements.gpu_policy`. The guest measures the object exactly as sent, so changing it changes the compose hash. A running CVM restarts; a stopped CVM stays stopped. It needs a GPU instance type and dstack OS 0.6.0 or later.

## Supported configurations

| Configuration   | Policy                                          | GPU mode              | Trade-off                                                                              |
| --------------- | ----------------------------------------------- | --------------------- | -------------------------------------------------------------------------------------- |
| Default         | none                                            | Platform default      | Full GPU attestation                                                                   |
| Attestation off | `{"attest_gpu": false}`                         | Platform default      | GPU memory is still protected. No GPU evidence. Recovers from GPU attestation failures |
| DevTools        | `{"allow_devtools": true, "attest_gpu": false}` | DevTools (B200, B300) | Profiling and debug tools work. GPU memory is not confidential. No GPU evidence        |

Platform default: confidential computing on; an 8-GPU H200 machine uses protected PCIe instead. Only DevTools changes the GPU mode.

## Commands

    phala gpu-policy show --cvm-id <id>
    phala gpu-policy set attestation-off --cvm-id <id>
    phala gpu-policy set devtools --cvm-id <id>
    phala gpu-policy set --file policy.json --cvm-id <id>
    phala gpu-policy reset --cvm-id <id>

`set` replaces the whole policy; nothing is merged. `reset` returns to the default policy. Add `--stage` to put the change in the CVM draft and apply it later with `phala cvms draft apply`.

At create time, pass `--gpu-policy attestation-off|devtools` or `--gpu-policy-file <path>` to `phala deploy`. The same flags replace the policy when you deploy with `--cvm-id`.

## Rescue a CVM whose GPUs fail to start

A failed GPU boot leaves the CVM stopped. Turn GPU attestation off, then start it:

    phala gpu-policy set attestation-off --cvm-id <id> --yes && phala cvms start <id>

See `docs/gpu-policy.md` for every option.
