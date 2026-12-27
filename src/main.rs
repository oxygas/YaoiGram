mod download;
mod interests;
mod library;
mod preferences;
mod recommend;
mod remote;
use serde_json::{json, Value};
use std::{
    env, fs,
    io::Write,
    os::unix::fs::{OpenOptionsExt, PermissionsExt},
    path::{Path, PathBuf},
    process::Command,
    sync::{Arc, Mutex},
};
use tauri::{Emitter, Manager};

struct Gallery {
    root: PathBuf,
    online: remote::Online,
    writing: Mutex<()>,
    index: Mutex<Option<interests::Index>>,
}

fn error(e: impl ToString) -> String {
    e.to_string()
}
fn read(file: &Path) -> Result<Value, String> {
    if !file.exists() {
        return Ok(Value::Null);
    }
    serde_json::from_slice(&fs::read(file).map_err(error)?).map_err(error)
}
fn write(file: &Path, value: &Value) -> Result<(), String> {
    let tmp = file.with_file_name(format!(".yaoigram-{}.tmp", std::process::id()));
    let mut f = fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .mode(0o600)
        .open(&tmp)
        .map_err(error)?;
    let result = (|| {
        f.write_all(&serde_json::to_vec(value)?)?;
        f.sync_all()?;
        fs::rename(&tmp, file)
    })();
    if result.is_err() {
        let _ = fs::remove_file(tmp);
    }
    result.map_err(error)
}
fn choose(args: &[&str]) -> Result<Option<String>, String> {
    let result = Command::new("kdialog")
        .args(["--title", "YaoiGram"])
        .args(args)
        .output()
        .map_err(error)?;
    if !result.status.success() {
        if result.stderr.starts_with(b"kdialog:") {
            return Err(String::from_utf8_lossy(&result.stderr).into_owned());
        }
        return Ok(None);
    }
    Ok(Some(
        String::from_utf8(result.stdout)
            .map_err(error)?
            .trim_end()
            .to_string(),
    ))
}
fn link(dest: &str) -> Result<Value, String> {
    let url = url::Url::parse(dest).map_err(error)?;
    if !matches!(url.scheme(), "https" | "http")
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return Err("Choose a public web address.".into());
    }
    Command::new("xdg-open")
        .arg(url.as_str())
        .spawn()
        .map_err(error)?;
    Ok(Value::Null)
}
fn refresh_imports(root: &Path) -> bool {
    let Some(helper) = env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(|p| p.join("vision/tools/vision.cjs")))
    else {
        return false;
    };
    if !helper.is_file() {
        return false;
    }
    Command::new("flock")
        .args(["-w", "10"])
        .arg(root.join(".vision.lock"))
        .args(["timeout", "180", "node"])
        .arg(helper)
        .output()
        .is_ok_and(|result| result.status.success())
}

fn command(app: &tauri::AppHandle, db: &Gallery, action: &str, v: Value) -> Result<Value, String> {
    let root = &db.root;
    let state = root.join("preferences.json");
    let catalog = root.join("library.json");
    match action {
        "learn" => {
            let mut cache = db.index.lock().map_err(error)?;
            if cache.is_none() {
                let mut entries = library::list(root)?;
                entries.extend(db.online.list());
                *cache = Some(interests::Index::load(root, &entries));
            }
            serde_json::to_value(cache.as_ref().ok_or("Index unavailable")?.rank(&v)).map_err(error)
        }
        "pickDownloadDir" => {
            let default = download::default_dir(app)?;
            let start = v
                .as_str()
                .map(Path::new)
                .filter(|p| p.is_absolute() && p.is_dir())
                .unwrap_or(&default);
            Ok(json!(download::pick(root, start)?))
        }
        "load" | "refresh" => {
            let mut entries = library::list(root)?;
            entries.extend(db.online.list());
            let index = interests::Index::load(root, &entries);
            let profile = index.profile().clone();
            *db.index.lock().map_err(error)? = Some(index);
            Ok(
                json!({"items":entries,"profile":profile,"defaultDownloadDir":download::default_dir(app).ok(),"prefs":read(&state)?,"warning":db.online.warning,"references":root.join("Pinterest").is_dir()}),
            )
        }
        "url" => link(v.as_str().unwrap_or_default()),
        "folder" | "references" => {
            let dir = if action == "folder" {
                root.clone()
            } else {
                root.join("Pinterest")
            };
            if dir.is_dir() {
                Command::new("xdg-open").arg(dir).spawn().map_err(error)?;
            }
            Ok(Value::Null)
        }
        "save" => {
            let _guard = db.writing.lock().map_err(error)?;
            if !preferences::valid(&v) {
                return Err("Invalid preferences".into());
            }
            write(&state, &v)?;
            Ok(Value::Null)
        }
        "files" => {
            let Some(files) = choose(&[
                "--getopenfilename",
                &env::var("HOME").unwrap_or_default(),
                "Images (*.png *.jpeg *.jpg *.webp *.gif *.PNG *.JPG *.JPEG *.WEBP *.GIF)",
                "--multiple",
                "--separate-output",
            ])?
            else {
                return Ok(Value::Null);
            };
            let _guard = db.writing.lock().map_err(error)?;
            let mut result =
                library::import_files(root, files.lines().map(PathBuf::from).collect(), |i, n| {
                    let _ = app.emit("indexing", (i, n));
                })?;
            drop(_guard);
            if result["added"].as_u64().unwrap_or_default() > 0 {
                result["indexed"] = json!(refresh_imports(root));
            }
            Ok(result)
        }
        "update" => {
            let _guard = db.writing.lock().map_err(error)?;
            *db.index.lock().map_err(error)? = None;
            library::update(
                root,
                v["id"].as_str().unwrap_or_default().into(),
                v["patch"].clone(),
            )
        }
        "backup" => {
            let Some(file) =
                choose(&["--getsavefilename", "YaoiGram-backup.json", "JSON (*.json)"])?
            else {
                return Ok(Value::Null);
            };
            let _guard = db.writing.lock().map_err(error)?;
            let data = json!({"yaoigram":1,"prefs":read(&state)?,"catalog":read(&catalog)?,"remote":db.online.list()});
            let path = PathBuf::from(&file);
            if path.starts_with(root) || path.extension().and_then(|x| x.to_str()) != Some("json") {
                return Err("Use a .json file outside the gallery folder.".into());
            }
            write(&path, &data)?;
            Ok(json!(file))
        }
        "restore" => {
            let Some(file) = choose(&["--getopenfilename", ".", "JSON (*.json)"])? else {
                return Ok(Value::Null);
            };
            let _guard = db.writing.lock().map_err(error)?;
            let backup = read(Path::new(&file))?;
            if backup["yaoigram"] != 1 || !preferences::valid(&backup["prefs"]) {
                return Err("Select a YaoiGram backup.".into());
            }
            let previous = root.join("before-restore.json");
            write(
                &previous,
                &json!({"yaoigram":1,"prefs":read(&state)?,"catalog":read(&catalog)?}),
            )?;
            let result = if backup["catalog"].is_null() {
                json!({"restored":0})
            } else {
                library::restore(root, backup["catalog"].clone())?
            };
            // A backup cannot redirect future file writes to another computer's folder.
            let mut restored = backup["prefs"].clone();
            restored["downloadDir"] =
                json!(read(&state)?["downloadDir"].as_str().unwrap_or_default());
            write(&state, &restored)?;
            Ok(result)
        }
        _ => Err("Unknown command".into()),
    }
}

