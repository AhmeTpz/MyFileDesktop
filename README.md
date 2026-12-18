# MyFileDesktop

**A local workspace for everyday file tasks on Windows.** Drag files onto your desktop, open the tool you need, and save or export the result. Edit PDFs, clean up images, convert media, and preview documents in one app.

[![Download for Windows x64](https://img.shields.io/badge/Download%20for%20Windows-x64-1769d2?style=for-the-badge&logo=windows11&logoColor=white)](https://github.com/AhmeTpz/MyFileDesktop/releases/latest/download/MyFileDesktop-Setup-x64.exe)

[Release notes](https://github.com/AhmeTpz/MyFileDesktop/releases/latest) · [Report a problem](https://github.com/AhmeTpz/MyFileDesktop/issues)

![MyFileDesktop in the Modern theme, with sample files on the desktop and the app launcher open](docs/screenshots/desktop.jpg)

## What you can do

| Workspace | Tools |
| --- | --- |
| **File desktop** | Drag in files or folders, organize them in virtual folders, rename and sort items, select several files at once, and export copies to disk. Open tools in separate windows and switch between them from the taskbar. |
| **PDF** | Preview and search documents. Drag pages into order, insert pages from another file, merge, split, crop, rotate, and extract pages. Add text, an image, or a handwritten signature. Fill forms, compress PDFs, or export pages as images. Create a PDF from photos or use OCR to make scans searchable in Turkish or English. |
| **Images** | Draw, add text and shapes, crop, rotate, and resize in Paint. Arrange photos into a collage, remove a background, or convert and compress images. Output options include PNG, JPEG, WebP, and additional formats supported by the image engine. |
| **Media** | Play audio and video with playlists, subtitles, and audio visualizers. Use Quick Edit for trimming, cropping, rotation, audio adjustments (including stereo/mono and left/right channel conversion), subtitles, conversion, GIFs, and still frames. Use Media Studio for a multi-track timeline, per-clip/export channel modes, reusable projects, and video or audio export. |
| **Office documents** | Open read-only previews of supported Word documents, slides, and spreadsheets. Convert supported Office files to PDF with LibreOffice. Page layout can vary with fonts and document structure. |
| **Text and archives** | Edit text in Notepad. Work with character encodings, JSON, CSV, and TSV. Create ZIP and 7z archives, or open supported archives including RAR. |

Choose **Classic**, **Modern**, or **XP** in light or dark mode. The interface is available in English and Turkish.

| PDF workspace | Paint |
| --- | --- |
| ![A sample PDF in MyFileDesktop with page thumbnails and editing tools](docs/screenshots/pdf.jpg) | ![The MyFileDesktop Paint editor showing a sample image and its editing controls](docs/screenshots/paint.jpg) |

## Install and use

1. Download and run **MyFileDesktop-Setup-x64.exe**. The installer targets **Windows 10 and Windows 11 on x64 PCs**. This release is unsigned, so Windows may display a SmartScreen warning.
2. Choose **Only for me** for a per-user installation. On a fresh install the default program folder is under `%LOCALAPPDATA%\Programs`. You can choose a different folder during setup. An upgrade can reuse the previous installation folder.
3. Drag files onto the workspace or select **Add files**. Double-click to open a file or right-click to find the tools for it. **Save As** creates a copy in the app, and **Export** writes a copy to a folder you choose.

File processing takes place on your device. ImageMagick and qpdf ship with the installer. Media encoding, Office conversion, OCR language data, and archive tools can request a one-time component download. The installer keeps the previous ConvertorXP workspace in `%APPDATA%\ConvertorXP` so your files and projects remain accessible after upgrading.

## Build from source

Use Node.js 22.12 or newer on Windows x64.

```sh
npm ci
npm run prepare:engines
npm run desktop
```

`npm run prepare:engines` downloads the pinned image and PDF engines and verifies their checksums. Use `npm run dist:win -- --publish never` to build the installer locally. The result is under `release/`.

```sh
npm run check
npm run check:native
npm test
```

## Contributing and license

For bug reports, include your Windows version, the action you took, and what you expected to happen. Use a synthetic or redacted file if an example is needed.

MyFileDesktop is licensed under [GPL-3.0-or-later](LICENSE). See the [third-party notices](resources/THIRD-PARTY.md) for dependency licenses and source links.
