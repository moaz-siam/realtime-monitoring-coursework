# Temporary origin setup and cleanup

## Before using the one-hour VM

Ask Kube Labs whether the chosen disposable machine can accept **direct public HTTP ingress from your Fedora desktop** on a provider-permitted port, or whether the provider can document an uncached route to a single VM. Standard private HTTPS app links require a signed-in session according to the [Kube Labs CLI documentation](https://kube-labs.com/docs/cli) and [cloud machine documentation](https://kube-labs.com/cloud-machines). SSH and outbound access establish neither inbound HTTP nor direct routing. If only a mediated route is available, obtain instructor acceptance before counting it as a single origin. This harness currently admits the direct-origin baseline.

Use Ubuntu 24.04 and Small (1 unit) if the provider offers them. Launch only after direct ingress is confirmed and you are ready to run the commands below. Record the actual public address or hostname, permitted public port, local listening address and port, and remaining VM time. Keep the production VPS outside this experiment. Use the provider's existing permissions and documented ingress. Leave firewall rules, privileged services and TLS configuration alone.

## In your own SSH session on the disposable VM

Check `curl --version`, `python3 --version` and `command -v sha256sum`. Use the provider's confirmed local bind address and unprivileged port. Replace the two placeholders below with those values. If the tools or permitted route are unavailable, stop and report the prerequisite.

```bash
VM_BIND='<provider-confirmed local bind address>'
VM_PORT='<provider-confirmed unprivileged port>'
(
  set -eu
  asset_dir=$(mktemp -d /tmp/lab03-origin.XXXXXXXX)
  cd "$asset_dir"
  curl --fail --location --proto '=https' --proto-redir '=https' --max-time 30 \
    'https://cdn.jsdelivr.net/npm/chart.js@4.5.1/dist/chart.umd.min.js' -o chart.umd.min.js
  curl --fail --location --proto '=https' --proto-redir '=https' --max-time 30 \
    'https://cdn.jsdelivr.net/npm/chart.js@4.5.1/LICENSE.md' -o LICENSE-Chart.js.md
  curl --fail --location --proto '=https' --proto-redir '=https' --max-time 30 \
    'https://cdn.jsdelivr.net/npm/@kurkle/color@0.3.2/LICENSE.md' -o LICENSE-kurkle-color.md
  printf '%s  %s\n' '48444a82d4edcb5bec0f1965faacdde18d9c17db3063d042abada2f705c9f54a' 'chart.umd.min.js' | sha256sum -c -
  exec python3 -m http.server "$VM_PORT" --bind "$VM_BIND" --directory "$asset_dir"
)
```

The foreground server exposes only the new directory containing the canonical asset and MIT notices. Keep that terminal open during the test. A direct HTTP endpoint would take the form `http://<public-host>:<public-port>/chart.umd.min.js`. Use HTTPS only if the provider already supports a valid direct HTTPS endpoint. The public port need not match the VM port if the provider documents a mapping.

## Verify from Fedora and confirm Gate B

Open the exact asset URL in Chrome as a direct navigation. You can also use this separate verification from Fedora once the origin is authorized. It records the status and headers without following redirects, verifies the decoded asset and removes only the temporary local verification file.

```bash
ORIGIN_URL='<actual authorized resource URL>'
(
  set -eu
  checked_file=$(mktemp /tmp/lab03-origin-check.XXXXXXXX)
  trap 'rm -- "$checked_file"' EXIT
  status=$(curl --silent --show-error --fail --compressed --max-time 15 \
    --dump-header /dev/stderr --output "$checked_file" --write-out '%{http_code}' "$ORIGIN_URL")
  test "$status" = 200
  printf '%s  %s\n' '48444a82d4edcb5bec0f1965faacdde18d9c17db3063d042abada2f705c9f54a' "$checked_file" | sha256sum -c -
)
```

Send the exact reachable URL when you confirm the temporary origin is authorized and ready. Also state the provider-supported route and the remaining time. Keep credentials and signed URLs private. A tunnel, login page, CDN redirect or cache proxy cannot be counted as direct origin evidence. When evidence collection finishes, Ctrl+C stops the dedicated server, and you can stop or let the disposable VM expire through Kube Labs.
