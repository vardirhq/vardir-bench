//! Repository tasks.
//!
//! `cargo xtask tokens`          writes crates/bench-ui/ui/theme.slint from design/tokens.json
//! `cargo xtask tokens --check`  fails if theme.slint is out of date (for CI)

use std::{fmt::Write as _, fs, path::PathBuf, process::ExitCode};

use serde::Deserialize;

#[derive(Deserialize)]
struct Tokens {
    name: String,
    color: ColorFamily,
    #[serde(rename = "type")]
    typography: Typography,
    spacing: Family,
    radius: Family,
    shadow: ShadowFamily,
}

#[derive(Deserialize)]
struct ColorFamily {
    themes: Vec<ThemeId>,
    tokens: Vec<ThemedToken>,
}

#[derive(Deserialize)]
struct ThemeId {
    id: String,
}

#[derive(Deserialize)]
struct ThemedToken {
    name: String,
    value: std::collections::BTreeMap<String, String>,
    usage: String,
}

#[derive(Deserialize)]
struct Family {
    tokens: Vec<Token>,
}

#[derive(Deserialize)]
struct Token {
    name: String,
    value: String,
    usage: String,
}

#[derive(Deserialize)]
struct ShadowFamily {
    tokens: Vec<ThemedToken>,
}

#[derive(Deserialize)]
struct Typography {
    groups: Vec<TypeGroup>,
}

#[derive(Deserialize)]
struct TypeGroup {
    family: String,
    styles: Vec<TypeStyle>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TypeStyle {
    name: String,
    font_size: String,
    line_height: String,
    font_weight: u32,
    #[serde(default)]
    letter_spacing: Option<String>,
    usage: String,
}

fn root() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap()
        .to_path_buf()
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    match args.first().map(String::as_str) {
        Some("tokens") => tokens(args.iter().any(|a| a == "--check")),
        _ => {
            eprintln!("usage: cargo xtask tokens [--check]");
            ExitCode::FAILURE
        }
    }
}

fn tokens(check: bool) -> ExitCode {
    let source = root().join("design/tokens.json");
    let target = root().join("crates/bench-ui/ui/theme.slint");
    let tokens: Tokens = match fs::read_to_string(&source)
        .map_err(|e| e.to_string())
        .and_then(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
    {
        Ok(t) => t,
        Err(e) => {
            eprintln!("could not read {}: {e}", source.display());
            return ExitCode::FAILURE;
        }
    };
    let generated = match render(&tokens) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("{e}");
            return ExitCode::FAILURE;
        }
    };
    if check {
        if fs::read_to_string(&target).ok().as_deref() == Some(generated.as_str()) {
            return ExitCode::SUCCESS;
        }
        eprintln!("theme.slint is out of date: run `cargo xtask tokens`");
        return ExitCode::FAILURE;
    }
    fs::write(&target, generated).expect("write theme.slint");
    println!("wrote {}", target.display());
    ExitCode::SUCCESS
}

/// `surface-100` → `surface-100`; Slint identifiers allow dashes, so names carry over unchanged.
fn ident(name: &str) -> Result<String, String> {
    let ok = name.chars().next().is_some_and(|c| c.is_ascii_alphabetic())
        && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then(|| name.to_string())
        .ok_or_else(|| format!("token name {name:?} is not a valid Slint identifier"))
}

fn color(value: &str) -> Result<String, String> {
    let v = value.trim();
    if v.starts_with('#') && matches!(v.len(), 4 | 5 | 7 | 9) {
        return Ok(v.to_lowercase());
    }
    Err(format!("colour {value:?}: only hex colours are supported"))
}

fn px(value: &str) -> Result<String, String> {
    let v = value.trim();
    let n = v.strip_suffix("px").unwrap_or(v);
    n.parse::<f32>()
        .map(|_| format!("{n}px"))
        .map_err(|_| format!("length {value:?}: only px values are supported"))
}

/// `0.12em` at a 11px font → `1.32px`, because Slint's letter-spacing is a length.
fn em_to_px(value: &str, font_px: f32) -> Result<String, String> {
    let n: f32 = value
        .trim()
        .strip_suffix("em")
        .and_then(|n| n.parse().ok())
        .ok_or_else(|| format!("letter spacing {value:?}: only em values are supported"))?;
    Ok(format!("{}px", (n * font_px * 100.0).round() / 100.0))
}

struct Shadow {
    x: String,
    y: String,
    blur: String,
    color: String,
}

/// Parses `0 24px 60px rgba(0,0,0,0.55)`.
fn shadow(value: &str) -> Result<Shadow, String> {
    let err = || format!("shadow {value:?}: expected `x y blur rgba(r,g,b,a)`");
    let (lengths, rgba) = value.split_once("rgba(").ok_or_else(err)?;
    let parts: Vec<&str> = lengths.split_whitespace().collect();
    if parts.len() != 3 {
        return Err(err());
    }
    let nums: Vec<f32> = rgba
        .trim_end_matches(')')
        .split(',')
        .map(|s| s.trim().parse::<f32>())
        .collect::<Result<_, _>>()
        .map_err(|_| err())?;
    if nums.len() != 4 {
        return Err(err());
    }
    let a = (nums[3] * 255.0).round() as u8;
    Ok(Shadow {
        x: px(parts[0])?,
        y: px(parts[1])?,
        blur: px(parts[2])?,
        color: format!(
            "#{:02x}{:02x}{:02x}{:02x}",
            nums[0] as u8, nums[1] as u8, nums[2] as u8, a
        ),
    })
}

