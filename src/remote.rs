use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    path::Path,
    time::{Duration, Instant},
};
use tokio::sync::{Mutex, Semaphore};

type PostBatch = Mutex<Option<(Instant, HashMap<String, Value>)>>;
pub struct Online {
    pub warning: Option<String>,
    client: reqwest::Client,
    records: Vec<Value>,
    batches: Vec<PostBatch>,
    slots: Semaphore,
}

fn link(v: &Value, name: &str) -> String {
    v[name].as_str().unwrap_or_default().to_string()
}

impl Online {
    pub fn load(root: &Path) -> Result<Self, String> {
        let file = root.join("remote.json");
        let mut warning = None;
        let mut records: Vec<Value> = if file.exists() {
            std::fs::read(&file)
                .ok()
                .and_then(|bytes| serde_json::from_slice::<Vec<Value>>(&bytes).ok())
                .filter(|rows| {
                    rows.iter().all(|row| {
                        row["uri"]
                            .as_str()
                            .is_some_and(|s| s.starts_with("at://did:"))
                            && row["title"].is_string()
                            && row["tags"].is_array()
                    })
                })
                .unwrap_or_else(|| {
                    warning = Some(
                        "The online catalog could not be read. Local artwork is still available."
                            .into(),
                    );
                    vec![]
                })
        } else {
            vec![]
        };
        for x in &mut records {
            let idx = x["imageIndex"].as_u64().unwrap_or(0);
            x["id"] = json!(format!(
                "remote-{:x}",
                Sha256::digest(format!("{}/{}", link(x, "uri"), idx))
            ));
            x["remote"] = json!(true);
            x["curated"] = json!(true);
            x["available"] = json!(true);
            x["platform"] = json!("Bluesky");
            x["format"] = json!("webp");
            let w = x["width"].as_u64().unwrap_or(1);
            let h = x["height"].as_u64().unwrap_or(1);
            x["orientation"] = json!(if w > h {
                "Landscape"
            } else if w < h {
                "Portrait"
            } else {
                "Square"
            });
            if x["added"].is_null() {
                x["added"] = Value::Null
            }
        }
        let client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(14))
            .build()
            .map_err(|e| e.to_string())?;
        let batches = records.chunks(20).map(|_| Mutex::new(None)).collect();
        Ok(Self {
            warning,
            client,
            records,
            batches,
            slots: Semaphore::new(6),
        })
    }
    pub fn list(&self) -> Vec<Value> {
        self.records.clone()
    }
    pub async fn refresh(&self) {
        for batch in &self.batches {
            *batch.lock().await = None;
        }
    }
    async fn post(&self, n: usize) -> Option<Value> {
        let b = n / 20;
        let mut batch = self.batches[b].lock().await;
        if batch.as_ref().is_none_or(|(t, posts)| {
            t.elapsed().as_secs() > if posts.is_empty() { 20 } else { 300 }
        }) {
            let query: Vec<_> = self
                .records
                .iter()
                .skip(20 * b)
                .take(20)
                .map(|x| ("uris", link(x, "uri")))
                .collect();
            // A failed batch should not cause every queued thumbnail to retry it.
            *batch = Some((Instant::now(), HashMap::new()));
            let reply = self
                .client
                .get("https://api.bsky.app/xrpc/app.bsky.feed.getPosts")
                .query(&query)
                .send()
                .await
                .ok()?
                .error_for_status()
                .ok()?
                .json::<Value>()
                .await
                .ok()?;
            *batch = Some((
                Instant::now(),
                reply["posts"]
                    .as_array()?
                    .iter()
                    .map(|v| (link(v, "uri"), v.clone()))
                    .collect(),
            ));
        }
        batch
            .as_ref()?
            .1
            .get(&link(&self.records[n], "uri"))
            .cloned()
    }
    pub async fn download(&self, id: &str) -> Result<(Value, Vec<u8>), String> {
        let n = self
            .records
            .iter()
            .position(|v| v["id"] == id)
            .ok_or("Unknown post.")?;
        *self.batches[n / 20].lock().await = None;
        let bytes = self
            .image(id, "full")
            .await
            .ok_or("The full image is unavailable. Check the original post or your connection.")?;
        let record = &self.records[n];
        if record["sha256"] != hex::encode(Sha256::digest(&bytes)) {
            return Err(
                "The image differs from the reviewed copy. Check the original post.".into(),
            );
        }
        Ok((record.clone(), bytes))
    }

    pub async fn image(&self, id: &str, kind: &str) -> Option<Vec<u8>> {
        let _permit = self.slots.acquire().await.ok()?;
        let n = self.records.iter().position(|v| v["id"] == id)?;
        let entry = &self.records[n];
        let post = self.post(n).await?;
        let did = entry["uri"]
            .as_str()?
            .strip_prefix("at://")?
            .split('/')
            .next()?;
        if post["author"]["did"] != did
            || ["/labels", "/author/labels", "/record/labels/values"]
                .iter()
                .any(|key| {
                    post.pointer(key)
                        .and_then(Value::as_array)
                        .is_some_and(|v| !v.is_empty())
                })
        {
            return None;
        }
        let idx = entry["imageIndex"].as_u64().unwrap_or(0) as usize;
        let image = &post["embed"]["images"][idx];
        let key = if kind == "thumb" { "thumb" } else { "fullsize" };
        let url = image[key].as_str()?;
        if !url.starts_with("https://cdn.bsky.app/img/")
            || !url.contains(&format!("/plain/{did}/"))
            || entry[key] != url
            || entry["fullsize"] != image["fullsize"]
        {
            return None;
        }
        let mut response = self
            .client
            .get(url)
            .header("Accept", "image/webp, image/jpeg, image/png")
            .send()
            .await
            .ok()?
            .error_for_status()
            .ok()?;
        let mut data = Vec::new();
        while let Some(bytes) = response.chunk().await.ok()? {
            if data.len() + bytes.len() > 12 * 1024 * 1024 {
                return None;
            }
            data.extend_from_slice(&bytes);
        }
        Some(data)
    }
}
