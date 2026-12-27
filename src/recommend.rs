//! A per-library, regularized logistic model. The saved votes are the entire training set.
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Default)]
struct Feature {
    label: String,
    documents: usize,
    examples: Vec<(usize, f64)>,
    weight: f64,
    precision: f64,
}

#[derive(serde::Serialize)]
pub struct Estimate {
    score: f64,
    novelty: f64,
    reason: String,
}

type Vector = Vec<(usize, f64)>;

fn vector(row: &Value, keys: &mut HashMap<String, usize>, features: &mut Vec<Feature>) -> Vector {
    let mut result = Vec::new();
    let mut add = |field: &str, label: &str, scale: f64| {
        if label.is_empty() {
            return;
        }
        let index = *keys.entry(format!("{field}:{label}")).or_insert_with(|| {
            features.push(Feature {
                label: label.into(),
                ..Feature::default()
            });
            features.len() - 1
        });
        features[index].documents += 1;
        result.push((index, scale));
    };
    let clean = |v: &Value| v.as_str().unwrap_or_default().trim().to_lowercase();
    let mood = clean(&row["mood"]);
    let fandom = clean(&row["fandom"]);
    let characters = clean(&row["characters"]);
    let mut names: Vec<_> = characters
        .split([',', '&'])
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .collect();
    names.sort_unstable();
    add("cast", &names.join(" & "), 0.85);
    add("fandom", &fandom, 0.85);
    add("artist", &clean(&row["artist"]), 1.2);
    add("mood", &mood, 1.);
    add("orientation", &clean(&row["orientation"]), 0.34);
    if !fandom.is_empty() && !mood.is_empty() {
        add("fandom/mood", &format!("{fandom} + {mood}"), 0.9);
    }
    let mut tags: Vec<_> = row["tags"]
        .as_array()
        .into_iter()
        .flatten()
        .take(64)
        .map(clean)
        .filter(|tag| !tag.is_empty())
        .collect();
    tags.sort_unstable();
    tags.dedup();
    let scale = 1. / (tags.len().max(1) as f64).sqrt();
    for tag in tags {
        add("tag", &tag, 1.5 * scale);
        if !mood.is_empty() {
            add("tag/mood", &format!("{tag} + {mood}"), 1.2 * scale);
        }
    }
    result
}

fn fit(features: &mut [Feature], labels: &[f64]) {
    let mut logits = vec![0_f64; labels.len()];
    // One coordinate at a time, using the 1/4 upper bound on logistic curvature.
    // The unit L2 prior keeps even an all-positive first session finite.
    for f in features.iter_mut() {
        f.precision = 1. + 0.25 * f.examples.iter().map(|(_, x)| x * x).sum::<f64>();
    }
    for _ in 0..32 {
        let mut largest = 0_f64;
        for f in features.iter_mut().filter(|f| !f.examples.is_empty()) {
            let mut gradient = f.weight;
            for &(i, x) in &f.examples {
                gradient += x * (1. / (1. + (-logits[i]).exp()) - labels[i]);
            }
            let step = gradient / f.precision;
            largest = largest.max(step.abs());
            f.weight -= step;
            for &(i, x) in &f.examples {
                logits[i] -= step * x;
            }
        }
        if largest < 1e-5 {
            break;
        }
    }
}

fn predict(row: Vector, features: &[Feature]) -> Estimate {
    let (mut score, mut magnitude, mut variance) = (0., 0., 0.);
    let mut positive = (0., "");
    let mut negative = (0., "");
    for (index, x) in row {
        let f = &features[index];
        let contribution = f.weight * x;
        score += contribution;
        variance += x * x / f.precision;
        magnitude += x * x;
        if contribution > positive.0 {
            positive = (contribution, &f.label);
        } else if contribution < negative.0 {
            negative = (contribution, &f.label);
        }
    }
    Estimate {
        score,
        novelty: if magnitude > 0. {
            (variance / magnitude).sqrt()
        } else {
            0.
        },
        reason: if score.abs() < 1e-5 {
            String::new()
        } else if score > 0. {
            positive.1.to_owned()
        } else {
            negative.1.to_owned()
        },
    }
}

pub fn train(items: &[Value], feedback: &Value) -> HashMap<String, Estimate> {
    let hidden: HashSet<_> = feedback["hidden"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .collect();
    let mut keys = HashMap::new();
    let mut features = Vec::new();
    let mut vectors: Vec<_> = items
        .iter()
        .filter_map(|item| {
            let id = item["id"].as_str()?;
            if hidden.contains(id) {
                return None;
            }
            Some((id, vector(item, &mut keys, &mut features)))
        })
        .collect();
    let count = vectors.len();
    let mut labels = Vec::new();
    for (id, row) in &mut vectors {
        // Ubiquitous tags have no discriminative power.
        row.retain(|&(index, _)| features[index].documents < count);
        let target = match feedback["votes"][*id].as_i64() {
            Some(1) => 1.,
            Some(-1) => 0.,
            _ => continue,
        };
        for &(index, x) in row.iter() {
            features[index].examples.push((labels.len(), x));
        }
        labels.push(target);
    }
    if labels.is_empty() {
        return HashMap::new();
    }
    fit(&mut features, &labels);
    vectors
        .into_iter()
        .map(|(id, row)| (id.into(), predict(row, &features)))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    #[test]
    fn learns_interactions_on_unseen_artists_with_balanced_marginals() {
        let mut items = Vec::new();
        let mut votes = json!({});
        for i in 0..80 {
            let id = format!("item{i}");
            items.push(json!({"id":id,"artist":id,"mood":(["quiet","lively"][i%2]),
                "tags":[(["winter","summer"][i/2%2])]}));
            if i < 40 {
                votes[&id] = json!(if matches!(i % 4, 0 | 3) { 1 } else { -1 });
            }
        }
        let predictions = train(&items, &json!({"votes":votes}));
        for i in 40..80 {
            let p = &predictions[&format!("item{i}")];
            assert_eq!(p.score > 0., matches!(i % 4, 0 | 3));
            assert!(p.reason.contains(" + "));
        }
    }
    #[test]
    fn single_rating_reversal_removal_and_hidden_feedback() {
        let items = vec![
            json!({"id":"a","characters":"A & B","tags":["art"]}),
            json!({"id":"b","characters":"B, A","tags":["art"]}),
            json!({"id":"c","tags":["art"]}),
        ];
        for vote in [1, -1] {
            let result = train(&items, &json!({"votes":{"a":vote}}));
            assert!(result["b"].score * f64::from(vote) > 0.);
            assert_eq!(result["c"].score, 0.);
        }
        assert!(train(&items, &json!({"votes":{"a":1},"hidden":["a"]})).is_empty());
        assert!(train(
            &items,
            &json!({"saved":["a"],"recent":["a"],"votes":{"other":1}})
        )
        .is_empty());
    }
}
