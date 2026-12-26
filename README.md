# Omarchy Command Center

A live, animated view of your computer for [Omarchy](https://omarchy.org), drawn as a mainboard. A bar button opens it as a web app window, and it follows your Omarchy theme and font.

![Omarchy Command Center](preview.png)

- **Board:** load, temperature and traffic for the CPU, GPU, memory, storage, network, battery and fan
- **Crashes:** the last program that crashed, what its signal usually means, and a count for the past seven days
- **Trends:** five minutes of load and temperature, plus the busiest programs
- **Actions:** open btop, take a screenshot, toggle night light, lock, update Omarchy, switch theme or wallpaper

The preview uses made-up sample data.

## Install

```bash
omarchy plugin add https://github.com/MisterHutch/omarchy-command-center.git --enable
```

Then click the dashboard icon in the bar.

## Requirements

- Omarchy 4.5 or newer with a Chromium-based browser
- Python 3.11 or newer at `/usr/bin/python3` (standard library only)
- `curl`, `coredumpctl`, `pacman` and `lspci`, used when present
- Optional: `nvidia-smi` for NVIDIA cards

A reading without a sensor on your hardware shows as "no sensor" or "n/a". Intel graphics usually have no sensor of their own, so the GPU shows the CPU's temperature and says so.

## What it runs

- While enabled, the plugin runs `server.py` as your user, listening on `127.0.0.1:8765` only. It takes readings only while the page is open.
- It reads `/proc`, `/sys`, your crash list and the current Omarchy theme. It makes no internet requests of its own.
- Page buttons run a fixed list of `omarchy` commands (`ACTIONS` in `server.py`). Requests from other websites are refused. Other accounts on the same computer can reach the port.
- **Update Omarchy** opens the normal updater in a terminal.
- **Diagnose with agent** hands the last crash to your configured Omarchy agent, which may send crash details to its AI provider. It runs only when you click it.
- Crash causes you write down are saved in `~/.local/state/omarchy-command-center/crash-notes.json`. Nothing else is written.

## Update

```bash
omarchy plugin update io.github.misterhutch.omarchy-command-center
```

## Remove

```bash
omarchy plugin remove io.github.misterhutch.omarchy-command-center
```

This stops the server. To delete your crash notes too, remove `~/.local/state/omarchy-command-center`.

## Development

Run `python3 server.py` and open <http://command.localhost:8765>. Set `PORT` to use another port. Anything that moves belongs on the canvas in `app.js`; animating the SVG uses far more CPU.

## License

MIT
