# Link Hub (链接与打开方式)

Unified right-click menu and click preferences for web links, local files, folders, HTML previews, and images in Paseo desktop (`>=0.15.2`).

## Highlights

- **Chat & preview right-click menu**: Consistent context menu for local files, folders, web links, and images across chat messages, Markdown previews, and image file previews.
- **macOS native integration (zero extra toolchain)**:
  - Hover **Other opening options** to discover installed macOS apps that declare support for the exact file type via `NSWorkspace` and `CFBundleDocumentTypes`.
  - Copy disk files and folders directly to the macOS pasteboard (`NSPasteboard`).
  - Trigger native macOS **AirDrop** and **Share…** panels using built-in `/usr/bin/osascript` (AppKit JXA) — no Xcode Command Line Tools or runtime compilation required.
  - Open local HTML files in the host's default system browser, and open chat attachment images in macOS Preview.
- **Cross-platform safe**: On Windows and Linux daemon hosts, macOS-only actions are automatically hidden while default opening, custom apps, folder reveal, path copy, image pixel copy, and web click routing stay active.
- **Resilient across Paseo upgrades**: Core chat context and path resolution fall back to public Paseo APIs when Paseo's internal frontend module exports change, so right-click menus keep working without a version ceiling.
- **Compatibility**: Designed to replace `stv1024/open-with` and `xzthemeofsss/link-pilot` in a single plugin (do not enable them together). Compatible with `guoguoguilai/file-actions` and `better-paseo`.

## Development & Verification

```bash
npm ci --ignore-scripts
npm run typecheck
npm run lint
npm test
npm run probe
npm pack --dry-run --ignore-scripts
```

`npm run probe` checks internal module signatures against the installed Paseo desktop bundle (or set `PASEO_BUNDLE=/path/to/index.js`).

## Attribution & License

Derived from and extending two MIT-licensed Paseo plugins, preserving original copyrights and license texts:

- [Link Pilot](https://github.com/xzthemeofsss/paseo-plugins/tree/main/plugins/link-pilot) by xzthemeofsss (`LICENSE.link-pilot`)
- [Open With](https://github.com/stv1024/paseo-open-with) by Stephen Zhou (`LICENSE.open-with`)

Licensed under the MIT License (`LICENSE`).
