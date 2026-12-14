# nyatictl

<p align="center">
  <strong>Local and remote deployment automation</strong>
</p>

<p align="center">
  <a href="https://npmjs.com/package/nyatictl"><img src="https://img.shields.io/npm/v/nyatictl?style=for-the-badge" alt="npm version"></a>
  <a href="https://npmjs.com/package/nyatictl"><img src="https://img.shields.io/npm/dt/nyatictl?style=for-the-badge" alt="npm downloads"></a>
</p>

Execute tasks on multiple servers from a YAML config. Deploy code, run scripts, manage servers — all from your terminal.

[npm](https://npmjs.com/package/nyatictl) · [Config Reference](#config) · [Templating](#templating) · [Architecture](#how-it-works)

## What you can do

- **Deploy applications** — Push code to multiple servers with one command
- **Run scripts** — Execute maintenance scripts across all your infrastructure
- **Server management** — Restart services, check status, manage configs
- **Parallel execution** — Run tasks across multiple hosts simultaneously
- **Custom parameters** — Define reusable variables for your tasks
- **Environment integration** — Securely reference env vars in configs
- **Template commands** — Use built-in variables in your commands

## Install

```bash
npm install -g nyatictl
```

Use Node.js 20.19+, 22.12+, or 23+. Local tasks use /bin/sh. Remote tasks require SSH access and a POSIX-compatible shell.

## Quick Start

Run `nyatictl init` in your project directory to create `nyati.yml` with a `live` SSH host and a `deploy` task that extends `docker.deploy`. It uses the directory name as `appname` and exits with an error if `nyati.yml` already exists. Initialization runs no deployment commands.

```bash
nyatictl init
nyatictl validate
nyatictl live deploy --dry-run
```

Set `NYATI_HOST` and `NYATI_USERNAME` in your local `.env` or shell. Load your SSH key into the agent and check that `dir` points to the remote checkout. It defaults to `/srv/${appname}`.

Run `nyatictl live` for all regular tasks or `nyatictl live deploy` for just the deployment. Both run the same task in the starter config. Docker Compose stops the application before rebuilding it.

If you also have `nyati.yaml`, it takes precedence. Select the generated file with `--conf nyati.yml`.

## Config

Create `nyati.yaml` in your project root:

```yaml
version: "1.0"
appname: myapp
hosts:
  production:
    host: server.com
    username: admin
    password: "#env:PROD_PASSWORD"
tasks:
  - name: deploy
    cmd: ./deploy.sh
    expect: 0
    message: Deployed successfully
  - name: restart
    cmd: sudo systemctl restart app
    expect: 0
    askpass: true
```

### Deploy on this machine

Save this as `nyati.yaml` and run `nyatictl local` from the project directory.

```yaml
version: "1.0"
appname: myapp
hosts:
  local: {}
tasks:
  - name: build
    cmd: npm run build
    output: true
```

Omit `host` to run commands on this machine as the current user. Any alias works, including `local: {}` or a bare `local:`. You can still set `local: true`. Local targets participate in `all`, so use task host filters when mixing local and remote steps.

Setting `host` selects SSH and requires `username`. An empty hostname or an unresolved environment reference fails instead of falling back to local execution. SSH-only settings are invalid on local targets.

## Commands

| Command | Description |
|---------|-------------|
| `nyatictl check-update` | Check npm for a newer release, even outside a project |
| `nyatictl live --no-update` | Skip the automatic check and notification for this run |
| `nyatictl init` | Create a Docker Compose starter config in `nyati.yml` |
| `nyatictl <host> <task>` | Run one named task on a host |
| `nyatictl <host>` | Run all non-lib tasks on specified host |
| `nyatictl all` | Run all non-lib tasks on all hosts |
| `nyatictl --task <name> <host>` | Run specific task |
| `nyatictl --task <name> all` | Run specific task on all hosts |
| `nyatictl --conf <file> <host>` | Custom config file |
| `nyatictl --debug <host>` | Show detailed debug output |
| `nyatictl validate` | Check the YAML schema, duplicate names, and host references |
| `nyatictl tasks` | List task names, including library tasks |
| `nyatictl scripts` | List built-in scripts without loading a config |
| `nyatictl scripts docker.deploy` | Inspect the built-in deployment command |
| `nyatictl hosts` | List host aliases |
| `nyatictl all --dry-run` | Resolve the plan and print task names per host |
| `nyatictl all --parallel 2` | Run up to two hosts concurrently per step (default 4) |
| `nyatictl all --non-interactive` | Disable prompts and retries for unattended runs |

Validation and dry runs work offline even if the update check fails. They skip credential lookup, environment file loading, and connections. A dry run resolves templates for the selected tasks and hides command text and messages. Use `--exec` to select a host named `validate`, `tasks`, or `hosts`.

## Updates

Each interactive command checks npm for the latest nyatictl release without caching the result. The check runs alongside the command. If the command finishes first, the request can keep the CLI open until npm responds or the network request fails. Network errors are silent. Use `--no-update` to skip it. Help, version, CI, redirected input or output, and `--non-interactive` skip automatic checks.

Run `nyatictl check-update` to check explicitly and see network errors. For global npm installations, run `npm install -g nyatictl@latest` to upgrade. nyatictl never installs updates automatically.

## Templating

nyatictl supports variable substitution in commands, directories, and messages using `${variable}` syntax.

### Built-in Variables

| Variable | Description |
|----------|-------------|
| `${appname}` | Application name from config |
| `${host}` | Current host name (key in hosts) |
| `${dir}` | Base directory from config |
| `${release_version}` | Unix timestamp in milliseconds |

### Custom Parameters

Define in `params` section:

```yaml
version: "1.0"
appname: myapp
params:
  node_version: 18
  max_memory: 2gb
  backup_dir: /backups
hosts:
  production:
    host: server.com
    username: admin
    password: "#env:PASS"
tasks:
  - name: setup
    cmd: echo "Installing Node ${node_version}"
    expect: 0
  - name: backup
    cmd: pg_dump > ${backup_dir}/backup.sql
    expect: 0
```

### Environment Variables

Use `"#env:PASS"` to require `NYATI_PASS`. Use `"#env?:PASS"` to leave a missing or empty value unset. Quote these strings because YAML treats an unquoted # as a comment. An existing `NYATI_` prefix is preserved.

The process environment takes precedence over the host's local `credentialsFile`, which defaults to an optional `.env` in the current working directory. An explicitly configured file must exist. References work for SSH host, username, password, private key path, passphrase, and agent socket.

**Migration warning** — Move local credential settings from `envfile` to `credentialsFile` before deploying. Remove old local directory settings from `envpath`. Every variable in `envfile` is now sent to the target. Keep login credentials out of this file.

## Host Options

```yaml
hosts:
  production:
    host: server.com              # Hostname or IP for SSH. Omit to run locally.
    username: deploy              # SSH username (required)
    port: 22                     # SSH port (default: 22)
    password: "#env:PASS"        # Password or env reference
    privateKey: ~/.ssh/id_rsa    # Path to SSH key
    passphrase: "#env?:KEY_PASS" # Key passphrase
    # agent: true                # Force SSH agent authentication
    credentialsFile: .env        # Read login values locally
    envpath: /etc/myapp/env      # Source on target
    envfile: .env.deploy         # Send application variables to target
    output: true                 # Always show output
```

With just `host` and `username`, nyatictl uses your SSH agent through `SSH_AUTH_SOCK`. Run `ssh-add -l` to check loaded keys.

- A supplied `password` or `privateKey` disables automatic agent selection. If optional references resolve to neither, the agent remains the default.
- `passphrase` unlocks an explicit `privateKey`. On its own it has no effect. Agent authentication does not require `NYATI_PASSPHRASE_KEY`.
- Set `agent: true` or a socket path to force agent authentication and skip password and key lookup. Set `agent: false` to disable it and prompt for a password if no credentials are supplied.

## Built-in scripts

Use `extends` on a named task to inherit a script bundled with nyatictl. No separate scripts folder or flag is required. Set `dir` to the Git checkout containing your Compose file.

```yaml
version: "1.0"
appname: myapp
dir: /srv/myapp
hosts:
  production:
    host: example.com
    username: deploy
tasks:
  - name: deploy
    extends: docker.deploy
    timeout: 600000
    output: true
```

Preview with `nyatictl production --task deploy --dry-run`. Run with `nyatictl production --task deploy`.

```sh
git pull && sudo docker compose down && sudo docker compose up -d --build
```

The Docker scripts enable `askpass` by default. Git runs as the login user. When sudo requests a password, nyatictl pauses progress and asks you directly. Each typed character appears as `*`. Use Backspace to correct a character or Ctrl+U to clear the entry. It never reads a sudo password from configuration or reuses your SSH login password. If sudo needs a password in a non-interactive run, the task fails.

Each step runs only if the previous one succeeds. **Expect downtime** while Compose rebuilds. A failed build can leave the application offline.

You can also extend `git.pull`, `docker.down`, and `docker.up` separately. Every task needs a local `name` and either `cmd` or `extends`. Explicit fields override inherited values, including `cmd`. Unknown script names fail validation. Use `--exec scripts` to target a host named `scripts`.

## Task Options

```yaml
tasks:
  - name: deploy                  # Task name (no spaces)
    cmd: sudo ./deploy.sh        # Command to execute
    expect: 0                    # Expected exit code (default: 0)
    message: "Deployed!"         # Success message to print
    output: 1                    # Show stdout/stderr
    dir: /var/www/myapp          # Working directory
    retry: 1                     # Prompt retry on failure
    askpass: 1                   # Detect interactive password prompts
    timeout: 60000               # Milliseconds for this attempt
    hosts: [prod1, prod2]        # Run only on specific hosts
    lib: 1                       # Library task (run with --task)
```

Flags accept both booleans and 1 or 0. Set `askpass: true` on trusted tasks that need interactive password input. SSH tasks request a terminal so commands can prompt normally. Local tasks and tasks with an `envfile` use stdin for a leading `sudo` command. Enter a password only when you expect a prompt from the displayed host and task.

Set top-level `timeout` in milliseconds to change the five-minute default. A task can override it. On timeout nyatictl kills the local process group or requests termination over SSH and closes the channel. Remote processes may survive if the server ignores the signal.

## Examples

### 1. Deploy a Node.js App

```yaml
version: "1.0"
appname: myapp
dir: "/var/www/${appname}/"
hosts:
  production:
    host: 192.168.1.10
    username: deploy
    privateKey: ~/.ssh/id_rsa
tasks:
  - name: pull
    cmd: git pull origin main
    dir: /var/www/myapp
    expect: 0
  - name: install
    cmd: npm install --production
    dir: /var/www/myapp
    expect: 0
  - name: restart
    cmd: sudo systemctl restart myapp
    expect: 0
    askpass: true
```

### 2. Database Backup

```yaml
version: "1.0"
appname: myapp
params:
  backup_dir: /backups
hosts:
  production:
    host: db.server.com
    username: backup
    password: "#env:DB_PASS"
tasks:
  - name: backup
    cmd: pg_dump -U appuser myapp > ${backup_dir}/$(date +%Y%m%d).sql
    expect: 0
    message: Backup completed
  - name: cleanup
    cmd: find ${backup_dir} -mtime +7 -delete
    expect: 0
```

### 3. Health Check

```yaml
version: "1.0"
appname: myapp
hosts:
  prod1:
    host: server1.com
    username: admin
    password: "#env:PASS"
  prod2:
    host: server2.com
    username: admin
    password: "#env:PASS"
tasks:
  - name: check_disk
    cmd: df -h | grep '/dev/sda'
    expect: 0
    output: 1
  - name: check_memory
    cmd: free -h
    expect: 0
    output: 1
  - name: check_services
    cmd: systemctl is-active nginx
    expect: 0
    output: 1
```

### 4. Multiple Environments

```yaml
version: "1.0"
appname: myapp
hosts:
  staging:
    host: staging.server.com
    username: deploy
    password: "#env:STAGING_PASS"
  production:
    host: prod.server.com
    username: deploy
    password: "#env:PROD_PASS"
tasks:
  - name: deploy
    cmd: ./deploy.sh
    expect: 0
  - name: test
    cmd: curl -s http://localhost/health
    expect: 0
    output: 1
```

### 5. Library Tasks

Define utility tasks that run on-demand only:

```yaml
version: "1.0"
appname: myapp
hosts:
  production:
    host: server.com
    username: admin
    password: "#env:PASS"
tasks:
  - name: log_stats
    cmd: tail -n 100 /var/log/app.log
    expect: 0
    output: 1
    lib: 1
  - name: clear_cache
    cmd: rm -rf /tmp/cache/*
    expect: 0
    lib: 1
```

Run library tasks with `--task`:

```bash
nyatictl --task log_stats production
nyatictl --task clear_cache all
```

### 6. Selective Host Execution

Run tasks on specific hosts only:

```yaml
version: "1.0"
appname: myapp
hosts:
  db1:
    host: db1.server.com
    username: admin
    password: "#env:PASS"
  db2:
    host: db2.server.com
    username: admin
    password: "#env:PASS"
  web1:
    host: web1.server.com
    username: admin
    password: "#env:PASS"
tasks:
  - name: restart_db
    cmd: sudo systemctl restart postgresql
    expect: 0
    hosts: [db1, db2]
  - name: restart_web
    cmd: sudo systemctl restart nginx
    expect: 0
    hosts: [web1]
```

### 7. Environment File Loading

Load environment variables from remote or local files:

```yaml
version: "1.0"
appname: myapp
hosts:
  production:
    host: server.com
    username: admin
    password: "#env:PASS"
    envpath: /etc/myapp/env      # Source on remote before exec
    envfile: .env.production     # Send local application variables
tasks:
  - name: run
    cmd: npm start
    expect: 0
```

nyatictl changes to the working directory, sources the trusted shell file at `envpath` on the target, then applies values parsed from the local dotenv file at `envfile`. The latter wins for overlapping names. Values travel over stdin and require `base64 -d` on the target. No copy of the file is saved there.

## How It Works

1. Validate the configuration and select hosts and tasks.
2. Resolve command, directory, and message templates for each selected host.
3. Load local settings and connect to the required SSH hosts.
4. Run each task across its hosts with bounded concurrency. Wait for the current task to finish before starting the next one. Use `--parallel 1` for serial execution.
5. Compare exit codes, offer configured retries, and skip later tasks after failure. The summary lists results by host. With output hidden, each failed attempt shows the last 64 KiB of combined output.
6. Close connections and exit with a nonzero status on failure.

## Deployment progress

Each active host has a timer and a status line. SSH hosts show connection and authentication progress. Local hosts show shell preparation. Task counters follow the tasks selected for each host, including host filters.

The built-in `docker.deploy` task reports Git pull, Compose shutdown, and Compose rebuild separately. Custom commands show the task name to keep command text private. Use `output: true` to stream a task’s output or `--debug` to stream every task. Only enable output when it is safe to display the logs.

The summary shows task durations, successes, failures, and skipped tasks. Piped output and CI logs use plain status lines without animations.

## Security Notes

- Store sensitive passwords in environment variables, never in config files
- Use SSH keys instead of passwords when possible
- The `#env:VAR` syntax allows referencing secrets without embedding them
- Config files can be added to `.gitignore` if they contain sensitive data

## Config File Location

nyatictl looks for config in this order:

1. `--conf <file>` CLI argument
2. `nyati.yaml` in current directory
3. `nyati.yml` in current directory

## Full Example

See [nyati.yaml](nyati.yaml) for a complete reference configuration.
