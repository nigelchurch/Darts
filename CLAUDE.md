# Around the Clock (darts scorer PWA)

- Raise `VERSION` in `sw.js` with every released change: it is the build number shown in the menu, and installed phones only update when it changes.
- New app files go in `FILES` in `sw.js`.
- Live Server: the service worker is network-first on any 55xx port (5513 is set, but it often runs on 5500), cache-first everywhere else.
- Check with `python tools/browser.py --check`.
