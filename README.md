# YaoiGram

A personal illustration library for Garuda Linux and KDE Plasma. The Rust executable uses Tauri and WebKitGTK. The gallery runs without a development server. The recommender runs locally in Rust. The app has no account, SQL service or telemetry.

## Build and install

Use a recent Rust toolchain and Cargo, WebKitGTK 4.1, GTK 3, OpenSSL, pkg-config and the usual Tauri 2 Linux build dependencies. On the desktop, provide KDialog, xdg-utils, xdg-user-dirs and desktop-file-utils. The application targets Linux x86-64.

```sh
cargo build --release --locked
bash scripts/install.sh
```

Start YaoiGram from the application menu, the desktop shortcut or `~/.local/opt/yaoigram/yaoigram`. Run the installer again after rebuilding to update. The executable contains the HTML, CSS, artwork-free SVG resources and JavaScript. The Rust ranker works without a model server. For optional pixel analysis, first run `npm ci` and `bash tools/vision-setup.sh`, then run the installer. It copies the local encoder alongside the executable. Incremental indexing requires Node and the optional Python environment. See [visual indexing](tools/vision.md).

The repository contains no private gallery, personal icon, artist images or account exports. A fresh installation opens an empty library until you add artwork. You may provide a transparent `desktop.png` in the data folder before installing to customize the launcher. The included default is an original glass picture heart.

## Use

- Choose **Add artwork** to copy JPEG, PNG, GIF or WebP files into **My submissions**. Open **More actions** and **Edit details** for attribution, tags and links. Your source files remain in place. If an import is flagged as similar, check the named picture first. Personal imports stay in My submissions until you choose a content review in Edit details. A mature work needs confirmation that every character is clearly an adult. Contradictory age labels exclude it from recommendations.
- **Like** and **Dislike** influence **For you**. Press a rating again to clear it. **Refresh**, Ctrl+R or F5 reloads the library, rechecks visible online references and changes the order. It never crawls for unreviewed new pictures.
- **Save** or F adds a bookmark independent of your rating. Use **Saved**, **Liked** and **Disliked** to browse each list. The folder button assigns a work to one or more collections. Clear a collection checkbox to remove membership.
- Click a picture or press Enter. Use arrows for navigation, the wheel for zoom and drag to pan. Press 0 to fit, 1 for actual size, Space for a slideshow, F11 for fullscreen and Escape to exit. The question mark opens all keyboard shortcuts.
- **Download** next to Save writes a separate, full-size image. Set a default folder or choose one for each file in **Settings → Downloads**. The initial folder is the system Downloads directory. Existing files stay in place and additional copies get a numbered suffix. Online copies need your confirmation of permission. The app rechecks the post and compares the full-size file with the reviewed hash. A reference to a public post does not establish permission to copy it.
- **Settings → Appearance** includes Dark Aero, captions, transparency, animation, sound and slideshow timing. Use **Settings → Library** for viewing and backup controls. Private viewing pauses recent history. It does not erase old history or hide network traffic. Use **Local pictures only** to skip online images.

## Discover and tune

- **Discover** rotates English, Japanese, Korean and Chinese search phrases. Library uses the local topic in each suggestion. Editing its text uses your exact input instead. Pinterest, X, Bluesky and pixiv open a search in your browser and receive only the query you select. External results need review before import. Offline mode hides these search links.
- **More actions** offers Favorites, More like this, Less like this, Not interested, Hide artist, Hide character and an explanation of the current match. Open **Settings → For you → Manage exclusions** to restore an item, artist or character. These exclusions apply to discovery and leave saved files and collections in place.
- **Filter → Preference match** narrows results using evidence for a single preference. In **Settings → For you**, compare the six starting weights with the adapted percentages. Changes take effect after you apply them. Zero disables an axis in the weighted score.
- **Reset recommendations** clears view signals and More or Less like this. Current ratings, saves and favorites stay in their lists. The learner ignores these prior actions until you change them. Deliberate exclusions remain active.

## How suggestions work

Rust fits regularized logistic regression to artist, cast, tags, orientation, mood, fandom and combinations of those fields. Explicit dislikes and requests to see less take precedence over positive signals. Favorites, ratings and bookmarks have more influence than passive activity. Optional viewer history counts visits, focused viewing seconds and fullscreen use after the image loads. A short view is never interpreted as a dislike. Private viewing, background windows, slideshow playback and open dialogs pause tracking. Downloads do not train the model.

The optional local CLIP encoder creates 512-dimensional thumbnail and text vectors. Rust compares the visual concepts with the rest of the catalog and combines that evidence with descriptive terms and resolution. Ratings adjust each enabled axis with a bias towards your starting weights when evidence is sparse. Visual discovery compares a candidate with up to 40 positive examples and 24 negative examples, using strong profile matches as initial references. The model estimates visual similarity. It cannot verify age, consent, image quality or human authorship.

For each ten picks the target is seven personal matches, two visual discoveries and one experiment. When visual candidates run out, personal matches fill the gaps. Exact copies are removed from discovery and perceptual matches are delayed. The feed spaces out repeat artists, fandoms and characters. Refresh rotates the opening set. The gallery lays out pages of 80 and mounts only nearby cards. The library still needs a network connection to display online references.

## Storage and recovery

The data folder is `$XDG_DATA_HOME/yaoigram`, normally `~/.local/share/yaoigram`. Original files and cached thumbnails live under `originals/` and `thumbnails/`. Versioned JSON contains local metadata and preferences. An optional separate `remote.json` references reviewed public Bluesky posts. The app checks the posting account and image reference before display. Deleted posts and network outages can make those pictures unavailable.

The optional private `taste.json` holds six starting weights, multilingual concepts, aliases and negative phrases. Each concept has a key, terms, four search phrases and six numeric values. The order is character design, art quality, cuteness, physical affection, romantic chemistry and story. The private `vision-prompts.json` uses keys axis0 through axis5 and avoid0 through avoid3. Derived vectors live in `vision.json`. Without a private profile a new installation uses neutral settings and a basic dictionary. The profile and cache stay out of the source repository and metadata-only backup.

Use **Settings** to back up or restore local metadata, ratings and preferences. Restore needs the corresponding image files and current online catalog. Your current download directory stays in place when you restore a backup. Close the app and copy the whole data folder for a full backup, including the online reference list. Keep backups private. Run `~/.local/opt/yaoigram/uninstall` to remove this user's executable and shortcuts while retaining the library.

## Development

```sh
cargo fmt --check
cargo clippy --release --all-targets --all-features --locked -- -D warnings
cargo test --release --locked
npm ci
npm test
npm run test:ui
node --test tools/vision.test.cjs
node tests/benchmark.cjs
```

Set `CHROMIUM` if the Chromium executable is outside /usr/bin. Interface tests use a synthetic in-memory catalog and a simulated native bridge, so also verify a release build with a separate XDG data folder. The feed tests and benchmark use Cargo to run the same Rust learner as the desktop app. The benchmark times training and scoring separately from repeated in-memory ranking on 500 synthetic rows with 100 ratings. It excludes network, decoding, disk and rendering time. Two small held-out fixtures measure top-ten precision across 50 refresh seeds. The second tests a preference for particular combinations of two features. Neither fixture estimates personal accuracy. For a comparison, pass a path to the earlier CommonJS feed module after the benchmark filename.

The Rust catalog handles local imports and recovery. Online requests use bounded async concurrency. A separate JavaScript validation utility checks the optional private review catalog without storing third-party images. Run `node library-verify.cjs` only against a configured private library and with network access. Keep the resulting reports out of Git.
