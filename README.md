# Caffeine (modified version)

[![GNOME 45–51](https://img.shields.io/badge/GNOME-45--51-blue.svg)](caffeine@patapon.info/metadata.json)
[![License: GPL v3 or later](https://img.shields.io/badge/License-GPLv3%2B-blue.svg)](COPYING.GPL3)

A modified version of [Caffeine](https://github.com/eonpatapon/gnome-shell-extension-caffeine), a GNOME Shell extension
that keeps the computer from suspending and the screen from switching off.

![Caffeine in Quick Settings](screenshots/screenshot.png)

This repository is a published copy. It takes no issues or contributions.

## What is different

- The automatic screen lock keeps working while Caffeine keeps the screen on. A warning is shown 10 seconds before the
  screen locks. This is always on and follows the system's lock settings.
- The screen can switch off while it is locked; the computer stays on.
- Caffeine cannot be switched with its button, indicator or shortcut while the screen is locked.
- The state and the timer continue when GNOME Shell restarts the extension, for example because another extension was
  switched off.
- The timer also counts the time that the computer was suspended.
- An application that registers a very large number of media players cannot freeze the desktop.

## Installation

Download the package and `SHA256SUMS` from the
[latest release](https://github.com/tiagosantosvdl/gnome-shell-extension-caffeine/releases/latest), and check it with
`sha256sum --check --ignore-missing SHA256SUMS`.

- **Debian and Ubuntu:** `sudo apt install ./gnome-shell-extension-caffeine-tiagosantosvdl_<version>_all.deb`
- **Other distributions:** run
  `gnome-extensions install gnome-shell-extension-caffeine-tiagosantosvdl_<version>.zip`

This version uses the settings of the original Caffeine, so disable the original first. Log out and back in, then run:

```sh
gnome-extensions disable caffeine@patapon.info
gnome-extensions enable caffeine@tiagosantosvdl.github.io
```

## Use

Switch Caffeine on and off in Quick Settings, with a keyboard shortcut, or by scrolling on its indicator (set
**Show status indicator in top panel** to **Always**). A timer switches it off again.

![Timer off](screenshots/screenshot-timer-off.png)![Timer on](screenshots/screenshot-timer-on.png)

In the settings you can also let it switch on by itself for chosen applications, fullscreen windows or media playback, and
choose what happens to screen blanking and Night Light:

```sh
gnome-extensions prefs caffeine@tiagosantosvdl.github.io
```

![Settings](screenshots/screenshot-prefs.png)

### Command line

```sh
schemas=/usr/share/gnome-shell/extensions/caffeine@tiagosantosvdl.github.io/schemas
gsettings --schemadir "$schemas" get org.gnome.shell.extensions.caffeine cli-toggle
gsettings --schemadir "$schemas" set org.gnome.shell.extensions.caffeine cli-toggle true
```

When the extension was installed from the `.zip`, the folder is
`~/.local/share/gnome-shell/extensions/caffeine@tiagosantosvdl.github.io/schemas`. A chosen application, a fullscreen window
or media playback can keep Caffeine on after `false`.

Messages are in the journal:

```sh
journalctl --user --boot --grep '[Cc]affeine'
```

## Build from source

On Debian and Ubuntu:

```sh
sudo apt install git gettext libglib2.0-bin make python3 dpkg-dev
git clone https://github.com/tiagosantosvdl/gnome-shell-extension-caffeine.git
cd gnome-shell-extension-caffeine
make release
```

The packages are written to `dist/`. `make install` installs the extension for your user only.

## Credits and license

Caffeine is by [eonpatapon, contributors and translators](https://github.com/eonpatapon/gnome-shell-extension-caffeine).

Licensed as a whole under [GPL-3.0-or-later](COPYING.GPL3), the license of the settings pages; the other files are
[GPL-2.0-or-later](COPYING). [NOTICE](NOTICE) lists the authors, the changes and the licenses of the parts.