fn render(t: &Tokens) -> Result<String, String> {
    let themes: Vec<&str> = t.color.themes.iter().map(|x| x.id.as_str()).collect();
    if themes != ["dark", "light"] {
        return Err(format!("expected themes [dark, light], found {themes:?}"));
    }
    let mut o = String::new();
    writeln!(
        o,
        "// {} theme. GENERATED from design/tokens.json by `cargo xtask tokens`: do not edit.",
        t.name
    )
    .unwrap();
    writeln!(o).unwrap();
    writeln!(o, "export global Theme {{").unwrap();
    writeln!(o, "    // Dark is the default at the bench; light is for customer-facing screens and bright rooms.").unwrap();
    writeln!(o, "    in-out property <bool> dark: true;").unwrap();
    writeln!(o).unwrap();
    writeln!(o, "    // ---- Colour").unwrap();
    for c in &t.color.tokens {
        let pick = |id: &str| {
            c.value
                .get(id)
                .ok_or_else(|| format!("colour {} has no {id} value", c.name))
                .and_then(|v| color(v))
        };
        writeln!(o, "    /// {}", c.usage).unwrap();
        writeln!(
            o,
            "    out property <color> {}: dark ? {} : {};",
            ident(&c.name)?,
            pick("dark")?,
            pick("light")?
        )
        .unwrap();
    }
    writeln!(o).unwrap();
    writeln!(o, "    // ---- Space").unwrap();
    for s in &t.spacing.tokens {
        writeln!(o, "    /// {}", s.usage).unwrap();
        writeln!(
            o,
            "    out property <length> {}: {};",
            ident(&s.name)?,
            px(&s.value)?
        )
        .unwrap();
    }
    writeln!(o).unwrap();
    writeln!(o, "    // ---- Radius").unwrap();
    for r in &t.radius.tokens {
        writeln!(o, "    /// {}", r.usage).unwrap();
        writeln!(
            o,
            "    out property <length> {}: {};",
            ident(&r.name)?,
            px(&r.value)?
        )
        .unwrap();
    }
    writeln!(o).unwrap();
    writeln!(o, "    // ---- Shadow").unwrap();
    for s in &t.shadow.tokens {
        let (d, l) = (
            shadow(s.value.get("dark").ok_or("shadow without dark value")?)?,
            shadow(s.value.get("light").ok_or("shadow without light value")?)?,
        );
        let n = ident(&s.name)?;
        writeln!(o, "    /// {}", s.usage).unwrap();
        writeln!(
            o,
            "    out property <color> {n}-color: dark ? {} : {};",
            d.color, l.color
        )
        .unwrap();
        writeln!(
            o,
            "    out property <length> {n}-x: dark ? {} : {};",
            d.x, l.x
        )
        .unwrap();
        writeln!(
            o,
            "    out property <length> {n}-y: dark ? {} : {};",
            d.y, l.y
        )
        .unwrap();
        writeln!(
            o,
            "    out property <length> {n}-blur: dark ? {} : {};",
            d.blur, l.blur
        )
        .unwrap();
    }
    writeln!(o).unwrap();
    writeln!(o, "    // ---- Type").unwrap();
    writeln!(o, "    out property <string> font-sans: \"Space Grotesk\";").unwrap();
    writeln!(
        o,
        "    out property <string> font-mono: \"JetBrains Mono\";"
    )
    .unwrap();
    for g in &t.typography.groups {
        let family = match g.family.as_str() {
            "sans" => "font-sans",
            "mono" => "font-mono",
            other => return Err(format!("unknown type family {other:?}")),
        };
        for s in &g.styles {
            let n = ident(&s.name)?;
            let size: f32 = s
                .font_size
                .trim_end_matches("px")
                .parse()
                .map_err(|_| format!("bad size in {n}"))?;
            writeln!(o, "    /// {}", s.usage).unwrap();
            writeln!(o, "    out property <string> {n}-family: {family};").unwrap();
            writeln!(
                o,
                "    out property <length> {n}-size: {};",
                px(&s.font_size)?
            )
            .unwrap();
            writeln!(
                o,
                "    out property <length> {n}-line-height: {};",
                px(&s.line_height)?
            )
            .unwrap();
            writeln!(o, "    out property <int> {n}-weight: {};", s.font_weight).unwrap();
            let ls = match &s.letter_spacing {
                Some(v) => em_to_px(v, size)?,
                None => "0px".into(),
            };
            writeln!(o, "    out property <length> {n}-letter-spacing: {ls};").unwrap();
        }
    }
    writeln!(o, "}}").unwrap();
    Ok(o)
}
