use base64::{engine::general_purpose::STANDARD, Engine};
use chrono::{SecondsFormat, Utc};
use image::{DynamicImage, ImageDecoder, ImageFormat, ImageReader, Limits};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    fs::{self, DirBuilder, File, OpenOptions},
    io::{Cursor, Read, Write},
    os::unix::fs::{DirBuilderExt, OpenOptionsExt},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
};
use url::Url;

type Result<T> = std::result::Result<T, String>;
static WRITER: Mutex<()> = Mutex::new(());
const MAX_BYTES: u64 = 128 * 1024 * 1024;

fn error(e: impl std::fmt::Display) -> String {
    e.to_string()
}

fn directory(dir: &Path) -> Result<()> {
    DirBuilder::new()
        .recursive(true)
        .mode(0o700)
        .create(dir)
        .map_err(error)?;
    if !dir.symlink_metadata().map_err(error)?.is_dir() {
        return Err("The library must use local directories.".into());
    }
    Ok(())
}

fn setup(root: &Path) -> Result<()> {
    directory(root)?;
    directory(&root.join("originals"))?;
    directory(&root.join("thumbnails"))
}

fn save(file: &Path, bytes: &[u8]) -> Result<()> {
    static SEQUENCE: AtomicU64 = AtomicU64::new(0);
    let name = format!(
        ".aqua-{}-{}.tmp",
        std::process::id(),
        SEQUENCE.fetch_add(1, Ordering::Relaxed)
    );
    let temp = file.with_file_name(name);
    let mut f = OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&temp)
        .map_err(error)?;
    let result = f
        .write_all(bytes)
        .and_then(|_| f.sync_all())
        .and_then(|_| fs::rename(&temp, file));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result.map_err(error)
}

fn persist(root: &Path, rows: &[Value]) -> Result<()> {
    let content = serde_json::to_vec(&json!({ "version": 1, "items": rows })).map_err(error)?;
    save(&root.join("library.json"), &content)?;
    File::open(root).and_then(|f| f.sync_all()).map_err(error)
}

fn field<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap_or_default()
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 100
        && id
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-' || c == b'_')
}

fn valid_hash(hash: &str) -> bool {
    hash.len() == 64
        && hash
            .bytes()
            .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
}

fn extension(format: &str) -> Result<&str> {
    match format {
        "jpeg" => Ok("jpg"),
        "png" | "gif" | "webp" => Ok(format),
        _ => Err("Choose a JPEG, PNG, WebP or GIF image.".into()),
    }
}

fn validate(mut data: Value) -> Result<Vec<Value>> {
    if data["version"] != 1 || !data["items"].is_array() {
        return Err("Unknown library format.".into());
    }
    let mut hashes = HashSet::new();
    let mut ids = HashSet::new();
    let items = data["items"]
        .as_array_mut()
        .ok_or("Missing gallery items")?;
    for row in items.iter() {
        let hash = field(row, "hash");
        let id = field(row, "id");
        let ext = extension(field(row, "format"))?;
        if !valid_id(id)
            || !valid_hash(hash)
            || !hashes.insert(hash)
            || !ids.insert(id)
            || field(row, "file") != format!("{hash}.{ext}")
        {
            return Err("A library identifier or filename is invalid or repeated.".into());
        }
    }
    Ok(std::mem::take(items))
}

fn rows(root: &Path) -> Result<Vec<Value>> {
    match fs::read(root.join("library.json")) {
        Ok(data) => validate(serde_json::from_slice(&data).map_err(error)?),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(e) => Err(error(e)),
    }
}

fn original(root: &Path, row: &Value) -> PathBuf {
    root.join("originals").join(field(row, "file"))
}

fn thumbnail(root: &Path, hash: &str) -> PathBuf {
    root.join("thumbnails").join(format!("{hash}.webp"))
}

fn present(path: &Path) -> bool {
    path.parent()
        .is_some_and(|dir| dir.symlink_metadata().is_ok_and(|m| m.is_dir()))
        && path
            .symlink_metadata()
            .is_ok_and(|m| m.is_file() && m.len() > 0 && m.len() <= MAX_BYTES)
}

