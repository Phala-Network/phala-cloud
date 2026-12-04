# phala kms

List and inspect the KMS contracts that `phala deploy --kms <slug>` can use.

## Usage

    phala kms <subcommand> [options]

## Subcommands

### kms list / kms ls

List all KMS contracts. Every page is fetched, so the output is complete.

#### Usage

    phala kms list [options]
    phala kms ls [options]

#### Options

| Flag            | Default | Description |
| --------------- | ------- | ----------- |
| `--json` / `-j` | false   | JSON output |

#### Columns

| Column             | Description                                                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `SLUG`             | Value to pass to `phala deploy --kms`. `-` means the contract has no slug and cannot be selected with `--kms`.                           |
| `LABEL`            | Display name, or `-`                                                                                                                     |
| `CHAIN`            | Chain the contract lives on (`phala` for the off-chain Phala KMS)                                                                        |
| `CONTRACT_ADDRESS` | On-chain address, or `phala`                                                                                                             |
| `FINALITY`         | Block tag the KMS reads and the typical wait for it, such as `finalized (~13m)` or `latest (~0s)`. `-` when not reported or for `phala`. |
| `NODES`            | Number of KMS nodes                                                                                                                      |

`eth` and `fast-eth` share Ethereum mainnet. `eth` waits for finalized blocks, while `fast-eth` reads `latest` blocks and does not wait for finality.

The table lists `phala` first, then the other contracts by slug. With `--json`, the response has the same shape as the API list response (`items`, `total`, `page`, `page_size`, `pages`). `items` holds the contracts from all pages in API order, and `page`, `page_size` and `pages` describe that single combined page.

#### Examples

    $ phala kms list
    SLUG      LABEL                     CHAIN     CONTRACT_ADDRESS                            FINALITY         NODES
    phala     Phala KMS                 phala     phala                                       -                5
    base      -                         base      0x2222222222222222222222222222222222222222  -                1
    eth       Ethereum                  ethereum  0x1111111111111111111111111111111111111111  finalized (~13m) 3
    fast-eth  Ethereum (Fast Finality)  ethereum  0x1111111111111111111111111111111111111111  latest (~0s)     2

    $ phala kms list --json

### kms info

Show one contract, including its block tag, finality ETA and public keys.

    phala kms info <slug> [--json]
