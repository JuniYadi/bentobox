// @adr ADR-0085.D5
use super::*;
use std::path::PathBuf;

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("bentobox-skills-test-{name}-{}", uuid::Uuid::new_v4().simple()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn adr0085_project_skill_overrides_user_skill_and_blocks_traversal() {
    let root = temp_dir("override");
    let data_dir = root.join("data");
    let project_root = root.join("project");

    save_skill(&data_dir, None, "user", "tdd", "User TDD", "User TDD body").unwrap();
    save_skill(&data_dir, None, "user", "review", "User Review", "User Review body").unwrap();
    save_skill(&data_dir, Some(&project_root), "project", "tdd", "Project TDD", "Project TDD body").unwrap();

    // Add an extra reference file inside project tdd skill.
    let ref_file = SkillLibrary::project_skills_dir(&project_root).join("tdd").join("checklist.md");
    std::fs::write(&ref_file, "- [x] Red\n- [x] Green\n").unwrap();

    let skills = list_skills(&data_dir, Some(&project_root));
    assert_eq!(skills.len(), 2);

    let tdd = skills.iter().find(|s| s.name == "tdd").unwrap();
    assert_eq!(tdd.scope, "project");
    assert!(tdd.overrides_user);
    assert_eq!(tdd.files, vec!["checklist.md".to_string()]);

    let body = read_skill_file(&data_dir, Some(&project_root), "tdd", None).unwrap();
    assert_eq!(body.trim(), "Project TDD body");

    let extra = read_skill_file(&data_dir, Some(&project_root), "tdd", Some("checklist.md")).unwrap();
    assert!(extra.contains("Red"));

    // Path traversal must be rejected.
    assert!(read_skill_file(&data_dir, Some(&project_root), "tdd", Some("../SKILL.md")).is_err());
    assert!(read_skill_file(&data_dir, Some(&project_root), "tdd", Some("/etc/passwd")).is_err());

    let _ = std::fs::remove_dir_all(&root);
}