pub fn media(root: &Path, id: &str, kind: &str) -> Option<PathBuf> {
    if !valid_id(id) || !matches!(kind, "thumb" | "full") {
        return None;
    }
    // A content ID locates its copy without reparsing a large catalog for every thumbnail.
    if valid_hash(id) {
        if kind == "thumb" {
            let file = thumbnail(root, id);
            if present(&file) {
                return Some(file);
            }
        }
        for ext in ["jpg", "png", "webp", "gif"] {
            let file = root.join("originals").join(format!("{id}.{ext}"));
            if present(&file) {
                return Some(file);
            }
        }
    }
    let row = rows(root)
        .ok()?
        .into_iter()
        .find(|r| field(r, "id") == id)?;
    let thumb = thumbnail(root, field(&row, "hash"));
    let file = if kind == "thumb" && present(&thumb) {
        thumb
    } else {
        original(root, &row)
    };
    present(&file).then_some(file)
}

fn display(root: &Path, mut row: Value) -> Value {
    let path = original(root, &row);
    let w = row["width"].as_u64().unwrap_or(0);
    let h = row["height"].as_u64().unwrap_or(0);
    row["available"] = json!(present(&path));
    row["path"] = json!(path.to_string_lossy());
    row["orientation"] = json!(if w > h {
        "Landscape"
    } else if h > w {
        "Portrait"
    } else {
        "Square"
    });
    if let Some(fields) = row.as_object_mut() {
        fields.remove("signature");
        fields.remove("hash");
    }
    row
}

pub fn list(root: &Path) -> Result<Vec<Value>> {
    Ok(rows(root)?
        .into_iter()
        .map(|row| display(root, row))
        .collect())
}

fn clean(value: &str) -> String {
    value.trim().chars().take(8192).collect()
}

fn patch_metadata(row: &mut Value, patch: &Value) -> Result<()> {
    for key in [
        "title",
        "artist",
        "username",
        "platform",
        "date",
        "characters",
        "fandom",
        "mood",
        "evidence",
        "rights",
        "source",
        "profile",
    ] {
        let Some(text) = patch[key].as_str() else {
            continue;
        };
        let value = clean(text);
        if matches!(key, "source" | "profile") && !value.is_empty() {
            let valid = Url::parse(&value).is_ok_and(|url| {
                matches!(url.scheme(), "http" | "https")
                    && url.has_host()
                    && url.username().is_empty()
                    && url.password().is_none()
            });
            if !valid {
                return Err(format!("Use a public HTTP or HTTPS link for {key}."));
            }
        }
        if key != "title" || !value.is_empty() {
            row[key] = json!(value);
        }
    }
    if let Some(review) = patch["contentReview"].as_str() {
        if !matches!(review, "Unreviewed" | "Nonsexual" | "Mature · adults only") {
            return Err("Choose a valid review status.".into());
        }
        row["contentReview"] = json!(review);
    }
    if let Some(flag) = patch["descriptive"].as_bool() {
        row["descriptive"] = json!(flag);
    }
    if !patch["tags"].is_null() {
        let values: Vec<&str> = if let Some(tags) = patch["tags"].as_array() {
            tags.iter().filter_map(Value::as_str).collect()
        } else {
            field(patch, "tags").split(',').collect()
        };
        let mut tags = Vec::new();
        for tag in values.into_iter().take(100).map(clean) {
            if !tag.is_empty() && !tags.contains(&tag) {
                tags.push(tag);
            }
        }
        row["tags"] = json!(tags);
    }
    Ok(())
}

pub fn update(root: &Path, id: String, patch: Value) -> Result<Value> {
    let _guard = WRITER.lock().map_err(error)?;
    let mut catalog = rows(root)?;
    let row = catalog
        .iter_mut()
        .find(|r| field(r, "id") == id)
        .ok_or("Artwork not found.")?;
    patch_metadata(row, &patch)?;
    let result = display(root, row.clone());
    persist(root, &catalog)?;
    Ok(result)
}

