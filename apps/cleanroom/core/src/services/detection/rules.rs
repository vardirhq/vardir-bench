use std::{fs, path::Path};

use serde::Deserialize;

use crate::models::package::ContaminantCategory;

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RuleType {
    NameKeyword,
    PackageKeyword,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeywordRule {
    pub r#type: RuleType,
    pub value: String,
    pub score: usize,
    pub category: ContaminantCategory,
    pub reason: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KnownBadPackageRule {
    pub package: String,
    pub score: usize,
    pub category: ContaminantCategory,
    pub reason: String,
}

#[derive(Debug, Deserialize)]
struct KeywordRuleFile {
    version: String,
    rules: Vec<KeywordRule>,
}

#[derive(Debug, Deserialize)]
struct KnownBadPackageFile {
    version: String,
    packages: Vec<KnownBadPackageRule>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VendorWhitelistFile {
    version: String,
    #[serde(default)]
    exact_packages: Vec<String>,
    #[serde(default)]
    package_prefixes: Vec<String>,
}

#[derive(Clone, Debug)]
pub struct DetectionRules {
    pub known_bad_packages: Vec<KnownBadPackageRule>,
    pub keyword_rules: Vec<KeywordRule>,
    pub trusted_exact_packages: Vec<String>,
    pub trusted_package_prefixes: Vec<String>,
    pub version: String,
}

/// The rules shipped with Cleanroom, built into the program so they load on
/// any PC, whatever folder it runs from.
const EMBEDDED_KEYWORDS: &str = include_str!("../../../../data/rules/keywords.json");
const EMBEDDED_KNOWN_BAD: &str = include_str!("../../../../data/rules/known_bad_packages.json");
const EMBEDDED_WHITELIST: &str = include_str!("../../../../data/rules/vendor_whitelist.json");

impl DetectionRules {
    /// The built-in rules, or the folder named by `CLEANROOM_RULES_DIR` when
    /// it is set (for trying rule changes without rebuilding).
    pub fn load() -> Self {
        match std::env::var_os("CLEANROOM_RULES_DIR") {
            Some(directory) => Self::load_from_dir(Path::new(&directory)),
            None => Self::from_json(
                Some(EMBEDDED_KEYWORDS),
                Some(EMBEDDED_KNOWN_BAD),
                Some(EMBEDDED_WHITELIST),
            ),
        }
    }

    fn load_from_dir(directory: &Path) -> Self {
        let read = |name: &str| fs::read_to_string(directory.join(name)).ok();
        Self::from_json(
            read("keywords.json").as_deref(),
            read("known_bad_packages.json").as_deref(),
            read("vendor_whitelist.json").as_deref(),
        )
    }

    /// A file that is missing or doesn't parse contributes no rules, and its
    /// version reads "missing" so the gap shows in the app and its reports.
    fn from_json(keywords: Option<&str>, known_bad: Option<&str>, whitelist: Option<&str>) -> Self {
        let keyword_file = parse::<KeywordRuleFile>(keywords).unwrap_or(KeywordRuleFile {
            version: "missing".into(),
            rules: vec![],
        });
        let known_bad_file =
            parse::<KnownBadPackageFile>(known_bad).unwrap_or(KnownBadPackageFile {
                version: "missing".into(),
                packages: vec![],
            });
        let whitelist_file =
            parse::<VendorWhitelistFile>(whitelist).unwrap_or(VendorWhitelistFile {
                version: "missing".into(),
                exact_packages: vec![],
                package_prefixes: vec![],
            });

        Self {
            known_bad_packages: known_bad_file.packages,
            keyword_rules: keyword_file.rules,
            trusted_exact_packages: whitelist_file.exact_packages,
            trusted_package_prefixes: whitelist_file.package_prefixes,
            version: format!(
                "keywords:{}|known-bad:{}|whitelist:{}",
                keyword_file.version, known_bad_file.version, whitelist_file.version
            ),
        }
    }
}

fn parse<T>(contents: Option<&str>) -> Option<T>
where
    T: for<'de> Deserialize<'de>,
{
    serde_json::from_str(contents?).ok()
}

#[cfg(test)]
mod tests {
    use std::{env, fs};

    use super::DetectionRules;

    #[test]
    fn loads_rules_from_directory() {
        let unique = format!(
            "cleanroom-rules-test-{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let directory = env::temp_dir().join(unique);
        fs::create_dir_all(&directory).unwrap();

        fs::write(
            directory.join("keywords.json"),
            r#"{"version":"1","rules":[{"type":"name_keyword","value":"cleaner","score":2,"category":"fake_cleaner","reason":"Cleaner keyword"}]}"#,
        )
        .unwrap();
        fs::write(
            directory.join("known_bad_packages.json"),
            r#"{"version":"2","packages":[{"package":"com.bad.cleaner","score":10,"category":"fake_cleaner","reason":"Known bad package"}]}"#,
        )
        .unwrap();
        fs::write(
            directory.join("vendor_whitelist.json"),
            r#"{"version":"3","exactPackages":["com.safe.tool"],"packagePrefixes":["com.safe."]}"#,
        )
        .unwrap();

        let rules = DetectionRules::load_from_dir(&directory);

        assert_eq!(rules.keyword_rules.len(), 1);
        assert_eq!(rules.known_bad_packages.len(), 1);
        assert_eq!(
            rules.trusted_exact_packages,
            vec!["com.safe.tool".to_string()]
        );
        assert_eq!(
            rules.trusted_package_prefixes,
            vec!["com.safe.".to_string()]
        );
        assert_eq!(rules.version, "keywords:1|known-bad:2|whitelist:3");

        let _ = fs::remove_dir_all(directory);
    }

    #[test]
    fn built_in_rules_all_parse() {
        let rules = DetectionRules::from_json(
            Some(super::EMBEDDED_KEYWORDS),
            Some(super::EMBEDDED_KNOWN_BAD),
            Some(super::EMBEDDED_WHITELIST),
        );
        assert!(!rules.version.contains("missing"), "{}", rules.version);
        assert!(!rules.keyword_rules.is_empty());
        assert!(!rules.known_bad_packages.is_empty());
    }
}