#[tauri::command]
async fn desktop(
    app: tauri::AppHandle,
    window: tauri::WebviewWindow,
    action: String,
    value: Value,
) -> Result<Value, String> {
    let db = app.state::<Arc<Gallery>>().inner().clone();
    if action == "fullscreen" {
        let on = !window.is_fullscreen().map_err(error)?;
        window.set_fullscreen(on).map_err(error)?;
        return Ok(json!(on));
    }
    if action == "download" {
        return download::run(app, db, value).await;
    }
    if action == "refresh" {
        db.online.refresh().await
    }
    tauri::async_runtime::spawn_blocking(move || command(&app, &db, &action, value))
        .await
        .map_err(error)?
}

async fn media(db: Arc<Gallery>, path: String) -> Option<Vec<u8>> {
    let (kind, id) = path.trim_start_matches('/').split_once('/')?;
    if !matches!(kind, "thumb" | "full")
        || id.is_empty()
        || !id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return None;
    }
    if id.starts_with("remote-") {
        return db.online.image(id, kind).await;
    }
    let kind = kind.to_owned();
    let id = id.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        fs::read(library::media(&db.root, &id, &kind)?).ok()
    })
    .await
    .ok()?
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let root = env::var_os("XDG_DATA_HOME")
        .map(PathBuf::from)
        .or_else(|| env::var_os("HOME").map(|h| PathBuf::from(h).join(".local/share")))
        .ok_or("No data directory available")?
        .join("yaoigram");
    fs::create_dir_all(&root)?;
    let _ = fs::set_permissions(&root, fs::Permissions::from_mode(0o700));
    let online = remote::Online::load(&root)?;
    let db = Arc::new(Gallery {
        root,
        online,
        writing: Mutex::new(()),
        index: Mutex::new(None),
    });
    let art = db.clone();
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .manage(db)
        .register_asynchronous_uri_scheme_protocol("art", move |_, request, responder| {
            let db = art.clone();
            tauri::async_runtime::spawn(async move {
                let path = request.uri().path().to_string();
                let remote = path.contains("/remote-");
                let data = media(db, path).await.unwrap_or_default();
                let mime = image::guess_format(&data)
                    .map(|f| f.to_mime_type())
                    .unwrap_or("application/octet-stream");
                responder.respond(
                    tauri::http::Response::builder()
                        .status(if data.is_empty() { 404 } else { 200 })
                        .header("Content-Type", mime)
                        .header("Access-Control-Allow-Origin", "*")
                        .header(
                            "Cache-Control",
                            if remote {
                                "no-store"
                            } else {
                                "private, max-age=3600"
                            },
                        )
                        .body(data)
                        .unwrap_or_default(),
                );
            });
        })
        .setup(|app| {
            let file = app.state::<Arc<Gallery>>().root.join("desktop.png");
            if let Ok(icon) = tauri::image::Image::from_path(file) {
                if let Some(window) = app.get_webview_window("main") {
                    window.set_icon(icon)?;
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![desktop])
        .run(tauri::generate_context!())?;
    Ok(())
}