// A 32px luminance map supports both mirror and crop comparisons without decoding old originals.
fn signature(image: &DynamicImage) -> Value {
    let reduced = image.thumbnail_exact(32, 32).to_rgba8();
    let mut luma = [0u8; 1024];
    let mut color = [0u32; 3];
    for (i, pixel) in reduced.pixels().enumerate() {
        let alpha = u32::from(pixel[3]);
        let [r, g, b] = [0, 1, 2].map(|c| {
            let value = (u32::from(pixel[c]) * alpha + 127) / 255 + 255 - alpha;
            color[c] += value;
            value
        });
        luma[i] = ((299 * r + 587 * g + 114 * b + 500) / 1000) as u8;
    }
    json!({"luma": STANDARD.encode(luma), "color": color.map(|n| (n + 512) / 1024)})
}

struct Probe {
    bits: u64,
    values: [f32; 64],
    norm: f32,
}

impl Probe {
    fn new(gray: &[u8], scale: f32, left: f32, top: f32, mirror: bool) -> Self {
        let mut values = [0.0; 64];
        let mut mean = 0.0;
        for (i, value) in values.iter_mut().enumerate() {
            let col = if mirror { 7 - i % 8 } else { i % 8 };
            let x = (left + (col as f32 + 0.5) * scale * 4.0 - 1.0).round() as usize;
            let y = (top + ((i / 8) as f32 + 0.5) * scale * 4.0 - 1.0).round() as usize;
            let p = x + y * 32;
            *value = [p, p + 1, p + 32, p + 33]
                .map(|j| f32::from(gray[j]))
                .iter()
                .sum::<f32>()
                / 4.0;
            mean += *value / 64.0;
        }
        let mut bits = 0;
        let mut energy = 0.0;
        for (i, value) in values.iter_mut().enumerate() {
            *value -= mean;
            energy += *value * *value;
            if *value > 0.0 {
                bits |= 1u64 << i;
            }
        }
        Self {
            bits,
            values,
            norm: energy.sqrt(),
        }
    }

    fn matches(&self, other: &Self, threshold: f32) -> bool {
        if (self.bits ^ other.bits).count_ones() > 14 || other.norm < 12.0 {
            return false;
        }
        let correlation: f32 = self
            .values
            .iter()
            .zip(&other.values)
            .map(|(a, b)| a * b)
            .sum();
        correlation > threshold * self.norm * other.norm
    }
}

struct Fingerprint {
    probes: Vec<Probe>,
    color: [i32; 3],
}

impl Fingerprint {
    fn read(row: &Value) -> Result<Self> {
        let signature = &row["signature"];
        let gray = STANDARD.decode(field(signature, "luma")).map_err(error)?;
        if gray.len() != 1024 {
            return Err("Invalid similarity data in the library.".into());
        }
        let color =
            [0, 1, 2].map(|i: usize| signature["color"][i].as_u64().unwrap_or(0).min(255) as i32);
        let mut probes = Vec::with_capacity(74);
        for scale in [1.0, 0.9, 0.8, 0.7, 0.6] {
            let margin = 32.0 * (1.0 - scale);
            let offsets: &[f32] = if scale == 1.0 {
                &[0.0]
            } else {
                &[0.2, 0.5, 0.8]
            };
            for x in offsets {
                for y in offsets {
                    for mirror in [false, true] {
                        probes.push(Probe::new(&gray, scale, x * margin, y * margin, mirror));
                    }
                }
            }
        }
        Ok(Fingerprint { probes, color })
    }

    fn similar(&self, other: &Self, shared_source: bool) -> bool {
        let left = &self.probes[0];
        let right = &other.probes[0];
        let difference = self
            .color
            .iter()
            .zip(other.color)
            .map(|(a, b)| (a - b).abs())
            .max()
            .unwrap_or(0);
        if left.norm < 12.0 || right.norm < 12.0 {
            return left.norm < 12.0 && right.norm < 12.0 && difference <= 3;
        }
        if difference > 72 {
            return false;
        }
        let threshold = if shared_source { 0.91 } else { 0.945 };
        other.probes.iter().any(|p| left.matches(p, threshold))
            || self.probes[2..].iter().any(|p| right.matches(p, threshold))
    }
}

pub fn original_bytes(root: &Path, id: &str) -> Result<(Value, Vec<u8>)> {
    let row = rows(root)?
        .into_iter()
        .find(|row| field(row, "id") == id)
        .ok_or("That picture is no longer in the gallery.")?;
    let data = read_image(&original(root, &row))?;
    if digest(&data) != field(&row, "hash") {
        return Err("The original file has changed. Check the library before downloading.".into());
    }
    Ok((row, data))
}

