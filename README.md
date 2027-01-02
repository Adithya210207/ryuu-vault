<div align="center">

<img src="assets/logo.webp" alt="Ryuu Vault logo: a silver and blue letter R in front of a folder and a vault door" width="320">

# Ryuu Downloader & Organizer

**Save files from links and your own device, and find them again.**
One app for Android and Windows. No account needed.

`React 19` · `TypeScript` · `Vite 8` · `Capacitor 9` · `Electron 45` · `Java`

</div>

<p align="center">
  <img src="assets/screens/library.webp" alt="Library on the phone: one folder for each source, with its newest files looking out" width="23%">
  <img src="assets/screens/file.webp" alt="A saved video with its name, folder, theme and summary" width="23%">
  <img src="assets/screens/notes.webp" alt="AI Notes: prompts from saved videos, each with a link back to its moment" width="23%">
  <img src="assets/screens/chat.webp" alt="Chat: a question in plain words, answered with the steps and the video they come from" width="23%">
</p>
<p align="center">
  <img src="assets/screens/laptop.webp" alt="The same library in the Windows app" width="94%">
</p>
<p align="center"><sub>Shown with sample files. Pictures from <a href="https://unsplash.com">Unsplash</a>, through <a href="https://picsum.photos">Lorem Picsum</a>.</sub></p>

## What it does

- **Share or paste.** On Android, share a link or any file from any app and choose Ryuu Vault. It works in the background and never interrupts what you are doing.
- **Sorted for you.** Every file goes into a folder for its source, then its theme. One copy, one place.
- **Your own files stay put.** Photos, videos, songs, PDFs and any other files you add are not copied or moved. Ryuu organises them where they are, and moves one into its folder only when you ask.
- **Music player.** Make albums from your songs, shuffle them, loop an album or one song. On Android the music goes on with the screen off and while you use other apps.
- **Many at once.** Select several files to move, mark or delete them together, and sort or filter any folder.
- **Swipe from file to file.** With a file open, swipe to see the next or the previous one in that folder: videos, photos and sound, in full screen too. On a laptop use the touchpad, the mouse or the arrow keys.
- **Favourites and lock.** Star a file to find it in its Favourites folder. Lock the app with your fingerprint or a password if you want.
- **Backup.** Your PC can keep a copy of everything on your phone, updated whenever both are connected.
- **Short summaries.** Each file gets a clear name, a two-line summary and tags, in English, whatever language it is in.
- **Find by describing.** Ask in the chat the way you remember a file. Threads are kept.
- **Your phone on your laptop.** Scan a QR code once, and over your own Wi-Fi the laptop shows the titles and pictures of what is on your phone. A file comes over only while you open it. Nothing goes from the laptop to the phone.
- **AI Notes.** Prompts, tools with what they do, and skills from your files are collected in one place. Each is listed once, with a way back to every file that mentions it.
- **Your themes.** Create, rename and remove them in Settings.
- **Folders inside a theme.** Make folders in a theme, and folders in those, for that one place only. New files that fit go in by themselves, chosen while Gemini reads them anyway. What you move yourself stays where you put it.

## Install

Get the files from the [latest release](https://github.com/Adithya210207/ryuu-vault/releases/latest).

| Device | File |
|---|---|
| Android 8 or newer, 64-bit | `Ryuu-Vault-x.y.z.apk` |
| Windows, installer | `Ryuu-Vault-Setup-x.y.z.exe` |
| Windows, no install | `Ryuu-Vault-Portable-x.y.z.exe` |

The Windows files are not signed, so Windows may show "Windows protected your PC" the first time. Choose *More info*, then *Run anyway*.

Ryuu checks this page for new versions and installs one only when you tap **Update**.

## Gemini key

Sorting, summaries and chat use Google Gemini with your own key from [Google AI Studio](https://aistudio.google.com/apikey). Paste it in **Settings**. It is stored encrypted on your device. Without a key everything still downloads and waits in *Unsorted*. When your Gemini limit is used up, files wait in line and are sorted once it is back. You can choose the Gemini model there too, or leave it on Auto.

On Google's free tier, Google may use what is sent to improve its products. Files marked **Private** are never sent.

## Where files are

- Android: `Download/Ryuu`
- Windows: `Downloads\Ryuu`, or the folder you choose in Settings
- Files you added from your device: where they already were

On Android, adding your own files needs *All files access*, which Android asks you for once. It is what lets Ryuu use a file without copying it.

## Please note

Ryuu is a personal organiser. Save only what you have the right to keep, and follow the terms of the sites you use. It does not log in to sites, open private posts or remove copy protection.

## Build it yourself

You need Node.js 24, Android Studio, and `yt-dlp.exe`, `ffmpeg.exe` and `ffprobe.exe` in `electron/bin`.

```
npm install
npm test
npm run desktop
npm run release
```

`npm run release` puts the APK and both Windows files in `release/`. The APK needs a signing key in `~/.ryuu-vault`.

## Licence

[GPL-3.0](LICENSE). Ryuu includes [yt-dlp](https://github.com/yt-dlp/yt-dlp), [FFmpeg](https://ffmpeg.org) and [youtubedl-android](https://github.com/yausername/youtubedl-android), under their own licences.
