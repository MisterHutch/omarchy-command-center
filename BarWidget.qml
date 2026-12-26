import QtQuick
import Quickshell
import qs.Commons as Commons
import qs.Ui

BarWidget {
  id: root
  moduleName: "io.github.misterhutch.omarchy-command-center"

  readonly property string pluginDir: decodeURIComponent(String(Qt.resolvedUrl(".")).replace(/^file:\/\//, "")).replace(/\/+$/, "")
  implicitWidth: button.implicitWidth
  implicitHeight: button.implicitHeight

  function open() { Quickshell.execDetached(["bash", root.pluginDir + "/launch.sh"]) }
  function close() {}

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }

  WidgetButton {
    id: button
    anchors.fill: parent
    bar: root.bar
    text: "󰨝"
    tooltipText: strings.t("tooltip")
    onPressed: function(mouseButton) { if (mouseButton === Qt.LeftButton) root.open() }
  }
}