fn read_image(path: &Path) -> Result<Vec<u8>> {
    if !path.is_absolute() || !present(path) {
        return Err("Choose a local image up to 128 MiB.".into());
    }
    let mut data = Vec::new();
    File::open(path)
        .map_err(error)?
        .take(MAX_BYTES + 1)
        .read_to_end(&mut data)
        .map_err(error)?;
    if data.len() as u64 > MAX_BYTES {
        return Err("The file exceeded the 128 MiB limit.".into());
    }
    Ok(data)
}

fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

fn inspect(bytes: &[u8], hash: &str, title: &str) -> Result<(Value, Vec<u8>)> {
    let reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(error)?;
    let format = match reader.format() {
        Some(ImageFormat::Png) => "png",
        Some(ImageFormat::Gif) => "gif",
        Some(ImageFormat::Jpeg) => "jpeg",
        Some(ImageFormat::WebP) => "webp",
        _ => return Err("Choose a JPEG, PNG, WebP or GIF image.".into()),
    };
    let mut decoder = reader.into_decoder().map_err(error)?;
    let (w, h) = decoder.dimensions();
    if u64::from(w) * u64::from(h) > 100_000_000 || w > 65535 || h > 65535 {
        return Err("The image exceeds the safe size for decoding.".into());
    }
    decoder.set_limits(Limits::default()).map_err(error)?;
    let rotation = decoder.orientation().map_err(error)?;
    let mut image = DynamicImage::from_decoder(decoder).map_err(error)?;
    image.apply_orientation(rotation);
    let width = image.width();
    let height = image.height();
    let thumb = if width.max(height) > 720 {
        image.thumbnail(720, 720)
    } else {
        image
    };
    let mut encoded = Cursor::new(Vec::new());
    thumb
        .write_to(&mut encoded, ImageFormat::WebP)
        .map_err(error)?;
    let row = json!({
        "id": hash, "hash": hash, "file": format!("{}.{}", hash, extension(format)?),
        "width": width, "height": height, "format": format, "signature": signature(&thumb),
        "added": Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true), "curated": false,
        "title": title, "descriptive": true, "artist": "", "username": "", "source": "",
        "profile": "", "date": "", "platform": "", "tags": [], "fandom": "", "characters": "",
        "mood": "", "rights": "", "evidence": ""
    });
    Ok((row, encoded.into_inner()))
}

enum Outcome {
    Added,
    Duplicate,
    Similar(String),
}

fn add_one(
    root: &Path,
    file: &Path,
    catalog: &mut Vec<Value>,
    index: &mut Vec<Fingerprint>,
) -> Result<Outcome> {
    let bytes = read_image(file)?;
    let hash = digest(&bytes);
    let title = file.file_stem().unwrap_or_default().to_string_lossy();
    let thumb = thumbnail(root, &hash);
    if let Some(existing) = catalog.iter().find(|r| field(r, "hash") == hash) {
        let full = original(root, existing);
        if !present(&full) || digest(&read_image(&full)?) != hash {
            save(&full, &bytes)?;
        }
        if !present(&thumb) {
            save(&thumb, &inspect(&bytes, &hash, &title)?.1)?;
        }
        return Ok(Outcome::Duplicate);
    }
    let (row, encoded) = inspect(&bytes, &hash, &title)?;
    let probes = Fingerprint::read(&row)?;
    if let Some(i) = index.iter().position(|entry| probes.similar(entry, false)) {
        return Ok(Outcome::Similar(field(&catalog[i], "title").into()));
    }
    save(&thumb, &encoded)?;
    save(&original(root, &row), &bytes)?;
    catalog.push(row);
    index.push(probes);
    Ok(Outcome::Added)
}

