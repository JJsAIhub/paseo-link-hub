# Link Hub

Link Hub provides a unified right-click menu and click preferences for web links, local file and folder references, local HTML files, and images inside Paseo.

## What it does

- **Unified chat right-click menu**: Right-click file links, folder links, web links, or images in chat messages to open them in Paseo, in the default application, in another compatible application, copy the path or image, or reveal the target in your file manager. When an image wraps a separate link, the menu separates both targets; identical URLs are merged.
- **Dynamic compatible apps on macOS**: Hovering **Other opening options** queries macOS `NSWorkspace` and `CFBundleDocumentTypes` for the clicked file and lists installed apps that actually handle that file type, filtering out catch-all handlers.
- **macOS file actions**: Copy the file or folder itself to the system pasteboard, send files through **AirDrop** or the native macOS **Share…** menu, open local HTML files in the default system browser, and open chat image attachments in macOS Preview.
- **Web link click preferences**: Independently configure normal clicks and Command-clicks (Ctrl-clicks on Windows and Linux) to open web links in a Paseo browser pane beside the chat or in your system browser.
- **Preview and gallery helpers**: Adds right-click file menus inside Markdown previews, an open-with trigger on image file previews, an external-browser button on HTML previews (macOS), and multi-image navigation inside the chat attachment lightbox.
- **Plugin compatibility**: Supports file link spans rendered by enhanced chat renderers such as Better Paseo, including relative paths, line ranges, and fragment anchors. Left-clicking a directory link opens it in the file manager instead of failing as a file tab.

## Compatibility with other plugins

Link Hub combines and extends workflows derived from the MIT-licensed Link Pilot and Open With plugins. Do not enable Link Hub alongside `stv1024/open-with`, `xzthemeofsss/link-pilot`, or `themattvision/finder-links`, because they listen to the same global click and context-menu events. Link Hub is compatible with `guoguoguilai/file-actions` and `better-paseo`.

## Setup and requirements

- Requires Paseo desktop `>=0.15.2`.
- Open **Settings → Plugins → Link Hub** (or run **Link Hub settings** from Command Center) to choose click destinations and manage custom applications, arguments, icons, and ordering. Application settings are stored per daemon host.
- No external tools or developer toolchains are required on macOS. File sharing, AirDrop, compatible app lookup, and file clipboard writes use built-in macOS `/usr/bin/osascript` (AppKit JXA), `/usr/bin/open`, and `/usr/bin/mdls`.

## Data access, permissions, and limitations

- File inspection, app discovery, program launching, file clipboard writes, and sharing run on the daemon host with the daemon user's permissions. No files are transferred across machines on remote connections.
- On Windows and Linux daemon hosts, macOS-only items (Copy file, AirDrop, Share, HTML external browser button, and Open in Preview) are automatically hidden; default opening, custom apps, folder reveal, path copy, and image pixel copy remain available.
- No network requests, telemetry, or AI provider calls are made by the plugin. Web links contact their destination only when opened by your browser.
- Placing web links in a side Paseo browser pane and reading the active file path of Markdown, HTML, and image preview panes read Paseo's own same-origin frontend bundle at runtime. If a future Paseo release changes those internal exports, Link Hub falls back automatically to public Paseo APIs so core chat right-click menus and local file actions keep working.
