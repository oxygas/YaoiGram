//! Compare local feedback scenarios without reading anyone's preference history.
#[path = "../src/interests.rs"]
mod interests;
#[path = "../src/recommend.rs"]
mod recommend;
use serde_json::{json, Value};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let fixture: Value = serde_json::from_reader(std::io::stdin().lock())?;
    let rows = fixture["items"].as_array().ok_or("Missing items")?;
    let root = std::env::args_os()
        .nth(1)
        .ok_or("Provide the index folder")?;
    let index = interests::Index::load(std::path::Path::new(&root), rows);
    let mut output = Vec::new();
    let _ = index.profile();
    for feedback in fixture["batches"].as_array().ok_or("Missing batches")? {
        let start = Instant::now();
        let ranking = index.rank(feedback);
        let elapsed = start.elapsed().as_secs_f64() * 1000.;
        output.push(json!({"ranking":ranking,"milliseconds":elapsed}));
    }
    serde_json::to_writer(std::io::stdout().lock(), &output)?;
    Ok(())
}
