# Nặn Đã

A stylised pimple-popping game for the browser. You run a tiny skin clinic, look very closely at your clients' skin, and
squeeze, press, lance and wipe until it is clean. The interface is in Vietnamese; the title means roughly "pop it, ahh".

**Play: <https://thongquach.github.io/pop-my-acne/>**

It runs on phones and computers, needs no install and no account, and keeps your progress in your browser. You can also
add it to your home screen, and after the first visit it opens without a connection.

<img src="screenshot.jpg" width="300" alt="The first client: two fingers about to squeeze a whitehead">

## Controls

| | Touch | Mouse |
|---|---|---|
| Squeeze or use the tool | press and hold on a spot | hold the left button |
| Squeeze harder with your own fingers | pinch with two fingers around it | |
| Pick a tool | tap it in the tray at the bottom | click it |
| Look around | drag on empty skin | drag on empty skin |
| Zoom | pinch on empty skin | wheel |

Sound helps. The settings have an ASMR mode, a slider for how gross it gets, and quality levels for older phones.

## How it is made

Plain HTML, CSS and JavaScript modules, drawn with WebGL 2 through three.js. No framework and no image or sound files in
the game: skin, matter and tools are computed in shaders and code, and the sound is synthesised with Web Audio. It needs a
recent Chrome, Safari, Firefox or Edge.

- `index.html` starts the game
- `v/<version>/` holds the code and styles of the current version (comments are stripped to keep the download small)
- `vendor/` holds three.js
- `sw.js` keeps the copy for playing offline

## Run it locally

Any static file server will do, for example:

```sh
python3 -m http.server 8000
```

Then open <http://localhost:8000>. Opening `index.html` directly from disk does not work, because browsers do not load
modules from `file://`.

## Credits

- [three.js](https://threejs.org) by the three.js authors, MIT licence (`vendor/LICENSE-three.txt`)
- [Baloo 2](https://fonts.google.com/specimen/Baloo+2) and [Be Vietnam Pro](https://fonts.google.com/specimen/Be+Vietnam+Pro),
  SIL Open Font License 1.1, loaded from Google Fonts

This is a game, not medical advice. Please leave real pimples alone.
