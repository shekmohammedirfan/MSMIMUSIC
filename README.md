

\# MSMI MUSIC



A futuristic orange-and-black web music player connected to a public GitHub music repository.



\## Features



\- GitHub music library scanning

\- MP3, FLAC, WAV, M4A, AAC, OGG and OPUS file discovery

\- Online music playback

\- Search and format filters

\- Favorites saved in browser storage

\- Shuffle and repeat

\- Playback progress and volume control

\- Optional album cover images

\- Responsive desktop and mobile interface

\- Vercel deployment support



\## Repository configuration



Open config.js:



window.MSMI\_CONFIG = {

&#x20; owner: "shekmohammedirfan",

&#x20; repo: "MSMIMUSIC",

&#x20; branch: "main",

&#x20; folder: "music"

};



\## Adding music



Upload your audio files into the music folder.



Example:



music/

&#x20; Song One.mp3

&#x20; Song Two.flac

&#x20; Song Three.wav

&#x20; cover.jpg



The player scans the repository automatically when it loads.



For album artwork, put an image with the same filename as the audio file, or use cover.jpg in that folder.



\## Local testing



You can open index.html directly for basic testing, but a local web server is recommended.



For example, with Python installed:



python -m http.server 8000



Then open:



http://localhost:8000



\## Vercel deployment



1\. Sign in to Vercel.

2\. Import the MSMIMUSIC GitHub repository.

3\. Select Other as the framework preset.

4\. Leave the build command empty.

5\. Set the output directory to .

6\. Deploy.



\## Important



\- The GitHub repository must be public.

\- Browser audio-format support varies.

\- GitHub is not a dedicated music-streaming service.

\- GitHub API rate limits and raw file delivery limits may affect large libraries.

\- Regular Git uploads have a 100 MB per-file limit.

\- Only upload music you own or have permission to distribute.





## Admin music uploads and instant registration

1. Open the Supabase Dashboard for the project connected in `config.js`.
2. Open **SQL Editor** and run `supabase_music_management.sql` once. This creates the admin-only music upload storage, uploaded-song catalogue, playlist deletion permissions, and common-code instant-activation RPC.
3. In **Authentication → Providers → Email**, turn off email confirmations if you want a valid common registration code to sign the new user in immediately. Supabase does not issue a login session before required email confirmation is complete.
4. Sign in with the approved admin account, open **Admin → Music library**, and upload an audio file plus optional artwork.

Uploaded files are stored in the public-read `msmi-music` bucket; only approved admins can upload or delete. GitHub repository songs remain read-only from the web client because no GitHub write token is exposed in browser code. The app checks the GitHub music folder in the background approximately every two minutes and also refreshes immediately after an admin upload.
