import QtQuick
import Quickshell.Io

// Runs the local web server while the plugin is enabled.
Item {
  id: root
  readonly property string pluginDir: decodeURIComponent(String(Qt.resolvedUrl(".")).replace(/^file:\/\//, "")).replace(/\/+$/, "")

  Process {
    command: ["/usr/bin/python3", root.pluginDir + "/server.py"]
    running: true
    onExited: function(code) { if (code !== 0) console.warn("Omarchy Command Center server exited (" + code + "); check Python 3.11+ and port 8765") }
  }
}
