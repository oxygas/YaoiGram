# YaoiGram

A personal illustration library for Garuda Linux and KDE Plasma. The Rust executable uses Tauri and WebKitGTK. The gallery runs without a development server. The recommender runs locally in Rust. The app has no account, SQL service or telemetry.

## Build and install

Use a recent Rust toolchain and Cargo, WebKitGTK 4.1, GTK 3, OpenSSL, pkg-config and the usual Tauri 2 Linux build dependencies. On the desktop, provide KDialog, xdg-utils, xdg-user-dirs and desktop-file-utils. The application targets Linux x86-64.

```sh
cargo build --release --locked
bash scripts/install.sh
```

Start YaoiGram from the application menu, the desktop shortcut or `~/.local/opt/yaoigram/yaoigram`. Run the installer again after rebuilding to update. The executable contains the HTML, CSS, artwork-free SVG resources and JavaScript. Node and npm are used for development tests and catalog preparation only.

The repository contains no private gallery, personal icon, artist images or account exports. A fresh installation opens an empty library until you add artwork. You may provide a transparent `desktop.png` in the data folder before installing to customize the launcher. The included default is an original glass picture heart.

## Use

- Choose **Add artwork** to copy JPEG, PNG, GIF or WebP files into **My submissions**. Open **More actions** and **Edit details** for attribution, tags and links. Your source files remain in place. If an import is flagged as similar, check the named picture first.
- **Like** and **Dislike** influence **For you**. Press a rating again to clear it. **Refresh**, Ctrl+R or F5 reloads the library, rechecks visible online references and changes the order. It never crawls for unreviewed new pictures.
- **Save** or F adds a bookmark independent of your rating. Use **Saved**, **Liked** and **Disliked** to browse each list. The folder button assigns a work to one or more collections. Clear a collection checkbox to remove membership.
- Click a picture or press Enter. Use arrows for navigation, the wheel for zoom and drag to pan. Press 0 to fit, 1 for actual size, Space for a slideshow, F11 for fullscreen and Escape to exit. The question mark opens all keyboard shortcuts.
- **Download** next to Save writes a separate, full-size image. Set a default folder or choose one for each file in **Settings → Downloads**. The initial folder is the system Downloads directory. Existing files stay in place and additional copies get a numbered suffix. Online copies need your confirmation of permission. The app rechecks the post and compares the full-size file with the reviewed hash. A reference to a public post does not establish permission to copy it.
- **Settings → Appearance** includes Dark Aero, captions, transparency, animation, sound and slideshow timing. Use **Settings → Library** for viewing and backup controls. Private viewing pauses recent history. It does not erase old history or hide network traffic. Use **Local pictures only** to skip online images.

## How suggestions work

**For you** uses a regularized logistic regression model in Rust. A Like supplies a positive training example and a Dislike supplies a negative one. The model learns weights for tags, artist, orientation, character pairs, fandom and mood, including tag–mood and fandom–mood combinations. A repeated pattern can generalize to artists you have never rated. Predictions depend on the catalog descriptions. The app does not analyze image pixels for recommendations.

The existing votes are enough to rebuild the model on startup. Changing a rating, hiding a work or editing the metadata refits it in a background worker. No separate model file is kept. Hidden works and unrated works provide no training labels. Saving, downloading and viewing never supply labels. Private viewing still retains deliberate ratings.

The current gallery stays in place while you rate. Refresh to promote likely matches and rotate the first group of pictures. The feed uses a temporary repeat penalty for recently viewed pictures and a separate penalty for rated works. **Settings → For you** lets you pause learning without losing ratings or adjust the mix of familiar and less explored features. **Artwork details** shows a contributing feature when there is one.

## Storage and recovery

The data folder is `$XDG_DATA_HOME/yaoigram`, normally `~/.local/share/yaoigram`. Original files and cached thumbnails live under `originals/` and `thumbnails/`. Versioned JSON contains local metadata and preferences. An optional separate `remote.json` references reviewed public Bluesky posts. The app checks the posting account and image reference before display. Deleted posts and network outages can make those pictures unavailable.

Use **Settings** to back up or restore local metadata, ratings and preferences. Restore needs the corresponding image files and current online catalog. Your current download directory stays in place when you restore a backup. Close the app and copy the whole data folder for a full backup, including the online reference list. Keep backups private. Run `~/.local/opt/yaoigram/uninstall` to remove this user's executable and shortcuts while retaining the library.

## Development

```sh
cargo fmt --check
cargo clippy --release --all-targets --all-features --locked -- -D warnings
cargo test --release --locked
npm ci
npm test
npm run test:ui
node tests/benchmark.cjs
```

Set `CHROMIUM` if the Chromium executable is outside /usr/bin. Interface tests use a synthetic in-memory catalog and a simulated native bridge, so also verify a release build with a separate XDG data folder. The feed tests and benchmark use Cargo to run the same Rust learner as the desktop app. The benchmark times training and scoring separately from repeated in-memory ranking on 500 synthetic rows with 100 ratings. It excludes network, decoding, disk and rendering time. Two small held-out fixtures measure top-ten precision across 50 refresh seeds. The second tests a preference for particular combinations of two features. Neither fixture estimates personal accuracy. For a comparison, pass a path to the earlier CommonJS feed module after the benchmark filename.

The Rust catalog handles local imports and recovery. Online requests use bounded async concurrency. A separate JavaScript validation utility checks the optional private review catalog without storing third-party images. Run `node library-verify.cjs` only against a configured private library and with network access. Keep the resulting reports out of Git.
