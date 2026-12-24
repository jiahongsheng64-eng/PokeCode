#!/bin/sh
# Single paired desktop. Run as administrator on the same VPS used for this profile.
set -eu
address=${1:?Pass the public IPv4 address assigned to this VPS}
test "$(id -u)" -eq 0
ip -o -4 addr show | awk '{print $4}' | cut -d/ -f1 | grep -Fxq -- "$address"
unit=safecode-phone
path=/etc/systemd/system
bin=/lib/systemd/systemd-socket-proxyd
test -x "$bin"
test "$(sysctl -n net.ipv4.ip_unprivileged_port_start)" -gt 987
test "$(sshd -T | awk '/^gatewayports / {print $2}')" = no
test "$(sshd -T | awk '/^allowtcpforwarding / {print $2}')" = yes
test ! -e "$path/$unit.socket"
test ! -e "$path/$unit.service"
test -z "$(ss -H -ltn '( sport = :38762 or sport = :987 )')"
ufw status | grep -q '^Status: active'
if ufw status | grep -q '38762'; then echo 'Review existing firewall rule' >&2; exit 1; fi
tmp=$(mktemp -d)
cleanup() {
    rm -f "$tmp/$unit.socket" "$tmp/$unit.service"
    rmdir "$tmp"
}
trap cleanup EXIT
cat > "$tmp/$unit.socket" <<EOF
[Unit]
Description=PokeCode mobile TLS entry
After=network-online.target
Wants=network-online.target
[Socket]
ListenStream=$address:38762
NoDelay=true
Backlog=24
[Install]
WantedBy=multi-user.target
EOF
cat > "$tmp/$unit.service" <<EOF
[Unit]
Description=PokeCode mobile TLS pass-through
Requires=$unit.socket
After=$unit.socket
[Service]
ExecStart=$bin --connections-max=6 --exit-idle-time=60s 127.0.0.1:987
DynamicUser=yes
NoNewPrivileges=yes
ProtectHome=yes
ProtectSystem=strict
PrivateTmp=yes
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectControlGroups=yes
ProtectKernelModules=yes
RestrictAddressFamilies=AF_INET AF_UNIX
RestrictSUIDSGID=yes
LockPersonality=yes
CapabilityBoundingSet=
MemoryMax=48M
TasksMax=8
EOF
systemd-analyze verify "$tmp/$unit.socket" "$tmp/$unit.service"
install -m 0644 "$tmp/$unit.socket" "$path/$unit.socket"
install -m 0644 "$tmp/$unit.service" "$path/$unit.service"
systemctl daemon-reload
systemctl enable --now "$unit.socket"
systemctl is-active "$unit.socket"
ufw allow in proto tcp to "$address" port 38762 comment 'SafeCode mobile TLS'
