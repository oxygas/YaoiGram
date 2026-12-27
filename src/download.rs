use crate::{choose, error, library, read, Gallery};
use image::ImageFormat;
use serde_json::{json, Value};
use std::{
    fs::OpenOptions,
    io::{ErrorKind, Write},
    os::unix::fs::OpenOptionsExt,
    path::{Path, PathBuf},
    sync::Arc,
};
use tauri::Manager;

pub fn default_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .download_dir()
        .or_else(|_| app.path().home_dir())
        .map_err(error)
}

fn directory(root: &Path, path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() || !path.is_dir() {
        return Err("Choose an available download folder in Settings.".into());
    }
    let dest = path.canonicalize().map_err(error)?;
    if dest.starts_with(root.canonicalize().map_err(error)?) {
        return Err("Choose a folder outside the gallery data folder.".into());
    }
    Ok(dest)
}

pub fn pick(root: &Path, start: &Path) -> Result<Option<PathBuf>, String> {
    let Some(path) = choose(&[
        "--getexistingdirectory",
        start.to_str().ok_or("Invalid folder name.")?,
    ])?
    else {
        return Ok(None);
    };
    directory(root, Path::new(&path)).map(Some)
}

fn file_stem(record: &Value) -> String {
    let name = ["artist", "title"]
        .iter()
        .filter_map(|&key| record[key].as_str())
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .collect::<Vec<_>>()
        .join(" - ");
    let mut safe = String::new();
    for c in name.chars() {
        if safe.len() >= 190 {
            break;
        }
        safe.push(if c.is_alphanumeric() || " -_()".contains(c) {
            c
        } else {
            '_'
        });
    }
    if safe.trim().is_empty() {
        "YaoiGram".into()
    } else {
        safe
    }
}

fn write_copy(dir: &Path, row: &Value, data: &[u8]) -> Result<PathBuf, String> {
    let ext = match image::guess_format(data) {
        Ok(ImageFormat::Jpeg) => "jpg",
        Ok(ImageFormat::Png) => "png",
        Ok(ImageFormat::WebP) => "webp",
        Ok(ImageFormat::Gif) => "gif",
        _ => return Err("The source did not return a supported image.".into()),
    };
    let stem = file_stem(row);
    for i in 0..1000 {
        let suffix = if i == 0 {
            String::new()
        } else {
            format!(" ({i})")
        };
        let path = dir.join(format!("{stem}{suffix}.{ext}"));
        let mut file = match OpenOptions::new()
            .create_new(true)
            .write(true)
            .mode(0o600)
            .open(&path)
        {
            Ok(file) => file,
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(format!("Cannot write to the download folder. {e}")),
        };
        if let Err(e) = file.write_all(data).and_then(|_| file.sync_all()) {
            let _ = std::fs::remove_file(path);
            return Err(error(e));
        }
        return Ok(path);
    }
    Err("Too many copies in this folder. Select another folder.".into())
}

pub async fn run(app: tauri::AppHandle, db: Arc<Gallery>, request: Value) -> Result<Value, String> {
    let id = request["id"]
        .as_str()
        .ok_or("Select a picture.")?
        .to_owned();
    let online = id.starts_with("remote-");
    let root = db.root.clone();
    let dest = tauri::async_runtime::spawn_blocking(move || {
        let prefs = read(&root.join("preferences.json"))?;
        if online && (prefs["offline"] == true || request["permission"] != true) {
            return Err(
                "Online downloads require a connection and permission from the artist.".into(),
            );
        }
        let dir = match prefs["downloadDir"].as_str().filter(|s| !s.is_empty()) {
            Some(path) => PathBuf::from(path),
            None => default_dir(&app)?,
        };
        if prefs["askDownload"] == true {
            pick(&root, &dir)
        } else {
            directory(&root, &dir).map(Some)
        }
    })
    .await
    .map_err(error)??;
    let Some(dest) = dest else {
        return Ok(Value::Null);
    };
    let remote = if online {
        Some(db.online.download(&id).await?)
    } else {
        None
    };
    tauri::async_runtime::spawn_blocking(move || {
        let (row, data) = match remote {
            Some(pair) => pair,
            None => library::original_bytes(&db.root, &id)?,
        };
        let folder = directory(&db.root, &dest)?;
        let path = write_copy(&folder, &row, &data)?;
        Ok(json!(path))
    })
    .await
    .map_err(error)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{
        fs,
        os::unix::fs::{symlink, PermissionsExt},
    };
    #[test]
    fn copies_are_private_and_never_follow_or_overwrite_files() {
        let test_dir = std::env::temp_dir().join(format!(
            "yaoigram-download-{}-{}",
            std::process::id(),
            chrono::Utc::now().timestamp_nanos_opt().unwrap()
        ));
        fs::create_dir(&test_dir).unwrap();
        let root = test_dir.join("data");
        fs::create_dir(&root).unwrap();
        symlink(&root, test_dir.join("alias")).unwrap();
        assert!(directory(&root, &test_dir.join("alias")).is_err());
        assert!(directory(&root, Path::new("../bad")).is_err());
        let row = json!({"artist":"Painter","title":"../Picture"});
        let bytes = include_bytes!("../assets/icon.png");
        let a = write_copy(&test_dir, &row, bytes).unwrap();
        let b = write_copy(&test_dir, &row, bytes).unwrap();
        assert_eq!(a.parent(), Some(test_dir.as_path()));
        assert_ne!(a, b);
        assert_eq!(b.extension().unwrap(), "png");
        assert_eq!(fs::read(a).unwrap(), bytes);
        assert_eq!(
            fs::metadata(&b).unwrap().permissions().mode() & 0o777,
            0o600
        );
        assert!(write_copy(&test_dir, &row, b"<html>").is_err());
        fs::remove_dir_all(test_dir).unwrap();
    }
}
