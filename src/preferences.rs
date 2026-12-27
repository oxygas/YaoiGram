use serde_json::Value;

fn ids(data: &Value) -> bool {
    data.as_array().is_some_and(|items| {
        items.iter().all(|v| {
            v.as_str().is_some_and(|s| {
                !s.is_empty()
                    && s.len() <= 100
                    && s.bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
            })
        })
    })
}

pub fn valid(p: &Value) -> bool {
    let Some(obj) = p.as_object() else {
        return false;
    };
    let lists = ["saved", "hidden", "recent"].iter().all(|k| ids(&p[*k]));
    let albums = p["collections"].as_array().is_some_and(|array| {
        array.iter().all(|v| {
            let safe_id = v["id"]
                .as_str()
                .and_then(|s| s.strip_prefix("album-"))
                .is_some_and(|id| {
                    !id.is_empty()
                        && id.len() <= 64
                        && id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
                });
            safe_id
                && v["name"]
                    .as_str()
                    .is_some_and(|name| !name.trim().is_empty() && name.chars().count() <= 60)
                && ids(&v["ids"])
        })
    });
    let discovery = [
        "notInterested",
        "favorites",
        "ignoredVotes",
        "ignoredSaves",
        "ignoredFavorites",
    ]
    .iter()
    .all(|key| obj.get(*key).is_none_or(ids))
        && ["mutedArtists", "mutedCharacters"].iter().all(|key| {
            obj.get(*key).is_none_or(|value| {
                value.as_array().is_some_and(|names| {
                    names
                        .iter()
                        .all(|name| name.as_str().is_some_and(|s| s.chars().count() <= 8192))
                })
            })
        })
        && obj.get("weights").is_none_or(|w| {
            w.is_null()
                || w.as_array().is_some_and(|values| {
                    values.len() == 6
                        && values.iter().any(|v| v.as_u64().unwrap_or(0) > 0)
                        && values.iter().all(|v| v.as_u64().is_some_and(|i| i <= 100))
                })
        })
        && obj.get("hints").is_none_or(|v| {
            v.as_object()
                .is_some_and(|o| o.values().all(|x| matches!(x.as_i64(), Some(-1 | 1))))
        })
        && obj.get("engagement").is_none_or(|v| {
            v.as_object().is_some_and(|map| {
                map.values().all(|stat| {
                    stat["full"].is_boolean()
                        && stat["visits"].as_u64().is_some()
                        && stat["seconds"].as_u64().is_some()
                })
            })
        });
    lists
        && discovery
        && albums
        && p["votes"]
            .as_object()
            .is_some_and(|v| v.values().all(|i| matches!(i.as_i64(), Some(1 | -1))))
        && p["filter"]
            .as_object()
            .is_some_and(|f| f.values().all(Value::is_string))
        && ["page", "layout", "query", "sort", "selected", "theme"]
            .iter()
            .all(|k| p[*k].is_string())
        && p["interval"]
            .as_u64()
            .is_some_and(|n| (2..=3600).contains(&n))
        && p["size"].as_u64().is_some_and(|n| (155..=490).contains(&n))
        && obj.get("downloadDir").is_none_or(|d| {
            d.as_str().is_some_and(|s| {
                s.is_empty() || (s.starts_with('/') && !s.contains('\0') && s.len() <= 4096)
            })
        })
        && obj
            .get("explore")
            .is_none_or(|v| v.as_u64().is_some_and(|n| n <= 100))
        && p["seed"].is_u64()
        && p["scroll"].is_number()
        && p["glass"].as_u64().is_some_and(|v| v <= 100)
        && [
            "motion",
            "captions",
            "private",
            "sound",
            "collapsed",
            "shuffle",
            "strip",
            "offline",
            "personalize",
            "trackViews",
            "askDownload",
        ]
        .iter()
        .all(|key| obj.get(*key).is_none_or(Value::is_boolean))
}

#[cfg(test)]
mod tests {
    use super::valid;
    use serde_json::{json, Value};
    fn sample() -> Value {
        json!({"page":"home","layout":"grid","query":"","sort":"auto","selected":"","seed":12,"theme":"Classic Aero","scroll":21,"size":240,"glass":80,"interval":6,"collections":[{"id":"album-00c","name":"My pictures","ids":["abc"]}],"hidden":[],"saved":["abc"],"recent":[],"votes":{"abc":-1},"filter":{}})
    }
    #[test]
    fn accepts_version_one_with_saved_art() {
        assert!(valid(&sample()));
    }
    #[test]
    fn reject_invalid_ratings_and_null_lists() {
        for (key, val) in [
            ("votes", json!({"a":9})),
            ("saved", Value::Null),
            ("weights", json!([0, 0, 0, 0, 0, 0])),
            ("weights", json!([1, 2, 3])),
            ("mutedArtists", json!([false])),
            ("hints", json!({"x":42})),
            ("engagement", json!({"x":{"full":"maybe"}})),
            ("downloadDir", json!("../tmp")),
            ("explore", json!(101)),
            ("personalize", json!("yes")),
            ("collections", json!([{"id":"files","name":"a","ids":[]}])),
        ] {
            let mut v = sample();
            v[key] = val;
            assert!(!valid(&v), "{key}");
        }
    }
}
