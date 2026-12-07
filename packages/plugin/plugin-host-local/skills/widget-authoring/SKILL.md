---
name: widget-authoring
description: Write a desktop widget for the omne desktop client. A member on desk.widget puts a small window on the desktop, and a member on desk.tray-title gives the sentence in the menu bar. Use when asked for a widget, for something that stays on the desktop, or for a value in the menu bar.
---

# Writing a desktop widget

A desktop widget is a small window on the person's desktop, above other windows and on every space. A plugin puts it there with one member on the client point `desk.widget`. The application draws the title bar, with the title and the plugin's name. The plugin draws what is under it. The person can drag a widget to the left or right edge of the screen, where it folds to a tab when the cursor leaves. The person can close it, and open it again from the menu bar.

Widgets are on macOS only. The main window does not show them.

The application has one menu bar item. Its title is a sentence a plugin gives on `desk.tray-title`, at most 24 characters. Its menu lists the widgets.

## The manifest

```json
{
  "schema": 1,
  "name": "pomodoro",
  "summary": "A pomodoro timer on the desktop.",
  "client": {
    "members": [
      {
        "point": "desk.widget",
        "key": "pomodoro.timer",
        "module": "pomodoro.js",
        "export": "timer"
      },
      { "point": "desk.tray-title", "key": "", "module": "pomodoro.js", "export": "trayTitle" }
    ]
  }
}
```

- The key of a widget starts with the plugin's name and a dot. One plugin can put several widgets, each with its own key.
- `desk.tray-title` has no key, and only one plugin of a tenant can give it. When two do, the menu bar shows only the icon.
- Data and actions go through the server. A widget that needs a protocol names it in `client.needs`, and its export gets the client in `ports`, as a page does.

## The widget

The export is called with `{ React, ui, shell, ports, files }` and gives back one item:

| Field             | Value                                                                                                                   |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `title`           | The words in the title bar and in the menu.                                                                             |
| `width`, `height` | Pixels. The application keeps them between 160×120 and 480×640.                                                         |
| `edge`            | `left` or `right`: where the widget goes the first time.                                                                |
| `render`          | A function given `{ scope, subject }`. `subject.name` is the key. `subject.tucked` is true while it is folded to a tab. |

```js
export const timer = ({ React, ui }) => {
  function Timer({ tucked }) {
    const [count, setCount] = React.useState(0)
    if (tucked) return null
    return React.createElement(ui.Button, { onClick: () => setCount(count + 1) }, String(count))
  }
  return {
    title: '计数',
    width: 200,
    height: 120,
    edge: 'right',
    render: ({ subject }) => React.createElement(Timer, { tucked: subject.tucked }),
  }
}
```

- Do not call hooks in `render` itself. Put stateful pieces in a component of their own, as `Timer` is.
- Write no package names. Use only what is handed in: `React`, the kit `ui`, and the ports you named.
- When the drawing throws, only this widget says it cannot be read. Its title bar stays.
- A widget that is folded keeps its drawing. Draw nothing, or something small, while `subject.tucked` is true.
- The widget is drawn while the app runs, with no one looking at it. A protocol can reach the app a moment after the widget. A call answers `{ outcome: 'unavailable' }` until then: ask again after a short wait.

## The menu bar title

The export gives back `{ watch }`. `watch(say)` calls `say(text)` with the sentence now and each time it changes, and gives back a function that stops. An empty sentence shows only the icon.

```js
export const trayTitle = () => ({
  watch: say => {
    say('专注')
    return () => undefined
  },
})
```

Two exports of the same module can share state at module level: the example does this, so the widget and the title show one timer.

## Publishing and checking

1. Write the directory in the workspace with Files.
2. Call `OmneExtensions impact` with category `plugin` and `dir`, then `OmneExtensions publish`.
3. Call `OmneExtensions show` with category `plugin` and the name. Each `desk.` member is in effect. If the answer says that no connected client carries `desk.widget`, the desktop app is not open on a Mac, or nobody is signed in there.
4. Ask the person to look at the desktop. `AppView` shows the main window, not the desktop.

## Example

`examples/pomodoro/` is a whole plugin: a 25-minute timer with three buttons. While it runs, the menu bar shows the time left. A test of the release publishes it as it is here. Read the files with Skills `read_file`. To start from it, copy the directory into the workspace. Give it a new name in `plugin.json`, and start the keys with that name.
