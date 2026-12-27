//! Local profile matching and exact cosine search over the thumbnail index.
use crate::recommend;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, HashSet},
    fs,
    path::Path,
};

type Axes = [f64; 6];

#[derive(Default, Deserialize)]
struct Image {
    vector: Vec<f32>,
}
#[derive(Default, Deserialize)]
struct Vision {
    version: usize,
    model: String,
    items: HashMap<String, Image>,
    #[serde(default)]
    concepts: HashMap<String, Vec<f32>>,
}
#[derive(Default)]
struct Evidence {
    axes: Axes,
    penalty: f64,
    vector: Vec<f32>,
    term: String,
}

#[derive(Default)]
pub struct Index {
    items: Vec<Value>,
    evidence: HashMap<String, Evidence>,
    profile: Value,
    model: String,
}

#[derive(Serialize, Default)]
pub struct Prediction {
    #[serde(flatten)]
    learned: recommend::Estimate,
    taste: f64,
    similarity: f64,
    neighbor: String,
    axis: Option<usize>,
    matches: Vec<usize>,
    term: String,
    visual: bool,
    reduced: bool,
}
#[derive(Serialize)]
pub struct Ranking {
    predictions: HashMap<String, Prediction>,
    weights: Axes,
    model: String,
    indexed: usize,
    signals: usize,
}

fn unit(xs: &mut Vec<f32>) {
    let norm = xs.iter().map(|x| x * x).sum::<f32>().sqrt();
    if norm.is_finite() && norm > 1e-6 {
        for x in xs {
            *x /= norm;
        }
    } else {
        xs.clear();
    }
}
fn dot(a: &[f32], b: &[f32]) -> f64 {
    f64::from(a.iter().zip(b).map(|(x, y)| x * y).sum::<f32>()).clamp(-1., 1.)
}
fn axes(input: &Value) -> Option<Axes> {
    let values = input.as_array()?;
    if values.len() != 6 {
        return None;
    }
    let mut result = [0.; 6];
    for (i, x) in values.iter().enumerate() {
        result[i] = x.as_f64()?.clamp(0., 100.);
    }
    Some(result)
}
fn percentages(mut weights: Axes) -> Axes {
    let total = weights.iter().sum::<f64>();
    if total <= 0. {
        return [100. / 6.; 6];
    }
    for v in &mut weights {
        *v *= 100. / total;
    }
    weights
}

fn normalize(s: &str) -> String {
    s.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}
fn text_evidence(item: &Value, terms: &[(String, Axes)], avoid: &[String]) -> Evidence {
    let mut out = Evidence::default();
    let mut words = String::new();
    for s in ["mood", "title", "fandom", "characters"]
        .iter()
        .filter_map(|k| item[k].as_str())
        .chain(
            item["tags"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str),
        )
    {
        words.push(' ');
        words.push_str(&normalize(s));
        words.push(' ');
    }
    let mut strongest = 0.;
    for (term, weights) in terms {
        if !words.contains(term) {
            continue;
        }
        for (v, &w) in out.axes.iter_mut().zip(weights) {
            *v = (*v).max(w.min(1.));
            if w > strongest {
                strongest = w;
                out.term = term.trim().to_owned();
            }
        }
    }
    if avoid.iter().any(|s| words.contains(s)) {
        out.penalty = 0.85;
    }
    let long = item["width"]
        .as_u64()
        .unwrap_or_default()
        .max(item["height"].as_u64().unwrap_or_default());
    if long > 0 {
        out.axes[1] = 0.6 * out.axes[1] + 0.4 * ((long as f64 - 900.) / 900.).clamp(-1., 1.);
        if long < 700 {
            out.penalty += 0.35;
        }
    }
    out
}

