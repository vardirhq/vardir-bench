fn main() {
    // Rebuild when the shared components or the generated theme change.
    println!("cargo:rerun-if-changed={}", bench_ui::ui_dir().display());
    slint_build::compile_with_config(
        "ui/app.slint",
        slint_build::CompilerConfiguration::new().with_library_paths(bench_ui::library_paths()),
    )
    .expect("compile Slint UI");
}