pub fn import_files(
    root: &Path,
    files: Vec<PathBuf>,
    progress: impl Fn(usize, usize),
) -> Result<Value> {
    let _guard = WRITER.lock().map_err(error)?;
    setup(root)?;
    let mut catalog = rows(root)?;
    let mut index = catalog
        .iter()
        .map(Fingerprint::read)
        .collect::<Result<Vec<_>>>()?;
    let mut added = 0;
    let mut duplicates = 0;
    let mut near = Vec::new();
    let mut errors = Vec::new();
    for (i, file) in files.iter().enumerate() {
        let name = file.file_name().unwrap_or_default().to_string_lossy();
        match add_one(root, file, &mut catalog, &mut index) {
            Ok(Outcome::Added) => {
                added += 1;
                if added % 16 == 0 {
                    persist(root, &catalog)?;
                }
            }
            Ok(Outcome::Duplicate) => duplicates += 1,
            Ok(Outcome::Similar(other)) => near.push(format!("{name} resembles {other}")),
            Err(e) => errors.push(format!("{name}: {e}")),
        }
        progress(i + 1, files.len());
    }
    if added % 16 != 0 {
        persist(root, &catalog)?;
    }
    Ok(json!({"added":added, "duplicates":duplicates, "near":near, "errors":errors}))
}