impl Index {
    pub fn load(root: &Path, items: &[Value]) -> Self {
        let profile = fs::read(root.join("taste.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        let vision: Vision = fs::read(root.join("vision.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default();
        Self::new(items, profile, vision)
    }
    pub fn profile(&self) -> &Value {
        &self.profile
    }
    fn new(items: &[Value], profile: Value, mut vision: Vision) -> Self {
        let mut terms = Vec::new();
        let mut avoid = Vec::new();
        let pattern = |term: &str| {
            let s = normalize(term);
            if s.is_ascii() {
                format!(" {s} ")
            } else {
                s
            }
        };
        for concept in profile["concepts"].as_array().into_iter().flatten() {
            let Some(weights) = axes(&concept["weights"]) else {
                continue;
            };
            for word in concept["terms"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(Value::as_str)
            {
                let term = pattern(word);
                if !term.trim().is_empty() {
                    terms.push((term, weights));
                }
            }
        }
        for word in profile["negative"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            let term = pattern(word);
            if !term.trim().is_empty() {
                avoid.push(term);
            }
        }
        let mut evidence = HashMap::new();
        for item in items {
            let Some(id) = item["id"].as_str() else {
                continue;
            };
            let mut ev = text_evidence(item, &terms, &avoid);
            if vision.version == 1 {
                if let Some(image) = vision.items.remove(id) {
                    ev.vector = image.vector;
                    unit(&mut ev.vector);
                }
            }
            evidence.insert(id.to_owned(), ev);
        }
        // Center each prompt on this catalog. Raw cosines are not class probabilities.
        for i in 0..10 {
            let key = if i < 6 {
                format!("axis{i}")
            } else {
                format!("avoid{}", i - 6)
            };
            let Some(prompt) = vision.concepts.get_mut(&key) else {
                continue;
            };
            unit(prompt);
            if prompt.is_empty() {
                continue;
            }
            let samples: Vec<_> = items
                .iter()
                .filter_map(|item| {
                    let id = item["id"].as_str()?;
                    let vec = &evidence.get(id)?.vector;
                    (vec.len() == prompt.len()).then(|| (id, dot(vec, prompt)))
                })
                .collect();
            if samples.len() < 4 {
                continue;
            }
            let n = samples.len() as f64;
            let avg = samples.iter().map(|(_, v)| v).sum::<f64>() / n;
            let sd = (samples.iter().map(|(_, v)| (v - avg).powi(2)).sum::<f64>() / n)
                .sqrt()
                .max(0.005);
            for (id, score) in samples {
                let z = (score - avg) / sd;
                let Some(ev) = evidence.get_mut(id) else {
                    continue;
                };
                if i < 6 {
                    ev.axes[i] = 0.42 * ev.axes[i] + 0.58 * (z / 1.5).tanh();
                } else {
                    ev.penalty += ((z - 1.25) * 0.21).clamp(0., 0.5);
                }
            }
        }
        Self {
            items: items.to_vec(),
            evidence,
            profile,
            model: vision.model,
        }
    }

    fn adaptive(&self, feedback: &Value, signals: &HashMap<String, f64>) -> Axes {
        let base = axes(&feedback["weights"])
            .or_else(|| axes(&self.profile["weights"]))
            .unwrap_or([1.; 6]);
        let mut sums = [0.; 6];
        let mut support = [0.; 6];
        for (id, strength) in signals {
            let Some(row) = self.evidence.get(id) else {
                continue;
            };
            for (i, x) in row.axes.iter().enumerate() {
                sums[i] += x * strength;
                support[i] += x.abs() * strength.abs();
            }
        }
        // Shrink small samples towards the user's baseline. A zero stays disabled.
        percentages(std::array::from_fn(|i| {
            base[i] * (1. + 0.75 * sums[i] / (support[i] + 3.))
        }))
    }
    pub fn rank(&self, feedback: &Value) -> Ranking {
        let signals = recommend::signals(feedback);
        let weights = self.adaptive(feedback, &signals);
        let mut labels = recommend::train(&self.items, feedback);
        let hidden: HashSet<_> = feedback["hidden"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
            .collect();
        let mut predictions = HashMap::new();
        let mut anchors = Vec::new();
        let mut indexed = 0;
        for item in &self.items {
            let Some(id) = item["id"].as_str() else {
                continue;
            };
            if hidden.contains(id) {
                continue;
            }
            let Some(e) = self.evidence.get(id) else {
                continue;
            };
            let mut pred = Prediction {
                learned: labels.remove(id).unwrap_or_default(),
                visual: !e.vector.is_empty(),
                term: e.term.clone(),
                reduced: e.penalty > 0.,
                ..Prediction::default()
            };
            let mut best = 0.;
            for (i, &w) in weights.iter().enumerate() {
                if e.axes[i] > 0.20 {
                    pred.matches.push(i);
                }
                let contribution = e.axes[i] * w / 100.;
                pred.taste += contribution;
                if contribution > best {
                    best = contribution;
                    pred.axis = Some(i);
                }
            }
            pred.taste = (pred.taste - e.penalty).clamp(-1., 1.);
            if pred.visual {
                indexed += 1;
                if let Some(&strength) = signals.get(id).filter(|v| v.abs() >= 0.5) {
                    anchors.push((id, strength));
                }
            }
            predictions.insert(id.to_owned(), pred);
        }
        let has_positive = anchors.iter().any(|(_, v)| *v > 0.);
        if !has_positive {
            let mut candidates: Vec<_> = predictions
                .iter()
                .filter(|(id, p)| p.visual && p.taste > 0. && !signals.contains_key(*id))
                .collect();
            candidates.sort_by(|a, b| b.1.taste.total_cmp(&a.1.taste).then(a.0.cmp(b.0)));
            for (id, _) in candidates.into_iter().take(3) {
                if let Some((key, _)) = self.evidence.get_key_value(id) {
                    anchors.push((key.as_str(), 0.5));
                }
            }
        }
        // Bound feedback-time work independently of the age of the library.
        anchors.sort_by(|a, b| b.1.abs().total_cmp(&a.1.abs()).then(a.0.cmp(b.0)));
        let mut pos = 0;
        let mut neg = 0;
        anchors.retain(|(_, v)| {
            if *v > 0. {
                pos += 1;
                pos <= 40
            } else {
                neg += 1;
                neg <= 24
            }
        });
        for (id, p) in &mut predictions {
            if !p.visual {
                continue;
            }
            let vector = &self.evidence[id].vector;
            let mut negative = 0_f64;
            for &(other, v) in &anchors {
                let sample = &self.evidence[other].vector;
                if id == other || sample.len() != vector.len() {
                    continue;
                }
                // Keep weak background similarity out of the discovery slots.
                let score = ((dot(vector, sample) - 0.55) / 0.45).clamp(0., 1.)
                    * (0.76 + 0.15 * v.abs().min(1.6));
                if v < 0. {
                    negative = negative.max(score);
                } else if score > p.similarity {
                    p.similarity = score;
                    p.neighbor = other.to_owned();
                }
            }
            if has_positive || negative > 0. {
                let attraction = (p.similarity - 0.24).max(0.);
                let repulsion = (negative - 0.24).max(0.);
                p.taste = (p.taste + 1.25 * (attraction - repulsion)).clamp(-1., 1.);
                p.similarity = (p.similarity - repulsion).max(0.);
            }
        }
        Ranking {
            predictions,
            weights,
            model: self.model.clone(),
            indexed,
            signals: signals.len(),
        }
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn identical_metadata_distinct_visual_feedback_and_undo() {
        let items: Vec<_> = ["a", "b", "c"]
            .iter()
            .map(|id| json!({"id":id,"tags":["same"]}))
            .collect();
        let vision = serde_json::from_value(json!({
            "version":1,"model":"unit-test","items":{
                "a":{"vector":[1.,0.]},
                "b":{"vector":[0.95,0.05]},
                "c":{"vector":[0.,1.]}
            }
        }))
        .unwrap();
        let index = Index::new(&items, Value::Null, vision);
        let like = index.rank(&json!({"favorites":["a"]}));
        let less = index.rank(&json!({"hints":{"a":-1}}));
        let clear = index.rank(&json!({}));
        assert!(like.predictions["b"].taste > like.predictions["c"].taste);
        assert!(less.predictions["b"].taste < less.predictions["c"].taste);
        assert!(like.predictions["b"].similarity > 0.75);
        assert_eq!(clear.predictions["b"].taste, 0.);
        assert_eq!(clear.predictions["b"].similarity, 0.);
        assert_eq!(
            index.rank(&json!({"hidden":["a"],"saved":["a"]})).signals,
            0
        );
    }
    #[test]
    fn feedback_adapts_enabled_axes_and_avoided_terms_lower_matches() {
        let profile = json!({"weights":[50,50,0,0,0,0],"concepts":[
          {"terms":["water"],"weights":[1,0,1,0,0,0]},
          {"terms":["hill"],"weights":[0,1,0,0,0,0]}],"negative":["stone"]});
        let items = vec![
            json!({"id":"a","tags":["water"]}),
            json!({"id":"b","tags":["hill"]}),
            json!({"id":"c","tags":["water","stone"]}),
        ];
        let index = Index::new(&items, profile, Vision::default());
        let up = index.rank(&json!({"votes":{"a":1,"b":-1}}));
        let down = index.rank(&json!({"votes":{"a":-1,"b":1}}));
        assert!(up.weights[0] > 50. && down.weights[0] < 50.);
        assert_eq!(up.weights[2], 0.);
        assert!(up.predictions["a"].taste > up.predictions["c"].taste);
        let custom = index.rank(&json!({"weights":[0,10,0,0,0,0]}));
        assert_eq!(custom.weights[1], 100.);
        assert_eq!(custom.predictions["b"].matches, vec![1]);
        assert!(custom.predictions["a"].taste < custom.predictions["b"].taste);
    }
}
