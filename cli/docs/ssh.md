# phala ssh

Connect to a CVM via SSH through the Phala Cloud gateway.

## Prerequisites

The CVM has to serve SSH: either a dev OS image (dstack 0.5 and older) or a
`dev-box` container declared in its compose (dstack 0.6 and newer, added by
`phala deploy --dev`). Legacy connections use `<app-id>-22.<gateway>`.
Certificate connections use `<principal>-22.<gateway>`, where the principal
is the instance ID or app ID returned by Phala Cloud.

## What do I need for a certificate?

You need `ssh-keygen`, a public key already authorized on the CVM, and
permission to manage that CVM's SSH keys. Run `phala ssh-keys show` to check
which keys the CVM authorizes.

`phala ssh` and `phala cp` read the deployed compose to detect certificate
mode. If the CLI cannot read it, it warns you and tries plain SSH. Use
`--certificate` to require certificate mode. You also need this flag for a
certificate dev box when you set `--gateway` or `gateway_domain` in
`phala.toml`; otherwise the CLI skips the API lookup.

The CLI uses a Phala Cloud certificate only when the dev box trusts the CA that
signs it. A dev box with your own `SSH_USER_CA_KEYS` gets a plain SSH
connection, so your own key or certificate (`-i`, `CertificateFile`, ssh config)
works. If no certificate can be issued, the CLI also tries plain SSH. The
exception is a dev box that Phala Cloud set up when you pass no identity: there
it reports the error. `--certificate` always requires a Phala Cloud certificate.

To set up a dev box with your own CA, deploy with `phala deploy --dev --ssh-ca
<path>` (see [deploy](deploy.md#your-own-ssh-ca)). Sign your key with
`ssh-keygen -s <ca> -I <identity> -n <app_id> -V +1h <key>.pub`, then run
`phala ssh <app_id> -- -i <key>`.

If you don't specify an identity, the CLI tries existing keys in `~/.ssh` in
this order: `id_rsa`, `id_ed25519`, `id_ecdsa`, `id_dsa`. It moves on only
when the CVM doesn't authorize that key. Only the public key goes to Phala
Cloud. The CLI caches certificates under `~/.phala-cloud/ssh-certificates`
and renews them when a quarter of their original lifetime remains, up to
five minutes before expiry.

## Usage

    phala ssh [cvm-id] [options] [-- ssh-options]

## Arguments

| Name     | Required | Description                                        |
| -------- | -------- | -------------------------------------------------- |
| `cvm-id` | No       | CVM ID, UUID, or name (uses linked CVM if omitted) |

## Options

| Flag                  | Short | Default | Description                                       |
| --------------------- | ----- | ------- | ------------------------------------------------- |
| `--port <port>`       | `-p`  | 443     | Gateway port (priority: CLI > phala.toml > 443)   |
| `--gateway <domain>`  | `-g`  |         | Gateway domain (priority: CLI > phala.toml > API) |
| `--timeout <seconds>` | `-t`  | 30      | Connection timeout                                |
| `--verbose`           | `-v`  | false   | Show verbose connection details                   |
| `--certificate`       |       | false   | Require certificate mode; query the API even with `--gateway` |
| `--dry-run`           |       | false   | Print SSH command without connecting; certificate mode may issue/cache a certificate |

## Pass-through Options

All arguments after `--` are passed directly to ssh. Trailing arguments are executed as remote commands.

Common pass-through options:

- `-i` — SSH identity file
- `-L` — Local port forwarding
- `-R` — Remote port forwarding
- `-D` — SOCKS proxy
- `-N` — No command (useful with port forwarding)
- `-v` — SSH verbose mode

Note: `-o ProxyCommand` is blocked for security reasons.

## HTTP Proxy

`phala ssh` and `phala cp` reach the gateway with `openssl s_client` as the SSH `ProxyCommand`. When `HTTPS_PROXY` (or `https_proxy`, which takes precedence) is set, the CLI adds `-proxy <host>:<port>` so the TLS connection goes through the proxy with HTTP CONNECT:

    $ HTTPS_PROXY=http://proxy.example.com:3128 phala ssh

`NO_PROXY` (or `no_proxy`) skips the proxy for matching hosts. It is a comma-separated list; each entry matches the host or any of its subdomains, with or without a leading dot, and `*` disables the proxy for every host.

Limits:

- Only `http://` proxies are supported. A value without a scheme is treated as `http://`, and the port defaults to 80. An `https://` or `socks5://` proxy fails with an error instead of connecting directly.
- Proxy credentials in the URL (`http://user:pass@host:port`) are not supported and fail with an error, so a password never ends up on the `ssh` command line.
- `HTTP_PROXY` and `ALL_PROXY` are not read. `NO_PROXY` entries with a port or a CIDR range are not matched.
- Requires an `openssl` with `s_client -proxy`: OpenSSL 1.1.0 or later, or LibreSSL (tested with LibreSSL 3.3.6 as shipped with macOS).

## Examples

Connect to linked CVM:

    $ phala ssh

Connect to specific CVM:

    $ phala ssh app_abc123

Forward local port 8080 to remote port 80:

    $ phala ssh -- -L 8080:localhost:80

Execute remote command:

    $ phala ssh -- ls /app

Print SSH command without executing:

    $ phala ssh --dry-run

Connect with verbose details:

    $ phala ssh --verbose

Use a custom SSH identity:

    $ phala ssh -- -i ~/.ssh/custom_key

For a certificate-mode dev box, the CLI requests a certificate for that identity.
To create a certificate file for use with native `ssh`, issue one with:

    $ phala ssh-keys certificate app_abc123 --key-file ~/.ssh/custom_key

This writes `~/.ssh/custom_key-cert.pub` and prints a native SSH command using
the principal returned by the certificate API for gateway routing. A later run
can renew that exact file; unrelated files are never overwritten.

Certificates last one hour by default. Workspace owners and admins can set the
lifetime to any duration from 5 minutes to 24 hours. The lifetime starts at
issuance. The certificate's start time is five minutes earlier to allow for
a slow guest clock. Revoking an SSH key stops
new certificates from being issued. A certificate you already have still works
until it expires, and revocation does not disconnect an existing SSH session.

Set up SOCKS proxy on port 1080:

    $ phala ssh -- -D 1080 -N
