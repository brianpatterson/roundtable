#!/usr/bin/env bash
# Renders cloud-init.yaml.tftpl the way OpenTofu does and runs it through Ubuntu 24.04's own
# cloud-init in a container: schema validation, then the users step on an image that (like
# DigitalOcean's) already has an `admin` group. Run from infra/. Needs tofu and Docker, but no
# `tofu init`, credentials or state.
set -euo pipefail

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir "$work/console"

cat >"$work/expr" <<EXPR
templatefile("$PWD/cloud-init.yaml.tftpl", {
  admin_ssh_public_key  = "ssh-ed25519 AAAAtest ci",
  deploy_ssh_public_key = "ssh-ed25519 AAAAdeploy ci",
  volume_device         = "/dev/disk/by-id/scsi-0DO_Volume_interview-app-data"
})
EXPR
tr '\n' ' ' <"$work/expr" |
  # In an empty directory: rendering needs only the template, not this configuration, its
  # backend or its state (all of which need credentials).
  (cd "$work/console" && TF_INPUT=0 tofu console) |
  sed -e '1s/^<<EOT$//' -e '$s/^EOT$//' >"$work/user-data.yaml"

# The droplet's user_data stays readable on the server for its lifetime, so it carries public
# keys only. The host key's private half is installed after boot (main.tf, terraform_data.host_key).
if grep -q "PRIVATE KEY" "$work/user-data.yaml"; then
  echo "✗ the rendered cloud-init contains a private key" >&2
  exit 1
fi

docker run --rm -v "$work:/seed:ro" ubuntu:24.04 bash -euc '
  export DEBIAN_FRONTEND=noninteractive
  apt-get -qq update >/dev/null
  apt-get -qq install -y cloud-init sudo >/dev/null 2>&1
  cloud-init schema --config-file /seed/user-data.yaml
  groupadd admin # present on DigitalOcean'"'"'s Ubuntu image
  cloud-init single --file /seed/user-data.yaml --name users_groups --frequency always >/dev/null 2>&1
  id ops
  grep -q "AAAAtest ci" /home/ops/.ssh/authorized_keys
  sudo -l -U ops | grep -q "NOPASSWD: ALL"
  id deploy
  grep -q "AAAAdeploy ci" /home/deploy/.ssh/authorized_keys
  # cloud-init generates a throwaway ed25519 host key (OpenTofu replaces it after boot).
  apt-get -qq install -y openssh-server >/dev/null 2>&1
  rm -f /etc/ssh/ssh_host_*
  cloud-init single --file /seed/user-data.yaml --name ssh --frequency always >/dev/null 2>&1
  [ "$(cut -d" " -f1 /etc/ssh/ssh_host_ed25519_key.pub)" = ssh-ed25519 ]
  # Containers are kept off the metadata service: the unit is written, and enabled in runcmd.
  cloud-init single --file /seed/user-data.yaml --name write_files --frequency always >/dev/null 2>&1
  grep -q "iptables -I DOCKER-USER -d 169.254.169.254 -j DROP" /etc/systemd/system/container-metadata-block.service
  grep -q "enable --now docker fail2ban container-metadata-block" /seed/user-data.yaml
  echo "✓ cloud-init creates ops (sudo) and deploy with their keys, a host key, and the metadata block"
'
