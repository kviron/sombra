"""Update the existing Sombra VPS with a verified Linux export and automatic rollback.

Credentials use SOMBRA_RELEASE_ENV_FILE (or the ignored root .env), as publish-vps.py.
Only the binary and packaged Hermes modules are replaced. Service settings stay intact.
"""
import argparse
import hashlib
from pathlib import Path
import re
import runpy
import shlex

import paramiko


def sha256(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('version')
    parser.add_argument('--export', type=Path, required=True)
    parser.add_argument('--expected-current-sha256', required=True)
    options = parser.parse_args()
    if not re.fullmatch(r'\d+\.\d+\.\d+', options.version):
        parser.error('Invalid version')
    if not re.fullmatch(r'[a-f0-9]{64}', options.expected_current_sha256):
        parser.error('Expected current binary SHA-256 is required')
    package = options.export.resolve(strict=True)
    binary = package / 'mines-server'
    if binary.read_bytes()[:4] != b'\x7fELF':
        parser.error('The package must contain a Linux ELF binary')
    plugin = package / 'hermes-platform' / 'sombra-platform'
    modules = sorted(
        path for path in plugin.iterdir()
        if path.suffix in ('.py', '.yaml', '.json') or path.name == 'sticker-workspace.md'
    )
    if not any(path.name == 'agent_trace.py' for path in modules):
        parser.error('Missing Hermes trace module')
    for path in [binary, *modules]:
        if path.is_symlink() or not path.resolve().is_relative_to(package):
            parser.error('Package files must stay within the export')
        if not re.fullmatch(r'[A-Za-z0-9_.-]+', path.name):
            parser.error('Invalid package filename')
    root = Path(__file__).resolve().parent.parent
    credentials = runpy.run_path(str(root / 'scripts' / 'publish-vps.py'))['credentials']
    host, user, password, port = credentials()
    with paramiko.SSHClient() as client:
        client.load_system_host_keys()
        client.set_missing_host_key_policy(paramiko.AutoAddPolicy())
        client.connect(host, port=port, username=user, password=password, timeout=25)
        # Exclusive staging within root's private directory prevents precreated symlinks.
        _, stdout, stderr = client.exec_command(f'umask 077; mktemp -d /root/sombra-server-{options.version}-XXXXXXXX')
        stage = stdout.read().decode('utf-8', 'strict').strip()
        if stdout.channel.recv_exit_status():
            raise RuntimeError(stderr.read().decode('utf-8', 'replace'))
        if not re.fullmatch(r'/root/sombra-server-' + re.escape(options.version) + r'-[A-Za-z0-9]{8}', stage):
            raise RuntimeError('Invalid private staging directory')
        with client.open_sftp() as sftp:
            for path in [binary, *modules]:
                sftp.put(str(path), f'{stage}/{path.name}')
        checks = '\n'.join(f'test "$(sha256sum {stage}/{path.name} | cut -d\' \' -f1)" = {sha256(path)}' for path in [binary, *modules])
        names = ' '.join(path.name for path in modules)
        script = f'''set -Eeuo pipefail
stage={shlex.quote(stage)}
test "$(sha256sum /usr/local/bin/sombra-server | cut -d' ' -f1)" = {options.expected_current_sha256}
{checks}
systemctl is-active --quiet sombra
systemctl is-active --quiet roxy-hermes
backup=$(mktemp -d /root/sombra-backups/release-{options.version}-XXXXXXXX)
chmod 700 "$backup"
cp -a /usr/local/bin/sombra-server "$backup/sombra-server"
tar -C /home/hermes/.hermes -czf "$backup/plugins.tar.gz" plugins/sombra-platform profiles/sombra/plugins/sombra-platform
for target in /home/hermes/.hermes/plugins/sombra-platform /home/hermes/.hermes/profiles/sombra/plugins/sombra-platform; do
 target_id=$(echo "$target" | sha256sum | cut -c1-12)
 for file in {names}; do
  if ! test -f "$target/$file"; then touch "$backup/absent-$target_id-$file"; fi
 done
done
rollback() {{
 trap - ERR
 systemctl stop roxy-hermes sombra || true
 cp -a "$backup/sombra-server" /usr/local/bin/sombra-server
 for target in /home/hermes/.hermes/plugins/sombra-platform /home/hermes/.hermes/profiles/sombra/plugins/sombra-platform; do
  target_id=$(echo "$target" | sha256sum | cut -c1-12)
  for file in {names}; do
   if test -f "$backup/absent-$target_id-$file"; then rm -f "$target/$file"; fi
  done
 done
 tar -C /home/hermes/.hermes -xzf "$backup/plugins.tar.gz"
 systemctl start sombra roxy-hermes
 echo "ROLLED BACK; backup=$backup"
 exit 1
}}
trap rollback ERR
systemctl stop roxy-hermes sombra
tar -C /var/lib -czf "$backup/data.tar.gz" sombra
install -m 755 "$stage/mines-server" /usr/local/bin/sombra-server
for target in /home/hermes/.hermes/plugins/sombra-platform /home/hermes/.hermes/profiles/sombra/plugins/sombra-platform; do
 for file in {names}; do install -o hermes -g hermes -m 644 "$stage/$file" "$target/$file"; done
done
systemctl start sombra
for attempt in $(seq 1 20); do
 if curl -fsS http://127.0.0.1:3847/health >/dev/null; then break; fi
 sleep 1
done
curl -fsS http://127.0.0.1:3847/health
systemctl start roxy-hermes
systemctl is-active sombra roxy-hermes
sha256sum /usr/local/bin/sombra-server
echo "BACKUP $backup"
trap - ERR
'''
        stdin, stdout, stderr = client.exec_command('bash -s', timeout=120)
        stdin.write(script)
        stdin.channel.shutdown_write()
        output = stdout.read().decode('utf-8', 'replace')
        error = stderr.read().decode('utf-8', 'replace')
        print(output)
        if error:
            print(error)
        if stdout.channel.recv_exit_status():
            raise SystemExit('Server update failed; inspect the reported backup and rollback status')


if __name__ == '__main__':
    main()
