# How to Install _The Combine_

This README describes how to install _The Combine_ Rapid Word Collection tool on a laptop or desktop PC.

## Contents

- [System Requirements](#system-requirements)
- [Install _The Combine_](#install-the-combine)
- [Running _The Combine_](#running-the-combine)
- [Advanced Installation Options](#advanced-installation-options)

## System Requirements

_The Combine_ can be installed on a PC that meets the following requirements:

- Debian-based Linux Operating system (Ubuntu 24.04 recommended);
- x86-64 processor (ARM not supported);
- 8 GB of memory (12+ GB recommended);
- WiFi interface that supports creating a WiFi Hotspot;
  - run `iw list | grep -A10 "Supported interface modes"` and confirm that `* AP` is listed;
  - run `iw list | grep 2412` and confirm the `MHz` line is present and not marked `disabled` or `no IR`;
- wired-ethernet connection to the Internet;
  - USB ethernet adapter works, but with additional complication;
- user account that can run as `root` with `sudo`.

The installation script has been tested on _Ubuntu 24.04_.

## Install _The Combine_

1. Plug in the wired ethernet connection to the Internet.
2. Make sure WiFi is "on"; it does not need to be connected to a network.
3. Update all of the existing software packages through your OS's _Software Updater_ application or by running:

   ```console
   sudo apt update && sudo apt upgrade -y
   ```

   This step is optional but will make the installation process go more smoothly. Restart the PC.

   _Note for Wasta Linux users_

   _Wasta Linux_ includes Skype in its list of available software. Skype no longer supports installation via `apt`.
   (It's available as a Snap package.) As a result, when the installation script, or a user, updates the list of
   available software, the process fails. To address this issue, run:

   ```console
   sudo rm /etc/apt/sources.list.d/skype-stable.list
   sudo apt update && sudo apt upgrade -y
   ```

4. Download the installation script from
   [https://s3.amazonaws.com/software.thecombine.app/combine-net-installer.run](https://s3.amazonaws.com/software.thecombine.app/combine-net-installer.run)
5. Open a terminal window (Ctrl-Alt-T) and make the script executable:

   ```console
   cd [path where installer was downloaded]
   chmod +x combine-net-installer.run
   ```

6. Run the script:

   ```console
   cd [path where installer was downloaded]
   ./combine-net-installer.run
   ```

   Notes:

   - The installation script requires elevated privileges to run most of its tasks. You may be prompted for your
     password in two ways:

     `[sudo] password for {your username}:`

     or

     `BECOME password:`

   - The first time you run the installation script, it will prompt you for an `AWS_ACCESS_KEY_ID` and an
     `AWS_SECRET_ACCESS_KEY`. To get the values to enter here, send a request to the team at
     [The Combine](https://software.sil.org/thecombine/#contact)
   - If the previous installation did not run to completion, it will resume where the previous installation left off.
   - If you get the error `Job for k3s.service failed because the control process exited with error code.`, make sure no
     other instance of k3s is running. For example, if Docker Desktop is active on the current user, run:

     ```console
     systemctl --user stop docker-desktop
     systemctl --user disable docker-desktop
     ```

_The Combine_ will not be running when installation is complete.

## Running _The Combine_

### Start _The Combine_

To start _The Combine_, open a terminal window and run:

```console
combinectl start
```

### Connecting to _The Combine_

Once _The Combine_ has been started, it will create a WiFi hotspot for users to access _The Combine_ using any WiFi
enabled device with a browser. It can also be accessed using the browser directly on the machine where _The Combine_ is
running.

#### Connecting to the WiFi Hotspot

The wireless network name will be `thecombine_ap`. You can connect your device to this network using the passphrase
`thecombine_pw`.

If you would like to change the WiFi passphrase, see the options described in [combinectl Tool](#combinectl-tool).

#### Connecting to the App

Open a web browser and navigate to [https://local.thecombine.app](https://local.thecombine.app).

### Shutting Down _The Combine_

To shutdown _The Combine_, open a terminal window and run:

```console
combinectl stop
```

If _The Combine_ is still starting up, `combinectl stop` waits for it to finish before shutting anything down, so the
command can take a few minutes. If it reports that the cluster is not responding, then nothing was stopped and it is
safe to run again; the message it prints also says how to stop the cluster directly if the problem does not clear.

### combinectl Tool

Once installation is complete, you can use the `combinectl` command to manage the installation. The `combinectl` command
is entered in a terminal window as `combinectl COMMAND [parameters]`, where the possible commands are:

| Command | Parameters     | Description |
| ------- | -------------- | ------------------------------------------------------------------- |
| help    | N/A            | Print a usage message. |
| start   | N/A            | Start the combine services. |
| stop    | N/A            | Stop the combine services. |
| status  | N/A            | List the status for the combine services. |
| cert    | N/A            | Print the expiration date for the web certificate. |
| update  | release-number | Update the version of The Combine to the `release-number` specified. You can see the latest release number at [The Combine on GitHub](https://github.com/sillsdev/TheCombine/releases). (This only works if the release begins with a "v".) |
| wifi    | [passphrase]   | If no passphrase is provided, print the current passphrase. If a passphrase is provided, update the wifi passphrase. A passphrase with spaces or special characters should be enclosed in quotation marks (""). |

If the command is omitted or unrecognized, the help message is printed.

### Updating Semantic Domains

Updating _The Combine_ does not update the semantic domains that are already in its database. If the new version adds a
semantic domain language or changes the semantic domains, then after updating, start _The Combine_ and run:

```console
export KUBECONFIG=${HOME}/.kube/config
kubectl -n thecombine rollout status deployment/database
kubectl -n thecombine exec deployment/database -- /opt/thecombine/update-semantic-domains.sh
```

The last command does two imports, which can take several minutes each. Each should end with
`0 document(s) failed to import`. If it is interrupted, it is safe to run it again.

### Maintaining _The Combine's_ Web Interface

_The Combine_ requires a web site certificate to be able to provide a secure connection between _The Combine_ and the
web browsers used to enter and cleanup the data. Having a secure connection prevents the browsers from asking the users
to override their security settings.

_The Combine_ refreshes its certificate when it is connected to the Internet via a wired Ethernet connection. A
certificate will be valid for a time between 60 and 90 days. You can use the command `combinectl cert` to view when your
current certificate will expire, for example:

```console
$ combinectl cert
Web certificate expires at Jul  8 08:54:11 2024 GMT
```

## Advanced Installation Options

To run `combine-net-installer.run` with options, the option list must be started with `--` . The following options are supported:

| option          | description |
| ---------------- | ---------------------------------------------------------------------------- |
| clean           | Remove the previously saved environment (AWS Access Key, admin user info) and any previously saved timeout before performing the installation. |
| restart         | Run the installation from the beginning; do not resume a previous installation. |
| server          | Install _The Combine_ in a server environment so that _The Combine_ is always running by default. |
| timeout TIMEOUT | Use a different timeout when installing. (Default: 5 minutes.) With slow internet, it is helpful to extend the timeout. See <https://pkg.go.dev/time#ParseDuration> for timeout formats. \* |
| uninstall       | Remove software installed by this script. |
| update          | Update _The Combine_ to the version number provided. This skips installing/updating support software that was installed previously (e.g., the `combinectl` tool). |
| version-number  | Specify a version to install. A version number will have the form `vn.n.n` where `n` represents an integer value, for example, `v3.0.1`. The version must be `v3.0.0` or later. |

\* The value is used for the rest of the installation, including after a restart, so it does not
need to be entered again.

### Examples

| Command                                                                              | Effect                                     |
| ------------------------------------------------------------------------------------ | -------------------------------------------|
| `./combine-net-installer.run -- v3.0.0`                                              | Install version `v3.0.0` of _The Combine_. |
| `./combine-net-installer.run -- update v3.0.1`                                       | Update installation to version `v3.0.1`.   |
| `./combine-net-installer.run -- restart`                                             | Restart process from the beginning.        |
| `./combine-net-installer.run -- uninstall`                                           | Remove _The Combine_; no version needed.   |
