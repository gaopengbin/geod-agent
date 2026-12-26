//! Automatic GIS discovery is scoped to the conversation, even when two
//! panes use the same workspace. Explicit file imports are unaffected.
use super::{is_boundary_file, workspace_error, AppError, MAX_GEOJSON_BYTES};
use rusqlite::{params, Connection, OpenFlags};
use std::{
    collections::HashSet,
    ffi::{OsStr, OsString},
    fs,
    path::Path,
    time::Duration,
};

fn key(name: &OsStr) -> OsString {
    #[cfg(windows)]
    {
        name.to_string_lossy().to_lowercase().into()
    }
    #[cfg(not(windows))]
    {
        name.to_owned()
    }
}

// Both task stores allocate a new direct child of the selected workspace.
// Use their recorded destinations, never the title or an "imagery-" prefix.
// A fresh profile may not have initialized one or both stores yet.
fn other_outputs(
    db_path: &Path,
    root: &Path,
    owner: &str,
    conversation: &str,
) -> rusqlite::Result<HashSet<OsString>> {
    let db = Connection::open_with_flags(db_path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.busy_timeout(Duration::from_secs(5))?;
    let mut skip = HashSet::new();
    for (table, query) in [
        (
            "imagery_plan_owners",
            "SELECT json_extract(p.body,'$.spec.outputDirectory')
          FROM imagery_plan_owners o JOIN plans p USING(plan_id)
          WHERE o.workspace = ?1 COLLATE NOCASE AND (o.owner_id <> ?2 OR o.conversation_id <> ?3)",
        ),
        (
            "data_download_tasks",
            "SELECT output_dir FROM data_download_tasks
          WHERE workspace_root = ?1 COLLATE NOCASE AND (owner_id <> ?2 OR conversation_id <> ?3)",
        ),
    ] {
        let exists: bool = db.query_row(
            "SELECT EXISTS(SELECT 1 FROM sqlite_master WHERE type='table' AND name=?1)",
            [table],
            |r| r.get(0),
        )?;
        if !exists {
            continue;
        }
        let mut statement = db.prepare(query)?;
        let paths = statement
            .query_map(params![root.to_string_lossy(), owner, conversation], |r| {
                r.get::<_, String>(0)
            })?;
        for path in paths {
            if let Some(name) = Path::new(&path?).file_name() {
                skip.insert(key(name));
            }
        }
    }
    Ok(skip)
}

#[derive(Clone, Copy)]
pub(super) enum Files {
    Gis,
    Boundaries,
}

pub(super) fn discover(
    db_path: &Path,
    root: &Path,
    owner: &str,
    conversation: &str,
    kind: Files,
) -> Result<Vec<String>, AppError> {
    let root = fs::canonicalize(root)
        .map_err(|_| workspace_error("WORKSPACE_INVALID", "当前对话工作区不可用"))?;
    let skip = other_outputs(db_path, &root, owner, conversation)
        .map_err(|_| workspace_error("STORAGE_ERROR", "暂时无法核对工作区成果归属，请稍后重试"))?;
    let mut pending = vec![(root.clone(), 0usize)];
    let mut names = Vec::new();
    let failure = |e: std::io::Error| workspace_error("WORKSPACE_READ_FAILED", e.to_string());
    while let Some((folder, depth)) = pending.pop() {
        let entries = match fs::read_dir(&folder) {
            Ok(entries) => entries,
            Err(_) if depth > 0 => continue,
            Err(e) => return Err(failure(e)),
        };
        for entry in entries {
            let entry = entry.map_err(failure)?;
            let ty = entry.file_type().map_err(failure)?;
            if ty.is_symlink() {
                continue;
            }
            if ty.is_dir() && depth < 2 {
                // Prune before descent so a sibling can never fill the 100-file budget.
                if depth == 0 && skip.contains(&key(&entry.file_name())) {
                    continue;
                }
                pending.push((entry.path(), depth + 1));
            }
            if !ty.is_file() {
                continue;
            }
            let path = entry.path();
            let supported = match kind {
                Files::Boundaries => {
                    is_boundary_file(&path)
                        && entry
                            .metadata()
                            .is_ok_and(|m| m.len() <= MAX_GEOJSON_BYTES as u64)
                }
                Files::Gis => matches!(
                    path.extension()
                        .and_then(OsStr::to_str)
                        .map(str::to_ascii_lowercase)
                        .as_deref(),
                    Some(
                        "geojson"
                            | "json"
                            | "gpkg"
                            | "shp"
                            | "kml"
                            | "gml"
                            | "fgb"
                            | "tif"
                            | "tiff"
                            | "vrt"
                            | "img"
                            | "jp2"
                            | "png"
                            | "jpg"
                            | "jpeg"
                            | "nc"
                            | "h5"
                            | "hdf"
                    )
                ),
            };
            if !supported {
                continue;
            }
            if let Ok(relative) = path.strip_prefix(&root) {
                let name = relative.to_string_lossy().into_owned();
                if name.len() > 240 {
                    continue;
                }
                names.push(name);
                if names.len() >= 100 {
                    names.sort();
                    return Ok(names);
                }
            }
        }
    }
    names.sort();
    Ok(names)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_other_conversations_output_directories_are_pruned_before_listing() {
        let temp = tempfile::tempdir().unwrap();
        let db_path = temp.path().join("tasks.sqlite");
        let db = Connection::open(&db_path).unwrap();
        let root = fs::canonicalize(temp.path()).unwrap();
        let list = |user, chat, kind| discover(&db_path, &root, user, chat, kind).unwrap();
        for folder in [
            "one",
            "two",
            "data",
            "other-user",
            "imagery-shared",
            "different-root",
        ] {
            fs::create_dir(root.join(folder)).unwrap();
            fs::write(root.join(folder).join("outline.geojson"), b"{}").unwrap();
            fs::write(root.join(folder).join("map.tif"), b"data").unwrap();
        }
        assert_eq!(list("alice", "west", Files::Gis).len(), 12);
        // Discovery must not initialize or migrate the ledgers.
        db.execute_batch("CREATE TABLE plans(plan_id TEXT PRIMARY KEY,body TEXT);
            CREATE TABLE imagery_plan_owners(plan_id TEXT,owner_id TEXT,conversation_id TEXT,workspace TEXT);").unwrap();
        for (folder, owner, chat) in [
            ("one", "alice", "west"),
            ("two", "alice", "east"),
            ("other-user", "bob", "west"),
        ] {
            let plan = serde_json::json!({"spec": {"outputDirectory":root.join(folder)}});
            db.execute(
                "INSERT INTO plans VALUES (?1,?2)",
                params![folder, plan.to_string()],
            )
            .unwrap();
            db.execute(
                "INSERT INTO imagery_plan_owners VALUES (?1,?2,?3,?4)",
                params![folder, owner, chat, root.to_string_lossy()],
            )
            .unwrap();
        }
        assert_eq!(list("alice", "west", Files::Boundaries).len(), 4);
        db.execute_batch("CREATE TABLE data_download_tasks(owner_id TEXT,conversation_id TEXT,workspace_root TEXT,output_dir TEXT);").unwrap();
        db.execute(
            "INSERT INTO data_download_tasks VALUES ('alice','east',?1,?2)",
            params![root.to_string_lossy(), root.join("data").to_string_lossy()],
        )
        .unwrap();
        db.execute(
            "INSERT INTO data_download_tasks VALUES ('alice','east','different',?1)",
            [root.join("different-root").to_string_lossy()],
        )
        .unwrap();
        let folders = |user, chat, kind| {
            list(user, chat, kind)
                .into_iter()
                .map(|f| {
                    Path::new(&f)
                        .parent()
                        .unwrap()
                        .to_string_lossy()
                        .into_owned()
                })
                .collect::<HashSet<_>>()
        };
        let shared = ["different-root", "imagery-shared"];
        for kind in [Files::Gis, Files::Boundaries] {
            for (user, chat, mine) in [
                ("alice", "west", vec!["one"]),
                ("alice", "east", vec!["two", "data"]),
                ("bob", "west", vec!["other-user"]),
                ("alice", "fresh", vec![]),
            ] {
                assert_eq!(
                    folders(user, chat, kind),
                    shared.into_iter().chain(mine).map(String::from).collect()
                );
            }
        }
        for i in 0..105 {
            fs::write(root.join("two").join(format!("{i}.json")), b"{}").unwrap();
        }
        assert_eq!(list("alice", "west", Files::Boundaries).len(), 3);
        assert_eq!(list("alice", "east", Files::Boundaries).len(), 100);
    }
}