pub fn restore(root: &Path, backup: Value) -> Result<Value> {
    let _guard = WRITER.lock().map_err(error)?;
    setup(root)?;
    let source = validate(backup)?;
    let mut catalog = rows(root)?;
    let mut missing = Vec::new();
    let mut restored = 0;
    for entry in source {
        let hash = field(&entry, "hash");
        let id = field(&entry, "id");
        if let Some(existing) = catalog.iter_mut().find(|r| field(r, "hash") == hash) {
            patch_metadata(existing, &entry)?;
        } else {
            if catalog.iter().any(|row| field(row, "id") == id) {
                return Err("Conflicting artwork identifier in backup.".into());
            }
            let file = original(root, &entry);
            if !present(&file) {
                missing.push(id.to_owned());
                continue;
            }
            let bytes = read_image(&file)?;
            if digest(&bytes) != hash {
                return Err("The original changed since backup.".into());
            }
            let (mut row, thumb) = inspect(&bytes, hash, id)?;
            if row["format"] != entry["format"] {
                return Err("The original format changed.".into());
            }
            row["id"] = json!(id);
            if chrono::DateTime::parse_from_rfc3339(field(&entry, "added")).is_ok() {
                row["added"] = entry["added"].clone();
            }
            patch_metadata(&mut row, &entry)?;
            save(&thumbnail(root, hash), &thumb)?;
            catalog.push(row);
        }
        restored += 1;
    }
    persist(root, &catalog)?;
    Ok(json!({"restored":restored, "missing":missing}))
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{Rgb, RgbImage};
    use std::{cell::Cell, os::unix::fs::symlink};

    struct Fixture {
        dir: PathBuf,
        root: PathBuf,
        image: RgbImage,
        png: PathBuf,
    }

    impl Fixture {
        fn new() -> Self {
            let dir = std::env::temp_dir().join(format!(
                "gallery-{}-{}",
                std::process::id(),
                Utc::now().timestamp_nanos_opt().unwrap()
            ));
            DirBuilder::new().mode(0o700).create(&dir).unwrap();
            let root = dir.join("data");
            let image = RgbImage::from_fn(400, 280, |x, y| {
                let r = 127.0 + 90.0 * (x as f32 / 17.0 + y as f32 / 30.0).sin();
                let g = (x * y % 129) + if x > y { 108 } else { 0 };
                Rgb([r as u8, g as u8, y as u8])
            });
            let png = dir.join("pattern.png");
            image.save(&png).unwrap();
            Self {
                dir,
                root,
                image,
                png,
            }
        }

        fn import(&self) -> Value {
            let progress = Cell::new((0, 0));
            let result = import_files(&self.root, vec![self.png.clone()], |i, n| {
                progress.set((i, n))
            })
            .unwrap();
            assert_eq!(result["added"], 1, "{result}");
            assert_eq!(progress.get(), (1, 1));
            list(&self.root).unwrap().remove(0)
        }
    }

    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.dir);
        }
    }

    #[test]
    fn private_copy_persists_with_webp_thumbnail() {
        let f = Fixture::new();
        assert!(list(&f.root).unwrap().is_empty());
        let row = f.import();
        assert_eq!(row["width"], 400);
        assert_eq!(row["height"], 280);
        assert_eq!(row["orientation"], "Landscape");
        assert_eq!(row["descriptive"], true);
        assert_eq!(row["available"], true);
        let id = field(&row, "id");
        let original = media(&f.root, id, "full").unwrap();
        let thumb = media(&f.root, id, "thumb").unwrap();
        assert_eq!(
            original_bytes(&f.root, id).unwrap().1,
            fs::read(&f.png).unwrap()
        );
        assert!(original_bytes(&f.root, "../pattern.png").is_err());
        assert_eq!(fs::read(&original).unwrap(), fs::read(&f.png).unwrap());
        assert_eq!(
            image::guess_format(&fs::read(thumb).unwrap()).unwrap(),
            ImageFormat::WebP
        );
        fs::remove_file(&original).unwrap();
        assert_eq!(list(&f.root).unwrap()[0]["available"], false);
        let repaired = import_files(&f.root, vec![f.png.clone()], |_, _| {}).unwrap();
        assert_eq!(repaired["duplicates"], 1);
        assert_eq!(list(&f.root).unwrap(), vec![row]);
    }

    #[test]
    fn blocks_exact_mirror_resize_and_crop_but_keeps_different_images() {
        let f = Fixture::new();
        let resized = f.dir.join("smaller.jpg");
        let crop = f.dir.join("crop.png");
        let mirror = f.dir.join("mirror.webp");
        let other = f.dir.join("other.gif");
        image::imageops::resize(&f.image, 200, 140, image::imageops::FilterType::Triangle)
            .save(&resized)
            .unwrap();
        image::imageops::flip_horizontal(&f.image)
            .save(&mirror)
            .unwrap();
        image::imageops::crop_imm(&f.image, 40, 28, 320, 224)
            .to_image()
            .save(&crop)
            .unwrap();
        RgbImage::from_pixel(100, 100, Rgb([30, 60, 90]))
            .save(&other)
            .unwrap();
        let input = vec![f.png.clone(), f.png.clone(), resized, crop, mirror, other];
        let result = import_files(&f.root, input, |_, _| {}).unwrap();
        assert_eq!(result["errors"], json!([]));
        assert_eq!(result["added"], 2, "{result}");
        assert_eq!(result["duplicates"], 1);
        assert_eq!(result["near"].as_array().unwrap().len(), 3);
    }

    #[test]
    fn metadata_restores_without_trusting_paths_or_review_status() {
        let f = Fixture::new();
        let row = f.import();
        let mut backup: Value =
            serde_json::from_slice(&fs::read(f.root.join("library.json")).unwrap()).unwrap();
        let id = field(&row, "id").to_owned();
        let edited = update(&f.root, id.clone(), json!({"tags":["one","one","two"], "artist":"Test",
            "source":"https://example.com/post", "id":"changed", "file":"../anything", "curated":true})).unwrap();
        assert_eq!(edited["tags"], json!(["one", "two"]));
        assert_eq!(edited["artist"], "Test");
        assert_eq!(edited["id"], id);
        assert_eq!(edited["curated"], false);
        assert!(update(&f.root, id.clone(), json!({"profile":"file:///tmp/path"})).is_err());
        assert!(media(&f.root, "../escape", "thumb").is_none());
        assert!(media(&f.root, &id, "unsafe").is_none());
        restore(&f.root, backup.clone()).unwrap();
        assert_eq!(list(&f.root).unwrap(), vec![row.clone()]);
        backup["items"][0]["file"] = json!("../../arbitrary.png");
        assert!(restore(&f.root, backup).is_err());
        assert_eq!(list(&f.root).unwrap(), vec![row]);
        let full = media(&f.root, &id, "full").unwrap();
        fs::remove_file(&full).unwrap();
        symlink(&f.png, &full).unwrap();
        assert!(media(&f.root, &id, "full").is_none());
    }

    #[test]
    fn broken_and_relative_inputs_do_not_prevent_other_imports() {
        let f = Fixture::new();
        let bad = f.dir.join("bad.png");
        fs::write(&bad, &fs::read(&f.png).unwrap()[..90]).unwrap();
        let result = import_files(
            &f.root,
            vec![bad, "relative.png".into(), f.png.clone()],
            |_, _| {},
        )
        .unwrap();
        assert_eq!(result["errors"].as_array().unwrap().len(), 2);
        assert_eq!(result["added"], 1);
        assert_eq!(list(&f.root).unwrap().len(), 1);
    }
}
