//! Exercise the desktop learner with JSON fixtures, without starting a webview.
#[path = "../src/recommend.rs"]
mod recommend;
use serde_json::{json, Value};
use std::time::Instant;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let fixture: Value = serde_json::from_reader(std::io::stdin().lock())?;
    let rows = fixture["items"].as_array().ok_or("Missing items")?;
    let fit = || recommend::train(rows, &fixture["feedback"]);
    let predictions = fit();
    let mut samples = Vec::new();
    for _ in 0..fixture["runs"].as_u64().unwrap_or(1).clamp(1, 1000) {
        let start = Instant::now();
        std::hint::black_box(fit());
        samples.push(start.elapsed().as_secs_f64() * 1000.);
    }
    samples.sort_by(f64::total_cmp);
    let result = json!({"predictions":predictions,"trainMedianMs":samples[samples.len()/2],"trainP95Ms":samples[samples.len()*95/100]});
    serde_json::to_writer(std::io::stdout().lock(), &result)?;
    Ok(())
}
